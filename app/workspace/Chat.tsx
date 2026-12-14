"use client";

import { useEffect, useRef } from "react";
import type { Turn } from "./answer";

/**
 * The thread, drawn the way a conversation is drawn.
 *
 * Asking a follow-up used to blank the screen: the question went off to be
 * answered, the whole exchange was replaced by a loading skeleton, and what
 * you had just read came back only when the next answer did. That is a search
 * box with a transcript under it. In a conversation nothing you have already
 * said disappears, your own message is on screen the moment you send it, and
 * the waiting happens at the end of the thread where you can see it.
 */
export function ChatView({
  turns, busy, note, failure,
}: {
  turns: Turn[];
  busy: boolean;
  note?: string;
  failure?: string;
}) {
  const end = useRef<HTMLDivElement>(null);

  // Follow the newest message, as a chat does. Without this a long answer
  // arrives below the fold and the screen looks like nothing happened.
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, busy]);

  return (
    <div className="ch">
      {turns.map((t, i) => (
        <div key={i} className={t.role === "user" ? "ch-turn is-you" : "ch-turn"}>
          <span className="ch-who">{t.role === "user" ? "you" : "traxora"}</span>
          <div className="ch-body">{t.content}</div>
        </div>
      ))}

      {/* Waiting, at the end of the thread rather than in place of it. */}
      {busy && (
        <div className="ch-turn" aria-live="polite">
          <span className="ch-who">traxora</span>
          <div className="ch-body ch-thinking">
            <i /><i /><i />
            <span className="ch-thinking-text">reading what the app knows…</span>
          </div>
        </div>
      )}

      {failure && !busy && (
        <div className="ch-turn">
          <span className="ch-who">traxora</span>
          <div className="ch-body ch-failed">{failure}</div>
        </div>
      )}

      {/* Where the answer came from, under the answer it belongs to. */}
      {note && !busy && <p className="ch-note">{note}</p>}

      <div ref={end} />
    </div>
  );
}
