import { expect, it } from "vitest";

import { areasWithin, busesWithin, oncePerStop, transportPicture } from "@/components/transport-section";
import type { BusTrip, EntryWay, TransportFlat } from "@/lib/flat-maps-types";

const way = (id: string, minutes: number, buses: string[]): EntryWay => ({ kind: "stop", id, walk: 1, wait: minutes - 1, minutes, cost: minutes, buses, lines: buses });

it("lists a stop once, with its quickest time and all its buses", () => {
  expect(oncePerStop([way("66379", 1, ["22", "43"]), way("66371", 3, ["22"]), way("66379", 4, ["43", "147"])])).toMatchObject([
    { id: "66379", minutes: 1, buses: ["22", "43", "147"] },
    { id: "66371", minutes: 3, buses: ["22"] },
  ]);
});

it("takes the direct bus to an area when it fits the time, and a quicker change when it doesn't", () => {
  const way = (minutes: number, buses: string[]) => ({ minutes, legs: buses.map((number) => ({ bus: number, to: "", at: [103.8, 1.3] as [number, number], line: "" })) });
  const trips: BusTrip[] = [
    { name: "Bishan", at: [103.85, 1.35], walk: 11, buses: [], ways: [] },
    { name: "Sengkang", at: [103.89, 1.39], walk: null, buses: [{ number: "50", minutes: 51, end: "Punggol", line: "" }, { number: "88", minutes: 58, end: "Pasir Ris", line: "" }], ways: [way(51, ["50"]), way(44, ["53", "80"])] },
    { name: "Bedok", at: [103.93, 1.32], walk: null, buses: [], ways: [way(59, ["53", "24"])] },
  ];
  const summary = (limit: number) => { const { directCount, count, direct, change } = areasWithin({ trips } as TransportFlat, limit); return [directCount, count, direct.length, change.length]; };
  expect(summary(30)).toEqual([1, 1, 0, 0]);
  expect(summary(45)).toEqual([1, 2, 0, 1]);
  expect(summary(60)).toEqual([2, 3, 1, 1]);
  expect([51, 57, 60].map((limit) => busesWithin(trips[1], limit).map((bus) => bus.number))).toEqual([["50"], ["50"], ["50", "88"]]);
});

it("draws the walk to the stop picked in the list, or to the usual stop", () => {
  const spots = { "66379": { name: "Blk 206", at: [103.87, 1.35] }, "66371": { name: "Opp Blk 206", at: [103.88, 1.36] } };
  const flat = { at: [103.8, 1.3], ways: [way("66379", 1, ["22"]), way("66999", 2, ["9"]), way("66371", 3, ["70"])], spots } as unknown as TransportFlat;
  const drawn = (picked: string | null) => { const { walks, pins } = transportPicture("first", flat, undefined, picked, 60); return [walks?.map(({ line }) => line[1]), pins?.map(({ text, on }) => [text, on])]; };
  expect(drawn(null)).toEqual([[[103.87, 1.35]], [["1", false], ["3", false]]]);
  expect(drawn("66371")).toEqual([[[103.88, 1.36]], [["1", false], ["3", true]]]);
});
