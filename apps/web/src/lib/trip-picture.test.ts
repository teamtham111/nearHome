import { describe, expect, it } from "vitest";

import type { LonLat } from "@/lib/polyline";
import { halfway, tripPicture } from "@/lib/trip-picture";
import type { TripStep } from "@/lib/trips";

const step = (kind: TripStep["kind"], line: string, path: LonLat[]): TripStep => ({ kind, line, path, minutes: 5, text: "", note: "", from: kind === "train" ? "Bishan station" : "" });
const [home, station, change, end]: LonLat[] = [[103.85, 1.36], [103.85, 1.35], [103.85, 1.3], [103.86, 1.28]];

describe("tripPicture", () => {
  it("draws each train and bus in its colour, with an icon halfway", () => {
    const picture = tripPicture({ minutes: 20, steps: [step("walk", "", [home, station]), step("wait", "", []), step("train", "NSL", [station, change]), step("bus", "10", [change, end])] }, "Work");
    expect(picture).toMatchObject({ home, routes: [{ colour: "#d42e12" }, { colour: "#0b6f8a" }], walks: [{ line: [home, station] }] });
    expect(picture?.icons?.map((icon) => icon.text)).toEqual(["NSL", "10"]);
    expect(picture?.tags?.map((tag) => tag.text)).toEqual(["Bishan station", "Change here", "Work\n20 min"]);
  });

  it("puts the length on a drive, and has nothing to draw without a path", () => {
    expect(tripPicture({ minutes: 20, steps: [step("drive", "", [home, end])] }, "Work")?.icons?.[0].text).toBe("9 km");
    expect(tripPicture({ minutes: 20, steps: [step("drive", "", [])] }, "Work")).toBeNull();
  });

  it("finds the middle of a line by distance", () => {
    expect(halfway([[103.8, 1.3], [103.8, 1.31], [103.8, 1.4]])[1]).toBeCloseTo(1.35);
    expect(halfway([home, home])).toEqual(home);
  });
});
