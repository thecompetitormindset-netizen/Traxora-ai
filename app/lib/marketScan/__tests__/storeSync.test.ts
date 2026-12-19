import { describe, it, expect, beforeEach } from "vitest";
import { summarizeAnswer, shouldSync, syncStore, resetStoreSyncCooldown, SYNC_COOLDOWN_MS } from "../storeSync";

describe("summarizeAnswer", () => {
  it("keeps the fields worth reading and drops the rest", () => {
    const out = summarizeAnswer(JSON.stringify({ error: "Could not read daily_bars", reason: "query_failed", huge: "x".repeat(5000) }));
    expect(out).toEqual({ error: "Could not read daily_bars", reason: "query_failed" });
  });
  it("hides connection strings and keys", () => {
    const out = summarizeAnswer(JSON.stringify({ detail: "connect to postgres://u:pw@db.example.co:5432/x failed; url ?apiKey=ABC123&x=1" })) as Record<string, string>;
    expect(out.detail).not.toContain("pw@");
    expect(out.detail).not.toContain("ABC123");
  });
  it("cuts a non-JSON answer short", () => {
    expect((summarizeAnswer("<html>" + "a".repeat(1000)) as string).length).toBeLessThanOrEqual(300);
    expect(summarizeAnswer("")).toBeNull();
  });
});

describe("shouldSync", () => {
  it("only when two or more sessions behind and not tried in the cooldown", () => {
    const now = Date.parse("2026-12-19T00:00:00Z");
    expect(shouldSync(null, null, now)).toBe(false);
    expect(shouldSync(1, null, now)).toBe(false);
    expect(shouldSync(34, null, now)).toBe(true);
    expect(shouldSync(34, new Date(now - 60_000).toISOString(), now)).toBe(false);
    expect(shouldSync(34, new Date(now - SYNC_COOLDOWN_MS - 1).toISOString(), now)).toBe(true);
  });
});

describe("syncStore", () => {
  beforeEach(() => resetStoreSyncCooldown());
  it("calls migrate and a short bars-sync with the secret and reports each answer", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
      if (url.includes("bars-sync")) return new Response(JSON.stringify({ error: "Could not determine which dates are already stored", reason: "no_connection_string" }), { status: 503 });
      return new Response(JSON.stringify({ applied: ["market_scan"] }), { status: 200 });
    }) as unknown as typeof fetch;
    const report = await syncStore("https://x.test", "behind", { secret: "s3", fetchImpl, now: 1_000_000 });
    expect(seen.map(s => s.url).sort()).toEqual(["https://x.test/api/cron/bars-sync?max=2", "https://x.test/api/cron/migrate"]);
    expect(seen.every(s => s.auth === "Bearer s3")).toBe(true);
    const bars = report!.steps.find(s => s.path.includes("bars-sync"))!;
    expect(bars.status).toBe(503);
    expect(bars.answer).toMatchObject({ reason: "no_connection_string" });
    // Within the cooldown it does nothing.
    expect(await syncStore("https://x.test", "behind", { secret: "s3", fetchImpl, now: 1_000_000 + 1000 })).toBeNull();
  });
  it("reports a failed call instead of throwing, and does nothing without a secret", async () => {
    const fetchImpl = (async () => { throw new Error("boom"); }) as unknown as typeof fetch;
    const report = await syncStore("https://x.test", "behind", { secret: "s", fetchImpl, now: 5_000_000 });
    expect(report!.steps.every(s => s.status === null && s.error?.includes("boom"))).toBe(true);
    resetStoreSyncCooldown();
    expect(await syncStore("https://x.test", "behind", { secret: "", fetchImpl, now: 9_000_000 })).toBeNull();
  });
});

describe("backfill after the newest date is current", () => {
  it("keeps topping up while bars-sync says older dates are missing", async () => {
    const { datesRemainingIn } = await import("../storeSync");
    const report = { at: "2026-12-19T00:32:33Z", reason: "x", steps: [
      { path: "/api/cron/migrate", status: 200, ms: 1, answer: { applied: [] } },
      { path: "/api/cron/bars-sync?max=2", status: 200, ms: 1, answer: { datesRemaining: 33 } },
    ] };
    expect(datesRemainingIn(report)).toBe(33);
    expect(datesRemainingIn(null)).toBe(0);
    const later = Date.parse("2026-12-19T00:40:00Z");
    expect(shouldSync(0, report.at, later, 33)).toBe(true);
    expect(shouldSync(0, report.at, later, 0)).toBe(false);
    expect(shouldSync(0, report.at, Date.parse("2026-12-19T00:33:00Z"), 33)).toBe(false);
  });
});
