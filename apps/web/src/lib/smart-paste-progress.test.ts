import { describe, expect, it } from "vitest";
import { getSmartPasteProgress } from "./smart-paste-progress";

describe("getSmartPasteProgress", () => {
  it("caps in-flight progress below 100%", () => {
    const result = getSmartPasteProgress(120_000, true);
    expect(result.percent).toBeLessThanOrEqual(94);
  });

  it("keeps creeping during long validation waits", () => {
    const result = getSmartPasteProgress(120_000, true);
    expect(result.label).toBe("Validating extracted fields…");
    expect(result.percent).toBeGreaterThan(90);
    expect(result.percent).toBeLessThanOrEqual(94);
  });

  it("moves from preparing to extracting", () => {
    const early = getSmartPasteProgress(800, true);
    expect(early.label).toBe("Preparing content…");

    const extracting = getSmartPasteProgress(5_000, true);
    expect(extracting.label).toBe("Extracting property information…");
    expect(extracting.percent).toBeGreaterThan(18);
  });
});
