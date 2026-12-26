import { describe, expect, it } from "vitest";

import { backupWay, floorsIn, majorRoads, peakTimes } from "@/lib/map-evidence";
import type { EntryWay } from "@/lib/flat-maps-types";
import { sliceBlock } from "@/lib/maps/block-slices";
import { buildResultsPreview } from "@/demo/fixtures";

const way = (id: string, cost: number, lines: string[]): EntryWay => ({ kind: "stop", id, walk: 2, wait: 2, minutes: 4, cost, buses: [], lines });

describe("map evidence", () => {
  it("skips a backup that shares the stop or a bus with the usual way", () => {
    expect(backupWay([way("1", 1, ["bus:50"]), way("1", 2, ["bus:9"]), way("2", 3, ["bus:50", "bus:7"]), way("3", 4, ["bus:7"])])?.id).toBe("3");
    expect(backupWay([way("1", 1, ["bus:50"]), way("2", 3, ["bus:50"])])).toBeNull();
  });

  it("reads the major roads and peak times, with the chosen road first", () => {
    const { comparison } = buildResultsPreview("BOTH");
    const rollup = Object.values(comparison.driving_by_listing)[0];
    expect(majorRoads(rollup).map((road) => road.name)).toEqual(["Marymount Road", "Ang Mo Kio Avenue 1"]);
    expect(peakTimes(rollup).map((time) => time.key)).toEqual(["road", "CBD (Raffles Place)", "Jurong East", "Tampines"]);
  });

  it("reads a floor range, and a blank one", () => {
    expect([floorsIn("07 TO 09"), floorsIn("12"), floorsIn(""), floorsIn(null)]).toEqual([[7, 9], [12, 12], null, null]);
  });
});

describe("sliceBlock", () => {
  it("cuts a long block into equal parts along its length", () => {
    const slices = sliceBlock([[103.85, 1.35], [103.851, 1.35], [103.851, 1.3501], [103.85, 1.3501], [103.85, 1.35]], 2);
    expect(slices).toHaveLength(2);
    const lons = slices.map((slice) => slice.centre[0]).sort();
    expect(lons[0]).toBeCloseTo(103.85025, 4);
    expect(lons[1]).toBeCloseTo(103.85075, 4);
  });
});
