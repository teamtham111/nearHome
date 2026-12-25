// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NearbyAmenities } from "@/components/nearby-amenities";
import type { FlatAmenities } from "@/lib/nearby-amenities";

const place = (name: string, metres: number) => ({ name, kind: "Mall", detail: "A Street", at: [1.355, 103.85] as [number, number], metres, minutes: Math.round(metres / 80) });
const flat: FlatAmenities = {
  at: [1.35751, 103.8483],
  groups: {
    schools: { within: 1, nearest: [place("A School", 400)] },
    shopping: { within: 2, nearest: [place("Big Mall", 320), place("Far Mall", 1240)] },
    healthcare: { within: 0, nearest: [] },
    parks: { within: 1, nearest: [place("A Park", 80)] },
  },
};

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NearbyAmenities flats={[{ id: "a", name: "Flat A", address: "1 A Street" }, { id: "b", name: "Flat B", address: "2 B Street" }]} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ flats: [flat, null] }))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("NearbyAmenities", () => {
  it("lists shops with walking times, and says when a block isn't found", async () => {
    show();
    const list = await screen.findByRole("list", { name: "Nearest supermarkets and malls to Flat A" });
    expect(within(list).getByText("4 min")).toBeTruthy();
    expect(within(list).getByText("1.2 km")).toBeTruthy();
    expect(screen.getByText(/couldn't find this block/)).toBeTruthy();
  });

  it("highlights the same place in the list and on the map", async () => {
    show();
    const pin = await screen.findByRole("button", { name: "2. Far Mall" });
    fireEvent.click(screen.getByRole("button", { name: /Far Mall Mall/ }));
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pin);
    expect(pin.getAttribute("aria-pressed")).toBe("false");
  });

  it("switches type of place, and says when there are none", async () => {
    show();
    await screen.findByText("Big Mall");
    fireEvent.click(screen.getByRole("button", { name: "Healthcare" }));
    expect(screen.queryByText("Big Mall")).toBeNull();
    expect(screen.getByText("None within a 35 min walk.")).toBeTruthy();
  });

  it("offers another try when the places can't be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    show();
    expect((await screen.findByRole("alert")).textContent).toContain("could not be loaded");
  });
});
