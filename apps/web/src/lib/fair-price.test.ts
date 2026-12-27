import { describe, expect, it } from "vitest";

import { displayedComparables, formatValuationDifference } from "./fair-price";

describe("valuation difference", () => {
  it("describes asking price above the estimate using estimate denominator", () => {
    const difference = formatValuationDifference(850_000, 838_252);
    expect(difference.kind).toBe("above");
    expect(difference.amount).toBe(11_748);
    expect(difference.percentage).toBeCloseTo(1.4015, 4);
    expect(difference.label).toBe("S$11,748 above estimate · 1.4%");
  });

  it("handles below, equal, missing and invalid estimates", () => {
    expect(formatValuationDifference(830_000, 838_000).label).toBe("S$8,000 below estimate · 1.0%");
    expect(formatValuationDifference(838_000, 838_000).label).toBe("Matches estimate");
    expect(formatValuationDifference(null, 838_000).label).toBe("Asking price unavailable");
    expect(formatValuationDifference(838_000, 0).label).toBe("Asking price unavailable");
  });
});

describe("similar sales", () => {
  it("caps displayed comparables and orders ties by recency then ID", () => {
    const rows = Array.from({ length: 12 }, (_, index) => ({
      transaction_id: String(12 - index),
      transaction_date: index < 2 ? "2026-01" : `2025-${String(index + 1).padStart(2, "0")}`,
      similarity: index < 2 ? 0.2 : 0.1,
    }));
    const result = { displayed_comparables: rows };
    expect(displayedComparables(result)).toHaveLength(10);
    expect(displayedComparables(result).slice(0, 2).map((row) => row.transaction_id)).toEqual(["11", "12"]);
  });
});
