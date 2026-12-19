export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 60;

import { checkRateLimit } from "@/app/lib/rateLimit";
import { readLeaders, readMarketRows, readMarketRun, type MarketRun } from "@/app/lib/marketScan/store";
import { scanWithStoreSync } from "@/app/lib/marketScan/scanWithSync";
import { refreshMarketScanIfOld } from "@/app/lib/marketScan/refresh";

// The latest whole-market scan: its summary, the strongest leans each way,
// and any symbols asked for (?symbols=AAPL,NVDA). Reads stored results only;
// an old scan is refreshed in the background for the next request. With no
// scan stored at all (empty table, or no database in a preview) the first
// request runs one itself, at most once every two minutes per instance.

let lastInlineAt = 0;

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "anonymous";
  if (!checkRateLimit(`market-scan:${ip}`, 30, 60_000)) return Response.json({ error: "Rate limited" }, { status: 429 });
  const url = new URL(req.url);
  const symbols = (url.searchParams.get("symbols") ?? "").toUpperCase().split(",").map(s => s.trim())
    .filter(s => /^[A-Z]{1,5}(\.[A-Z])?$/.test(s)).slice(0, 25);
  let run: MarketRun | null = await readMarketRun().catch(() => null);
  let refreshing = false;
  if (!run && Date.now() - lastInlineAt > 120_000) {
    lastInlineAt = Date.now();
    run = await scanWithStoreSync(url.origin, null).catch(err => { console.error("[market-scan] inline run failed:", err instanceof Error ? err.message : err); return null; });
  } else {
    refreshing = refreshMarketScanIfOld(url.origin, run);
  }
  if (!run) return Response.json({ run: null, refreshing, buys: [], sells: [], rows: [] }, { headers: { "Cache-Control": "no-store" } });
  const [buys, sells, rows] = await Promise.all([readLeaders("BUY", 15), readLeaders("SELL", 15), readMarketRows(symbols)]);
  return Response.json({
    run: { run_id: run.run_id, as_of: run.as_of, duration_ms: run.duration_ms, persisted: run.persisted, counts: run.counts, sources: run.sources, top_options: run.top_options.slice(0, 50),
      store_newest: run.store_newest ?? null, store_lag_sessions: run.store_lag_sessions ?? null, store_sync: run.store_sync ?? null },
    refreshing, buys, sells, rows,
  }, { headers: { "Cache-Control": "no-store" } });
}
