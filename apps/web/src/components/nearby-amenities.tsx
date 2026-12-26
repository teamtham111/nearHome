"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BusFront, CarFront, Footprints, ShoppingBag, Stethoscope, Trees, type LucideIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { StreetMap, useNearView } from "@/components/map-stage";
import { FlatCards, Item, ListAndMap, MapWaiting, MeasureButtons, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { tonesFor } from "@/components/result-cards";
import type { Picture } from "@/lib/maps/flat-map";
import { PINE } from "@/lib/maps/map-style";
import { AMENITY_GROUPS, MODE_LIMITS, TRAVEL_MODES, distanceText, fetchAmenities, type Amenity, type AmenityGroup, type FlatAmenities, type TravelMode } from "@/lib/nearby-amenities";
import { decodeLine } from "@/lib/polyline";

const GROUPS: Record<AmenityGroup, { tab: string; one: string; many: string; colour: string; Icon: LucideIcon }> = {
  shopping: { tab: "Shopping", one: "supermarket or mall", many: "supermarkets and malls", colour: "#b0501a", Icon: ShoppingBag },
  healthcare: { tab: "Healthcare", one: "clinic or hospital", many: "clinics and hospitals", colour: "#8a3a72", Icon: Stethoscope },
  parks: { tab: "Parks", one: "park", many: "parks", colour: "#3d7a34", Icon: Trees },
};
const MODES: Record<TravelMode, { name: string; within: string; Icon: LucideIcon }> = {
  walk: { name: "Walking", within: "a 15 min walk", Icon: Footprints },
  transit: { name: "Public transport", within: "30 min by public transport", Icon: BusFront },
  drive: { name: "Driving", within: "a 15 min drive", Icon: CarFront },
};
const LEG_COLOURS = { bus: "#1f5fbf", train: "#8a2fb0", drive: PINE, walk: PINE };

const count = (group: AmenityGroup, within: number) => `${within.toLocaleString("en-SG")} ${within === 1 ? GROUPS[group].one : GROUPS[group].many}`;

function amenityPicture(flat: FlatAmenities, group: AmenityGroup, picked: number | null): Picture {
  const { list, all } = flat.groups[group];
  const { colour } = GROUPS[group];
  const place = picked === null ? null : list[picked];
  const legs = (place?.legs ?? []).map((leg) => ({ ...leg, points: decodeLine(leg.line) }));
  return {
    home: flat.at, room: "pins",
    fit: legs.length ? legs.flatMap((leg) => leg.points) : list.map((item) => item.at),
    dots: all ? decodeLine(all).map((at) => ({ at, colour })) : [],
    pins: list.map((item, index) => ({ at: item.at, text: String(index + 1), colour, on: index === picked })),
    routes: legs.filter((leg) => leg.kind !== "walk").map((leg) => ({ line: leg.points, colour: LEG_COLOURS[leg.kind] })),
    // On foot the exact path isn't kept, so the line is straight.
    walks: legs.length ? legs.filter((leg) => leg.kind === "walk").map((leg) => ({ line: leg.points, colour: PINE })) : place ? [{ line: [flat.at, place.at], colour }] : [],
  };
}

const how = (place: Amenity) => (place.metres !== undefined ? distanceText(place.metres) : place.legs?.some((leg) => leg.kind === "drive") ? "by car" : place.legs?.some((leg) => leg.kind === "train") ? "by train" : place.legs?.some((leg) => leg.kind === "bus") ? "by bus" : "on foot");
const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);

/** The places each flat can get to. Everything on the page that asks for the same flats and way of travelling shares one request. */
export function useAmenities(flats: MapFlat[], mode: TravelMode, enabled: boolean) {
  const addresses = flats.map((flat) => flat.address);
  return useQuery({
    queryKey: ["nearby-amenities", mode, addresses],
    queryFn: async ({ signal }) => ({ mode, ...(await fetchAmenities(addresses, mode, signal)) }),
    enabled, staleTime: Infinity, placeholderData: keepPreviousData,
  });
}

/** Shops, healthcare and parks each flat can get to on foot, by public transport or by car. */
export function NearbyAmenities({ flats, open, onOpen }: OpenFlat & { flats: MapFlat[] }) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [group, setGroup] = useState<AmenityGroup>("shopping");
  const [mode, setMode] = useState<TravelMode>("walk");
  const [picked, pick] = usePick<number>(`${mode} ${group} ${open}`);
  const query = useAmenities(flats, mode, near);
  const { data, isPlaceholderData: changing } = query;
  // Until the new way of travelling has loaded, everything still describes the old one.
  const shownMode = data?.mode ?? mode;
  const flat = data?.flats[open] ?? null;
  const picture = useMemo(() => flat && amenityPicture(flat, group, changing ? null : picked), [flat, group, picked, changing]);
  const within = flats.map((_, index) => data?.flats[index]?.groups[group].within ?? null);
  const tones = tonesFor(within, true);
  const list = flat?.groups[group].list ?? [];
  const place = picked === null || changing ? null : list[picked];
  return (
    <SectionShell id="sec-amenities" demoId="comparison-amenities" title="Nearby amenities" intro="What you can get to from each flat. Choose how you would travel." sectionRef={section}>
      <div className="nh-mp-travel" role="group" aria-label="How you would get there">
        {TRAVEL_MODES.map((key) => {
          const { name, Icon } = MODES[key];
          return <button key={key} type="button" aria-pressed={key === mode} onClick={() => setMode(key)}><Icon size={24} aria-hidden="true" /><span>{name}<small>up to {MODE_LIMITS[key]} min</small></span></button>;
        })}
      </div>
      <MeasureButtons label="Type of place" value={group} onChange={setGroup} options={AMENITY_GROUPS.map((key) => { const { tab, Icon } = GROUPS[key]; return { key, text: tab, icon: <Icon size={18} aria-hidden="true" /> }; })} />
      <h4 className="nh-mp-heading">{GROUPS[group].tab} within {MODES[shownMode].within}{changing && <span role="status"> (finding places…)</span>}</h4>
      <FlatCards
        flats={flats} open={open} onOpen={onOpen}
        card={(index) => {
          const found = data?.flats[index]?.groups[group];
          return { value: found ? found.within.toLocaleString("en-SG") : "—", tone: tones[index], below: <small>{found ? `${found.within === 1 ? GROUPS[group].one : GROUPS[group].many}${found.list[0] ? `. Nearest ${found.list[0].minutes} min` : ""}` : data ? "Block not found" : "Finding places…"}</small> };
        }}
      />
      <ListAndMap
        list={flat && {
          body: list.length === 0 ? <p className="nh-mp-hint">None within {shownMode === "walk" ? "a 35 min walk" : MODES[shownMode].within}.</p> : (
            <ol className="nh-mp-items">
              {list.map((item, index) => <Item key={`${item.name}-${item.at.join()}`} mark={index + 1} colour={GROUPS[group].colour} title={item.name} note={[item.kind, item.detail].filter(Boolean).join(", ")} value={`${item.minutes} min`} valueNote={how(item)} on={picked === index} onPick={() => pick(index)} />)}
            </ol>
          ),
        }}
        map={flat && picture ? <StreetMap picture={picture} onPin={pick} /> : <MapWaiting query={query} found={Boolean(flat)} />}
        caption={flat && (place ? (
          place.metres !== undefined ? <><b>{place.name}</b>, {place.minutes} min walk ({distanceText(place.metres)}).</>
            : shownMode === "drive" ? <><b>{place.name}</b>, about {place.minutes} min by car, before parking.</>
              : <><b>{place.name}</b>, about {place.minutes} min door to door. {sentence((place.legs ?? []).map((leg) => leg.text).join(", "))}.</>
        ) : shownMode === "walk" ? <><b>{count(group, flat.groups[group].within)}</b> within {MODES.walk.within}. {flat.groups[group].within > list.length ? `The nearest ${list.length} are numbered.` : flat.groups[group].within === 0 && list.length > 0 && "The nearest ones are numbered."}</>
          : <><b>{count(group, flat.groups[group].within)}</b> within {MODES[shownMode].within}. Each dot is one. {list.length > 0 && "The numbered ones are in the list. Tap one to see the way there."}</>)}
      />
      <p className="nh-cp-note">
        {shownMode === "walk" ? "Walking times are estimates along mapped paths." : shownMode === "transit" ? "Times are estimates: the walk, half the time between buses, and the ride, with at most one bus to a station." : "Drive times are estimates without traffic or parking."}
        {group === "healthcare" && " Some clinics may be missing, moved or closed."} Places and roads: © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.{data?.sources?.includes("Google Maps") && group !== "parks" && <> {group === "healthcare" ? "Clinics" : "Some supermarkets"}: <span translate="no">Google Maps</span>.</>}{shownMode === "transit" && " Buses and trains: LTA DataMall."}
      </p>
    </SectionShell>
  );
}
