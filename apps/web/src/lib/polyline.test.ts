import { expect, it } from "vitest";

import { pointFarthestFrom, type LonLat } from "@/lib/polyline";

it("finds where one route strays most from another", () => {
  const usual: LonLat[] = [[103.8, 1.3], [103.81, 1.3], [103.82, 1.3]];
  const detour: LonLat[] = [[103.8, 1.3], [103.805, 1.31], [103.81, 1.33], [103.82, 1.3]];
  expect(pointFarthestFrom(detour, usual)).toEqual([103.81, 1.33]);
});
