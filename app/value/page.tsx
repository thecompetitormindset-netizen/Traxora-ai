"use client";

import { useEffect, useMemo, useState } from "react";
import PaywallGuard from "@/app/components/PaywallGuard";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";
import { fmtMoney, type Note, type Valuation, type FiscalYear } from "../lib/valueScreen";

// Companies trading below what their own audited filings say they are worth.
//
// Every figure here was filed with the SEC and, for the annual ones, audited by
// an independent accounting firm. Nothing is a vendor's estimate and nothing is
// scraped from an article. Each company's own annual reports are linked, so the
// auditor's opinion — which the figures do not contain — is one click away.
//
// The screen shows its reasoning rather than only its conclusion, and it shows
// the case against each name beside the case for it. A company priced below the
// value of its own assets is usually priced that way for a reason, and the
// reason is often right.

type Row = {
  ticker: string;
  name: string | null;
  cik: string | null;
  industry: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  price: number | null;
  shares: number | null;
  score: number | null;
  failure: string | null;
  screened_at: string | null;
  payload: {
    valuation?: Valuation;
    reasons?: Note[];
    warnings?: Note[];
    years?: FiscalYear[];
    filings?: { form: string; reportDate: string | null; url: string; indexUrl: string }[];
    incorporated?: string | null;
    fiscalYearEnd?: string | null;
    exchanges?: string[] | null;
  } | null;
};

type Payload = {
  rows?: Row[];
  screened?: number;
  failed?: number;
  oldest?: string | null;
  error?: string;
  detail?: string;
};

const pct = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`;
const mult = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v.toFixed(2)}×`;

export default function ValuePage() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  // A load that failed and a screen with nothing in it are different facts.
  const [failed, setFailed] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch("/api/value-screen", { cache: "no-store" });
        const body = (await res.json()) as Payload;
        if (!live) return;
        if (!res.ok) {
          setFailed(body.detail ?? body.error ?? `HTTP ${res.status}`);
          setData(null);
        } else {
          setData(body);
          setFailed(null);
        }
      } catch (e) {
        if (live) setFailed((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, []);

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    if (!query.trim()) return all;
    const q = query.trim().toLowerCase();
    return all.filter(r =>
      r.ticker.toLowerCase().includes(q) ||
      (r.name ?? "").toLowerCase().includes(q) ||
      (r.industry ?? "").toLowerCase().includes(q) ||
      (r.state ?? "").toLowerCase().includes(q) ||
      (r.city ?? "").toLowerCase().includes(q));
  }, [data, query]);

  return (
    <PaywallGuard>
      <div className="flex min-h-screen text-[#F1F5F9]">
        <Sidebar />
        <main className="app-ambient min-w-0 flex-1 p-6 xl:p-8 !pb-36 page-enter">
          <Topbar />
          <div className="mx-auto w-full max-w-6xl">

            <header className="mt-6">
              <h1 className="section-header text-3xl font-bold text-gradient-green">Undervalued companies</h1>
              <p className="mt-2 max-w-3xl text-[var(--text-secondary)]">
                Priced below what their own audited filings say the business is worth. Every figure
                comes from a 10-K or 10-Q filed with the SEC, and every annual report is linked
                below so you can read the auditor&apos;s opinion yourself — the figures do not
                contain it.
              </p>
            </header>

            {/* The honest caveat, stated once and prominently rather than buried. */}
            <p className="mt-4 rounded-lg border border-amber-400/20 bg-amber-400/5 p-3 text-sm text-[var(--text-secondary)]">
              <strong className="text-amber-300">This is a screen, not advice.</strong>{" "}
              Every number here is history, and what decides a return is the future. A company
              trading below the value of its assets is usually priced that way for a reason — often
              a correct one. The case against each name is shown beside the case for it.
            </p>

            {loading && (
              <p className="mt-8 text-[var(--text-secondary)]" aria-busy="true">Reading the filings…</p>
            )}

            {failed && (
              <div className="mt-8 rounded-lg border border-red-400/20 bg-red-400/5 p-4">
                <p className="font-semibold text-red-300">The screen could not be loaded.</p>
                <p className="mt-1 text-sm text-[var(--text-secondary)]">{failed}</p>
                <p className="mt-2 text-sm text-[var(--text-secondary)]">
                  This is a failure to read the screen, not a finding that no company is cheap.
                </p>
              </div>
            )}

            {!loading && !failed && data && (
              <>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder="Filter by name, ticker, industry or place"
                    className="min-w-[16rem] flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-white/25"
                  />
                  <p className="text-sm text-[var(--text-secondary)]">
                    {data.screened ?? 0} companies read from their filings
                    {data.failed ? `, ${data.failed} could not be` : ""}
                    {data.oldest ? ` · oldest reading ${new Date(data.oldest).toLocaleDateString()}` : ""}
                  </p>
                </div>

                {rows.length === 0 && (
                  <p className="mt-8 text-[var(--text-secondary)]">
                    {(data.screened ?? 0) === 0
                      ? "No filings have been read yet. The screener runs on a schedule; once it has read its first batch the companies appear here."
                      : "No company matches that filter."}
                  </p>
                )}

                <ul className="mt-6 space-y-3">
                  {rows.map(r => (
                    <CompanyCard
                      key={r.ticker}
                      row={r}
                      open={expanded === r.ticker}
                      onToggle={() => setExpanded(expanded === r.ticker ? null : r.ticker)}
                    />
                  ))}
                </ul>
              </>
            )}
          </div>
        </main>
      </div>
    </PaywallGuard>
  );
}

function CompanyCard({ row, open, onToggle }: { row: Row; open: boolean; onToggle: () => void }) {
  const v = row.payload?.valuation;
  const reasons = row.payload?.reasons ?? [];
  const warnings = row.payload?.warnings ?? [];
  const years = row.payload?.years ?? [];
  const filings = row.payload?.filings ?? [];
  const place = [row.city, row.state, row.country].filter(Boolean).join(", ");
  const latest = years[0];

  return (
    <li className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
      <button onClick={onToggle} className="flex w-full items-start gap-4 p-4 text-left hover:bg-white/[0.04]">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-lg font-bold">{row.ticker}</span>
            <span className="truncate text-[var(--text-secondary)]">{row.name ?? "—"}</span>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {row.industry ?? "Industry not stated in the filing"}
            {place ? ` · ${place}` : ""}
          </p>
          {row.failure ? (
            <p className="mt-2 text-sm text-red-300">Could not be read: {row.failure}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <Stat label="Price" value={row.price === null ? "—" : fmtMoney(row.price)} />
              <Stat label="Book value" value={fmtMoney(v?.bookValuePerShare ?? null)} />
              <Stat label="Price to book" value={mult(v?.priceToBook)} />
              <Stat label="Return on equity" value={pct(v?.medianReturnOnEquity)} />
              <Stat label="Total assets" value={fmtMoney(latest?.assets ?? null)} />
            </div>
          )}
        </div>
        <div className="shrink-0 text-right">
          <div className="text-2xl font-bold tabular-nums">{row.score ?? "—"}</div>
          <div className="text-xs text-[var(--text-secondary)]">{open ? "Hide" : "Everything"}</div>
        </div>
      </button>

      {open && !row.failure && (
        <div className="space-y-6 border-t border-white/10 p-4">

          <Two>
            <Block title="Why it looks cheap">
              {reasons.length === 0
                ? <Empty>Nothing in the filings made it look cheap. It is listed because it was screened, not because it passed.</Empty>
                : <NoteList notes={reasons} tone="good" />}
            </Block>
            <Block title="What is wrong with it">
              {warnings.length === 0
                ? <Empty>Nothing in the filings counted against it.</Empty>
                : <NoteList notes={warnings} tone="bad" />}
            </Block>
          </Two>

          <Block title="What it owns, and what it would be worth broken up">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Figure label="Total assets" value={fmtMoney(latest?.assets ?? null)}
                      note="Everything on the balance sheet." />
              <Figure label="Total liabilities" value={fmtMoney(latest?.liabilities ?? null)}
                      note="Everything it owes." />
              <Figure label="Book value" value={fmtMoney(latest?.equity ?? null)}
                      note="Assets less liabilities — the shareholders' share." />
              <Figure label="Tangible book" value={fmtMoney(v?.tangibleBookPerShare ?? null)}
                      note="Per share, with goodwill and intangibles removed." />
              <Figure label="Liquidation value" value={fmtMoney(v?.netCurrentAssetValuePerShare ?? null)}
                      note="Per share: current assets less ALL liabilities, counting every building and machine as worthless. Graham's floor." />
              <Figure label="Net cash" value={fmtMoney(v?.netCashPerShare ?? null)}
                      note="Per share, after paying off every debt." />
              <Figure label="Shares outstanding"
                      value={row.shares === null ? "—" : row.shares.toLocaleString()}
                      note="From the most recent filing's cover page." />
              <Figure label="Debt to equity" value={mult(v?.debtToEquity)}
                      note="Lenders are ahead of shareholders." />
            </div>
          </Block>

          {years.length > 0 && (
            <Block title={`Every year they filed (${years[years.length - 1].year}–${years[0].year})`}>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[46rem] text-sm">
                  <thead className="text-left text-[var(--text-secondary)]">
                    <tr className="border-b border-white/10">
                      <th className="py-2 pr-4 font-medium">Year</th>
                      <th className="py-2 pr-4 font-medium">Ends</th>
                      <th className="py-2 pr-4 text-right font-medium">Revenue</th>
                      <th className="py-2 pr-4 text-right font-medium">Net income</th>
                      <th className="py-2 pr-4 text-right font-medium">Assets</th>
                      <th className="py-2 pr-4 text-right font-medium">Liabilities</th>
                      <th className="py-2 pr-4 text-right font-medium">Equity</th>
                      <th className="py-2 text-right font-medium">Return on equity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {years.map(y => {
                      const roe = y.netIncome !== null && y.equity ? y.netIncome / y.equity : null;
                      return (
                        <tr key={y.year} className="border-b border-white/5">
                          <td className="py-2 pr-4 font-semibold tabular-nums">{y.year}</td>
                          <td className="py-2 pr-4 text-[var(--text-secondary)]">{y.end ?? "—"}</td>
                          <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(y.revenue)}</td>
                          <td className={`py-2 pr-4 text-right tabular-nums ${y.netIncome !== null && y.netIncome < 0 ? "text-red-300" : ""}`}>
                            {fmtMoney(y.netIncome)}
                          </td>
                          <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(y.assets)}</td>
                          <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(y.liabilities)}</td>
                          <td className="py-2 pr-4 text-right tabular-nums">{fmtMoney(y.equity)}</td>
                          <td className="py-2 text-right tabular-nums">{pct(roe)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-[var(--text-secondary)]">
                A dash means the company did not file that figure, not that it is zero.
              </p>
            </Block>
          )}

          <Block title="The filings themselves">
            {filings.length === 0 ? (
              <Empty>No annual report was found for this filer.</Empty>
            ) : (
              <>
                <p className="mb-3 text-sm text-[var(--text-secondary)]">
                  The audited annual reports these figures come from. The auditor&apos;s opinion —
                  including any doubt about the company continuing as a going concern — is inside
                  the document, not in the figures above. The index page lists every exhibit.
                </p>
                <ul className="flex flex-wrap gap-2">
                  {filings.map(f => (
                    <li key={f.url} className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm">
                      <a href={f.url} target="_blank" rel="noopener noreferrer"
                         className="font-semibold underline underline-offset-2 hover:text-[var(--accent,#22c55e)]">
                        {f.form} {f.reportDate ?? ""}
                      </a>
                      <a href={f.indexUrl} target="_blank" rel="noopener noreferrer"
                         className="ml-2 text-xs text-[var(--text-secondary)] underline underline-offset-2">
                        exhibits
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {row.cik && (
              <p className="mt-3 text-xs text-[var(--text-secondary)]">
                <a href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${row.cik}&type=10-K&dateb=&owner=include&count=40`}
                   target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                  Every filing this company has ever made, on EDGAR
                </a>
              </p>
            )}
          </Block>

          <p className="text-xs text-[var(--text-secondary)]">
            Read from SEC EDGAR{row.screened_at ? ` on ${new Date(row.screened_at).toLocaleString()}` : ""}.
            {row.payload?.incorporated ? ` Incorporated in ${row.payload.incorporated}.` : ""}
            {row.payload?.fiscalYearEnd ? ` Fiscal year ends ${row.payload.fiscalYearEnd}.` : ""}
          </p>
        </div>
      )}
    </li>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="text-[var(--text-secondary)]">
      {label} <span className="font-semibold text-[#F1F5F9] tabular-nums">{value}</span>
    </span>
  );
}

function Two({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-6 lg:grid-cols-2">{children}</div>;
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[var(--text-secondary)]">{title}</h3>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-[var(--text-secondary)]">{children}</p>;
}

function NoteList({ notes, tone }: { notes: Note[]; tone: "good" | "bad" }) {
  return (
    <ul className="space-y-2">
      {notes.map(n => (
        <li key={n.label} className="text-sm">
          <span className={tone === "good" ? "font-semibold text-emerald-300" : "font-semibold text-amber-300"}>
            {n.label}
          </span>
          <span className="text-[var(--text-secondary)]"> — {n.detail}</span>
        </li>
      ))}
    </ul>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
      <div className="text-xs text-[var(--text-secondary)]">{label}</div>
      <div className="mt-1 text-lg font-bold tabular-nums">{value}</div>
      <div className="mt-1 text-xs leading-snug text-[var(--text-secondary)]">{note}</div>
    </div>
  );
}
