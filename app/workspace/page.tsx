"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PaywallGuard from "@/app/components/PaywallGuard";
import Topbar from "../components/Topbar";
import { EmbeddedProvider } from "../components/EmbeddedSection";
import { GROUPS, ALL_SECTIONS, type Section, type SectionId } from "./sections";
import { SECTION_ICON, Chevron } from "./icons";

// One screen that does everything.
//
// No rail, no tabs, nothing to navigate to. Every section of the app is here;
// opening one opens it where it sits and the address bar never changes.
//
// ── The shape of the screen ──────────────────────────────────────────────────
//
// Everything lives in one wrapping flex row. A closed section is a tile, so
// several sit side by side and most of the app is visible at a glance; an open
// one takes the full width, which pushes it onto its own line and lets the
// tiles around it regroup. Order is preserved either way, and — the reason it
// is built this way rather than as two lists — every section keeps ONE place
// in the DOM whether it is open or closed. Moving a panel between containers
// would remount it, and remounting is exactly how you lose the half-typed
// order this screen promises to keep.
//
// A filter sits at the top. With twenty-three sections, typing three letters
// beats any menu, and it is one box rather than another layer of navigation.
//
// ── Why blocks are built lazily and never torn down ──────────────────────────
//
// Each block is the SAME component that serves its own route — /dashboard and
// the Overview block are one file, so a fix to one is a fix to both. Building
// all twenty-three at once would fire every request in the app before any of
// it could be used, so a block is built when first opened. Closing one hides
// it rather than destroying it, so a chosen symbol and a scroll position are
// still there when it opens again.

import P_overview from "../dashboard/page";
import P_signals from "../analysis/page";
import P_options from "../options/page";
import P_practice from "../paper/page";
import P_journal from "../journal/page";
import P_markets from "../market/page";
import P_stocks from "../explore/page";
import P_futures from "../futures/page";
import P_sports from "../sports/page";
import P_earnings from "../earnings/page";
import P_listings from "../ipo/page";
import P_news from "../news/page";
import P_mood from "../market-sentiment/page";
import P_companies from "../top-companies/page";
import P_value from "../value/page";
import P_compare from "../compare/page";
import P_results from "../strategy/page";
import P_history from "../history/page";
import P_intelligence from "../intelligence/page";
import P_ask from "../chat/page";
import P_alerts from "../notifications/page";
import P_guide from "../guide/page";
import P_settings from "../settings/page";

// Imported directly rather than through next/dynamic: these are App Router
// page modules, and dynamic-importing one asks the client bundler for a chunk
// it never emitted, which 500s and stops the whole screen hydrating.
const PANELS: Record<SectionId, React.ComponentType> = {
  overview: P_overview, signals: P_signals, options: P_options, practice: P_practice,
  journal: P_journal, markets: P_markets, stocks: P_stocks, futures: P_futures,
  sports: P_sports, earnings: P_earnings, listings: P_listings, news: P_news,
  mood: P_mood, companies: P_companies, value: P_value, compare: P_compare,
  results: P_results, history: P_history, intelligence: P_intelligence, ask: P_ask,
  alerts: P_alerts, guide: P_guide, settings: P_settings,
};

/** Open on a first visit: one section, so the screen is usable immediately. */
const DEFAULT_OPEN: SectionId[] = ["overview"];
const STORAGE_KEY = "traxora_workspace_open";

export default function WorkspacePage() {
  const [open, setOpen] = useState<Set<SectionId>>(() => new Set(DEFAULT_OPEN));
  // Everything ever opened. Kept built so reopening is instant and unchanged.
  const [built, setBuilt] = useState<Set<SectionId>>(() => new Set(DEFAULT_OPEN));
  const [query, setQuery] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const ids = (JSON.parse(saved) as string[]).filter(
        (id): id is SectionId => ALL_SECTIONS.some(s => s.id === id),
      );
      if (ids.length === 0) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOpen(new Set(ids));
       
      setBuilt(new Set(ids));
    } catch {
      // Private browsing, or something else wrote nonsense here. The default
      // arrangement is perfectly usable.
    }
  }, []);

  // The body is padded to the left to clear the fixed rail that every other
  // page has. This page has none, so that padding would leave an empty band
  // down the side of it. Taken off again on the way out, so the pages that do
  // have a rail still get their space.
  useEffect(() => {
    document.body.classList.add("no-rail");
    return () => document.body.classList.remove("no-rail");
  }, []);

  // "/" jumps to the filter, the way it does in every tool that has one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        || (el instanceof HTMLElement && el.isContentEditable);
      if (e.key === "/" && !typing) { e.preventDefault(); filterRef.current?.focus(); }
      if (e.key === "Escape" && el === filterRef.current) { setQuery(""); filterRef.current?.blur(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const remember = useCallback((ids: Set<SectionId>) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids])); } catch { /* nothing to do */ }
  }, []);

  const toggle = useCallback((id: SectionId) => {
    setOpen(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      remember(next);
      return next;
    });
    setBuilt(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, [remember]);

  const setAll = useCallback((wantOpen: boolean) => {
    const next = wantOpen ? new Set(ALL_SECTIONS.map(s => s.id)) : new Set<SectionId>();
    setOpen(next);
    if (wantOpen) setBuilt(next);
    remember(next);
  }, [remember]);

  const matches = useCallback((s: Section) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return s.label.toLowerCase().includes(q) || s.blurb.toLowerCase().includes(q);
  }, [query]);

  const found = useMemo(() => ALL_SECTIONS.filter(matches).length, [matches]);
  const openCount = open.size;

  return (
    <PaywallGuard>
      <div className="ws-root">
        <Topbar />

        <div className="ws-wrap">
          <header className="ws-head">
            <div>
              <h1 className="ws-title">Everything, here</h1>
              <p className="ws-sub">
                Every part of Traxora on one screen. Open what you need — it opens right here.
              </p>
            </div>

            <div className="ws-tools">
              <div className="ws-filter">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
                     fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" />
                </svg>
                <input
                  ref={filterRef}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Find a section…"
                  aria-label="Find a section"
                  spellCheck={false}
                />
                <kbd aria-hidden="true">/</kbd>
              </div>
              <button onClick={() => setAll(openCount === 0)} className="ws-ghost">
                {openCount === 0 ? "Open all" : "Close all"}
              </button>
            </div>
          </header>

          {query.trim() && (
            <p className="ws-count" role="status">
              {found === 0
                ? `Nothing matches “${query.trim()}”.`
                : `${found} section${found === 1 ? " matches" : "s match"} “${query.trim()}”.`}
            </p>
          )}

          {/* One wrapping row. A closed section is a tile and sits beside its
              neighbours; an open one is full width and takes its own line. Both
              are the same element, so nothing is ever remounted. */}
          <div className="workspace-panels ws-flow">
            {GROUPS.map(group => {
              const anyVisible = group.sections.some(matches);
              return (
                <div key={group.id} className="ws-contents" role="group" aria-label={group.label}>
                  <h2 className="ws-group-label" hidden={!anyVisible}><span>{group.label}</span></h2>

                  {group.sections.map(s => {
                    const isOpen = open.has(s.id);
                    const Panel = PANELS[s.id];
                    return (
                      <section
                        key={s.id}
                        className={`ws-item ${isOpen ? "is-open" : "is-closed"}`}
                        hidden={!matches(s)}
                        aria-label={s.label}
                      >
                        <button
                          onClick={() => toggle(s.id)}
                          aria-expanded={isOpen}
                          aria-controls={`block-${s.id}`}
                          className="ws-head-btn"
                        >
                          <span className="ws-ico">{SECTION_ICON[s.id]}</span>
                          <span className="ws-text">
                            <span className="ws-name">{s.label}</span>
                            <span className="ws-blurb">{s.blurb}</span>
                          </span>
                          <span className="ws-chev"><Chevron open={isOpen} /></span>
                        </button>

                        {built.has(s.id) && (
                          <div id={`block-${s.id}`} className="ws-body" hidden={!isOpen}>
                            <EmbeddedProvider>
                              <Panel />
                            </EmbeddedProvider>
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </PaywallGuard>
  );
}
