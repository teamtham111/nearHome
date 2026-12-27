// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NearbyAmenities } from "@/components/nearby-amenities";
import type { Picture } from "@/lib/maps/flat-map";
import type { FlatAmenities } from "@/lib/nearby-amenities";

vi.mock("@/components/map-stage", () => ({
  useNearView: () => true,
  StreetMap: ({ picture, onPin }: { picture: Picture; onPin: (index: number) => void }) => <>{picture.pins?.map((pin, index) => <button key={index} type="button" aria-pressed={Boolean(pin.on)} onClick={() => onPin(index)}>Pin {pin.text}</button>)}</>,
}));

const place = (name: string, metres: number) => ({ name, kind: "Mall", detail: "A Street", at: [103.85, 1.355] as [number, number], metres, minutes: Math.round(metres / 80) });
const flat: FlatAmenities = {
  at: [103.8483, 1.35751],
  groups: { shopping: { within: 2, list: [place("Big Mall", 320), place("Far Mall", 1120)] }, healthcare: { within: 0, list: [] }, parks: { within: 1, list: [place("A Park", 80)] } },
};
const onOpen = vi.fn();
const flats = [{ id: "a", name: "Flat A", address: "1 A Street" }, { id: "b", name: "Flat B", address: "2 B Street" }];

function show(open = 0) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><NearbyAmenities flats={flats} open={open} onOpen={onOpen} /></QueryClientProvider>);
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ flats: [flat, null] }))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); onOpen.mockClear(); });

describe("NearbyAmenities", () => {
  it("lists shops with walking times, and opens another flat from its card", async () => {
    show();
    expect(await screen.findByText("4 min")).toBeTruthy();
    expect(screen.getByText("1.1 km")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Flat B/ }));
    expect(onOpen).toHaveBeenCalledWith(1);
  });

  it("credits Google only when its places are used", async () => {
    show();
    await screen.findByText("4 min");
    expect(screen.queryByText("Google Maps")).toBeNull();
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ flats: [flat, null], sources: ["OpenStreetMap", "Google Maps"] })));
    show();
    expect(await screen.findByText("Google Maps")).toBeTruthy();
  });

  it("says when a block isn't found", async () => {
    show(1);
    expect(await screen.findByText(/couldn't find this block/)).toBeTruthy();
  });

  it("highlights the same place in the list and on the map", async () => {
    show();
    const pin = await screen.findByRole("button", { name: "Pin 2" });
    fireEvent.click(screen.getByRole("button", { name: /Far Mall/ }));
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pin);
    expect(pin.getAttribute("aria-pressed")).toBe("false");
  });

  it("switches type of place, and asks again for another way of travelling", async () => {
    show();
    await screen.findByText("Big Mall");
    fireEvent.click(screen.getByRole("button", { name: "Healthcare" }));
    expect(screen.queryByText("Big Mall")).toBeNull();
    expect(screen.getByText("None within a 35 min walk.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Driving/ }));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(vi.mocked(fetch).mock.calls[1][1]?.body).toContain('"mode":"drive"');
  });

  it("offers another try when the places can't be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
  });
});
