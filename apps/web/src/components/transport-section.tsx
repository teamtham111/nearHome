"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { RailMapView, StreetMap, useNearView } from "@/components/map-stage";
import { BusNumbers, FlatCards, Item, Key, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, listed, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { TRANSPORT_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import type { AreaBus, EntryWay, TransportFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { backupWay, measuredWays, rankedStarts } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { AREA_COLOURS, BUS_COLOURS, PINE, WARN_RED } from "@/lib/maps/map-style";
import { decodeLine, metresBetween, type LonLat } from "@/lib/polyline";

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
const TRAIN_LIMIT = 30;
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

const busText = (bus: AreaBus) => (bus.every ? `${bus.number} (every ${bus.every} min${bus.partDay ? ", certain hours only" : ""})` : `${bus.number} (few trips)`);
const areaColour = (index: number) => AREA_COLOURS[index % AREA_COLOURS.length];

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

function transportPicture(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null): Picture {
  const home = flat.at;
  if (measure === "direct") {
    const shown = flat.areas.map((area, index) => ({ area, index })).filter(({ area }) => !picked || area.name === picked);
    const buses = shown.flatMap(({ area, index }) => area.buses.map((bus, order) => ({ bus, line: decodeLine(bus.line), lane: picked ? order : index, colour: picked && area.buses.length > 1 ? BUS_COLOURS[order % BUS_COLOURS.length] : areaColour(index) })));
    return {
      home, room: "lines", apart: Boolean(picked), fit: buses.flatMap(({ line }) => line),
      routes: buses.map(({ line, lane, colour }) => ({ line, lane, colour })),
      numbers: picked ? buses.map(({ bus, line, colour }) => ({ line, colour, text: bus.number })) : [],
      tags: shown.flatMap(({ area, index }) => {
        const furthest = area.buses.reduce((far, bus) => (bus.km > far.km ? bus : far));
        return picked || furthest.km >= 1.5 ? [{ at: furthest.tip, text: picked ? furthest.to : area.name, colour: areaColour(index), order: -furthest.km }] : [];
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

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function WayItem({ way, name }: { way: EntryWay; name: string }) {
  const { total, walk, wait } = minutes(way);
  return <Item title={way.kind === "station" ? `${name} station` : `Bus stop ${name}`} value={`${total} min`} note={way.kind === "station" ? "Train" : undefined} below={way.buses.length > 0 && <BusNumbers buses={[...way.buses].sort(byNumber)} />} valueNote={`${walk} min walk, ${wait} min ${way.kind === "station" ? "to enter" : "wait"}`} />;
}

/** The list and the words under the map for one flat and measure. */
function details(measure: Measure, flat: TransportFlat, rollup: ModelRollupData | undefined, picked: string | null, onPick: (item: string) => void): { list: { title: string; body: ReactNode } | null; caption: ReactNode } {
  if (measure === "direct") {
    const area = flat.areas.find((item) => item.name === picked);
    return {
      caption: area ? <>To <b>{area.name}</b>: bus {listed(area.buses.map(busText))}.</> : <><b>{flat.areas.length} {flat.areas.length === 1 ? "area" : "areas"}</b> by direct bus. Each colour is one area.</>,
      list: {
        title: `${flat.areas.length} ${flat.areas.length === 1 ? "area" : "areas"} by direct bus`,
        body: flat.areas.length === 0 ? <p className="nh-mp-hint">No bus stop within a short walk.</p> : (
          <>
            <p className="nh-mp-hint">Buses that go the same way count as one area. Tap an area to see only its buses.</p>
            <div className="nh-mp-chips">
              {flat.areas.map((item, index) => <button key={item.name} type="button" aria-pressed={item.name === picked} onClick={() => onPick(item.name)}><Key colour={areaColour(index)} />{item.name}</button>)}
            </div>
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
    const count = Object.values(flat.trains).filter(([ride]) => ride <= TRAIN_LIMIT).length;
    const ride = picked ? flat.trains[picked] : null;
    const answer = picked === flat.station ? "the station your train rides start from" : ride ? `about ${Math.max(1, Math.round(ride[0]))} min by train from ${flat.station}, ${ride[1] === 0 ? "no change" : `${ride[1]} change${ride[1] === 1 ? "" : "s"}`}` : "no train time";
    return { list: null, caption: picked ? <><b>{picked}</b>: {answer}.</> : <><b>{count} stations</b> within {TRAIN_LIMIT} min of {flat.station} by train. Faded ones are further. Tap a station to see its train time here.</> };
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
  const [picked, pick] = usePick<string>(`${measure} ${open}`);
  const requests = flats.map((flat) => ({ address: flat.address, ...rankedStarts(rollups[flat.id]) }));
  const query = useQuery({ queryKey: ["maps", "transport", requests], queryFn: ({ signal }) => fetchMaps("transport", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  const pcts = measurements.map(nationalPct);
  const tones = tonesFor(pcts, true);
  const options: Array<{ key: Measure; text: string; info?: ReactNode }> = [
    { key: "first", text: "Nearest stop", info: NEAREST_INFO }, { key: "direct", text: "Direct buses", info: DIRECT_INFO }, { key: "change", text: "Areas with one bus change", info: CHANGE_INFO }, { key: "train", text: "Train accessibility" }, { key: "backup", text: "Backup bus stop/station", info: BACKUP_INFO },
  ];
  const picture = useMemo(() => flat && transportPicture(measure, flat, rollup, picked), [measure, flat, rollup, picked]);
  const rail = useMemo(() => flat && { station: flat.station, within: new Set(Object.entries(flat.trains).filter(([, [ride]]) => ride <= TRAIN_LIMIT).map(([name]) => name)), picked: measure === "train" ? picked : null }, [flat, measure, picked]);
  const shown = flat && details(measure, flat, rollup, picked, pick);
  const waiting = <MapWaiting query={query} found={Boolean(flat)} />;
  return (
    <SectionShell id="sec-transport" demoId="comparison-transport" title="Public transport" intro="How each block compares with every HDB block in Singapore. More filled blocks is better." sectionRef={section}>
      <MeasureButtons label="What to compare" options={options} value={measure} onChange={setMeasure} />
      <h4 className="nh-mp-heading">{TRANSPORT_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => ({ value: measureText(measurements[index]), tone: tones[index], below: <RankBelow pct={pcts[index]} tone={tones[index]} /> })} />
      <ListAndMap
        list={shown && shown.list && { ...shown.list, title: `${flats[open].name}: ${shown.list.title}` }}
        caption={shown?.caption}
        map={flat && picture && rail ? (
          <>
            {/* The street map stays open behind the train map, so going back to it is instant. */}
            <StreetMap picture={picture} hidden={measure === "train"} />
            {measure === "train" && <RailMapView scene={rail} onPick={pick} />}
          </>
        ) : waiting}
      />
      {children}
    </SectionShell>
  );
}
