// The history the morning brief needs and its live quote does not carry.
//
// The brief scores each name with smartMoneyScore, and with no five-day trend
// passed in, a day move alone is worth at most ±2 points. A pick needs ±3. The
// third point can only come from the 52-week position (a drop near the yearly
// low, or a rise near the high) or from volume. Both of those were being read
// from Yahoo's chart call, and neither arrives:
//
//   - The chart is requested at range=2d, so it holds two volume bars. An
//     average needs five, and the chart's meta carries no average-volume field,
//     so the volume ratio is null on every row even when Yahoo does answer.
//   - Yahoo answers only a few of these requests from the deployment, so the
//     52-week range is null on almost every row.
//
// With both null, no row can reach ±3 and every name comes out HOLD. That is
// what "0 BUY · 0 SELL" meant on Dec 14 and Dec 16 2026, and on Oct 26 to
// Nov 6 before it. It says nothing about the market.
//
// The daily_bars table already holds this history, filled from Polygon by the
// bars-sync job, and reading it costs no API calls. This turns those bars into
// the four numbers the scorer is waiting for.

import { toSeries, type DailyBar } from "./polygonBars";

/** Completed sessions needed before a volume average means anything. */
export const MIN_VOLUME_SESSIONS = 5;

/**
 * Sessions needed before a high/low can honestly be called a 52-week range.
 * A table that has only been filling for a month would otherwise turn a
 * one-month low into "near 52-week LOW", which is the kind of confident
 * fabrication this codebase has been removing.
 */
export const MIN_YEAR_SESSIONS = 200;

export type BriefHistory = {
  high52w: number | null;
  low52w: number | null;
  /** The most recent completed session's volume. */
  volume: number | null;
  /** Mean of the last twenty completed sessions' volume. */
  avgVolume: number | null;
};

const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;

/**
 * Pure, so the thresholds can be tested without a database.
 *
 * `price` widens the 52-week range when the live price has already moved
 * past the stored extremes, so the position is never read as outside 0–100%.
 */
export function historyFromBars(bars: DailyBar[], price: number | null = null): BriefHistory {
  const done = bars.filter(b => !b.provisional);
  const { highs, lows, volumes } = toSeries(done);

  let high52w: number | null = null;
  let low52w: number | null = null;
  if (done.length >= MIN_YEAR_SESSIONS) {
    const yearHighs = highs.slice(-252).filter(positive);
    const yearLows  = lows.slice(-252).filter(positive);
    if (yearHighs.length > 0 && yearLows.length > 0) {
      high52w = Math.max(...yearHighs);
      low52w  = Math.min(...yearLows);
      if (positive(price)) {
        high52w = Math.max(high52w, price);
        low52w  = Math.min(low52w, price);
      }
    }
  }

  const traded = volumes.filter(positive);
  let volume: number | null = null;
  let avgVolume: number | null = null;
  if (traded.length >= MIN_VOLUME_SESSIONS) {
    const window = traded.slice(-20);
    volume = traded.at(-1)!;
    avgVolume = Math.round(window.reduce((s, v) => s + v, 0) / window.length);
  }

  return { high52w, low52w, volume, avgVolume };
}

/**
 * One plain line for the brief's footer saying how much saved history the
 * scoring had to work with. Without it, an empty daily_bars table looks the
 * same as a quiet market: both give a brief full of HOLDs.
 *
 * `stored` is what barsForMany returned (symbols with at least
 * MIN_VOLUME_SESSIONS bars), or null when the read itself failed.
 */
export function storedHistoryNote(
  stored: Map<string, unknown[]> | null,
  watchlistSize: number,
): string {
  if (stored == null) {
    return "Saved price history: could not be read today, so volume and 52-week range came only from the live feed.";
  }
  if (stored.size === 0) {
    return `Saved price history: none found for the ${watchlistSize} stocks scanned, so volume and 52-week range came only from the live feed.`;
  }
  let maxDays = 0;
  let yearReady = 0;
  for (const bars of stored.values()) {
    maxDays = Math.max(maxDays, bars.length);
    if (bars.length >= MIN_YEAR_SESSIONS) yearReady++;
  }
  const dayWord = maxDays === 1 ? "day" : "days";
  const yearPart = yearReady > 0
    ? `${yearReady} ${yearReady === 1 ? "has" : "have"} enough for a 52-week range.`
    : `a 52-week range needs ${MIN_YEAR_SESSIONS}.`;
  return `Saved price history: ${stored.size} of ${watchlistSize} stocks, up to ${maxDays} ${dayWord}; ${yearPart}`;
}
