"use client";

import { useState } from "react";
import type { Answer, Deep, Row, Stat } from "./answer";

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

      {/* A conversation, when the answer is one. Everything said is kept on
          screen: asking a second question used to take the first exchange
          away, which is a search box rather than a chat. */}
      {answer.conversation && answer.conversation.length > 0 && (
        <div className="an-talk">
          {answer.conversation.map((t, i) => (
            <div key={i} className={t.role === "user" ? "an-said is-you" : "an-said"}>
              <span className="an-said-who">{t.role === "user" ? "you" : "traxora"}</span>
              <p className="an-said-text">{t.content}</p>
            </div>
          ))}
        </div>
      )}

      {answer.stats && answer.stats.length > 0 && (
        <>
          {answer.stats.filter(s => s.lead).map(s => <StatView key={s.label} stat={s} />)}
          {answer.stats.some(s => !s.lead) && (
            <div className="an-stats">
              {answer.stats.filter(s => !s.lead).map(s => <StatView key={s.label} stat={s} />)}
            </div>
          )}
        </>
      )}

      {answer.rows && answer.rows.length > 0 && (
        <ul className="an-rows">
          {answer.rows.map(r => <RowView key={r.key} row={r} />)}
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

/**
 * One row, with everything behind it.
 *
 * A row that has a breakdown opens it in place rather than sending you
 * elsewhere: the whole point of asking here was not to end up on another
 * page. The breakdown was built with the list, so opening it waits for
 * nothing.
 */
/**
 * A figure, at the size it deserves.
 *
 * The lead one stands alone and large; the rest sit in a row of smaller
 * tiles. Either can be opened if there is something behind it, because a
 * number with no way to ask where it came from is a number you have to take
 * on trust.
 */
/**
 * Which way a figure points, read off the figure itself.
 *
 * The formatters only put a sign on something that has a direction: pct()
 * signs a market move, share() deliberately does not sign a win rate, and
 * money() carries a minus only when the number really is negative. So a
 * leading sign is the whole test — nothing here has to be told twice, and a
 * figure with no direction stays the colour of the text, which is most of
 * them.
 *
 * Colour carries meaning on this screen or it is not used.
 */
function tone(value: string): "" | " is-up" | " is-down" {
  const v = value.trim();
  if (v.startsWith("+")) return " is-up";
  if (v.startsWith("-") || v.startsWith("\u2212")) return " is-down";
  return "";
}

function StatView({ stat }: { stat: Stat }) {
  const [open, setOpen] = useState(false);
  const cls = stat.lead ? "an-stat is-lead" : "an-stat";

  const inner = (
    <>
      <span className="an-stat-label">{stat.label}</span>
      <span className={`an-stat-value${tone(stat.value)}`}>{stat.value}</span>
      {stat.hint && <span className="an-stat-hint">{stat.hint}</span>}
      {stat.deep && <span className="an-stat-more">{open ? "less" : "where this comes from"}</span>}
    </>
  );

  if (!stat.deep) return <div className={cls}>{inner}</div>;
  return (
    <div className={`${cls} is-open-able`}>
      <button className="an-stat-btn" aria-expanded={open} onClick={() => setOpen(o => !o)}>{inner}</button>
      {open && <DeepView deep={stat.deep} />}
    </div>
  );
}

function RowView({ row }: { row: Row }) {
  const [open, setOpen] = useState(false);

  const inner = (
    <>
      <span className="an-row-main">
        <span className="an-row-title">{row.title}</span>
        {row.subtitle && <span className="an-row-sub">{row.subtitle}</span>}
        {row.detail && <span className="an-row-detail">{row.detail}</span>}
      </span>
      {row.right && <span className={`an-row-right${tone(row.right)}`}>{row.right}</span>}
      {row.deep && <span className="an-row-chev" aria-hidden="true">{open ? "−" : "+"}</span>}
    </>
  );

  if (row.deep) {
    return (
      <li className={row.lead ? "an-row is-lead" : "an-row"}>
        <button className="an-row-link" aria-expanded={open} onClick={() => setOpen(o => !o)}>
          {inner}
        </button>
        {open && <DeepView deep={row.deep} />}
      </li>
    );
  }

  return (
    <li className={row.lead ? "an-row is-lead" : "an-row"}>
      {row.href
        ? <a href={row.href} target="_blank" rel="noopener noreferrer" className="an-row-link">{inner}</a>
        : <div className="an-row-link is-static">{inner}</div>}
    </li>
  );
}

/** The breakdown, drawn the same way every time. */
function DeepView({ deep }: { deep: Deep }) {
  return (
    <div className="an-deep">
      {deep.sections.map(sec => (
        <section key={sec.heading} className="an-deep-sec">
          <h2 className="an-deep-head">{sec.heading}</h2>
          {sec.blurb && <p className="an-deep-blurb">{sec.blurb}</p>}

          {sec.details && sec.details.length > 0 && (
            <dl className="an-deep-grid">
              {sec.details.map(d => (
                <div key={d.label} className="an-deep-item">
                  <dt>{d.label}</dt>
                  <dd>{d.value}</dd>
                  {d.hint && <p className="an-deep-hint">{d.hint}</p>}
                </div>
              ))}
            </dl>
          )}

          {sec.points && sec.points.length > 0 && (
            <ul className="an-deep-points">
              {sec.points.map(pt => (
                // A point with no title is a plain sentence: no label, no dash,
                // nothing in bold. That is how the plain-words reading is
                // written, and a stray "1. —" in front of each line undoes
                // the readability it exists for.
                <li key={pt.title || pt.body}>
                  {pt.title
                    ? <>
                        {pt.href
                          ? <a href={pt.href} target="_blank" rel="noopener noreferrer"><b>{pt.title}</b></a>
                          : <b>{pt.title}</b>}
                        {pt.body && <span> — {pt.body}</span>}
                      </>
                    : pt.body}
                </li>
              ))}
            </ul>
          )}

          {sec.table && (
            <div className="an-deep-tablewrap">
              <table className="an-deep-table">
                <thead>
                  <tr>{sec.table.columns.map(c => <th key={c}>{c}</th>)}</tr>
                </thead>
                <tbody>
                  {sec.table.rows.map((cells, i) => (
                    <tr key={i}>{cells.map((cell, j) => <td key={j}>{cell ?? "—"}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              {sec.table.note && <p className="an-deep-hint">{sec.table.note}</p>}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
