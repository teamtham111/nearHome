import { beforeEach, describe, expect, it, vi } from "vitest";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const google = { place_id: "ChIJ-mbc", description: "Mapletree Business City, Singapore", main_text: "Mapletree Business City" };
const oneMap = { place_id: "onemap:1", description: "MBC", main_text: "MBC", formatted_address: "MBC", latitude: 1.27, longitude: 103.79 };

async function setup(answer: (url: string) => Response) {
  const fetchMock = vi.fn(async (url: string) => answer(String(url)));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("window", { setTimeout, clearTimeout, location: { search: "", pathname: "/session/1" } });
  vi.stubGlobal("document", { body: { dataset: {} } });
  const api = await import("./api");
  return { api, urls: () => fetchMock.mock.calls.map(([url]) => String(url)) };
}

const isGoogleUrl = (url: string) => url.includes("/api/v1/places/");

describe("saved place search", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("uses Google's results without asking OneMap", async () => {
    const { api, urls } = await setup(() => json({ suggestions: [google] }));
    expect(await api.searchPlaces("mapletree")).toEqual({ suggestions: [google] });
    expect(urls()).toHaveLength(1);
  });

  it.each([
    ["finds nothing", () => json({ suggestions: [] })],
    ["fails or is at its cap", () => json({ detail: "unavailable" }, 502)],
  ])("asks OneMap when Google %s", async (_name, answer) => {
    const { api } = await setup((url) => (isGoogleUrl(url) ? answer() : json({ suggestions: [oneMap] })));
    expect(await api.searchPlaces("mapletree")).toEqual({ suggestions: [oneMap] });
  });

  it("stops asking for Google once the API says it is switched off", async () => {
    const { api, urls } = await setup((url) => (isGoogleUrl(url) ? json({ detail: "Not found" }, 404) : json({ suggestions: [oneMap] })));
    await api.searchPlaces("mapletree");
    await api.searchPlaces("mapletree b");
    expect(urls().filter(isGoogleUrl)).toHaveLength(1);
  });

  it("adds the address and coordinates once a Google result is picked", async () => {
    const details = { formatted_address: "10 Pasir Panjang Rd, Singapore 117438", latitude: 1.2745, longitude: 103.799 };
    const { api } = await setup(() => json(details));
    expect(await api.resolvePlace(google)).toEqual({
      ...google,
      ...details,
      formatted_address: "Mapletree Business City, 10 Pasir Panjang Rd, Singapore 117438",
    });
    expect(await api.resolvePlace(oneMap)).toBe(oneMap);
  });
});
