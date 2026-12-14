import { describe, it, expect } from "vitest";
import { modelsFor, looksLikeBadModel, MODEL_CANDIDATES, MODEL_ENV, OPENAI_COMPAT_ENDPOINT } from "../chatModels";

// Every model name in this app expired at roughly the same time, so Ask AI
// failed on every provider at once and looked like a broken feature rather
// than three stale strings. Providers retire names on their own schedule and
// will keep doing it, so what is tested here is surviving the next one.

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

describe("which models a provider is asked for", () => {
  it("offers more than one, so a single retirement is survivable", () => {
    for (const p of ["gemini", "anthropic", "groq"] as const) {
      expect(MODEL_CANDIDATES[p].length, `${p} needs a fallback`).toBeGreaterThan(1);
    }
  });

  it("leads with a current name and keeps the retired one last", () => {
    // Groq retired llama-3.3-70b-versatile on 16 August 2026. It stays at the
    // end rather than being deleted: an account pinned to a legacy model
    // should still work.
    const groq = modelsFor("groq", env({}));
    expect(groq[0]).not.toBe("llama-3.3-70b-versatile");
    expect(groq[groq.length - 1]).toBe("llama-3.3-70b-versatile");

    // Same shape for Gemini, one retirement later: 2.5 Flash was refused to
    // new keys on 1 December 2026. It is kept, because a project old enough
    // is still served it, but it is no longer tried first. The assertion is
    // "demoted and kept", not a fixed index — pinning the index made this
    // test fail the next time the list was reordered for a better reason.
    const gemini = modelsFor("gemini", env({}));
    expect(gemini[0]).not.toBe("gemini-2.5-flash");
    expect(gemini).toContain("gemini-2.5-flash");
  });

  it("lets the environment override, and that override wins outright", () => {
    // Someone who names a model means that one. Falling back past it would
    // make the setting a suggestion.
    expect(modelsFor("groq", env({ GROQ_MODEL: "my/model" }))).toEqual(["my/model"]);
    expect(modelsFor("gemini", env({ GEMINI_MODEL: "gemini-9" }))).toEqual(["gemini-9"]);
  });

  it("ignores a blank override rather than asking for an empty model", () => {
    expect(modelsFor("groq", env({ GROQ_MODEL: "   " }))).toEqual(MODEL_CANDIDATES.groq);
  });

  it("names an environment variable for every provider", () => {
    for (const p of Object.keys(MODEL_CANDIDATES) as Array<keyof typeof MODEL_CANDIDATES>) {
      expect(MODEL_ENV[p], `${p} needs an override variable`).toMatch(/^[A-Z_]+$/);
    }
  });
});

describe("knowing when the model name is the problem", () => {
  it("recognises a retired or unknown model", () => {
    for (const m of [
      "404: model not found",
      "400: The model `llama-3.3-70b-versatile` has been decommissioned",
      "model_not_found",
      "404 Not Found: models/gemini-2.0-flash is not supported",
      "invalid model specified",
    ]) {
      expect(looksLikeBadModel(m), m).toBe(true);
    }
  });

  it("does NOT treat a rate limit or an outage as a bad name", () => {
    // Trying three more names against a 429 turns one refusal into four,
    // which is the quickest way to exhaust a free tier.
    for (const m of [
      "429: You exceeded your current quota",
      "rate limit reached for requests",
      "529: overloaded",
      "fetch failed",
      "ETIMEDOUT",
      "insufficient balance",
    ]) {
      expect(looksLikeBadModel(m), m).toBe(false);
    }
  });

  it("prefers the outage reading when a message could be either", () => {
    // "429 model overloaded" mentions a model but is plainly a rate limit;
    // reading it as a bad name would burn the remaining candidates.
    expect(looksLikeBadModel("429 model overloaded, try again")).toBe(false);
  });

  it("does not fire on an empty or unrelated message", () => {
    expect(looksLikeBadModel("")).toBe(false);
    expect(looksLikeBadModel("something went wrong")).toBe(false);
  });
});

// Ask AI and the health check used to each write out their own URLs, and
// they drifted: Gemini was called at the OpenAI-compatible endpoint with a
// Bearer token by one and the native generateContent endpoint with the key
// in the query string by the other, and DeepSeek was pinged at
// /chat/completions while Ask AI used /v1/chat/completions. A check that
// calls somewhere else than the thing it is checking can pass while the
// feature is broken, which is worse than having no check.
describe("the endpoints both routes call", () => {
  it("covers every provider that speaks the OpenAI protocol", () => {
    // Anthropic is reached through its SDK, so it has no URL here. Every
    // other provider must, or a caller falls back to writing its own again.
    const needed = (["gemini", "groq", "deepseek"] as const);
    for (const p of needed) {
      expect(OPENAI_COMPAT_ENDPOINT[p]).toMatch(/^https:\/\//);
    }
    expect(Object.keys(OPENAI_COMPAT_ENDPOINT).sort()).toEqual([...needed].sort());
  });

  it("asks Gemini for the OpenAI-compatible endpoint, not the native one", () => {
    // The native endpoint takes its key in the query string and a different
    // request shape. Pinging it proves nothing about the path Ask AI uses.
    expect(OPENAI_COMPAT_ENDPOINT.gemini).toContain("/openai/chat/completions");
    expect(OPENAI_COMPAT_ENDPOINT.gemini).not.toContain("generateContent");
    expect(OPENAI_COMPAT_ENDPOINT.gemini).not.toContain("key=");
  });

  it("keeps the version prefix each provider actually serves", () => {
    expect(OPENAI_COMPAT_ENDPOINT.deepseek).toContain("/v1/");
    expect(OPENAI_COMPAT_ENDPOINT.groq).toContain("/openai/v1/");
  });
});

// Google retired gemini-2.5-flash for new keys on 1 December 2026 and served
// this deployment the replacement name in the refusal itself. The list is
// ordered newest-first, which is also least-confirmed-first, and that is only
// safe because it IS a list: a name that does not exist costs one 404 before
// the next is tried.
describe("the Gemini model list after the December 2026 retirement", () => {
  it("no longer leads with a name new keys are refused", () => {
    expect(MODEL_CANDIDATES.gemini[0]).not.toBe("gemini-2.5-flash");
  });

  it("includes the replacement Google named in the refusal", () => {
    expect(MODEL_CANDIDATES.gemini).toContain("gemini-3.5-flash-lite");
  });

  it("keeps a spare name for every provider that publishes versioned ones", () => {
    // The whole point of a list. DeepSeek is left out because it publishes a
    // single stable alias, deepseek-chat, that it repoints itself — there is
    // no second name to fall back to, and inventing one would fail slower
    // rather than not at all.
    for (const p of ["gemini", "anthropic", "groq"] as const) {
      expect(MODEL_CANDIDATES[p].length).toBeGreaterThan(1);
    }
    expect(MODEL_CANDIDATES.deepseek).toEqual(["deepseek-chat"]);
  });

  it("treats a retired-model refusal as worth trying another name", () => {
    // This is what makes the ordering safe, and what the health check now
    // relies on to walk the list the same way Ask AI does.
    expect(looksLikeBadModel("404: models/gemini-2.5-flash is no longer available to new users")).toBe(true);
  });

  it("does not walk the list on a rate limit, which would spend the quota faster", () => {
    expect(looksLikeBadModel("429: rate limit exceeded")).toBe(false);
  });
});

// A real health report showed Anthropic refused twice for one question —
// "your credit balance is too low", a 400, retried under a second model name
// that failed identically. The 400 alone was enough to send the fallback
// walking the list. A name cannot fix a bill.
describe("knowing when another model name is worth trying", () => {
  it("does not retry a billing failure under a different name", () => {
    expect(looksLikeBadModel(
      '400: {"type":"error","error":{"type":"invalid_request_error",' +
      '"message":"Your credit balance is too low to access the Anthropic API."}}',
    )).toBe(false);
  });

  it("does not retry a key or permission failure either", () => {
    expect(looksLikeBadModel("400: API key not valid. Please pass a valid API key.")).toBe(false);
    expect(looksLikeBadModel("403: forbidden")).toBe(false);
  });

  it("does not retry a provider that timed out", () => {
    // A hang says nothing about the name, and the next name would hang too.
    expect(looksLikeBadModel("The operation was aborted due to timeout")).toBe(false);
  });

  it("still retries a genuinely retired name", () => {
    expect(looksLikeBadModel(
      "404: models/gemini-2.5-flash is no longer available to new users",
    )).toBe(true);
  });
});

// The ordering of the Gemini list is a lesson, not a preference: leading with
// a name taken from third-party write-ups rather than Google's own pages cost
// a live deployment twelve seconds of silence on every request.
describe("where an unverified model name belongs", () => {
  it("puts the names Google itself vouches for first", () => {
    expect(MODEL_CANDIDATES.gemini[0]).toBe("gemini-3.6-flash");
    expect(MODEL_CANDIDATES.gemini[1]).toBe("gemini-3.5-flash-lite");
  });

  it("keeps the unverified one, but at the back where it costs nothing", () => {
    expect(MODEL_CANDIDATES.gemini).toContain("gemini-3.8-flash");
    expect(MODEL_CANDIDATES.gemini.indexOf("gemini-3.8-flash")).toBeGreaterThan(1);
  });
});
