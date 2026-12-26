"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";

import { StreetMap, useNearView } from "@/components/map-stage";
import { FlatCards, Item, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { DRIVING_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import type { DrivingFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { backupTimes, majorRoads, peakTimes, type DriveTimes, type MajorRoad } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { PINE } from "@/lib/maps/map-style";
import { decodeLine, type LonLat } from "@/lib/polyline";

type Measure = "road" | "peak" | "backup";
const KEYS: Record<Measure, string> = { road: "drive_major_road_baseline_minutes", peak: "drive_peak_delay_minutes", backup: "drive_route_flexibility_extra_minutes" };
const PEAK = "#b04a12";
const OTHER_ROUTE = "#1f5fbf";
const OPTIONS: Array<{ key: Measure; text: string }> = [{ key: "road", text: "Nearest major road" }, { key: "peak", text: "Peak hour" }, { key: "backup", text: "Backup route extra time" }];

const about = (minutes: number) => `${Math.max(1, Math.round(minutes))} min`;
const extraText = (extra: number) => `${extra < 1 ? Math.max(0.1, extra).toFixed(1) : Math.round(extra)} min`;

/** The set destinations with what the ranking measured for each, where it did. */
function destinations(flat: DrivingFlat, measure: Measure, times: DriveTimes[]) {
  return flat.routes.flatMap((route) => {
    const measured = times.find((item) => item.key === route.key);
    const estimate = measure === "backup" ? (route.other ? route.other.minutes - route.minutes : null) : null;
    if (measure === "peak" && !measured) return [];
    return [{ ...route, usual: measured?.usual ?? route.minutes, extra: measured ? measured.extra : estimate }];
  });
}

function drivingPicture(measure: Measure, flat: DrivingFlat, roads: MajorRoad[], shown: ReturnType<typeof destinations>, picked: number | null): Picture {
  const home = flat.at;
  if (measure === "road") {
    const road = roads[picked ?? 0];
    const line = road?.line ? decodeLine(road.line) : decodeLine(flat.routes.find((route) => route.key === "road" && (picked ?? 0) === 0)?.line ?? "");
    const end = line[line.length - 1] ?? road?.at;
    if (!road || !end) return { home, room: "tags", fit: [] };
    return { home, room: "tags", fit: [...line, end], routes: line.length ? [{ line, colour: PINE }] : [], walks: line.length ? [{ line: [home, line[0]], colour: "#586761" }] : [], tags: [{ at: end, text: road.name, colour: PINE }] };
  }
  const chosen = picked === null ? shown : shown.slice(picked, picked + 1);
  const lines = chosen.map((route) => ({ route, usual: decodeLine(route.line), other: measure === "backup" && route.other && route.extra !== null ? decodeLine(route.other.line) : null }));
  return {
    home, room: "lines", apart: true, fit: lines.flatMap(({ usual, other }) => [...usual, ...(other ?? [])]) as LonLat[],
    routes: lines.flatMap(({ usual, other }) => [...(other ? [{ line: other, colour: OTHER_ROUTE, lane: 0 }] : []), { line: usual, colour: measure === "peak" ? PEAK : PINE, lane: 1 }]),
    tags: chosen.map((route) => ({ at: route.at, text: route.extra === null ? route.name : `${route.name}, +${extraText(route.extra)}`, colour: measure === "peak" ? PEAK : PINE })),
  };
}

/** Three rankings, each with its drives on a map. */
export function DrivingSection({ flats, benchmarks, rollups, open, onOpen }: OpenFlat & { flats: MapFlat[]; benchmarks: Record<string, LocationBenchmarks>; rollups: Record<string, ModelRollupData> }) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [measure, setMeasure] = useState<Measure>("road");
  const [picked, pick] = usePick<number>(`${measure} ${open}`);
  const requests = flats.map((flat) => { const [road] = majorRoads(rollups[flat.id]); return { address: flat.address, ...(road?.at ? { road: { name: road.name, at: road.at } } : {}) }; });
  const query = useQuery({ queryKey: ["maps", "driving", requests], queryFn: ({ signal }) => fetchMaps("driving", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];
  const roads = useMemo(() => majorRoads(rollup), [rollup]);
  const shown = useMemo(() => (flat ? destinations(flat, measure, measure === "peak" ? peakTimes(rollup) : measure === "backup" ? backupTimes(rollup) : []) : []), [flat, measure, rollup]);
  const picture = useMemo(() => flat && drivingPicture(measure, flat, roads, shown, picked), [flat, measure, roads, shown, picked]);

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  const pcts = measurements.map(nationalPct);
  const tones = tonesFor(pcts, true);

  const road = roads[picked ?? 0];
  const trip = picked === null ? null : shown[picked];
  const list = measure === "road"
    ? {
        title: roads.length > 1 ? "The closest major roads" : "Your nearest major road",
        body: roads.length === 0 ? <p className="nh-mp-hint">We haven&apos;t measured this drive yet.</p> : (
          <ul className="nh-mp-items">
            {roads.slice(0, 5).map((item, index) => (
              <Item key={item.name} title={item.name} value={about(item.minutes)} note={index === 0 ? "The quickest to reach" : "Another way out"} colour={index === (picked ?? 0) ? PINE : "#8f948c"} on={index === (picked ?? 0)} onPick={index === 0 || item.line ? () => pick(index) : undefined} />
            ))}
          </ul>
        ),
      }
    : {
        title: measure === "peak" ? "A quiet hour against the morning peak" : "The backup route to each place",
        body: shown.length === 0 ? <p className="nh-mp-hint">We haven&apos;t measured these drives yet.</p> : (
          <>
            <p className="nh-mp-hint">Tap a place to see only its drive.</p>
            <ul className="nh-mp-items">
              {shown.map((route, index) => (
                <Item
                  key={route.key} title={route.name} on={picked === index} onPick={() => pick(index)} colour={measure === "peak" ? PEAK : OTHER_ROUTE}
                  note={`Usually ${about(route.usual)}`}
                  value={route.extra === null ? "No backup route" : `+${extraText(route.extra)}`}
                  valueNote={route.extra === null ? "that is mostly separate" : `${about(route.usual + route.extra)} ${measure === "peak" ? "at 8 am" : "by backup route"}`}
                />
              ))}
            </ul>
          </>
        ),
      };
  const caption = measure === "road"
    ? road && <><b>{about(road.minutes)}</b> drive to {road.name} at a quiet hour.</>
    : measure === "peak"
      ? trip ? <>The drive to {trip.name} takes about <b>{extraText(trip.extra ?? 0)} longer</b> at the morning peak.</> : <>The same drives take longer at the morning peak. The figure at the top is the average over these places.</>
      : trip ? (trip.extra === null ? <>There is no backup route to {trip.name} that is mostly separate from the usual one.</> : <>The backup route to {trip.name}, in blue, takes <b>{extraText(trip.extra)} longer</b> than the usual one, in green.</>) : <>Green is the usual route to each place. Blue is the backup route, the quickest one that avoids most of it. The figure at the top is the average over these places.</>;
  return (
    <SectionShell id="sec-driving" demoId="comparison-driving" title="Driving and road access" intro="How quickly you reach a major road, and how much longer drives take at peak hour or on a backup route. Each is compared with every HDB block in Singapore." sectionRef={section}>
      <MeasureButtons label="What to compare" options={OPTIONS} value={measure} onChange={setMeasure} />
      <h4 className="nh-mp-heading">{DRIVING_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => ({ value: measureText(measurements[index]), tone: tones[index], below: <RankBelow pct={pcts[index]} tone={tones[index]} /> })} />
      <ListAndMap list={{ ...list, title: `${flats[open].name}: ${list.title}` }} caption={caption} map={flat && picture ? <StreetMap picture={picture} /> : <MapWaiting query={query} found={Boolean(flat)} />} />
    </SectionShell>
  );
}
