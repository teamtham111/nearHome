"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { addTrip, changeTrip, deleteTrip, isGoogleOption, resolvePlace, searchPlaces, type DayType, type NewTrip, type PlaceOption, type TravelMode } from "@/lib/api";
import type { Trip } from "@/lib/trips";

const DAYS: Array<[DayType, string]> = [["WEEKDAY", "Weekday"], ["WEEKEND", "Weekend"]];
const MODES: Array<[TravelMode, string]> = [["PUBLIC_TRANSPORT", "Public transport"], ["DRIVING", "Driving"]];
/** Time to finish tapping before the trip is timed again. */
const SETTLE_MS = 900;

/** The time a quarter of an hour earlier or later, on a quarter hour. */
export function quarterFrom(time: string, step: 1 | -1) {
  const [hours, minutes] = time.split(":").map(Number);
  const total = (Math.round((hours * 60 + minutes) / 15) * 15 + step * 15 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Two choices side by side, such as Weekday and Weekend. */
function Switch<T extends string>({ options, value, onChange, label }: { options: Array<[T, string]>; value: T; onChange: (value: T) => void; label: string }) {
  const name = useId();
  return (
    <fieldset className="nh-day-pick">
      <legend className="sr-only">{label}</legend>
      {options.map(([option, title]) => (
        <label key={option}>
          <input type="radio" className="sr-only" name={name} checked={value === option} onChange={() => onChange(option)} />
          <span>{title}</span>
        </label>
      ))}
    </fieldset>
  );
}

function TimePick({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return (
    <div className="nh-time-pick">
      <button type="button" aria-label="15 minutes earlier" onClick={() => onChange(quarterFrom(value, -1))}><Minus size={16} aria-hidden="true" /></button>
      {/* An emptied box keeps the last time. */}
      <input type="time" aria-label={label} value={value} required onChange={(event) => { if (event.target.value) onChange(event.target.value); }} />
      <button type="button" aria-label="15 minutes later" onClick={() => onChange(quarterFrom(value, 1))}><Plus size={16} aria-hidden="true" /></button>
    </div>
  );
}

const problem = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Please try again.");

/** Loads the comparison again after a trip changes, so the summary table and the trip cards agree. */
function useReload(sessionId: string) {
  const client = useQueryClient();
  return () => Promise.all(["session", "comparison"].map((key) => client.refetchQueries({ queryKey: [key, sessionId] })));
}

/** How the buyer travels, the day, the time and a remove button for one trip. A change is timed once the buyer stops tapping. */
export function TripControls({ sessionId, trip, onBusy }: { sessionId: string; trip: Trip; onBusy: (busy: boolean) => void }) {
  const saved = { mode: trip.mode, day: trip.dayType as DayType, time: trip.time.slice(0, 5) };
  const [choice, setChoice] = useState(saved);
  const reload = useReload(sessionId);
  const { mutate: retime, isPending: timing, error: timeError, reset } = useMutation({
    mutationFn: ({ mode, day, time }: typeof saved) => changeTrip(sessionId, trip.id, { usual_day_type: day, departure_time_local: time, transport_mode: mode }),
    // The times on show are still the old ones, so go back to the choices they are for.
    onError: () => setChoice(saved),
    onSuccess: reload,
  });
  const remove = useMutation({ mutationFn: () => deleteTrip(sessionId, trip.id), onSuccess: reload });
  const sent = useRef(`${saved.mode} ${saved.day} ${saved.time}`);
  const busy = timing || remove.isPending;

  useEffect(() => {
    const wanted = `${choice.mode} ${choice.day} ${choice.time}`;
    if (busy || wanted === sent.current) return;
    const timer = window.setTimeout(() => {
      const before = sent.current;
      sent.current = wanted;
      retime(choice, { onError: () => { sent.current = before; } });
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [busy, choice, retime]);

  useEffect(() => { onBusy(busy); }, [busy, onBusy]);

  const choose = (next: typeof saved) => { reset(); setChoice(next); };
  const error = timeError ?? remove.error;
  return (
    <>
      <div className="nh-trip-set">
        <span aria-hidden="true">Travel by</span>
        <Switch options={MODES} label={`How you get to ${trip.label}`} value={choice.mode} onChange={(mode) => choose({ ...choice, mode })} />
        <span aria-hidden="true">Day</span>
        <Switch options={DAYS} label={`Day for ${trip.label}`} value={choice.day} onChange={(day) => choose({ ...choice, day })} />
        <span aria-hidden="true">Leave at</span>
        <TimePick label={`Time you leave for ${trip.label}`} value={choice.time} onChange={(time) => choose({ ...choice, time })} />
        <button type="button" className="nh-trip-cut" aria-label={`Remove the trip to ${trip.label}`} disabled={busy} onClick={() => remove.mutate()}><X size={20} aria-hidden="true" /></button>
      </div>
      <p className="nh-trip-status" role="status">{timing ? "Timing this trip again…" : remove.isPending ? "Removing…" : ""}</p>
      {error && <p className="nh-trip-error" role="alert">{problem(error)}</p>}
    </>
  );
}

/** A trip being filled in. `picked` is set once a place is chosen from the search results. */
export type TripDraft = { query: string; picked: PlaceOption | null; name: string; mode: TravelMode; day: DayType; time: string };

export const EMPTY_TRIP: TripDraft = { query: "", picked: null, name: "", mode: "PUBLIC_TRANSPORT", day: "WEEKDAY", time: "08:00" };

/** The trip to save. Looks the place up first if the search result came without its position. */
export async function tripFrom({ picked, name, mode, day, time }: TripDraft): Promise<NewTrip> {
  if (!picked) throw new Error("Pick a place from the list.");
  const place = await resolvePlace(picked);
  return {
    label: name.trim() || place.main_text.slice(0, 100), place_id: place.place_id, formatted_address: place.formatted_address,
    latitude: place.latitude, longitude: place.longitude, usual_day_type: day, departure_time_local: time, transport_mode: mode,
  };
}

/** Search for an address, then how to get there, the day and time. */
export function TripForm({ title, draft, onChange, onSubmit, onCancel, submitLabel, busy = false, error }: {
  title: string;
  draft: TripDraft;
  onChange: (draft: TripDraft) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel: string;
  busy?: boolean;
  error?: string | null;
}) {
  const id = useId();
  const { query, picked } = draft;
  const [options, setOptions] = useState<PlaceOption[]>([]);
  const [search, setSearch] = useState<"idle" | "searching" | "none" | "failed">("idle");
  const set = (change: Partial<TripDraft>) => onChange({ ...draft, ...change });

  useEffect(() => {
    const text = query.trim();
    if (picked || text.length < 3) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearch("searching");
      try {
        const { suggestions } = await searchPlaces(text, controller.signal);
        if (controller.signal.aborted) return;
        setOptions(suggestions);
        setSearch(suggestions.length ? "idle" : "none");
      } catch {
        if (!controller.signal.aborted) setSearch("failed");
      }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [picked, query]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (picked && !busy) onSubmit();
  }

  return (
    <form className="nh-trip-new" onSubmit={submit} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>{title}</h4>
      <div className="nh-trip-fields">
        <div className="nh-trip-where">
          <label htmlFor={`${id}-place`}>Where to</label>
          <input
            id={`${id}-place`} data-demo-id="destination-query" autoFocus autoComplete="off" value={query} placeholder="Search a Singapore address or place" aria-describedby={`${id}-search`}
            onChange={(event) => { set({ query: event.target.value, picked: null }); setOptions([]); setSearch("idle"); }}
          />
          {options.length > 0 && (
            <ul aria-label="Matching places">
              {options.map((option) => <li key={option.place_id}><button type="button" data-demo-id="destination-suggestion" onClick={() => { set({ picked: option, query: option.description }); setOptions([]); }}>{option.description}</button></li>)}
              {options.some(isGoogleOption) && <li className="nh-trip-google"><span translate="no">Google Maps</span></li>}
            </ul>
          )}
          <p id={`${id}-search`} className="nh-trip-status" role="status">
            {{ idle: picked || !query.trim() || options.length ? "" : "Pick a place from the list.", searching: "Searching…", none: "No match. Try a postal code or another name.", failed: "The search didn't work. Please try again." }[search]}
          </p>
        </div>
        <label>Name it (optional)<input value={draft.name} maxLength={40} placeholder="Mum's home, gym" onChange={(event) => set({ name: event.target.value })} /></label>
        <div className="nh-trip-ask"><span aria-hidden="true">How you get there</span><Switch options={MODES} label="How you get there" value={draft.mode} onChange={(mode) => set({ mode })} /></div>
        <div className="nh-trip-ask"><span aria-hidden="true">Day</span><Switch options={DAYS} label="Day" value={draft.day} onChange={(day) => set({ day })} /></div>
        <div className="nh-trip-ask"><span aria-hidden="true">Leave home at</span><TimePick label="Leave home at" value={draft.time} onChange={(time) => set({ time })} /></div>
      </div>
      {error && <p className="nh-trip-error" role="alert">{error}</p>}
      <div className="nh-trip-buttons">
        <button type="submit" data-demo-id="destination-done" className="nh-primary" disabled={!picked || busy}>{submitLabel}</button>
        <button type="button" className="nh-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

/** Adds a trip on the comparison page, and times it straight away. */
export function AddTrip({ sessionId, onClose }: { sessionId: string; onClose: (added?: string) => void }) {
  const [draft, setDraft] = useState(EMPTY_TRIP);
  const reload = useReload(sessionId);
  const add = useMutation({
    mutationFn: async () => addTrip(sessionId, await tripFrom(draft)),
    onSuccess: async ({ important_location_id }) => { await reload(); onClose(important_location_id); },
  });
  return <TripForm title="Add a trip" draft={draft} onChange={setDraft} onSubmit={() => add.mutate()} onCancel={() => onClose()} submitLabel={add.isPending ? "Timing the trip…" : "Add trip"} busy={add.isPending} error={add.error && problem(add.error)} />;
}
