import { describe, expect, it } from "vitest";

import { backupDrive, backupWay, floorsIn, majorRoads, measuredWays, peakTimes } from "@/lib/map-evidence";
import type { ModelRollupData } from "@/lib/api";
import { encodeLine } from "@/lib/polyline";
import type { EntryWay } from "@/lib/flat-maps-types";
import { sliceBlock } from "@/lib/maps/block-slices";
import { buildResultsPreview } from "@/demo/fixtures";

const way = (id: string, cost: number, lines: string[]): EntryWay => ({ kind: "stop", id, walk: 2, wait: 2, minutes: 4, cost, buses: [], lines });

describe("map evidence", () => {
  it("skips a backup that shares the stop or a bus with the usual way", () => {
    expect(backupWay([way("1", 1, ["bus:50"]), way("1", 2, ["bus:9"]), way("2", 3, ["bus:50", "bus:7"]), way("3", 4, ["bus:7"])])?.id).toBe("3");
    expect(backupWay([way("1", 1, ["bus:50"]), way("2", 3, ["bus:50"])])).toBeNull();
  });

  it("doesn't count the same bus at the next stop as a backup, on its own or on the way to a train", () => {
    const stop = (code: string, cost: number, more: object) => ({ bus_stop_code: code, corridor_id: `CORRIDOR:TRUNK:${code}`, generalised_access_cost: cost, total_expected_minutes: cost, ...more });
    const usual = stop("53241", 5, { services: [{ service: "54", direction: 1 }] });
    const evidence = [{ bus_stop_code: "53241", services: [{ service: "54" }, { service: "156" }] }, usual, stop("54539", 5.5, { services: [{ service: "156", direction: 1 }] }), stop("54531", 6, { services: [{ service: "54", direction: 2 }] }), stop("54009", 7, { direct_lines: ["NSL"], feeder_services: [{ service: "54", direction: 1 }] }), stop("54321", 8, { services: [{ service: "13", direction: 1 }] })];
    const ways = measuredWays({ components: [{ name: "access", value: { selected_access_path: usual }, evidence }] } as unknown as ModelRollupData);
    expect(ways && backupWay(ways)?.id).toBe("54321");
  });

  it("lists only buses that call at the stop, not ones a trip changes to", () => {
    const usual = { bus_stop_code: "53241", generalised_access_cost: 5, total_expected_minutes: 5, services: [{ service: "156" }] };
    const toStation = { ...usual, generalised_access_cost: 20, access_mode: "feeder_bus", services: undefined, direct_lines: ["TEL"], feeder_services: [{ service: "156" }, { service: "163" }] };
    const shown = (evidence: object[]) => measuredWays({ components: [{ name: "access", value: { selected_access_path: usual }, evidence }] } as unknown as ModelRollupData)?.map((way) => way.buses);
    expect(shown([{ path_type: "walk_to_bus_stop", bus_stop_code: "53241", services: [{ service: "50" }, { service: "156" }] }, usual, toStation])).toEqual([["156"], ["156"]]);
    expect(shown([usual, toStation])).toEqual([["156"], []]);
  });

  it("can use a bus the usual trip only changes to later as the backup", () => {
    const usual = { bus_stop_code: "53241", generalised_access_cost: 20, total_expected_minutes: 20, access_mode: "feeder_bus", feeder_services: [{ service: "156" }, { service: "163" }] };
    const other = { bus_stop_code: "54531", generalised_access_cost: 21, total_expected_minutes: 21, services: [{ service: "163" }] };
    const evidence = [{ path_type: "walk_to_bus_stop", bus_stop_code: "53241", services: [{ service: "156" }] }, usual, other];
    const ways = measuredWays({ components: [{ name: "access", value: { selected_access_path: usual }, evidence }] } as unknown as ModelRollupData);
    expect(ways && backupWay(ways)?.id).toBe("54531");
  });

  it("reads the major roads and peak times, with the chosen road first", () => {
    const { comparison } = buildResultsPreview("BOTH");
    const rollup = Object.values(comparison.driving_by_listing)[0];
    expect(majorRoads(rollup).map((road) => road.name)).toEqual(["Bukit Panjang Road"]);
    expect(backupDrive(rollup)).toMatchObject({ name: "Bukit Panjang Road", minutes: 7 });
    expect(majorRoads(Object.values(comparison.driving_by_listing)[1]).map((road) => road.name)).toEqual(["Yio Chu Kang Link", "Upper Serangoon Road"]);
    expect(peakTimes(rollup).map((time) => time.key)).toEqual(["road", "CBD (Raffles Place)"]);
  });

  it("takes the quickest drive that avoids at least a third of the usual one as the backup road", () => {
    const north = encodeLine([[103.85, 1.35], [103.85, 1.36]]);
    const drive = (name: string, minutes: number, line: string, more = {}) => ({ sla_major_road_name: name, baseline_driving_duration_minutes: minutes, encoded_polyline: line, ...more });
    const rollup = (...evidence: unknown[]) => ({ components: [{ name: "major_road_access", value: {}, evidence }] }) as unknown as ModelRollupData;
    const usual = drive("PIE", 2, north, { selected: true });
    const sameWay = drive("CTE", 3, encodeLine([[103.85, 1.35], [103.85, 1.358], [103.86, 1.358]]));
    const otherPath = drive("PIE", 4, encodeLine([[103.85, 1.35], [103.85, 1.353], [103.86, 1.353], [103.86, 1.36]]));
    expect(backupDrive(rollup(usual, otherPath, sameWay))).toMatchObject({ name: "PIE", minutes: 4 });
    expect(backupDrive(rollup(usual, sameWay))).toBeNull();
    expect(backupDrive(rollup(usual))).toBeNull();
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
