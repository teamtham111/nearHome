import { describe, expect, it } from "vitest";

import data from "@/data/nearby-amenities.json";
import { flatAmenities } from "@/lib/amenity-trips";
import { AMENITY_GROUPS, MODE_LIMITS, TRAVEL_MODES, distanceText, findBlock, type AmenityData } from "@/lib/nearby-amenities";

const amenities = data as unknown as AmenityData;
const bishan = findBlock(amenities, "Blk 214 Bishan Street 23, Singapore")!;

describe("findBlock", () => {
  it("finds a block by address or postal code, and says when it isn't in the register", () => {
    const postal = Object.keys(amenities.postal).find((code) => amenities.postal[code] === "214|BISHAN STREET 23");
    expect(findBlock(amenities, `Somewhere ${postal}`)).toEqual(bishan);
    expect(findBlock(amenities, "1 Nowhere Road")).toBeNull();
  });
});

describe("flatAmenities", () => {
  it.each(TRAVEL_MODES)("lists places closest first and within the limit, going by %s", (mode) => {
    const { groups } = flatAmenities(amenities, bishan, mode);
    for (const group of AMENITY_GROUPS) {
      const { within, list } = groups[group];
      const minutes = list.map((place) => place.minutes);
      expect(list.length).toBeGreaterThan(0);
      expect(minutes).toEqual([...minutes].sort((a, b) => a - b));
      expect(within).toBeGreaterThanOrEqual(list.length);
      expect(Math.max(...minutes)).toBeLessThanOrEqual(MODE_LIMITS[mode]);
    }
  });

  it("reaches more places by public transport than on foot, and says how to get there", () => {
    const [walk, transit] = (["walk", "transit"] as const).map((mode) => flatAmenities(amenities, bishan, mode).groups.shopping);
    expect(transit.within).toBeGreaterThan(walk.within);
    expect(transit.list.some((place) => place.legs?.some((leg) => leg.kind === "bus" || leg.kind === "train"))).toBe(true);
  });

  it("leaves schools to their own section, and leaves out the private Istana grounds", () => {
    expect(Object.keys(flatAmenities(amenities, bishan, "walk").groups)).toEqual(["shopping", "healthcare", "parks"]);
    expect(amenities.places.some((place) => place.name === "Domain of the Istana")).toBe(false);
  });
});

describe("distanceText", () => {
  it("switches to kilometres at 1 km", () => {
    expect([distanceText(610), distanceText(1240)]).toEqual(["610 m", "1.2 km"]);
  });
});
