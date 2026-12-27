import { expect, it } from "vitest";
import { currentPriorities } from "./priorities";

it("puts value for money where price vs budget was", () => {
  expect(currentPriorities(["SPACE", "AFFORDABILITY"])).toEqual(["SPACE", "FAIR_PRICE"]);
});

it("keeps a priority once when both were picked", () => {
  expect(currentPriorities(["AFFORDABILITY", "SPACE", "FAIR_PRICE"])).toEqual(["FAIR_PRICE", "SPACE"]);
});
