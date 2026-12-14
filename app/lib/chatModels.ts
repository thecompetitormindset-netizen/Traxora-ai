// Which model to ask each provider for.
//
// Every model name in this app was stale at the same time, so Ask AI failed on
// every provider at once and looked like a broken feature rather than three
// expired strings. Groq retired llama-3.3-70b-versatile on 16 August 2026;
// Gemini's 2.0 Flash went the same way around June; Anthropic's haiku-4-5 was
// superseded. None of that is unusual — providers retire model names on their
// own schedule and will keep doing it.
//
// So two things changed. Each provider has a LIST of names rather than one,
// tried in order, so a single retirement is survivable. And each can be
// overridden from the environment, so the next one is a config change at
// three in the morning rather than a deploy. Groq's own documentation gives
// exactly this advice: design systems to be model-agnostic and make the model
// name a setting.
//
// The lists are ordered current-first, with the old name kept last — an
// account pinned to a legacy model should still work.

export type ProviderName = "gemini" | "anthropic" | "groq" | "deepseek";

/**
 * Candidate models per provider, best first.
 *
 * Checked against each provider's own deprecation notices on 1 November 2026.
 * They will go out of date again; that is what the environment override and
 * the fallback list are for.
 */
export const MODEL_CANDIDATES: Record<ProviderName, string[]> = {
  // Checked again on 14 December 2026, after a new key was rejected with
  // "models/gemini-2.5-flash is no longer available to new users. Please
  // update your code to use models/gemini-3.5-flash-lite". Google routes
  // existing projects' 2.5 traffic to 3.5 Flash-Lite but refuses new ones
  // outright, so a fresh key failed on a name an older key still works with.
  //
  // Ordered newest first, which is also least-confirmed first: 3.8 Flash is
  // attested only by third-party write-ups, 3.6 Flash by Google's own model
  // page, and 3.5 Flash-Lite by the error Google served this deployment —
  // the strongest evidence of the three. That ordering is safe precisely
  // because this is a list: a name that does not exist costs one 404 before
  // the next is tried. 2.5 Flash stays last for a project old enough to
  // still be served it.
  gemini: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"],

  anthropic: ["claude-haiku-5-5", "claude-haiku-4-5-20251001"],

  // Groq's own suggested replacements for the retired Llama models. The 20b
  // is first: it is quicker and plenty for a chat that answers in five
  // sentences.
  groq: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.6-27b", "llama-3.3-70b-versatile"],

  deepseek: ["deepseek-chat"],
};

/**
 * Where each provider is called, for the providers that speak the
 * OpenAI-compatible protocol.
 *
 * This is shared rather than written out in each caller because it already
 * drifted once: Ask AI called Gemini's OpenAI-compatible endpoint with a
 * Bearer token while the health check pinged the native generateContent
 * endpoint with the key in the query string. Two different URLs, two
 * different auth methods — so the check that was supposed to tell you whether
 * Ask AI worked was testing something else, and a bad key could pass it.
 *
 * Anthropic is absent because it is reached through its SDK, not a URL.
 */
export const OPENAI_COMPAT_ENDPOINT: Record<Exclude<ProviderName, "anthropic">, string> = {
  gemini:   "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
  groq:     "https://api.groq.com/openai/v1/chat/completions",
  deepseek: "https://api.deepseek.com/v1/chat/completions",
};

/** The environment variable that overrides a provider's model. */
export const MODEL_ENV: Record<ProviderName, string> = {
  gemini:    "GEMINI_MODEL",
  anthropic: "ANTHROPIC_MODEL",
  groq:      "GROQ_MODEL",
  deepseek:  "DEEPSEEK_MODEL",
};

/**
 * The models to try for a provider, in order.
 *
 * An override wins outright rather than being added to the list: someone who
 * names a model means that one, and quietly falling back to another would
 * make the setting a suggestion.
 */
export function modelsFor(provider: ProviderName, env: NodeJS.ProcessEnv = process.env): string[] {
  const override = env[MODEL_ENV[provider]]?.trim();
  if (override) return [override];
  return MODEL_CANDIDATES[provider];
}

/**
 * Whether an error reads like "that model is gone" rather than a real outage.
 *
 * Only worth trying another name when the name is the problem. Retrying every
 * candidate against a rate limit would turn one 429 into four, which is how a
 * free tier gets exhausted faster than it needs to be.
 */
export function looksLikeBadModel(message: string): boolean {
  const m = message.toLowerCase();
  if (/\b(429|rate.?limit|quota|insufficient|overloaded|timeout|econn|fetch failed)\b/.test(m)) return false;
  return /\b(404|400)\b/.test(m)
    || /(model|not found|does not exist|decommission|deprecat|unsupported|invalid.*model)/.test(m);
}
