import { expect, it } from "vitest";

import { oncePerStop } from "@/components/transport-section";
import type { EntryWay } from "@/lib/flat-maps-types";

const way = (id: string, minutes: number, buses: string[]): EntryWay => ({ kind: "stop", id, walk: 1, wait: minutes - 1, minutes, cost: minutes, buses, lines: buses });

it("lists a stop once, with its quickest time and all its buses", () => {
  expect(oncePerStop([way("66379", 1, ["22", "43"]), way("66371", 3, ["22"]), way("66379", 4, ["43", "147"])])).toMatchObject([
    { id: "66379", minutes: 1, buses: ["22", "43", "147"] },
    { id: "66371", minutes: 3, buses: ["22"] },
  ]);
});
