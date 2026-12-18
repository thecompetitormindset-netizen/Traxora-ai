import { describe, expect, it } from "vitest";
import { pickRechecks, staleUnderlying } from "../recheck";

const row = (symbol: string, code: string | null, detail: string | null, review_status = "NO_TRADE") =>
  ({ symbol, review_status, code, detail });

const POPULAR = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "AMZN"] as const;

describe("staleUnderlying", () => {
  it("matches only a stale or missing stock-price timestamp", () => {
    expect(staleUnderlying(row("AAPL", "G2_FRESHNESS", "Underlying price is older than the configured limit"))).toBe(true);
    expect(staleUnderlying(row("AAPL", "G2_FRESHNESS", "Underlying price timestamp missing"))).toBe(true);
    // An old option quote is a different problem: re-checking won't fix it.
    expect(staleUnderlying(row("AAPL", "G2_FRESHNESS", "Quote for AAPL 260 C is older than the configured limit"))).toBe(false);
    expect(staleUnderlying(row("AAPL", "G1_DATA", "Underlying price missing"))).toBe(false);
    expect(staleUnderlying(row("AAPL", null, null))).toBe(false);
  });
});

describe("pickRechecks", () => {
  const summaries = [
    row("NVDA", "G2_FRESHNESS", "Underlying price is older than the configured limit"),
    row("AAPL", "G2_FRESHNESS", "Underlying price is older than the configured limit"),
    row("MSFT", "G5_TREND", "Signs point both ways"),
    // Not a popular name: left for the next full pass.
    row("ZZZT", "G2_FRESHNESS", "Underlying price is older than the configured limit"),
  ];

  it("puts expired ideas first, then popular names stuck on an old price", () => {
    expect(pickRechecks(["GOOG"], summaries, POPULAR, 4)).toEqual(["GOOG", "AAPL", "NVDA"]);
  });

  it("keeps to the limit and never repeats a symbol", () => {
    expect(pickRechecks(["AAPL", "GOOG", "BABA"], summaries, POPULAR, 4)).toEqual(["AAPL", "GOOG", "BABA", "NVDA"]);
    expect(pickRechecks([], summaries, POPULAR, 1)).toEqual(["AAPL"]);
  });

  it("re-checks nothing when nothing is stuck", () => {
    expect(pickRechecks([], [row("MSFT", "G5_TREND", "Signs point both ways")], POPULAR, 4)).toEqual([]);
  });
});
