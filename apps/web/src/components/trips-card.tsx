import type { CSSProperties } from "react";
import { BusFront, CarFront, MapPin } from "lucide-react";

import type { Trip, TripMode } from "@/lib/trips";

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

export function TripsCard({ trips, listingIds, nameOf, timeLabel }: {
  trips: Trip[];
  listingIds: string[];
  nameOf: (id: string) => string;
  timeLabel: (dayType: string, time: string) => string;
}) {
  if (!trips.length) return null;
  const sources = [...new Set(trips.flatMap((trip) => trip.sources))];
  // Past three flats the columns get too narrow, so each flat's name sits in its own cell.
  const wide = listingIds.length <= 3;
  return (
    <section id="sec-trips" data-demo-id="comparison-trips" className="nh-card nh-rc-card" aria-labelledby="journey-heading">
      <h3 id="journey-heading" className="nh-rc-title">Your trips</h3>
      <p className="nh-rc-intro">How long it takes to get to the places you go often, at the time you chose.</p>
      {trips.map((trip) => (
        <div key={trip.id} className={`nh-trip ${wide ? "is-wide" : ""}`} style={{ "--flats": listingIds.length } as CSSProperties}>
          <div className="nh-trip-head">
            <span className="nh-trip-pin"><MapPin size={20} aria-hidden="true" /></span>
            <div>
              <h4>{trip.label}</h4>
              {trip.address && <p>{trip.address}</p>}
            </div>
            <span className="nh-trip-time">{timeLabel(trip.dayType, trip.time)}</span>
          </div>
          {wide && (
            <div className="nh-trip-row nh-trip-flats" aria-hidden="true">
              <span />
              {listingIds.map((id) => <span key={id}>{nameOf(id)}</span>)}
            </div>
          )}
          {trip.modes.map((mode) => <ModeRow key={mode.mode} mode={mode} nameOf={nameOf} />)}
        </div>
      ))}
      <p className="nh-trip-foot">Shorter bars are quicker.{sources.length > 0 && (sources.includes("Illustrative") ? " Illustrative times." : ` Times from ${sources.join(" and ")}.`)}</p>
    </section>
  );
}
