// The tables this system owns, as statements the app can apply itself.
//
// They live here rather than only in supabase/migrations.sql because a .sql
// file is not bundled into a serverless function — it would not exist at
// runtime to read. Keeping them as a module means the deployment always
// carries its own schema and can apply it without anyone opening a database
// console.
//
// Every statement is idempotent: `if not exists` throughout, and additive
// columns guarded by their own existence check. Applying them twice is a
// no-op, which is what makes it safe to run on a schedule rather than
// remembering to run it once.
//
// Nothing here drops or alters existing data. A migration that can destroy is
// a migration nobody can safely automate, so this file is restricted to
// creating what is missing. Anything destructive stays a deliberate, manual
// act.

export type Migration = { name: string; sql: string };

export const MIGRATIONS: Migration[] = [
  {
    // The market's closing line, beside the prediction it is there to test.
    //
    // These were written into supabase/migrations.sql, which this file's own
    // comment explains is NOT what runs: a .sql file is not bundled into a
    // serverless function. So they never reached the database, the track
    // record's select asked for columns that did not exist, and a page that
    // had worked for weeks started answering 503. Schema belongs here.
    name: "sports_predictions_log_market",
    sql: `
      alter table if exists sports_predictions_log
        add column if not exists closing_spread      text,
        add column if not exists closing_total       numeric,
        add column if not exists closing_home_ml     numeric,
        add column if not exists closing_away_ml     numeric,
        add column if not exists closing_book        text,
        add column if not exists closing_captured_at timestamptz,
        add column if not exists home_score          int,
        add column if not exists away_score          int;
    `,
  },

  {
    name: "daily_picks",
    sql: `
      create table if not exists daily_picks (
        run_date       date        not null,
        symbol         text        not null,
        rank           int         not null,
        direction      text        not null,
        conviction     numeric     not null,
        entry_price    numeric     not null,
        as_of          timestamptz not null,
        horizon_days   int         not null,
        why            jsonb       not null default '[]'::jsonb,
        backtest       jsonb,
        outcome_date   date,
        outcome_price  numeric,
        return_pct     numeric,
        correct        boolean,
        resolved_at    timestamptz,
        created_at     timestamptz default now(),
        primary key (run_date, symbol)
      );
    `,
  },
  {
    name: "daily_picks_indexes",
    sql: `
      create index if not exists daily_picks_run_date_idx
        on daily_picks (run_date desc);
      create index if not exists daily_picks_unresolved_idx
        on daily_picks (resolved_at) where resolved_at is null;
    `,
  },
  {
    name: "daily_bars",
    sql: `
      create table if not exists daily_bars (
        date    date    not null,
        symbol  text    not null,
        open    numeric not null,
        high    numeric not null,
        low     numeric not null,
        close   numeric not null,
        volume  bigint  not null default 0,
        primary key (date, symbol)
      );
    `,
  },
  {
    name: "daily_bars_indexes",
    sql: `
      create index if not exists daily_bars_symbol_date_idx
        on daily_bars (symbol, date);
      create index if not exists daily_bars_date_idx
        on daily_bars (date);
    `,
  },

  {
    // What the value screen worked out about each company, from its filings.
    //
    // Stored rather than computed per request because reading one company's
    // filing history from EDGAR means downloading several megabytes, and a
    // page that did that for two hundred companies would never finish. The
    // screen runs on a schedule and the page reads what it left behind.
    //
    // `failure` is a column and not an absent row on purpose. A company that
    // could not be screened and a company that was screened and found
    // uninteresting are different facts, and a screen that silently drops the
    // first is a screen whose coverage nobody can audit.
    name: "value_screen",
    sql: `
      create table if not exists value_screen (
        ticker       text primary key,
        cik          text,
        name         text,
        industry     text,
        city         text,
        state        text,
        country      text,
        price        numeric,
        shares       numeric,
        score        int,
        -- The assessment in full: every filed year, the reasons, the warnings
        -- and the links to the annual reports. Held together so the page can
        -- show everything about a company without going back to EDGAR.
        payload      jsonb,
        failure      text,
        screened_at  timestamptz not null default now()
      );
    `,
  },
  {
    name: "value_screen_indexes",
    sql: `
      -- The page's main query: best first, failures excluded.
      create index if not exists value_screen_score_idx
        on value_screen (score desc nulls last);
      -- The screener's own query: whatever is most overdue for a refresh.
      create index if not exists value_screen_screened_at_idx
        on value_screen (screened_at);
    `,
  },
  {
    // The whole-market scan (marketScan/store.ts): one row per US stock, the
    // latest scan replacing the last, plus a reserved "__RUN__" row holding
    // the run's summary. `detail` is the full scored row; the other columns
    // exist so the leaders and the options pass can filter and sort in SQL.
    name: "market_scan",
    sql: `
      create table if not exists market_scan (
        symbol      text primary key,
        run_id      text not null,
        as_of       timestamptz not null,
        freshness   text,
        signal      text,
        score       numeric,
        optionable  boolean not null default false,
        change_pct  numeric,
        price       numeric,
        volume      bigint,
        detail      jsonb not null
      );
      -- Every table here is read and written only with the server key, which
      -- skips row security; on, with no policies, keeps the public key out.
      alter table market_scan enable row level security;
    `,
  },
  {
    name: "market_scan_indexes",
    sql: `
      create index if not exists market_scan_signal_score_idx
        on market_scan (signal, score);
      create index if not exists market_scan_as_of_idx
        on market_scan (as_of);
    `,
  },
];

/**
 * Guard against a statement that could lose data.
 *
 * This file is applied automatically, so the protection cannot rest on
 * remembering what is in it. Anything that drops, truncates or deletes is
 * refused before it reaches the database — a check that costs nothing and
 * removes the one way an automated migration becomes dangerous.
 */
const DESTRUCTIVE = /\b(drop\s+(table|column|index|schema|database)|truncate|delete\s+from|alter\s+table\s+\w+\s+drop)\b/i;

export function isDestructive(sql: string): boolean {
  return DESTRUCTIVE.test(sql);
}

/** Every migration, checked. Throws rather than applying something destructive. */
export function safeMigrations(): Migration[] {
  for (const m of MIGRATIONS) {
    if (isDestructive(m.sql)) {
      throw new Error(`Migration "${m.name}" contains a destructive statement and will not be applied automatically`);
    }
  }
  return MIGRATIONS;
}
