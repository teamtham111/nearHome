// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { createRef } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { TripsStep, type TripsStepHandle } from "./trips-step";
import { stepperState } from "./workflow-stepper";

afterEach(cleanup);

const work = { important_location_id: "trip-1", label: "Work", place_id: "p1", formatted_address: "Raffles Place", latitude: 1.284, longitude: 103.852, usual_day_type: "WEEKDAY" as const, departure_time_local: "08:00:00", transport_mode: "DRIVING" };

it("keeps a trip's id, and so its times, when only the time changes", async () => {
  const onChange = vi.fn();
  render(<TripsStep trips={[work]} onChange={onChange} />);
  fireEvent.click(screen.getByRole("button", { name: "Change the trip to Work" }));
  fireEvent.click(screen.getByRole("button", { name: /later/i }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  expect(onChange.mock.calls[0][0]).toEqual([expect.objectContaining({ important_location_id: "trip-1", departure_time_local: "08:15" })]);
});

it("does not go on with an address that was typed but not picked", async () => {
  const ref = createRef<TripsStepHandle>();
  render(<TripsStep trips={[]} onChange={vi.fn()} ref={ref} />);
  fireEvent.click(screen.getByRole("button", { name: "+ Add a trip" }));
  fireEvent.change(screen.getByLabelText("Where to"), { target: { value: "Raffles" } });
  await expect(ref.current!.finish()).resolves.toBeNull();
  expect(await screen.findByRole("alert")).toHaveTextContent("Pick a place from the list");
});

it("says what each step holds and locks what can't be opened yet", () => {
  const start = stepperState({ priorities: 0, trips: 0, flats: 0, fresh: 0, ready: 0, checking: false });
  expect(start.notes.profile).toBe("Pick at least one");
  expect(start.locked).toEqual({ listings: true, compare: true });
  const added = stepperState({ priorities: 3, trips: 1, flats: 3, fresh: 1, ready: 2, checking: false });
  expect(added.notes).toEqual({ profile: "3 picked, 1 trip", listings: "3 added", compare: "1 new to check" });
  expect(added.locked.compare).toBe(false);
});
