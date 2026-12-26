import { expect, it } from "vitest";

import { areasWithin, busEnd, busPlaces, oncePerStop } from "@/components/transport-section";
import type { AreaBus, BusTrip, EntryWay, TransportFlat } from "@/lib/flat-maps-types";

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

it("takes the direct bus to an area when it fits the time, and a quicker change when it doesn't", () => {
  const way = (minutes: number, buses: string[]) => ({ minutes, legs: buses.map((number) => ({ bus: number, to: "", at: [103.8, 1.3] as [number, number], line: "" })) });
  const trips: BusTrip[] = [
    { name: "Bishan", at: [103.85, 1.35], walk: 11, ways: [] },
    { name: "Sengkang", at: [103.89, 1.39], walk: null, ways: [way(51, ["50"]), way(44, ["53", "80"])] },
    { name: "Bedok", at: [103.93, 1.32], walk: null, ways: [way(59, ["53", "24"])] },
  ];
  const summary = (limit: number) => { const { count, direct, change } = areasWithin({ trips } as TransportFlat, limit); return [count, direct.length, change.length]; };
  expect(summary(30)).toEqual([1, 0, 0]);
  expect(summary(45)).toEqual([2, 0, 1]);
  expect(summary(60)).toEqual([3, 1, 1]);
});
