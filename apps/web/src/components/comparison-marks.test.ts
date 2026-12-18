import { describe, expect, it } from "vitest";
import { markLine } from "./comparison-view";

describe("markLine", () => {
  it("marks the lower price better", () => {
    expect(markLine([838000, 598888], false)).toEqual(["worse", "better"]);
  });
  it("marks the larger area better and leaves the middle flat unmarked", () => {
    expect(markLine([112, 65, 90], true)).toEqual(["better", "worse", null]);
  });
  it("leaves equal values and lines with one value unmarked", () => {
    expect(markLine([5, 5], true)).toEqual([null, null]);
    expect(markLine([5, null], true)).toEqual([null, null]);
  });
});
