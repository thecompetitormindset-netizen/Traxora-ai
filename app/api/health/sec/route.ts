export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 60;

import { auth } from "@/auth";
import {
  tickerMap, submissions, companyFacts, filingsFrom,
  fiscalYears, sharesOutstanding, toCompany, userAgent, padCik, CONCEPTS,
  EdgarError, type CompanyFacts,
} from "@/app/lib/secEdgar";
import { assess } from "@/app/lib/valueScreen";

// Can this deployment read SEC EDGAR, and does the parser read it correctly?
//
// Two questions, and the second is the one that usually goes wrong quietly.
//
// SEC rate-limits by IP and serves refusals as HTML — with a 403, or with a
// 200 and a page saying the caller is an undeclared automated tool. A GitHub
// Actions runner is refused outright: its shared AWS egress is over SEC's
// threshold before this app sends a single request. So the only environment
// whose answer means anything is the one the feature will actually run in,
// which is this one.
//
// And reaching EDGAR is not the same as reading it. Filers tag the same line
// of a balance sheet with different us-gaap concepts, annual and quarterly
// figures share one array, and a later filing restates an earlier year. A
// parser can fetch perfectly and still return a series that is wrong. So this
// runs the real parser over the real response and prints what it extracted,
// rather than printing raw shapes and leaving the parser untested.

/**
 * The owner's address comes from the environment only.
 *
 * Elsewhere in this app it has a hardcoded fallback; repeating it in a new file
 * would spread a personal address further through the repository for no gain.
 * With OWNER_EMAIL unset, the secret is the way in, and the denial says so.
 */
const OWNER_EMAIL = process.env.OWNER_EMAIL;

type Denial = "no_session" | "not_owner" | "session_error" | "owner_not_configured";

async function authorize(req: Request): Promise<{ ok: true } | { ok: false; why: Denial }> {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const header = req.headers.get("authorization");
    const query = new URL(req.url).searchParams.get("secret");
    if (header === `Bearer ${secret}` || query === secret) return { ok: true };
  }
  if (!OWNER_EMAIL) return { ok: false, why: "owner_not_configured" };
  try {
    const session = await auth();
    if (!session?.user?.email) return { ok: false, why: "no_session" };
    if (session.user.email !== OWNER_EMAIL) return { ok: false, why: "not_owner" };
    return { ok: true };
  } catch {
    return { ok: false, why: "session_error" };
  }
}

const DENIAL_HINT: Record<Denial, string> = {
  no_session: "No signed-in session on this request. Sign in in this browser and reload, or pass CRON_SECRET as a Bearer token or ?secret=.",
  not_owner: "Signed in, but not as the owner account. Sign in with the address OWNER_EMAIL is set to.",
  session_error: "The session could not be read. Check AUTH_SECRET and AUTH_URL in the environment.",
  owner_not_configured: "This route identifies the owner from OWNER_EMAIL, which is not set. Set it, or pass CRON_SECRET as a Bearer token or ?secret=.",
};

/** What came back, described without pretending a refusal was an answer. */
type Reach =
  | { reached: true; companies: number; ms: number }
  | { reached: false; why: string; ms: number };

async function canReachEdgar(): Promise<Reach> {
  const started = Date.now();
  try {
    const map = await tickerMap();
    return { reached: true, companies: map.size, ms: Date.now() - started };
  } catch (e) {
    const ms = Date.now() - started;
    const why = e instanceof EdgarError
      ? `${e.message} (${e.status ?? "no status"})`
      : (e as Error).message;
    return { reached: false, why, ms };
  }
}

/** Which of the concepts the screen looks for did this filer actually file? */
function conceptCoverage(facts: CompanyFacts): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  const taxonomies = ["us-gaap", "dei", "ifrs-full", "srt"];
  for (const [field, concepts] of Object.entries(CONCEPTS)) {
    out[field] = null;
    for (const c of concepts) {
      const hit = taxonomies.find(t => facts.facts?.[t]?.[c]?.units);
      if (hit) { out[field] = `${hit}:${c}`; break; }
    }
  }
  return out;
}

export async function GET(req: Request) {
  const gate = await authorize(req);
  if (!gate.ok) {
    return Response.json(
      { error: "Unauthorized", reason: gate.why, hint: DENIAL_HINT[gate.why] },
      { status: 401 },
    );
  }

  const url = new URL(req.url);
  const ticker = (url.searchParams.get("ticker") ?? "AAPL").toUpperCase().slice(0, 8);
  // A bank, a conglomerate, a carmaker and a pharmaceutical — picked because
  // they tag revenue, debt and cash differently from each other and from a
  // software company. If one concept list reads all of them, it will read most
  // of the market.
  const others = (url.searchParams.get("others") ?? "JPM,BRK-B,F,PFE")
    .toUpperCase().split(",").map(s => s.trim()).filter(Boolean).slice(0, 6);

  const reach = await canReachEdgar();
  if (!reach.reached) {
    return Response.json({
      user_agent: userAgent(),
      sec_contact_configured: Boolean(process.env.SEC_CONTACT_EMAIL),
      reach,
      verdict:
        "EDGAR is not reachable from this deployment. Nothing below was attempted, " +
        "because anything parsed from a refusal page would look like a company with " +
        "no filings rather than like a failure.",
      next:
        "SEC's fair-access policy wants a contact address in the User-Agent. Set " +
        "SEC_CONTACT_EMAIL in the environment and redeploy, then call this again. " +
        "If it still refuses, SEC is rate-limiting this network by IP.",
    }, { status: 200 });
  }

  const report: Record<string, unknown> = {
    user_agent: userAgent(),
    sec_contact_configured: Boolean(process.env.SEC_CONTACT_EMAIL),
    reach,
  };

  try {
    const map = await tickerMap();
    const entry = map.get(ticker);
    if (!entry) {
      return Response.json({ ...report, error: `${ticker} is not in SEC's ticker map` }, { status: 200 });
    }

    const [sub, facts] = await Promise.all([
      submissions(entry.cik),
      companyFacts(entry.cik),
    ]);

    const years = fiscalYears(facts);
    const shares = sharesOutstanding(facts);
    const annuals = filingsFrom(sub, ["10-K", "20-F", "40-F"]).slice(0, 6);

    // Does a document link actually resolve? A link that 404s is worse than no
    // link, because it reads as a missing filing rather than as a URL we built
    // wrong.
    let documentCheck: unknown = "no annual report found";
    if (annuals[0]) {
      const started = Date.now();
      try {
        const res = await fetch(annuals[0].url, {
          method: "HEAD",
          headers: { "User-Agent": userAgent() },
          signal: AbortSignal.timeout(15_000),
        });
        documentCheck = { url: annuals[0].url, status: res.status, ms: Date.now() - started };
      } catch (e) {
        documentCheck = { url: annuals[0].url, error: (e as Error).message, ms: Date.now() - started };
      }
    }

    const company = toCompany(ticker, sub, facts, null);
    const scored = assess(company);

    report.detail = {
      who: {
        name: sub.name ?? null,
        cik: padCik(sub.cik ?? "0"),
        industry: sub.sicDescription ?? null,
        sic: sub.sic ?? null,
        incorporated: sub.stateOfIncorporationDescription ?? sub.stateOfIncorporation ?? null,
        fiscalYearEnd: sub.fiscalYearEnd ?? null,
        exchanges: sub.exchanges ?? null,
        address: sub.addresses?.business ?? null,
        address_keys: Object.keys(sub.addresses?.business ?? {}),
      },
      // The parser's own output, which is what actually has to be right.
      parsed_years: years.length,
      year_range: years.length ? `${years[years.length - 1].year}–${years[0].year}` : null,
      newest_three: years.slice(0, 3),
      shares_outstanding: shares,
      concept_coverage: conceptCoverage(facts),
      // Proof the annual/quarterly filter worked: these should read as full
      // years, not as quarters roughly a quarter the size.
      net_income_by_year: years.slice(0, 8).map(y => ({ year: y.year, end: y.end, netIncome: y.netIncome })),
      annual_reports: annuals,
      document_check: documentCheck,
      assessment: { score: scored.score, reasons: scored.reasons, warnings: scored.warnings },
    };

    // The question that decides whether this works market-wide or only for one
    // company. Sequential, with a pause, because SEC asks for under ten
    // requests a second and being refused mid-probe would teach us nothing.
    const sweep: Record<string, unknown> = {};
    for (const t of others) {
      const e = map.get(t);
      if (!e) { sweep[t] = "not in SEC's ticker map"; continue; }
      try {
        const f = await companyFacts(e.cik);
        const ys = fiscalYears(f);
        sweep[t] = {
          name: f.entityName ?? null,
          parsed_years: ys.length,
          coverage: conceptCoverage(f),
          newest: ys[0] ?? null,
        };
      } catch (err) {
        sweep[t] = err instanceof EdgarError ? `EdgarError: ${err.message}` : (err as Error).message;
      }
      await new Promise(r => setTimeout(r, 150));
    }
    report.other_filers = sweep;

    report.verdict =
      `EDGAR is reachable and the parser read ${years.length} fiscal years for ${ticker}. ` +
      "Check concept_coverage for a field reading null across several filers — that is a " +
      "concept list needing another name, not a company that filed nothing.";
  } catch (e) {
    report.error = e instanceof EdgarError
      ? { kind: "EdgarError", message: e.message, url: e.url, status: e.status }
      : { kind: (e as Error).name, message: (e as Error).message };
    report.verdict = "EDGAR answered the first request but something after it failed; see error.";
  }

  return Response.json(report, { status: 200 });
}
