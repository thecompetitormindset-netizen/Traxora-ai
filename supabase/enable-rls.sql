-- Turn on Row-Level Security for every table the app uses.
--
-- Why: Supabase's security advisor reports rls_disabled_in_public. With RLS
-- off, anyone holding the project URL and the public anon key can read, edit
-- and delete these rows through Supabase's REST API.
--
-- Why this does not break the app: every query in the code goes through
-- supabaseAdmin() in app/lib/supabase.ts, which uses the service-role key, and
-- the service role bypasses RLS. The anon-key client exported there is not
-- imported anywhere. Sign-in is NextAuth (Google), not Supabase Auth, so no
-- request ever reaches the database as the `anon` or `authenticated` role.
--
-- So the right policy is no policy: RLS on with zero policies means the anon
-- and authenticated roles get no rows at all, while the server keeps full
-- access. If a browser-side Supabase query is ever added, it will need its own
-- policy for the table it reads.
--
-- Some code connects straight to Postgres (DATABASE_URL, see app/lib/pgClient.ts
-- and /api/cron/migrate). That connection is the table owner, which RLS does
-- not restrict either, so those paths keep working too.
--
-- Safe to run more than once. Tables that don't exist yet are skipped.
-- Run it in the Supabase SQL Editor for the Traxora-ai project.

begin;

do $$
declare
  t text;
begin
  foreach t in array array[
    -- per-user data
    'watchlists',
    'paper_trades',
    'journal_entries',
    'real_positions',
    'sports_watchlist',
    'portfolio_snapshots',
    'subscriptions',
    -- shared app data written by cron jobs
    'sports_predictions_log',
    'options_engine_runs',
    'options_iv_history',
    'options_analyses',
    'daily_picks',
    'daily_bars',
    'value_screen',
    'market_scan'
  ]
  loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I enable row level security', t);
      raise notice 'RLS enabled on public.%', t;
    else
      raise notice 'skipped public.% (table does not exist)', t;
    end if;
  end loop;
end
$$;

commit;

-- Check: any table still listed here has RLS off. It should come back empty.
-- If a table shows up, it isn't one the app's code uses; decide whether it is
-- still needed before enabling RLS on it.
select c.relname as table_without_rls
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and not c.relrowsecurity
order by 1;
