import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { scanWarm, SCAN_WARMUP_MINUTES } from "../marketTime";

// The whole-market options pass compares each stock's 15-minute-delayed CBOE
// price against a 40-minute freshness limit. Started right after the open, the
// delayed feed still shows the previous session, so every name failed as
// "Prices are too old to trust". These cases pin when a pass may start.

describe("scanWarm", () => {
  it("holds a pass back in the first minutes of the session (winter, EST)", () => {
    // Fri 18 Dec 2026, 9:32 ET: when the pass that failed actually started.
    expect(scanWarm(new Date("2026-12-18T14:32:00Z"))).toBe(false);
    expect(scanWarm(new Date("2026-12-18T14:49:00Z"))).toBe(false);
    expect(scanWarm(new Date("2026-12-18T14:50:00Z"))).toBe(true);
    expect(scanWarm(new Date("2026-12-18T19:30:00Z"))).toBe(true);
  });

  it("uses Eastern time in summer too (EDT)", () => {
    expect(scanWarm(new Date("2026-07-15T13:49:00Z"))).toBe(false);
    expect(scanWarm(new Date("2026-07-15T13:50:00Z"))).toBe(true);
  });

  it("is never warm while the market is closed", () => {
    expect(scanWarm(new Date("2026-12-18T13:00:00Z"))).toBe(false); // 8:00 ET
    expect(scanWarm(new Date("2026-12-18T21:05:00Z"))).toBe(false); // after the close
    expect(scanWarm(new Date("2026-12-19T16:00:00Z"))).toBe(false); // Saturday
    expect(scanWarm(new Date("2026-12-25T16:00:00Z"))).toBe(false); // Christmas
  });

  it("warms up 20 minutes after the open", () => {
    expect(SCAN_WARMUP_MINUTES).toBe(20);
  });
});

describe("options-scan cron schedule", () => {
  // Vercel Hobby runs a daily cron at some minute inside its scheduled hour,
  // so every minute of that hour has to be warm, in winter and in summer.
  const crons = (JSON.parse(readFileSync(new URL("../../../vercel.json", import.meta.url), "utf8")) as {
    crons: { path: string; schedule: string }[];
  }).crons;
  const scan = crons.find(c => c.path === "/api/cron/options-scan");

  it("is scheduled", () => {
    expect(scan).toBeDefined();
  });

  it("fires only once the delayed quotes have caught up", () => {
    const hour = Number(scan!.schedule.split(" ")[1]);
    for (const day of ["2026-12-18", "2026-07-15"]) {
      for (let minute = 0; minute < 60; minute++) {
        const at = new Date(`${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
        expect(scanWarm(at), at.toISOString()).toBe(true);
      }
    }
  });
});
