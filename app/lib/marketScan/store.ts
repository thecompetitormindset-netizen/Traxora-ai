// The whole-market scan: snapshot every US stock, score it, store the result.
//
// One run is a few requests (Nasdaq's list, ~15 Alpaca batches when a key is
// set) plus one database read of stored history and one write, so it fits in
// a single request: seconds, not the hours a symbol-by-symbol pass takes.
//
// Results live in market_scan, one row per symbol (the latest scan replaces
// the last), plus a reserved "__RUN__" row with the run's summary and the
// names picked for option-chain checks. The options pass and Ask AI read from
// here instead of fetching prices themselves.

import type { StoreSyncReport } from "./storeSync";
import { supabaseAdmin } from "../supabase";
import { withPg, toIsoDate, PgUnavailable } from "../pgClient";
import { etNaiveToIso, etTradingDate, nyseCalendar, nyseSessionStatus } from "../marketTime";
import { isTradingDay } from "../tradingDays";
import { OPTIONS_RULES } from "../optionsAnalysis/rules";
import { alpacaConfig, fetchAlpacaSnapshots, fetchNasdaqStocks, type AlpacaSnap, type NasdaqRow, type SourceReport } from "./sources";
import { scoreStock, topForOptions, optionsEligible, sessionsBehind, type BarStats, type MarketScanRow } from "./score";

export const RUN_SYMBOL = "__RUN__";
/** Option chains are fetched for this many of the strongest names. */
export const OPTIONS_TOP_N = 150;
/** A scan older than this is refreshed when someone reads it during market hours. */
export const MARKET_SCAN_MAX_AGE_MS = 5 * 60_000;

export type MarketRun = {
  run_id: string;
  as_of: string;
  run_date: string;
  duration_ms: number;
  counts: {
    total: number; fresh: number; prior_close: number; untimed: number; stale: number; suspect: number; no_price: number;
    buy: number; sell: number; hold: number; with_history: number; options_eligible: number;
  };
  sources: SourceReport[];
  /** Strongest option-eligible names, in order; the options pass checks these. */
  top_options: string[];
  persisted: boolean;
  /** Newest session in daily_bars, and how many sessions behind today it is. */
  store_newest?: string | null;
  store_lag_sessions?: number | null;
  /** The last attempt to catch daily_bars up, made just before this run. */
  store_sync?: StoreSyncReport | null;
};

type Db = ReturnType<typeof supabaseAdmin>;
function tryDb(): Db | null { try { return supabaseAdmin(); } catch { return null; } }

// Without a database (local dev, preview) the latest run is kept per instance.
let memRun: MarketRun | null = null;
let memRows = new Map<string, MarketScanRow>();

// ── Stored history, summarised in SQL ──────────────────────────────────────

let statsCache: { at: number; key: string; map: Map<string, BarStats>; detail: string } | null = null;

/** Forget the cached history, after the nightly bars were just topped up. */
export function clearBarStatsCache(): void { statsCache = null; }
const STATS_TTL_MS = 3 * 3600_000;

/**
 * Per-symbol history for every stored stock, in one query: the last 120
 * closes and 21 volumes plus the 52-week range. Postgres does the grouping,
 * so this is one round trip whatever the universe size; REST would cap it at
 * a thousand rows. Null when no direct connection is configured.
 */
export async function loadBarStats(): Promise<{ map: Map<string, BarStats> | null; detail: string | null }> {
  const key = etTradingDate();
  if (statsCache && statsCache.key === key && Date.now() - statsCache.at < STATS_TTL_MS) return { map: statsCache.map, detail: statsCache.detail };
  try {
    const rows = await withPg(async c => (await c.query(`
      with b as (
        select symbol, date, high, low, close, volume,
               row_number() over (partition by symbol order by date desc) as rn
        from daily_bars
        where date >= current_date - 380
      )
      select symbol,
             max(date) filter (where rn = 1)                         as last_date,
             array_agg(close  order by date desc) filter (where rn <= 120) as closes,
             array_agg(volume order by date desc) filter (where rn <= 21)  as volumes,
             array_agg(date   order by date desc) filter (where rn <= 7)   as dates,
             max(high) filter (where rn <= 252)                      as high52,
             min(low)  filter (where rn <= 252)                      as low52,
             count(*)::int                                           as sessions
      from b
      group by symbol
    `)).rows as { symbol: string; last_date: unknown; closes: unknown[]; volumes: unknown[]; dates: unknown[] | null; high52: unknown; low52: unknown; sessions: number }[]);
    const map = new Map<string, BarStats>();
    for (const r of rows) {
      const closes = (r.closes ?? []).map(Number).filter(n => Number.isFinite(n) && n > 0);
      if (!closes.length) continue;
      map.set(String(r.symbol), {
        lastDate: toIsoDate(r.last_date),
        closes,
        volumes: (r.volumes ?? []).map(Number).filter(Number.isFinite),
        high52: r.high52 === null ? null : Number(r.high52),
        low52: r.low52 === null ? null : Number(r.low52),
        sessions: Number(r.sessions) || closes.length,
        dates: (r.dates ?? []).map(toIsoDate),
      });
    }
    let newest = "";
    for (const st of map.values()) if (st.lastDate > newest) newest = st.lastDate;
    const detail = map.size ? `newest stored session ${newest}` : "daily_bars is empty";
    statsCache = { at: Date.now(), key, map, detail };
    return { map, detail };
  } catch (err) {
    const detail = err instanceof PgUnavailable ? err.message : err instanceof Error ? err.message.slice(0, 160) : "failed";
    return { map: null, detail };
  }
}

/** Newest stored session and its lag, in one cheap query. Nulls without a database. */
export async function storeLag(): Promise<{ newest: string | null; lag: number | null }> {
  try {
    const row = await withPg(async c => (await c.query(`select max(date) as newest from daily_bars`)).rows[0] as { newest: unknown } | undefined);
    if (!row?.newest) return { newest: null, lag: null };
    const newest = toIsoDate(row.newest);
    return { newest, lag: sessionsBehind(newest, etTradingDate()) };
  } catch {
    return { newest: null, lag: null };
  }
}

// ── Running a scan ─────────────────────────────────────────────────────────

/** Pure assembly of a run from fetched inputs, so it can be tested. */
export function assembleRun(input: {
  nasdaq: NasdaqRow[]; alpaca: Map<string, AlpacaSnap>; stats: Map<string, BarStats>; optionable: Set<string>;
  now: Date; sources: SourceReport[]; startedMs: number; topN?: number;
}): { run: MarketRun; rows: MarketScanRow[] } {
  const today = etTradingDate(input.now);
  // After the close, today's stored bar (the evening sync) is the last finished
  // session, not a partial day to set aside.
  const close = lastSessionClose(input.now);
  const todayClosed = !!close && etTradingDate(close) === today;
  const ctx = { now: input.now, today, maxAgeSeconds: OPTIONS_RULES.freshness.max_underlying_age_seconds, optionable: input.optionable, todayClosed };
  const byNasdaq = new Map(input.nasdaq.map(r => [r.symbol, r]));
  // Every stock any source knows: stored history covers the liquid market
  // even when Nasdaq's list doesn't answer.
  const symbols = new Set<string>([...byNasdaq.keys(), ...input.alpaca.keys(), ...input.stats.keys()]);
  const rows: MarketScanRow[] = [];
  for (const s of symbols) rows.push(scoreStock(byNasdaq.get(s) ?? null, input.alpaca.get(s) ?? null, input.stats.get(s) ?? null, ctx, s));
  const c = { total: rows.length, fresh: 0, prior_close: 0, untimed: 0, stale: 0, suspect: 0, no_price: 0, buy: 0, sell: 0, hold: 0, with_history: 0, options_eligible: 0 };
  for (const r of rows) {
    if (r.freshness === "FRESH") c.fresh++;
    else if (r.freshness === "PRIOR_CLOSE") c.prior_close++;
    else if (r.freshness === "UNTIMED") c.untimed++;
    else if (r.freshness === "STALE") c.stale++;
    else if (r.freshness === "SUSPECT") c.suspect++;
    else c.no_price++;
    if (r.signal === "BUY") c.buy++; else if (r.signal === "SELL") c.sell++; else if (r.signal === "HOLD") c.hold++;
    if (r.history_sessions > 0) c.with_history++;
    if (optionsEligible(r)) c.options_eligible++;
  }
  const asOf = input.now.toISOString();
  return {
    rows,
    run: {
      run_id: `mkt-${input.now.getTime().toString(36)}`, as_of: asOf, run_date: today,
      duration_ms: input.now.getTime() - input.startedMs,
      counts: c, sources: input.sources, top_options: topForOptions(rows, input.topN ?? OPTIONS_TOP_N), persisted: false,
    },
  };
}

let inflight: Promise<MarketRun> | null = null;

/** Snapshot, score and store the whole market. Concurrent callers share one run. */
export function runMarketScan(opts: { storeSync?: StoreSyncReport | null } = {}): Promise<MarketRun> {
  if (!inflight) inflight = doRun(opts.storeSync ?? null).finally(() => { inflight = null; });
  return inflight;
}

async function doRun(storeSync: StoreSyncReport | null): Promise<MarketRun> {
  const startedMs = Date.now();
  const cfg = alpacaConfig();
  // Loaded here, not at the top: universe.ts pulls in route modules (auth),
  // which the pure parts of this file and their tests don't need.
  const { loadOptionableSymbols } = await import("../optionsAnalysis/universe");
  // Nasdaq's list is off unless MARKET_SCAN_NASDAQ=on. It answers previews
  // in seconds but never answered the live site (Dec 18), where waiting for
  // it pushed the run past the 60-second limit. Stored history and the
  // optionable list load side by side.
  const useNasdaq = process.env.MARKET_SCAN_NASDAQ === "on";
  const statsStarted = Date.now();
  const [nasdaq, optionable, stats] = await Promise.all([
    useNasdaq
      ? fetchNasdaqStocks(10_000, 1)
      : Promise.resolve({ rows: [] as NasdaqRow[], report: { name: "Nasdaq stock screener", ok: false, rows: 0, detail: "off (MARKET_SCAN_NASDAQ is not on)" } as SourceReport }),
    loadOptionableSymbols(),
    loadBarStats().then(r => ({ ...r, ms: Date.now() - statsStarted })),
  ]);
  const sources: SourceReport[] = [nasdaq.report];
  // How far behind the store is, so a broken nightly sync shows up here.
  let storeDetail = stats.detail;
  let storeNewest: string | null = null;
  let storeLag: number | null = null;
  if (stats.map?.size) {
    const today = etTradingDate();
    let current = 0;
    for (const st of stats.map.values()) if (sessionsBehind(st.lastDate, today) === 0) current++;
    const newest = /newest stored session (\S+)/.exec(stats.detail ?? "")?.[1];
    const lag = newest ? sessionsBehind(newest, today) : null;
    storeNewest = newest ?? null;
    storeLag = lag;
    storeDetail = `${stats.detail}${lag !== null ? ` (${lag} ${lag === 1 ? "session" : "sessions"} behind)` : ""}; ${current} symbols current`;
  }
  sources.push({ name: "Stored daily bars", ok: !!stats.map && stats.map.size > 0, rows: stats.map?.size ?? 0, detail: storeDetail, ms: stats.ms });
  let alpaca = new Map<string, AlpacaSnap>();
  if (cfg) {
    const symbols = [...new Set([...nasdaq.rows.map(r => r.symbol), ...(stats.map?.keys() ?? [])])];
    const res = await fetchAlpacaSnapshots(symbols, cfg, startedMs + 30_000);
    alpaca = res.map;
    sources.push(res.report);
  } else {
    sources.push({ name: "Alpaca snapshots", ok: false, rows: 0, detail: "No ALPACA_DATA_KEY_ID / ALPACA_DATA_SECRET_KEY set; prices carry no trade time" });
  }
  if (!nasdaq.rows.length && !alpaca.size && !stats.map?.size) throw new Error(`No market snapshot: ${sources.map(s => `${s.name}: ${s.detail ?? "ok"}`).join("; ")}`);

  const { run, rows } = assembleRun({
    nasdaq: nasdaq.rows, alpaca, stats: stats.map ?? new Map(), optionable: new Set(optionable),
    now: new Date(), sources, startedMs,
  });
  run.store_newest = storeNewest;
  run.store_lag_sessions = storeLag;
  run.store_sync = storeSync;
  run.persisted = await saveRun(run, rows);
  return run;
}

// ── Storage ────────────────────────────────────────────────────────────────

function toRecord(runId: string, asOf: string, r: MarketScanRow) {
  return {
    symbol: r.symbol, run_id: runId, as_of: asOf, freshness: r.freshness, signal: r.signal, score: r.score,
    optionable: r.optionable, change_pct: r.change_pct, price: r.price, volume: r.volume, detail: r,
  };
}

async function saveRun(run: MarketRun, rows: MarketScanRow[]): Promise<boolean> {
  memRun = { ...run, persisted: false };
  memRows = new Map(rows.map(r => [r.symbol, r]));
  const records = rows.map(r => toRecord(run.run_id, run.as_of, r));
  const runRecord = { symbol: RUN_SYMBOL, run_id: run.run_id, as_of: run.as_of, freshness: null, signal: null, score: null, optionable: false, change_pct: null, price: null, volume: null, detail: { ...run, persisted: true } };
  // One statement over a direct connection when there is one.
  try {
    await withPg(async c => {
      await c.query(`
        insert into market_scan (symbol, run_id, as_of, freshness, signal, score, optionable, change_pct, price, volume, detail)
        select symbol, run_id, as_of, freshness, signal, score, optionable, change_pct, price, volume, detail
        from json_populate_recordset(null::market_scan, $1::json)
        on conflict (symbol) do update set
          run_id = excluded.run_id, as_of = excluded.as_of, freshness = excluded.freshness, signal = excluded.signal,
          score = excluded.score, optionable = excluded.optionable, change_pct = excluded.change_pct,
          price = excluded.price, volume = excluded.volume, detail = excluded.detail`,
        [JSON.stringify([...records, runRecord])]);
      // Symbols missing from three days of scans (delisted, renamed) drop out.
      await c.query(`delete from market_scan where as_of < now() - interval '3 days'`);
    });
    return true;
  } catch (err) {
    if (!(err instanceof PgUnavailable && err.reason === "no_connection_string")) {
      console.error("[market-scan] direct write failed:", err instanceof Error ? err.message : err);
    }
  }
  const db = tryDb();
  if (!db) return false;
  const all = [...records, runRecord];
  for (let i = 0; i < all.length; i += 1000) {
    const { error } = await db.from("market_scan").upsert(all.slice(i, i + 1000), { onConflict: "symbol" });
    if (error) { console.error("[market-scan] save failed:", error.message); return false; }
  }
  return true;
}

// ── Reading ────────────────────────────────────────────────────────────────

export async function readMarketRun(): Promise<MarketRun | null> {
  const db = tryDb();
  if (db) {
    const { data, error } = await db.from("market_scan").select("detail").eq("symbol", RUN_SYMBOL).maybeSingle();
    if (!error && data?.detail) return data.detail as MarketRun;
  }
  return memRun;
}

export async function readMarketRows(symbols: string[]): Promise<MarketScanRow[]> {
  if (!symbols.length) return [];
  const db = tryDb();
  if (db) {
    const { data, error } = await db.from("market_scan").select("detail").in("symbol", symbols.slice(0, 200));
    if (!error && data) return data.map(d => d.detail as MarketScanRow);
  }
  return symbols.map(s => memRows.get(s)).filter((r): r is MarketScanRow => !!r);
}

/** Strongest leans each way among stocks with a usable price. */
export async function readLeaders(side: "BUY" | "SELL", limit = 10, optionableOnly = false): Promise<MarketScanRow[]> {
  const db = tryDb();
  if (db) {
    let q = db.from("market_scan").select("detail").eq("signal", side).in("freshness", ["FRESH", "PRIOR_CLOSE", "UNTIMED"]).gte("volume", 250_000);
    if (optionableOnly) q = q.eq("optionable", true);
    const { data, error } = await q.order("score", { ascending: side === "SELL" }).limit(limit);
    if (!error && data) return data.map(d => d.detail as MarketScanRow);
  }
  return [...memRows.values()]
    .filter(r => r.signal === side && (r.freshness === "FRESH" || r.freshness === "PRIOR_CLOSE" || r.freshness === "UNTIMED") && (r.volume ?? 0) >= 250_000 && (!optionableOnly || r.optionable))
    .sort((a, b) => side === "BUY" ? (b.score ?? 0) - (a.score ?? 0) : (a.score ?? 0) - (b.score ?? 0))
    .slice(0, limit);
}

/** The most recent regular-session close at or before `now` (16:00 ET, 13:00 on early-close days). */
export function lastSessionClose(now: Date): Date | null {
  const today = etTradingDate(now);
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.parse(`${today}T12:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
    if (!isTradingDay(d)) continue;
    const early = nyseCalendar(Number(d.slice(0, 4))).earlyCloses.has(d);
    const iso = etNaiveToIso(`${d}T${early ? "13" : "16"}:00:00`);
    if (iso && Date.parse(iso) <= now.getTime()) return new Date(iso);
  }
  return null;
}

/**
 * True when the stored scan is too old to answer from: during the session,
 * after a few minutes; while closed, when it was taken before the last
 * session's close (plus a few minutes for the final prints to land).
 */
export function needsRefresh(run: MarketRun | null, now = new Date()): boolean {
  if (!run) return true;
  const age = now.getTime() - Date.parse(run.as_of);
  if (nyseSessionStatus(now).status === "OPEN") return age > MARKET_SCAN_MAX_AGE_MS;
  const close = lastSessionClose(now);
  return !!close && Date.parse(run.as_of) < close.getTime() + MARKET_SCAN_MAX_AGE_MS && now.getTime() >= close.getTime() + MARKET_SCAN_MAX_AGE_MS;
}
