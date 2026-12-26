"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { RailMapView, StreetMap, useNearView } from "@/components/map-stage";
import { BusNumbers, FlatCards, Item, Key, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { TRANSPORT_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import type { AreaBus, EntryWay, TransportFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { backupWay, measuredWays, rankedStarts } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { AREA_COLOURS, BUS_COLOURS, PINE, WARN_RED } from "@/lib/maps/map-style";
import { decodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/** The train rides to choose from. Every block is ranked on 30 min. */
const TRAIN_LIMITS = [15, 30, 45];
const RANKED_LIMIT = 30;
const stationsWithin = (flat: TransportFlat, limit: number) => Object.entries(flat.trains).filter(([, [ride]]) => ride <= limit).map(([name]) => name);

const NEAREST_INFO = (
  <div>
    <p>Nearest stop is the one you can board from soonest, not the closest on a map.</p>
    <p>We look at bus stops within a 10 min walk and MRT or LRT stations within 20 min, along real walking paths. For each we add the walk to the usual wait at the morning peak, or 2 min to get into a station.</p>
    <p>Walking and waiting count a bit more than their real minutes when we choose, but the page shows the real time.</p>
  </div>
);
const DIRECT_INFO = (
  <div>
    <p>Each area is a group of buses that go the same way. More areas means more places you can reach without changing.</p>
    <p>We count every bus stop within a 400 m walk, about 5 minutes. Buses that share at least 70% of the stops ahead, in the same order, count as one area, so several buses down the same road don&apos;t add up.</p>
    <p>The buses in an area must together come at least every 15 min in the morning peak.</p>
  </div>
);
const CHANGE_INFO = (
  <div>
    <p>These are extra areas you can reach by changing bus once. The ones you can already reach by direct bus aren&apos;t counted again.</p>
    <p>You take any bus from a stop within a 400 m walk, then change to another bus at the same stop where you get off. We don&apos;t count changes that need a walk to another stop.</p>
    <p>Buses that share at least 70% of the stops ahead count as one area, and the second bus must come at least every 15 min in the morning peak.</p>
  </div>
);
const TRAIN_INFO = (
  <div>
    <p>Stations and lines in full colour are within the train time you choose. Faded ones take longer.</p>
    <p>The time is the ride from the station your trips start from, with any changes. It doesn&apos;t include the walk to that station.</p>
    <p>Every HDB block is ranked on {RANKED_LIMIT} min, so the ranking stays the same when you choose another time.</p>
  </div>
);
const BACKUP_INFO = (
  <div>
    <p>Backup stop is the next quickest one that wouldn&apos;t fail for the same reason.</p>
    <p>It must be a different stop or station, and share no bus route group or train line with your usual one. So another stop served by the same buses doesn&apos;t count, and the backup can be an MRT station.</p>
  </div>
);

type Measure = "first" | "direct" | "change" | "train" | "backup";
const KEYS: Record<Measure, string> = {
  first: "pt_access_cost_minutes", direct: "pt_direct_bus_corridors", change: "pt_one_transfer_bus_corridors", train: "pt_mrt_stations_within_30_min", backup: "pt_backup_entry_cost_minutes",
};
const OTHER_STOP = "#586761";
const CHANGE_COLOUR = "#e2963a";
/** The corners of the island, so the map of every stop shows all of it. */
const ISLAND: LonLat[] = [[103.66, 1.27], [104.0, 1.45]];

/** Whole minutes that add up: the wait is what's left of the total after the walk. */
function minutes(way: EntryWay) {
  const total = Math.max(1, Math.round(way.minutes));
  const walk = Math.min(total, Math.round(way.walk));
  return { total, walk, wait: total - walk };
}

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Where a bus ends up. A loop is named by the place where it turns back, and a plain stop says which area it is in. */
export function busEnd({ to, end, loop }: Pick<AreaBus, "to" | "end" | "loop">) {
  if (loop) return `${to}, then back to ${end}`;
  const text = / (interchange|terminal)$/.test(end) || end.includes(to) ? end : `${end}, ${to}`;
  return text[0].toUpperCase() + text.slice(1);
}
const areaColour = (index: number) => AREA_COLOURS[index % AREA_COLOURS.length];

/** On its own, an area gives each of its buses a colour. */
function busColour(area: number, buses: AreaBus[], order: number) {
  if (buses.length === 1) return areaColour(area);
  return buses.length > BUS_COLOURS.length ? areaColour(order) : BUS_COLOURS[order];
}

/** A stop's name with the code printed on its pole, as many stops share a name. Stations have no code. */
const withCode = (way: EntryWay, name: string | undefined) => (!name || way.kind === "station" ? way.id : `${name} (${way.id})`);

/** The ranking lists a stop once for each group of buses. The list shows it once, with the quickest group's times and every bus. */
export function oncePerStop(ways: EntryWay[]): EntryWay[] {
  const stops = new Map<string, EntryWay>();
  for (const way of ways) {
    const seen = stops.get(way.id);
    stops.set(way.id, seen ? { ...seen, buses: [...new Set([...seen.buses, ...way.buses])] } : way);
  }
  return [...stops.values()];
}

/** Every place the direct buses end up, with the buses that go there. The ranking counts buses that share a route once, so its number can differ. */
export function busPlaces(areas: TransportFlat["areas"]): TransportFlat["areas"] {
  const places = new Map<string, Map<string, AreaBus>>();
  for (const bus of areas.flatMap((area) => area.buses)) {
    const buses = places.get(bus.to) ?? new Map<string, AreaBus>();
    if (!buses.has(bus.number)) buses.set(bus.number, bus);
    places.set(bus.to, buses);
  }
  return [...places].map(([name, buses]) => ({ name, buses: [...buses.values()].sort((a, b) => byNumber(a.number, b.number)) }))
    .sort((a, b) => b.buses.length - a.buses.length || a.name.localeCompare(b.name));
}

/** Bus stops and train entries for one flat, with where they are. */
function placedWays(flat: TransportFlat, rollup: ModelRollupData | undefined) {
  const all = measuredWays(rollup) ?? flat.ways;
  const spot = (way: EntryWay) => flat.spots[way.id];
  return { usual: all[0] ?? null, backup: all.length ? backupWay(all) : null, others: all.slice(1), spot };
}

function transportPicture(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null): Picture {
  const home = flat.at;
  if (measure === "direct") {
    const shown = busPlaces(flat.areas).map((area, index) => ({ area, index })).filter(({ area }) => !picked || area.name === picked);
    const buses = shown.flatMap(({ area, index }) => area.buses.map((bus, order) => ({ bus, line: decodeLine(bus.line), lane: picked ? order : index, colour: picked ? busColour(index, area.buses, order) : areaColour(index) })));
    return {
      home, room: "lines", apart: Boolean(picked), fit: buses.flatMap(({ line }) => line),
      routes: buses.map(({ line, lane, colour }) => ({ line, lane, colour })),
      numbers: picked ? buses.map(({ bus, line, colour }) => ({ line, colour, text: bus.number })) : [],
      tags: shown.flatMap(({ area, index }) => {
        const furthest = area.buses.reduce((far, bus) => (bus.km > far.km ? bus : far));
        return picked || furthest.km >= 1.5 ? [{ at: furthest.tip, text: area.name, colour: areaColour(index), order: -furthest.km }] : [];
      }),
    };
  }
  if (measure === "change") {
    return { home, room: "island", fit: ISLAND, dots: [...decodeLine(flat.change).map((at) => ({ at, colour: CHANGE_COLOUR })), ...decodeLine(flat.direct).map((at) => ({ at, colour: PINE }))] };
  }
  const { usual, backup, others, spot } = placedWays(flat, rollup);
  const from = usual && spot(usual);
  if (!usual || !from || measure === "train") return { home, room: "tags", fit: [] };
  const tag = (way: EntryWay, colour: string, order: number) => ({ at: spot(way).at, text: `${withCode(way, spot(way).name)}\n${minutes(way).total} min`, colour, order });
  if (measure === "first") {
    const next = others.find((way) => spot(way) && metresBetween(spot(way).at, from.at) > 90);
    const train = usual.kind === "station" ? undefined : others.find((way) => way.kind === "station" && spot(way));
    const also = [...new Set([next, train])].filter((way): way is EntryWay => Boolean(way));
    return { home, room: "tags", fit: [from.at, ...also.map((way) => spot(way).at)], walks: [{ line: [home, from.at], colour: PINE }], tags: [tag(usual, PINE, 0), ...also.map((way) => tag(way, OTHER_STOP, 1))] };
  }
  const to = backup && spot(backup);
  return {
    home, room: "tags", fit: [from.at, ...(to ? [to.at] : [])],
    walks: [{ line: [home, from.at], colour: "#d99c97" }, ...(to ? [{ line: [home, to.at] as LonLat[], colour: PINE }] : [])],
    tags: [{ at: from.at, text: `✕ ${withCode(usual, from.name)}`, colour: WARN_RED }, ...(backup && to ? [tag(backup, PINE, 0)] : [])],
  };
}

function WayItem({ way, name }: { way: EntryWay; name: string }) {
  const { total, walk, wait } = minutes(way);
  return <Item title={way.kind === "station" ? `${name} station` : `Bus stop ${name}`} value={`${total} min`} note={way.kind === "station" ? "Train" : undefined} below={way.buses.length > 0 && <BusNumbers buses={[...way.buses].sort(byNumber)} />} valueNote={`${walk} min walk, ${wait} min ${way.kind === "station" ? "to enter" : "wait"}`} />;
}

/** A place with its bus numbers. Once picked, each bus says where it ends up. */
function AreaItem({ area, index, on, onPick }: { area: TransportFlat["areas"][number]; index: number; on: boolean; onPick: () => void }) {
  return (
    <li>
      <button type="button" className="nh-mp-item is-place" aria-pressed={on} aria-expanded={on} onClick={onPick}>
        <span className="nh-mp-mark" style={{ background: areaColour(index) }} aria-hidden="true" />
        <span><b>{area.name}</b></span>
        {!on && <BusNumbers buses={area.buses.map((bus) => bus.number)} label="Buses that go there" />}
      </button>
      {on && (
        <ul className="nh-mp-ends">
          {area.buses.map((bus, order) => <li key={bus.number}><b style={{ background: busColour(index, area.buses, order) }}>{bus.number}</b><span>{busEnd(bus)}</span></li>)}
        </ul>
      )}
    </li>
  );
}

/** The list and the words under the map for one flat and measure. */
function details(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null, limit: number, onPick: (item: string) => void): { list: { title: string; body: ReactNode } | null; caption: ReactNode } {
  if (measure === "direct") {
    const places = busPlaces(flat.areas);
    const area = places.find((item) => item.name === picked);
    return {
      caption: area ? area.buses.length === 1 ? <>Bus <b>{area.buses[0].number}</b> goes to {busEnd(area.buses[0])}.</> : <><b>{area.buses.length} buses</b> go to {area.name}. Each colour is one bus.</> : <>Where the direct buses end up. Each colour is one place.</>,
      list: {
        title: "Where the direct buses go",
        body: flat.areas.length === 0 ? <p className="nh-mp-hint">No bus stop within a short walk.</p> : (
          <>
            <p className="nh-mp-hint">Tap a place to see each bus and its last stop. The number of areas above counts buses that share most of a route once, so it can differ.</p>
            <ul className="nh-mp-items">
              {places.map((item, index) => <AreaItem key={item.name} area={item} index={index} on={item.name === picked} onPick={() => onPick(item.name)} />)}
            </ul>
          </>
        ),
      },
    };
  }
  if (measure === "change") {
    return {
      caption: <>Each dot is a bus stop. <Key colour={PINE} />{flat.directCount.toLocaleString("en-SG")} by direct bus. <Key colour={CHANGE_COLOUR} />{flat.changeCount.toLocaleString("en-SG")} more with one change.</>,
      list: { title: "Bus stops you can get to", body: <ul className="nh-mp-items"><Item title="By direct bus" value={flat.directCount.toLocaleString("en-SG")} note="Bus stops" /><Item title="With one change" value={`${flat.changeCount.toLocaleString("en-SG")} more`} note="Bus stops" colour={CHANGE_COLOUR} /></ul> },
    };
  }
  if (measure === "train") {
    const count = stationsWithin(flat, limit).length;
    const ride = picked ? flat.trains[picked] : null;
    const answer = picked === flat.station ? "the station your train rides start from" : ride ? `about ${Math.max(1, Math.round(ride[0]))} min by train from ${flat.station}, ${ride[1] === 0 ? "no change" : `${ride[1]} change${ride[1] === 1 ? "" : "s"}`}` : "no train time";
    return { list: null, caption: picked ? <><b>{picked}</b>: {answer}.</> : <><b>{count} {count === 1 ? "station" : "stations"}</b> within {limit} min of {flat.station} by train. Tap a station to see its train time here.</> };
  }
  const { usual, backup, others, spot } = placedWays(flat, rollup);
  const name = (way: EntryWay) => withCode(way, spot(way)?.name);
  const place = (way: EntryWay) => (way.kind === "station" ? `${name(way)} station` : `bus stop ${name(way)}`);
  if (!usual) return { list: { title: "Stops and stations", body: <p className="nh-mp-hint">No bus stop or station within a short walk.</p> }, caption: "No bus stop or station within a short walk." };
  const items = (ways: EntryWay[]) => <ul className="nh-mp-items">{ways.map((way) => <WayItem key={way.id} way={way} name={name(way)} />)}</ul>;
  const { total, walk, wait } = minutes(usual);
  if (measure === "first") {
    return {
      list: { title: "The quickest stops, with walking and waiting", body: items(oncePerStop([usual, ...others]).slice(0, 5)) },
      caption: <><b>{total} min</b> to {place(usual)}: {walk} min walk plus about {wait} min {usual.kind === "station" ? "to enter the station" : usual.buses.length > 1 ? `wait for the next of ${usual.buses.length} buses` : `wait for bus ${usual.buses[0] ?? ""}`}.</>,
    };
  }
  const independent = others.filter((way) => way.id !== usual.id && way.lines.length > 0 && !way.lines.some((line) => usual.lines.includes(line)));
  return {
    list: { title: `If ${place(usual)} is down`, body: independent.length ? items(oncePerStop(independent).slice(0, 4)) : <p className="nh-mp-hint">No other stop or station with different buses or lines within a short walk.</p> },
    caption: backup ? <>If {place(usual)} is down, use {place(backup)}. <b>{minutes(backup).total} min</b>, against {total} min usually. It shares no buses or train lines with your usual stop.</> : <>There is no backup with different buses or train lines within a short walk.</>,
  };
}

/** A small piece of train line, as the map draws it. */
const RailKey = ({ faded = false }: { faded?: boolean }) => (
  <svg width="34" height="14" viewBox="0 0 34 14" aria-hidden="true">
    <path d="M2 7H17" stroke="#d42e12" strokeWidth="5" opacity={faded ? 0.18 : 1} /><path d="M17 7H32" stroke="#009645" strokeWidth="5" opacity={faded ? 0.18 : 1} />
    <circle cx="17" cy="7" r="4.5" fill="#fff" stroke={faded ? "#c3c9c6" : "#182e2b"} strokeWidth="2.5" />
  </svg>
);

/** Five rankings, each with the stops, buses or trains behind it on a map. */
export function TransportSection({ flats, benchmarks, rollups, open, onOpen, children }: OpenFlat & {
  flats: MapFlat[];
  benchmarks: Record<string, LocationBenchmarks>;
  rollups: Record<string, ModelRollupData>;
  children?: ReactNode;
}) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [measure, setMeasure] = useState<Measure>("direct");
  const [limit, setLimit] = useState(RANKED_LIMIT);
  const [picked, pick] = usePick<string>(`${measure} ${open}`);
  const requests = flats.map((flat) => ({ address: flat.address, ...rankedStarts(rollups[flat.id]) }));
  const query = useQuery({ queryKey: ["maps", "transport", requests], queryFn: ({ signal }) => fetchMaps("transport", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  const pcts = measurements.map(nationalPct);
  const tones = tonesFor(pcts, true);
  // Only 30 min is ranked. Another time shows each flat's own count, coloured by which flat has more.
  const counts = measure === "train" && limit !== RANKED_LIMIT ? flats.map((_, index) => { const item = query.data?.[index]; return item ? stationsWithin(item, limit).length : null; }) : null;
  const countTones = counts && tonesFor(counts, true);
  const options: Array<{ key: Measure; text: string; info?: ReactNode }> = [
    { key: "first", text: "Nearest stop", info: NEAREST_INFO }, { key: "direct", text: "Direct buses", info: DIRECT_INFO }, { key: "change", text: "Areas with one bus change", info: CHANGE_INFO }, { key: "train", text: "Train accessibility", info: TRAIN_INFO }, { key: "backup", text: "Backup bus stop/station", info: BACKUP_INFO },
  ];
  const picture = useMemo(() => flat && transportPicture(measure, flat, rollup, picked), [measure, flat, rollup, picked]);
  const rail = useMemo(() => flat && { station: flat.station, limit, within: new Set(stationsWithin(flat, limit)), picked: measure === "train" ? picked : null }, [flat, limit, measure, picked]);
  const shown = flat && details(measure, flat, rollup, picked, limit, pick);
  const waiting = <MapWaiting query={query} found={Boolean(flat)} />;
  return (
    <SectionShell id="sec-transport" demoId="comparison-transport" title="Public transport" intro="How each block compares with every HDB block in Singapore. More filled blocks is better." sectionRef={section}>
      <MeasureButtons label="What to compare" options={options} value={measure} onChange={setMeasure} />
      {measure === "train" && (
        <div className="nh-mp-sort is-limit" role="group" aria-label="Longest train ride">
          <span>Train ride up to</span>
          {TRAIN_LIMITS.map((minutes) => <button key={minutes} type="button" aria-pressed={minutes === limit} onClick={() => setLimit(minutes)}>{minutes} min</button>)}
        </div>
      )}
      <h4 className="nh-mp-heading">{measure === "train" ? `Stations within ${limit} min by train` : TRANSPORT_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => (counts && countTones ? { value: counts[index] === null ? "…" : `${counts[index]} stations`, tone: countTones[index], below: <small>Ranked on {RANKED_LIMIT} min only</small> } : { value: measureText(measurements[index]), tone: tones[index], below: <RankBelow pct={pcts[index]} tone={tones[index]} /> })} />
      <ListAndMap
        list={shown && shown.list && { ...shown.list, title: `${flats[open].name}: ${shown.list.title}` }}
        caption={shown?.caption}
        map={flat && picture && rail ? (
          <>
            {/* The street map stays open behind the train map, so going back to it is instant. */}
            <StreetMap picture={picture} hidden={measure === "train"} />
            {measure === "train" && (
              <>
                <RailMapView scene={rail} onPick={pick} />
                <p className="nh-rail-key"><span><RailKey />Coloured: within {limit} min</span><span><RailKey faded />Faded: takes longer</span></p>
              </>
            )}
          </>
        ) : waiting}
      />
      {children}
    </SectionShell>
  );
}
