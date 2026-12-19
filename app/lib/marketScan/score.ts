// Scoring one stock of the whole-market scan. Pure, so it is tested without
// network access.
//
// Every stock goes through the same smartMoneyScore the rest of Traxora uses
// (signals, the morning brief), fed from the bulk snapshot plus stored daily
// history. Two honesty rules shape what comes out:
//
// - A price is FRESH only when it carries a trade time inside the options
//   rules' underlying age limit. A price with no time (Nasdaq's list) is
//   UNTIMED: it may rank a stock for a closer look, but it never stands behind
//   an idea on its own. Option ideas are still decided by the options pass,
//   whose freshness gates read CBOE's own timestamps.
// - A missing input stays missing. No volume ratio is assumed to be 1, no
//   52-week range is borrowed from a 10-day swing.

import { smartMoneyScore } from "../smartMoney";
import { checkQuoteSanity } from "../quoteSanity";
import { isTradingDay, tradingDaysElapsed } from "../tradingDays";
import type { AlpacaSnap, NasdaqRow } from "./sources";

/** Stored daily history for one symbol, newest first. */
export type BarStats = {
  /** Most recent stored session date (YYYY-MM-DD, ET). */
  lastDate: string;
  /** Closes, newest first, up to ~120 sessions. */
  closes: number[];
  /** Share volumes, newest first, up to 20 sessions. */
  volumes: number[];
  high52: number | null;
  low52: number | null;
  sessions: number;
  /** Session dates, newest first, matching the first closes (up to 7). */
  dates?: string[];
};

export type Freshness = "FRESH" | "STALE" | "PRIOR_CLOSE" | "UNTIMED" | "SUSPECT" | "NO_PRICE";

export type MarketScanRow = {
  symbol: string;
  name: string | null;
  price: number | null;
  prev_close: number | null;
  change_pct: number | null;
  volume: number | null;
  /** Volume used to judge whether options are worth checking: today's, else the last stored session's. */
  liquidity_volume: number | null;
  avg_volume: number | null;
  rel_volume: number | null;
  high52: number | null;
  low52: number | null;
  trend5d: number | null;
  price_time: string | null;
  price_age_seconds: number | null;
  price_source: string | null;
  freshness: Freshness;
  signal: "BUY" | "HOLD" | "SELL" | null;
  confidence: "High" | "Medium" | "Low" | null;
  score: number | null;
  trend_stack: "bullish" | "bearish" | "neutral" | null;
  optionable: boolean;
  market_cap: number | null;
  history_sessions: number;
  note: string | null;
};

export type ScoreContext = {
  now: Date;
  /** Today's ET trading date. */
  today: string;
  /** A timed price older than this is STALE (the options rules' underlying limit). */
  maxAgeSeconds: number;
  optionable: Set<string>;
  /** Today's session has closed, so a stored bar for today is a finished session. */
  todayClosed?: boolean;
};

const round = (n: number | null, dp = 2): number | null =>
  n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** dp) / 10 ** dp;

/** Exponential moving average over closes given oldest first; seeded with the simple average. */
export function ema(oldestFirst: number[], period: number): number | null {
  if (oldestFirst.length < period) return null;
  const k = 2 / (period + 1);
  let e = oldestFirst.slice(0, period).reduce((s, v) => s + v, 0) / period;
  for (let i = period; i < oldestFirst.length; i++) e = oldestFirst[i] * k + e * (1 - k);
  return e;
}

/** Price against EMA20 and EMA50, the same stack the analyze route feeds the scorer. */
export function trendStack(price: number, completedOldestFirst: number[]): "bullish" | "bearish" | "neutral" | null {
  const e20 = ema(completedOldestFirst, 20);
  const e50 = ema(completedOldestFirst, 50);
  if (e20 === null || e50 === null) return null;
  if (price > e20 && e20 > e50) return "bullish";
  if (price < e20 && e20 < e50) return "bearish";
  return "neutral";
}

/**
 * Whether stored history reaches the last completed session. A store that
 * stopped syncing would otherwise feed week-old closes into "the last five
 * days" without anything saying so.
 */
export function historyIsCurrent(lastDate: string, today: string): boolean {
  if (lastDate >= today) return true;
  const gap = tradingDaysElapsed(lastDate, today);
  return gap !== null && gap <= (isTradingDay(today) ? 1 : 0);
}

/**
 * Completed sessions the store is missing before today's (0 = current).
 * Null for a date it can't read.
 */
export function sessionsBehind(lastDate: string, today: string): number | null {
  if (lastDate >= today) return 0;
  const gap = tradingDaysElapsed(lastDate, today);
  return gap === null ? null : Math.max(0, gap - (isTradingDay(today) ? 1 : 0));
}

/**
 * A stock with no live price may be scored from stored bars up to this many
 * sessions old, labelled with their date. Live prices never mix with old
 * history: that would compare today's price with a week-old "yesterday".
 */
export const MAX_STORE_LAG_SESSIONS = 5;

/**
 * The stored session just before a gap, or null when the last five stored
 * sessions run one after another (and, for a prior-close row, up to the
 * price's own session). Without dates (older cache) nothing can be said.
 */
export function historyGapAfter(dates: string[] | undefined, priceSession: string | null): string | null {
  if (!dates?.length) return null;
  const chain = priceSession ? [priceSession, ...dates] : dates;
  for (let i = 0; i + 1 < Math.min(chain.length, 6); i++) {
    // Consecutive sessions are 0 behind: sessionsBehind counts the completed
    // sessions in between.
    const behind = sessionsBehind(chain[i + 1], chain[i]);
    if (behind === null) return null;
    if (behind > 0) return chain[i + 1];
  }
  return null;
}

const positive = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export function scoreStock(n: NasdaqRow | null, a: AlpacaSnap | null, storedStats: BarStats | null, ctx: ScoreContext, symbolArg?: string): MarketScanRow {
  const symbol = symbolArg ?? n?.symbol ?? "";
  const nowMs = ctx.now.getTime();
  const hasLive = (n?.price ?? 0) > 0 || (a?.price ?? 0) > 0;
  const behind = storedStats ? sessionsBehind(storedStats.lastDate, ctx.today) : null;
  const storeSnapshot = !hasLive && !!storedStats && behind !== null && behind <= MAX_STORE_LAG_SESSIONS;
  const outdated = !!storedStats && !storeSnapshot && !historyIsCurrent(storedStats.lastDate, ctx.today);
  const stats = outdated ? null : storedStats;

  // Completed sessions only: while today's session is open, a stored bar for
  // today is set aside. After the close it is the last finished session.
  const completed = stats ? (stats.lastDate >= ctx.today && !ctx.todayClosed ? { ...stats, closes: stats.closes.slice(1), volumes: stats.volumes.slice(1), dates: stats.dates?.slice(1) } : stats) : null;

  // ── Price: a fresh timed trade first, then Nasdaq's list ──
  // Nasdaq's screener has been seen serving the previous session's close in
  // mid-afternoon (Dec 18 2026: AAPL and AMD matched yesterday's close to the
  // cent while CBOE showed today's prices). When its price equals the last
  // stored close, the row is treated as that session: PRIOR_CLOSE, scored on
  // the history before it. Otherwise its time is unknown: UNTIMED.
  const lastClose = completed?.closes[0] ?? null;
  const nasdaqIsPriorClose = positive(n?.price) && positive(lastClose) && Math.abs(n!.price - lastClose) / lastClose < 0.0005;
  const alpacaAge = a?.tradeTime ? (nowMs - Date.parse(a.tradeTime)) / 1000 : null;
  let price: number | null = null;
  let priceTime: string | null = null;
  let source: string | null = null;
  let freshness: Freshness = "NO_PRICE";
  if (positive(a?.price) && alpacaAge !== null && alpacaAge >= -5 && alpacaAge <= ctx.maxAgeSeconds) {
    price = a!.price; priceTime = a!.tradeTime; source = "Alpaca (IEX trade)"; freshness = "FRESH";
  } else if (positive(n?.price) && nasdaqIsPriorClose) {
    price = n!.price; source = "Nasdaq list (last session's close)"; freshness = "PRIOR_CLOSE";
  } else if (positive(n?.price)) {
    price = n!.price; source = "Nasdaq list (no trade time)"; freshness = "UNTIMED";
  } else if (positive(a?.price)) {
    price = a!.price; priceTime = a!.tradeTime; source = "Alpaca (IEX trade)"; freshness = "STALE";
  } else if (positive(lastClose)) {
    // Neither live source answered for this stock: score the last completed
    // session from Traxora's own stored bars (Polygon's daily data).
    price = lastClose; freshness = "PRIOR_CLOSE";
    source = behind ? `Stored daily bars (close of ${completed!.lastDate}, ${behind} ${behind === 1 ? "session" : "sessions"} old)` : "Stored daily bars (last session's close)";
  }
  const fromStore = source?.startsWith("Stored daily bars") ?? false;

  // History as seen from the price's own session: a prior-close row is
  // yesterday, so its "previous close" and 5-day base sit one session back.
  const hist = completed && freshness === "PRIOR_CLOSE"
    ? { closes: completed.closes.slice(1), volumes: completed.volumes.slice(1), dates: completed.dates?.slice(1) }
    : completed;
  // A prior-close row's price is the last stored session, so the chain runs
  // from it; a live price is checked for currency elsewhere (historyIsCurrent).
  const priceSession = freshness === "PRIOR_CLOSE" ? (completed?.dates?.[0] ?? completed?.lastDate ?? null) : null;
  const gapAfter = historyGapAfter(hist?.dates, priceSession);

  // ── Previous close: stored history first (the consolidated close), then
  // Alpaca's prior bar for today's session, then what Nasdaq's row implies ──
  let prevClose: number | null = null;
  if (hist && positive(hist.closes[0])) prevClose = hist.closes[0];
  else if (freshness !== "UNTIMED" && freshness !== "PRIOR_CLOSE" && positive(a?.prevClose) && a!.barDate === ctx.today) prevClose = a!.prevClose;
  else if (freshness === "UNTIMED" && n!.netChange !== null && positive(n!.price! - n!.netChange)) prevClose = n!.price! - n!.netChange;

  const avgVolume = hist && hist.volumes.length >= 5
    ? hist.volumes.slice(0, 20).reduce((s, v) => s + v, 0) / Math.min(hist.volumes.length, 20)
    : null;
  // Consolidated volume only: IEX volume is not the market's. A row priced
  // from the store carries that session's stored volume.
  const volume = n?.volume ?? (fromStore ? completed?.volumes[0] ?? null : null);
  // For choosing which option chains to fetch, the last session's stored
  // volume stands in when no live volume came back.
  const liquidityVolume = volume ?? completed?.volumes[0] ?? null;
  const base5 = hist?.closes[4];
  const trend5d = price !== null && positive(base5) ? ((price - base5) / base5) * 100 : null;

  const optionable = ctx.optionable.has(symbol);
  const row: MarketScanRow = {
    symbol, name: n?.name ?? null,
    price: round(price, 4), prev_close: round(prevClose, 4), change_pct: null,
    volume, liquidity_volume: liquidityVolume, avg_volume: round(avgVolume, 0), rel_volume: volume !== null && positive(avgVolume) ? round(volume / avgVolume) : null,
    high52: stats?.high52 ?? null, low52: stats?.low52 ?? null, trend5d: round(trend5d),
    price_time: priceTime, price_age_seconds: priceTime ? Math.round((nowMs - Date.parse(priceTime)) / 1000) : null,
    price_source: source, freshness,
    signal: null, confidence: null, score: null, trend_stack: null,
    optionable, market_cap: n?.marketCap ?? null, history_sessions: stats?.sessions ?? 0, note: null,
  };
  if (price === null) {
    row.note = outdated ? `No live price, and stored history ends ${storedStats!.lastDate}` : "No price from either source";
    return row;
  }
  if (prevClose === null) { row.note = "No previous close to measure the move against"; return row; }
  if (gapAfter) {
    // A missing stretch in stored history would make the "previous close" weeks
    // old and the move meaningless (Dec 18 2026: Dec 17 measured against Oct 29).
    row.change_pct = null;
    row.trend5d = null;
    row.note = `Stored history skips sessions after ${gapAfter}; no signal until they are filled`;
    return row;
  }

  const sanity = checkQuoteSanity({ symbol, price, previousClose: prevClose, isLargeCap: (n?.marketCap ?? 0) >= 10e9 });
  if (!sanity.ok) {
    row.change_pct = round(sanity.changePct);
    row.freshness = "SUSPECT";
    row.note = sanity.reason;
    return row;
  }
  row.change_pct = round(sanity.changePct);

  const closesOldestFirst = hist ? [...hist.closes].reverse() : [];
  const stack = trendStack(price, closesOldestFirst);
  row.trend_stack = stack;
  const useToday = freshness === "FRESH" && a?.barDate === ctx.today;
  const sm = smartMoneyScore({
    price, previousClose: prevClose!,
    open: useToday ? a!.open : null, high: useToday ? a!.high : null, low: useToday ? a!.low : null,
    volume, avgVolume,
    high52w: stats?.high52 ?? null, low52w: stats?.low52 ?? null,
    changePercent: sanity.changePct,
  }, { trend5dPct: trend5d, emaAlignment: stack });
  row.signal = sm.signal;
  row.confidence = sm.confidence;
  row.score = sm.score;
  if (outdated) row.note = `Stored history ends ${storedStats!.lastDate}; scored on today's move only`;
  else if (!stats) row.note = "No stored history; scored on today's move only";
  return row;
}

/** Minimums before a stock's option chain is worth fetching (match universe.ts). */
export const OPTIONS_MIN_PRICE = 5;
export const OPTIONS_MIN_VOLUME = 250_000;

export function optionsEligible(r: MarketScanRow): boolean {
  return r.optionable && r.score !== null && r.freshness !== "SUSPECT" && r.freshness !== "NO_PRICE"
    && (r.price ?? 0) >= OPTIONS_MIN_PRICE && (r.volume ?? r.liquidity_volume ?? 0) >= OPTIONS_MIN_VOLUME;
}

/**
 * Names whose option chains should be checked, strongest first: a clear
 * lean either way (BUY/SELL before HOLD), then score size, then dollar
 * volume so ties go to the more tradable name.
 */
export function topForOptions(rows: MarketScanRow[], limit: number): string[] {
  const strength = (r: MarketScanRow) => (r.signal === "HOLD" ? 0 : 1);
  return rows.filter(optionsEligible)
    .sort((x, y) => strength(y) - strength(x)
      || Math.abs(y.score ?? 0) - Math.abs(x.score ?? 0)
      || (y.price ?? 0) * (y.volume ?? y.liquidity_volume ?? 0) - (x.price ?? 0) * (x.volume ?? x.liquidity_volume ?? 0))
    .slice(0, limit)
    .map(r => r.symbol);
}

/**
 * Which names the options pass checks when a whole-market scan is in hand:
 * its strongest leans first, then the popular names. The pass then takes
 * minutes, so every idea is checked while its delayed quotes are still
 * usable. `ranked` counts the optionable names set aside.
 */
export function planOptionsPass(top: readonly string[], optionableCount: number, popular: readonly string[]): { deep: string[]; ranked: number } {
  const deep = [...new Set([...top, ...popular])];
  return { deep, ranked: Math.max(0, optionableCount - deep.length) };
}
