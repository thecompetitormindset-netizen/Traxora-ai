export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 60;

import { auth } from "@/auth";
import { supabaseAdmin, supabaseConfigured, syncUnavailable } from "@/app/lib/supabase";
import {
  tickerMap, submissions, companyFacts, filingsFrom, toCompany, EdgarError,
} from "@/app/lib/secEdgar";
import { assess } from "@/app/lib/valueScreen";
import { latestStoredDate } from "@/app/lib/barsStore";
import { screenUniverse } from "@/app/lib/valueUniverse";

// Reads companies' filings from SEC EDGAR and stores what the screen makes of
// them, a batch at a time.
//
// It works this way because one company's filing history is several megabytes.
// A page that fetched two hundred of those while someone waited would never
// load, and firing two hundred requests at once would get this deployment
// rate-limited by SEC for everyone. So the reading happens on a schedule, in
// batches, and the page reads what was left behind.
//
// Run it repeatedly. Each call takes the companies whose figures are most
// out of date, screens as many as its time budget allows, and stops. Nothing
// is lost if it is cut short — the next call picks up where this one left off,
// because "what to do next" is derived from what is already stored rather than
// from a cursor that could drift out of step with reality.

const OWNER_EMAIL = process.env.OWNER_EMAIL;

async function authorize(req: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization");
  const query = new URL(req.url).searchParams.get("secret");
  const presented = header?.startsWith("Bearer ") ? header.slice(7) : query;
  if (secret && presented) return presented === secret;
  if (presented) return false;
  if (!OWNER_EMAIL) return false;
  try {
    const session = await auth();
    return session?.user?.email === OWNER_EMAIL;
  } catch {
    return false;
  }
}

/** Figures older than this are refreshed. Companies file quarterly at most. */
const STALE_AFTER_DAYS = 14;

/** Leaves room to write the batch before the function's ceiling. */
const WORK_BUDGET_MS = 45_000;

/**
 * SEC asks for no more than ten requests a second across all callers from one
 * host. Two requests per company at four companies a second is well under it,
 * and being throttled mid-run would teach us nothing.
 */
const PAUSE_MS = 250;

type Outcome = { ticker: string; ok: boolean; detail: string };

export async function GET(req: Request) {
  if (!(await authorize(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!supabaseConfigured()) return syncUnavailable();

  const db = supabaseAdmin();
  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 12), 1), 40);
  const only = url.searchParams.get("ticker")?.toUpperCase().trim();

  const started = Date.now();

  // What is already stored, and how fresh. A company screened an hour ago is
  // not worth re-reading; one that failed is, because the failure may have
  // been transient.
  // Read what is already stored, a page at a time.
  //
  // PostgREST caps a response at about a thousand rows whatever is asked for.
  // Unpaged, this returned the first thousand and no more — so once the table
  // passed that, every company beyond it looked unscreened, was read again,
  // and was stored again, for ever. A four-hundred-call run reported reading
  // 3,819 companies while the number still to read never moved off 2,221.
  //
  // It is the same cap that truncated the bars backfill. A short page is not
  // the end; only an empty one is.
  type Seen = { ticker: string; screened_at: string | null; failure: string | null };
  const existing: Seen[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const { data, error: readError } = await db
      .from("value_screen")
      .select("ticker, screened_at, failure")
      .order("ticker", { ascending: true })
      .range(offset, offset + PAGE - 1);

    if (readError) {
      return Response.json(
        { error: "could not read value_screen", detail: readError.message },
        { status: 503 },
      );
    }
    const rows = (data ?? []) as Seen[];
    existing.push(...rows);
    if (rows.length === 0) break;
    // A safety stop: the universe is capped, so the table cannot legitimately
    // be larger than this and a loop that never ends would be worse than a
    // truncated read.
    if (existing.length > 50_000) break;
  }

  const freshCutoff = Date.now() - STALE_AFTER_DAYS * 86_400_000;

  /**
   * A failure that will never stop failing.
   *
   * The universe is every symbol the app can price, which includes funds and
   * trusts that file nothing with the SEC. Those were retried on every call
   * for ever, because a stored failure was never counted as "already looked
   * at" — so the last hundred calls of a four-hundred-call run read nothing
   * and failed the same twelve companies over and over.
   *
   * Being absent from SEC's ticker map, or having no filings at that CIK, is
   * not a transient condition. Those are left alone for a fortnight like
   * anything else. A refusal or a timeout still retries immediately.
   */
  const permanent = (why: string | null) =>
    !!why && /ticker map|HTTP 404|not an SEC filer/i.test(why);

  const fresh = new Set(
    (existing ?? [])
      .filter(r => {
        if (!r.screened_at || Date.parse(r.screened_at) <= freshCutoff) return false;
        return !r.failure || permanent(r.failure);
      })
      .map(r => String(r.ticker).toUpperCase()),
  );

  // Oldest first, so every company gets read before any is read twice.
  const seenAt = new Map(
    (existing ?? []).map(r => [String(r.ticker).toUpperCase(), Date.parse(r.screened_at ?? "") || 0]),
  );

  // The universe comes from the app's own stored prices, so the screen covers
  // the part of the market a position could actually be taken in — including
  // the quiet end, which is where a company below the value of its own assets
  // is usually found and which an index list leaves out entirely.
  let universe: { symbol: string; price: number }[];
  try {
    const latest = await latestStoredDate();
    if (!latest) {
      return Response.json({
        error: "no_prices_stored",
        detail:
          "daily_bars is empty, so there is no universe to screen. Run /api/cron/bars-sync first.",
      }, { status: 503 });
    }
    universe = await screenUniverse(latest);
  } catch (e) {
    return Response.json({
      error: "universe_unreadable",
      detail: (e as Error).message,
      note: "Nothing was screened. This is a failure to read the universe, not a finding about any company.",
    }, { status: 503 });
  }

  const priceOf = new Map(universe.map(u => [u.symbol, u.price]));
  const pending = only ? [only] : universe.map(u => u.symbol).filter(t => !fresh.has(t));

  const queue = pending
    .slice()
    .sort((a, b) => (seenAt.get(a) ?? 0) - (seenAt.get(b) ?? 0))
    .slice(0, limit);

  if (queue.length === 0) {
    return Response.json({
      done: true,
      message: `Every company in the universe was screened within the last ${STALE_AFTER_DAYS} days.`,
      universe: universe.length,
      stored: existing?.length ?? 0,
    });
  }

  // One ticker map for the whole batch rather than one per company.
  let map: Awaited<ReturnType<typeof tickerMap>>;
  try {
    map = await tickerMap();
  } catch (e) {
    // This is the failure that must never read as "no companies are cheap".
    return Response.json({
      error: "edgar_unreachable",
      detail: e instanceof EdgarError ? e.message : (e as Error).message,
      note:
        "Nothing was screened. This is a failure to read EDGAR, not a finding " +
        "about any company, and the stored screen is unchanged.",
    }, { status: 503 });
  }

  const outcomes: Outcome[] = [];

  for (const ticker of queue) {
    if (Date.now() - started > WORK_BUDGET_MS) break;

    const entry = map.get(ticker);
    if (!entry) {
      await store(db, { ticker, failure: `not in SEC's ticker map` });
      outcomes.push({ ticker, ok: false, detail: "not an SEC filer under this ticker" });
      continue;
    }

    try {
      const [sub, facts] = await Promise.all([
        submissions(entry.cik),
        companyFacts(entry.cik),
      ]);

      // The price comes from the same stored bar that put this company in the
      // universe, so the screen agrees with the rest of the app rather than
      // introducing a second source that disagrees with the first.
      const price = priceOf.get(ticker) ?? null;

      const company = toCompany(ticker, sub, facts, price);
      const scored = assess(company);
      const filings = filingsFrom(sub, ["10-K", "20-F", "40-F"]).slice(0, 12);

      const wrote = await store(db, {
        ticker,
        cik: company.cik,
        name: company.name,
        industry: company.industry,
        city: company.city,
        state: company.state,
        country: company.country,
        price,
        shares: company.sharesOutstanding,
        score: scored.score,
        payload: {
          valuation: scored.valuation,
          reasons: scored.reasons,
          warnings: scored.warnings,
          years: company.years,
          filings,
          incorporated: sub.stateOfIncorporationDescription ?? sub.stateOfIncorporation ?? null,
          fiscalYearEnd: sub.fiscalYearEnd ?? null,
          exchanges: sub.exchanges ?? null,
          sic: sub.sic ?? null,
        },
        failure: null,
      });

      outcomes.push(
        wrote
          ? { ticker, ok: false, detail: `read it, but could not store it: ${wrote}` }
          : { ticker, ok: true, detail: `${company.years.length} filed years, score ${scored.score}` },
      );
    } catch (e) {
      const detail = e instanceof EdgarError ? e.message : (e as Error).message;
      await store(db, { ticker, failure: detail });
      outcomes.push({ ticker, ok: false, detail });
    }

    await new Promise(r => setTimeout(r, PAUSE_MS));
  }

  const screened = outcomes.filter(o => o.ok).length;
  const remaining = pending.length - screened;

  return Response.json({
    screened,
    failed: outcomes.length - screened,
    remaining: Math.max(0, remaining),
    universe: universe.length,
    ms: Date.now() - started,
    outcomes,
    // Said plainly, because a caller that reads "screened: 0" with a 200 has
    // no way to tell a finished job from a broken one.
    next: remaining > 0
      ? `${remaining} companies still to read. Call this again.`
      : "The universe is covered.",
  });
}

type Row = {
  ticker: string;
  cik?: string | null; name?: string | null; industry?: string | null;
  city?: string | null; state?: string | null; country?: string | null;
  price?: number | null; shares?: number | null; score?: number | null;
  payload?: unknown; failure?: string | null;
};

/**
 * Write one company's result.
 *
 * A failure is stored rather than skipped. A company missing from the screen
 * because it could not be read looks identical to one that was read and found
 * uninteresting — and only one of those is our problem to fix.
 */
async function store(db: ReturnType<typeof supabaseAdmin>, row: Row): Promise<string | null> {
  const { error } = await db.from("value_screen").upsert(
    { ...row, screened_at: new Date().toISOString() },
    { onConflict: "ticker" },
  );
  // A write that fails silently looks exactly like a read that never
  // progresses: the same companies come back next call, for ever. Returning
  // the reason means the caller can say so instead of looping.
  return error ? error.message : null;
}
