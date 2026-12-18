// Whole-market price snapshots from free sources, in a handful of requests.
//
// Asking for prices one stock at a time is what kept the old scan to a few
// hundred names a morning: the free per-symbol feeds allow a call or two a
// second at best. These two sources answer for thousands of stocks per call:
//
// - Nasdaq's screener (no key): every US-listed stock in ONE request — last
//   sale, change and the day's consolidated share volume. It carries no time
//   for each price, so a price from it can rank a stock but can never be
//   called fresh.
// - Alpaca's market data (free account, key in ALPACA_DATA_KEY_ID /
//   ALPACA_DATA_SECRET_KEY): snapshots for hundreds of symbols per request at
//   200 requests a minute, each price with its exact trade time. The free plan
//   serves the IEX exchange only (a small slice of all trading), so its prices
//   are real trades but its volume is not the whole market's.
//
// Parsing is pure and kept apart from fetching so it can be tested on
// recorded responses. Missing values stay null; nothing is coerced to zero.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

export type NasdaqRow = {
  symbol: string;
  name: string | null;
  price: number | null;
  netChange: number | null;
  changePct: number | null;
  volume: number | null;
  marketCap: number | null;
};

export type AlpacaSnap = {
  price: number | null;
  /** ISO time of the latest trade, as Alpaca reports it. */
  tradeTime: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  /** Volume on the requested feed only (IEX on the free plan). */
  feedVolume: number | null;
  /** Session date (ET) the daily bar belongs to. */
  barDate: string | null;
  prevClose: number | null;
};

const num = (s: unknown): number | null => {
  if (typeof s === "number") return Number.isFinite(s) ? s : null;
  if (typeof s !== "string") return null;
  const cleaned = s.replace(/[$,%\s]/g, "");
  if (!cleaned || cleaned === "NA" || cleaned === "N/A") return null;
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
};

/** "BRK/B" and "BRK^B" style share classes → "BRK.B"; anything else odd is dropped. */
export function normalizeSymbol(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase().replace("/", ".");
  return /^[A-Z]{1,5}(\.[A-Z])?$/.test(s) ? s : null;
}

/** Nasdaq screener JSON → one row per ordinary symbol. */
export function parseNasdaqScreener(json: unknown): NasdaqRow[] {
  const d = (json as { data?: { rows?: unknown; table?: { rows?: unknown }; data?: { rows?: unknown } } } | null)?.data;
  const rows = d?.rows ?? d?.table?.rows ?? d?.data?.rows;
  if (!Array.isArray(rows)) return [];
  const out: NasdaqRow[] = [];
  const seen = new Set<string>();
  for (const r of rows as Record<string, unknown>[]) {
    const symbol = normalizeSymbol(r.symbol);
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    const price = num(r.lastsale ?? r.lastSalePrice);
    out.push({
      symbol,
      name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : null,
      price: price !== null && price > 0 ? price : null,
      netChange: num(r.netchange ?? r.netChange),
      changePct: num(r.pctchange ?? r.percentageChange),
      volume: num(r.volume),
      marketCap: num(r.marketCap),
    });
  }
  return out;
}

type AlpacaBar = { t?: unknown; o?: unknown; h?: unknown; l?: unknown; c?: unknown; v?: unknown };
type AlpacaSnapshotJson = {
  latestTrade?: { t?: unknown; p?: unknown } | null;
  dailyBar?: AlpacaBar | null;
  prevDailyBar?: AlpacaBar | null;
};

const isoOrNull = (t: unknown): string | null => {
  if (typeof t !== "string") return null;
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/** ET calendar date of an instant. */
function etDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(iso));
}

/**
 * Alpaca multi-symbol snapshots → map by symbol. The response is keyed by
 * symbol, either at the top level or under `snapshots`.
 */
export function parseAlpacaSnapshots(json: unknown): Map<string, AlpacaSnap> {
  const out = new Map<string, AlpacaSnap>();
  if (!json || typeof json !== "object") return out;
  const root = json as Record<string, unknown>;
  const body = (root.snapshots && typeof root.snapshots === "object" ? root.snapshots : root) as Record<string, unknown>;
  for (const [key, value] of Object.entries(body)) {
    const symbol = normalizeSymbol(key);
    if (!symbol || !value || typeof value !== "object") continue;
    const s = value as AlpacaSnapshotJson;
    const p = num(s.latestTrade?.p);
    const tradeTime = isoOrNull(s.latestTrade?.t);
    const barTime = isoOrNull(s.dailyBar?.t);
    out.set(symbol, {
      price: p !== null && p > 0 ? p : null,
      tradeTime: p !== null && p > 0 ? tradeTime : null,
      open: num(s.dailyBar?.o),
      high: num(s.dailyBar?.h),
      low: num(s.dailyBar?.l),
      feedVolume: num(s.dailyBar?.v),
      barDate: barTime ? etDate(barTime) : null,
      prevClose: num(s.prevDailyBar?.c),
    });
  }
  return out;
}

// ── Fetching ────────────────────────────────────────────────────────────────

export type SourceReport = { name: string; ok: boolean; rows: number; detail: string | null; ms?: number };

/**
 * Every US-listed stock from Nasdaq's screener, in one request, with one
 * retry. The list is about 7,000 rows and has been slow to answer at times,
 * so each try gets its own generous time limit.
 */
export async function fetchNasdaqStocks(timeoutMs = 25_000, tries = 2): Promise<{ rows: NasdaqRow[]; report: SourceReport }> {
  const name = "Nasdaq stock screener";
  const started = Date.now();
  let detail = "failed";
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const r = await fetch("https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=10000&download=true", {
        cache: "no-store",
        headers: { "User-Agent": UA, Accept: "application/json", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) { detail = `HTTP ${r.status}`; continue; }
      const rows = parseNasdaqScreener(await r.json());
      if (rows.length > 1000) return { rows, report: { name, ok: true, rows: rows.length, detail: attempt > 1 ? `answered on try ${attempt}` : null, ms: Date.now() - started } };
      detail = `only ${rows.length} rows`;
    } catch (err) {
      detail = err instanceof Error ? err.message.slice(0, 120) : "failed";
    }
  }
  return { rows: [], report: { name, ok: false, rows: 0, detail: `${detail} (${tries} tries)`, ms: Date.now() - started } };
}

export type AlpacaConfig = { keyId: string; secret: string; feed: string };

export function alpacaConfig(env: Record<string, string | undefined> = process.env): AlpacaConfig | null {
  const keyId = env.ALPACA_DATA_KEY_ID?.trim();
  const secret = env.ALPACA_DATA_SECRET_KEY?.trim();
  if (!keyId || !secret) return null;
  // IEX is the feed the free plan serves. A paid plan can set "sip".
  const feed = (env.ALPACA_DATA_FEED ?? "iex").trim().toLowerCase() || "iex";
  return { keyId, secret, feed };
}

/** Symbols per snapshots request: keeps the URL a few kilobytes long. */
export const ALPACA_BATCH = 400;
const ALPACA_PARALLEL = 4;

/**
 * Snapshots for many symbols. About 15 requests cover the whole market,
 * well inside the free plan's 200 a minute.
 */
export async function fetchAlpacaSnapshots(symbols: string[], cfg: AlpacaConfig, deadlineMs: number): Promise<{ map: Map<string, AlpacaSnap>; report: SourceReport }> {
  const name = `Alpaca snapshots (${cfg.feed.toUpperCase()} feed)`;
  const map = new Map<string, AlpacaSnap>();
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += ALPACA_BATCH) batches.push(symbols.slice(i, i + ALPACA_BATCH));
  let failed = 0;
  let lastError: string | null = null;
  let next = 0;
  await Promise.all(Array.from({ length: ALPACA_PARALLEL }, async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      if (Date.now() > deadlineMs) { failed++; lastError = "out of time"; continue; }
      const url = `https://data.alpaca.markets/v2/stocks/snapshots?feed=${encodeURIComponent(cfg.feed)}&symbols=${batch.map(encodeURIComponent).join(",")}`;
      try {
        const r = await fetch(url, {
          cache: "no-store",
          headers: { "APCA-API-KEY-ID": cfg.keyId, "APCA-API-SECRET-KEY": cfg.secret, Accept: "application/json" },
          signal: AbortSignal.timeout(15_000),
        });
        if (!r.ok) { failed++; lastError = `HTTP ${r.status}`; continue; }
        for (const [k, v] of parseAlpacaSnapshots(await r.json())) map.set(k, v);
      } catch (err) {
        failed++;
        lastError = err instanceof Error ? err.message.slice(0, 120) : "failed";
      }
    }
  }));
  return {
    map,
    report: { name, ok: failed < batches.length && map.size > 0, rows: map.size, detail: failed ? `${failed} of ${batches.length} requests failed (${lastError})` : null },
  };
}
