// What an answer is.
//
// The spotlight used to open the app's existing pages. That kept everything in
// one file and nothing could drift — but it meant asking a question gave you
// the same dense screen you would have got by navigating, which was the whole
// thing you were trying to get away from.
//
// So an answer is now its own thing: a title, a sentence, a few figures and a
// short list. One shape, drawn one way, whatever you asked. The screen never
// has to decide how to look, because every answer looks the same.
//
// ── Answers and tools ────────────────────────────────────────────────────────
//
// Not everything is an answer. Asking "what is undervalued" has an answer; a
// trading journal, an order ticket and a settings page are things you USE, and
// flattening them into a read-only card would make them worse, not simpler. So
// those stay as they are and say so plainly, rather than being quietly
// reduced to a summary of themselves.

export type Stat = {
  label: string;
  value: string;
  /** A short line under the figure saying what it means. */
  hint?: string;
  /**
   * The one figure the answer is really about.
   *
   * Drawn large and alone rather than as one tile among equals, because
   * giving every number the same box and the same padding says they all
   * matter the same, and they do not.
   */
  lead?: boolean;
  /** What is behind the figure, opened where it sits. */
  deep?: Deep;
};

/** A labelled figure inside a breakdown. */
export type Detail = { label: string; value: string; hint?: string };

/** A table of filed figures, year by year. */
export type Table = {
  columns: string[];
  /** A null cell means the figure was not reported — never a zero. */
  rows: (string | null)[][];
  note?: string;
};

/** One part of a breakdown. */
export type Section = {
  heading: string;
  blurb?: string;
  details?: Detail[];
  /** Points made in words: a reason, a warning, a link to a filing. */
  points?: { title: string; body?: string; href?: string }[];
  table?: Table;
};

/**
 * Everything known about one row, for when the one-liner is not enough.
 *
 * Built eagerly rather than fetched on expand: it all comes from the same
 * response the list came from, so there is nothing to wait for and no second
 * way for it to fail.
 */
export type Deep = { sections: Section[] };

export type Row = {
  key: string;
  title: string;
  subtitle?: string;
  /** The figure on the right: a price, a score, a date. */
  right?: string;
  /** One line explaining this row, shown under it. */
  detail?: string;
  /** Somewhere to read more — a filing, a story. */
  href?: string;
  /** The full breakdown, opened in place. */
  deep?: Deep;
  /**
   * The row worth looking at first.
   *
   * Shown larger and with its reasoning already visible, instead of being
   * the top line of a list where every entry looks identical.
   */
  lead?: boolean;
};

/** One thing said, by you or by the model. */
export type Turn = { role: "user" | "assistant"; content: string };

export type Answer = {
  /** What was asked, as a heading. */
  title: string;
  /** One sentence saying what this is. */
  summary?: string;
  stats?: Stat[];
  rows?: Row[];
  /** Said plainly under the answer: a caveat, or where it came from. */
  note?: string;
  /**
   * Set when the answer could not be worked out.
   *
   * Separate from an empty list on purpose: "nothing matched" and "we could
   * not find out" are different facts, and only one of them is our problem.
   */
  failure?: string;
  /** The full interface, for when the simple view is not enough. */
  more?: { label: string; href: string };
  /**
   * The conversation so far, when the answer is a conversation.
   *
   * A question used to show its reply and nothing else, so asking a second
   * one made the first disappear — which is a search box, not a chat. The
   * whole thread is kept and shown, so what was said two questions ago is
   * still on the screen.
   */
  conversation?: Turn[];
};

/** A number a person can read, rather than one a computer produced. */
export function money(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v), sign = v < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}tn`;
  if (abs >= 1e9)  return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6)  return `${sign}$${(abs / 1e6).toFixed(1)}m`;
  if (abs >= 1e3)  return `${sign}$${(abs / 1e3).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(2)}`;
}

export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : ""}${(v * 100).toFixed(digits)}%`;
}

/**
 * A share of something, not a change in it.
 *
 * pct() prefixes a sign because a market move needs one. A win rate does
 * not — "a win rate of +50%" reads as having improved by half.
 */
export function share(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function plainDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const days = Math.round((Date.now() - t) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days > 1 && days < 7) return `${days} days ago`;
  return new Date(t).toLocaleDateString();
}

/** Read a JSON endpoint, telling a refusal apart from an empty answer. */
export async function ask<T>(url: string): Promise<{ ok: true; data: T } | { ok: false; why: string }> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (body as { detail?: string; error?: string } | null);
      return { ok: false, why: detail?.detail ?? detail?.error ?? `That could not be loaded (HTTP ${res.status}).` };
    }
    if (body === null) return { ok: false, why: "That came back in a form this screen could not read." };
    return { ok: true, data: body as T };
  } catch (e) {
    return { ok: false, why: `That could not be reached: ${(e as Error).message}` };
  }
}
