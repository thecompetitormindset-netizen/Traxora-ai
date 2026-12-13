"use client";

import type { Answer } from "./answer";

// One way of drawing an answer, whatever was asked.
//
// Every answer is the same shape, so this is the only place that decides how
// an answer looks. A company, a question, the news and the undervalued screen
// all arrive here as a title, a sentence, a few figures and a list — and leave
// looking like each other. That sameness is the design: there is one thing to
// learn to read, not twenty-three.

export function AnswerView({ answer, busy }: { answer: Answer | null; busy: boolean }) {
  if (busy) {
    return (
      <div className="an-wrap" aria-busy="true">
        <div className="an-skeleton an-skeleton-title" />
        <div className="an-skeleton an-skeleton-line" />
        <div className="an-skeleton an-skeleton-line short" />
      </div>
    );
  }
  if (!answer) return null;

  return (
    <article className="an-wrap">
      <h1 className="an-title">{answer.title}</h1>

      {/* A failure is said out loud, in the place the answer would have been.
          Nothing is more misleading than an empty list where a refusal
          belongs. */}
      {answer.failure && (
        <div className="an-failure" role="status">
          <p className="an-failure-head">That did not work.</p>
          <p>{answer.failure}</p>
        </div>
      )}

      {answer.summary && <p className="an-summary">{answer.summary}</p>}

      {answer.stats && answer.stats.length > 0 && (
        <div className="an-stats">
          {answer.stats.map(s => (
            <div key={s.label} className="an-stat">
              <div className="an-stat-label">{s.label}</div>
              <div className="an-stat-value">{s.value}</div>
              {s.hint && <div className="an-stat-hint">{s.hint}</div>}
            </div>
          ))}
        </div>
      )}

      {answer.rows && answer.rows.length > 0 && (
        <ul className="an-rows">
          {answer.rows.map(r => {
            const inner = (
              <>
                <span className="an-row-main">
                  <span className="an-row-title">{r.title}</span>
                  {r.subtitle && <span className="an-row-sub">{r.subtitle}</span>}
                  {r.detail && <span className="an-row-detail">{r.detail}</span>}
                </span>
                {r.right && <span className="an-row-right">{r.right}</span>}
              </>
            );
            return (
              <li key={r.key} className="an-row">
                {r.href
                  ? <a href={r.href} target="_blank" rel="noopener noreferrer" className="an-row-link">{inner}</a>
                  : <div className="an-row-link is-static">{inner}</div>}
              </li>
            );
          })}
        </ul>
      )}

      {answer.note && <p className="an-note">{answer.note}</p>}

      {/* The full interface, offered rather than hidden. The simple view is
          not always enough, and pretending otherwise would just mean building
          a worse version of a page that already works. */}
      {answer.more && (
        <p className="an-more">
          Need more? <a href={answer.more.href}>Open {answer.more.label}</a>
        </p>
      )}
    </article>
  );
}
