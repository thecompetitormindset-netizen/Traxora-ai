/**
 * Cut the facts down to size without cutting a number in half.
 *
 * A prompt is not a place to put a database, so there has to be a limit. But
 * the obvious way to apply one — slice(0, 6000) — can land in the middle of
 * "$130.50bn" and hand the model "$130.5", which it would then quote as a
 * figure read from a filing. A wrong number that looks sourced is worse than
 * no number, and worse than a shorter block.
 *
 * So whole blocks are dropped from the end instead, and the model is told
 * that something was dropped, because "this is everything" and "this is what
 * fit" are different claims. If even the first block is too long it is left
 * out entirely rather than truncated.
 */
export function fitFacts(raw: string, limit: number): string | null {
  if (raw.length <= limit) return raw;

  const blocks = raw.split("\n\n");
  const kept: string[] = [];
  let used = 0;
  const NOTE = "\n\n(Some of what this app knows was left out to fit; what is above is complete.)";

  for (const b of blocks) {
    const cost = (kept.length ? 2 : 0) + b.length;
    if (used + cost + NOTE.length > limit) break;
    kept.push(b);
    used += cost;
  }

  // Nothing survived whole, so there is nothing honest to send.
  if (kept.length === 0) return null;
  return kept.join("\n\n") + NOTE;
}

