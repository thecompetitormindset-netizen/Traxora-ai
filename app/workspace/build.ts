// Turning a question into an answer.
//
// Each builder fetches from the app's own API and returns the same Answer
// shape. Nothing here draws anything — the screen draws every answer the same
// way, so these only have to decide WHAT is worth saying.
//
// Two rules throughout, because both have already caught real bugs in this
// project: a failure is never returned as an empty list, and a figure that was
// not reported is a dash rather than a zero.

import { ask, money, pct, share, plainDate, type Answer, type Deep, type Row, type Turn } from "./answer";

export type { Turn };

// ── Undervalued companies ────────────────────────────────────────────────────

type ScreenRow = {
  ticker: string; name: string | null; industry: string | null;
  city: string | null; state: string | null; country: string | null;
  price: number | null; score: number | null; failure: string | null;
  shares: number | null;
  screened_at?: string | null;
  payload: {
    valuation?: {
      priceToBook?: number | null; priceToTangibleBook?: number | null;
      medianReturnOnEquity?: number | null; netCurrentAssetValuePerShare?: number | null;
      bookValuePerShare?: number | null; tangibleBookPerShare?: number | null;
      netCashPerShare?: number | null; debtToEquity?: number | null;
      earningsYield?: number | null; revenueGrowth?: number | null;
      profitableYears?: { profitable: number; total: number };
    };
    reasons?: { label: string; detail: string }[];
    warnings?: { label: string; detail: string }[];
    years?: {
      year: number; end: string | null; assets: number | null; liabilities: number | null;
      equity: number | null; revenue: number | null; netIncome: number | null;
      cash: number | null; debt: number | null;
    }[];
    filings?: { form: string; reportDate: string | null; url: string; indexUrl?: string }[];
    incorporated?: string | null;
    fiscalYearEnd?: string | null;
    exchanges?: string[] | null;
  } | null;
};

/**
 * Everything the filings said about one company.
 *
 * Built from the row already in hand, so opening it costs no request and
 * cannot fail separately from the list it came from.
 */

/**
 * What the annual report says, in the words a person would use.
 *
 * Built from the filed figures, never from a summary of the prose — so every
 * sentence here can be traced to a number the company reported, and nothing
 * is invented about a document we have not read. Where a figure is missing
 * the sentence is left out rather than guessed at.
 */
function plainReading(c: ScreenRow): string[] {
  const y = c.payload?.years?.[0];
  const v = c.payload?.valuation;
  const said: string[] = [];
  const name = c.name ?? c.ticker;
  if (!y) return said;

  const when = y.end ? `In the year to ${y.end}` : "In its latest filed year";

  if (y.revenue != null) {
    const margin = y.netIncome != null && y.revenue !== 0 ? y.netIncome / y.revenue : null;
    const cents = margin === null ? null : Math.round(margin * 100);
    said.push(
      y.netIncome == null
        ? `${when}, ${name} took ${money(y.revenue)} from customers.`
        : y.netIncome < 0
        ? `${when}, ${name} took ${money(y.revenue)} from customers and still lost ${money(Math.abs(y.netIncome))}.`
        : `${when}, ${name} took ${money(y.revenue)} from customers and kept ${money(y.netIncome)} of it as profit${
            cents !== null ? ` — about ${cents} ${cents === 1 ? "cent" : "cents"} of every dollar` : ""
          }.`,
    );
  } else if (y.netIncome != null) {
    said.push(`${when}, ${name} ${y.netIncome < 0 ? `lost ${money(Math.abs(y.netIncome))}` : `made ${money(y.netIncome)}`}.`);
  }

  if (y.assets != null && y.liabilities != null && y.equity != null) {
    said.push(
      `It owns ${money(y.assets)} worth of things and owes ${money(y.liabilities)}. ` +
      `Sell everything, pay everyone off, and ${money(y.equity)} would be left for the shareholders.`,
    );
  }

  if (v?.bookValuePerShare != null && c.price != null) {
    const bv = v.bookValuePerShare;
    said.push(
      bv > c.price
        ? `Split between the shares, that leftover is ${money(bv)} each — and a share costs ${money(c.price)}. You are paying less than the company's own books say its share of the business is worth.`
        : `Split between the shares, that leftover is ${money(bv)} each, and a share costs ${money(c.price)} — more than the books say it holds.`,
    );
  }

  if (v?.netCurrentAssetValuePerShare != null && c.price != null && v.netCurrentAssetValuePerShare > c.price) {
    said.push(
      `Even counting every building and machine as worthless, what is left after paying every debt is ${money(v.netCurrentAssetValuePerShare)} a share — still more than the ${money(c.price)} the share costs.`,
    );
  }

  if (v?.medianReturnOnEquity != null) {
    const r = v.medianReturnOnEquity;
    said.push(
      r >= 0.12
        ? `For every dollar the shareholders have in the business it earns about ${pct(r)} a year, which is a business that genuinely compounds.`
        : r > 0
        ? `For every dollar the shareholders have in it, the business earns about ${pct(r)} a year — thin, and the reason a pile of assets can still be worth less than the pile.`
        : `The business has not been earning anything on what the shareholders have in it.`,
    );
  }

  if (v?.profitableYears && v.profitableYears.total > 0) {
    const { profitable, total } = v.profitableYears;
    said.push(
      profitable === total
        ? `It made money in all ${total} of the years on file.`
        : `It made money in ${profitable} of the ${total} years on file, and lost it in the other ${total - profitable}.`,
    );
  }

  if (y.debt != null && y.cash != null) {
    said.push(
      y.cash > y.debt
        ? `It holds more cash (${money(y.cash)}) than debt (${money(y.debt)}).`
        : `It owes ${money(y.debt)} and holds ${money(y.cash)} in cash, so lenders are ahead of shareholders if things go badly.`,
    );
  }

  return said;
}

function breakdown(c: ScreenRow): Deep {
  const v = c.payload?.valuation;
  const years = c.payload?.years ?? [];
  const latest = years[0];
  const place = [c.city, c.state, c.country].filter(Boolean).join(", ");

  const sections: Deep["sections"] = [];

  const plain = plainReading(c);
  if (plain.length) {
    sections.push({
      heading: "What its annual report says, in plain words",
      blurb: "Every sentence here is read straight off the figures the company filed. Nothing is summarised from the document's prose, so nothing here is invented.",
      points: plain.map(line => ({ title: "", body: line })),
    });
  }

  sections.push({
    heading: "What it is",
    blurb: [c.industry, place && `Based in ${place}`].filter(Boolean).join(". ") || undefined,
    details: [
      { label: "Ticker", value: c.ticker },
      { label: "Listed on", value: c.payload?.exchanges?.join(", ") || "—" },
      { label: "Incorporated in", value: c.payload?.incorporated || "—" },
      { label: "Share price", value: money(c.price) },
      { label: "Shares outstanding", value: c.shares == null ? "—" : c.shares.toLocaleString() },
      { label: "Fiscal year ends", value: c.payload?.fiscalYearEnd || "—" },
    ],
  });

  if (latest) {
    sections.push({
      heading: "What it owns, and what it owes",
      blurb: `From its latest filed year${latest.end ? `, to ${latest.end}` : ""}.`,
      details: [
        { label: "Total assets", value: money(latest.assets), hint: "Everything on the balance sheet" },
        { label: "Total liabilities", value: money(latest.liabilities), hint: "Everything it owes" },
        { label: "Book value", value: money(latest.equity), hint: "Assets less liabilities — the shareholders' share" },
        { label: "Cash", value: money(latest.cash) },
        { label: "Debt", value: money(latest.debt) },
        { label: "Revenue", value: money(latest.revenue) },
        { label: "Profit", value: money(latest.netIncome), hint: latest.netIncome != null && latest.netIncome < 0 ? "A loss" : undefined },
      ],
    });
  }

  if (v) {
    sections.push({
      heading: "What it would be worth broken up",
      blurb: "Per share. The liquidation figure counts every building and machine as worthless — it is a floor, not a valuation.",
      details: [
        { label: "Book value", value: money(v.bookValuePerShare ?? null) },
        { label: "Tangible book", value: money(v.tangibleBookPerShare ?? null), hint: "Goodwill and intangibles removed" },
        { label: "Liquidation value", value: money(v.netCurrentAssetValuePerShare ?? null), hint: "Current assets less ALL liabilities" },
        { label: "Net cash", value: money(v.netCashPerShare ?? null), hint: "After paying off every debt" },
        { label: "Price to book", value: v.priceToBook == null ? "—" : `${v.priceToBook.toFixed(2)}×` },
        { label: "Return on equity", value: share(v.medianReturnOnEquity ?? null, 1), hint: "Median across filed years" },
        { label: "Debt to equity", value: v.debtToEquity == null ? "—" : `${v.debtToEquity.toFixed(2)}×` },
        { label: "Profitable years", value: v.profitableYears ? `${v.profitableYears.profitable} of ${v.profitableYears.total}` : "—" },
      ],
    });
  }

  const reasons = c.payload?.reasons ?? [];
  sections.push({
    heading: "Why it looks cheap",
    blurb: reasons.length ? undefined : "Nothing in the filings made it look cheap. It is listed because it was screened, not because it passed.",
    points: reasons.map(r => ({ title: r.label, body: r.detail })),
  });

  const warnings = c.payload?.warnings ?? [];
  sections.push({
    heading: "What is wrong with it",
    blurb: warnings.length ? undefined : "Nothing in the filings counted against it.",
    points: warnings.map(w => ({ title: w.label, body: w.detail })),
  });

  if (years.length) {
    sections.push({
      heading: `Every year it filed (${years[years.length - 1].year}–${years[0].year})`,
      table: {
        columns: ["Year", "Revenue", "Profit", "Assets", "Liabilities", "Book value"],
        rows: years.map(y => [
          String(y.year), money(y.revenue), money(y.netIncome),
          money(y.assets), money(y.liabilities), money(y.equity),
        ]),
        note: "A dash means the company did not file that figure — not that it is zero.",
      },
    });
  }

  const filings = c.payload?.filings ?? [];
  sections.push({
    heading: "Read the report yourself",
    blurb: filings.length
      ? "These are the audited annual reports every figure above came from. Worth knowing what is in one that is NOT in the numbers: the auditor's opinion — whether they signed it off cleanly or flagged doubt about the company surviving — and the sections where management explains, in writing, what went well, what went wrong and what could go wrong next. Those are prose, so no screen can read them for you."
      : "No annual report was found for this filer, so there is nothing to read behind these figures.",
    points: filings.slice(0, 8).map(f => ({
      title: `${f.form}${f.reportDate ? ` · year to ${f.reportDate}` : ""}`,
      body: "Opens at the SEC, exactly as the company filed it",
      href: f.url,
    })),
  });

  return { sections };
}

export async function undervalued(): Promise<Answer> {
  const r = await ask<{ rows?: ScreenRow[]; screened?: number; failed?: number }>("/api/value-screen?limit=50");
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

  const rows: Row[] = best.map((c, i) => {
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
        v?.medianReturnOnEquity != null ? `${share(v.medianReturnOnEquity, 1)} return on equity` : null,
        warn ? `but: ${warn.toLowerCase()}` : null,
      ].filter(Boolean).join(" · "),
      deep: breakdown(c),
      lead: i === 0,
    };
  });

  return {
    title: "Undervalued companies",
    summary: `${best.length} of ${read.length} companies read look cheap against their own audited filings.`,
    stats: [
      {
        label: "Look cheap against their own filings",
        value: String(best.length),
        hint: `out of ${read.length} companies read`,
        lead: true,
        deep: {
          sections: [{
            heading: "How a company gets here",
            blurb: "Its last filed accounts are read from SEC EDGAR and scored on two things at once.",
            points: [
              { title: "Price against what it owns", body: "Below book value, below what is left after paying every debt, or below its cash — the cheaper, the more it scores." },
              { title: "Whether the business is any good", body: "Return on equity, how many years it made money, how much it owes. Weighted at least as heavily, because a cheap bad business is how this goes wrong." },
              { title: "What is wrong with it", body: "Every warning costs it points, so nothing ranks highly on being cheap alone." },
            ],
          }],
        },
      },
      {
        label: "Read so far",
        value: String(read.length),
        hint: "from their SEC filings",
        deep: {
          sections: [{
            heading: "Where the universe comes from",
            blurb: "Not an index and not a list from an article: every company the app holds a real traded price for, above a price and liquidity floor — because a company you cannot buy or sell is not an opportunity whatever its balance sheet says.",
          }],
        },
      },
      { label: "Best score", value: String(best[0]?.score ?? "—"), hint: "0–100" },
    ],
    rows,
    note: "A screen, not advice. Every figure is history; what decides a return is the future. A company below the value of its assets is usually priced that way for a reason — the case against each is shown beside the case for it. Open any row for everything its filings said.",
  };
}

// ── One company ──────────────────────────────────────────────────────────────

type Quote = {
  symbol?: string; price?: number | null; previousClose?: number | null;
  open?: number | null; high?: number | null; low?: number | null;
  exchange?: string | null; provider?: string;
};

export async function company(symbol: string, name?: string): Promise<Answer> {
  // Only this company's row. Asking for four hundred rows, each carrying
  // every filed year and every filing link, to find one of them was most of
  // why a company took so long to appear.
  const [q, s] = await Promise.all([
    ask<Quote>(`/api/quote?symbol=${encodeURIComponent(symbol)}`),
    ask<{ rows?: ScreenRow[] }>(`/api/value-screen?ticker=${encodeURIComponent(symbol)}&limit=1`),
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

  return { title, stats, rows, note };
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
      lead: i === 0,
    })),
    note: r.data.length ? "Headlines as published. Tap one to read it at the source." : undefined,
  };
}

// ── The market ───────────────────────────────────────────────────────────────

/**
 * What /api/market/indices actually returns.
 *
 * It was written here from memory as { name, changePercent } and the endpoint
 * serves { label, change } — so every row rendered as a bare ticker with no
 * move beside it, which is what "I cannot see the market contents" looked
 * like. The shape is copied from the route now, not recalled.
 */
type Index = { symbol?: string; label?: string; price?: number | null; change?: number | null };

/** What each index actually measures, for anyone who has never been told. */
const INDEX_NOTES: Record<string, string> = {
  SPY: "The five hundred largest companies listed in America, weighted by size. When people say \u201cthe market\u201d, this is usually what they mean.",
  QQQ: "The hundred largest non-financial companies on the Nasdaq — heavily weighted towards technology, so it swings further than the S&P in both directions.",
  DIA: "Thirty large American companies, weighted by share price rather than size, which is why one expensive share can move it more than a far larger company.",
  GLD: "Gold. It is here because it tends to move when people are nervous about everything else.",
  "BTC-USD": "Bitcoin. Traded around the clock, including when every market above is shut.",
};

export async function market(): Promise<Answer> {
  const r = await ask<Index[] | { error?: string }>("/api/market/indices");
  if (!r.ok) {
    const signedOut = /401|unauthor/i.test(r.why);
    return {
      title: "The market",
      failure: signedOut ? "The market board is only served to a signed-in account." : r.why,
      note: signedOut ? "Sign in and ask again." : undefined,
    };
  }
  const list = Array.isArray(r.data) ? r.data : [];
  if (list.length === 0) {
    return { title: "The market", failure: "The index data came back empty, which usually means the source could not be reached." };
  }

  // The one that moved most leads, because "where the market stands" is
  // mostly a question about what moved.
  const ranked = [...list].sort(
    (a, b) => Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0),
  );

  const explain = (i: Index): Deep => ({
    sections: [{
      heading: "What this is",
      blurb: INDEX_NOTES[(i.symbol ?? "").toUpperCase()]
        ?? "A basket of companies, quoted as one number so a whole market can be talked about at once.",
      details: [
        { label: "Price", value: money(i.price ?? null) },
        { label: "Move today", value: i.change == null ? "—" : pct(i.change / 100) },
      ],
    }],
  });

  return {
    title: "The market",
    summary: "Where the big indexes stand.",
    stats: ranked.slice(0, 5).map((i, n) => ({
      label: i.label ?? i.symbol ?? "—",
      value: money(i.price ?? null),
      hint: i.change == null ? "no move reported" : `${pct(i.change / 100)} today`,
      lead: n === 0,
      deep: explain(i),
    })),
    note: "Prices are delayed by about fifteen minutes.",
  };
}

// ── A question ───────────────────────────────────────────────────────────────

/**
 * Answer a question, carrying the conversation with it.
 *
 * There is no "Ask AI" to be sent to. This screen IS the thing answering, so a
 * question is answered here and the next question remembers the last one —
 * which is the difference between an assistant and a search box that happens
 * to use a model.
 */

// ── Knowing something before answering ──────────────────────────────────────

/**
 * Look up what a question is about, before putting it to the model.
 *
 * A model answering "is NVDA cheap?" from memory is answering about a
 * company as it was when the model was trained. This app has just read that
 * company's filings and holds today's price, so the question is answered
 * from those instead — and the answer says which figures it was given.
 *
 * Only what the question actually mentions is fetched. Attaching everything
 * the app knows to every question would be slower, dearer, and would bury
 * the relevant figure among two thousand others.
 */
async function groundFor(text: string): Promise<{ facts: string; used: string[] }> {
  const facts: string[] = [];
  const used: string[] = [];

  const candidates = tickerCandidates(text);

  for (const sym of candidates) {
    const r = await ask<{ rows?: ScreenRow[] }>(`/api/value-screen?ticker=${encodeURIComponent(sym)}&limit=1`);
    if (!r.ok) continue;
    const c = (r.data.rows ?? [])[0];
    if (!c || c.failure) continue;

    const v = c.payload?.valuation;
    const y = c.payload?.years?.[0];
    const f = c.payload?.filings?.[0];
    facts.push([
      `COMPANY ${c.ticker} — ${c.name ?? "name not filed"}`,
      c.industry ? `  what it does: ${c.industry}` : null,
      [c.city, c.state, c.country].filter(Boolean).length ? `  where: ${[c.city, c.state, c.country].filter(Boolean).join(", ")}` : null,
      c.price != null ? `  share price: ${money(c.price)}` : null,
      y ? `  last filed year ${y.year}${y.end ? ` (to ${y.end})` : ""}: revenue ${money(y.revenue)}, profit ${money(y.netIncome)}, assets ${money(y.assets)}, liabilities ${money(y.liabilities)}, book value ${money(y.equity)}` : null,
      v?.priceToBook != null ? `  price to book: ${v.priceToBook.toFixed(2)}x` : null,
      // share(), not pct(): a return on equity is a rate, and "+31%" reads as
      // having improved by a third.
      v?.medianReturnOnEquity != null ? `  median return on equity: ${share(v.medianReturnOnEquity, 1)}` : null,
      v?.netCurrentAssetValuePerShare != null ? `  liquidation value per share: ${money(v.netCurrentAssetValuePerShare)}` : null,
      c.score != null ? `  this app's score: ${c.score} out of 100` : null,
      c.payload?.reasons?.length ? `  why it looks cheap: ${c.payload.reasons.map(r2 => r2.label).join("; ")}` : null,
      c.payload?.warnings?.length ? `  what is wrong with it: ${c.payload.warnings.map(w => w.label).join("; ")}` : null,
      f ? `  latest filing: ${f.form}${f.reportDate ? ` for the year to ${f.reportDate}` : ""}` : null,
      c.screened_at ? `  these figures were read on ${new Date(c.screened_at).toDateString()}` : null,
    ].filter(Boolean).join("\n"));
    used.push(`${c.ticker}'s filings`);
  }

  // What has been written lately, when the question is about now.
  //
  // A filing is a year old the day it is published. "Why did NVDA drop" is
  // not a balance-sheet question, and answering it from one — however
  // accurate the balance sheet — is answering a different question.
  if (wantsNews(text)) {
    const sym = candidates[0];
    const r = await ask<NewsItem[] | { error?: string }>(
      sym ? `/api/news?symbol=${encodeURIComponent(sym)}` : "/api/news",
    );
    // The route answers with an object when the source is down, and an array
    // when it is not. An empty array is "nothing written", which is a fact;
    // an object is a failure, which is not.
    if (r.ok && Array.isArray(r.data) && r.data.length) {
      facts.push(`HEADLINES ${sym ? `ABOUT ${sym}` : "RIGHT NOW"}, newest first\n${
        r.data.slice(0, 6).map(n => `  ${n.title} — ${n.source}${n.pubDate ? `, ${plainDate(n.pubDate)}` : ""}`).join("\n")}`);
      used.push(sym ? `today's headlines about ${sym}` : "today's headlines");
    }
  }

  // You, when the question is about you.
  //
  // This is the difference between an assistant and a search box. "Should I
  // buy more NVDA" is a different question depending on whether you already
  // hold it, and until now the model had no way of knowing. Nothing here is
  // sent unless the question is personal.
  if (asksAboutYou(text)) {
    const r = await ask<{ trades?: PaperTrade[] }>("/api/paper-trades");
    if (r.ok) {
      const trades = r.data.trades ?? [];
      const open = trades.filter(t => t.status === "OPEN");
      const closed = trades.filter(t => t.status === "WIN" || t.status === "LOSS");
      const pnl = closed
        .map(t => (t.closePrice == null ? null : (t.closePrice - t.entry) * t.shares * (t.signal === "BUY" ? 1 : -1)))
        .filter((n): n is number => n !== null);
      const won = pnl.filter(n => n > 0);
      const lost = pnl.filter(n => n <= 0);

      const lines = [
        open.length
          ? `  open now: ${open.map(t => `${t.symbol} ${t.signal === "BUY" ? "long" : "short"} ${t.shares} at ${money(t.entry)}`).join("; ")}`
          : "  open now: nothing",
        closed.length
          ? `  closed record: ${closed.length} trades, ${money(pnl.reduce((a, b) => a + b, 0))} net, ${share(won.length / closed.length)} of them winners`
          : "  closed record: no trade has been closed yet",
        won.length && lost.length
          ? `  average win ${money(won.reduce((a, b) => a + b, 0) / won.length)} against an average loss of ${money(Math.abs(lost.reduce((a, b) => a + b, 0) / lost.length))}`
          : null,
      ].filter(Boolean);

      // Only worth saying if there is a record to speak of. "You have done
      // nothing" is not a fact that helps answer a question.
      if (trades.length > 0) {
        facts.push(`THIS PERSON'S OWN PRACTICE RECORD\n${lines.join("\n")}`);
        used.push("your own practice record");
      }
    }
  }

  // What the app has found, when the question wants an idea and names no
  // company. Otherwise a question like "what looks cheap" is answered from
  // training memory while the screen full of audited answers sits unused.
  if (candidates.length === 0 && wantsAnIdea(text)) {
    const r = await ask<{ rows?: ScreenRow[] }>("/api/value-screen?limit=8");
    if (r.ok) {
      const rows = (r.data.rows ?? []).filter(c => !c.failure).slice(0, 8);
      if (rows.length) {
        facts.push(`THE CHEAPEST THINGS THIS APP HAS FOUND, out of everything it has read\n${rows.map(c =>
          `  ${c.ticker} — ${c.name ?? "name not filed"}, scored ${c.score ?? "—"} of 100` +
          (c.payload?.reasons?.[0] ? `, because it ${c.payload.reasons[0].label}` : "") +
          (c.payload?.warnings?.[0] ? ` (but: ${c.payload.warnings[0].label})` : "")).join("\n")}`);
        used.push("the companies this app has screened");
      }
    }
  }

  // The market, when the question is about it.
  if (/\bmarket|indexe?s|s&p|nasdaq|dow\b/i.test(text)) {
    const r = await ask<Index[] | unknown>("/api/market/indices");
    if (r.ok && Array.isArray(r.data)) {
      const rows = (r.data as Index[])
        .filter(i => i.price != null)
        .map(i => `  ${i.label ?? i.symbol}: ${money(i.price ?? null)}${i.change == null ? "" : ` (${pct(i.change / 100)} today)`}`);
      if (rows.length) {
        facts.push(`THE MARKET RIGHT NOW\n${rows.join("\n")}`);
        used.push("today's index prices");
      }
    }
  }

  return { facts: facts.join("\n\n"), used };
}

/**
 * The tickers a question is actually about.
 *
 * Existing in the database is not the same as being asked about. Plenty of
 * ordinary words are also listed companies — COST is Costco, REAL is Ryman,
 * OPEN, PLAY, LIFE and TRUE are all somebody — so "what is the real cost of
 * this" came back earnestly grounded in Ryman Hospitality's accounts and
 * Costco's margins. A lookup cannot catch that, because every one of those
 * rows is real.
 *
 * Two nets, because neither alone holds. A word has to be *marked* as a
 * symbol — written in capitals, or with a dollar sign — which is how people
 * write them, and which rules out lowercase prose outright. And it has to not
 * be an ordinary word, because this app's owner types in capitals, and
 * "IS NVDA CHEAP" should still work while "WHAT IS THE REAL COST" should not.
 *
 * A ticker that is also a common word (GOLD, OPEN, PLAY) is reachable by
 * writing $GOLD. Losing the grounding is the safe way to be wrong here: the
 * answer then says it came from general knowledge, which is true, rather than
 * quoting the wrong company's accounts with a straight face.
 */
export function tickerCandidates(text: string): string[] {
  const marked = Array.from(text.matchAll(/\$([A-Za-z]{1,5}(?:[.-][A-Za-z]{1,2})?)\b/g))
    .map(m => m[1].toUpperCase());

  const capitalised = Array.from(text.matchAll(/\b([A-Z]{2,5}(?:[.-][A-Z]{1,2})?)\b/g))
    .map(m => m[1])
    .filter(w => !ORDINARY_WORDS.has(w));

  return Array.from(new Set([...marked, ...capitalised])).slice(0, 3);
}

/**
 * Whether the question is about the person asking.
 *
 * "Should I buy more NVDA" and "is NVDA worth buying" are different
 * questions, and only the first one needs to know what they already hold.
 * Their record is not sent otherwise — it is theirs, and padding every
 * question with it would be both a leak and a distraction.
 */
export function asksAboutYou(text: string): boolean {
  return /\b(i|i'm|im|i've|ive|i'd|id|my|me|mine|we|we're|our|us)\b/i.test(text);
}

/**
 * Whether the question is about now rather than about the accounts.
 *
 * Filings are annual and news is hourly, so these answer different
 * questions. Fetching headlines for every question would be a wasted request
 * on most of them, and a distraction in the answer.
 */
export function wantsNews(text: string): boolean {
  return /\b(news|headline\w*|happen\w*|lately|recent\w*|today|yesterday|this week|right now|announce\w*|why (is|did|has|are)|drop\w*|fell|falling|plunge\w*|crash\w*|rose|rising|jump\w*|surge\w*|rall\w*|spike\w*|moving|moved)\b/i.test(text);
}

/**
 * Whether the question wants an idea rather than a verdict.
 *
 * Only consulted when no company was named: with a company in the question,
 * that company is the subject and a list of others is noise.
 */
export function wantsAnIdea(text: string): boolean {
  return /\b(cheap|cheapest|undervalued|bargain|bargains|idea|ideas|suggest|recommend|opportunit\w*|pick|picks|worth buying|what should|anything good|look at|screen\w*|value stocks?)\b/i.test(text);
}

/**
 * Short English words, which are the ones that collide with symbols.
 *
 * Only words of five letters or fewer can be mistaken for a ticker, so that
 * is all this holds. It includes the abbreviations people write in capitals
 * because that is how they are written — SEC, ROE, EPS — for the same reason.
 */
const ORDINARY_WORDS = new Set([
  // function words and the shape of a question
  "A","I","AN","AS","AT","BE","BY","DO","GO","IF","IN","IS","IT","ME","MY","NO","OF","ON","OR","SO","TO","UP","US","WE",
  "ALL","AND","ANY","ARE","BUT","CAN","DID","FEW","FOR","GET","GOT","HAD","HAS","HER","HIM","HIS","HOW","ITS","LET","MAY",
  "NOR","NOT","NOW","OFF","ONE","OUR","OUT","OWN","PER","PUT","SAY","SEE","SHE","THE","TOO","TWO","USE","VIA","WAS","WAY",
  "WHO","WHY","YES","YET","YOU",
  "ABLE","ALSO","BEEN","BEST","BOTH","CAME","COME","DOES","DONE","DOWN","EACH","ELSE","EVEN","EVER","FROM","GIVE","GOES",
  "GONE","HAVE","HERE","INTO","JUST","KNOW","LESS","LIKE","LOOK","MADE","MAKE","MANY","MEAN","MORE","MOST","MUCH","MUST",
  "NEED","NEXT","ONLY","OVER","SAID","SAME","SEEM","SHOW","SOME","SUCH","SURE","TAKE","TELL","THAN","THAT","THEM","THEN",
  "THEY","THIS","THUS","VERY","WANT","WELL","WENT","WERE","WHAT","WHEN","WILL","WITH","YOUR",
  "ABOUT","AFTER","AGAIN","ASKED","BEING","COULD","DOING","EVERY","FIRST","GOING","GREAT","MIGHT","NEVER","OTHER","SHALL",
  "SHOULD","SINCE","STILL","THEIR","THERE","THESE","THING","THINK","THOSE","UNTIL","USING","WHERE","WHICH","WHILE","WHOSE",
  "WOULD",
  // the words a trading question is made of
  "ASK","BAD","BID","BIG","BUY","CAP","CUT","DAY","DIP","FEE","GAP","LOW","NEW","OLD","PAY","RUN","SELL","TAX","WIN",
  "BANK","BEAR","BULL","CALL","CASH","CHIP","COST","DATA","DEBT","DROP","EARN","FAIR","FALL","FAST","FEES","FUND","GAIN",
  "GOLD","GOOD","HELD","HIGH","HOLD","HUGE","LIFE","LONG","LOSE","LOSS","MOVE","NEWS","OPEN","PEAK","PICK","PLAY","PLUS",
  "POOR","RATE","REAL","RICH","RISE","RISK","SAFE","SELL","SHOW","SLOW","SOLD","TIME","TRUE","WEAK","WEEK","YEAR",
  "ABOVE","ASSET","BELOW","BONDS","BOUGHT","CHART","CHEAP","CLOSE","CROWD","DAILY","DEALS","EARLY","EQUITY","FUNDS",
  "GAINS","GROSS","GROWN","LARGE","LATER","LOSES","MONEY","MONTH","PRICE","QUICK","RANGE","RATES","RATIO","SALES","SHARE",
  "SHORT","SMALL","SOLID","STOCK","TAXES","TODAY","TOTAL","TRADE","VALUE","WORSE","WORTH","YIELD",
  // the rest of everyday speech, five letters or fewer
  "AGO","AM","ETC","FAR","LOT","PM","SET","TRY","VS","BACK","CASE","EASY","FACT","FINE","FORM","FULL","HALF","HARD",
  "KEEP","KIND","LATE","LINE","LIST","MIND","NAME","NEAR","NONE","NOTE","ONTO","PAGE","PART","PLAN","READ","REST","SEEN",
  "SEND","SIDE","SIZE","SOON","SORT","STEP","STOP","TALK","TERM","TEST","TOLD","TOOK","TURN","TYPE","VIEW","WAIT","WISH",
  "WORD","WORK","AWAY","HELP","FEEL","FIND","LIVE",
  "ALONE","ALONG","AMONG","BASIS","BEGIN","BUILT","CLEAR","COUNT","GIVEN","HAPPY","HEARD","LEAST","LEVEL","LIMIT","MAKES",
  "MAYBE","MEANS","MEANT","OFTEN","ORDER","OUGHT","POINT","QUITE","READY","REALLY","RIGHT","ROUGH","SIMPLE","SORRY",
  "START","STATE","TAKEN","TAKES","THANK","TIMES","TRIED","UNDER","USUAL","WHOLE","WORKS","WRONG","YEARS",
  // abbreviations written in capitals that are not symbols
  "AI","PE","FY","CEO","CFO","CPI","EPS","ETF","EU","GDP","IPO","IRA","NAV","ROE","ROI","SEC","TTM","UK","USA","USD",
  "YOY","EBIT","ETFS","INC","LLC","NYSE","REIT",
]);

export async function question(text: string, history: Turn[] = []): Promise<Answer> {
  const messages: Turn[] = [...history, { role: "user", content: text }];

  // Find out what the question is about before answering it.
  let ground = { facts: "", used: [] as string[] };
  try { ground = await groundFor(text); } catch { /* an ungrounded answer beats none */ }

  try {
    const res = await fetch("/api/ai/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, facts: ground.facts || undefined }),
    });
    const data = await res.json().catch(() => null) as { ok?: boolean; text?: string; error?: string } | null;
    if (!res.ok || !data?.ok || !data.text) {
      return {
        title: history.length ? "The conversation" : text,
        conversation: messages,
        failure: data?.error ?? `The answer could not be fetched (HTTP ${res.status}).`,
        note: "This is a failure to reach the model, not an answer of 'no'. What was said before is kept.",
      };
    }
    return {
      title: history.length ? "The conversation" : text,
      // The whole thread, not just the latest reply: a second question used
      // to make the first exchange vanish.
      conversation: [...messages, { role: "assistant", content: data.text }],
      // Said plainly, because an answer built on real figures and one recalled
      // from training are worth different amounts and should not look alike.
      note: ground.used.length
        ? `Answered using ${ground.used.join(" and ")}, read from this app's own data. Educational only, and not financial advice.`
        : "Answered from the model's general knowledge — nothing in this app's data matched the question. Educational only, and not financial advice.",
    };
  } catch (e) {
    return {
      title: history.length ? "The conversation" : text,
      conversation: messages,
      failure: `The answer could not be fetched: ${(e as Error).message}`,
    };
  }
}

// ── How you are actually doing ───────────────────────────────────────────────

type PaperTrade = {
  symbol: string;
  signal: "BUY" | "SELL";
  entry: number;
  shares: number;
  status?: "PENDING" | "OPEN" | "WIN" | "LOSS";
  closePrice?: number;
  closedAt?: number;
  time: number;
  exitReason?: "stop" | "target" | "manual";
};

const DEFAULT_START = 100_000;

/**
 * Your own trading, told straight.
 *
 * This is the one answer that is about the reader rather than the market, and
 * the only one where flattery would cost them money. So it says the plain
 * number first — including when that number is bad — and then the one or two
 * things the record actually shows, with no encouragement attached.
 *
 * Every figure is computed from the trades themselves. Nothing here is a
 * judgement the app has formed about you; it is arithmetic on what you did.
 */
export async function howAmIDoing(): Promise<Answer> {
  const r = await ask<{ trades?: PaperTrade[] } | { error?: string }>("/api/paper-trades");
  if (!r.ok) {
    return {
      title: "How you are doing",
      failure: r.why,
      note: "Practice trades are kept against your account, so this needs you signed in.",
    };
  }

  const trades = (r.data as { trades?: PaperTrade[] }).trades ?? [];
  const closed = trades.filter(t => t.status === "WIN" || t.status === "LOSS");
  const open = trades.filter(t => t.status === "OPEN");

  if (trades.length === 0) {
    return {
      title: "How you are doing",
      summary: "You have not placed a practice trade yet, so there is nothing to tell you.",
      note: "Practice trading uses pretend money at real prices. Nothing here risks a cent.",
    };
  }

  const pnl = (t: PaperTrade): number | null => {
    if (t.closePrice == null) return null;
    const dir = t.signal === "BUY" ? 1 : -1;
    return (t.closePrice - t.entry) * t.shares * dir;
  };

  const results = closed.map(pnl).filter((n): n is number => n !== null);
  const net = results.reduce((a, b) => a + b, 0);
  const won = results.filter(n => n > 0);
  const lost = results.filter(n => n <= 0);
  const avgWin = won.length ? won.reduce((a, b) => a + b, 0) / won.length : null;
  const avgLoss = lost.length ? lost.reduce((a, b) => a + b, 0) / lost.length : null;

  // The things a record can actually show, said only when the record shows
  // them. No encouragement, and no lesson invented to fill a gap.
  const observations: Row[] = [];

  if (avgWin !== null && avgLoss !== null && Math.abs(avgLoss) > avgWin && lost.length >= 2) {
    observations.push({
      key: "sizing",
      title: "Your losses are bigger than your wins",
      subtitle: `The average win is ${money(avgWin)}; the average loss is ${money(Math.abs(avgLoss))}.`,
      detail: "Winning more often than not cannot save a record where this is true. It is the single most common way a run of good picks still ends down.",
    });
  }

  const stopped = closed.filter(t => t.exitReason === "stop").length;
  const manual = closed.filter(t => t.exitReason === "manual").length;
  if (manual > stopped && manual >= 3) {
    observations.push({
      key: "manual",
      title: "You close most positions by hand",
      subtitle: `${manual} closed manually against ${stopped} that hit a stop.`,
      detail: "Deciding where to get out before you are in is the point of a stop. Closing by hand means the decision is made while the position is moving, which is the hardest moment to make it well.",
    });
  }

  if (won.length && lost.length) {
    const rate = won.length / results.length;
    observations.push({
      key: "rate",
      title: `${won.length} of ${results.length} finished trades made money`,
      subtitle: `A win rate of ${share(rate)}.`,
      detail: net >= 0
        ? "And the record is up overall, so the sizing is carrying it."
        : "And the record is down overall, which means the size of the losses matters more here than how often you are right.",
    });
  }

  if (open.length) {
    observations.push({
      key: "open",
      title: `${open.length} position${open.length === 1 ? "" : "s"} still open`,
      subtitle: open.map(t => t.symbol).join(", "),
      detail: "Nothing above counts these. An open position has not cost or made anything until it is closed.",
    });
  }

  const pctMove = net / DEFAULT_START;

  return {
    title: "How you are doing",
    stats: [
      {
        label: net >= 0 ? "Up, on finished trades" : "Down, on finished trades",
        value: money(net),
        hint: `${pct(pctMove)} of the ${money(DEFAULT_START)} you started with`,
        lead: true,
        deep: {
          sections: [{
            heading: "How this is worked out",
            blurb: "Only finished trades. Each one is the price it closed at against the price it opened at, times the shares, in the direction you took.",
            details: [
              { label: "Finished trades", value: String(results.length) },
              { label: "Made money", value: String(won.length) },
              { label: "Lost money", value: String(lost.length) },
              { label: "Average win", value: money(avgWin) },
              { label: "Average loss", value: avgLoss === null ? "—" : money(Math.abs(avgLoss)) },
              { label: "Still open", value: String(open.length), hint: "not counted above" },
            ],
          }],
        },
      },
      { label: "Finished", value: String(results.length), hint: "trades closed" },
      { label: "Still open", value: String(open.length), hint: "not counted yet" },
    ],
    rows: observations.length ? observations.map((o, i) => ({ ...o, lead: i === 0 })) : undefined,
    summary: observations.length === 0 ? "Too few finished trades to say anything useful yet." : undefined,
    note: "Pretend money at real prices. This is arithmetic on what you did — not a judgement, and not advice.",
  };
}

// ── Whether the app's own picks were any good ────────────────────────────────

type Record_ = { count: number; hitRate: number | null; avgReturn: number | null };

/**
 * The app's own record, graded against what actually happened.
 *
 * This exists because the question "is your method any good?" should be
 * answerable from inside the app rather than argued about. The picks are
 * stored when they are made, with the price at the time, and resolved later
 * against the real outcome — so this is a scorecard nobody can quietly
 * rewrite after the fact.
 *
 * Two rules, and both cost the app something:
 *
 * A record under thirty resolved picks is reported as too small to mean
 * anything, however flattering it looks. Twelve calls going well is noise,
 * and presenting it as evidence would be the most profitable lie this app
 * could tell.
 *
 * A losing record is stated as plainly as a winning one, in the same words
 * and the same size of type.
 */
const ENOUGH_TO_JUDGE = 30;

export async function doTheSignalsWork(): Promise<Answer> {
  const r = await ask<{ available?: boolean; record?: Record_ | null }>("/api/market/daily-picks");
  if (!r.ok) {
    return {
      title: "Do the signals actually work?",
      failure: r.why,
      note: "This is a failure to read the record, not a record of failure.",
    };
  }

  const rec = r.data.record;
  if (!rec || rec.count === 0) {
    return {
      title: "Do the signals actually work?",
      summary: "No pick has been made and resolved yet, so there is nothing to grade.",
      note: "Picks are stored with the price at the time they are made, and scored later against what actually happened. Until some have resolved, any claim about the method would be a claim about nothing.",
    };
  }

  const tooFew = rec.count < ENOUGH_TO_JUDGE;
  const hit = rec.hitRate;
  const avg = rec.avgReturn;

  const verdict = tooFew
    ? `Not enough to judge. ${rec.count} resolved pick${rec.count === 1 ? "" : "s"} is noise, whichever way it points.`
    : avg === null
    ? "Resolved, but without a usable average return."
    : avg > 0
    ? `Over ${rec.count} resolved picks, the average one moved ${pct(avg / 100)} in the direction it was called.`
    : `Over ${rec.count} resolved picks, the average one moved ${pct(avg / 100)} in the direction it was called — against the call, not for it.`;

  return {
    title: "Do the signals actually work?",
    stats: [
      {
        label: tooFew ? "Too few to judge" : (avg ?? 0) > 0 ? "Average move, in the direction called" : "Average move, against the call",
        value: avg === null ? "—" : pct(avg / 100),
        hint: `across ${rec.count} resolved pick${rec.count === 1 ? "" : "s"}`,
        lead: true,
        deep: {
          sections: [{
            heading: "How this is graded",
            blurb: "A pick is stored the moment it is made, with the price at the time and the direction called. It is resolved later against the real price. Nothing is scored after the fact and nothing is excluded for being embarrassing.",
            details: [
              { label: "Resolved picks", value: String(rec.count) },
              { label: "Called correctly", value: hit === null ? "—" : `${hit}%` },
              { label: "Average move", value: avg === null ? "—" : pct(avg / 100), hint: "in the direction called" },
              { label: "Enough to judge?", value: tooFew ? `No — under ${ENOUGH_TO_JUDGE}` : "Yes" },
            ],
          }, {
            heading: "Why a short record is not evidence",
            blurb: `Twelve good calls and twelve bad ones look identical at this sample size — a coin lands the same way eight times out of twelve often enough that nobody should be impressed. ${ENOUGH_TO_JUDGE} resolved picks is the floor used here, and it is low rather than generous.`,
          }],
        },
      },
      { label: "Called correctly", value: hit === null ? "—" : `${hit}%`, hint: "of resolved picks" },
      { label: "Resolved", value: String(rec.count), hint: "picks graded so far" },
    ],
    summary: verdict,
    note: "Graded against what actually happened, not against what was expected. A losing record is shown the same size as a winning one — the point of keeping score is that it can come out badly.",
  };
}
