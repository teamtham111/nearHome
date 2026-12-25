"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState } from "react";

import { fetchPlaceAnswers, type FlatQuery, type PlaceTrip, type TrainTrip } from "@/lib/check-a-place";

const STARTING_PLACES = ["Orchard", "City Hall", "Changi Airport"];

export function trainText(train: TrainTrip): string {
  if (train.status === "no_station_at_place") return "no station there";
  if (train.status === "no_station_near_flat") return "no station within a 30-minute walk";
  if (train.walkOnly) return `${train.minutes} min walk to the station`;
  const changes = train.changes === 0 ? "no change" : `${train.changes} change${train.changes === 1 ? "" : "s"}`;
  return `about ${train.minutes} min, ${changes}, from ${train.station}`;
}

function Answer({ name, trip }: { name: string; trip: PlaceTrip | null }) {
  return (
    <div className="nh-cp-answer">
      <span className="nh-rc-flat">{name}</span>
      {!trip ? (
        <p className="nh-cp-note">We couldn&apos;t find this block, so its buses can&apos;t be shown.</p>
      ) : trip.walk !== null ? (
        <p className="nh-cp-count"><strong>Walk</strong> {trip.walk} {trip.walk === 1 ? "minute" : "minutes"} away</p>
      ) : (
        <>
          <p className="nh-cp-count"><strong>{trip.buses.length}</strong> direct {trip.buses.length === 1 ? "bus" : "buses"}</p>
          <dl className="nh-cp-times">
            <div><dt>Bus</dt><dd>{trip.buses.length ? `from ${trip.buses[0].walk + trip.buses[0].ride} min` : "none without a change"}</dd></div>
            <div><dt>MRT</dt><dd>{trainText(trip.train)}</dd></div>
          </dl>
          {trip.buses.length > 0 && (
            // Focusable so the list can be scrolled with the keyboard.
            <ul className="nh-cp-buses" tabIndex={trip.buses.length > 3 ? 0 : undefined} aria-label={`Direct buses from ${name}`}>
              {trip.buses.map((bus) => (
                <li key={bus.number}>
                  <b>{bus.number}</b>
                  <span>{bus.walk} min walk, {bus.ride} min ride{bus.every ? `, every ${bus.every} min` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** Pick a place and compare how many buses go there from each flat, and how long the MRT takes. */
export function CheckAPlace({ flats }: { flats: Array<FlatQuery & { id: string; name: string }> }) {
  const headingId = useId();
  const [chosen, setChosen] = useState(STARTING_PLACES);
  const [current, setCurrent] = useState(STARTING_PLACES[0]);
  const queries = flats.map(({ address, walks }) => ({ address, walks }));
  const { data, isError, refetch } = useQuery({
    queryKey: ["check-a-place", queries],
    queryFn: ({ signal }) => fetchPlaceAnswers(queries, signal),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  const add = (place: string) => {
    if (!place) return;
    setChosen((places) => (places.includes(place) ? places : [...places, place]));
    setCurrent(place);
  };
  const remove = (place: string) => {
    const rest = chosen.filter((name) => name !== place);
    if (place === current && rest.length) setCurrent(rest[Math.min(chosen.indexOf(place), rest.length - 1)]);
    setChosen(rest);
  };
  const index = data?.places.findIndex((place) => place.name === current) ?? -1;
  const place = data?.places[index];

  return (
    <section className="nh-cp" aria-labelledby={headingId}>
      <div>
        <h4 id={headingId}>Check a place</h4>
        <p className="nh-cp-note">See how many direct buses go there from stops within a 10-minute walk, and how long the MRT takes.</p>
      </div>
      {isError ? (
        <p className="nh-cp-note" role="alert">
          The bus and MRT times could not be loaded. <button type="button" className="font-semibold text-teal-700 hover:underline" onClick={() => refetch()}>Try again</button>
        </p>
      ) : (
        <>
          <div className="nh-cp-places">
            {chosen.map((name) => (
              <span key={name} className={name === current ? "nh-cp-place is-on" : "nh-cp-place"}>
                <button type="button" aria-pressed={name === current} onClick={() => setCurrent(name)}>{name}</button>
                <button type="button" className="nh-cp-remove" aria-label={`Remove ${name}`} onClick={() => remove(name)}><X size={16} aria-hidden="true" /></button>
              </span>
            ))}
            <select className="nh-cp-add" aria-label="Add a place" value="" disabled={!data} onChange={(event) => add(event.target.value)}>
              <option value="">Add a place</option>
              {data?.places.filter((option) => !chosen.includes(option.name)).map((option) => <option key={option.name}>{option.name}</option>)}
            </select>
          </div>
          {chosen.length === 0 ? (
            <p className="nh-cp-empty">Add a place to compare {flats.length === 1 ? "your flat" : flats.length === 2 ? "the two flats" : "the flats"}.</p>
          ) : !data || !place ? (
            <p className="nh-cp-note" role="status">Checking buses and trains…</p>
          ) : (
            <>
              <p className="nh-cp-to" aria-live="polite"><strong>To {place.name}</strong> {place.known_for && `for ${place.known_for}`}</p>
              <div className="nh-cp-answers">
                {flats.map((flat, position) => <Answer key={`${flat.id}-${place.name}`} name={flat.name} trip={data.flats[position]?.[index] ?? null} />)}
              </div>
              <p className="nh-cp-note">Estimated times: the walk plus the ride, without waiting. &ldquo;Every 10 min&rdquo; is how often the bus comes in the morning peak.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
