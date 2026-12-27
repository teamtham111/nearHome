import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import bundled from "@/data/nearby-amenities.json";

const stored = { places: [{ name: "Lee Family Clinic", kind: "Clinic", detail: "", at: [1.33, 103.85] }], blocks: {}, postal: {}, sources: ["OpenStreetMap", "Google Maps"] };

async function setup(answer: () => Response, token = "secret") {
  vi.stubEnv("AMENITY_DATA_TOKEN", token);
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, ...(await import("./amenity-data")) };
}

describe("amenityData", () => {
  beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("uses the file in the repository until a token is set", async () => {
    const { amenityData, fetchMock } = await setup(() => Response.json(stored), "");
    expect(await amenityData()).toEqual(bundled);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads the stored data once, even for requests at the same time", async () => {
    const { amenityData, fetchMock } = await setup(() => Response.json(stored));
    expect(await Promise.all([amenityData(), amenityData()])).toEqual([stored, stored]);
    await amenityData();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("X-Amenity-Token")).toBe("secret");
  });

  it("falls back to the file when the API fails, and tries again a minute later", async () => {
    let working = false;
    const { amenityData, fetchMock } = await setup(() => (working ? Response.json(stored) : new Response("", { status: 503 })));
    expect(await amenityData()).toEqual(bundled);
    await amenityData();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    working = true;
    vi.advanceTimersByTime(61_000);
    expect(await amenityData()).toEqual(stored);
  });
});
