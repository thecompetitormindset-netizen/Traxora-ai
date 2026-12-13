// Turning a question into an answer.
//
// Each builder fetches from the app's own API and returns the same Answer
// shape. Nothing here draws anything — the screen draws every answer the same
// way, so these only have to decide WHAT is worth saying.
//
// Two rules throughout, because both have already caught real bugs in this
// project: a failure is never returned as an empty list, and a figure that was
// not reported is a dash rather than a zero.

import { ask, money, pct, plainDate, type Answer, type Row } from "./answer";

// ── Undervalued companies ────────────────────────────────────────────────────

type ScreenRow = {
  ticker: string; name: string | null; industry: string | null;
  city: string | null; state: string | null; country: string | null;
  price: number | null; score: number | null; failure: string | null;
  payload: {
    valuation?: { priceToBook?: number | null; medianReturnOnEquity?: number | null;
                  netCurrentAssetValuePerShare?: number | null; bookValuePerShare?: number | null };
    reasons?: { label: string; detail: string }[];
    warnings?: { label: string; detail: string }[];
    years?: { year: number; assets: number | null; equity: number | null; netIncome: number | null }[];
    filings?: { form: string; reportDate: string | null; url: string }[];
  } | null;
};

export async function undervalued(): Promise<Answer> {
  const r = await ask<{ rows?: ScreenRow[]; screened?: number; failed?: number }>("/api/value-screen?limit=200");
  if (!r.ok) {
    return {
      title: "Undervalued companies",
      failure: r.why,
      note: "This is a failure to read the screen, not a finding that no company is cheap.",
    };
  }

  const read = (r.data.rows ?? []).filter(x => !x.failure);
  if (read.length === 0) {
    return {
      title: "Undervalued companies",
      summary: "No filings have been read yet.",
      note: "The screener reads companies' filings on a schedule. Once it has read its first batch they appear here.",
    };
  }

  // Cheap AND sound. A company below the value of its own assets is usually
  // priced that way for a reason, so the ones shown first are those that pass
  // on price without failing on quality.
  const best = read
    .filter(x => (x.score ?? 0) > 0)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 25);

  const rows: Row[] = best.map(c => {
    const v = c.payload?.valuation;
    const why = c.payload?.reasons?.[0]?.label ?? "Screened";
    const warn = c.payload?.warnings?.[0]?.label;
    const place = [c.city, c.state ?? c.country].filter(Boolean).join(", ");
    return {
      key: c.ticker,
      title: `${c.ticker} · ${c.name ?? ""}`.trim(),
      subtitle: [c.industry, place].filter(Boolean).join(" — "),
      right: c.score === null ? "—" : String(c.score),
      detail: [
        why,
        v?.priceToBook != null ? `${v.priceToBook.toFixed(2)}× book` : null,
        v?.medianReturnOnEquity != null ? `${pct(v.medianReturnOnEquity)} return on equity` : null,
        warn ? `but: ${warn.toLowerCase()}` : null,
      ].filter(Boolean).join(" · "),
      href: c.payload?.filings?.[0]?.url,
    };
  });

  return {
    title: "Undervalued companies",
    summary: `${best.length} of ${read.length} companies read look cheap against their own audited filings.`,
    stats: [
      { label: "Companies read", value: String(read.length), hint: "From their SEC filings" },
      { label: "Look cheap", value: String(best.length), hint: "Scored above zero" },
      { label: "Best score", value: String(best[0]?.score ?? "—"), hint: "0–100, cheap and sound" },
    ],
    rows,
    note: "A screen, not advice. Every figure is history; what decides a return is the future. A company below the value of its assets is usually priced that way for a reason — the case against each is shown beside the case for it. Tap a row to open its audited annual report.",
    more: { label: "the full screener", href: "/value" },
  };
}

// ── One company ──────────────────────────────────────────────────────────────

type Quote = {
  symbol?: string; price?: number | null; previousClose?: number | null;
  open?: number | null; high?: number | null; low?: number | null;
  exchange?: string | null; provider?: string;
};

export async function company(symbol: string, name?: string): Promise<Answer> {
  const [q, s] = await Promise.all([
    ask<Quote>(`/api/quote?symbol=${encodeURIComponent(symbol)}`),
    ask<{ rows?: ScreenRow[] }>(`/api/value-screen?limit=400`),
  ]);

  const title = name ? `${symbol} · ${name}` : symbol;

  if (!q.ok) {
    return { title, failure: q.why, note: "The price could not be fetched, which is not a statement about the company." };
  }

  const price = q.data.price ?? null;
  const prev = q.data.previousClose ?? null;
  const move = price !== null && prev !== null && prev !== 0 ? (price - prev) / prev : null;

  const stats = [
    { label: "Price", value: money(price), hint: q.data.exchange ?? undefined },
    { label: "Today", value: move === null ? "—" : pct(move), hint: prev === null ? "no previous close" : `from ${money(prev)}` },
    { label: "Day's range", value: q.data.low != null && q.data.high != null ? `${money(q.data.low)} – ${money(q.data.high)}` : "—" },
  ];

  // What the screen already knows about it, if it has been read.
  const known = s.ok ? (s.data.rows ?? []).find(x => x.ticker.toUpperCase() === symbol.toUpperCase() && !x.failure) : undefined;
  const rows: Row[] = [];
  let note = "Price from the market. ";

  if (known) {
    const v = known.payload?.valuation;
    const latest = known.payload?.years?.[0];
    if (latest) {
      rows.push({
        key: "owns",
        title: "What it owns",
        subtitle: `${money(latest.assets)} in assets, ${money(latest.equity)} of it the shareholders'`,
        detail: latest.netIncome === null ? undefined
          : `Last filed year's profit: ${money(latest.netIncome)}`,
      });
    }
    if (v?.priceToBook != null) {
      rows.push({
        key: "cheap",
        title: v.priceToBook < 1 ? "Priced below its book value" : "Priced above its book value",
        subtitle: `${v.priceToBook.toFixed(2)}× what the balance sheet says it is worth`,
      });
    }
    for (const reason of known.payload?.reasons?.slice(0, 3) ?? []) {
      rows.push({ key: `r-${reason.label}`, title: reason.label, subtitle: reason.detail });
    }
    for (const w of known.payload?.warnings?.slice(0, 3) ?? []) {
      rows.push({ key: `w-${w.label}`, title: w.label, subtitle: w.detail });
    }
    const filing = known.payload?.filings?.[0];
    if (filing) {
      rows.push({
        key: "filing",
        title: `Its latest ${filing.form}`,
        subtitle: filing.reportDate ? `for the year to ${filing.reportDate}` : undefined,
        href: filing.url,
      });
    }
    note += "Everything below it comes from its own filings with the SEC.";
  } else {
    note += "Its filings have not been read yet, so there is nothing here from its accounts.";
  }

  return { title, stats, rows, note, more: { label: "the full read on it", href: `/analysis?symbol=${encodeURIComponent(symbol)}` } };
}

// ── News ─────────────────────────────────────────────────────────────────────

type NewsItem = { title: string; link: string; pubDate: string; source: string };

export async function news(query?: string): Promise<Answer> {
  const url = query ? `/api/news?symbol=${encodeURIComponent(query)}` : "/api/news";
  const r = await ask<NewsItem[] | { error?: string }>(url);
  if (!r.ok) return { title: "News", failure: r.why };
  if (!Array.isArray(r.data)) return { title: "News", failure: "The news source answered in an unexpected shape." };

  return {
    title: query ? `News about ${query}` : "News",
    summary: r.data.length === 0 ? "Nothing has been written about that lately." : undefined,
    rows: r.data.slice(0, 20).map((n, i) => ({
      key: `${n.link}-${i}`,
      title: n.title,
      subtitle: [n.source, plainDate(n.pubDate)].filter(Boolean).join(" · "),
      href: n.link,
    })),
    note: r.data.length ? "Headlines as published. Tap one to read it at the source." : undefined,
    more: { label: "the news page", href: "/news" },
  };
}

// ── The market ───────────────────────────────────────────────────────────────

type Index = { symbol?: string; name?: string; price?: number | null; changePercent?: number | null };

export async function market(): Promise<Answer> {
  const r = await ask<Index[] | { error?: string }>("/api/market/indices");
  if (!r.ok) return { title: "The market", failure: r.why };
  const list = Array.isArray(r.data) ? r.data : [];
  if (list.length === 0) {
    return { title: "The market", failure: "The index data came back empty, which usually means the source could not be reached." };
  }

  return {
    title: "The market",
    summary: "Where the big indexes stand.",
    stats: list.slice(0, 4).map(i => ({
      label: i.name ?? i.symbol ?? "—",
      value: i.price == null ? "—" : i.price.toLocaleString(undefined, { maximumFractionDigits: 2 }),
      hint: i.changePercent == null ? undefined : pct(i.changePercent / 100),
    })),
    note: "Prices are delayed.",
    more: { label: "the market page", href: "/market" },
  };
}

// ── A question ───────────────────────────────────────────────────────────────

export async function question(text: string): Promise<Answer> {
  try {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: text }] }),
    });
    const data = await res.json().catch(() => null) as { ok?: boolean; text?: string; error?: string } | null;
    if (!res.ok || !data?.ok || !data.text) {
      return {
        title: text,
        failure: data?.error ?? `The answer could not be fetched (HTTP ${res.status}).`,
        note: "This is a failure to reach the model, not an answer of 'no'.",
      };
    }
    return {
      title: text,
      summary: data.text,
      note: "Educational only, and not financial advice.",
      more: { label: "carry on the conversation", href: "/chat" },
    };
  } catch (e) {
    return { title: text, failure: `The answer could not be fetched: ${(e as Error).message}` };
  }
}
