// Server-side pipeline shared by the options routes: fetch → build input →
// deterministic analysis → application review. No model calls.

import { fetchAVCalendar } from "@/app/api/market/earnings-calendar/route";
import { CBOE_SOURCE, atmIvOf, buildAnalysisInput, chainAtClose, fetchAnalysisSources, parseCboeChain, parseEarningsCsv, type DailyBar, type EarningsCalendar } from "./payload";
import { NASDAQ_SOURCE, fetchNasdaqChain, parseNasdaqChain } from "./nasdaqChain";
import { OPTIONS_RULES } from "./rules";
import { etTradingDate, lastSessionClose } from "../marketTime";
import { analyzeDeterministic } from "./engine";
import { reviewAnalysis, type Review } from "./validate";
import type { AnalysisInput } from "./schema";
import type { StoredAnalysis } from "./display";

export async function loadEarnings(): Promise<EarningsCalendar> {
  try { return parseEarningsCsv(await fetchAVCalendar()); }
  catch (err) {
    console.error("[options-analysis] earnings calendar unavailable:", err instanceof Error ? err.message : err);
    return { fetchedOk: false };
  }
}

/** Engine + validator on an already-built input. Never throws. */
export function analyzeInput(input: AnalysisInput, symbol: string): StoredAnalysis {
  let output = null;
  let review: Review;
  try {
    output = analyzeDeterministic(input);
    review = reviewAnalysis(input, output);
  } catch (err) {
    review = { status: "REJECTED", errors: [`engine error: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (review.status === "REJECTED") console.error(`[options-analysis] ${symbol} rejected:`, review.errors.slice(0, 5));
  return {
    symbol, as_of: input.as_of ?? new Date().toISOString(), input, output,
    review_status: review.status,
    review_errors: review.status === "REJECTED" ? review.errors : [],
    pricing: review.status === "APPROVED_CANDIDATE" ? review.pricing : null,
  };
}

/** Fetch public data for one symbol and analyze it. Null if the input could not be built. */
export async function analyzeLiveSymbol(
  symbol: string, earnings: EarningsCalendar, ivHistory: number[], storedBars?: DailyBar[] | null,
): Promise<{ row: StoredAnalysis; atmIv: number | null } | null> {
  const { chainJson, barsJson } = await fetchAnalysisSources(symbol, { skipBars: !!storedBars?.length });
  // as_of is taken after the fetch so it is never earlier than the data.
  let asOf = new Date().toISOString();
  let input: AnalysisInput;
  try {
    const close = lastSessionClose(new Date(asOf));
    const atClose = close ? await closingChain(symbol, chainJson, close) : null;
    if (close && atClose) {
      // Market closed: check the idea as of the last second of the last
      // session, on that session's closing prices, instead of refusing.
      asOf = new Date(close.getTime() - 1000).toISOString();
      input = buildAnalysisInput({
        symbol, asOf, chainJson, barsJson, storedBars, earnings, ivHistory,
        parsedChain: atClose.chain, chainSource: atClose.source, lastClose: close.toISOString(),
      });
    } else {
      input = buildAnalysisInput({ symbol, asOf, chainJson, barsJson, storedBars, earnings, ivHistory });
    }
  } catch (err) {
    console.error(`[options-analysis] ${symbol} input build failed:`, err instanceof Error ? err.message : err);
    return null;
  }
  return { row: analyzeInput(input, symbol), atmIv: atmIvOf(input.contracts, input.underlying.price) };
}

export const SYMBOL_PATTERN = /^[A-Z]{1,5}(\.[A-Z])?$/;

const CBOE_CLOSE_NOTE = "Closing quotes from CBOE's 15-minute-delayed public snapshot";
const NASDAQ_NOTE = "Closing bid, ask, volume and open interest from Nasdaq. CBOE's file for this symbol was out of date. IV and delta are Traxora's estimates from the bid/ask midpoint";

/**
 * The option chain as it stood at `close`: CBOE's when its stock price is that
 * session's closing print, otherwise Nasdaq's for that session. Null if
 * neither source has that session's prices.
 */
async function closingChain(symbol: string, chainJson: unknown, close: Date) {
  const asOf = new Date(close.getTime() - 1000).toISOString();
  const cboe = parseCboeChain(chainJson, symbol, asOf);
  if (chainAtClose(cboe, close)) return { chain: cboe, source: { name: CBOE_SOURCE, note: CBOE_CLOSE_NOTE } };
  const day = etTradingDate(close);
  const add = (n: number) => { const d = new Date(day + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const json = await fetchNasdaqChain(symbol, add(OPTIONS_RULES.min_swing_dte), add(OPTIONS_RULES.max_swing_dte));
  const securityType = (chainJson as { data?: { security_type?: unknown } } | null)?.data?.security_type;
  const nasdaq = json ? parseNasdaqChain(json, symbol, close, typeof securityType === "string" ? securityType : null) : null;
  return nasdaq && chainAtClose(nasdaq, close) ? { chain: nasdaq, source: { name: NASDAQ_SOURCE, note: NASDAQ_NOTE } } : null;
}
