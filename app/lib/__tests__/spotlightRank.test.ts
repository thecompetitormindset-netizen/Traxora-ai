import { describe, it, expect } from "vitest";
import { rankIntents } from "@/app/workspace/page";

// The ranking is the whole interface. If two letters do not land on the thing
// you meant, a screen with only a text field is worse than a menu.

type I = Parameters<typeof rankIntents>[0][number];
const list: I[] = [
  { kind: "answer", id: "u", label: "undervalued", blurb: "Companies cheap against their own audited filings", run: async () => ({ title: "x" }) },
  { kind: "answer", id: "m", label: "the market",  blurb: "Where the big indexes stand",  run: async () => ({ title: "x" }) },
  { kind: "answer", id: "n", label: "news",        blurb: "What is being written",        run: async () => ({ title: "x" }) },
  { kind: "tool",   id: "p", label: "practice trading", blurb: "Trade with fake money",   href: "/paper" },
  { kind: "tool",   id: "j", label: "journal",     blurb: "What you did, and why",        href: "/journal" },
  { kind: "tool",   id: "s", label: "settings",    blurb: "Keys, preferences",            href: "/settings" },
];
const names = (q: string) => rankIntents(list, q).map(i => i.label);

describe("rankIntents", () => {
  it("offers nothing for an empty query", () => {
    expect(rankIntents(list, "")).toEqual([]);
    expect(rankIntents(list, "   ")).toEqual([]);
  });

  it("puts a name that starts with the query first", () => {
    expect(names("und")[0]).toBe("undervalued");
    expect(names("jour")[0]).toBe("journal");
    expect(names("set")[0]).toBe("settings");
  });

  it("finds a name by letters in order but not adjacent", () => {
    expect(names("unv")).toContain("undervalued");
  });

  it("falls back to the description when the name does not match", () => {
    // Nothing is called "audited"; undervalued's description says so.
    expect(names("audited")).toEqual(["undervalued"]);
  });

  it("ranks a name match above a description match", () => {
    const r = names("news");
    expect(r[0]).toBe("news");
  });

  it("is case-insensitive and ignores surrounding space", () => {
    expect(names("  NEWS ")[0]).toBe("news");
  });

  it("returns nothing when nothing is called that", () => {
    expect(names("zzzqqq")).toEqual([]);
  });

  it("can reach everything by typing its own name", () => {
    for (const i of list) expect(names(i.label)[0]).toBe(i.label);
  });

  // Tools and answers rank together: you should not have to know which is
  // which to find the thing you want.
  it("ranks tools and answers in one list", () => {
    const r = names("tra");   // "practice trading" contains it
    expect(r).toContain("practice trading");
  });
});
