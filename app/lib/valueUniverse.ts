// Which companies the value screen looks at.
//
// Not a list somebody wrote down, and not an index's membership. The universe
// is every symbol the app holds a real traded price for, taken from the same
// daily_bars table that feeds the rest of the app and ordered by how much of it
// actually trades.
//
// That choice matters for this feature in particular. A screen for undervalued
// companies built on "the S&P 500" can only ever find large caps that are
// slightly cheap, because a company trading below the value of its own assets
// is rarely large and rarely in an index. The interesting end of a value screen
// is the quiet end of the market, and the quiet end is exactly what an index
// list leaves out.
//
// Two filters, and both are about whether a finding would be usable rather than
// about size:
//
//   A price floor, because below about a dollar a share the bid-ask spread is
//   a larger number than any edge a screen could find, and the "cheap against
//   book" signal is swamped by the cost of acting on it.
//
//   A liquidity floor, because a company you cannot buy or sell without moving
//   the price yourself is not an opportunity, whatever its balance sheet says.

import { supabaseAdmin, supabaseConfigured } from "./supabase";

/** Below this, the spread costs more than the discount is worth. */
export const MIN_PRICE = 1;

/** Below this, a position cannot be taken or left without moving the price. */
export const MIN_DOLLAR_VOLUME = 500_000;

/**
 * How many companies the screen covers.
 *
 * Capped because each one costs a multi-megabyte read from EDGAR, and SEC asks
 * callers to stay under ten requests a second. At a couple of hundred a day
 * this covers a few thousand companies within a fortnight and then keeps them
 * refreshed, which is well inside how often a company files anything new.
 */
export const UNIVERSE_CAP = 3000;

export type UniverseEntry = { symbol: string; price: number; dollarVolume: number };

/**
 * The companies worth screening, most-traded first.
 *
 * Throws rather than returning an empty array when the store cannot be read: a
 * screen over nothing looks exactly like a screen that found nothing, and those
 * have different causes and different fixes.
 */
export async function screenUniverse(latestDate: string): Promise<UniverseEntry[]> {
  if (!supabaseConfigured()) throw new Error("no database configured, so the universe cannot be read");

  const db = supabaseAdmin();
  const out: UniverseEntry[] = [];
  const PAGE = 1000;   // PostgREST caps a response at about a thousand rows whatever is asked for.

  for (let offset = 0; offset < UNIVERSE_CAP; offset += PAGE) {
    const { data, error } = await db
      .from("daily_bars")
      .select("symbol, close, volume")
      .eq("date", latestDate)
      .order("volume", { ascending: false })
      .order("symbol", { ascending: true })
      .range(offset, offset + PAGE - 1);

    if (error) throw new Error(`could not read the universe: ${error.message}`);

    const rows = data ?? [];
    for (const r of rows) {
      const symbol = String(r.symbol ?? "").toUpperCase();
      const price = Number(r.close);
      const volume = Number(r.volume);
      if (!symbol || !Number.isFinite(price) || !Number.isFinite(volume)) continue;
      if (price < MIN_PRICE) continue;
      const dollarVolume = price * volume;
      if (dollarVolume < MIN_DOLLAR_VOLUME) continue;
      out.push({ symbol, price, dollarVolume });
    }

    // A short page is not the end — only an empty one is. Stopping on a short
    // page is how a paged read quietly truncates and reports the truncation as
    // a complete answer.
    if (rows.length === 0) break;
    if (out.length >= UNIVERSE_CAP) break;
  }

  return out.slice(0, UNIVERSE_CAP);
}
