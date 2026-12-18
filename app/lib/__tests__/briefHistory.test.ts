import { describe, expect, it } from "vitest";
import { historyFromBars, storedHistoryNote, MIN_YEAR_SESSIONS } from "../briefHistory";
import { smartMoneyScore } from "../smartMoney";
import type { DailyBar } from "../polygonBars";

// The morning brief sent "0 BUY · 0 SELL" because the two inputs that can lift
// a day move past the ±3 pick threshold, the 52-week position and the volume
// ratio, were null on every row. These pin both halves: that the brief cannot
// pick without them, and that stored bars supply them honestly.

const bars = (n: number, close = (i: number) => 100 + i * 0.1, volume = 1_000_000): DailyBar[] =>
  Array.from({ length: n }, (_, i) => {
    const c = close(i);
    return { date: `d${String(i).padStart(4, "0")}`, open: c, high: c + 1, low: c - 1, close: c, volume };
  });

describe("why the brief found nothing", () => {
  const base = { price: 119.22, previousClose: 123.62, open: 123, high: 123.62, low: 119.11, changePercent: -3.56 };

  it("cannot reach a pick on a 3.5% drop with no 52-week range or volume", () => {
    const sm = smartMoneyScore({ ...base, volume: null, avgVolume: null, high52w: null, low52w: null });
    expect(sm.signal).toBe("HOLD");
  });

  it("does reach one when the same drop sits near the yearly low", () => {
    const sm = smartMoneyScore({ ...base, volume: null, avgVolume: null, high52w: 210, low52w: 118 });
    expect(sm.signal).toBe("SELL");
  });
});

describe("historyFromBars", () => {
  it("gives a 52-week range only with enough history behind it", () => {
    expect(historyFromBars(bars(MIN_YEAR_SESSIONS - 1)).high52w).toBeNull();
    const h = historyFromBars(bars(260));
    // Only the last 252 sessions count.
    expect(h.low52w).toBeCloseTo(100 + 8 * 0.1 - 1, 6);
    expect(h.high52w).toBeCloseTo(100 + 259 * 0.1 + 1, 6);
  });

  it("widens the range when the live price is already past it", () => {
    const h = historyFromBars(bars(260), 50);
    expect(h.low52w).toBe(50);
  });

  it("averages the last twenty traded sessions and skips the provisional bar", () => {
    const b = bars(30, undefined, 2_000_000);
    b[b.length - 1] = { ...b[b.length - 1], volume: 4_000_000 };
    b.push({ date: "live", open: 1, high: 1, low: 1, close: 1, volume: 0, provisional: true });
    const h = historyFromBars(b);
    expect(h.volume).toBe(4_000_000);
    expect(h.avgVolume).toBe(Math.round((19 * 2_000_000 + 4_000_000) / 20));
  });

  it("gives no volume at all from too few sessions", () => {
    const h = historyFromBars(bars(4));
    expect(h.volume).toBeNull();
    expect(h.avgVolume).toBeNull();
  });
});

describe("storedHistoryNote", () => {
  it("says when the saved history could not be read", () => {
    expect(storedHistoryNote(null, 20)).toMatch(/could not be read today/);
  });

  it("says when there is no saved history at all", () => {
    expect(storedHistoryNote(new Map(), 20)).toMatch(/none found for the 20 stocks/);
  });

  it("counts stocks and the longest history, and names the 52-week threshold", () => {
    const stored = new Map<string, unknown[]>([
      ["AAPL", new Array(47).fill(0)],
      ["MSFT", new Array(30).fill(0)],
    ]);
    expect(storedHistoryNote(stored, 20)).toBe(
      "Saved price history: 2 of 20 stocks, up to 47 days; a 52-week range needs 200.",
    );
  });

  it("counts the stocks that have enough for a 52-week range", () => {
    const stored = new Map<string, unknown[]>([
      ["AAPL", new Array(250).fill(0)],
      ["MSFT", new Array(30).fill(0)],
    ]);
    expect(storedHistoryNote(stored, 20)).toBe(
      "Saved price history: 2 of 20 stocks, up to 250 days; 1 has enough for a 52-week range.",
    );
  });
});
