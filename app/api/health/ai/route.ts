export const runtime     = "nodejs";
export const dynamic     = "force-dynamic";
export const maxDuration = 45;

import { auth } from "@/auth";
import { configuredProviders } from "@/app/lib/chatProviders";
import { MODEL_CANDIDATES, type ProviderName } from "@/app/lib/chatModels";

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
// keys, and does the first one that answers, answer? Each is tried exactly as
// Ask AI tries them, so a green light here means a green light there.

/** A provider's own endpoint, called the cheapest way that proves it works. */
const PING: Record<ProviderName, (key: string, model: string) => Promise<Response>> = {
  gemini: (key, model) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: "ping" }] }], generationConfig: { maxOutputTokens: 1 } }),
      signal: AbortSignal.timeout(12_000),
    }),

  anthropic: (key, model) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(12_000),
    }),

  groq: (key, model) =>
    fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(12_000),
    }),

  deepseek: (key, model) =>
    fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
      signal: AbortSignal.timeout(12_000),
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
    const model = MODEL_CANDIDATES[name][0];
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
      tried.push({
        provider: name, model, ok: false, status: res.status, ms,
        detail: redact(body).slice(0, 300),
      });
    } catch (e) {
      tried.push({
        provider: name, model, ok: false, ms: Date.now() - started,
        detail: redact((e as Error).message).slice(0, 300),
      });
    }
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
