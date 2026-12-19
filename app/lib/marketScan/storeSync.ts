// Catching daily_bars up from the market scan.
//
// The scan scores every stock against stored daily bars. Those come from
// /api/cron/bars-sync, which the nightly daily-core chain calls; when that
// chain stops writing, every row ends up NO_PRICE and nothing says why,
// because the chain's answer goes to Vercel's cron runner and its logs last
// an hour. So when the store is behind, the scan calls the sync itself (and
// migrate, which creates any missing table), keeps what each answered, and
// stores that with the run, where the public scan endpoint shows it.

export type StepReport = {
  path: string;
  status: number | null;
  ms: number;
  /** The fields of the step's JSON answer worth reading, or its first characters. */
  answer: Record<string, unknown> | string | null;
  error?: string;
};

export type StoreSyncReport = {
  at: string;
  reason: string;
  steps: StepReport[];
};

/** Behind by this many sessions or more and the scan tops the store up. */
export const SYNC_WHEN_LAG_AT_LEAST = 2;
/**
 * At most one attempt per instance in this window. Each attempt makes up to
 * five Polygon calls (four dates and one not yet released), and the free plan
 * allows about five a minute.
 */
export const SYNC_COOLDOWN_MS = 75_000;

const KEEP = [
  "error", "reason", "hint", "detail", "stopped", "date", "note", "datesStored", "datesWritten",
  "rowsWritten", "skipped", "datesRemaining", "datesUnavailable", "applied", "status", "results",
];

/** The parts of a step's answer worth showing, cut short, never the whole body. */
export function summarizeAnswer(raw: string): Record<string, unknown> | string | null {
  if (!raw) return null;
  // The answer is shown on a public endpoint: no connection strings or keys.
  const text = raw
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[connection string]")
    .replace(/(api[_-]?key|apikey|token|secret|password)=[^\s&"']+/gi, "$1=[redacted]");
  try {
    const json = JSON.parse(text) as unknown;
    if (!json || typeof json !== "object" || Array.isArray(json)) return text.slice(0, 300);
    const out: Record<string, unknown> = {};
    for (const k of KEEP) {
      if (!(k in json)) continue;
      const v = (json as Record<string, unknown>)[k];
      const s = JSON.stringify(v);
      out[k] = s && s.length > 600 ? `${s.slice(0, 600)}…` : v;
    }
    return Object.keys(out).length ? out : text.slice(0, 300);
  } catch {
    return text.replace(/\s+/g, " ").slice(0, 300);
  }
}

/** Dates bars-sync said were still missing in a report, or 0. */
export function datesRemainingIn(report: StoreSyncReport | null | undefined): number {
  const bars = report?.steps.find(s => s.path.startsWith("/api/cron/bars-sync"));
  const n = bars && bars.answer && typeof bars.answer === "object" ? Number((bars.answer as Record<string, unknown>).datesRemaining) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Whether to top the store up: far enough behind, or the last attempt said
 * older dates are still missing (a gap behind a current newest date), and not
 * tried too recently.
 */
export function shouldSync(lag: number | null | undefined, lastAttemptAt: string | null | undefined, now = Date.now(), remaining = 0): boolean {
  const behind = lag !== null && lag !== undefined && lag >= SYNC_WHEN_LAG_AT_LEAST;
  if (!behind && remaining <= 0) return false;
  if (lastAttemptAt && now - Date.parse(lastAttemptAt) < SYNC_COOLDOWN_MS) return false;
  return true;
}

let lastAttemptMs = 0;

async function callStep(origin: string, path: string, secret: string, timeoutMs: number, fetchImpl: typeof fetch): Promise<StepReport> {
  const started = Date.now();
  try {
    const res = await fetchImpl(`${origin}${path}`, {
      headers: { authorization: `Bearer ${secret}` }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return { path, status: res.status, ms: Date.now() - started, answer: summarizeAnswer(text) };
  } catch (err) {
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { path, status: null, ms: Date.now() - started, answer: null, error: msg.slice(0, 160) };
  }
}

/**
 * Run migrate and a short bars-sync (four dates) side by side, and report what
 * each said. Null when CRON_SECRET is unset or this instance tried within the
 * cooldown.
 */
export async function syncStore(
  origin: string,
  reason: string,
  opts: { secret?: string; fetchImpl?: typeof fetch; now?: number } = {},
): Promise<StoreSyncReport | null> {
  const secret = opts.secret ?? process.env.CRON_SECRET;
  const now = opts.now ?? Date.now();
  if (!secret || now - lastAttemptMs < SYNC_COOLDOWN_MS) return null;
  lastAttemptMs = now;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const steps = await Promise.all([
    callStep(origin, "/api/cron/migrate", secret, 15_000, fetchImpl),
    callStep(origin, "/api/cron/bars-sync?max=4", secret, 35_000, fetchImpl),
  ]);
  const report: StoreSyncReport = { at: new Date(now).toISOString(), reason, steps };
  console.log("[market-scan] store sync:", JSON.stringify(report).slice(0, 1500));
  return report;
}

/** Test hook. */
export function resetStoreSyncCooldown(): void { lastAttemptMs = 0; }
