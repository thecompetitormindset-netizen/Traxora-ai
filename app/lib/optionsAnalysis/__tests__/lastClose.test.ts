import { describe, expect, it } from "vitest";
import { lastSessionClose } from "../../marketTime";
import { buildAnalysisInput, chainAtClose, parseCboeChain, LAST_CLOSE_SOURCE } from "../payload";
import { bsDelta, bsPrice, impliedVol, occId, parseExpiryGroup, parseLastTrade, parseNasdaqChain } from "../nasdaqChain";
import { analyzeDeterministic } from "../engine";
import { reviewAnalysis } from "../validate";
import { lastCloseOf, toDisplay, type StoredAnalysis } from "../display";
import { cleanBullishInput } from "./fixtures";

describe("lastSessionClose", () => {
  it("is null while a session is open", () => {
    expect(lastSessionClose(new Date("2026-12-18T18:00:00Z"))).toBeNull(); // Fri 1 PM ET
  });
  it("is Friday 16:00 ET on Friday evening, Saturday, Sunday and Monday before the open", () => {
    const fri = "2026-12-18T21:00:00.000Z";
    for (const at of ["2026-12-18T21:00:00Z", "2026-12-19T02:10:00Z", "2026-12-20T18:00:00Z", "2026-12-21T13:00:00Z"]) {
      expect(lastSessionClose(new Date(at))?.toISOString()).toBe(fri);
    }
  });
  it("skips holidays and uses 13:00 ET on an early close", () => {
    // Thu 2026-11-26 Thanksgiving; Fri 2026-11-27 closes 13:00 ET (18:00 UTC).
    expect(lastSessionClose(new Date("2026-11-28T12:00:00Z"))?.toISOString()).toBe("2026-11-27T18:00:00.000Z");
    expect(lastSessionClose(new Date("2026-11-26T15:00:00Z"))?.toISOString()).toBe("2026-11-25T21:00:00.000Z");
  });
  it("uses the summer offset", () => {
    expect(lastSessionClose(new Date("2026-07-11T12:00:00Z"))?.toISOString()).toBe("2026-07-10T20:00:00.000Z");
  });
});

const CLOSE = new Date("2026-12-18T21:00:00.000Z");
const AS_OF = "2026-12-18T20:59:59.000Z";

describe("CBOE chain at the close", () => {
  const cboe = (lastTrade: string, ts = "2026-12-19 01:04:45") => ({
    timestamp: ts,
    data: {
      current_price: 100, security_type: "stock", last_trade_time: lastTrade, iv30: 28,
      options: [{ option: "XYZ270115C00100000", bid: 3, ask: 3.1, iv: 0.3, delta: 0.5, open_interest: 900, volume: 5 }],
    },
  });
  it("accepts the session's closing print and rejects a file stuck days ago", () => {
    expect(chainAtClose(parseCboeChain(cboe("2026-12-18T15:59:59"), "XYZ", AS_OF), CLOSE)).toBe(true);
    expect(chainAtClose(parseCboeChain(cboe("2026-12-15T15:59:59", "2026-12-16 01:04:45"), "XYZ", AS_OF), CLOSE)).toBe(false);
  });
  it("dates the evening snapshot's quotes at the close and marks the input as a last-close check", () => {
    const input = buildAnalysisInput({
      symbol: "XYZ", asOf: AS_OF, chainJson: cboe("2026-12-18T15:59:59"), barsJson: null,
      earnings: { fetchedOk: true, events: [] }, lastClose: CLOSE.toISOString(),
    });
    expect(input.contracts![0].quote_timestamp).toBe(AS_OF);
    expect(input.contracts![0].freshness.status).toBe("FRESH");
    expect(input.underlying.freshness.status).toBe("FRESH");
    expect(input.session.status).toBe("OPEN"); // the last second of the session
    expect(lastCloseOf(input)).toBe(CLOSE.toISOString());
    expect(input.sources.some(s => s.name === LAST_CLOSE_SOURCE)).toBe(true);
  });
});

describe("Nasdaq chain", () => {
  it("parses its labels", () => {
    expect(parseExpiryGroup("January 15, 2027")).toBe("2027-01-15");
    expect(parseExpiryGroup("")).toBeNull();
    expect(parseLastTrade("LAST TRADE: $1,130.97 (AS OF DEC 18, 2026)")).toEqual({ price: 1130.97, date: "2026-12-18" });
    expect(occId("CSCO", "2027-01-15", "CALL", 130)).toBe("CSCO270115C00130000");
    expect(occId("CSCO", "2027-01-15", "PUT", 132.5)).toBe("CSCO270115P00132500");
  });

  it("recovers the volatility a price was made with", () => {
    const p = bsPrice("CALL", 130.97, 130, 28 / 365, 0.27);
    expect(impliedVol("CALL", p, 130.97, 130, 28 / 365)).toBeCloseTo(0.27, 4);
    expect(bsDelta("CALL", 130.97, 130, 28 / 365, 0.27)).toBeGreaterThan(0.5);
    expect(bsDelta("PUT", 130.97, 130, 28 / 365, 0.27)).toBeLessThan(0);
    expect(impliedVol("CALL", 0.5, 130.97, 100, 28 / 365)).toBeNull(); // below intrinsic
  });

  const nasdaq = (asOf = "DEC 18, 2026") => ({
    data: {
      lastTrade: `LAST TRADE: $130.97 (AS OF ${asOf})`,
      table: {
        rows: [
          { expirygroup: "December 26, 2026", strike: null },
          { expirygroup: "", strike: "130.00", c_Bid: "2.00", c_Ask: "2.10", p_Bid: "1", p_Ask: "1.1" }, // 8 DTE: outside the swing band
          { expirygroup: "January 15, 2027", strike: null },
          { expirygroup: "", strike: "130.00", c_Bid: "5.30", c_Ask: "5.80", c_Volume: "1335", c_Openinterest: "10964", p_Bid: "4.50", p_Ask: "5.10", p_Volume: "723", p_Openinterest: "246" },
          { expirygroup: "", strike: "135.00", c_Bid: "3.25", c_Ask: "3.50", c_Volume: "2233", c_Openinterest: "12,935", p_Bid: "--", p_Ask: "8.70", p_Volume: "--", p_Openinterest: "60" },
          { expirygroup: "", strike: "60.00", c_Bid: "69.05", c_Ask: "72.85" }, // outside the strike window
        ],
      },
    },
  });

  it("builds contracts as of the close with estimated IV and delta", () => {
    const chain = parseNasdaqChain(nasdaq(), "CSCO", CLOSE, "stock")!;
    expect(chain.price).toBe(130.97);
    expect(chain.priceTimestamp).toBe(AS_OF);
    expect(chain.contracts.map(c => c.contract_id)).toEqual(["CSCO270115C00130000", "CSCO270115P00130000", "CSCO270115C00135000", "CSCO270115P00135000"]);
    const c130 = chain.contracts[0];
    expect(c130).toMatchObject({ dte: 28, bid: 5.3, ask: 5.8, open_interest: 10964, volume: 1335, quote_timestamp: AS_OF });
    expect(c130.iv).toBeGreaterThan(0.1);
    expect(c130.iv).toBeLessThan(1);
    expect(c130.delta).toBeGreaterThan(0.4);
    expect(c130.spec?.exercise_style).toBe("AMERICAN");
    const p135 = chain.contracts[3];
    expect(p135.bid).toBeNull();
    expect(p135.iv).toBeNull(); // no two-sided quote, no estimate
    expect(chain.contracts[2].open_interest).toBe(12935);
  });

  it("refuses a chain from another session, and claims no spec without a security type", () => {
    expect(parseNasdaqChain(nasdaq("DEC 15, 2026"), "CSCO", CLOSE, "stock")).toBeNull();
    expect(parseNasdaqChain(nasdaq(), "CSCO", CLOSE, null)!.contracts[0].spec).toBeNull();
  });
});

describe("display of a last-close check", () => {
  function stored(): StoredAnalysis {
    // The clean fixture, re-dated to the last second of Friday's session.
    const base = cleanBullishInput();
    const shift = Date.parse(AS_OF) - Date.parse(base.as_of!);
    const move = (t: string | null) => (t ? new Date(Date.parse(t) + shift).toISOString() : t);
    const input = {
      ...base,
      as_of: AS_OF,
      underlying: { ...base.underlying, price_timestamp: move(base.underlying.price_timestamp) },
      contracts: base.contracts!.map(c => ({ ...c, quote_timestamp: move(c.quote_timestamp), last_trade_timestamp: move(c.last_trade_timestamp) })),
      sources: [...base.sources, { name: LAST_CLOSE_SOURCE, snapshot_timestamp: CLOSE.toISOString(), note: "test" }],
    };
    const output = analyzeDeterministic(input);
    const review = reviewAnalysis(input, output);
    return { symbol: "XYZ", as_of: AS_OF, input, output, review_status: review.status, review_errors: [], pricing: review.status === "APPROVED_CANDIDATE" ? review.pricing : null };
  }

  it("stays shown over the weekend and is withdrawn once the market opens", () => {
    const row = stored();
    expect(row.review_status, String(row.output?.no_trade_reason?.detail)).toBe("APPROVED_CANDIDATE");
    const sat = toDisplay(row, new Date("2026-12-19T18:00:00Z"));
    expect(sat.status).toBe("PAPER_CANDIDATE");
    expect(sat.basis).toBe("LAST_CLOSE");
    expect(toDisplay(row, new Date("2026-12-21T14:31:00Z")).status).toBe("STALE_CANDIDATE");
  });

  it("is never current after a later session has closed", () => {
    const row = { ...stored(), review_status: "APPROVED_CANDIDATE" as const };
    expect(toDisplay(row, new Date("2026-12-22T22:00:00Z")).status).toBe("STALE_CANDIDATE");
  });
});
