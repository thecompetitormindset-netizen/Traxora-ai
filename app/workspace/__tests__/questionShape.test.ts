import { describe, expect, it } from "vitest";
import { asksAboutYou, wantsAnIdea, wantsNews } from "../build";

// What a question needs to be answered well is not the same for every
// question. These two decide what gets fetched and handed to the model, so
// being wrong either way has a cost: too eager and a private record rides
// along with a question that had nothing to do with it; too shy and the
// answer is a guess when the figures were sitting right there.

describe("whether a question is about the person asking", () => {
  it("knows a question about their own position", () => {
    expect(asksAboutYou("should i buy more NVDA?")).toBe(true);
    expect(asksAboutYou("how am i doing")).toBe(true);
    expect(asksAboutYou("what are my open trades")).toBe(true);
    expect(asksAboutYou("are we down this month")).toBe(true);
  });

  it("leaves their record out of a question that is not about them", () => {
    // Padding every question with someone's trading history would be both a
    // leak and a distraction.
    expect(asksAboutYou("is NVDA cheap?")).toBe(false);
    expect(asksAboutYou("what does price to book mean")).toBe(false);
    expect(asksAboutYou("how does the market look today")).toBe(false);
  });

  it("is not fooled by an i inside another word", () => {
    expect(asksAboutYou("explain liquidation value")).toBe(false);
    expect(asksAboutYou("which industry is it in")).toBe(false);
  });
});

describe("whether a question wants an idea rather than a verdict", () => {
  it("knows a question looking for something to look at", () => {
    expect(wantsAnIdea("what looks cheap right now")).toBe(true);
    expect(wantsAnIdea("any undervalued companies?")).toBe(true);
    expect(wantsAnIdea("what should i be looking at")).toBe(true);
    expect(wantsAnIdea("give me some ideas")).toBe(true);
  });

  it("does not treat an explanation as a request for picks", () => {
    expect(wantsAnIdea("what does book value mean")).toBe(false);
    expect(wantsAnIdea("how much should i risk per trade")).toBe(false);
  });
});

describe("whether a question is about now rather than about the accounts", () => {
  it("knows a question about something that just happened", () => {
    // A filing is a year old the day it is published, so answering this from
    // one — however accurate — answers a different question.
    expect(wantsNews("why did NVDA drop today?")).toBe(true);
    expect(wantsNews("any news on AAPL")).toBe(true);
    expect(wantsNews("what happened this week")).toBe(true);
    expect(wantsNews("why is the market falling")).toBe(true);
  });

  it("does not fetch headlines for a question the accounts answer", () => {
    expect(wantsNews("is NVDA cheap?")).toBe(false);
    expect(wantsNews("what does price to book mean")).toBe(false);
    expect(wantsNews("how much debt does it carry")).toBe(false);
  });
});
