import { describe, expect, it } from "vitest";
import { findMissingResults, missingResultSentence } from "./missing-results";

describe("missing results", () => {
  const scores: Record<string, Record<string, number>> = { a: { SPACE: 0, FAIR_PRICE: 60 }, b: { SPACE: 70 }, c: {} };
  const of = (id: string) => scores[id];

  it("lists only the flats without a score, and treats a score of 0 as a result", () => {
    expect(findMissingResults(["a", "b", "c"], ["SPACE", "FAIR_PRICE"], of)).toEqual([
      { listingId: "b", priorities: ["FAIR_PRICE"], unranked: false },
      { listingId: "c", priorities: ["SPACE", "FAIR_PRICE"], unranked: true },
    ]);
  });

  it("says nothing when no priority is picked", () => {
    expect(findMissingResults(["a", "c"], [], of)).toEqual([]);
  });

  it("names the flat and what is missing", () => {
    expect(missingResultSentence("420D Northshore Drive", ["Fair price"], false))
      .toBe("420D Northshore Drive has no result for fair price, so it is ranked on your other priorities only.");
    expect(missingResultSentence("Flat C", ["Space", "Fair price"], true))
      .toBe("Flat C has no result for space or fair price, so it isn't ranked.");
  });
});
