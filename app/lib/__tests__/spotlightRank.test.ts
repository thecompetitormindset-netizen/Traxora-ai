import { describe, it, expect } from "vitest";
import { rank } from "@/app/workspace/page";
import { ALL_SECTIONS } from "@/app/workspace/sections";

// The ranking is the whole interface. If two letters do not land on the thing
// you meant, a search-only app is worse than a menu.

const names = (q: string) => rank(ALL_SECTIONS, q).map(s => s.label);

describe("rank", () => {
  it("offers nothing for an empty query", () => {
    expect(rank(ALL_SECTIONS, "")).toEqual([]);
    expect(rank(ALL_SECTIONS, "   ")).toEqual([]);
  });

  it("puts a name that starts with the query first", () => {
    expect(names("mar")[0]).toBe("Market");
    expect(names("jour")[0]).toBe("Journal");
    expect(names("set")[0]).toBe("Settings");
  });

  // The case that decides whether two letters are enough.
  it("prefers the name that begins with the letters over one that merely contains them", () => {
    const r = names("ma");
    expect(r[0]).toBe("Market");
    // Compare matches only as a loose subsequence (c-o-M-p-A-re), so it must
    // rank below the names that actually begin with the letters.
    expect(r.indexOf("Market")).toBeLessThan(r.indexOf("Compare"));
    expect(r.indexOf("Market mood")).toBeLessThan(r.indexOf("Compare"));
  });

  it("finds a name by letters that are in order but not adjacent", () => {
    expect(names("unv")).toContain("Undervalued");
    expect(names("hstry")).toContain("History");
  });

  it("falls back to the description when nothing matches the name", () => {
    // No section is called "audited"; Undervalued's description says so.
    expect(names("audited")).toEqual(["Undervalued"]);
  });

  it("ranks a name match above a description match", () => {
    const r = names("new");
    expect(r[0]).toBe("New listings");
  });

  it("is case-insensitive and ignores surrounding space", () => {
    expect(names("  MARKET ")[0]).toBe("Market");
  });

  it("returns nothing when nothing is called that", () => {
    expect(names("zzzzqq")).toEqual([]);
  });

  it("can reach every section by typing its own name", () => {
    for (const s of ALL_SECTIONS) {
      expect(names(s.label)[0]).toBe(s.label);
    }
  });

  // A single letter should still be useful rather than returning everything
  // in arbitrary order. Ties among the names that begin with it are broken
  // alphabetically, so the order is at least stable and predictable.
  it("puts every section starting with the letter ahead of the rest", () => {
    const r = names("s");
    const starters = r.filter(n => n.toLowerCase().startsWith("s"));
    expect(starters).toEqual(["Settings", "Signals", "Sports", "Stocks"]);
    const lastStarter = r.indexOf(starters[starters.length - 1]);
    const firstOther = r.findIndex(n => !n.toLowerCase().startsWith("s"));
    if (firstOther !== -1) expect(lastStarter).toBeLessThan(firstOther);
  });
});
