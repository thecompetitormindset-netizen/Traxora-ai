"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import PaywallGuard from "@/app/components/PaywallGuard";
import { AnswerView } from "./Answer";
import { ChatView } from "./Chat";
import Pulse from "./Pulse";
import type { Answer } from "./answer";
import * as build from "./build";

// Ask for anything; get an answer.
//
// There is no rail, no tabs and no menu. You type, and what comes back is an
// answer built for the question — a title, a sentence, a few figures and a
// short list — not the app's old page for that subject.
//
// ── Why this stopped embedding the existing pages ────────────────────────────
//
// It used to mount the real page for whatever you asked about. That was tidy
// engineering: one file served both the route and the answer, so nothing could
// drift. But it meant asking a question gave you the same dense screen you
// were trying to get away from, which defeated the point of asking.
//
// So answers are built from the data instead, and every one is drawn the same
// way. There is one thing to learn to read rather than twenty-three.
//
// ── Answers and tools ────────────────────────────────────────────────────────
//
// Not everything is a question. A journal, an order ticket and a settings page
// are things you USE, and flattening them into a read-only card would make
// them worse. Those open their real interface, and the list says plainly which
// is which rather than pretending a summary is the same thing.

type AnswerIntent = { kind: "answer"; id: string; label: string; blurb: string; run: () => Promise<Answer> };
type ToolIntent   = { kind: "tool";   id: string; label: string; blurb: string; href: string };
type Intent = AnswerIntent | ToolIntent;

const INTENTS: Intent[] = [
  { kind: "answer", id: "undervalued", label: "undervalued", blurb: "Companies cheap against their own audited filings", run: () => build.undervalued() },
  { kind: "answer", id: "market",      label: "the market",  blurb: "Where the big indexes stand",                       run: () => build.market() },
  { kind: "answer", id: "news",        label: "news",        blurb: "What is being written, and about what",             run: () => build.news() },
  { kind: "answer", id: "me",          label: "how am i doing", blurb: "Your own trading, told straight",                 run: () => build.howAmIDoing() },
  { kind: "answer", id: "proof",       label: "do the signals work", blurb: "This app's own picks, graded against what happened", run: () => build.doTheSignalsWork() },

  { kind: "tool", id: "practice", label: "practice trading", blurb: "Trade with fake money",            href: "/paper" },
  { kind: "tool", id: "journal",  label: "journal",          blurb: "What you did, and why",            href: "/journal" },
  { kind: "tool", id: "options",  label: "options",          blurb: "Chains and what a contract costs", href: "/options" },
  { kind: "tool", id: "compare",  label: "compare",          blurb: "Two companies side by side",       href: "/compare" },
  { kind: "tool", id: "results",  label: "results",          blurb: "How the signals actually did",     href: "/strategy" },
  { kind: "tool", id: "history",  label: "history",          blurb: "Everything this app has said",     href: "/history" },
  { kind: "tool", id: "sports",   label: "sports",           blurb: "Games, lineups and the line",      href: "/sports" },
  { kind: "tool", id: "alerts",   label: "alerts",           blurb: "What you asked to be told about",  href: "/notifications" },
  { kind: "tool", id: "settings", label: "settings",         blurb: "Keys, preferences, your account",  href: "/settings" },
  { kind: "tool", id: "guide",    label: "guide",            blurb: "How each part of this works",      href: "/guide" },
];

type SymbolHit = { symbol: string; name: string; type: string };

/** The three things one line of type can mean. */
type Choice =
  | { kind: "intent"; intent: Intent }
  | { kind: "symbol"; hit: SymbolHit }
  | { kind: "ask"; text: string };

const COULD_BE_SYMBOL = /^[A-Za-z0-9.-]{1,12}$/;

/**
 * Change the page's shape as one movement rather than a jump.
 *
 * Asking the first question moves the line from the middle of the screen to
 * the top (or, in a conversation, to the foot). That used to happen in a
 * single frame, so the text you had just typed vanished from under your eyes
 * and reappeared somewhere else. Where the browser can, the line now glides
 * to its new place and the rest of the screen cross-fades. Where it cannot,
 * or the reader has asked for less motion, the change is instant as before.
 */
function morph(update: () => void): Promise<void> {
  const doc = typeof document === "undefined" ? null
    : document as Document & {
        startViewTransition?: (cb: () => void) => { updateCallbackDone: Promise<void> };
      };
  const still = typeof window !== "undefined"
    && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!doc?.startViewTransition || still) { update(); return Promise.resolve(); }
  // Resolves once the new state is on screen, so whoever called this can
  // start fetching knowing the screen has already changed. Without that, a
  // fast answer could land before the change and be cleared by it.
  return doc.startViewTransition(() => flushSync(update)).updateCallbackDone.catch(() => undefined);
}

function subsequence(text: string, q: string): boolean {
  let i = 0;
  for (const ch of text) { if (ch === q[i]) i++; if (i === q.length) return true; }
  return i === q.length;
}

/** Rank the things you can name, best first. */
export function rankIntents(list: Intent[], raw: string): Intent[] {
  const q = raw.trim().toLowerCase();
  if (!q) return [];
  const scored: { i: Intent; s: number }[] = [];
  for (const i of list) {
    const name = i.label.toLowerCase(), blurb = i.blurb.toLowerCase();
    let s = -1;
    if (name.startsWith(q)) s = 0;
    else if (name.includes(q)) s = 1;
    else if (subsequence(name, q)) s = 2;
    else if (blurb.includes(q)) s = 3;
    if (s >= 0) scored.push({ i, s });
  }
  return scored.sort((a, b) => a.s - b.s || a.i.label.localeCompare(b.i.label)).map(x => x.i);
}

export default function SpotlightPage() {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [symbols, setSymbols] = useState<SymbolHit[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  /** What has been asked and answered, so a follow-up has context. */
  const [talk, setTalk] = useState<build.Turn[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  useEffect(() => {
    document.body.classList.add("no-rail");
    return () => document.body.classList.remove("no-rail");
  }, []);

  const intentHits = useMemo(() => rankIntents(INTENTS, query), [query]);

  const choices = useMemo<Choice[]>(() => {
    const q = query.trim();
    if (!q) return [];
    const found: Choice[] = [
      ...intentHits.slice(0, 5).map(i => ({ kind: "intent" as const, intent: i })),
      ...symbols.slice(0, 5).map(h => ({ kind: "symbol" as const, hit: h })),
    ];
    const askIt: Choice = { kind: "ask", text: q };
    if (found.length === 0) return [askIt];

    // Something here is called almost exactly this.
    //
    // "more than one word" was the whole test for whether text is a question,
    // which sent "do the signals work" to the model even though an answer
    // built for that question was sitting right there. A name that starts
    // with, or plainly contains, what was typed wins regardless of how many
    // words it has.
    const named = intentHits[0];
    const label = named?.label.toLowerCase() ?? "";
    const q2 = q.toLowerCase();
    const namedPlainly = Boolean(named) && (label.startsWith(q2) || label.includes(q2) || q2.includes(label));

    const reads = /\s/.test(q) || q.endsWith("?") || q.length > 14;
    return reads && !namedPlainly ? [askIt, ...found] : [...found, askIt];
  }, [query, intentHits, symbols]);

  // Companies, debounced, and only for text that could be a ticker.
  useEffect(() => {
    const q = query.trim();
    if (!q || !COULD_BE_SYMBOL.test(q)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clears the list when the text stops looking like a ticker
      setSymbols([]);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const data: unknown = await res.json();
        if (live) setSymbols(Array.isArray(data) ? (data as SymbolHit[]).filter(d => d?.symbol).slice(0, 5) : []);
      } catch { if (live) setSymbols([]); }
    }, 280);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  /**
   * Run a builder and show what it returns.
   *
   * `keep` is for a conversation: the thread is already on screen and must
   * stay there while the next reply is fetched. Everything else replaces the
   * screen, so clearing first is right — a stale answer under a spinner
   * reads as the answer to the question you just asked.
   */
  const show = useCallback(async (
    make: () => Promise<Answer>,
    keep = false,
    before?: () => void,
    animate = false,
  ) => {
    const start = () => { before?.(); setBusy(true); if (!keep) setAnswer(null); };
    if (animate) await morph(start); else start();
    try { setAnswer(await make()); }
    catch (e) { setAnswer({ title: "That did not work", failure: (e as Error).message }); }
    finally { setBusy(false); }
  }, []);

  const choose = useCallback((c: Choice) => {
    // Whether this changes the page's shape: the first answer moves the line
    // to the top, and the first question of a conversation moves it to the
    // foot. Later answers replace what is under the line and need no
    // movement.
    const reshapes = !(answer || busy) || (c.kind === "ask" && talk.length === 0);
    const clear = () => { setQuery(""); setCursor(0); };

    if (c.kind === "ask") {
      // The history the builder needs is the thread BEFORE this question; it
      // appends the new one itself. Captured first, because the next line
      // puts the question on screen straight away.
      const prior = talk;
      // Your own message appears the moment you send it, and the exchange
      // above it stays where it was. Waiting for the reply to arrive before
      // showing either is what made asking a follow-up feel like starting
      // over.
      const send = () => { clear(); setTalk([...prior, { role: "user", content: c.text }]); };
      void show(async () => {
        const a = await build.question(c.text, prior);
        // Replace the optimistic thread with the one the answer came back
        // with, so the next question carries exactly what is on screen.
        if (a.conversation && !a.failure) setTalk(a.conversation.slice(-12));
        return a;
      }, true, send, reshapes);
      return;
    }
    if (c.kind === "symbol") { void show(() => build.company(c.hit.symbol, c.hit.name), false, clear, reshapes); return; }
    // A tool opens its own page. In the app, not as a full reload: the page
    // used to go blank and rebuild everything, fonts and all, on every tap.
    if (c.intent.kind === "tool") { router.push(c.intent.href); return; }
    const run = c.intent.run;
    void show(() => run(), false, clear, reshapes);
  }, [show, talk, answer, busy, router]);

  const back = useCallback(() => {
    void morph(() => {
      setAnswer(null);
      setQuery("");
      setCursor(0);
      setTalk([]);
    });
  }, []);

  // Typing anywhere searches — except where the keystroke belongs to a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const inField = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        || (el instanceof HTMLElement && el.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); inputRef.current?.focus(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        // Clear what is typed first; only then put the answer away. Escape
        // used to close the asking line over a half-written question.
        if (query) setQuery("");
        else if (answer) back();
        return;
      }
      if (inField && el !== inputRef.current) return;

      // Typing anywhere puts the caret back in the line rather than being
      // thrown away. The line is always on screen, so nothing has to open.
      if (el !== inputRef.current) {
        const printable = e.key.length === 1 && e.key !== " ";
        if (printable) { e.preventDefault(); inputRef.current?.focus(); setQuery(q => q + e.key); setCursor(0); }
        else if (e.key === "Backspace") { e.preventDefault(); inputRef.current?.focus(); setQuery(q => q.slice(0, -1)); }
        else if (e.key === "Enter") { e.preventDefault(); const p = choices[cursor]; if (p) choose(p); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(c + 1, choices.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [answer, back, choices, cursor, choose, query]);

  // Focused once on arrival. Refocusing on every change was re-asserting the
  // caret mid-word, which on a phone fights the on-screen keyboard.
  useEffect(() => { inputRef.current?.focus(); }, []);

  const onFieldKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => Math.min(c + 1, choices.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); const p = choices[cursor]; if (p) choose(p); }
  };



  return (
    <PaywallGuard>
      {/* One layout, always.
          The line used to be an overlay that appeared over an answer and
          vanished again, so asking something made the screen you were reading
          disappear — and a tap anywhere summoned it whether you meant it or
          not. It is simply the top of the page now: always there, never in
          front of anything, and never taking the answer away while you are
          still reading it. */}
      <div className={`sl-root ${answer || busy ? "has-answer" : ""} ${talk.length ? "is-chat" : ""}`}>
        <Pulse />
        <header className="sl-ask">
          {!answer && !busy && <p className="sl-brand">traxora</p>}
          {/* Out of an answer by a tap, not only by Escape. A phone has no
              Escape key, so an answer used to be a place you could not leave
              except by reloading the page. */}
          <div className="sl-bar">
            {(answer || busy) && (
              <button type="button" className="sl-home" onClick={back} aria-label="Back to the start">
                <span aria-hidden="true">←</span>
                <span className="sl-home-word">Home</span>
              </button>
            )}
            <input
              ref={inputRef} className="sl-field" value={query}
              onChange={e => { setQuery(e.target.value); setCursor(0); }}
              onKeyDown={onFieldKey}
              placeholder="ask anything…"
              aria-label="Ask anything"
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              enterKeyHint="search" inputMode="search" type="search"
            />
          </div>

          {query.trim() ? (
            <div className="sl-results" role="listbox" aria-label="Answers">
              {choices.map((c, i) => (
                <button
                  key={c.kind === "intent" ? c.intent.id : c.kind === "symbol" ? `s-${c.hit.symbol}` : "ask"}
                  role="option" aria-selected={i === cursor} data-active={i === cursor}
                  className="sl-hit" onMouseEnter={() => setCursor(i)} onClick={() => choose(c)}
                >
                  <span>
                    <span className="sl-hit-name">
                      {c.kind === "intent" ? c.intent.label : c.kind === "symbol" ? c.hit.symbol : `Ask: ${c.text}`}
                    </span>
                    <span className="sl-hit-blurb">
                      {c.kind === "intent" ? c.intent.blurb
                        : c.kind === "symbol" ? c.hit.name
                        : talk.length ? "Carries on from what you just asked" : "Answered here"}
                    </span>
                  </span>
                  {c.kind === "symbol" && <span className="sl-hit-tag">{c.hit.type}</span>}
                  {c.kind === "ask" && <span className="sl-hit-tag">{talk.length ? "follow up" : "answer this"}</span>}
                  {c.kind === "intent" && c.intent.kind === "tool" && <span className="sl-hit-tag">opens a tool</span>}
                  <span className="sl-hit-key">enter</span>
                </button>
              ))}
            </div>
          ) : !answer && !busy ? (
            // What you can ask and what you can open, as two groups of cards a
            // thumb can hit. They were a single line of small grey words, which
            // read as a footnote rather than as the way into the app.
            <div className="sl-names">
              {([["answer", "Ask about"], ["tool", "Open a tool"]] as const).map(([kind, heading]) => (
                <section key={kind} className="sl-group" aria-label={heading}>
                  <h2 className="sl-group-head">{heading}</h2>
                  <div className="sl-cards">
                    {INTENTS.filter(i => (kind === "tool") === (i.kind === "tool")).map(i => (
                      <button
                        key={i.id} type="button" className="sl-name sl-card"
                        onClick={() => choose({ kind: "intent", intent: i })}
                        // A tool's page is fetched while the pointer is on its name,
                        // so the tap lands on something already loaded.
                        onPointerEnter={i.kind === "tool" ? () => router.prefetch(i.href) : undefined}
                      >
                        <span className="sl-card-name">{i.label}</span>
                        <span className="sl-card-blurb">{i.blurb}</span>
                        <span className="sl-card-go" aria-hidden="true">→</span>
                      </button>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : null}
        </header>

        {talk.length > 0 ? (
          <div className="sl-stage">
            <ChatView
              turns={talk}
              busy={busy}
              note={answer?.note}
              failure={answer?.failure}
            />
          </div>
        ) : (answer || busy) && (
          <div className="sl-stage">
            <AnswerView answer={answer} busy={busy} />
          </div>
        )}
      </div>
    </PaywallGuard>
  );
}
