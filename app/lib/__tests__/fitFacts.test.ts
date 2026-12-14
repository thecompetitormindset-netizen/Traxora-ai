import { describe, expect, it } from "vitest";
import { fitFacts } from "../fitFacts";

// The obvious way to cap a prompt — slice(0, n) — can land in the middle of
// "$130.50bn" and hand the model "$130.5", which it then quotes as a figure
// read from a filing. A wrong number that looks sourced is worse than no
// number at all, so the cut lands between blocks or not at all.

const block = (name: string, len: number) => `${name}\n  ${"x".repeat(len)}`;

describe("fitting the facts into the prompt", () => {
  it("leaves a block that already fits completely alone", () => {
    const raw = "COMPANY NVDA\n  revenue $130.50bn";
    expect(fitFacts(raw, 6000)).toBe(raw);
  });

  it("drops whole blocks rather than cutting one in half", () => {
    const a = block("COMPANY AAA", 300);
    const b = block("COMPANY BBB", 300);
    const out = fitFacts([a, b].join("\n\n"), 400);
    expect(out).toContain(a);
    expect(out).not.toContain("COMPANY BBB");
  });

  it("never returns more than the limit", () => {
    const raw = Array.from({ length: 10 }, (_, i) => block(`COMPANY ${i}`, 400)).join("\n\n");
    expect(fitFacts(raw, 1000)!.length).toBeLessThanOrEqual(1000);
  });

  it("says that something was left out, because that is a different claim", () => {
    const raw = [block("A", 300), block("B", 300)].join("\n\n");
    expect(fitFacts(raw, 400)).toContain("left out to fit");
  });

  it("sends nothing at all when not even the first block fits whole", () => {
    // Half a block is half a number. Better to answer from general knowledge
    // and say so than to quote a figure that was cut.
    expect(fitFacts(block("COMPANY AAA", 5000), 100)).toBeNull();
  });

  it("keeps every figure in the blocks it does keep", () => {
    const a = "COMPANY AAA\n  revenue $130.50bn, profit $72.88bn";
    const b = block("COMPANY BBB", 9000);
    const out = fitFacts([a, b].join("\n\n"), 300)!;
    expect(out).toContain("$130.50bn");
    expect(out).toContain("$72.88bn");
  });
});
