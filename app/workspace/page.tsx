"use client";

import { useCallback, useEffect, useState } from "react";
import PaywallGuard from "@/app/components/PaywallGuard";
import Topbar from "../components/Topbar";
import { EmbeddedProvider } from "../components/EmbeddedSection";
import { GROUPS, ALL_SECTIONS, type SectionId } from "./sections";

// One screen that does everything.
//
// No rail, no tabs, no groups to pick between. Every section of the app is a
// block on this page, in order, and opening one opens it where it sits. There
// is nowhere to navigate to because there is nowhere else.
//
// ── Why it is built this way ─────────────────────────────────────────────────
//
// Each block is the SAME component that serves its own route. Nothing was
// forked or reimplemented: /dashboard and the Overview block are one file, so
// a fix to one is a fix to both and they cannot drift apart. A page draws its
// own rail and top bar when it is a page; here it is told it is a panel and
// draws neither.
//
// Blocks are built when first opened, and kept after that. Building all
// twenty-three at once would fire every request in the app before the screen
// could be used at all — the heaviest pages here each load market data on
// mount. Tearing one down on collapse would be worse: a half-typed order, a
// chosen symbol and a scroll position would be thrown away every time
// something was folded up. So a block you have opened stays built, and folding
// it away and back costs nothing.
//
// Which blocks are open is remembered, so the screen you arranged is the
// screen you come back to.

// Imported directly rather than through next/dynamic. These are App Router
// page modules, and dynamic-importing one asks the client bundler for a chunk
// it never emitted: the request 500s and the whole screen fails to hydrate.
// Static imports resolve through the normal module graph.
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

const PANELS: Record<SectionId, React.ComponentType> = {
  overview:     P_overview,
  signals:      P_signals,
  options:      P_options,
  practice:     P_practice,
  journal:      P_journal,
  markets:      P_markets,
  stocks:       P_stocks,
  futures:      P_futures,
  sports:       P_sports,
  earnings:     P_earnings,
  listings:     P_listings,
  news:         P_news,
  mood:         P_mood,
  companies:    P_companies,
  value:        P_value,
  compare:      P_compare,
  results:      P_results,
  history:      P_history,
  intelligence: P_intelligence,
  ask:          P_ask,
  alerts:       P_alerts,
  guide:        P_guide,
  settings:     P_settings,
};

/**
 * What is open when you have never been here before.
 *
 * Only the first one. Every other block is a heading you can see and open, and
 * opening all of them on arrival would mean waiting for the whole app to load
 * before using any of it.
 */
const DEFAULT_OPEN: SectionId[] = ["overview"];

const STORAGE_KEY = "traxora_workspace_open";

export default function WorkspacePage() {
  const [open, setOpen] = useState<Set<SectionId>>(() => new Set(DEFAULT_OPEN));
  // Everything ever opened, which stays built so reopening is instant.
  const [built, setBuilt] = useState<Set<SectionId>>(() => new Set(DEFAULT_OPEN));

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
    if (!wantOpen) {
      const none = new Set<SectionId>();
      setOpen(none);
      remember(none);
      return;
    }
    const all = new Set(ALL_SECTIONS.map(s => s.id));
    setOpen(all);
    setBuilt(all);
    remember(all);
  }, [remember]);

  return (
    <PaywallGuard>
      {/* No rail. The page is the whole app, and there is nothing to navigate
          to, so there is nothing to navigate with. */}
      <div className="app-ambient min-h-screen p-4 sm:p-6 xl:p-8 !pb-36">
        <Topbar />

        <div className="mx-auto w-full max-w-[1600px]">
          <div className="mt-4 mb-2 flex items-center justify-end gap-2 text-sm">
            <button
              onClick={() => setAll(true)}
              className="rounded-lg px-3 py-1.5 transition"
              style={{ background: "var(--bg-elevated)", color: "var(--text-secondary)" }}
            >
              Open everything
            </button>
            <button
              onClick={() => setAll(false)}
              className="rounded-lg px-3 py-1.5 transition"
              style={{ background: "var(--bg-elevated)", color: "var(--text-secondary)" }}
            >
              Fold it all away
            </button>
          </div>

          <div className="workspace-panels space-y-2">
            {GROUPS.map(group => (
              <section key={group.id} aria-label={group.label}>
                {/* A caption, not a control. It tells you where you are on the
                    page; it is not another thing to click through. */}
                <h2
                  className="mt-6 mb-2 px-1 text-xs font-semibold uppercase tracking-[0.12em]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {group.label}
                </h2>

                {group.sections.map(s => {
                  const isOpen = open.has(s.id);
                  const Panel = PANELS[s.id];
                  return (
                    <div
                      key={s.id}
                      className="mb-2 overflow-hidden rounded-xl"
                      style={{ border: "1px solid var(--mx-line, rgba(127,127,127,0.18))" }}
                    >
                      <button
                        onClick={() => toggle(s.id)}
                        aria-expanded={isOpen}
                        aria-controls={`block-${s.id}`}
                        className="flex w-full items-center gap-3 px-4 py-3 text-left transition"
                        style={{ background: isOpen ? "var(--nav-active-bg)" : "transparent" }}
                      >
                        <span
                          aria-hidden="true"
                          className="shrink-0 text-xs transition-transform"
                          style={{
                            color: "var(--text-secondary)",
                            transform: isOpen ? "rotate(90deg)" : "none",
                          }}
                        >
                          ▶
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold" style={isOpen ? { color: "var(--accent)" } : undefined}>
                            {s.label}
                          </span>
                          <span className="block text-sm" style={{ color: "var(--text-secondary)" }}>
                            {s.blurb}
                          </span>
                        </span>
                      </button>

                      {/* Built on first open and kept afterwards, so folding
                          away never costs you what you had typed or chosen. */}
                      {built.has(s.id) && (
                        <div id={`block-${s.id}`} hidden={!isOpen} className="px-2 pb-4 sm:px-4">
                          <EmbeddedProvider>
                            <Panel />
                          </EmbeddedProvider>
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        </div>
      </div>
    </PaywallGuard>
  );
}
