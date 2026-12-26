"use client";

import { useRef, useState, type CSSProperties } from "react";
import { BusFront, CarFront, MapPin } from "lucide-react";

import { AddTrip, TripControls } from "@/components/trip-editor";
import { MAX_TRIPS, type Trip, type TripMode } from "@/lib/trips";

const TONE_CLASS = { better: "nh-rc-better", middle: "nh-rc-middle", worse: "nh-rc-worse", neutral: "" };

function ModeRow({ mode, nameOf }: { mode: TripMode; nameOf: (id: string) => string }) {
  const Icon = mode.mode === "DRIVING" ? CarFront : BusFront;
  return (
    <div className="nh-trip-row">
      <h5 className="nh-trip-mode"><Icon size={18} aria-hidden="true" /> {mode.label}</h5>
      {mode.values.map((value) => (
        <div key={value.listingId} className={`nh-trip-cell ${TONE_CLASS[value.tone]}`}>
          <span className="nh-trip-name">{nameOf(value.listingId)}</span>
          {value.minutes === null ? (
            <p className="nh-trip-missing">{value.note}</p>
          ) : (
            <>
              <p><strong>{value.minutes}</strong> min {value.note && <small>{value.note}</small>}</p>
              <span className="nh-trip-bar" aria-hidden="true"><i style={{ width: `${value.share}%` }} /></span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

function TripBlock({ trip, listingIds, nameOf, timeLabel, sessionId }: {
  trip: Trip;
  listingIds: string[];
  nameOf: (id: string) => string;
  timeLabel: (dayType: string, time: string) => string;
  sessionId?: string;
}) {
  const [busy, setBusy] = useState(false);
  // Past three flats the columns get too narrow, so each flat's name sits in its own cell.
  const wide = listingIds.length <= 3;
  return (
    <div className={`nh-trip ${wide ? "is-wide" : ""} ${busy ? "is-busy" : ""}`} style={{ "--flats": listingIds.length } as CSSProperties}>
      <div className="nh-trip-head">
        <span className="nh-trip-pin"><MapPin size={20} aria-hidden="true" /></span>
        <div className="nh-trip-place">
          <h4>{trip.label}</h4>
          {trip.address && <p>{trip.address}</p>}
        </div>
        {sessionId ? <TripControls sessionId={sessionId} trip={trip} onBusy={setBusy} /> : <span className="nh-trip-time">{timeLabel(trip.dayType, trip.time)}</span>}
      </div>
      {wide && (
        <div className="nh-trip-row nh-trip-flats" aria-hidden="true">
          <span />
          {listingIds.map((id) => <span key={id}>{nameOf(id)}</span>)}
        </div>
      )}
      {trip.modes.map((mode) => <ModeRow key={mode.mode} mode={mode} nameOf={nameOf} />)}
    </div>
  );
}

/** With a `sessionId`, trips can be added, changed and removed. Samples and the demo leave it out. */
export function TripsCard({ trips, listingIds, nameOf, timeLabel, sessionId }: {
  trips: Trip[];
  listingIds: string[];
  nameOf: (id: string) => string;
  timeLabel: (dayType: string, time: string) => string;
  sessionId?: string;
}) {
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  if (!trips.length && !sessionId) return null;
  const sources = [...new Set(trips.flatMap((trip) => trip.sources))];
  return (
    <section id="sec-trips" data-demo-id="comparison-trips" className="nh-card nh-rc-card" aria-labelledby="journey-heading">
      <h3 id="journey-heading" className="nh-rc-title">Your trips</h3>
      <p className="nh-rc-intro">
        {!trips.length ? "Add a place you go often, and we'll time the trip from each flat."
          : sessionId ? "How long it takes to get to the places you go often. Change the day or time, or add another place."
            : "How long it takes to get to the places you go often, at the time you chose."}
      </p>
      {trips.map((trip) => <TripBlock key={trip.id} trip={trip} listingIds={listingIds} nameOf={nameOf} timeLabel={timeLabel} sessionId={sessionId} />)}
      {sessionId && (adding ? <AddTrip sessionId={sessionId} onClose={() => { setAdding(false); window.requestAnimationFrame(() => addButton.current?.focus()); }} />
        : trips.length < MAX_TRIPS ? <button type="button" ref={addButton} className="nh-trip-add" onClick={() => setAdding(true)}>+ Add a trip</button>
          : <p className="nh-trip-foot">You can compare up to {MAX_TRIPS} trips. Remove one to add another.</p>)}
      {trips.length > 0 && <p className="nh-trip-foot">Shorter bars are quicker.{sources.length > 0 && (sources.includes("Illustrative") ? " Illustrative times." : ` Times from ${sources.join(" and ")}.`)}</p>}
    </section>
  );
}
