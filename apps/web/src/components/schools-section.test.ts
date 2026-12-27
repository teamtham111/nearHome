import { expect, it } from "vitest";
import { unmatchedSchools } from "@/components/schools-section";

const found = { score_status: "calculated" as const, matched_named_schools: { "Catholic High": "CATHOLIC HIGH SCHOOL", "Made Up": null } };

it("names the chosen schools no flat could match", () => {
  expect(unmatchedSchools(["Catholic High", "Made Up"], [found, found, { score_status: "missing_input" }, undefined])).toEqual(["Made Up"]);
});

it("says nothing until a flat has results", () => {
  expect(unmatchedSchools(["Made Up"], [{ score_status: "missing_input" }, undefined])).toEqual([]);
});
