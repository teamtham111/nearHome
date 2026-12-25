// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CheckAPlace, trainText } from "@/components/check-a-place";
import type { PlaceAnswers, PlaceTrip } from "@/lib/check-a-place";

const trip = (count: number, walk: number | null = null): PlaceTrip => ({
  walk,
  buses: Array.from({ length: count }, (_, index) => ({ number: String(10 + index), walk: 3, ride: 12 + index, every: 8 })),
  train: { status: "available", minutes: 24, changes: 1, station: "Bishan", walkOnly: false },
});
const answers: PlaceAnswers = {
  places: ["Bishan", "Changi Airport", "City Hall", "Orchard"].map((name) => ({ name, known_for: "" })),
  flats: [[trip(0, 7), trip(0), trip(1), trip(5)], null],
};

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CheckAPlace flats={[{ id: "a", name: "Flat A", address: "1 A Street" }, { id: "b", name: "Flat B", address: "2 B Street" }]} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => Response.json(answers))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("CheckAPlace", () => {
  it("shows every bus for the first place, and says when a block isn't found", async () => {
    show();
    const list = await screen.findByRole("list", { name: "Direct buses from Flat A" });
    expect(list.children).toHaveLength(5);
    expect(list.tabIndex).toBe(0);
    expect(screen.getByText("from 15 min")).toBeTruthy();
    expect(screen.getByText(/couldn't find this block/)).toBeTruthy();
  });

  it("adds a place from the dropdown and shows it straight away", async () => {
    show();
    await screen.findByText("To Orchard");
    fireEvent.change(screen.getByLabelText("Add a place"), { target: { value: "Bishan" } });
    expect(screen.getByText("To Bishan")).toBeTruthy();
    expect(screen.getByText(/7 minutes away/)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Bishan" })).toBeNull();
  });

  it("moves to another place when the one shown is removed, until none are left", async () => {
    show();
    await screen.findByText("To Orchard");
    fireEvent.click(screen.getByLabelText("Remove Orchard"));
    expect(screen.getByText("To City Hall")).toBeTruthy();
    expect(screen.getByRole("option", { name: "Orchard" })).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Remove City Hall"));
    fireEvent.click(screen.getByLabelText("Remove Changi Airport"));
    expect(screen.getByText("Add a place to compare the two flats.")).toBeTruthy();
  });

  it("offers another try when the times can't be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    show();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("trainText", () => {
  it("describes each kind of train answer", () => {
    expect(trainText({ status: "available", minutes: 24, changes: 0, station: "Bishan", walkOnly: false })).toBe("about 24 min, no change, from Bishan");
    expect(trainText({ status: "available", minutes: 12, changes: 0, station: "Bishan", walkOnly: true })).toBe("12 min walk to the station");
    expect(trainText({ status: "no_station_at_place" })).toBe("no station there");
  });
});
