"use client";

import { MapPin } from "lucide-react";
import { useMemo, useRef, useState, type CSSProperties } from "react";

import { FlatCards, ListAndMap, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { StreetMap, useNearView } from "@/components/map-stage";
import { AddTrip, TripControls } from "@/components/trip-editor";
import { toneClass } from "@/lib/percentile-labels";
import { TRIP_ICONS, lineTags, stepColour, type TripIconName } from "@/lib/trip-icons";
import { tripPicture } from "@/lib/trip-picture";
import { MAX_TRIPS, type Trip, type TripWay } from "@/lib/trips";

const Icon = ({ name }: { name: TripIconName }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={TRIP_ICONS[name]} /></svg>;

const Lines = ({ way }: { way: TripWay }) => (
  <span className="nh-lines">
    {lineTags(way).map((tag, index) => <span key={index} className="nh-line" style={{ background: tag.colour }}><Icon name={tag.kind} />{tag.text}</span>)}
  </span>
);

/** "31 min by train, with 1 change." */
function summary(way: TripWay) {
  const rides = way.steps.filter((step) => step.kind === "bus" || step.kind === "train");
  if (!rides.length) return way.steps.some((step) => step.kind === "drive") ? "by car, before parking" : "on foot";
  const kinds = new Set(rides.map((step) => step.kind));
  const how = kinds.size > 1 ? "by bus and train" : kinds.has("train") ? "by train" : rides.length === 1 ? `on bus ${rides[0].line}` : "by bus";
  const changes = rides.length - 1;
  return `${how}, with ${changes === 0 ? "no change" : changes === 1 ? "1 change" : `${changes} changes`}`;
}

const Steps = ({ way }: { way: TripWay }) => (
  <ol className="nh-steps">
    {way.steps.filter((step) => step.minutes > 0 || (step.kind !== "walk" && step.kind !== "wait")).map((step, index) => (
      <li key={index} className={step.kind === "walk" || step.kind === "wait" ? "is-plain" : undefined} style={{ "--line-colour": stepColour(step) } as CSSProperties}>
        <span className="nh-step-icon"><Icon name={step.kind} /></span>
        <span>{step.text}{step.note && <small>{step.note}</small>}</span>
        <b>{step.minutes > 0 ? step.minutes : "Under 1"} min</b>
      </li>
    ))}
  </ol>
);

/** Every flat's time along the top. The open flat's ways to get there are below, with the picked one on the map. */
function TripBody({ trip, flats, open, onOpen, near, canEdit }: OpenFlat & { trip: Trip; flats: MapFlat[]; near: boolean; canEdit: boolean }) {
  const [picked, pick] = usePick<number>(`${trip.id} ${open} ${trip.mode} ${trip.dayType} ${trip.time}`);
  const { minutes, ways } = trip.values[open];
  const way = ways[picked ?? 0];
  const picture = useMemo(() => (way ? tripPicture(way, trip.label) : null), [way, trip.label]);
  return (
    <div className="nh-trip-body">
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => {
        const value = trip.values[index];
        const tone = value.tone === "neutral" ? null : value.tone;
        return {
          value: value.minutes === null ? "No time" : `${value.minutes} min`, tone,
          below: <>{value.note && <small className={`nh-trip-note ${toneClass(tone)}`}>{value.note}</small>}{value.ways[0] && <Lines way={value.ways[0]} />}</>,
        };
      }} />
      {way ? (
        <ListAndMap
          list={{
            title: trip.mode === "DRIVING" ? "The drive" : ways.length > 1 ? "Ways to get there, quickest first" : "The way there",
            body: ways.map((item, index) => (
              <div key={index} className={item === way ? "nh-way is-open" : "nh-way"}>
                <button type="button" aria-pressed={item === way} onClick={() => { if (item !== way) pick(index); }}><Lines way={item} /><b>{item.minutes} min</b></button>
                {item === way && <Steps way={item} />}
              </div>
            )),
          }}
          map={picture ? near && <StreetMap picture={picture} /> : <p className="nh-map-gone">There is no map for this route.</p>}
          caption={<><b>{way.minutes} min</b> {summary(way)}.</>}
        />
      ) : minutes !== null && <p className="nh-trip-status">{canEdit ? "We have the time for this trip, but not its route. Change the time or day to look it up." : "There is no route to show for this trip."}</p>}
    </div>
  );
}

/** With a `sessionId`, trips can be added, changed and removed. Samples and the demo leave it out. */
export function TripsCard({ trips, flats, open, onOpen, timeLabel, sessionId }: OpenFlat & {
  trips: Trip[];
  flats: MapFlat[];
  timeLabel: (dayType: string, time: string) => string;
  sessionId?: string;
}) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  if (!flats.length || (!trips.length && !sessionId)) return null;
  const shown = trips.find((trip) => trip.id === chosen) ?? trips[0];
  const canAdd = Boolean(sessionId) && trips.length < MAX_TRIPS;
  const sources = [...new Set(trips.flatMap((trip) => trip.sources))];
  return (
    <section id="sec-trips" ref={section} data-demo-id="comparison-trips" className="nh-card nh-rc-card" aria-labelledby="journey-heading">
      <h3 id="journey-heading" className="nh-rc-title">Your trips</h3>
      <p className="nh-rc-intro">
        {!trips.length ? "Add a place you go often, and we'll show the time and the route from each flat."
          : sessionId ? "The time and the route to the places you go often. Change how or when you go, or add another place."
            : "The time and the route to the places you go often, at the time you chose."}
      </p>
      {(trips.length > 1 || canAdd) && (
        <div className="nh-trip-tabs" role="group" aria-label="Choose a trip">
          {trips.map((trip) => <button key={trip.id} type="button" aria-pressed={!adding && trip === shown} onClick={() => { setChosen(trip.id); setAdding(false); }}>{trip.label}</button>)}
          {canAdd && <button type="button" ref={addButton} className="is-add" aria-expanded={adding} onClick={() => setAdding(true)}>+ Add a trip</button>}
        </div>
      )}
      {sessionId && adding && <AddTrip sessionId={sessionId} onClose={(added) => { if (added) setChosen(added); setAdding(false); window.requestAnimationFrame(() => addButton.current?.focus()); }} />}
      {/* Every trip stays on the page, so a change is still sent after another trip is opened. */}
      {trips.map((trip) => {
        const visible = trip === shown && !adding;
        return (
          <div key={trip.id} className={busy === trip.id ? "nh-trip is-busy" : "nh-trip"} hidden={!visible}>
            <div className="nh-trip-head">
              <span className="nh-trip-pin"><MapPin size={20} aria-hidden="true" /></span>
              <div className="nh-trip-place">
                <h4>{trip.label}</h4>
                {trip.address && <p>{trip.address}</p>}
              </div>
              {sessionId ? <TripControls sessionId={sessionId} trip={trip} onBusy={(on) => setBusy((now) => (on ? trip.id : now === trip.id ? null : now))} />
                : <span className="nh-trip-time">{trip.mode === "DRIVING" ? "Driving" : "Public transport"}, {timeLabel(trip.dayType, trip.time).replace(/^Week/, "week")}</span>}
            </div>
            {visible && <TripBody trip={trip} flats={flats} open={open} onOpen={onOpen} near={near} canEdit={Boolean(sessionId)} />}
          </div>
        );
      })}
      {sessionId && trips.length >= MAX_TRIPS && <p className="nh-trip-foot">You can compare up to {MAX_TRIPS} trips. Remove one to add another.</p>}
      {sources.length > 0 && <p className="nh-trip-foot">{sources.includes("Illustrative") ? "Illustrative times." : `Times and routes from ${sources.join(" and ")}.`}</p>}
    </section>
  );
}
