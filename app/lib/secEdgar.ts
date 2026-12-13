// Reading audited company financials from SEC EDGAR.
//
// Every figure this returns was filed with the SEC in a 10-K or 10-Q and signed
// off by the company's officers, with the annual ones audited by an independent
// accounting firm. That is a different thing from a data vendor's summary, and
// it is why the screen uses this source: nobody is interpreting the numbers
// between the filing and us.
//
// One honest limit, stated here so it is not overstated anywhere else: EDGAR's
// XBRL API gives the FIGURES from audited filings, not the auditor's opinion.
// Whether the auditor flagged a going-concern doubt, or qualified the opinion,
// is prose inside the filing document. So the screen links the document itself
// for every year — that link is how a reader gets the opinion.
//
// ── Three things here are harder than they look ─────────────────────────────
//
// 1. SEC refuses callers it considers undeclared, and refuses them with an
//    HTML page served as HTTP 200. Parsed, that page looks like a company
//    with no filings. Every response is therefore checked for being the thing
//    it claims to be, and a refusal throws rather than returning nothing.
//
// 2. Filers do not share a vocabulary. A bank, a carmaker and a software
//    company tag revenue with different us-gaap concepts, and a parser written
//    against one filer's tags reads every other filer as having filed nothing.
//    So each field is a LIST of concepts tried in order, plus, where the
//    accounting allows it, a figure derived from others.
//
// 3. Annual and quarterly figures live in the same array. An income statement
//    concept carries `start` and `end`; a quarter's net income sits beside the
//    year's in the same list. Taking the wrong one understates a year's profit
//    by roughly a factor of four, silently. So durational figures are accepted
//    only when the period they cover is about a year long.

import type { Company, FiscalYear } from "./valueScreen";

// ── Fetching ────────────────────────────────────────────────────────────────

/**
 * Thrown when EDGAR did not serve what was asked for.
 *
 * Separate from "this company has no such figure" on purpose: the first is our
 * problem to fix and must be shown to the reader as a failure, the second is a
 * fact about the company.
 */
export class EdgarError extends Error {
  constructor(message: string, readonly url: string, readonly status?: number) {
    super(message);
    this.name = "EdgarError";
  }
}

/**
 * The User-Agent SEC asks for.
 *
 * Its fair-access policy asks callers to identify themselves with a name and a
 * contact address. The address comes from the environment so that no personal
 * address is committed to the repository; without one we send the tool name
 * and project URL, which is honest about who we are even if SEC may refuse it.
 */
export function userAgent(contact = process.env.SEC_CONTACT_EMAIL): string {
  const base = "Traxora/1.0";
  return contact
    ? `${base} (${contact})`
    : `${base} (+https://github.com/thecompetitormindset-netizen/Traxora-ai)`;
}

type Fetcher = typeof fetch;

/**
 * Fetch JSON from EDGAR, refusing to treat a rejection as data.
 *
 * `expect` is a predicate on the parsed body. It exists because EDGAR's
 * refusal page and a genuinely empty result both parse without throwing, and
 * only the caller knows what a real answer looks like.
 */
export async function edgarJson<T>(
  url: string,
  expect: (body: unknown) => boolean,
  deps: { fetch?: Fetcher; contact?: string } = {},
): Promise<T> {
  const f = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(url, {
      headers: { "User-Agent": userAgent(deps.contact), Accept: "application/json" },
      redirect: "follow",
    });
  } catch (e) {
    throw new EdgarError(`could not reach EDGAR: ${(e as Error).message}`, url);
  }

  if (!res.ok) throw new EdgarError(`EDGAR returned HTTP ${res.status}`, url, res.status);

  const text = await res.text();

  // The refusal page is HTML. Catching it by shape rather than by status is
  // the whole point: SEC serves it with 200.
  const head = text.slice(0, 200).trimStart().toLowerCase();
  if (head.startsWith("<!doctype") || head.startsWith("<html")) {
    const declined = /undeclared automated tool|request rate|equitable access/i.test(text);
    throw new EdgarError(
      declined
        ? "SEC declined the request as an undeclared automated tool — it wants a contact address in the User-Agent (set SEC_CONTACT_EMAIL)"
        : "EDGAR served an HTML page where JSON was expected",
      url,
      res.status,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new EdgarError(
      `EDGAR served ${text.length} bytes that are not JSON`,
      url,
      res.status,
    );
  }

  if (!expect(body)) {
    throw new EdgarError("EDGAR served JSON that is not the shape this endpoint returns", url, res.status);
  }
  return body as T;
}

/** EDGAR identifies filers by a ten-digit, zero-padded CIK. */
export function padCik(cik: string | number): string {
  const digits = String(cik).replace(/\D/g, "");
  if (!digits) throw new Error(`not a CIK: ${cik}`);
  return digits.padStart(10, "0");
}

/**
 * The filename EDGAR's JSON endpoints use: the padded CIK with a "CIK" prefix.
 *
 * Both endpoints 404 without the prefix, and a 404 from a reachable host reads
 * like a company that does not exist rather than a URL built wrong. This is a
 * function rather than a string written twice because it WAS written twice,
 * and the prefix was left off both times.
 */
export function cikFile(cik: string | number): string {
  return `CIK${padCik(cik)}`;
}

// ── The ticker → CIK map ────────────────────────────────────────────────────

export type TickerEntry = { cik: string; ticker: string; title: string };

/**
 * Every ticker SEC knows about, which is how a ticker becomes a filer.
 *
 * Returned as a map keyed by upper-case ticker. SEC serves this as an object
 * keyed by row number, not an array, which is why it is rebuilt here.
 */
export async function tickerMap(deps: { fetch?: Fetcher; contact?: string } = {}): Promise<Map<string, TickerEntry>> {
  const raw = await edgarJson<Record<string, { cik_str: number; ticker: string; title: string }>>(
    "https://www.sec.gov/files/company_tickers.json",
    // A real map has thousands of entries. A handful means something went
    // wrong upstream, and silently screening six companies would look like a
    // screen that simply found nothing.
    b => typeof b === "object" && b !== null && Object.keys(b as object).length > 1000,
    deps,
  );

  const out = new Map<string, TickerEntry>();
  for (const row of Object.values(raw)) {
    if (!row?.ticker || row.cik_str == null) continue;
    out.set(row.ticker.toUpperCase(), {
      cik: padCik(row.cik_str),
      ticker: row.ticker.toUpperCase(),
      title: row.title ?? row.ticker,
    });
  }
  return out;
}

// ── Who the company is, and where ───────────────────────────────────────────

type Address = {
  street1?: string | null; street2?: string | null;
  city?: string | null; stateOrCountry?: string | null;
  zipCode?: string | null; stateOrCountryDescription?: string | null;
};

export type Submissions = {
  cik: string;
  name?: string;
  sic?: string;
  sicDescription?: string;
  entityType?: string;
  stateOfIncorporation?: string;
  stateOfIncorporationDescription?: string;
  fiscalYearEnd?: string;
  tickers?: string[];
  exchanges?: string[];
  addresses?: { business?: Address; mailing?: Address };
  filings?: {
    recent?: Record<string, unknown[]>;
    files?: { name: string; filingCount: number; filingFrom: string; filingTo: string }[];
  };
};

export async function submissions(cik: string, deps: { fetch?: Fetcher; contact?: string } = {}): Promise<Submissions> {
  return edgarJson<Submissions>(
    `https://data.sec.gov/submissions/${cikFile(cik)}.json`,
    b => typeof b === "object" && b !== null && "cik" in (b as object),
    deps,
  );
}

/** One filed document, with a link to the thing itself. */
export type Filing = {
  form: string;
  /** Period the report covers. */
  reportDate: string | null;
  /** Date it was filed, which can be months later. */
  filingDate: string | null;
  accession: string;
  /** The document a reader should open. */
  url: string;
  /** The filing's index page, which lists every exhibit including the audit. */
  indexUrl: string;
  description: string | null;
};

/**
 * The filings themselves, newest first.
 *
 * EDGAR returns `filings.recent` as parallel arrays — `form[i]` goes with
 * `accessionNumber[i]` and `primaryDocument[i]` — so they are read by index
 * together. A document's URL is the accession number with its dashes stripped,
 * under the filer's numeric CIK.
 */
export function filingsFrom(sub: Submissions, forms?: string[]): Filing[] {
  const r = sub.filings?.recent;
  if (!r) return [];

  const col = (k: string): unknown[] => (Array.isArray(r[k]) ? r[k] : []);
  const form = col("form"), acc = col("accessionNumber"), doc = col("primaryDocument");
  const report = col("reportDate"), filed = col("filingDate"), desc = col("primaryDocDescription");

  // The numeric CIK without padding is what the Archives path uses.
  const numeric = String(sub.cik ?? "").replace(/\D/g, "").replace(/^0+/, "") || "0";

  const want = forms ? new Set(forms.map(f => f.toUpperCase())) : null;
  const out: Filing[] = [];

  for (let i = 0; i < form.length; i++) {
    const f = typeof form[i] === "string" ? (form[i] as string) : null;
    const a = typeof acc[i] === "string" ? (acc[i] as string) : null;
    if (!f || !a) continue;
    if (want && !want.has(f.toUpperCase())) continue;

    const bare = a.replace(/-/g, "");
    const primary = typeof doc[i] === "string" ? (doc[i] as string) : null;
    const dir = `https://www.sec.gov/Archives/edgar/data/${numeric}/${bare}`;

    out.push({
      form: f,
      reportDate: typeof report[i] === "string" ? (report[i] as string) : null,
      filingDate: typeof filed[i] === "string" ? (filed[i] as string) : null,
      accession: a,
      // Without a primary document name, the index page still gets the reader
      // to the filing — better than a link that 404s.
      url: primary ? `${dir}/${primary}` : `${dir}/${a}-index.htm`,
      indexUrl: `${dir}/${a}-index.htm`,
      description: typeof desc[i] === "string" ? (desc[i] as string) : null,
    });
  }
  return out;
}

// ── The figures ─────────────────────────────────────────────────────────────

/** One reported value, as EDGAR gives it. */
type Fact = {
  start?: string;
  end?: string;
  val?: number;
  fy?: number;
  fp?: string;
  form?: string;
  filed?: string;
  accn?: string;
  frame?: string;
};

export type CompanyFacts = {
  cik?: number;
  entityName?: string;
  facts?: Record<string, Record<string, { label?: string; units?: Record<string, Fact[]> }>>;
};

export async function companyFacts(cik: string, deps: { fetch?: Fetcher; contact?: string } = {}): Promise<CompanyFacts> {
  return edgarJson<CompanyFacts>(
    `https://data.sec.gov/api/xbrl/companyfacts/${cikFile(cik)}.json`,
    b => typeof b === "object" && b !== null && "facts" in (b as object),
    deps,
  );
}

/**
 * Concepts to try for each figure, in order of preference.
 *
 * This list is the difference between a screen that works on the whole market
 * and one that works on Apple. The same line of a balance sheet carries a
 * different us-gaap tag depending on who filed it — banks report cash as
 * `CashAndDueFromBanks`, companies that adopted the 2018 revenue standard
 * report revenue as `RevenueFromContractWithCustomer...`, and older filings
 * use `SalesRevenueNet`.
 */
export const CONCEPTS = {
  assets: ["Assets"],
  liabilities: ["Liabilities"],
  equity: [
    "StockholdersEquity",
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  ],
  currentAssets: ["AssetsCurrent"],
  currentLiabilities: ["LiabilitiesCurrent"],
  cash: [
    "CashAndCashEquivalentsAtCarryingValue",
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    "CashAndDueFromBanks",
    "CashCashEquivalentsAndShortTermInvestments",
  ],
  revenue: [
    "RevenueFromContractWithCustomerExcludingAssessedTax",
    "RevenueFromContractWithCustomerIncludingAssessedTax",
    "Revenues",
    "SalesRevenueNet",
    "RevenuesNetOfInterestExpense",
  ],
  netIncome: [
    "NetIncomeLoss",
    "ProfitLoss",
    "NetIncomeLossAvailableToCommonStockholdersBasic",
  ],
  operatingCashFlow: [
    "NetCashProvidedByUsedInOperatingActivities",
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
  ],
  goodwill: ["Goodwill"],
  otherIntangibles: [
    "IntangibleAssetsNetExcludingGoodwill",
    "FiniteLivedIntangibleAssetsNet",
  ],
  intangiblesCombined: ["IntangibleAssetsNetIncludingGoodwill"],
  longTermDebt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  shortTermDebt: ["LongTermDebtCurrent", "ShortTermBorrowings", "DebtCurrent"],
  debtCombined: ["DebtLongtermAndShorttermCombinedAmount"],
  totalWithEquity: ["LiabilitiesAndStockholdersEquity"],
  shares: [
    "EntityCommonStockSharesOutstanding",
    "CommonStockSharesOutstanding",
    "WeightedAverageNumberOfDilutedSharesOutstanding",
  ],
} as const;

/** A durational figure covers about a year. Anything else is a quarter. */
const ANNUAL_DAYS = { min: 300, max: 400 };

function daysBetween(start: string, end: string): number | null {
  const a = Date.parse(start), b = Date.parse(end);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return (b - a) / 86_400_000;
}

/**
 * Pull one concept's annual values, keyed by fiscal year.
 *
 * Two filters do the real work. Durational facts — anything with a `start` —
 * are kept only when they span roughly a year, because a quarter's figure
 * sitting in the same array would otherwise be read as the year's. And where
 * the same fiscal year appears more than once, because a later filing restated
 * it, the most recently filed value wins.
 */
export function annualByYear(
  facts: CompanyFacts,
  concepts: readonly string[],
  taxonomies: readonly string[] = ["us-gaap", "dei", "ifrs-full", "srt"],
): Map<number, { val: number; end: string; filed: string | null; accn: string | null }> {
  const out = new Map<number, { val: number; end: string; filed: string | null; accn: string | null }>();

  for (const concept of concepts) {
    for (const tax of taxonomies) {
      const units = facts.facts?.[tax]?.[concept]?.units;
      if (!units) continue;

      // Prefer plain USD; fall back to any unit that looks like a count of
      // currency or shares rather than a per-share ratio.
      const unitKey = units.USD ? "USD" : (units.shares ? "shares" : Object.keys(units)[0]);
      const rows = unitKey ? units[unitKey] : undefined;
      if (!rows) continue;

      for (const row of rows) {
        if (typeof row.val !== "number" || !Number.isFinite(row.val)) continue;
        if (!row.end) continue;

        // A quarter's figure must never be read as a year's.
        if (row.start) {
          const d = daysBetween(row.start, row.end);
          if (d === null || d < ANNUAL_DAYS.min || d > ANNUAL_DAYS.max) continue;
        }

        // Annual reports only. 10-K and its variants; 20-F and 40-F for
        // foreign filers, which are the annual report in their regimes.
        const form = (row.form ?? "").toUpperCase();
        if (!/^(10-K|20-F|40-F)/.test(form)) continue;

        const fy = typeof row.fy === "number" ? row.fy : Number(row.end.slice(0, 4));
        if (!Number.isFinite(fy)) continue;

        const existing = out.get(fy);
        if (existing) {
          // A restatement filed later supersedes the original.
          const a = row.filed ?? "", b = existing.filed ?? "";
          if (a <= b) continue;
        }
        out.set(fy, {
          val: row.val,
          end: row.end,
          filed: row.filed ?? null,
          accn: row.accn ?? null,
        });
      }
      // The first concept with any data wins; mixing vocabularies across
      // years would produce a series that is not comparable with itself.
      if (out.size > 0) return out;
    }
  }
  return out;
}

const pick = (m: Map<number, { val: number }>, fy: number): number | null =>
  m.has(fy) ? m.get(fy)!.val : null;

/** Add two optional figures, treating a missing one as absent, not zero. */
function add(a: number | null, b: number | null): number | null {
  if (a === null && b === null) return null;
  return (a ?? 0) + (b ?? 0);
}

/**
 * Turn a filer's facts into the per-year series the screen reads.
 *
 * Where a figure was not filed under any of its concepts, it stays null — with
 * two exceptions where the accounting identity lets it be derived exactly:
 * total liabilities from the balance-sheet total less equity, and intangibles
 * from goodwill plus other intangibles.
 */
export function fiscalYears(facts: CompanyFacts): FiscalYear[] {
  const series = {
    assets: annualByYear(facts, CONCEPTS.assets),
    liabilities: annualByYear(facts, CONCEPTS.liabilities),
    equity: annualByYear(facts, CONCEPTS.equity),
    currentAssets: annualByYear(facts, CONCEPTS.currentAssets),
    currentLiabilities: annualByYear(facts, CONCEPTS.currentLiabilities),
    cash: annualByYear(facts, CONCEPTS.cash),
    revenue: annualByYear(facts, CONCEPTS.revenue),
    netIncome: annualByYear(facts, CONCEPTS.netIncome),
    operatingCashFlow: annualByYear(facts, CONCEPTS.operatingCashFlow),
    goodwill: annualByYear(facts, CONCEPTS.goodwill),
    otherIntangibles: annualByYear(facts, CONCEPTS.otherIntangibles),
    intangiblesCombined: annualByYear(facts, CONCEPTS.intangiblesCombined),
    longTermDebt: annualByYear(facts, CONCEPTS.longTermDebt),
    shortTermDebt: annualByYear(facts, CONCEPTS.shortTermDebt),
    debtCombined: annualByYear(facts, CONCEPTS.debtCombined),
    totalWithEquity: annualByYear(facts, CONCEPTS.totalWithEquity),
  };

  const years = new Set<number>();
  for (const m of Object.values(series)) for (const fy of m.keys()) years.add(fy);

  const out: FiscalYear[] = [];
  for (const fy of [...years].sort((a, b) => b - a)) {
    const equity = pick(series.equity, fy);

    // Banks and insurers often omit a total-liabilities line. Assets minus
    // equity is that line, exactly, by the accounting identity.
    let liabilities = pick(series.liabilities, fy);
    if (liabilities === null) {
      const total = pick(series.totalWithEquity, fy) ?? pick(series.assets, fy);
      if (total !== null && equity !== null) liabilities = total - equity;
    }

    const intangibles = pick(series.intangiblesCombined, fy)
      ?? add(pick(series.goodwill, fy), pick(series.otherIntangibles, fy));

    const debt = pick(series.debtCombined, fy)
      ?? add(pick(series.longTermDebt, fy), pick(series.shortTermDebt, fy));

    const end = series.assets.get(fy)?.end
      ?? series.equity.get(fy)?.end
      ?? series.netIncome.get(fy)?.end
      ?? null;

    out.push({
      year: fy,
      end,
      assets: pick(series.assets, fy),
      liabilities,
      equity,
      currentAssets: pick(series.currentAssets, fy),
      currentLiabilities: pick(series.currentLiabilities, fy),
      cash: pick(series.cash, fy),
      debt,
      revenue: pick(series.revenue, fy),
      netIncome: pick(series.netIncome, fy),
      operatingCashFlow: pick(series.operatingCashFlow, fy),
      intangibles,
    });
  }
  return out;
}

/**
 * Shares outstanding, which EDGAR files as a cover-page fact rather than an
 * annual one — so it is read from the most recent value of any form.
 */
export function sharesOutstanding(facts: CompanyFacts): number | null {
  for (const concept of CONCEPTS.shares) {
    for (const tax of ["dei", "us-gaap"]) {
      const units = facts.facts?.[tax]?.[concept]?.units;
      if (!units) continue;
      const rows = units.shares ?? Object.values(units)[0];
      if (!rows?.length) continue;
      const newest = rows
        .filter(r => typeof r.val === "number" && Number.isFinite(r.val) && r.val > 0 && r.end)
        .sort((a, b) => (a.end! < b.end! ? 1 : -1))[0];
      if (newest) return newest.val!;
    }
  }
  return null;
}

/**
 * The US states and territories, because EDGAR puts a state and a country in
 * the same field and only this list tells them apart.
 */
const US_STATES = new Set([
  "AL","AK","AZ","AR","CA","CO","CT","DE","DC","FL","GA","HI","ID","IL","IN","IA",
  "KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM",
  "NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT","VT","VA","WA",
  "WV","WI","WY","AS","GU","MP","PR","VI",
]);

/**
 * Where the company is, split into a state and a country.
 *
 * EDGAR files both in one `stateOrCountry` field — "CA" and "X1" sit in the
 * same place — so a filer outside the US would otherwise show a country code
 * where a reader expects a state.
 */
export function placeFrom(addr: Address | undefined): { state: string | null; country: string | null } {
  if (!addr) return { state: null, country: null };
  const code = addr.stateOrCountry ?? null;
  const described = addr.stateOrCountryDescription ?? code;
  if (!code) return { state: described ?? null, country: null };
  return US_STATES.has(code.toUpperCase())
    ? { state: described ?? code, country: "United States" }
    : { state: null, country: described ?? code };
}

/** Assemble everything the screen needs about one company. */
export function toCompany(
  ticker: string,
  sub: Submissions,
  facts: CompanyFacts,
  price: number | null,
): Company {
  const addr = sub.addresses?.business ?? sub.addresses?.mailing;
  const { state, country } = placeFrom(addr);

  return {
    ticker: ticker.toUpperCase(),
    cik: padCik(sub.cik ?? facts.cik ?? "0"),
    name: sub.name ?? facts.entityName ?? ticker.toUpperCase(),
    industry: sub.sicDescription ?? null,
    city: addr?.city ?? null,
    state,
    country,
    years: fiscalYears(facts),
    sharesOutstanding: sharesOutstanding(facts),
    price,
  };
}
