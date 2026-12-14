export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 45;

import { auth } from "@/auth";
import { configuredProviders } from "@/app/lib/chatProviders";
import { MODEL_CANDIDATES, OPENAI_COMPAT_ENDPOINT, PROVIDER_TIMEOUT_MS, looksLikeBadModel, type ProviderName } from "@/app/lib/chatModels";

// Can Ask AI actually answer, and which provider does the answering?
//
// This used to test one provider — Anthropic — with a hardcoded model name.
// That made it a false-alarm generator: a deployment running happily on
// Gemini and Groq with no Anthropic key was reported as AI_UNAVAILABLE, and
// the hardcoded model was one of the ones that get retired. A health check
// that fails while the feature works is worse than no health check, because
// it sends you looking in the wrong place.
//
// It now asks the question the chat route actually asks: which providers have
// keys, and does the first one that answers, answer? Each is called at the
// same endpoint, with the same auth, as Ask AI calls it — so a green light
// here means a green light there. That parity is the whole value of this
// route and it has to be checked when either side changes.

/** A provider's own endpoint, called the cheapest way that proves it works. */
const PING: Record<ProviderName, (key: string, model: string) => Promise<Response>> = {
  // Gemini's OpenAI-compatible endpoint with a Bearer token, because that is
  // what Ask AI calls. This used to ping the native generateContent endpoint
  // with the key in the query string — a different URL, a different auth
  // method and a different request shape — so a key could pass here and fail
  // where it mattered, or the reverse. A check that disagrees with the thing
  // it is checking sends you looking in the wrong place, which is the one
  // job it has.
  gemini: (key, model) =>
    fetch(OPENAI_COMPAT_ENDPOINT.gemini, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }),

  anthropic: (key, model) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }),

  groq: (key, model) =>
    fetch(OPENAI_COMPAT_ENDPOINT.groq, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }),

  deepseek: (key, model) =>
    fetch(OPENAI_COMPAT_ENDPOINT.deepseek, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }),
};

const KEY_ENV: Record<ProviderName, string> = {
  gemini: "GEMINI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  groq: "GROQ_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

type Report = {
  provider: ProviderName;
  model: string;
  ok: boolean;
  status?: number;
  /** Why it failed, with anything key-shaped stripped out. */
  detail?: string;
  ms: number;
};

/**
 * Never let a key reach the response body.
 *
 * Gemini takes its key in the query string, so an error that quotes the URL
 * would carry the key with it — into a body that gets read in a browser and
 * pasted into chats while someone is diagnosing.
 */
function redact(text: string): string {
  return text
    .replace(/([?&]key=)[^&\s"]+/gi, "$1[redacted]")
    .replace(/(sk-|gsk_|AIza)[A-Za-z0-9_-]{8,}/g, "[redacted]");
}

export async function GET(req: Request) {
  // Two ways in: a signed-in person, or a monitor presenting CRON_SECRET.
  // Without the second, this cannot be checked from CI at all.
  const secret = process.env.CRON_SECRET;
  let allowed = false;
  if (secret) {
    const header = req.headers.get("authorization");
    const query = new URL(req.url).searchParams.get("secret");
    if (header === `Bearer ${secret}` || query === secret) allowed = true;
  }
  if (!allowed) {
    try {
      const session = await auth();
      allowed = Boolean(session?.user);
    } catch { allowed = false; }
  }
  if (!allowed) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const configured = configuredProviders() as ProviderName[];

  if (configured.length === 0) {
    return Response.json({
      ok: false,
      reason: "no_provider_configured",
      configured: [],
      detail:
        "Ask AI has no key to work with. Set one of GEMINI_API_KEY, GROQ_API_KEY, " +
        "ANTHROPIC_API_KEY or DEEPSEEK_API_KEY and redeploy. Gemini and Groq both have free tiers.",
    }, { status: 503 });
  }

  // Try them in the order Ask AI tries them, and stop at the first that
  // answers — which is exactly what a question from a reader would do.
  const tried: Report[] = [];
  let served: ProviderName | null = null;

  for (const name of configured) {
    const key = process.env[KEY_ENV[name]];
    if (!key) continue;

    // Walk the candidate models exactly as Ask AI does, rather than pinging
    // only the first. Pinging one name reported Gemini as dead the moment
    // its newest candidate was retired, while Ask AI was quietly succeeding
    // on the next name down — a red light over a working provider, which is
    // the same false alarm this route was rewritten to stop giving.
    for (const model of MODEL_CANDIDATES[name]) {
      const started = Date.now();
      try {
        const res = await PING[name](key, model);
        const ms = Date.now() - started;
        if (res.ok) {
          tried.push({ provider: name, model, ok: true, status: res.status, ms });
          served = name;
          break;
        }
        const body = await res.text();
        const detail = redact(body).slice(0, 300);
        tried.push({ provider: name, model, ok: false, status: res.status, ms, detail });
        // Only a dead name is worth retrying under another name. Walking the
        // whole list against a rate limit turns one 429 into four.
        if (!looksLikeBadModel(`${res.status}: ${detail}`)) break;
      } catch (e) {
        tried.push({
          provider: name, model, ok: false, ms: Date.now() - started,
          detail: redact((e as Error).message).slice(0, 300),
        });
        break;
      }
    }
    if (served) break;
  }

  const ok = served !== null;
  return Response.json({
    ok,
    // Names only. The values never leave the server.
    configured,
    answered_by: served,
    tried,
    verdict: ok
      ? `Ask AI works. ${served} answered; a question from a reader would be answered the same way.`
      : "Every configured provider refused. Ask AI cannot answer until one of them does — see `tried` for what each said.",
  }, { status: ok ? 200 : 503 });
}
