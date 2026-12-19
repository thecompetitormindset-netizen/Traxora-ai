export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 60;

// Options analysis (v4.1) — deterministic by default, zero model calls.
// Each UNIVERSE symbol gets its own v4.1 input built from public data, run
// through the deterministic analyst, and reviewed by the application
// validator. Results are persisted per (ET trading day, symbol) and shared by
// every viewer; at read time an approved candidate is re-checked for
// freshness before it may be shown (see optionsAnalysis/display.ts).

import { viewer } from "@/app/lib/viewer";
import { supabaseAdmin } from "@/app/lib/supabase";
import { UNIVERSE } from "@/app/api/market/options-scan/route";
import { etTradingDate, lastSessionClose, nyseSessionStatus, scanWarm, type SessionStatus } from "@/app/lib/marketTime";
import { checkRateLimit } from "@/app/lib/rateLimit";
import { lastCloseOf, passesCurrentRules, toDisplay, toResearch, type DisplayAnalysis, type ResearchDetail, type StoredAnalysis } from "@/app/lib/optionsAnalysis/display";
import { SYMBOL_PATTERN, analyzeLiveSymbol, loadEarnings } from "@/app/lib/optionsAnalysis/service";
import { POLICY_VERSION } from "@/app/lib/optionsAnalysis/policy";
import { RULES_VERSION } from "@/app/lib/optionsAnalysis/rules";
import { after } from "next/server";
import { STATE_SYMBOL, getScanState, isRunning, lastScanError, readCandidates, readSummaries, recheckSymbols, type ScanState } from "@/app/lib/optionsAnalysis/scan";
import { buildUniverse } from "@/app/lib/optionsAnalysis/universe";
import { pickRechecks } from "@/app/lib/optionsAnalysis/recheck";
import { plainReason } from "@/app/components/fieldnotes/uiState";
import { readMarketRun, type MarketRun } from "@/app/lib/marketScan/store";
import { refreshMarketScanIfOld } from "@/app/lib/marketScan/refresh";

const REFRESH_WHILE_OPEN_MS   = 5 * 60 * 1000;
const REFRESH_WHILE_CLOSED_MS = 30 * 60 * 1000;
const RESCAN_COOLDOWN_MS      = 2 * 60 * 1000;
const CONCURRENCY             = 6;
const IV_HISTORY_DAYS         = 252;
const SYMBOL_REFRESH_MS       = 60 * 1000;

export type ResearchResponse = { detail: ResearchDetail; universe: boolean };

export type OptionsAnalysisResponse = {
  as_of: string | null;
  session: SessionStatus;
  engine: "deterministic";
  policy_version: string;
  persisted: boolean;
  // Why the shared result couldn't be saved or read (database error code +
  // short message), so a deployment problem is visible without server logs.
  store_error: string | null;
  // Today's ideas (candidates) only — the full list of checked names is summarized in `scan` and `reasons`.
  analyses: DisplayAnalysis[];
  scan: ScanSummary | null;
  reasons: { reason: string; count: number }[];
  /** The latest whole-market scan the option checks were chosen from. */
  market: MarketSummary | null;
  /** While the market is closed: the session close the ideas were checked at, once that check has run. */
  last_close: string | null;
};

export type MarketSummary = {
  as_of: string; total: number; fresh: number; prior_close: number; untimed: number; buy: number; sell: number; hold: number;
  options_eligible: number; timed_prices: boolean;
};

function marketSummary(run: MarketRun | null): MarketSummary | null {
  if (!run) return null;
  const c = run.counts;
  return {
    as_of: run.as_of, total: c.total, fresh: c.fresh, prior_close: c.prior_close ?? 0, untimed: c.untimed, buy: c.buy, sell: c.sell, hold: c.hold,
    options_eligible: c.options_eligible, timed_prices: c.fresh > 0,
  };
}

export type ScanSummary = {
  total: number; thin: number; deep: number; checked: number; unavailable: number;
  /** Optionable names the whole-market scan ranked below the top ones (their chains aren't fetched). */
  ranked: number;
  running: boolean; finished: boolean; started_at: string; updated_at: string;
};

// During market hours, start a new pass when the last one finished this long
// ago. A pass on the whole-market scan's top names takes minutes, so it can
// repeat inside the 40-minute window delayed quotes stay usable.
const RESCAN_AFTER_MS = 30 * 60_000;

function summarize(s: ScanState | null): ScanSummary | null {
  if (!s) return null;
  return {
    total: s.total, thin: s.thin, deep: s.deep.length, checked: s.checked, unavailable: s.unavailable, ranked: s.ranked ?? 0,
    running: isRunning(s), finished: !!s.finished_at, started_at: s.started_at, updated_at: s.updated_at,
  };
}

/** Ask the scan route to start a pass, or continue `run` (fire-and-forget). */
function kickScan(origin: string, by: string, run?: string) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return;
  after(async () => {
    try {
      const q = run ? `run=${encodeURIComponent(run)}` : `by=${encodeURIComponent(by)}`;
      await fetch(`${origin}/api/cron/options-scan?${q}`, {
        headers: { authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(4_000),
      });
    } catch { /* the scan continues on its own */ }
  });
}

/** What the scan needs now: a new pass, resuming a stopped one, or nothing. */
function scanAction(s: ScanState | null): "start" | "resume" | null {
  // While the market is closed, or in the first minutes after the open while
  // the 15-minute-delayed quotes still show yesterday, every full check fails
  // on stale prices, so passes only start once the quotes have caught up.
  if (!scanWarm()) return null;
  if (!s) return "start";
  if (isRunning(s)) return null;
  if (!s.finished_at) return "resume"; // stopped part-way: carry on from where it stopped
  return Date.now() - Date.parse(s.finished_at) > RESCAN_AFTER_MS ? "start" : null;
}

// Per instance: don't fire more than one scan request or idea re-check per window.
let lastKickAt = 0;
let lastRecheckAt = 0;
const KICK_COOLDOWN_MS = 30_000;
const RECHECK_COOLDOWN_MS = 2 * 60_000;
const RECHECK_MAX = 4;
const MEMCACHE_TTL_MS = 10 * 60_000;
// While the market is closed, the popular names plus this many of the
// whole-market scan's strongest are checked once on the last close's prices.
const CLOSE_TOP_N = 8;
let closeTriedFor: string | null = null;

const THIN_REASON = "Shares barely trade — its options are too thin";
const RANKED_REASON = "The whole-market scan ranked it below today's top names";

async function overview(origin: string, actor: string, force: boolean): Promise<Response> {
  const [state, marketRun] = await Promise.all([getScanState(), readMarketRun().catch(() => null)]);
  refreshMarketScanIfOld(origin, marketRun);
  const action = force && !isRunning(state) ? "start" : scanAction(state);
  if (action && Date.now() - lastKickAt > KICK_COOLDOWN_MS) {
    lastKickAt = Date.now();
    kickScan(origin, actor, action === "resume" ? state!.run_id : undefined);
  }

  let summaries = await readSummaries();
  let candidates = await readCandidates();
  // Ideas saved under older rules are dropped and checked again below.
  const savedCount = candidates.length;
  candidates = candidates.filter(passesCurrentRules);
  const outdated = candidates.length < savedCount;
  let persisted = true;
  // Nothing checked yet today (first visit, or no database): check the
  // popular names right away so the page has something to show.
  const close = lastSessionClose()?.toISOString() ?? null;
  if (summaries.length === 0) {
    const reuse = memCache?.run_date === etTradingDate() && Date.now() - memCache.at < MEMCACHE_TTL_MS;
    if (close && !reuse) closeTriedFor = close;
    const fresh = reuse ? { rows: memCache!.rows, persisted: false } : await generateOnce("lazy", close ? closeSymbols(marketRun) : undefined);
    persisted = fresh.persisted;
    summaries = fresh.rows.map(r => ({ symbol: r.symbol, review_status: r.review_status, code: r.output?.no_trade_reason?.code ?? null, detail: r.output?.no_trade_reason?.detail ?? null }));
    candidates = fresh.rows.filter(r => r.review_status === "APPROVED_CANDIDATE");
  }

  const now = new Date();
  const open = nyseSessionStatus(now).status === "OPEN";
  // Market closed and nothing checked on the last close's prices yet (on this
  // instance): check the popular and top-ranked names as of that close.
  if (close && closeTriedFor !== close && (outdated || !candidates.some(r => lastCloseOf(r.input) === close))) {
    closeTriedFor = close;
    const fresh = await generateOnce("last-close", closeSymbols(marketRun));
    if (fresh.rows.length) {
      const bySymbol = new Map(fresh.rows.map(r => [r.symbol, r]));
      summaries = [...summaries.filter(x => !bySymbol.has(x.symbol)), ...fresh.rows.map(r => ({
        symbol: r.symbol, review_status: r.review_status, code: r.output?.no_trade_reason?.code ?? null, detail: r.output?.no_trade_reason?.detail ?? null,
      }))];
      candidates = [...candidates.filter(r => !bySymbol.has(r.symbol)), ...fresh.rows.filter(r => r.review_status === "APPROVED_CANDIDATE")];
      persisted = persisted && fresh.persisted;
    }
  }
  const shown = candidates.map(r => toDisplay(r, now));
  // Ideas age out quickly on delayed quotes: re-check expired ones in the
  // background, and popular names whose last check hit an old stock price.
  const expired = shown.filter(d => d.status === "STALE_CANDIDATE").map(d => d.symbol);
  const recheck = scanWarm(now) ? pickRechecks(expired, summaries, UNIVERSE, RECHECK_MAX) : [];
  if (open && recheck.length && Date.now() - lastRecheckAt > RECHECK_COOLDOWN_MS) {
    lastRecheckAt = Date.now();
    after(() => recheckSymbols(recheck, "recheck").catch(err => console.error("[options-analysis] recheck failed:", err)));
  }
  const counts = new Map<string, number>();
  for (const x of summaries) {
    if (x.review_status === "APPROVED_CANDIDATE") continue;
    const reason = plainReason({
      status: x.review_status === "REJECTED" ? "UNAVAILABLE" : "NO_TRADE",
      output: x.code ? ({ no_trade_reason: { code: x.code, detail: x.detail ?? "" } } as unknown as DisplayAnalysis["output"]) : null,
    }, open);
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  if (state?.thin) counts.set(THIN_REASON, state.thin);
  if (state?.ranked) counts.set(RANKED_REASON, state.ranked);
  const reasons = [...counts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);

  let scan = summarize(state);
  if (!scan) {
    // No pass yet today: report the universe size (cheap, cached) so the page
    // can say what will be checked.
    const u = await buildUniverse().catch(() => null);
    scan = {
      total: u ? u.deep.length + u.thin.length : summaries.length, thin: 0, deep: u?.deep.length ?? summaries.length,
      checked: 0, unavailable: 0, ranked: 0, running: false, finished: false, started_at: now.toISOString(), updated_at: now.toISOString(),
    };
  }
  const body: OptionsAnalysisResponse = {
    as_of: state?.updated_at ?? now.toISOString(),
    session: nyseSessionStatus(now),
    engine: "deterministic",
    policy_version: POLICY_VERSION,
    persisted,
    store_error: lastScanError ?? (persisted ? null : lastStoreError),
    analyses: shown.sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.symbol.localeCompare(b.symbol)),
    scan,
    reasons,
    market: marketSummary(marketRun),
    last_close: close && (closeTriedFor === close || candidates.some(r => lastCloseOf(r.input) === close)) ? close : null,
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
}

type Row = StoredAnalysis & { run_date: string };

// Per-instance fallback when the table is missing or unreachable, so a GET
// storm doesn't refetch the whole universe on every request.
let memCache: { run_date: string; at: number; rows: Row[] } | null = null;
let inflight: Promise<{ rows: Row[]; persisted: boolean }> | null = null;
let lastStoreError: string | null = null;

function noteStoreError(where: string, err: { code?: string; message?: string; details?: string } | null | undefined) {
  if (!err) return;
  // Network failures ("fetch failed") carry the real cause (DNS, TLS…) in
  // details; the database host is public, so name it to make config errors obvious.
  let host = "unset";
  try { host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").host || "invalid"; } catch { host = "invalid URL"; }
  const cause = /Caused by: ([^\n]+)/.exec(err.details ?? "")?.[1];
  lastStoreError = `${where}: ${err.code ? `[${err.code}] ` : ""}${(err.message ?? "unknown error").slice(0, 120)}${cause ? ` — ${cause.slice(0, 120)}` : ""} (host: ${host})`;
  console.error("[options-analysis]", lastStoreError);
}

type Db = ReturnType<typeof supabaseAdmin>;

// Persistence is best-effort: without a database (local dev, outage) the
// analysis still runs and is served from the per-instance cache.
function tryDb(): Db | null {
  try { return supabaseAdmin(); }
  catch (err) {
    console.error("[options-analysis] database unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}

async function loadIvHistory(db: Db | null, today: string): Promise<Map<string, number[]>> {
  const map = new Map<string, number[]>();
  if (!db) return map;
  const { data, error } = await db
    .from("options_iv_history").select("symbol, atm_iv")
    .lt("as_of_date", today).order("as_of_date", { ascending: false })
    .limit(UNIVERSE.length * IV_HISTORY_DAYS);
  if (error) { console.error("[options-analysis] IV history read error:", error.message); return map; }
  for (const r of data ?? []) {
    const iv = Number(r.atm_iv);
    if (!Number.isFinite(iv)) continue;
    const list = map.get(r.symbol as string) ?? [];
    if (list.length < IV_HISTORY_DAYS) list.push(iv);
    map.set(r.symbol as string, list);
  }
  return map;
}

async function analyzeSymbol(
  symbol: string, runDate: string, earnings: Awaited<ReturnType<typeof loadEarnings>>, ivHistory: number[],
): Promise<{ row: Row; atmIv: number | null } | null> {
  const r = await analyzeLiveSymbol(symbol, earnings, ivHistory);
  return r ? { row: { ...r.row, run_date: runDate }, atmIv: r.atmIv } : null;
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

/** Popular names, then the whole-market scan's strongest, without repeats. */
function closeSymbols(run: MarketRun | null): string[] {
  return [...new Set([...UNIVERSE, ...(run?.top_options ?? []).slice(0, CLOSE_TOP_N)])];
}

async function generate(actor: string, symbols: readonly string[] = UNIVERSE): Promise<{ rows: Row[]; persisted: boolean }> {
  const runDate = etTradingDate();
  const db = tryDb();
  const [earnings, ivHistory] = await Promise.all([loadEarnings(), loadIvHistory(db, runDate)]);
  const results = (await pool([...symbols], CONCURRENCY, sym => analyzeSymbol(sym, runDate, earnings, ivHistory.get(sym) ?? [])))
    .filter((r): r is NonNullable<typeof r> => r !== null);
  const rows = results.map(r => r.row);
  memCache = { run_date: runDate, at: Date.now(), rows: [...(memCache?.run_date === runDate ? memCache.rows.filter(x => !rows.some(r => r.symbol === x.symbol)) : []), ...rows] };
  for (const r of rows) symbolCache.set(r.symbol, r);
  if (!db) return { rows, persisted: false };
  const persisted = await persistRows(db, rows, actor);

  const ivRows = results.filter(r => r.atmIv !== null).map(r => ({ symbol: r.row.symbol, as_of_date: runDate, atm_iv: r.atmIv }));
  if (ivRows.length) {
    const { error: ivErr } = await db.from("options_iv_history").upsert(ivRows, { onConflict: "symbol,as_of_date" });
    if (ivErr && !lastStoreError) noteStoreError("iv-history", ivErr);
  }
  return { rows, persisted };
}

function generateOnce(actor: string, symbols?: readonly string[]) {
  inflight ??= generate(actor, symbols).finally(() => { inflight = null; });
  return inflight;
}

async function readToday(): Promise<{ rows: Row[]; persisted: boolean }> {
  const runDate = etTradingDate();
  const cached = memCache?.run_date === runDate ? memCache.rows : [];
  const db = tryDb();
  if (!db) { lastStoreError = "database not configured"; return { rows: cached, persisted: false }; }
  const { data, error } = await db
    .from("options_analyses")
    .select("run_date, symbol, as_of, input, output, review_status, review_errors, pricing")
    .eq("run_date", runDate).neq("symbol", STATE_SYMBOL);
  if (error) {
    noteStoreError("read", error);
    return { rows: cached, persisted: false };
  }
  return { rows: (data ?? []) as Row[], persisted: true };
}

// Rows carry their full input (option chain, bars), so save in small batches
// to stay well under request-size limits.
const PERSIST_BATCH = 5;

async function persistRows(db: Db | null, rows: Row[], actor: string): Promise<boolean> {
  if (!db) { lastStoreError = "database not configured"; return false; }
  if (rows.length === 0) return false;
  for (let i = 0; i < rows.length; i += PERSIST_BATCH) {
    const { error } = await db.from("options_analyses").upsert(
      rows.slice(i, i + PERSIST_BATCH).map(r => ({
        run_date: r.run_date, symbol: r.symbol, as_of: r.as_of, engine: "deterministic",
        policy_version: POLICY_VERSION, rules_version: RULES_VERSION,
        input: r.input, output: r.output, review_status: r.review_status, review_errors: r.review_errors,
        pricing: r.pricing, generated_by: actor, updated_at: new Date().toISOString(),
      })),
      { onConflict: "run_date,symbol" },
    );
    if (error) { noteStoreError("save", error); return false; }
  }
  lastStoreError = null;
  return true;
}

// One symbol, live — for the research page. Universe symbols update the
// shared day row; any other valid symbol is analyzed on demand and only
// cached per instance (never written to the shared table).
const symbolCache = new Map<string, Row>();

async function analyzeOne(symbol: string, actor: string): Promise<Row | null> {
  const runDate = etTradingDate();
  const db = tryDb();
  const [earnings, ivHistory] = await Promise.all([loadEarnings(), loadIvHistory(db, runDate)]);
  const r = await analyzeSymbol(symbol, runDate, earnings, ivHistory.get(symbol) ?? []);
  if (!r) return null;
  symbolCache.set(symbol, r.row);
  if ((UNIVERSE as readonly string[]).includes(symbol)) {
    if (memCache?.run_date === runDate) {
      memCache = { ...memCache, rows: [...memCache.rows.filter(x => x.symbol !== symbol), r.row] };
    }
    await persistRows(db, [r.row], actor);
  }
  return r.row;
}

async function researchFor(symbol: string, opts: { force: boolean; actor: string }): Promise<Response> {
  const universe = (UNIVERSE as readonly string[]).includes(symbol);
  const runDate = etTradingDate();
  let row: Row | undefined = symbolCache.get(symbol);
  if (row && row.run_date !== runDate) row = undefined;
  if (!row && universe) row = (await readToday()).rows.find(r => r.symbol === symbol);
  // Rows saved by the whole-universe scan are slimmed (no full chain or price
  // history); re-analyze live so the research page has everything.
  if (row && (row.input.bars?.length ?? 0) < 30) row = undefined;
  // Market closed: a row from before the close is re-checked on the closing prices.
  const close = lastSessionClose()?.toISOString() ?? null;
  if (row && close && lastCloseOf(row.input) !== close) row = undefined;
  // A saved idea that today's rules would reject is analyzed again.
  if (row && !passesCurrentRules(row)) row = undefined;
  const age = row ? Date.now() - Date.parse(row.as_of) : Infinity;
  const maxAge = nyseSessionStatus().status === "OPEN" ? REFRESH_WHILE_OPEN_MS : REFRESH_WHILE_CLOSED_MS;

  if (opts.force && age < SYMBOL_REFRESH_MS) {
    return Response.json({ error: "cooldown", retryAfterSeconds: Math.ceil((SYMBOL_REFRESH_MS - age) / 1000) }, { status: 429 });
  }
  if (!row || opts.force || age >= maxAge) {
    row = (await analyzeOne(symbol, opts.actor)) ?? undefined;
  }
  if (!row) return Response.json({ error: "unavailable", detail: "Required market data could not be retrieved for this symbol." }, { status: 404 });
  const body: ResearchResponse = { detail: toResearch(row, new Date()), universe };
  return Response.json(body, { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } });
}

function symbolParam(req: Request): string | null | "invalid" {
  const raw = new URL(req.url).searchParams.get("symbol");
  if (raw === null) return null;
  const sym = raw.trim().toUpperCase();
  return SYMBOL_PATTERN.test(sym) ? sym : "invalid";
}


const ORDER: Record<DisplayAnalysis["status"], number> = { PAPER_CANDIDATE: 0, STALE_CANDIDATE: 1, NO_TRADE: 2, UNAVAILABLE: 3 };


// ── Handlers ──────────────────────────────────────────────────────────────────
export async function GET(req: Request) {
  const session = await viewer();
  if (!session?.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const sym = symbolParam(req);
    if (sym === "invalid") return Response.json({ error: "invalid_symbol" }, { status: 400 });
    if (sym) {
      if (!checkRateLimit(`options-research:${session.user.email ?? "anon"}`, 30, 60_000)) {
        return Response.json({ error: "rate_limited", retryAfterSeconds: 60 }, { status: 429 });
      }
      return await researchFor(sym, { force: false, actor: "lazy" });
    }
    return await overview(new URL(req.url).origin, "lazy", false);
  } catch (err) {
    console.error("[options-analysis] GET failed:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await viewer();
  if (!session?.user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const sym = symbolParam(req);
    if (sym === "invalid") return Response.json({ error: "invalid_symbol" }, { status: 400 });
    if (sym) return await researchFor(sym, { force: true, actor: session.user.email ?? "unknown" });
    const state = await getScanState();
    if (state?.finished_at && Date.now() - Date.parse(state.finished_at) < RESCAN_COOLDOWN_MS) {
      return Response.json(
        { error: "cooldown", retryAfterSeconds: Math.ceil((RESCAN_COOLDOWN_MS - (Date.now() - Date.parse(state.finished_at))) / 1000) },
        { status: 429 },
      );
    }
    return await overview(new URL(req.url).origin, session.user.email ?? "unknown", true);
  } catch (err) {
    console.error("[options-analysis] POST failed:", err instanceof Error ? err.message : err);
    return Response.json({ error: "Internal error" }, { status: 500 });
  }
}
