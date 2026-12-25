"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { GraduationCap, ShoppingBag, Stethoscope, Trees, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { AMENITY_GROUPS, MAP_HEIGHT, MAP_WIDTH, distanceText, fetchAmenities, mapView, type AmenityGroup, type FlatAmenities } from "@/lib/nearby-amenities";

const LABELS: Record<AmenityGroup, { tab: string; one: string; many: string; Icon: LucideIcon }> = {
  schools: { tab: "Schools", one: "school", many: "schools", Icon: GraduationCap },
  shopping: { tab: "Shopping", one: "supermarket or mall", many: "supermarkets and malls", Icon: ShoppingBag },
  healthcare: { tab: "Healthcare", one: "clinic or hospital", many: "clinics and hospitals", Icon: Stethoscope },
  parks: { tab: "Parks", one: "park", many: "parks", Icon: Trees },
};

const percent = (value: number, whole: number) => `${(value / whole) * 100}%`;

function FlatMap({ name, amenities, group, selected, onSelect }: {
  name: string;
  amenities: FlatAmenities;
  group: AmenityGroup;
  selected: number | null;
  onSelect: (index: number) => void;
}) {
  const { nearest } = amenities.groups[group];
  const view = useMemo(() => mapView(amenities.at, nearest.map((place) => place.at)), [amenities.at, nearest]);
  return (
    <div className="nh-na-map" role="group" aria-label={`Map of ${LABELS[group].many} near ${name}`}>
      <div className="nh-na-tiles" aria-hidden="true">
        {view.tiles.map((tile) => (
          // Map tiles are already the right size, so next/image has nothing to do.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${tile.z}/${tile.x}/${tile.y}`}
            src={`https://www.onemap.gov.sg/maps/tiles/Grey_HD/${tile.z}/${tile.x}/${tile.y}.png`}
            alt=""
            loading="lazy"
            style={{ left: percent(tile.left, MAP_WIDTH), top: percent(tile.top, MAP_HEIGHT), width: percent(tile.size, MAP_WIDTH), height: percent(tile.size, MAP_HEIGHT) }}
          />
        ))}
      </div>
      <span className="nh-na-home" style={{ left: percent(view.home[0], MAP_WIDTH), top: percent(view.home[1], MAP_HEIGHT) }}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5 1.5 7.3h1.8V14h3.4v-3.8h2.6V14h3.4V7.3h1.8z" /></svg>
        <span className="sr-only">{name}</span>
      </span>
      {view.pins.map(([x, y], index) => (
        <button
          key={index}
          type="button"
          className={selected === index ? "nh-na-pin is-on" : "nh-na-pin"}
          aria-label={`${index + 1}. ${nearest[index].name}`}
          aria-pressed={selected === index}
          style={{ left: percent(x, MAP_WIDTH), top: percent(y, MAP_HEIGHT) }}
          onClick={() => onSelect(index)}
        >
          {index + 1}
        </button>
      ))}
      <span className="nh-na-credit">
        {/* OneMap requires its logo and this wording wherever its map is shown. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="https://www.onemap.gov.sg/web-assets/images/logo/om_logo.png" alt="" width={16} height={16} />
        <a href="https://www.onemap.gov.sg/" target="_blank" rel="noopener noreferrer">OneMap</a> © contributors | <a href="https://www.sla.gov.sg/" target="_blank" rel="noopener noreferrer">Singapore Land Authority</a>
      </span>
    </div>
  );
}

function Flat({ name, amenities, group }: { name: string; amenities: FlatAmenities | null; group: AmenityGroup }) {
  const [selected, setSelected] = useState<number | null>(null);
  if (!amenities) {
    return (
      <div className="nh-na-flat">
        <h4>{name}</h4>
        <p className="nh-cp-note">We couldn&apos;t find this block, so the places near it can&apos;t be shown.</p>
      </div>
    );
  }
  const { within, nearest } = amenities.groups[group];
  const toggle = (index: number) => setSelected((current) => (current === index ? null : index));
  return (
    <div className="nh-na-flat">
      <h4>{name}</h4>
      <p className="nh-na-count"><strong>{within}</strong> {within === 1 ? LABELS[group].one : LABELS[group].many} within a 15 min walk</p>
      <FlatMap name={name} amenities={amenities} group={group} selected={selected} onSelect={toggle} />
      {nearest.length === 0 ? (
        <p className="nh-cp-note">None within a 35 min walk.</p>
      ) : (
        <ol className="nh-na-list" aria-label={`Nearest ${LABELS[group].many} to ${name}`}>
          {nearest.map((place, index) => (
            <li key={`${place.name}-${place.at.join()}`}>
              <button type="button" className={selected === index ? "is-on" : undefined} aria-pressed={selected === index} onClick={() => toggle(index)}>
                <span className="nh-na-number" aria-hidden="true">{index + 1}</span>
                <span><b>{place.name}</b><small>{[place.kind, place.detail].filter(Boolean).join(" · ")}</small></span>
                <span className="nh-na-walk"><b>{place.minutes} min</b><small>{distanceText(place.metres)}</small></span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Schools, shops, healthcare and parks near each flat: a map and a list per flat, next to each other. */
export function NearbyAmenities({ flats }: { flats: Array<{ id: string; name: string; address: string }> }) {
  const [group, setGroup] = useState<AmenityGroup>("shopping");
  const addresses = flats.map((flat) => flat.address);
  const { data, isError, refetch } = useQuery({
    queryKey: ["nearby-amenities", addresses],
    queryFn: ({ signal }) => fetchAmenities(addresses, signal),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  return (
    <section id="sec-amenities" data-demo-id="comparison-amenities" className="nh-card nh-rc-card" aria-labelledby="amenities-heading">
      <h3 id="amenities-heading" className="nh-rc-title">Nearby amenities</h3>
      <p className="nh-rc-intro">The nearest places you can walk to from each flat. Tap a place to find it on the map.</p>
      {isError ? (
        <p className="nh-cp-note" role="alert">
          The nearby places could not be loaded. <button type="button" className="font-semibold text-teal-700 hover:underline" onClick={() => refetch()}>Try again</button>
        </p>
      ) : (
        <>
          <div className="nh-na-groups" role="group" aria-label="Type of place">
            {AMENITY_GROUPS.map((key) => {
              const { tab, Icon } = LABELS[key];
              return (
                <button key={key} type="button" className={`nh-na-${key}`} aria-pressed={key === group} onClick={() => setGroup(key)}>
                  <Icon size={18} aria-hidden="true" />{tab}
                </button>
              );
            })}
          </div>
          {!data ? (
            <p className="nh-cp-note" role="status">Finding places nearby…</p>
          ) : (
            <div className={`nh-na-flats nh-na-${group}`}>
              {/* The key drops the highlighted place when the type of place changes. */}
              {flats.map((flat, index) => <Flat key={`${flat.id}-${group}`} name={flat.name} amenities={data.flats[index] ?? null} group={group} />)}
            </div>
          )}
          <p className="nh-cp-note">
            Up to six nearest places are listed. Walking times are estimates along mapped paths. {group === "healthcare" && "Some clinics may be missing, moved or closed. "}
            {group === "schools"
              ? <>Schools: MOE, under the <a className="underline" href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener noreferrer">Open Data Licence</a>. Paths</>
              : "Places and paths"}: © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.
          </p>
        </>
      )}
    </section>
  );
}
