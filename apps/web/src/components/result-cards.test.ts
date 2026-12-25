import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BenchmarkCard, TRANSPORT_MEASURES, fairPriceVerdict, groupPct, tonesFor, topBottomLabel } from "@/components/result-cards";
import type { LocationBenchmarks } from "@/lib/api";

describe("topBottomLabel", () => {
  it("says Top for blocks at or above the middle and Bottom below it", () => {
    expect(topBottomLabel(68)).toBe("Top 32%");
    expect(topBottomLabel(50)).toBe("Top 50%");
    expect(topBottomLabel(41)).toBe("Bottom 41%");
    expect(topBottomLabel(100)).toBe("Top 1%");
    expect(topBottomLabel(0)).toBe("Bottom 1%");
    expect(topBottomLabel(null)).toBeNull();
  });
});

describe("fairPriceVerdict", () => {
  it("uses the 2, 5 and 10 percent bands", () => {
    expect(fairPriceVerdict(0.6)).toBe("In line with the estimate");
    expect(fairPriceVerdict(-4)).toBe("Slightly below the estimate");
    expect(fairPriceVerdict(8)).toBe("Above the estimate");
    expect(fairPriceVerdict(26)).toBe("Well above the estimate");
    expect(fairPriceVerdict(null)).toBeNull();
  });
});

describe("tonesFor", () => {
  it("marks the best and worst, and nothing when equal or alone", () => {
    expect(tonesFor([3, 5], true)).toEqual(["worse", "better"]);
    expect(tonesFor([3, 5], false)).toEqual(["better", "worse"]);
    expect(tonesFor([4, 4], true)).toEqual([null, null]);
    expect(tonesFor([4, null], true)).toEqual([null, null]);
  });
});

describe("groupPct", () => {
  it("averages only the available Singapore comparisons", () => {
    const comparison = (pct: number | null, status: "available" | "unavailable" = "available") => ({ status, better_than_pct: pct, strictly_worse: 0, tied: 0, group_size: 100 });
    const benchmarks = {
      status: "available",
      block_key: "1",
      measurements: [
        { key: "a", feature_set: "public_transport", component: "a", label: "a", unit: "minutes", direction: "lower", comparison_phrase: "", value: 1, value_status: "measured", national: comparison(60), town: comparison(60) },
        { key: "b", feature_set: "public_transport", component: "b", label: "b", unit: "minutes", direction: "lower", comparison_phrase: "", value: 1, value_status: "measured", national: comparison(80), town: comparison(80) },
        { key: "c", feature_set: "public_transport", component: "c", label: "c", unit: "minutes", direction: "lower", comparison_phrase: "", value: null, value_status: "unavailable", national: comparison(null, "unavailable"), town: comparison(null, "unavailable") },
      ],
    } as LocationBenchmarks;
    expect(groupPct(benchmarks, ["a", "b", "c"])).toBe(70);
    expect(groupPct(benchmarks, ["c"])).toBeNull();
    expect(groupPct(undefined, ["a"])).toBeNull();
  });
});

describe("BenchmarkCard", () => {
  it("says so in one line when no flat has a ranking", () => {
    const card = (names: string[]) => renderToStaticMarkup(createElement(BenchmarkCard, {
      id: "card", title: "Public transport", intro: "", benchmarks: {}, measures: TRANSPORT_MEASURES,
      flats: names.map((name) => ({ id: name, name })),
    }));
    expect(card(["A", "B"])).toContain("rank these blocks yet.");
    expect(card(["A"])).toContain("rank this block yet.");
    expect(card(["A", "B"])).not.toContain("Not ranked yet");
  });
});
