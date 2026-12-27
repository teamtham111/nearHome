"use client";

import { useImperativeHandle, useRef, useState, type Ref } from "react";

import { EMPTY_TRIP, TripForm, tripFrom, type TripDraft } from "@/components/trip-editor";
import type { ProfileTrip } from "@/lib/profile";
import { MAX_TRIPS } from "@/lib/trips";

/** Adds a trip that is still open to the list. Gives null, and says why, if it can't be finished. */
export type TripsStepHandle = { finish: () => Promise<ProfileTrip[] | null> };

function clock(time?: string | null) {
  const [hours, minutes] = (time ?? "").split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return "";
  return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${hours >= 12 ? "pm" : "am"}`;
}

const planLine = (trip: ProfileTrip) =>
  `${trip.usual_day_type === "WEEKEND" ? "Weekend" : "Weekday"} at ${clock(trip.departure_time_local)}, ${{ PUBLIC_TRANSPORT: "public transport", DRIVING: "driving" }[trip.transport_mode ?? ""] ?? "public transport and driving"}`;

/** A saved trip as the form shows it. */
function draftOf(trip: ProfileTrip): TripDraft {
  const { place_id, formatted_address, latitude, longitude } = trip;
  const known = place_id && formatted_address && latitude != null && longitude != null;
  return {
    query: formatted_address ?? "",
    picked: known ? { place_id, description: formatted_address, main_text: trip.label, formatted_address, latitude, longitude } : null,
    name: trip.label,
    mode: trip.transport_mode === "DRIVING" ? "DRIVING" : "PUBLIC_TRANSPORT",
    day: trip.usual_day_type ?? "WEEKDAY",
    time: trip.departure_time_local?.slice(0, 5) || "08:00",
  };
}

/** The buyer's trips in step 1. Changes stay on the page until the step is saved. */
export function TripsStep({ trips, onChange, ref }: { trips: ProfileTrip[]; onChange: (trips: ProfileTrip[]) => void; ref?: Ref<TripsStepHandle> }) {
  /** Which trip is open: its place in the list, or -1 for a new one. */
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState(EMPTY_TRIP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  const edit = (index: number) => { setOpen(index); setDraft(index < 0 ? EMPTY_TRIP : draftOf(trips[index])); setError(null); };
  const close = () => { setOpen(null); setError(null); window.requestAnimationFrame(() => addButton.current?.focus()); };

  async function commit(): Promise<ProfileTrip[] | null> {
    if (open === null || (open < 0 && !draft.query.trim())) { setOpen(null); return trips; }
    if (!draft.picked) { setError("Pick a place from the list, or cancel this trip."); return null; }
    setBusy(true);
    setError(null);
    try {
      const made: ProfileTrip = await tripFrom(draft);
      const before = trips[open];
      // The same place keeps its id, and so the times it already has.
      const samePlace = before && before.place_id === made.place_id && before.latitude === made.latitude && before.longitude === made.longitude;
      const trip = samePlace ? { ...made, important_location_id: before.important_location_id } : made;
      const next = open < 0 ? [...trips, trip] : trips.map((item, index) => (index === open ? trip : item));
      onChange(next);
      setOpen(null);
      return next;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "We couldn't load that place. Try another search.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(ref, () => ({ finish: commit }));

  const form = open !== null && (
    <TripForm title={open < 0 ? "Add a trip" : "Change this trip"} draft={draft} onChange={setDraft} onSubmit={() => void commit().then((saved) => { if (saved) window.requestAnimationFrame(() => addButton.current?.focus()); })} onCancel={close} submitLabel={busy ? "Adding…" : "Done"} busy={busy} error={error} />
  );
  return (
    <section className="nh-card nh-step-card" aria-labelledby="trips-heading">
      <h3 id="trips-heading">Your trips</h3>
      <p>Work, school or family. We&apos;ll time each trip from every flat.</p>
      {trips.length > 0 && (
        <ul className="nh-step-list">
          {trips.map((trip, index) => (open === index ? <li key={index} className="is-open">{form}</li> : (
            <li key={index}>
              <span><b>{trip.label}</b><small>{trip.formatted_address}</small><small>{planLine(trip)}</small></span>
              <span className="nh-step-list-buttons">
                <button type="button" className="nh-secondary" aria-label={`Change the trip to ${trip.label}`} disabled={open !== null} onClick={() => edit(index)}>Change</button>
                <button type="button" className="nh-secondary" aria-label={`Remove the trip to ${trip.label}`} disabled={open !== null} onClick={() => onChange(trips.filter((_, item) => item !== index))}>Remove</button>
              </span>
            </li>
          )))}
        </ul>
      )}
      {open === -1 && form}
      {open === null && (trips.length < MAX_TRIPS
        ? <div><button ref={addButton} type="button" data-demo-id="destination-add" className="nh-secondary" onClick={() => edit(-1)}>+ Add a trip</button></div>
        : <p>You can compare up to {MAX_TRIPS} trips. Remove one to add another.</p>)}
    </section>
  );
}
