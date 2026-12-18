import { readCandidates } from "../optionsAnalysis/scan";
import { toDisplay } from "../optionsAnalysis/display";
import { readLeaders, readMarketRows, readMarketRun } from "./store";
import { refreshMarketScanIfOld } from "./refresh";
import { formatMarketFacts, tickersIn } from "./facts";

/**
 * The stored whole-market scan as facts for one chat question, or null when
 * there is no scan yet. Never throws and never waits long: the chat answers
 * without it rather than hang. An old scan is refreshed in the background
 * for the next question.
 */
export async function marketFactsFor(question: string, origin: string): Promise<string | null> {
  const work = (async () => {
    const run = await readMarketRun();
    refreshMarketScanIfOld(origin, run);
    if (!run) return null;
    const wanted = tickersIn(question);
    const now = new Date();
    const [asked, buys, sells, candidates] = await Promise.all([
      readMarketRows(wanted),
      readLeaders("BUY", 5, true),
      readLeaders("SELL", 5, true),
      readCandidates().catch(() => []),
    ]);
    const found = new Set(asked.map(r => r.symbol));
    // Only ideas that still pass the freshness re-check right now.
    const ideas = candidates.map(r => toDisplay(r, now)).filter(d => d.status === "PAPER_CANDIDATE").map(d => d.symbol);
    return formatMarketFacts({ run, asked, missing: wanted.filter(t => !found.has(t)), buys, sells, ideas, now });
  })();
  const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 4_000));
  try { return await Promise.race([work, timeout]); }
  catch (err) {
    console.error("[market-scan] chat facts unavailable:", err instanceof Error ? err.message : err);
    return null;
  }
}
