export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 30;

import { supabaseAdmin, supabaseConfigured } from "@/app/lib/supabase";

// What the screener found, for the page to show.
//
// Reads only. The reading of filings happens in /api/cron/value-screen on a
// schedule, because one company's filing history is several megabytes and a
// page request cannot wait for two hundred of them.

/** Companies below this are shown but ranked last; nothing is hidden. */
const MIN_INTERESTING = 1;

export async function GET(req: Request) {
  if (!supabaseConfigured()) {
    return Response.json(
      {
        error: "database_not_configured",
        detail: "This deployment has no database configured, so there is nowhere for the screen to be stored.",
      },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 150), 1), 500);
  const includeFailures = url.searchParams.get("failures") !== "0";

  // One company, when that is all that was asked for. Without this, finding a
  // single row meant pulling hundreds, each with its whole filing history.
  const ticker = url.searchParams.get("ticker")?.toUpperCase().trim();

  const db = supabaseAdmin();

  // How many are stored in total, which is NOT the number returned. The
  // summary of a fill run read `screened` off a limited response and reported
  // the limit back as the size of the screen — a number that could never go
  // above 200 however many companies were read.
  const [{ count: storedTotal }, { count: failedTotal }] = await Promise.all([
    db.from("value_screen").select("ticker", { count: "exact", head: true }).is("failure", null),
    db.from("value_screen").select("ticker", { count: "exact", head: true }).not("failure", "is", null),
  ]);

  const base = db
    .from("value_screen")
    .select("ticker, name, cik, industry, city, state, country, price, shares, score, failure, screened_at, payload");

  const { data, error } = ticker
    ? await base.eq("ticker", ticker).limit(1)
    : await base.order("score", { ascending: false, nullsFirst: false }).limit(limit);

  if (error) {
    // A 503 with the reason, not an empty list with a 200: "no companies are
    // cheap" and "the screen could not be read" must never look the same.
    return Response.json(
      {
        error: "screen_unavailable",
        detail: error.message.includes("value_screen")
          ? `${error.message} — the value_screen table may not exist yet; run /api/cron/migrate.`
          : error.message,
      },
      { status: 503 },
    );
  }

  const rows = data ?? [];
  const screened = rows.filter(r => !r.failure);
  const failed = rows.filter(r => r.failure);

  const oldest = screened
    .map(r => r.screened_at)
    .filter(Boolean)
    .sort()[0] ?? null;

  return Response.json({
    rows: includeFailures ? rows : screened,
    // Totals across the whole table; the counts below describe this response.
    screened: storedTotal ?? screened.length,
    failed: failedTotal ?? failed.length,
    returned: rows.length,
    limit,
    oldest,
    // Said plainly so the page can be honest about its own coverage rather
    // than implying it looked at the whole market.
    coverage: (storedTotal ?? 0) === 0
      ? "No filings have been read yet."
      : `${storedTotal} companies have been read from their SEC filings; this response carries the top ${rows.length}.`,
    min_interesting: MIN_INTERESTING,
  });
}
