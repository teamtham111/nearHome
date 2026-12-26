"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { addTrip, changeTripTime, deleteTrip, isGoogleOption, resolvePlace, searchPlaces, type DayType, type PlaceOption } from "@/lib/api";
import type { Trip } from "@/lib/trips";

const DAYS: Array<[DayType, string]> = [["WEEKDAY", "Weekday"], ["WEEKEND", "Weekend"]];
/** Time to finish tapping before the trip is timed again. */
const SETTLE_MS = 900;

/** The time a quarter of an hour earlier or later, on a quarter hour. */
export function quarterFrom(time: string, step: 1 | -1) {
  const [hours, minutes] = time.split(":").map(Number);
  const total = (Math.round((hours * 60 + minutes) / 15) * 15 + step * 15 + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function DayPick({ value, onChange, label }: { value: DayType; onChange: (value: DayType) => void; label: string }) {
  const name = useId();
  return (
    <fieldset className="nh-day-pick">
      <legend className="sr-only">{label}</legend>
      {DAYS.map(([day, title]) => (
        <label key={day}>
          <input type="radio" className="sr-only" name={name} checked={value === day} onChange={() => onChange(day)} />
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

/** The day, the time and a remove button for one trip. A change is timed once the buyer stops tapping. */
export function TripControls({ sessionId, trip, onBusy }: { sessionId: string; trip: Trip; onBusy: (busy: boolean) => void }) {
  const saved = { day: trip.dayType as DayType, time: trip.time.slice(0, 5) };
  const [choice, setChoice] = useState(saved);
  const reload = useReload(sessionId);
  const { mutate: retime, isPending: timing, error: timeError, reset } = useMutation({
    mutationFn: ({ day, time }: typeof saved) => changeTripTime(sessionId, trip.id, { usual_day_type: day, departure_time_local: time }),
    // The times on show are still the old ones, so go back to the day and time they are for.
    onError: () => setChoice(saved),
    onSuccess: reload,
  });
  const remove = useMutation({ mutationFn: () => deleteTrip(sessionId, trip.id), onSuccess: reload });
  const sent = useRef(`${saved.day} ${saved.time}`);
  const busy = timing || remove.isPending;

  useEffect(() => {
    const wanted = `${choice.day} ${choice.time}`;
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
        <span aria-hidden="true">Leave home</span>
        <DayPick label={`Day for ${trip.label}`} value={choice.day} onChange={(day) => choose({ ...choice, day })} />
        <TimePick label={`Time you leave for ${trip.label}`} value={choice.time} onChange={(time) => choose({ ...choice, time })} />
        <button type="button" className="nh-trip-cut" aria-label={`Remove the trip to ${trip.label}`} disabled={busy} onClick={() => remove.mutate()}><X size={20} aria-hidden="true" /></button>
      </div>
      <p className="nh-trip-status" role="status">{timing ? "Timing this trip again…" : remove.isPending ? "Removing…" : ""}</p>
      {error && <p className="nh-trip-error" role="alert">{problem(error)}</p>}
    </>
  );
}

/** The form for a new trip: search for an address, then the day and time. */
export function AddTrip({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<PlaceOption[]>([]);
  const [search, setSearch] = useState<"idle" | "searching" | "none" | "failed">("idle");
  const [picked, setPicked] = useState<PlaceOption | null>(null);
  const [name, setName] = useState("");
  const [day, setDay] = useState<DayType>("WEEKDAY");
  const [time, setTime] = useState("08:00");
  const reload = useReload(sessionId);
  const add = useMutation({
    mutationFn: async (option: PlaceOption) => {
      const place = await resolvePlace(option);
      return addTrip(sessionId, {
        label: name.trim() || place.main_text.slice(0, 100), place_id: place.place_id, formatted_address: place.formatted_address,
        latitude: place.latitude, longitude: place.longitude, usual_day_type: day, departure_time_local: time,
      });
    },
    onSuccess: async () => { await reload(); onClose(); },
  });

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
    if (picked && !add.isPending) add.mutate(picked);
  }

  return (
    <form className="nh-trip-new" onSubmit={submit} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>Add a trip</h4>
      <div className="nh-trip-fields">
        <div className="nh-trip-where">
          <label htmlFor={`${id}-place`}>Where to</label>
          <input
            id={`${id}-place`} autoFocus autoComplete="off" value={query} placeholder="Search a Singapore address or place" aria-describedby={`${id}-search`}
            onChange={(event) => { setQuery(event.target.value); setPicked(null); setOptions([]); setSearch("idle"); }}
          />
          {options.length > 0 && (
            <ul aria-label="Matching places">
              {options.map((option) => <li key={option.place_id}><button type="button" onClick={() => { setPicked(option); setQuery(option.description); setOptions([]); }}>{option.description}</button></li>)}
              {options.some(isGoogleOption) && <li className="nh-trip-google"><span translate="no">Google Maps</span></li>}
            </ul>
          )}
          <p id={`${id}-search`} className="nh-trip-status" role="status">
            {{ idle: picked || !query.trim() || options.length ? "" : "Pick a place from the list.", searching: "Searching…", none: "No match. Try a postal code or another name.", failed: "The search didn't work. Please try again." }[search]}
          </p>
        </div>
        <label>Name it (optional)<input value={name} maxLength={40} placeholder="Mum's home, gym" onChange={(event) => setName(event.target.value)} /></label>
        <div className="nh-trip-ask"><span aria-hidden="true">Day</span><DayPick label="Day" value={day} onChange={setDay} /></div>
        <div className="nh-trip-ask"><span aria-hidden="true">Leave home at</span><TimePick label="Leave home at" value={time} onChange={setTime} /></div>
      </div>
      {add.error && <p className="nh-trip-error" role="alert">{problem(add.error)}</p>}
      <div className="nh-trip-buttons">
        <button type="submit" className="nh-primary" disabled={!picked || add.isPending}>{add.isPending ? "Timing the trip…" : "Add trip"}</button>
        <button type="button" className="nh-secondary" disabled={add.isPending} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}
