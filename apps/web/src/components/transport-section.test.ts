import { expect, it } from "vitest";

import { busEnd, busPlaces, oncePerStop } from "@/components/transport-section";
import type { AreaBus, EntryWay } from "@/lib/flat-maps-types";

const way = (id: string, minutes: number, buses: string[]): EntryWay => ({ kind: "stop", id, walk: 1, wait: minutes - 1, minutes, cost: minutes, buses, lines: buses });

it("lists a stop once, with its quickest time and all its buses", () => {
  expect(oncePerStop([way("66379", 1, ["22", "43"]), way("66371", 3, ["22"]), way("66379", 4, ["43", "147"])])).toMatchObject([
    { id: "66379", minutes: 1, buses: ["22", "43", "147"] },
    { id: "66371", minutes: 3, buses: ["22"] },
  ]);
});

const bus = (number: string, to: string, end: string, loop = false): AreaBus => ({ number, to, end, loop, every: 10, partDay: false, tip: [103.8, 1.3], km: 2, line: "" });

it("groups the direct buses by the place they end up", () => {
  const places = busPlaces([
    { name: "Hougang and Serangoon", buses: [bus("107", "Hougang", "Hougang Central interchange"), bus("103", "Serangoon", "Serangoon interchange")] },
    { name: "Serangoon", buses: [bus("43A", "Serangoon", "Serangoon station"), bus("103", "Serangoon", "Serangoon interchange")] },
  ]);
  expect(places.map((place) => [place.name, place.buses.map((item) => item.number)])).toEqual([["Serangoon", ["43A", "103"]], ["Hougang", ["107"]]]);
});

it("names a bus's last stop, with the area when the stop alone says little", () => {
  expect(busEnd(bus("156", "Clementi", "Clementi interchange"))).toBe("Clementi interchange");
  expect(busEnd(bus("70A", "Promenade", "opposite The Ritz-Carlton"))).toBe("Opposite The Ritz-Carlton, Promenade");
  expect(busEnd(bus("53", "Changi Airport", "Bishan interchange", true))).toBe("Changi Airport, then back to Bishan interchange");
});
