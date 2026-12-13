"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import PaywallGuard from "@/app/components/PaywallGuard";
import { scopedKey } from "../lib/userState";
import { EmbeddedProvider } from "../components/EmbeddedSection";
import { ALL_SECTIONS, type Section, type SectionId } from "./sections";

// The whole app behind one line of type.
//
// There is no rail, no tabs, no tiles and no menu. Either a section fills the
// screen or the screen is empty and waiting for you. Everything is reached by
// typing, so the interface is a caret and the names of things.
//
// ── How it behaves ───────────────────────────────────────────────────────────
//
// Empty, it shows a caret and — quietly, in small grey type — the names of
// everything you could ask for. That is the only concession to discovery, and
// it is deliberately not a menu: those names are what you can type, shown so
// that nobody has to guess.
//
// Typing anywhere starts a search. Enter opens the best match, which fills the
// screen. Typing again, over a section, lifts the search back over it without
// leaving: the section stays exactly as it was underneath. Escape backs out one
// step — out of the search, then out of the section.
//
// ── Two things that make this work rather than merely look good ──────────────
//
// A section never unmounts. Every one you have opened stays built and hidden,
// so switching away and back costs nothing and keeps a half-typed order, a
// chosen symbol and a scroll position. Panels are built on first use, because
// building twenty-three at once would fire every request in the app.
//
// Typing is only captured when it would otherwise be thrown away. The sections
// are full of inputs — an order ticket, a chat box, a search field — and
// stealing keystrokes from them would make the app unusable. So a keypress
// only opens the search when focus is not already in something that takes
// text, and Cmd/Ctrl-K always works regardless.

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
// it never emitted, which 500s and stops the screen hydrating.
const PANELS: Record<SectionId, React.ComponentType> = {
  overview: P_overview, signals: P_signals, options: P_options, practice: P_practice,
  journal: P_journal, markets: P_markets, stocks: P_stocks, futures: P_futures,
  sports: P_sports, earnings: P_earnings, listings: P_listings, news: P_news,
  mood: P_mood, companies: P_companies, value: P_value, compare: P_compare,
  results: P_results, history: P_history, intelligence: P_intelligence, ask: P_ask,
  alerts: P_alerts, guide: P_guide, settings: P_settings,
};

const STORAGE_KEY = "traxora_spotlight_last";

/**
 * Rank sections against what has been typed.
 *
 * A match on the start of the name beats a match inside it, which beats a
 * match in the description — so "ma" offers Market before Practice, and two
 * letters usually land on the right thing. Letters must appear in order but
 * need not be adjacent, so "unv" still finds Undervalued.
 */
export function rank(sections: Section[], raw: string): Section[] {
  const q = raw.trim().toLowerCase();
  if (!q) return [];

  const scored: Array<{ s: Section; score: number }> = [];
  for (const s of sections) {
    const name = s.label.toLowerCase();
    const blurb = s.blurb.toLowerCase();

    let score = -1;
    if (name.startsWith(q)) score = 0;
    else if (name.includes(q)) score = 1;
    else if (subsequence(name, q)) score = 2;
    else if (blurb.includes(q)) score = 3;

    if (score >= 0) scored.push({ s, score });
  }

  return scored
    .sort((a, b) => a.score - b.score || a.s.label.localeCompare(b.s.label))
    .map(x => x.s);
}

/** Do the letters of `q` appear in `text`, in order? */
function subsequence(text: string, q: string): boolean {
  let i = 0;
  for (const ch of text) {
    if (ch === q[i]) i++;
    if (i === q.length) return true;
  }
  return i === q.length;
}

/**
 * A company or coin, as /api/search returns it.
 *
 * The same endpoint the old top bar used, so one query serves both and a
 * symbol found here is the symbol every other part of the app would have
 * found.
 */
type SymbolHit = { symbol: string; name: string; type: string; exchange?: string };

/** The three things one line of type can mean. */
type Choice =
  | { kind: "section"; section: Section }
  | { kind: "symbol"; hit: SymbolHit }
  | { kind: "ask"; text: string };

/** Looks enough like a ticker to be worth asking the server about. */
const COULD_BE_SYMBOL = /^[A-Za-z0-9.\-]{1,12}$/;

export default function SpotlightPage() {
  /** The section filling the screen, or null for the void. */
  const [active, setActive] = useState<SectionId | null>(null);
  /** Everything ever opened. Kept mounted so returning costs nothing. */
  const [built, setBuilt] = useState<Set<SectionId>>(() => new Set());
  /** Whether the search is up. In the void it always is. */
  const [searching, setSearching] = useState(true);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  /** Companies and coins matching what has been typed. */
  const [symbols, setSymbols] = useState<SymbolHit[]>([]);
  const [lookingUp, setLookingUp] = useState(false);
  /** Set when the company lookup failed, as opposed to finding nothing. */
  const [lookupFailed, setLookupFailed] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const sectionHits = useMemo(() => rank(ALL_SECTIONS, query), [query]);
  const showing = query.trim().length > 0;

  /**
   * What the line can do, in the order it offers them.
   *
   * Three kinds of answer share one input: a section, a company, or a
   * question. Sections are a closed set of twenty-three words you already
   * know and a ticker is a guess at a database, so the certain answers come
   * above the speculative ones.
   *
   * A question goes first when the text reads like one — more than a word, or
   * ending in a question mark. "practice" opens Practice; "how much should I
   * risk on one trade?" asks. That single rule is what lets one line mean
   * both without the reader having to learn a syntax.
   */
  const choices = useMemo(() => {
    const q = query.trim();
    if (!q) return [];

    const ask = { kind: "ask" as const, text: q };
    const found = [
      ...sectionHits.slice(0, 5).map(s => ({ kind: "section" as const, section: s })),
      ...symbols.slice(0, 5).map(h => ({ kind: "symbol" as const, hit: h })),
    ];

    const readsLikeAQuestion = /\s/.test(q) || q.endsWith("?") || q.length > 14;
    // With nothing else to offer, asking is the only sensible answer.
    if (found.length === 0 || readsLikeAQuestion) return [ask, ...found];
    return [...found, ask];
  }, [query, sectionHits, symbols]);

  // The body is padded to the left to clear the rail every other page has.
  // There is no rail here, so that padding would leave an empty band.
  useEffect(() => {
    document.body.classList.add("no-rail");
    return () => document.body.classList.remove("no-rail");
  }, []);

  // Come back to what you were last looking at.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && ALL_SECTIONS.some(s => s.id === saved)) {
        const id = saved as SectionId;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setActive(id);
         
        setBuilt(new Set([id]));
         
        setSearching(false);
      }
    } catch {
      // Private browsing. The void is a perfectly good place to start.
    }
  }, []);

  const open = useCallback((id: SectionId) => {
    setActive(id);
    setBuilt(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
    setSearching(false);
    setQuery("");
    setCursor(0);
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* nothing to do */ }
  }, []);

  // Ask the server what companies and coins match, debounced so a word typed
  // at speed costs one request rather than one per letter.
  useEffect(() => {
    const q = query.trim();
    if (!q || !COULD_BE_SYMBOL.test(q)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the symbol list when the query stops looking like a ticker
      setSymbols([]);
       
      setLookingUp(false);
      return;
    }
    let live = true;
    setLookingUp(true);
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const data: unknown = await res.json();
        if (!live) return;
        if (Array.isArray(data)) {
          setSymbols((data as SymbolHit[]).filter(d => d?.symbol));
          setLookupFailed(null);
        } else {
          // Could not ask, which is not the same as nothing being there. The
          // sections stay on screen regardless — a company lookup failing is
          // no reason to stop offering the twenty-three things that exist.
          setSymbols([]);
          const detail = (data as { detail?: string })?.detail;
          setLookupFailed(detail ?? "Companies could not be looked up just now.");
        }
      } catch {
        if (live) { setSymbols([]); setLookupFailed("Companies could not be looked up just now."); }
      } finally {
        if (live) setLookingUp(false);
      }
    }, 280);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);

  /**
   * Open a company in Signals, without leaving this screen.
   *
   * The Signals panel reads its symbol from the URL and reacts when it
   * changes, so replacing the query is enough: no navigation, nothing
   * remounts, and the panel simply changes what it is about.
   */
  const openSymbol = useCallback((symbol: string) => {
    try {
      const key = scopedKey("recent_symbols");
      const prev: string[] = JSON.parse(localStorage.getItem(key) ?? "[]");
      localStorage.setItem(key, JSON.stringify([symbol, ...prev.filter(s => s !== symbol)].slice(0, 8)));
    } catch { /* the lookup still works without a history */ }

    router.replace(`/workspace?symbol=${encodeURIComponent(symbol)}`, { scroll: false });
    open("signals");
  }, [router, open]);

  /**
   * Ask a question, without leaving the screen.
   *
   * The same trick as a symbol: the question goes into the URL and the Ask AI
   * panel reads it and sends it. `asked` is a timestamp so that asking the
   * same question twice is two askings — without it the URL would not change
   * and the second one would do nothing.
   */
  const openQuestion = useCallback((text: string) => {
    router.replace(
      `/workspace?ask=${encodeURIComponent(text)}&asked=${Date.now()}`,
      { scroll: false },
    );
    open("ask");
  }, [router, open]);

  const choose = useCallback((c: Choice) => {
    if (c.kind === "section") open(c.section.id);
    else if (c.kind === "symbol") openSymbol(c.hit.symbol);
    else openQuestion(c.text);
  }, [open, openSymbol, openQuestion]);

  const toVoid = useCallback(() => {
    setActive(null);
    setSearching(true);
    setQuery("");
    setCursor(0);
    try { localStorage.removeItem(STORAGE_KEY); } catch { /* nothing to do */ }
  }, []);

  // Typing anywhere starts a search — but only where the keystroke would
  // otherwise be thrown away. Sections are full of inputs, and stealing
  // characters from an order ticket would make the app unusable.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const inField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        || el instanceof HTMLSelectElement
        || (el instanceof HTMLElement && el.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "Escape") {
        if (searching && active) { setSearching(false); setQuery(""); }
        else if (active) toVoid();
        else setQuery("");
        return;
      }

      // Already typing into something real: leave it alone.
      if (inField && el !== inputRef.current) return;

      const printable = e.key.length === 1 && e.key !== " ";

      if (!searching && printable) {
        e.preventDefault();
        setSearching(true);
        setQuery(e.key);
        setCursor(0);
        return;
      }

      // The search is up but the caret is not in the field — because a click
      // landed on empty space, which is the most natural thing in the world to
      // do on a screen made of empty space. Without this the next keystroke
      // goes nowhere and the app looks broken.
      if (searching && el !== inputRef.current) {
        if (printable) {
          e.preventDefault();
          inputRef.current?.focus();
          setQuery(q => q + e.key);
          setCursor(0);
        } else if (e.key === "Backspace") {
          e.preventDefault();
          inputRef.current?.focus();
          setQuery(q => q.slice(0, -1));
          setCursor(0);
        } else if (e.key === "Enter") {
          e.preventDefault();
          const pick = choices[cursor];
          if (pick) choose(pick);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          setCursor(c => Math.min(c + 1, choices.length - 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setCursor(c => Math.max(c - 1, 0));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searching, active, toVoid, choices, cursor, choose]);

  // Keep the (invisible) field focused whenever the search is up, so every
  // keystroke lands somewhere real rather than being simulated.
  useEffect(() => {
    if (searching) inputRef.current?.focus();
  }, [searching, query]);

  const onFieldKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(c + 1, choices.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const pick = choices[cursor];
      if (pick) choose(pick);
    }
  };

  const search = (
    <>
      <div className="sl-caret-line">
        <span className={`sl-typed ${query ? "" : "is-empty"}`}>
          {query || "start typing…"}
        </span>
        <span className="sl-caret" aria-hidden="true" />
      </div>

      <input
        ref={inputRef}
        className="sl-input"
        value={query}
        onChange={e => { setQuery(e.target.value); setCursor(0); }}
        onKeyDown={onFieldKey}
        aria-label="Type the name of any part of Traxora"
        autoComplete="off"
        spellCheck={false}
      />

      {showing ? (
        <div className="sl-results" role="listbox" aria-label="Matches">
          {choices.length === 0 ? (
            <p className="sl-none">{lookingUp ? "Looking…" : "Type anything."}</p>
          ) : choices.map((c, i) => (
            <button
              key={c.kind === "section" ? c.section.id : c.kind === "symbol" ? `sym-${c.hit.symbol}` : "ask"}
              role="option"
              aria-selected={i === cursor}
              data-active={i === cursor}
              className="sl-hit"
              onMouseEnter={() => setCursor(i)}
              onClick={() => choose(c)}
            >
              <span>
                <span className="sl-hit-name">
                  {c.kind === "section" ? c.section.label
                    : c.kind === "symbol" ? c.hit.symbol
                    : `Ask: ${c.text}`}
                </span>
                <span className="sl-hit-blurb">
                  {c.kind === "section" ? c.section.blurb
                    : c.kind === "symbol" ? c.hit.name
                    : "Put the question to Ask AI and get an answer here."}
                </span>
              </span>
              {c.kind === "symbol" && <span className="sl-hit-tag">{c.hit.type}</span>}
              {c.kind === "ask" && <span className="sl-hit-tag">ask ai</span>}
              <span className="sl-hit-key">enter</span>
            </button>
          ))}
          {lookingUp && choices.length > 0 && <p className="sl-looking">looking for companies…</p>}
          {!lookingUp && lookupFailed && choices.length > 0 && (
            <p className="sl-looking">{lookupFailed}</p>
          )}
        </div>
      ) : (
        // Not a menu: these are the words you can type, shown so nobody has
        // to guess what exists.
        <div className="sl-names">
          {ALL_SECTIONS.map(s => (
            <button key={s.id} className="sl-name" onClick={() => open(s.id)}>
              {s.label.toLowerCase()}
            </button>
          ))}
        </div>
      )}
    </>
  );

  const activeSection = active ? ALL_SECTIONS.find(s => s.id === active) : null;

  return (
    <PaywallGuard>
      <div className="sl-root">
        {active === null ? (
          <div className="sl-void">
            {/* The first thing anyone sees. One word of identity and one line
                saying what the screen is for — then the caret, which is the
                whole interface. */}
            <p className="sl-brand">traxora</p>
            <p className="sl-promise">
              ask anything · find anything · one line
            </p>
            {search}
          </div>
        ) : (
          <>
            {/* Every section ever opened stays mounted; only one is shown. A
                remount would lose whatever was typed or chosen inside it. */}
            <div className="sl-stage workspace-panels">
              {ALL_SECTIONS.filter(s => built.has(s.id)).map(s => {
                const Panel = PANELS[s.id];
                return (
                  <div key={s.id} className="sl-pane" hidden={s.id !== active}>
                    <EmbeddedProvider>
                      <Panel />
                    </EmbeddedProvider>
                  </div>
                );
              })}
            </div>

            <div className="sl-tag">
              <span><b>{activeSection?.label}</b></span>
              <button onClick={() => setSearching(true)}>switch</button>
              <button onClick={toVoid}>close</button>
            </div>

            {searching && (
              <div className="sl-overlay" role="dialog" aria-modal="true" aria-label="Find a section">
                {search}
              </div>
            )}
          </>
        )}

        <p className="sl-hint">
          {active === null
            ? <>type a name · <kbd>↑</kbd> <kbd>↓</kbd> to choose · <kbd>enter</kbd> to open</>
            : <>type to switch · <kbd>esc</kbd> to go back</>}
        </p>
      </div>
    </PaywallGuard>
  );
}
