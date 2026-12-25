import { describe, expect, it } from "vitest";

import data from "@/data/nearby-amenities.json";
import { MAP_HEIGHT, MAP_WIDTH, distanceText, flatAmenities, mapView, type AmenityData } from "@/lib/nearby-amenities";

const amenities = data as unknown as AmenityData;

describe("flatAmenities", () => {
  it("lists the nearest places first, by address or postal code", () => {
    const flat = flatAmenities(amenities, "Blk 214 Bishan Street 23, Singapore");
    const { nearest, within } = flat!.groups.shopping;
    expect(nearest).toHaveLength(6);
    expect(nearest.map((place) => place.metres)).toEqual([...nearest.map((place) => place.metres)].sort((a, b) => a - b));
    expect(within).toBeGreaterThanOrEqual(nearest.filter((place) => place.minutes <= 15).length);
    const postal = Object.keys(amenities.postal).find((code) => amenities.postal[code] === "214|BISHAN STREET 23");
    expect(flatAmenities(amenities, `Somewhere ${postal}`)).toEqual(flat);
  });

  it("says when a block isn't in the register", () => {
    expect(flatAmenities(amenities, "1 Nowhere Road")).toBeNull();
  });
});

describe("mapView", () => {
  const home: [number, number] = [1.35751, 103.8483];

  it("covers the whole map with tiles and keeps every pin on it", () => {
    const places: Array<[number, number]> = [[1.3506, 103.8487], [1.3507, 103.8488], [1.3506, 103.8487], [1.36, 103.846]];
    const { tiles, pins, home: at } = mapView(home, places);
    expect(Math.min(...tiles.map((tile) => tile.left))).toBeLessThanOrEqual(0);
    expect(Math.min(...tiles.map((tile) => tile.top))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((tile) => tile.left + tile.size))).toBeGreaterThanOrEqual(MAP_WIDTH);
    expect(Math.max(...tiles.map((tile) => tile.top + tile.size))).toBeGreaterThanOrEqual(MAP_HEIGHT);
    expect(tiles.length).toBeLessThan(20);
    for (const [x, y] of pins) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(MAP_WIDTH);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(MAP_HEIGHT);
    }
    // Places in the same mall get pins that don't cover each other or the flat.
    pins.forEach((pin, index) => [at, ...pins.slice(0, index)].forEach((other) => expect(Math.hypot(pin[0] - other[0], pin[1] - other[1])).toBeGreaterThan(24)));
  });

  it("still draws a map when nothing is nearby", () => {
    const { tiles, pins } = mapView(home, []);
    expect(tiles.length).toBeGreaterThan(0);
    expect(pins).toEqual([]);
  });
});

describe("distanceText", () => {
  it("switches to kilometres at 1 km", () => {
    expect([distanceText(610), distanceText(1240)]).toEqual(["610 m", "1.2 km"]);
  });
});
