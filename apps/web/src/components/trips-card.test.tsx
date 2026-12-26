// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

const api = vi.hoisted(() => ({ addTrip: vi.fn(), changeTripTime: vi.fn(), deleteTrip: vi.fn(), searchPlaces: vi.fn(), resolvePlace: vi.fn(), isGoogleOption: () => false }));
vi.mock("@/lib/api", () => api);

import { quarterFrom } from "@/components/trip-editor";
import { TripsCard } from "@/components/trips-card";
import type { Trip } from "@/lib/trips";

const trip = (id: string, label = "Work"): Trip => ({
  id, label, address: "1 Raffles Place", dayType: "WEEKDAY", time: "08:00:00", sources: ["OneMap"],
  modes: [{ mode: "PUBLIC_TRANSPORT", label: "Public transport", values: [{ listingId: "a", minutes: 31, tone: "neutral", note: "", share: 100 }] }],
});

function show(trips: Trip[], sessionId?: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TripsCard trips={trips} listingIds={["a"]} nameOf={() => "214 Bishan Street 23"} timeLabel={() => "Weekday, 8 am"} sessionId={sessionId} />
    </QueryClientProvider>,
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("TripsCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.values(api).forEach((mock) => "mockReset" in mock && mock.mockReset());
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("only shows the day and time on a sample", () => {
    show([trip("t1")]);
    expect(screen.getByText("Weekday, 8 am")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    cleanup();
    expect(show([]).container).toBeEmptyDOMElement();
  });

  it("times a trip once, after the last of several taps", async () => {
    api.changeTripTime.mockResolvedValue({});
    show([trip("t1")], "s1");
    const later = screen.getByRole("button", { name: "15 minutes later" });
    fireEvent.click(later);
    await wait(500);
    fireEvent.click(later);
    fireEvent.click(screen.getByRole("radio", { name: "Weekend" }));
    await wait(500);
    expect(api.changeTripTime).not.toHaveBeenCalled();
    await wait(3000);
    expect(api.changeTripTime.mock.calls).toEqual([["s1", "t1", { usual_day_type: "WEEKEND", departure_time_local: "08:30" }]]);
  });

  it("goes back to the timed day and time when a change fails", async () => {
    api.changeTripTime.mockRejectedValue(new Error("Daily limit for trip changes reached. Try again tomorrow."));
    show([trip("t1")], "s1");
    fireEvent.click(screen.getByRole("button", { name: "15 minutes later" }));
    await wait(5000);
    expect(screen.getByRole("alert")).toHaveTextContent("Daily limit");
    expect(screen.getByLabelText("Time you leave for Work")).toHaveValue("08:00");
    expect(api.changeTripTime).toHaveBeenCalledTimes(1);
  });

  it("adds a trip to a place picked from the search", async () => {
    const punggol = { place_id: "p", description: "PUNGGOL MRT", main_text: "PUNGGOL MRT", formatted_address: "70 PUNGGOL CENTRAL", latitude: 1.4, longitude: 103.9 };
    api.searchPlaces.mockResolvedValue({ suggestions: [punggol] });
    api.resolvePlace.mockResolvedValue(punggol);
    api.addTrip.mockResolvedValue({ important_location_id: "t2" });
    show([], "s1");
    fireEvent.click(screen.getByRole("button", { name: "+ Add a trip" }));
    expect(screen.getByRole("button", { name: "Add trip" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Where to"), { target: { value: "punggol" } });
    await wait(400);
    fireEvent.click(screen.getByRole("button", { name: "PUNGGOL MRT" }));
    fireEvent.change(screen.getByLabelText("Name it (optional)"), { target: { value: "Mum's home" } });
    fireEvent.click(screen.getByRole("button", { name: "Add trip" }));
    await wait(100);
    expect(api.addTrip).toHaveBeenCalledWith("s1", { label: "Mum's home", place_id: "p", formatted_address: "70 PUNGGOL CENTRAL", latitude: 1.4, longitude: 103.9, usual_day_type: "WEEKDAY", departure_time_local: "08:00" });
    expect(screen.getByRole("button", { name: "+ Add a trip" })).toBeInTheDocument();
  });

  it("removes a trip, and stops at five", async () => {
    api.deleteTrip.mockResolvedValue(undefined);
    show(["1", "2", "3", "4", "5"].map((id) => trip(id, `Place ${id}`)), "s1");
    expect(screen.queryByRole("button", { name: "+ Add a trip" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove the trip to Place 2" }));
    await wait(100);
    expect(api.deleteTrip).toHaveBeenCalledWith("s1", "2");
  });

  it("moves the time by a quarter of an hour, past midnight too", () => {
    expect([quarterFrom("08:00", 1), quarterFrom("08:07", 1), quarterFrom("00:00", -1), quarterFrom("23:45", 1)]).toEqual(["08:15", "08:15", "23:45", "00:00"]);
  });
});
