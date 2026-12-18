// What Ask AI is told about the whole-market scan. Pure, so it is tested.
//
// The chat model has no market data of its own and its prompt forbids
// inventing any. These lines hand it the stored scan for the tickers a
// question names, plus the strongest leans each way, each figure labelled
// with where its price came from and how old it is — so an answer can quote
// them honestly, including when a price has no trade time.

import type { MarketRun } from "./store";
import type { MarketScanRow } from "./score";

/** Words in capitals that are not tickers worth looking up. */
const NOT_TICKERS = new Set([
  "I", "A", "AI", "ETF", "ETFS", "USA", "US", "CEO", "CFO", "IPO", "OK", "PM", "AM", "ET", "EST", "PST", "THE", "AND", "OR",
  "IV", "OI", "DTE", "ATM", "OTM", "ITM", "EPS", "PE", "GDP", "CPI", "FED", "FOMC", "SEC", "NYSE", "BUY", "SELL", "HOLD",
  "CALL", "PUT", "CALLS", "PUTS", "YES", "NO", "WHAT", "WHY", "HOW", "IS", "IT", "TO", "IN", "ON", "OF", "MY", "ME", "DO",
]);

/** Tickers a message names: "$nvda" or "NVDA" style (2–5 capitals), at most 8. */
export function tickersIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\$([A-Za-z]{1,5}(?:\.[A-Za-z])?)\b/g)) out.add(m[1].toUpperCase());
  for (const m of text.matchAll(/\b([A-Z]{2,5}(?:\.[A-Z])?)\b/g)) if (!NOT_TICKERS.has(m[1])) out.add(m[1]);
  return [...out].slice(0, 8);
}

const et = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const etTime = (iso: string) => `${et.format(new Date(iso))} ET`;
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

function priceLine(r: MarketScanRow, now: Date): string {
  if (r.price === null) return "no price";
  const change = r.change_pct !== null ? ` (${pct(r.change_pct)} ${r.freshness === "PRIOR_CLOSE" ? "that session" : "today"})` : "";
  let where: string;
  if (r.freshness === "FRESH" && r.price_time) {
    const mins = Math.max(0, Math.round((now.getTime() - Date.parse(r.price_time)) / 60_000));
    where = `last IEX trade at ${etTime(r.price_time)}, ${mins} min before this answer`;
  } else if (r.freshness === "STALE" && r.price_time) {
    where = `last IEX trade at ${etTime(r.price_time)} — too old to rely on`;
  } else if (r.freshness === "PRIOR_CLOSE") {
    where = "the last session's closing price (Nasdaq's list), not today's";
  } else {
    where = "from Nasdaq's stock list, which gives no trade time";
  }
  return `${money(r.price)}${change}, ${where}`;
}

export function rowFact(r: MarketScanRow, now: Date): string {
  if (r.freshness === "SUSPECT") return `${r.symbol}: price looked wrong in the scan and was left out (${r.note ?? "failed the sanity check"}).`;
  const bits = [`${r.symbol}${r.name ? ` (${r.name})` : ""}: ${priceLine(r, now)}`];
  if (r.trend5d !== null) bits.push(`5-day ${pct(r.trend5d)}`);
  if (r.rel_volume !== null) bits.push(`volume ${r.rel_volume.toFixed(1)}x its 20-day average`);
  if (r.high52 !== null && r.low52 !== null && r.price !== null && r.high52 > r.low52) {
    bits.push(`${Math.round(((r.price - r.low52) / (r.high52 - r.low52)) * 100)}% of the way up its 52-week range`);
  }
  if (r.signal) bits.push(`Traxora score ${r.score! > 0 ? "+" : ""}${r.score} → ${r.signal === "BUY" ? "leaning buy" : r.signal === "SELL" ? "leaning sell" : "wait"} (${r.confidence} confidence)`);
  if (r.optionable) bits.push("has listed options");
  return bits.join("; ") + ".";
}

export function formatMarketFacts(input: {
  run: MarketRun; asked: MarketScanRow[]; missing: string[]; buys: MarketScanRow[]; sells: MarketScanRow[]; ideas: string[]; now: Date;
}): string {
  const { run, now } = input;
  const c = run.counts;
  const blocks: string[] = [];
  blocks.push([
    `WHOLE-MARKET SCAN (Traxora, ${etTime(run.as_of)}): ${c.total.toLocaleString("en-US")} US stocks scored.`,
    c.fresh > 0
      ? `${c.fresh.toLocaleString("en-US")} have a timed price from the IEX exchange (real trades, one exchange only); the rest come from Nasdaq's list.`
      : "No stock has a timed price today: they come from Nasdaq's stock list, so none can be called up to the minute.",
    (c.prior_close ?? 0) > 0 ? `${c.prior_close.toLocaleString("en-US")} of those are the last session's closing prices, not today's.` : "",
    `Leaning buy: ${c.buy.toLocaleString("en-US")}, leaning sell: ${c.sell.toLocaleString("en-US")}, wait: ${c.hold.toLocaleString("en-US")}.`,
    "A lean is a scored read of price action, not a prediction or advice. Option ideas are separate and must pass Traxora's option checks.",
  ].filter(Boolean).join(" "));
  if (input.asked.length || input.missing.length) {
    const lines = input.asked.map(r => rowFact(r, now));
    if (input.missing.length) lines.push(`Not in the scan: ${input.missing.join(", ")}.`);
    blocks.push(["ASKED ABOUT:", ...lines].join("\n"));
  }
  if (input.buys.length) blocks.push(["STRONGEST LEANING-BUY (has options, decent volume):", ...input.buys.map(r => rowFact(r, now))].join("\n"));
  if (input.sells.length) blocks.push(["STRONGEST LEANING-SELL (has options, decent volume):", ...input.sells.map(r => rowFact(r, now))].join("\n"));
  blocks.push(input.ideas.length
    ? `OPTION IDEAS that passed every Traxora check today (paper trading only, see the Options page for details): ${input.ideas.join(", ")}.`
    : "OPTION IDEAS: none has passed every Traxora check today so far.");
  return blocks.join("\n\n");
}
