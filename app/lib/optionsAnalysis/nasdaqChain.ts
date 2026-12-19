// Nasdaq's public option chain, used only after the close and only when CBOE's
// file for a symbol has stopped updating (CBOE's free files for some symbols,
// CSCO and FTNT among them, keep serving a snapshot from days or weeks ago).
//
// Source honesty, per the policy:
// - Nasdaq gives last, bid, ask, volume and open interest for each contract,
//   and the date of the stock's last trade. It gives no time per quote, no
//   implied volatility and no delta.
// - Quotes are taken as of the session close they belong to, and only when
//   Nasdaq's last-trade date is that session's date. Anything else is refused.
// - IV and delta are Traxora's own estimates: Black–Scholes on the bid/ask
//   midpoint, with the assumptions below. They are labelled as estimates.

import type { ParsedChain } from "./payload";
import type { InputContract } from "./schema";
import { OPTIONS_RULES, type OptionsRules } from "./rules";
import { etTradingDate } from "../marketTime";

export const NASDAQ_SOURCE = "Nasdaq option chain (last close)";
/** Annual risk-free rate assumed for the IV and delta estimates only. */
export const ESTIMATE_RATE = 0.04;
const MAX_EXPIRIES = 6;
const STRIKE_WINDOW = 0.25;
const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const num = (v: unknown): number | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[$,]/g, "").trim();
  if (!t || t === "--") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown): number | null => { const n = num(v); return n === null ? null : Math.round(n); };
const pad2 = (n: number) => String(n).padStart(2, "0");

function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(toDate + "T00:00:00Z") - Date.parse(fromDate + "T00:00:00Z")) / 86_400_000);
}

/** "January 15, 2027" → "2027-01-15". */
export function parseExpiryGroup(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/.exec(s.trim());
  if (!m) return null;
  const month = MONTH_NAMES.indexOf(m[1].toLowerCase()) + 1;
  return month ? `${m[3]}-${pad2(month)}-${pad2(+m[2])}` : null;
}

/** "LAST TRADE: $130.97 (AS OF DEC 18, 2026)" → price and ET date. */
export function parseLastTrade(s: unknown): { price: number; date: string } | null {
  if (typeof s !== "string") return null;
  const m = /\$([\d,]+(?:\.\d+)?)\s*\(AS OF ([A-Z]{3}) (\d{1,2}), (\d{4})\)/i.exec(s);
  if (!m) return null;
  const month = MONTHS[m[2].toUpperCase()];
  const price = Number(m[1].replace(/,/g, ""));
  return month && Number.isFinite(price) ? { price, date: `${m[4]}-${pad2(month)}-${pad2(+m[3])}` } : null;
}

/** OCC-style id without padding spaces, the same form CBOE uses: CSCO270115C00130000. */
export function occId(symbol: string, expiry: string, type: "CALL" | "PUT", strike: number): string {
  return `${symbol}${expiry.slice(2, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}${type === "CALL" ? "C" : "P"}${String(Math.round(strike * 1000)).padStart(8, "0")}`;
}

// ── Black–Scholes estimates ─────────────────────────────────────────────────────

function normCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26, accurate to about 1e-7.
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

export function bsPrice(type: "CALL" | "PUT", spot: number, strike: number, years: number, vol: number, rate = ESTIMATE_RATE): number {
  const sq = vol * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (rate + vol * vol / 2) * years) / sq;
  const d2 = d1 - sq;
  const disc = strike * Math.exp(-rate * years);
  return type === "CALL" ? spot * normCdf(d1) - disc * normCdf(d2) : disc * normCdf(-d2) - spot * normCdf(-d1);
}

export function bsDelta(type: "CALL" | "PUT", spot: number, strike: number, years: number, vol: number, rate = ESTIMATE_RATE): number {
  const d1 = (Math.log(spot / strike) + (rate + vol * vol / 2) * years) / (vol * Math.sqrt(years));
  return type === "CALL" ? normCdf(d1) : normCdf(d1) - 1;
}

/** Volatility that reproduces `price`, by bisection; null when no volatility in 1%–500% does. */
export function impliedVol(type: "CALL" | "PUT", price: number, spot: number, strike: number, years: number, rate = ESTIMATE_RATE): number | null {
  if (!(price > 0) || !(years > 0)) return null;
  let lo = 0.01, hi = 5;
  if (price < bsPrice(type, spot, strike, years, lo, rate) || price > bsPrice(type, spot, strike, years, hi, rate)) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(type, spot, strike, years, mid, rate) < price) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// ── Parsing ─────────────────────────────────────────────────────────────────────

/**
 * Nasdaq's chain JSON → contracts as of `close`, or null if the chain isn't
 * from that session. `securityType` comes from elsewhere (CBOE's file still
 * carries it even when its quotes are stale); without it no contract spec is
 * claimed and the legs fail the data check.
 */
export function parseNasdaqChain(
  json: unknown, symbol: string, close: Date, securityType: string | null, rules: OptionsRules = OPTIONS_RULES,
): ParsedChain | null {
  const data = (json as { data?: { lastTrade?: unknown; table?: { rows?: unknown } } } | null)?.data;
  const last = parseLastTrade(data?.lastTrade);
  const rows = data?.table?.rows;
  const sessionDate = etTradingDate(close);
  if (!last || last.date !== sessionDate || !Array.isArray(rows)) return null;

  const asOf = new Date(close.getTime() - 1000).toISOString();
  const specKnown = securityType === "stock" || securityType === "etf";
  const price = last.price;
  const contracts: Omit<InputContract, "freshness">[] = [];
  const expiries = new Set<string>();
  let expiry: string | null = null;

  for (const r of rows as Record<string, unknown>[]) {
    const group = parseExpiryGroup(r.expirygroup);
    if (group) { expiry = group; continue; }
    const strike = num(r.strike);
    if (!expiry || strike === null) continue;
    const dte = daysBetween(sessionDate, expiry);
    if (dte < rules.min_swing_dte || dte > rules.max_swing_dte) continue;
    if (Math.abs(strike - price) / price > STRIKE_WINDOW) continue;
    if (!expiries.has(expiry) && expiries.size >= MAX_EXPIRIES) continue;
    expiries.add(expiry);

    // Expiry at 16:00 ET is about 21:00 UTC; the half hour either way is noise next to weeks.
    const years = (Date.parse(expiry + "T21:00:00Z") - close.getTime()) / (365 * 86_400_000);
    for (const [type, p] of [["CALL", "c_"], ["PUT", "p_"]] as const) {
      const bid = num(r[`${p}Bid`]);
      const ask = num(r[`${p}Ask`]);
      const mid = bid !== null && ask !== null && ask >= bid && bid > 0 ? (bid + ask) / 2 : null;
      const iv = mid !== null ? impliedVol(type, mid, price, strike, years) : null;
      contracts.push({
        contract_id: occId(symbol, expiry, type, strike),
        type, strike, expiry, dte,
        spec: specKnown
          ? { multiplier: 100, deliverable: `100 shares of ${symbol}`, exercise_style: "AMERICAN", settlement: "PHYSICAL", standard: true }
          : null,
        bid, ask,
        quote_timestamp: asOf,
        last_trade_timestamp: null,
        iv: iv === null ? null : Math.round(iv * 10_000) / 10_000,
        delta: iv === null ? null : Math.round(bsDelta(type, price, strike, years, iv) * 10_000) / 10_000,
        open_interest: int(r[`${p}Openinterest`]),
        volume: int(r[`${p}Volume`]),
      });
    }
  }
  if (!contracts.length) return null;
  return { price, priceTimestamp: asOf, snapshotTimestamp: close.toISOString(), iv30: null, securityType, contracts };
}

export function nasdaqChainUrl(symbol: string, fromDate: string, toDate: string): string {
  const q = new URLSearchParams({
    assetclass: "stocks", fromdate: fromDate, todate: toDate, excode: "oprac", callput: "callput", money: "all", type: "all", limit: "2000",
  });
  return `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/option-chain?${q}`;
}

export async function fetchNasdaqChain(symbol: string, fromDate: string, toDate: string): Promise<unknown | null> {
  try {
    const res = await fetch(nasdaqChainUrl(symbol, fromDate, toDate), {
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Referer: "https://www.nasdaq.com/", Accept: "application/json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
