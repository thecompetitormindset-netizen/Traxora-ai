export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 60;

import { auth } from "@/auth";
import { clearBarStatsCache, readMarketRun, runMarketScan, storeLag } from "@/app/lib/marketScan/store";
import { shouldSync, syncStore } from "@/app/lib/marketScan/storeSync";

// Snapshots, scores and stores every US stock in one request (see
// marketScan/store.ts). Called before each options pass, and by the Options
// page and Ask AI when the stored scan is more than a few minutes old during
// market hours. Vercel's Hobby plan runs a cron at most once a day, so
// refresh-on-read is what keeps it current through the session.
//
// When daily_bars is two or more sessions behind, the route first tops it up
// (migrate plus a two-date bars-sync) and keeps what those answered with the
// run, so a stuck nightly sync is visible from the public scan endpoint.

const OWNER_EMAIL = process.env.OWNER_EMAIL ?? "thecompetitormindset@gmail.com";

async function authorize(req: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  const header = req.headers.get("authorization");
  const presented = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (secret && presented) return presented === secret;
  if (presented) return false;
  try {
    const session = await auth();
    return session?.user?.email === OWNER_EMAIL;
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  if (!(await authorize(req))) return new Response("Unauthorized", { status: 401 });
  const url = new URL(req.url);
  try {
    const [store, previous] = await Promise.all([storeLag(), readMarketRun().catch(() => null)]);
    let storeSync = null;
    if (shouldSync(store.lag, previous?.store_sync?.at)) {
      storeSync = await syncStore(url.origin, `daily_bars newest ${store.newest} is ${store.lag} sessions behind`);
      if (storeSync) clearBarStatsCache();
    }
    const run = await runMarketScan({ storeSync: storeSync ?? previous?.store_sync ?? null });
    return Response.json({
      status: "ok", run_id: run.run_id, as_of: run.as_of, duration_ms: run.duration_ms,
      counts: run.counts, sources: run.sources, persisted: run.persisted, top_options: run.top_options.slice(0, 25),
      store_newest: run.store_newest, store_lag_sessions: run.store_lag_sessions, store_sync: run.store_sync,
    });
  } catch (err) {
    console.error("[market-scan] failed:", err instanceof Error ? err.message : err);
    return Response.json({ status: "failed", error: err instanceof Error ? err.message.slice(0, 300) : String(err) }, { status: 502 });
  }
}
