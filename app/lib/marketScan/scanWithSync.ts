import { clearBarStatsCache, readMarketRun, runMarketScan, storeLag, type MarketRun } from "./store";
import { datesRemainingIn, shouldSync, syncStore, type StoreSyncReport } from "./storeSync";

/**
 * Run a scan, first topping up daily_bars when it is two or more sessions
 * behind (migrate plus a four-date bars-sync), and keep what those answered
 * with the run. Used by the scan job and by the public endpoint's first run,
 * which until market_scan exists is every request.
 */
export async function scanWithStoreSync(origin: string, previous?: MarketRun | null): Promise<MarketRun> {
  const [store, prior] = await Promise.all([
    storeLag(),
    previous === undefined ? readMarketRun().catch(() => null) : Promise.resolve(previous),
  ]);
  let storeSync: StoreSyncReport | null = null;
  const remaining = datesRemainingIn(prior?.store_sync);
  if (shouldSync(store.lag, prior?.store_sync?.at, Date.now(), remaining)) {
    const reason = (store.lag ?? 0) >= 2
      ? `daily_bars newest ${store.newest} is ${store.lag} sessions behind`
      : `${remaining} older trading date(s) still missing`;
    storeSync = await syncStore(origin, reason);
    if (storeSync) clearBarStatsCache();
  }
  return runMarketScan({ storeSync: storeSync ?? prior?.store_sync ?? null });
}
