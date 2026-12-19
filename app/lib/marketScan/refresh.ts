import { after } from "next/server";
import { needsRefresh, type MarketRun } from "./store";
import { datesRemainingIn, shouldSync } from "./storeSync";

// Keep the stored scan current while people use the app. A read that finds it
// older than a few minutes (market hours) asks the scan route for a new one
// in the background and answers from what is stored now. Its own request, so
// the scan gets the route's full time limit rather than what is left of this one.

let lastKickAt = 0;
const KICK_COOLDOWN_MS = 60_000;

export function refreshMarketScanIfOld(origin: string, run: MarketRun | null): boolean {
  const secret = process.env.CRON_SECRET;
  // Also when stored daily bars are behind: the scan route tops them up first.
  const wanted = needsRefresh(run) || shouldSync(run?.store_lag_sessions, run?.store_sync?.at, Date.now(), datesRemainingIn(run?.store_sync));
  if (!secret || !wanted || Date.now() - lastKickAt < KICK_COOLDOWN_MS) return false;
  lastKickAt = Date.now();
  after(async () => {
    try {
      await fetch(`${origin}/api/cron/market-scan`, {
        headers: { authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(4_000),
      });
    } catch { /* a timeout is expected: the scan keeps running in its own request */ }
  });
  return true;
}
