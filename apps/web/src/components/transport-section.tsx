"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { RailMapView, StreetMap, useNearView } from "@/components/map-stage";
import { BusNumbers, FlatCards, Item, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { TRANSPORT_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import { TRIP_LIMITS, areasBetterThan, type TripLimit } from "@/lib/bus-area-ranks";
import type { AreaBus, BusTrip, EntryWay, TransportFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { backupWay, measuredWays, rankedStart } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { AREA_COLOURS, BUS_COLOURS, INK, PINE, WARN_RED } from "@/lib/maps/map-style";
import { decodeLine, metresBetween, type LonLat } from "@/lib/polyline";

/** The train rides to choose from. Every block is ranked on 30 min. */
const TRAIN_LIMITS = [15, 30, 45];
const RANKED_LIMIT = 30;
const stationsWithin = (flat: TransportFlat, limit: number) => Object.entries(flat.trains).filter(([, [ride]]) => ride <= limit).map(([name]) => name);

/** How many areas data/bus-area-ranks.json was worked out for. */
const AREA_COUNT = 37;
/** The trip to an area within this time, by direct bus if there is one. */
export const wayWithin = (trip: BusTrip, limit: number) => trip.ways.filter((way) => way.minutes <= limit).sort((a, b) => a.legs.length - b.legs.length)[0] ?? null;

/** The areas a flat reaches within this time, quickest first. */
export function areasWithin(flat: TransportFlat, limit: number) {
  const reached = flat.trips.flatMap((trip) => { const way = wayWithin(trip, limit); return way ? [{ trip, way }] : []; }).sort((a, b) => a.way.minutes - b.way.minutes);
  const nearby = flat.trips.filter((trip) => trip.walk !== null);
  const direct = reached.filter(({ way }) => way.legs.length === 1);
  const change = reached.filter(({ way }) => way.legs.length === 2);
  // Both counts are of the same areas in the same time, so changing buses can only add to the direct count.
  const directCount = nearby.length + direct.length;
  return { reached, nearby, direct, change, directCount, count: directCount + change.length };
}

/** Every direct bus that gets to an area within this time, quickest first. */
export const busesWithin = (trip: BusTrip, limit: number) => trip.buses.filter((bus) => bus.minutes <= limit);

const NEAREST_INFO = (
  <div>
    <p>Nearest stop is the one you can board from soonest, not the closest on a map.</p>
    <p>We look at bus stops within a 10 min walk and MRT or LRT stations within 20 min, along real walking paths. For each we add the walk to the usual wait at the morning peak, or 2 min to get into a station.</p>
    <p>Walking and waiting count a bit more than their real minutes when we choose, but the page shows the real time.</p>
  </div>
);
const BUS_TIMES = "Times are estimates: the walk to the stop, half the usual gap between buses at the morning peak for each bus, and the ride at 17 km/h. The walk at the other end isn't included.";
const DIRECT_INFO = (
  <div>
    <p>We check the same {AREA_COUNT} areas for every flat: all the HDB towns, plus places people often go, such as Orchard and Changi Airport. We count the ones a single bus takes you to in the time you choose. Areas within a 15 min walk count too.</p>
    <p>Buses can leave from any stop within a 10 min walk. An area counts once, however many buses go there.</p>
    <p>“Areas with one bus change” uses the same areas, stops and times, so it is never lower than this.</p>
    <p>{BUS_TIMES}</p>
    <p>Every HDB block is ranked on this count for each time. The overall public transport score uses the 60 min count.</p>
  </div>
);
const CHANGE_INFO = (
  <div>
    <p>We check the same {AREA_COUNT} areas for every flat: all the HDB towns, plus places people often go, such as Orchard and Changi Airport. We count the ones you can reach by bus in the time you choose, changing once at most. Areas within a 15 min walk count too.</p>
    <p>This starts from the areas you reach by direct bus and adds the ones you gain by changing, so it is never lower than “Direct buses”.</p>
    <p>You start from any bus stop within a 10 min walk and change at the stop where you get off. We don&apos;t count changes that need a walk to another stop.</p>
    <p>{BUS_TIMES}</p>
    <p>Every HDB block is ranked on this count for each time. The overall public transport score uses the 60 min count.</p>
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
  first: "pt_access_cost_minutes", direct: "pt_direct_bus_areas_within_60_min", change: "pt_bus_areas_within_60_min", train: "pt_mrt_stations_within_30_min", backup: "pt_backup_entry_cost_minutes",
};
const OTHER_STOP = "#586761";

/** Whole minutes that add up: the wait is what's left of the total after the walk. */
function minutes(way: EntryWay) {
  const total = Math.max(1, Math.round(way.minutes));
  const walk = Math.min(total, Math.round(way.walk));
  return { total, walk, wait: total - walk };
}

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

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

/** Bus stops and train entries for one flat, with where they are. */
function placedWays(flat: TransportFlat, rollup: ModelRollupData | undefined) {
  const all = measuredWays(rollup) ?? flat.ways;
  const spot = (way: EntryWay) => flat.spots[way.id];
  return { usual: all[0] ?? null, backup: all.length ? backupWay(all) : null, others: all.slice(1), spot };
}

function transportPicture(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null, tripLimit: number): Picture {
  const home = flat.at;
  if (measure === "direct" || measure === "change") {
    const found = areasWithin(flat, tripLimit);
    // Direct areas come first, so each keeps its colour in both measures.
    const reached = measure === "direct" ? found.direct : [...found.direct, ...found.change];
    const item = reached.find(({ trip }) => trip.name === picked);
    if (item?.way.legs.length === 2) {
      const { trip, way } = item;
      const legs = way.legs.map((leg, order) => ({ line: decodeLine(leg.line), colour: BUS_COLOURS[order], text: leg.bus, lane: order }));
      return {
        home, room: "tags", apart: true, fit: [trip.at, ...legs.flatMap(({ line }) => line)], routes: legs, numbers: legs,
        tags: [{ at: trip.at, text: `${trip.name}\n${way.minutes} min`, colour: BUS_COLOURS[1], order: 0 }, { at: way.legs[0].at, text: "Change here", colour: INK, order: 1 }],
      };
    }
    const shown = reached.map(({ trip, way }, index) => ({ trip, way, index })).filter(({ trip }) => !item || trip === item.trip);
    // One line an area, by its quickest trip. A picked area shows every direct bus that goes there.
    const lines = shown.flatMap(({ trip, way, index }) => {
      if (!item) return [{ line: way.legs.flatMap((leg) => decodeLine(leg.line)), lane: index, colour: areaColour(index), text: "" }];
      const buses = busesWithin(trip, tripLimit);
      return buses.map((bus, order) => ({ line: decodeLine(bus.line), lane: order, colour: busColour(index, buses, order), text: bus.number }));
    });
    return {
      home, room: item ? "lines" : "areas", apart: Boolean(item), fit: [...shown.map(({ trip }) => trip.at), ...lines.flatMap(({ line }) => line)],
      routes: lines, numbers: item ? lines : [],
      tags: shown.map(({ trip, way, index }) => ({ at: trip.at, text: trip.name, colour: areaColour(index), order: way.minutes })),
    };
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

/** An area and the buses to take. Once picked, it says where each bus goes. */
function AreaRow({ name, about, chips, index, on, onPick, children }: { name: string; about: number; chips: ReactNode; index: number; on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <li>
      <button type="button" className="nh-mp-item is-place" aria-pressed={on} aria-expanded={on} onClick={onPick}>
        <span className="nh-mp-mark" style={{ background: areaColour(index) }} aria-hidden="true" />
        <span><b>{name}</b><small>About {about} min</small></span>
        {!on && chips}
      </button>
      {on && <ul className="nh-mp-ends">{children}</ul>}
    </li>
  );
}

const BusRow = ({ number, colour, to, note }: { number: string; colour: string; to: string; note: string }) => <li><b style={{ background: colour }}>{number}</b><span>To {to}<small>{note}</small></span></li>;

/** The bus stop where you change, said as a place: "the stop after Toa Payoh Rise". */
const changeStop = (name: string) => name.replace(/^(after|before|opposite) /, "the stop $1 ");

/** Areas in the order of their colours. `first` is the colour of the first one. */
function AreaRows({ items, first = 0, limit, picked, onPick }: { items: ReturnType<typeof areasWithin>["reached"]; first?: number; limit: number; picked: string | null; onPick: (item: string) => void }) {
  return (
    <ul className="nh-mp-items">
      {items.map(({ trip, way }, order) => {
        const index = first + order;
        const [one, two] = way.legs;
        const buses = busesWithin(trip, limit);
        return (
          <AreaRow key={trip.name} name={trip.name} about={way.minutes} index={index} on={trip.name === picked} onPick={() => onPick(trip.name)}
            chips={two ? <BusNumbers buses={[one.bus, two.bus]} label="Buses to take, in order" then /> : <BusNumbers buses={buses.map((bus) => bus.number).sort(byNumber)} label="Buses that go there" />}>
            {two
              ? <><BusRow number={one.bus} colour={BUS_COLOURS[0]} to={changeStop(one.to)} note="Change here, at the same stop" /><BusRow number={two.bus} colour={BUS_COLOURS[1]} to={trip.name} note={`About ${way.minutes} min for the whole trip`} /></>
              : buses.map((bus, place) => <BusRow key={bus.number} number={bus.number} colour={busColour(index, buses, place)} to={bus.end} note={`About ${bus.minutes} min to ${trip.name}`} />)}
          </AreaRow>
        );
      })}
    </ul>
  );
}

const OnFoot = ({ trips }: { trips: BusTrip[] }) => trips.length > 0 && <><h5 className="nh-mp-group">On foot</h5><ul className="nh-mp-items">{trips.map((trip) => <Item key={trip.name} colour={OTHER_STOP} title={trip.name} value={`${trip.walk} min`} note="Walk" />)}</ul></>;

/** The list and the words under the map for one flat and measure. */
function details(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null, limit: number, tripLimit: number, onPick: (item: string) => void): { list: { title: string; body: ReactNode } | null; caption: ReactNode } {
  if (measure === "direct" || measure === "change") {
    const { direct, change, nearby, directCount, count } = areasWithin(flat, tripLimit);
    const changing = measure === "change";
    const found = (changing ? [...direct, ...change] : direct).find(({ trip }) => trip.name === picked);
    const buses = found ? busesWithin(found.trip, tripLimit) : [];
    const [first, second] = found?.way.legs ?? [];
    const within = `within about ${tripLimit} min, with walking and waiting`;
    const rows = { limit: tripLimit, picked, onPick };
    return {
      caption: !found ? changing ? <><b>{direct.length}</b> by direct bus and <b>{change.length}</b> more with one change, {within}. Each line is the quickest trip to that area.</>
        : <><b>{direct.length}</b> {direct.length === 1 ? "area" : "areas"} by direct bus {within}. Each line is the quickest bus to that area.</>
        : second ? <><b>{found.trip.name}</b>, about {found.way.minutes} min: bus {first.bus} to {changeStop(first.to)}, then bus {second.bus} from the same stop.</>
          : buses.length === 1 ? <>Bus <b>{buses[0].number}</b> goes to {found.trip.name} in about {buses[0].minutes} min.</> : <><b>{buses.length} buses</b> go to {found.trip.name}. Each colour is one bus.</>,
      list: {
        title: changing ? "Areas you can reach by bus" : "Areas you can reach by direct bus",
        body: (changing ? count : directCount) === 0 ? <p className="nh-mp-hint">None of the {AREA_COUNT} areas in this time.</p> : (
          <>
            <p className="nh-mp-hint">Tap an area to see {changing ? "its buses and where to change" : "where each bus ends"}.</p>
            {changing && change.length > 0 && <><h5 className="nh-mp-group">More areas with one change</h5><AreaRows items={change} first={direct.length} {...rows} /></>}
            {changing && direct.length > 0 && <h5 className="nh-mp-group">By direct bus</h5>}
            {direct.length > 0 && <AreaRows items={direct} {...rows} />}
            <OnFoot trips={nearby} />
          </>
        ),
      },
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
  const [tripLimit, setTripLimit] = useState<TripLimit>(60);
  const [picked, pick] = usePick<string>(`${measure} ${open}`);
  const requests = flats.map((flat) => ({ address: flat.address, ...rankedStart(rollups[flat.id]) }));
  const query = useQuery({ queryKey: ["maps", "transport", requests], queryFn: ({ signal }) => fetchMaps("transport", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  // Areas by bus are counted and ranked here, for the time chosen.
  const byBus = measure === "direct" || measure === "change" ? measure : null;
  const areas = byBus ? flats.map((_, index) => { const item = query.data?.[index]; if (!item) return null; const found = areasWithin(item, tripLimit); return { ...found, shown: byBus === "direct" ? found.directCount : found.count }; }) : null;
  const pcts = areas && byBus ? areas.map((item) => (item ? areasBetterThan(item.shown, tripLimit, byBus) : null)) : measurements.map(nationalPct);
  const tones = tonesFor(areas ? areas.map((item) => item?.shown) : pcts, true);
  // Only 30 min is ranked. Another time shows each flat's own count, coloured by which flat has more.
  const counts = measure === "train" && limit !== RANKED_LIMIT ? flats.map((_, index) => { const item = query.data?.[index]; return item ? stationsWithin(item, limit).length : null; }) : null;
  const countTones = counts && tonesFor(counts, true);
  const options: Array<{ key: Measure; text: string; info?: ReactNode }> = [
    { key: "first", text: "Nearest stop", info: NEAREST_INFO }, { key: "direct", text: "Direct buses", info: DIRECT_INFO }, { key: "change", text: "Areas with one bus change", info: CHANGE_INFO }, { key: "train", text: "Train accessibility", info: TRAIN_INFO }, { key: "backup", text: "Backup bus stop/station", info: BACKUP_INFO },
  ];
  const picture = useMemo(() => flat && transportPicture(measure, flat, rollup, picked, tripLimit), [measure, flat, rollup, picked, tripLimit]);
  const rail = useMemo(() => flat && { station: flat.station, limit, within: new Set(stationsWithin(flat, limit)), picked: measure === "train" ? picked : null }, [flat, limit, measure, picked]);
  const shown = flat && details(measure, flat, rollup, picked, limit, tripLimit, pick);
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
      {byBus && (
        <div className="nh-mp-sort is-limit" role="group" aria-label="Longest whole trip">
          <span>Whole trip up to</span>
          {TRIP_LIMITS.map((minutes) => <button key={minutes} type="button" aria-pressed={minutes === tripLimit} onClick={() => setTripLimit(minutes)}>{minutes} min</button>)}
        </div>
      )}
      <h4 className="nh-mp-heading">{measure === "train" ? `Stations within ${limit} min by train` : byBus ? `Areas within ${tripLimit} min by ${byBus === "direct" ? "direct bus" : "bus, changing once at most"}` : TRANSPORT_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => {
        if (counts && countTones) return { value: counts[index] === null ? "…" : `${counts[index]} stations`, tone: countTones[index], below: <small>Ranked on {RANKED_LIMIT} min only</small> };
        const rank = <RankBelow pct={pcts[index]} tone={tones[index]} />;
        if (!areas) return { value: measureText(measurements[index]), tone: tones[index], below: rank };
        const item = areas[index];
        if (!item) return { value: "…", tone: null };
        return { value: `${item.shown} ${item.shown === 1 ? "area" : "areas"}`, tone: tones[index], below: <>{rank}<small>{item.direct.length} {byBus === "direct" ? "by direct bus" : `direct, ${item.change.length} more with one change`}{item.nearby.length > 0 && `, ${item.nearby.length} on foot`}</small></> };
      }} />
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
