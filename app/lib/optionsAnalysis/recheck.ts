// Which symbols the Options page re-checks in the background on a visit.

type Summary = { symbol: string; review_status: string; code: string | null; detail: string | null };

/** The stored row failed only because the stock's own delayed price was old. */
export function staleUnderlying(x: Summary): boolean {
  return x.code === "G2_FRESHNESS" && /Underlying price/i.test(x.detail ?? "");
}

/**
 * Ideas whose quotes expired come first, then popular names whose last check
 * failed on an old stock price (usually because they were checked right after
 * the open, before the delayed quotes caught up). Nothing else is re-checked,
 * so a visit never sets off more than `max` new lookups.
 */
export function pickRechecks(expired: string[], summaries: Summary[], popular: readonly string[], max: number): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (out.length < max && !out.includes(s)) out.push(s); };
  for (const s of expired) add(s);
  const pop = new Set(popular);
  // Keep the popular list's own order so the best-known names come back first.
  const stale = new Set(summaries.filter(x => pop.has(x.symbol) && staleUnderlying(x)).map(x => x.symbol));
  for (const s of popular) if (stale.has(s)) add(s);
  return out;
}
