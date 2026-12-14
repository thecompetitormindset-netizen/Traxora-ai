import { describe, expect, it } from "vitest";
import { tickerCandidates } from "../build";

// What a question is *about* is not the same as what the database happens to
// contain. These tests exist because the first version looked up every word
// that was five letters or fewer, and plenty of ordinary words are listed
// companies.

describe("picking the tickers out of a question", () => {
  it("takes a symbol written in capitals", () => {
    expect(tickerCandidates("is NVDA cheap?")).toEqual(["NVDA"]);
  });

  it("takes a symbol written with a dollar sign, in any case", () => {
    expect(tickerCandidates("thoughts on $nvda")).toEqual(["NVDA"]);
  });

  it("does not mistake ordinary words for the companies that share their name", () => {
    // COST is Costco, REAL is Ryman, OPEN and PLAY are both somebody. A
    // lookup cannot catch this, because every one of those rows is real.
    expect(tickerCandidates("what is the real cost of an open play here")).toEqual([]);
  });

  it("is not fooled by a question shouted entirely in capitals", () => {
    // Capitals say nothing when everything is capitals, so the second net —
    // ordinary words are not symbols — is the one that has to hold here.
    expect(tickerCandidates("WHAT IS THE REAL COST OF THIS")).toEqual([]);
  });

  it("still grounds a capitals-typed question that names a real symbol", () => {
    // Plenty of people type like this. It should not cost them the figures.
    expect(tickerCandidates("IS NVDA CHEAP RIGHT NOW")).toEqual(["NVDA"]);
  });

  it("still finds a dollar-marked symbol in a shouted message", () => {
    expect(tickerCandidates("IS $NVDA CHEAP OR NOT")).toEqual(["NVDA"]);
  });

  it("drops abbreviations that are written in capitals but are not symbols", () => {
    expect(tickerCandidates("what does the SEC say about ROE and EPS")).toEqual([]);
  });

  it("keeps a class suffix, which is part of the symbol", () => {
    expect(tickerCandidates("compare BRK.B against it")).toEqual(["BRK.B"]);
  });

  it("asks about at most three companies, however many are named", () => {
    expect(tickerCandidates("AAPL MSFT NVDA AMZN GOOG")).toHaveLength(3);
  });

  it("returns nothing for a question about no company in particular", () => {
    expect(tickerCandidates("how much should i risk on one trade?")).toEqual([]);
  });

  it("does not return the same symbol twice", () => {
    expect(tickerCandidates("NVDA — yes, $NVDA")).toEqual(["NVDA"]);
  });
});
