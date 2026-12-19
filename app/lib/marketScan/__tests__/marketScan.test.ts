import { describe, expect, it } from "vitest";
import { alpacaConfig, normalizeSymbol, parseAlpacaSnapshots, parseNasdaqScreener } from "../sources";
import { ema, historyIsCurrent, optionsEligible, planOptionsPass, scoreStock, sessionsBehind, topForOptions, trendStack, type BarStats } from "../score";
import { assembleRun, needsRefresh, type MarketRun } from "../store";
import { formatMarketFacts, rowFact, tickersIn } from "../facts";

// Thursday 2026-12-17, 2:00 PM ET — a regular session.
const NOW = new Date("2026-12-17T19:00:00Z");
const TODAY = "2026-12-17";
const ctx = { now: NOW, today: TODAY, maxAgeSeconds: 2400, optionable: new Set(["AAPL", "NVDA", "XYZ"]) };

const nasdaqJson = {
  data: {
    rows: [
      { symbol: "AAPL", name: "Apple Inc. Common Stock", lastsale: "$270.00", netchange: "2.70", pctchange: "1.010%", volume: "40000000", marketCap: "4000000000000" },
      { symbol: "BRK/B", name: "Berkshire Hathaway", lastsale: "$480.10", netchange: "-1.00", pctchange: "-0.208%", volume: "3000000", marketCap: "1000000000000" },
      { symbol: "XYZ", name: "Tiny Co", lastsale: "NA", netchange: "NA", pctchange: "NA", volume: "NA", marketCap: "" },
      { symbol: "BAD^W", name: "Warrant", lastsale: "$1.00", netchange: "0", pctchange: "0%", volume: "10", marketCap: "" },
      { symbol: "AAPL", name: "duplicate", lastsale: "$1.00", netchange: "0", pctchange: "0%", volume: "1", marketCap: "" },
    ],
  },
};

/** 120 rising closes (newest first) ending yesterday, steady volume. */
function risingStats(lastDate = "2026-12-16"): BarStats {
  const closes = Array.from({ length: 120 }, (_, i) => 267 - i * 0.5);
  return { lastDate, closes, volumes: Array.from({ length: 21 }, () => 20_000_000), high52: 268, low52: 180, sessions: 252 };
}

describe("sources", () => {
  it("normalizes share classes and drops odd symbols", () => {
    expect(normalizeSymbol("brk/b")).toBe("BRK.B");
    expect(normalizeSymbol("BAD^W")).toBeNull();
    expect(normalizeSymbol(42)).toBeNull();
  });

  it("parses Nasdaq's screener without inventing values", () => {
    const rows = parseNasdaqScreener(nasdaqJson);
    expect(rows.map(r => r.symbol)).toEqual(["AAPL", "BRK.B", "XYZ"]);
    expect(rows[0]).toMatchObject({ price: 270, netChange: 2.7, changePct: 1.01, volume: 40_000_000 });
    expect(rows[2]).toMatchObject({ price: null, volume: null, changePct: null });
    expect(parseNasdaqScreener({ nope: 1 })).toEqual([]);
  });

  it("parses Alpaca snapshots, top-level or under `snapshots`", () => {
    const body = {
      AAPL: {
        latestTrade: { t: "2026-12-17T18:58:30.123Z", p: 270.25 },
        dailyBar: { t: "2026-12-17T05:00:00Z", o: 267.5, h: 271, l: 266.9, c: 270.2, v: 900_000 },
        prevDailyBar: { t: "2026-12-16T05:00:00Z", o: 265, h: 268, l: 264, c: 267.3, v: 1_000_000 },
      },
      NVDA: { latestTrade: { t: "nonsense", p: 0 }, dailyBar: null, prevDailyBar: null },
    };
    const m = parseAlpacaSnapshots(body);
    expect(m.get("AAPL")).toMatchObject({ price: 270.25, tradeTime: "2026-12-17T18:58:30.123Z", barDate: TODAY, prevClose: 267.3, feedVolume: 900_000 });
    expect(m.get("NVDA")).toMatchObject({ price: null, tradeTime: null });
    expect(parseAlpacaSnapshots({ snapshots: body }).size).toBe(2);
    expect(parseAlpacaSnapshots(null).size).toBe(0);
  });

  it("only uses Alpaca when both keys are set, IEX by default", () => {
    expect(alpacaConfig({})).toBeNull();
    expect(alpacaConfig({ ALPACA_DATA_KEY_ID: "k" })).toBeNull();
    expect(alpacaConfig({ ALPACA_DATA_KEY_ID: "k", ALPACA_DATA_SECRET_KEY: "s" })).toEqual({ keyId: "k", secret: "s", feed: "iex" });
    expect(alpacaConfig({ ALPACA_DATA_KEY_ID: "k", ALPACA_DATA_SECRET_KEY: "s", ALPACA_DATA_FEED: "SIP" })?.feed).toBe("sip");
  });
});

describe("scoring", () => {
  const [aapl] = parseNasdaqScreener(nasdaqJson);

  it("ema matches a hand calculation and needs enough data", () => {
    expect(ema([1, 2, 3], 3)).toBe(2);
    expect(ema([1, 2, 3, 4], 3)).toBeCloseTo(3, 10);
    expect(ema([1, 2], 3)).toBeNull();
    const up = Array.from({ length: 60 }, (_, i) => 100 + i);
    expect(trendStack(200, up)).toBe("bullish");
    expect(trendStack(50, up)).toBe("neutral");
  });

  it("knows when stored history is behind", () => {
    expect(historyIsCurrent("2026-12-16", TODAY)).toBe(true);
    expect(historyIsCurrent("2026-12-15", TODAY)).toBe(false);
    // Monday: Friday's bar is the last completed session.
    expect(historyIsCurrent("2026-12-18", "2026-12-21")).toBe(true);
    // Saturday: Friday's bar is current, Thursday's is not.
    expect(historyIsCurrent("2026-12-18", "2026-12-19")).toBe(true);
    expect(historyIsCurrent("2026-12-17", "2026-12-19")).toBe(false);
  });

  it("calls a price FRESH only with a recent trade time", () => {
    const fresh = scoreStock(aapl, { price: 270.25, tradeTime: "2026-12-17T18:50:00Z", open: 267.5, high: 271, low: 266.9, feedVolume: 9e5, barDate: TODAY, prevClose: 267.3 }, risingStats(), ctx);
    expect(fresh).toMatchObject({ freshness: "FRESH", price: 270.25, price_age_seconds: 600, price_source: "Alpaca (IEX trade)" });
    // The previous close is the last stored (consolidated) close.
    expect(fresh.prev_close).toBe(267);
    expect(fresh.volume).toBe(40_000_000);
    expect(fresh.rel_volume).toBe(2);
    expect(fresh.signal).not.toBeNull();

    const old = scoreStock(aapl, { price: 269, tradeTime: "2026-12-17T17:00:00Z", open: null, high: null, low: null, feedVolume: null, barDate: TODAY, prevClose: 267.3 }, risingStats(), ctx);
    expect(old).toMatchObject({ freshness: "UNTIMED", price: 270, price_time: null });

    const onlyOld = scoreStock(null, { price: 269, tradeTime: "2026-12-17T17:00:00Z", open: null, high: null, low: null, feedVolume: null, barDate: TODAY, prevClose: 267.3 }, null, ctx, "AAPL");
    expect(onlyOld.freshness).toBe("STALE");
  });

  it("treats a Nasdaq price equal to the last stored close as that session", () => {
    const r = scoreStock({ ...aapl, price: 267, netChange: 0.5 }, null, risingStats(), ctx);
    expect(r).toMatchObject({ freshness: "PRIOR_CLOSE", price: 267, prev_close: 266.5 });
    // 5 sessions before that session.
    expect(r.trend5d).toBeCloseTo(((267 - 264.5) / 264.5) * 100, 2);
    expect(rowFact(r, NOW)).toMatch(/last session's closing price/);
  });

  it("never fills missing inputs", () => {
    const r = scoreStock({ ...aapl, volume: null }, null, null, ctx);
    expect(r).toMatchObject({ freshness: "UNTIMED", volume: null, avg_volume: null, rel_volume: null, trend5d: null, high52: null, trend_stack: null });
    expect(r.note).toMatch(/No stored history/);
    const none = scoreStock(null, null, null, ctx, "ZZZ");
    expect(none).toMatchObject({ freshness: "NO_PRICE", score: null, signal: null });
  });

  it("scores a stock with no live price from a store a few sessions old, with the date", () => {
    // Store ends Dec 11; Dec 14-16 are missing before Thursday the 17th: 3 sessions behind.
    const r = scoreStock(null, null, risingStats("2026-12-11"), ctx, "NVDA");
    expect(sessionsBehind("2026-12-11", TODAY)).toBe(3);
    expect(r).toMatchObject({ freshness: "PRIOR_CLOSE", price: 267, price_source: "Stored daily bars (close of 2026-12-11, 3 sessions old)" });
    // Too old: no price at all, and the note says why.
    const old = scoreStock(null, null, risingStats("2026-11-20"), ctx, "NVDA");
    expect(old).toMatchObject({ freshness: "NO_PRICE", note: "No live price, and stored history ends 2026-11-20" });
  });

  it("ignores stored history that has stopped updating", () => {
    const r = scoreStock(aapl, null, risingStats("2026-12-10"), ctx);
    expect(r.trend5d).toBeNull();
    expect(r.avg_volume).toBeNull();
    expect(r.note).toMatch(/ends 2026-12-10/);
  });

  it("treats today's stored bar as today, not history", () => {
    const stats = risingStats(TODAY);
    stats.closes = [270, ...stats.closes.slice(0, 119)];
    const r = scoreStock(aapl, null, stats, ctx);
    // 5 sessions back from today is the 5th completed close, as in the analyze route.
    expect(r.trend5d).toBeCloseTo(((270 - stats.closes[5]) / stats.closes[5]) * 100, 1);
  });

  it("marks an implausible move SUSPECT and keeps it out of option checks", () => {
    const r = scoreStock({ ...aapl, price: 400, netChange: 130 }, null, risingStats(), ctx);
    expect(r.freshness).toBe("SUSPECT");
    expect(r.signal).toBeNull();
    expect(optionsEligible(r)).toBe(false);
  });

  it("ranks clear leans first, then score size, liquid names only", () => {
    const base = scoreStock(aapl, null, risingStats(), ctx);
    const mk = (symbol: string, signal: "BUY" | "SELL" | "HOLD", score: number, volume = 1e6) => ({ ...base, symbol, signal, score, volume, optionable: true });
    const rows = [mk("A", "HOLD", 2), mk("B", "BUY", 4), mk("C", "SELL", -6), mk("D", "BUY", 9, 1000), { ...mk("E", "BUY", 8), optionable: false }];
    expect(topForOptions(rows, 10)).toEqual(["C", "B", "A"]);
    expect(topForOptions(rows, 1)).toEqual(["C"]);
  });

  it("plans the options pass from the top names, then the popular ones", () => {
    expect(planOptionsPass(["NVDA", "AMD"], 5000, ["SPY", "NVDA"])).toEqual({ deep: ["NVDA", "AMD", "SPY"], ranked: 4997 });
  });
});

describe("assembling a run", () => {
  it("scores every symbol from either source and counts honestly", () => {
    const nasdaq = parseNasdaqScreener(nasdaqJson);
    const alpaca = parseAlpacaSnapshots({ NVDA: { latestTrade: { t: "2026-12-17T18:59:00Z", p: 180 }, dailyBar: { t: "2026-12-17T05:00:00Z", o: 178, h: 181, l: 177, c: 180, v: 1e6 }, prevDailyBar: { c: 176 } } });
    const { run, rows } = assembleRun({ nasdaq, alpaca, stats: new Map([["AAPL", risingStats()]]), optionable: ctx.optionable, now: NOW, sources: [], startedMs: NOW.getTime() - 4000 });
    expect(rows.map(r => r.symbol).sort()).toEqual(["AAPL", "BRK.B", "NVDA", "XYZ"]);
    expect(run.counts).toMatchObject({ total: 4, fresh: 1, untimed: 2, no_price: 1, with_history: 1 });
    expect(run.duration_ms).toBe(4000);
    expect(run.run_date).toBe(TODAY);
    // NVDA has no consolidated volume (IEX only), so it is not picked for chains.
    expect(run.top_options).toEqual(["AAPL"]);
  });

  it("refreshes every few minutes in session, rarely when closed", () => {
    const run = { as_of: "2026-12-17T18:56:00Z", run_date: TODAY } as MarketRun;
    expect(needsRefresh(null, NOW)).toBe(true);
    expect(needsRefresh(run, NOW)).toBe(false);
    expect(needsRefresh({ ...run, as_of: "2026-12-17T18:50:00Z" }, NOW)).toBe(true);
    // Saturday: Friday evening's scan is enough.
    expect(needsRefresh({ as_of: "2026-12-18T22:00:00Z", run_date: "2026-12-18" } as MarketRun, new Date("2026-12-19T16:00:00Z"))).toBe(false);
  });
});

describe("chat facts", () => {
  it("finds tickers without catching ordinary capitals", () => {
    expect(tickersIn("Is $nvda better than AAPL? I think the AI trade and ETF flows")).toEqual(["NVDA", "AAPL"]);
    expect(tickersIn("what should I buy")).toEqual([]);
  });

  it("labels where each price came from and how old it is", () => {
    const [aapl] = parseNasdaqScreener(nasdaqJson);
    const fresh = scoreStock(aapl, { price: 270.25, tradeTime: "2026-12-17T18:50:00Z", open: 267.5, high: 271, low: 266.9, feedVolume: 9e5, barDate: TODAY, prevClose: 267.3 }, risingStats(), ctx);
    expect(rowFact(fresh, NOW)).toMatch(/last IEX trade at Dec 17, 1:50 PM ET, 10 min before this answer/);
    const untimed = scoreStock(aapl, null, risingStats(), ctx);
    expect(rowFact(untimed, NOW)).toMatch(/Nasdaq's stock list, which gives no trade time/);

    const run: MarketRun = {
      run_id: "mkt-1", as_of: NOW.toISOString(), run_date: TODAY, duration_ms: 3000, sources: [], top_options: [], persisted: true,
      counts: { total: 6000, fresh: 0, prior_close: 4000, untimed: 1900, stale: 0, suspect: 2, no_price: 98, buy: 700, sell: 650, hold: 4550, with_history: 4100, options_eligible: 1800 },
    };
    const text = formatMarketFacts({ run, asked: [untimed], missing: ["ZZZZ"], buys: [], sells: [], ideas: [], now: NOW });
    expect(text).toMatch(/6,000 US stocks scored/);
    expect(text).toMatch(/none can be called up to the minute/);
    expect(text).toMatch(/4,000 of those are the last session's closing prices/);
    expect(text).toMatch(/Not in the scan: ZZZZ/);
    expect(text).toMatch(/none has passed every Traxora check today/);
  });
});

describe("when no live source answers", () => {
  it("scores the last stored session from Traxora's own bars", () => {
    const r = scoreStock(null, null, risingStats(), ctx, "NVDA");
    expect(r).toMatchObject({ freshness: "PRIOR_CLOSE", price: 267, prev_close: 266.5, volume: 20_000_000, price_source: "Stored daily bars (last session's close)" });
    expect(r.rel_volume).toBe(1);
    expect(r.signal).not.toBeNull();
    expect(optionsEligible(r)).toBe(true);
  });

  it("uses the last session's volume to pick chains when a timed price has no volume", () => {
    const r = scoreStock(null, { price: 268, tradeTime: "2026-12-17T18:55:00Z", open: 267, high: 269, low: 266, feedVolume: 5e4, barDate: TODAY, prevClose: 267 }, risingStats(), ctx, "NVDA");
    expect(r).toMatchObject({ freshness: "FRESH", volume: null, liquidity_volume: 20_000_000, rel_volume: null });
    expect(optionsEligible(r)).toBe(true);
  });

  it("still runs a scan from stored history alone", () => {
    const { run, rows } = assembleRun({ nasdaq: [], alpaca: new Map(), stats: new Map([["NVDA", risingStats()]]), optionable: ctx.optionable, now: NOW, sources: [], startedMs: NOW.getTime() });
    expect(rows).toHaveLength(1);
    expect(run.counts).toMatchObject({ total: 1, prior_close: 1 });
    expect(run.top_options).toEqual(["NVDA"]);
  });
});

describe("closed-market refresh", () => {
  it("wants one scan after each close and none before the open", async () => {
    const { lastSessionClose } = await import("../store");
    // Saturday: last close was Friday 4 PM ET (21:00Z).
    expect(lastSessionClose(new Date("2026-12-19T16:00:00Z"))?.toISOString()).toBe("2026-12-18T21:00:00.000Z");
    // Thursday 8 AM ET: the last close is Wednesday's.
    expect(lastSessionClose(new Date("2026-12-17T13:00:00Z"))?.toISOString()).toBe("2026-12-16T21:00:00.000Z");
    // Christmas Eve closes early at 1 PM ET.
    expect(lastSessionClose(new Date("2026-12-24T20:00:00Z"))?.toISOString()).toBe("2026-12-24T18:00:00.000Z");
    const sat = new Date("2026-12-19T16:00:00Z");
    expect(needsRefresh({ as_of: "2026-12-18T20:30:00Z", run_date: "2026-12-18" } as MarketRun, sat)).toBe(true);
    expect(needsRefresh({ as_of: "2026-12-18T21:10:00Z", run_date: "2026-12-18" } as MarketRun, sat)).toBe(false);
  });
});

describe("gaps in stored history", () => {
  // Dec 18 2026 on the live site: the store held Oct 29, then Dec 17, so
  // Dec 17's close was "measured" against a close seven weeks old.
  it("finds the stored session before a gap", async () => {
    const { historyGapAfter } = await import("../score");
    expect(historyGapAfter(["2026-12-16", "2026-12-15", "2026-12-14", "2026-12-11"], "2026-12-17")).toBeNull();
    expect(historyGapAfter(["2026-10-29", "2026-10-28"], "2026-12-17")).toBe("2026-10-29");
    expect(historyGapAfter(["2026-12-16", "2026-12-15", "2026-12-10"], null)).toBe("2026-12-10");
    expect(historyGapAfter(undefined, "2026-12-17")).toBeNull();
  });

  it("gives no signal or move when the previous stored close is weeks old", () => {
    const gappy: BarStats = { ...risingStats("2026-12-16"), dates: ["2026-12-16", "2026-10-29", "2026-10-28", "2026-10-27", "2026-10-26", "2026-10-23", "2026-10-22"] };
    const r = scoreStock(null, null, gappy, ctx, "NVDA");
    expect(r.freshness).toBe("PRIOR_CLOSE");
    expect(r.signal).toBeNull();
    expect(r.change_pct).toBeNull();
    expect(r.note).toContain("2026-10-29");
  });

  it("scores as before when the stored sessions run one after another", () => {
    const steady: BarStats = { ...risingStats("2026-12-16"), dates: ["2026-12-16", "2026-12-15", "2026-12-14", "2026-12-11", "2026-12-10", "2026-12-09", "2026-12-08"] };
    const r = scoreStock(null, null, steady, ctx, "NVDA");
    expect(r.signal).not.toBeNull();
    expect(r.change_pct).not.toBeNull();
  });
});

describe("today's stored bar after the close", () => {
  // Friday Dec 18 2026, 8:30 PM ET: the evening sync had stored Dec 18, and
  // the scan still priced from Dec 17 because today's bar was set aside.
  const dates = ["2026-12-17", "2026-12-16", "2026-12-15", "2026-12-14", "2026-12-11", "2026-12-10", "2026-12-09"];
  const withToday: BarStats = { ...risingStats(TODAY), closes: [300, ...risingStats().closes], volumes: [9e6, ...risingStats().volumes], dates: [TODAY, ...dates] };

  it("prices from today's close once the session has closed", () => {
    const r = scoreStock(null, null, withToday, { ...ctx, todayClosed: true }, "NVDA");
    expect(r.price).toBe(300);
    expect(r.prev_close).toBe(267);
  });

  it("sets today's bar aside while the session is open", () => {
    const r = scoreStock(null, null, withToday, { ...ctx, todayClosed: false }, "NVDA");
    expect(r.price).toBe(267);
  });
});
