import { describe, it, expect } from "vitest";
import {
  padCik, userAgent, edgarJson, EdgarError, tickerMap,
  filingsFrom, annualByYear, fiscalYears, sharesOutstanding, toCompany,
  CONCEPTS, placeFrom, cikFile, companyFacts, submissions, type CompanyFacts, type Submissions,
} from "../secEdgar";

// A fetch that serves exactly what a test says EDGAR served.
const serving = (body: string, init: { status?: number; ok?: boolean } = {}) =>
  (async () => ({
    ok: init.ok ?? (init.status ?? 200) < 400,
    status: init.status ?? 200,
    text: async () => body,
  })) as unknown as typeof fetch;

const failing = (message: string) =>
  (async () => { throw new Error(message); }) as unknown as typeof fetch;

/** One reported fact, in EDGAR's shape. */
const fact = (over: Record<string, unknown> = {}) => ({
  val: 100, end: "2024-12-31", fy: 2024, fp: "FY", form: "10-K",
  filed: "2025-02-01", accn: "0000000000-25-000001", ...over,
});

const factsWith = (concepts: Record<string, unknown[]>, tax = "us-gaap"): CompanyFacts => ({
  cik: 1, entityName: "Test Co",
  facts: {
    [tax]: Object.fromEntries(
      Object.entries(concepts).map(([k, rows]) => [k, { label: k, units: { USD: rows } }]),
    ),
  },
} as CompanyFacts);

describe("padCik", () => {
  it("pads to the ten digits EDGAR's paths use", () => {
    expect(padCik(320193)).toBe("0000320193");
    expect(padCik("320193")).toBe("0000320193");
    expect(padCik("CIK0000320193")).toBe("0000320193");
  });

  it("refuses something that is not a CIK, rather than padding nothing", () => {
    expect(() => padCik("")).toThrow();
    expect(() => padCik("abc")).toThrow();
  });
});

describe("userAgent", () => {
  it("carries a contact address when one is configured, as SEC asks", () => {
    expect(userAgent("someone@example.com")).toBe("Traxora/1.0 (someone@example.com)");
  });

  it("falls back to the project URL rather than inventing an address", () => {
    const ua = userAgent(undefined);
    expect(ua).toContain("Traxora/1.0");
    expect(ua).toContain("github.com");
    expect(ua).not.toContain("@");
  });
});

describe("edgarJson", () => {
  const ok = (b: unknown) => typeof b === "object" && b !== null;

  it("returns the parsed body when EDGAR serves JSON", async () => {
    const body = await edgarJson<{ a: number }>("u", ok, { fetch: serving('{"a":1}') });
    expect(body).toEqual({ a: 1 });
  });

  // The failure this whole module is built around: SEC's refusal page is HTML
  // and arrives with a 200, so JSON.parse never gets a chance to complain and
  // a lenient parser reads it as a company with nothing on file.
  it("recognises SEC's undeclared-tool page even when it arrives as a 200", async () => {
    const page = '<!DOCTYPE html><html><head><title>SEC.gov | Request Originates from an Undeclared Automated Tool</title></head><body>To allow for equitable access to all users, SEC reserves the right to limit requests.</body></html>';
    await expect(edgarJson("u", ok, { fetch: serving(page, { status: 200 }) }))
      .rejects.toThrow(/undeclared automated tool/i);
  });

  it("recognises the rate-threshold page, which is what a shared cloud IP gets", async () => {
    const page = '<!DOCTYPE html><html><head><title>SEC.gov | Request Rate Threshold Exceeded</title></head><body>equitable access</body></html>';
    await expect(edgarJson("u", ok, { fetch: serving(page, { status: 403, ok: false }) }))
      .rejects.toThrow(/HTTP 403/);
  });

  it("reports an HTML page served where JSON belongs", async () => {
    await expect(edgarJson("u", ok, { fetch: serving("<html><body>maintenance</body></html>") }))
      .rejects.toThrow(/HTML page where JSON was expected/);
  });

  it("reports a body that is not JSON at all", async () => {
    await expect(edgarJson("u", ok, { fetch: serving("not json") }))
      .rejects.toThrow(/not JSON/);
  });

  // JSON of the wrong shape is the other way a refusal passes for data.
  it("refuses JSON that is not the shape the endpoint returns", async () => {
    await expect(edgarJson("u", b => "facts" in (b as object), { fetch: serving('{"other":1}') }))
      .rejects.toThrow(/not the shape/);
  });

  it("reports an unreachable host as unreachable, not as empty", async () => {
    await expect(edgarJson("u", ok, { fetch: failing("ENOTFOUND data.sec.gov") }))
      .rejects.toThrow(/could not reach EDGAR/);
  });

  it("carries the url and status on the error, so a failure can be chased", async () => {
    try {
      await edgarJson("https://data.sec.gov/x", ok, { fetch: serving("nope", { status: 500, ok: false }) });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EdgarError);
      expect((e as EdgarError).url).toBe("https://data.sec.gov/x");
      expect((e as EdgarError).status).toBe(500);
    }
  });
});

describe("tickerMap", () => {
  const rows = (n: number) => JSON.stringify(
    Object.fromEntries(Array.from({ length: n }, (_, i) =>
      [String(i), { cik_str: 1000 + i, ticker: `T${i}`, title: `Co ${i}` }])),
  );

  it("rebuilds SEC's row-keyed object into a map keyed by ticker", async () => {
    const m = await tickerMap({ fetch: serving(rows(1200)) });
    expect(m.size).toBe(1200);
    expect(m.get("T5")).toEqual({ cik: "0000001005", ticker: "T5", title: "Co 5" });
  });

  it("uppercases the key, so a lowercase ticker still finds its filer", async () => {
    const m = await tickerMap({ fetch: serving(JSON.stringify(
      Object.fromEntries(Array.from({ length: 1100 }, (_, i) =>
        [String(i), { cik_str: i, ticker: i === 0 ? "aapl" : `t${i}`, title: "x" }])),
    )) });
    expect(m.get("AAPL")).toBeDefined();
  });

  // A truncated map would screen a handful of companies and look like a screen
  // that simply found nothing worth flagging.
  it("refuses a suspiciously small map rather than screening six companies", async () => {
    await expect(tickerMap({ fetch: serving(rows(6)) })).rejects.toThrow(/not the shape/);
  });
});

describe("filingsFrom", () => {
  const sub = {
    cik: "320193",
    filings: {
      recent: {
        form: ["10-Q", "10-K", "8-K", "10-K"],
        accessionNumber: [
          "0000320193-25-000070", "0000320193-24-000123",
          "0000320193-24-000050", "0000320193-23-000106",
        ],
        primaryDocument: ["aapl-q.htm", "aapl-20240928.htm", "ea8k.htm", "aapl-20230930.htm"],
        reportDate: ["2025-06-28", "2024-09-28", "2024-05-01", "2023-09-30"],
        filingDate: ["2025-08-01", "2024-11-01", "2024-05-02", "2023-11-03"],
        primaryDocDescription: ["10-Q", "10-K", "8-K", "10-K"],
      },
    },
  } as unknown as Submissions;

  it("reads the parallel arrays by index together", () => {
    const all = filingsFrom(sub);
    expect(all).toHaveLength(4);
    expect(all[1].form).toBe("10-K");
    expect(all[1].reportDate).toBe("2024-09-28");
    expect(all[1].filingDate).toBe("2024-11-01");
  });

  it("filters to the forms asked for", () => {
    const tenKs = filingsFrom(sub, ["10-K"]);
    expect(tenKs).toHaveLength(2);
    expect(tenKs.every(f => f.form === "10-K")).toBe(true);
  });

  // The URL is the deliverable: a reader clicking through to the audited
  // document is how they get the auditor's opinion, which the XBRL figures
  // do not contain.
  it("builds the Archives URL from the accession number with its dashes stripped", () => {
    expect(filingsFrom(sub, ["10-K"])[0].url)
      .toBe("https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/aapl-20240928.htm");
  });

  it("builds an index URL too, since that page lists every exhibit", () => {
    expect(filingsFrom(sub, ["10-K"])[0].indexUrl)
      .toBe("https://www.sec.gov/Archives/edgar/data/320193/000032019324000123/0000320193-24-000123-index.htm");
  });

  it("strips the padding from the CIK, which the Archives path does not use", () => {
    const padded = { ...sub, cik: "0000320193" } as Submissions;
    expect(filingsFrom(padded, ["10-K"])[0].url).toContain("/data/320193/");
  });

  // A link that 404s reads as a missing filing rather than as our mistake.
  it("falls back to the index page when no primary document was named", () => {
    const noDoc = {
      cik: "320193",
      filings: { recent: {
        form: ["10-K"],
        accessionNumber: ["0000320193-24-000123"],
        primaryDocument: [null],
        reportDate: ["2024-09-28"], filingDate: ["2024-11-01"], primaryDocDescription: [null],
      } },
    } as unknown as Submissions;
    expect(filingsFrom(noDoc)[0].url).toContain("-index.htm");
  });

  it("is empty rather than throwing when a filer has no recent filings", () => {
    expect(filingsFrom({ cik: "1" } as Submissions)).toEqual([]);
    expect(filingsFrom({ cik: "1", filings: { recent: {} } } as unknown as Submissions)).toEqual([]);
  });

  it("skips a row missing the parts a link needs", () => {
    const ragged = {
      cik: "1",
      filings: { recent: { form: ["10-K", "10-K"], accessionNumber: ["0000000001-24-000001", null] } },
    } as unknown as Submissions;
    expect(filingsFrom(ragged)).toHaveLength(1);
  });
});

describe("annualByYear", () => {
  it("reads a concept's annual values by fiscal year", () => {
    const f = factsWith({ Assets: [fact({ val: 500, fy: 2024 }), fact({ val: 400, fy: 2023, end: "2023-12-31" })] });
    const m = annualByYear(f, CONCEPTS.assets);
    expect(m.get(2024)?.val).toBe(500);
    expect(m.get(2023)?.val).toBe(400);
  });

  // The error that would understate a year's profit roughly fourfold, silently.
  it("ignores a quarter's figure sitting in the same array as the year's", () => {
    const f = factsWith({ NetIncomeLoss: [
      fact({ val: 100, start: "2024-01-01", end: "2024-12-31", fy: 2024 }),  // the year
      fact({ val: 25,  start: "2024-10-01", end: "2024-12-31", fy: 2024 }),  // one quarter
    ] });
    expect(annualByYear(f, CONCEPTS.netIncome).get(2024)?.val).toBe(100);
  });

  it("keeps a durational figure only when it spans about a year", () => {
    const f = factsWith({ Revenues: [
      fact({ val: 10, start: "2024-01-01", end: "2024-03-31", fy: 2024 }),   // a quarter
      fact({ val: 20, start: "2023-07-01", end: "2024-06-30", fy: 2024 }),   // 366 days, kept
    ] });
    expect(annualByYear(f, CONCEPTS.revenue).get(2024)?.val).toBe(20);
  });

  it("keeps a balance-sheet figure, which has no start date at all", () => {
    const f = factsWith({ Assets: [fact({ val: 500, start: undefined })] });
    expect(annualByYear(f, CONCEPTS.assets).get(2024)?.val).toBe(500);
  });

  it("ignores figures filed on a quarterly report", () => {
    const f = factsWith({ Assets: [fact({ val: 500, form: "10-Q" })] });
    expect(annualByYear(f, CONCEPTS.assets).size).toBe(0);
  });

  it("accepts a foreign filer's annual report", () => {
    const f = factsWith({ Assets: [fact({ val: 500, form: "20-F" })] });
    expect(annualByYear(f, CONCEPTS.assets).get(2024)?.val).toBe(500);
  });

  it("accepts an amended annual report", () => {
    const f = factsWith({ Assets: [fact({ val: 500, form: "10-K/A" })] });
    expect(annualByYear(f, CONCEPTS.assets).get(2024)?.val).toBe(500);
  });

  // A year appears in several filings. The restated figure is the true one.
  it("prefers the most recently filed value when a year was restated", () => {
    const f = factsWith({ Assets: [
      fact({ val: 400, fy: 2023, end: "2023-12-31", filed: "2024-02-01" }),
      fact({ val: 390, fy: 2023, end: "2023-12-31", filed: "2025-02-01" }),  // restated
    ] });
    expect(annualByYear(f, CONCEPTS.assets).get(2023)?.val).toBe(390);
  });

  it("keeps the original when the restatement is the older filing", () => {
    const f = factsWith({ Assets: [
      fact({ val: 390, fy: 2023, end: "2023-12-31", filed: "2025-02-01" }),
      fact({ val: 400, fy: 2023, end: "2023-12-31", filed: "2024-02-01" }),
    ] });
    expect(annualByYear(f, CONCEPTS.assets).get(2023)?.val).toBe(390);
  });

  // The difference between a market-wide screen and one that works on Apple.
  it("falls back to the next concept name when the first was not filed", () => {
    const f = factsWith({ SalesRevenueNet: [fact({ val: 900, start: "2024-01-01" })] });
    expect(annualByYear(f, CONCEPTS.revenue).get(2024)?.val).toBe(900);
  });

  it("does not mix vocabularies across years, which would break comparability", () => {
    // Both concepts present: the preferred one wins outright rather than
    // years being stitched together from whichever happened to be filed.
    const f = factsWith({
      RevenueFromContractWithCustomerExcludingAssessedTax: [fact({ val: 900, start: "2024-01-01", fy: 2024 })],
      Revenues: [fact({ val: 800, start: "2023-01-01", end: "2023-12-31", fy: 2023 })],
    });
    const m = annualByYear(f, CONCEPTS.revenue);
    expect(m.get(2024)?.val).toBe(900);
    expect(m.has(2023)).toBe(false);
  });

  it("looks beyond us-gaap, since foreign filers report under IFRS", () => {
    const f = factsWith({ Assets: [fact({ val: 700, form: "20-F" })] }, "ifrs-full");
    expect(annualByYear(f, CONCEPTS.assets).get(2024)?.val).toBe(700);
  });

  it("ignores a value that is not a finite number", () => {
    const f = factsWith({ Assets: [fact({ val: null }), fact({ val: 500, fy: 2023, end: "2023-12-31" })] });
    const m = annualByYear(f, CONCEPTS.assets);
    expect(m.has(2024)).toBe(false);
    expect(m.get(2023)?.val).toBe(500);
  });

  it("is empty for a concept nobody filed", () => {
    expect(annualByYear(factsWith({}), CONCEPTS.assets).size).toBe(0);
    expect(annualByYear({} as CompanyFacts, CONCEPTS.assets).size).toBe(0);
  });
});

describe("fiscalYears", () => {
  it("returns years newest first", () => {
    const f = factsWith({ Assets: [
      fact({ val: 1, fy: 2022, end: "2022-12-31" }),
      fact({ val: 2, fy: 2024, end: "2024-12-31" }),
      fact({ val: 3, fy: 2023, end: "2023-12-31" }),
    ] });
    expect(fiscalYears(f).map(y => y.year)).toEqual([2024, 2023, 2022]);
  });

  // Banks and insurers routinely omit a total-liabilities line; the accounting
  // identity supplies it exactly, so deriving it is not a guess.
  it("derives total liabilities from the balance-sheet total less equity", () => {
    const f = factsWith({
      LiabilitiesAndStockholdersEquity: [fact({ val: 1000 })],
      StockholdersEquity: [fact({ val: 300 })],
    });
    expect(fiscalYears(f)[0].liabilities).toBe(700);
  });

  it("derives liabilities from assets when that is the only total filed", () => {
    const f = factsWith({ Assets: [fact({ val: 1000 })], StockholdersEquity: [fact({ val: 250 })] });
    expect(fiscalYears(f)[0].liabilities).toBe(750);
  });

  it("prefers a filed liabilities figure over a derived one", () => {
    const f = factsWith({
      Assets: [fact({ val: 1000 })],
      Liabilities: [fact({ val: 690 })],
      StockholdersEquity: [fact({ val: 300 })],
    });
    expect(fiscalYears(f)[0].liabilities).toBe(690);
  });

  it("leaves liabilities null when neither a total nor equity was filed", () => {
    expect(fiscalYears(factsWith({ Assets: [fact({ val: 1000 })] }))[0].liabilities).toBeNull();
  });

  it("adds goodwill and other intangibles together", () => {
    const f = factsWith({
      Goodwill: [fact({ val: 100 })],
      IntangibleAssetsNetExcludingGoodwill: [fact({ val: 40 })],
    });
    expect(fiscalYears(f)[0].intangibles).toBe(140);
  });

  it("prefers a combined intangibles figure where the filer reported one", () => {
    const f = factsWith({
      IntangibleAssetsNetIncludingGoodwill: [fact({ val: 150 })],
      Goodwill: [fact({ val: 100 })],
    });
    expect(fiscalYears(f)[0].intangibles).toBe(150);
  });

  it("adds long-term and current debt together", () => {
    const f = factsWith({
      LongTermDebtNoncurrent: [fact({ val: 800 })],
      LongTermDebtCurrent: [fact({ val: 200 })],
    });
    expect(fiscalYears(f)[0].debt).toBe(1000);
  });

  it("reports debt from one component when only one was filed, rather than null", () => {
    expect(fiscalYears(factsWith({ LongTermDebtNoncurrent: [fact({ val: 800 })] }))[0].debt).toBe(800);
  });

  it("leaves debt null for a filer that reported none of its components", () => {
    expect(fiscalYears(factsWith({ Assets: [fact({ val: 1 })] }))[0].debt).toBeNull();
  });

  // A fiscal year need not be a calendar year — Apple's runs October to
  // September — so the end date comes from the filing rather than the year.
  it("takes the period end from whichever concept carried one", () => {
    const f = factsWith({ NetIncomeLoss: [fact({ val: 5, start: "2023-10-01", end: "2024-09-28" })] });
    expect(fiscalYears(f)[0].end).toBe("2024-09-28");
  });

  it("accepts a 52/53-week fiscal year, which retailers file", () => {
    // 2023-01-29 to 2024-02-03 is 370 days — a 53-week year, not a mistake.
    const f = factsWith({ Revenues: [fact({ val: 90, start: "2023-01-29", end: "2024-02-03", fy: 2023 })] });
    expect(fiscalYears(f)[0].revenue).toBe(90);
  });

  it("is empty for a filer with no facts at all", () => {
    expect(fiscalYears({} as CompanyFacts)).toEqual([]);
  });
});

describe("sharesOutstanding", () => {
  it("takes the most recent cover-page count", () => {
    const f = {
      facts: { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [
        { val: 15_000_000_000, end: "2024-10-18", form: "10-K" },
        { val: 15_500_000_000, end: "2025-10-17", form: "10-K" },
      ] } } } },
    } as unknown as CompanyFacts;
    expect(sharesOutstanding(f)).toBe(15_500_000_000);
  });

  it("reads a count from a quarterly cover page too, since that is the freshest", () => {
    const f = {
      facts: { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [
        { val: 1_000, end: "2025-06-28", form: "10-Q" },
      ] } } } },
    } as unknown as CompanyFacts;
    expect(sharesOutstanding(f)).toBe(1_000);
  });

  it("ignores a zero or negative count", () => {
    const f = {
      facts: { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [
        { val: 0, end: "2025-01-01", form: "10-K" },
      ] } } } },
    } as unknown as CompanyFacts;
    expect(sharesOutstanding(f)).toBeNull();
  });

  it("is null when no share count was filed", () => {
    expect(sharesOutstanding(factsWith({ Assets: [fact()] }))).toBeNull();
  });
});

describe("toCompany", () => {
  const sub = {
    cik: "320193", name: "Apple Inc.", sic: "3571",
    sicDescription: "Electronic Computers",
    addresses: { business: { city: "Cupertino", stateOrCountry: "CA", stateOrCountryDescription: "California", street1: "One Apple Park Way" } },
  } as unknown as Submissions;

  it("carries who they are and where, from the filing's own cover data", () => {
    const c = toCompany("aapl", sub, factsWith({ Assets: [fact({ val: 1 })] }), 250);
    expect(c.ticker).toBe("AAPL");
    expect(c.cik).toBe("0000320193");
    expect(c.name).toBe("Apple Inc.");
    expect(c.industry).toBe("Electronic Computers");
    expect(c.city).toBe("Cupertino");
    expect(c.state).toBe("California");
    expect(c.price).toBe(250);
  });

  it("falls back to the ticker rather than leaving a company unnamed", () => {
    const c = toCompany("xyz", { cik: "1" } as Submissions, {} as CompanyFacts, null);
    expect(c.name).toBe("XYZ");
  });

  it("carries a null price through rather than inventing one", () => {
    expect(toCompany("x", sub, {} as CompanyFacts, null).price).toBeNull();
  });
});

describe("placeFrom", () => {
  it("reads a US state as a state, and names the country", () => {
    expect(placeFrom({ stateOrCountry: "CA", stateOrCountryDescription: "California" }))
      .toEqual({ state: "California", country: "United States" });
  });

  // EDGAR puts a state and a country in one field, so without this a filer in
  // Ireland shows "Ireland" where a reader is looking for a state.
  it("reads a country code as a country, not as a state", () => {
    expect(placeFrom({ stateOrCountry: "L2", stateOrCountryDescription: "Ireland" }))
      .toEqual({ state: null, country: "Ireland" });
  });

  it("falls back to the raw code when no description was filed", () => {
    expect(placeFrom({ stateOrCountry: "TX" })).toEqual({ state: "TX", country: "United States" });
  });

  it("is empty when no address was filed", () => {
    expect(placeFrom(undefined)).toEqual({ state: null, country: null });
    expect(placeFrom({})).toEqual({ state: null, country: null });
  });
});

describe("the URLs EDGAR actually serves", () => {
  // This is the bug that got through: both endpoints were built from the
  // padded CIK alone and 404'd. A 404 from a reachable host reads like a
  // company that does not exist, not like a URL built wrong — so it survived
  // every offline test and only showed up once EDGAR could be reached.
  const served: string[] = [];
  const spy = (async (url: string) => {
    served.push(url);
    return { ok: true, status: 200, text: async () => '{"cik":"320193","facts":{}}' };
  }) as unknown as typeof fetch;

  it("asks for submissions with the CIK prefix", async () => {
    served.length = 0;
    await submissions("320193", { fetch: spy });
    expect(served[0]).toBe("https://data.sec.gov/submissions/CIK0000320193.json");
  });

  it("asks for company facts with the CIK prefix", async () => {
    served.length = 0;
    await companyFacts("320193", { fetch: spy });
    expect(served[0]).toBe("https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json");
  });

  it("builds the filename from any form of the id", () => {
    expect(cikFile(320193)).toBe("CIK0000320193");
    expect(cikFile("0000320193")).toBe("CIK0000320193");
    expect(cikFile("CIK0000320193")).toBe("CIK0000320193");
  });
});
