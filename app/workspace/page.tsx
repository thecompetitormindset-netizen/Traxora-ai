"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import PaywallGuard from "@/app/components/PaywallGuard";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";
import { EmbeddedProvider } from "../components/EmbeddedSection";
import { GROUPS, ALL_SECTIONS, SECTION_BY_ID, OVERLAYS, groupOf, type SectionId } from "./sections";

// Every section of the app on one screen, so using it is not a sequence of
// page loads.
//
// ── Why it is built this way ─────────────────────────────────────────────────
//
// Each section here is the SAME component that serves its own route. Nothing
// was forked or reimplemented: /dashboard and the Overview panel are one file,
// so a fix to one is a fix to both and they cannot drift apart. The pages draw
// their own sidebar and top bar when they are a page; inside this workspace
// they are told they are a panel and stand down, which is the whole of the
// change that made this possible.
//
// Panels are loaded when first opened and then kept mounted. Loading all
// twenty-three at once would fire every fetch in the app on first paint and
// take a long time to become usable. Unloading them on switch would be worse:
// a half-typed order, a scroll position and a chosen symbol would be thrown
// away every time you looked at something else. So a panel you have opened
// stays alive and hidden, and coming back to it is instant and unchanged.
//
// The section is kept in the URL so a reload returns to where you were, using
// replaceState rather than navigation — changing panels is not a page load,
// and should not add an entry to the back button for every glance.

// Imported directly rather than through next/dynamic. These are App Router
// page modules, and dynamic-importing one asks the client bundler for a chunk
// it never emitted: the request 500s and the whole workspace fails to
// hydrate. Static imports resolve through the normal module graph.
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


const DEFAULT: SectionId = "overview";
const STORAGE_KEY = "traxora_workspace_section";

function isSectionId(v: string | null): v is SectionId {
  return !!v && SECTION_BY_ID.has(v as SectionId);
}

export default function WorkspacePage() {
  const [active, setActive] = useState<SectionId>(DEFAULT);
  // Panels that have ever been opened, and so are mounted and kept alive.
  const [opened, setOpened] = useState<Set<SectionId>>(() => new Set([DEFAULT]));

  // Where we were last time. The URL wins over the remembered section, so a
  // shared link opens what it says rather than what this browser last viewed.
  useEffect(() => {
    let want: SectionId | null = null;
    const fromUrl = new URLSearchParams(window.location.search).get("s");
    if (isSectionId(fromUrl)) want = fromUrl;
    if (!want) {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (isSectionId(saved)) want = saved;
      } catch { /* private browsing; the default is fine */ }
    }
    if (want && want !== DEFAULT) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActive(want);
      setOpened(prev => new Set(prev).add(want!));
    }
  }, []);

  const open = useCallback((id: SectionId) => {
    setActive(id);
    setOpened(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* nothing to do */ }
    // Not a navigation: switching panels should not fill the back button.
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("s", id);
      window.history.replaceState(null, "", url.toString());
    } catch { /* nothing to do */ }
  }, []);

  const activeGroup = useMemo(() => groupOf(active) ?? GROUPS[0], [active]);
  const section = SECTION_BY_ID.get(active)!;

  return (
    <PaywallGuard>
      <div className="flex min-h-screen text-[#F1F5F9]">
        <Sidebar />
        {/* A div, not a main: the panel on screen brings its own main element,
            and a document may only expose one. Hidden panels are removed from
            the accessibility tree with `hidden`, so exactly one is ever
            exposed — the one being looked at. */}
        <div className="app-ambient min-w-0 flex-1 p-4 sm:p-6 xl:p-8 !pb-36">
          <Topbar />

          <div className="mx-auto w-full max-w-[1600px]">
            {/* Groups. Twenty-three tabs in one row is not easier than twenty-three
                pages; two levels keeps any section two clicks away at most. */}
            <nav aria-label="Section groups" className="mt-4 flex flex-wrap gap-2">
              {GROUPS.map(g => {
                const on = g.id === activeGroup.id;
                return (
                  <button
                    key={g.id}
                    onClick={() => open(g.sections[0].id)}
                    aria-current={on ? "true" : undefined}
                    className="rounded-full px-4 py-2 text-sm font-semibold transition"
                    style={on
                      ? { background: "var(--nav-active-bg)", color: "var(--accent)", boxShadow: "inset 0 0 0 1px var(--accent)" }
                      : { background: "var(--bg-elevated)", color: "var(--text-secondary)" }}
                  >
                    {g.label}
                  </button>
                );
              })}

              <span className="mx-1 hidden w-px self-stretch bg-white/10 sm:block" aria-hidden="true" />

              {/* These two are overlays everywhere in the app, so here too. */}
              {OVERLAYS.map(o => (
                <button
                  key={o.event}
                  onClick={() => window.dispatchEvent(new Event(o.event))}
                  title={o.hint}
                  className="rounded-full px-4 py-2 text-sm transition"
                  style={{ border: "1px solid var(--bg-elevated)", color: "var(--text-secondary)" }}
                >
                  {o.label}
                </button>
              ))}
            </nav>

            {/* Sections within the group. */}
            <nav aria-label="Sections" className="mt-3 flex gap-1 overflow-x-auto pb-1">
              {activeGroup.sections.map(s => {
                const on = s.id === active;
                return (
                  <button
                    key={s.id}
                    onClick={() => open(s.id)}
                    aria-current={on ? "page" : undefined}
                    className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition ${on ? "font-semibold" : ""}`}
                    style={on
                      ? { background: "var(--nav-active-bg)", color: "var(--accent)" }
                      : { color: "var(--text-secondary)" }}
                  >
                    {s.label}
                  </button>
                );
              })}
            </nav>

            <p className="mt-4 text-sm" style={{ color: "var(--text-secondary)" }}>
              {section.blurb}{" "}
              <a href={section.route} className="underline underline-offset-2">Open on its own</a>
            </p>

            {/* Every panel ever opened stays mounted. Hidden with the `hidden`
                attribute rather than unmounted, so a half-typed order or a
                scroll position survives looking at something else. */}
            <div className="workspace-panels mt-4">
              {ALL_SECTIONS.filter(s => opened.has(s.id)).map(s => {
                const Panel = PANELS[s.id];
                return (
                  <div key={s.id} hidden={s.id !== active} aria-hidden={s.id !== active}>
                    <EmbeddedProvider>
                      <Panel />
                    </EmbeddedProvider>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </PaywallGuard>
  );
}
