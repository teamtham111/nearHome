"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";

import { StreetMap, useNearView } from "@/components/map-stage";
import { FlatCards, Item, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { DRIVING_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import type { DrivingFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { majorRoads, peakTimes, type DriveTimes, type MajorRoad } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { PINE } from "@/lib/maps/map-style";
import { decodeLine, type LonLat } from "@/lib/polyline";

type Measure = "road" | "peak" | "next";
const KEYS: Record<Measure, string> = { road: "drive_major_road_baseline_minutes", peak: "drive_peak_delay_minutes", next: "drive_next_road_extra_minutes" };
const NEAREST = "#586761";
const PEAK = "#b04a12";
const OPTIONS: Array<{ key: Measure; text: string }> = [{ key: "road", text: "Nearest major road" }, { key: "peak", text: "Peak hour" }, { key: "next", text: "Next nearest road" }];

/** The set destinations are far apart on purpose, so each says which way it lies. */
const PLACE_NAMES: Record<string, string> = { "CBD (Raffles Place)": "City centre (Raffles Place)", "Jurong East": "West (Jurong East)", Tampines: "East (Tampines)" };

/** Route keys from /api/maps for the nearest and next nearest major roads. */
const ROAD_KEYS = ["road", "next"];

const about = (minutes: number) => `${Math.max(1, Math.round(minutes))} min`;
const exact = (minutes: number) => `${minutes.toFixed(1)} min`;
const extraText = (extra: number) => `${extra < 1 ? Math.max(0.1, extra).toFixed(1) : Math.round(extra)} min`;

/** The peak-hour drives with what the ranking measured for each. */
function peakDrives(flat: DrivingFlat, times: DriveTimes[]) {
  return flat.routes.flatMap((route) => {
    const measured = times.find((item) => item.key === route.key);
    return measured ? [{ ...route, name: PLACE_NAMES[route.key] ?? route.name, usual: measured.usual ?? route.minutes, extra: measured.extra }] : [];
  });
}

function drivingPicture(measure: Measure, flat: DrivingFlat, roads: MajorRoad[], shown: ReturnType<typeof peakDrives>, picked: number | null): Picture {
  const home = flat.at;
  // The saved drive to a road where there is one, or else the same drive worked out from the road map.
  const driveOnto = (index: number) => {
    const road = roads[index];
    const line = decodeLine(road?.line ?? flat.routes.find((route) => route.key === ROAD_KEYS[index])?.line ?? "");
    return { road, line, end: line[line.length - 1] ?? road?.at };
  };
  if (measure === "road") {
    const { road, line, end } = driveOnto(picked ?? 0);
    if (!road || !end) return { home, room: "tags", fit: [] };
    return { home, room: "tags", fit: [...line, end], routes: line.length ? [{ line, colour: PINE }] : [], walks: line.length ? [{ line: [home, line[0]], colour: "#586761" }] : [], tags: [{ at: end, text: road.name, colour: PINE }] };
  }
  if (measure === "next") {
    const drives = [{ ...driveOnto(0), colour: NEAREST }, { ...driveOnto(1), colour: PINE }].flatMap(({ road, end, ...drive }) => (road && end ? [{ ...drive, road, end }] : []));
    return {
      home, room: "tags", apart: true, fit: drives.flatMap(({ line, end }) => [...line, end]),
      routes: drives.filter(({ line }) => line.length).map(({ line, colour }, lane) => ({ line, colour, lane })),
      walks: drives[0]?.line.length ? [{ line: [home, drives[0].line[0]], colour: "#586761" }] : [],
      tags: drives.map(({ road, end, colour }, index) => ({ at: end, text: `${road.name}\n${exact(road.minutes)}`, colour, order: 1 - index })),
    };
  }
  const lines = (picked === null ? shown : shown.slice(picked, picked + 1)).map((route) => ({ route, line: decodeLine(route.line) }));
  return {
    home, room: "lines", apart: true, fit: lines.flatMap(({ line }) => line),
    routes: lines.map(({ line }) => ({ line, colour: PEAK })),
    tags: lines.map(({ route }) => ({ at: route.at, text: route.extra === null ? route.name : `${route.name}\n+${extraText(route.extra)}`, colour: PEAK })),
  };
}

/** Three rankings, each with its drives on a map. */
export function DrivingSection({ flats, benchmarks, rollups, open, onOpen }: OpenFlat & { flats: MapFlat[]; benchmarks: Record<string, LocationBenchmarks>; rollups: Record<string, ModelRollupData> }) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [measure, setMeasure] = useState<Measure>("road");
  const [picked, pick] = usePick<number>(`${measure} ${open}`);
  const requests = flats.map((flat) => {
    const [road, next] = majorRoads(rollups[flat.id]).map(({ name, at }) => (at ? { name, at } : undefined));
    return { address: flat.address, ...(road ? { road } : {}), ...(next ? { next } : {}) };
  });
  const query = useQuery({ queryKey: ["maps", "driving", requests], queryFn: ({ signal }) => fetchMaps("driving", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];
  const roads = useMemo(() => majorRoads(rollup), [rollup]);
  const shown = useMemo(() => (flat ? peakDrives(flat, peakTimes(rollup)) : []), [flat, rollup]);
  const picture = useMemo(() => flat && drivingPicture(measure, flat, roads, shown, picked), [flat, measure, roads, shown, picked]);

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  const pcts = measurements.map(nationalPct);
  const tones = tonesFor(pcts, true);

  const road = roads[picked ?? 0];
  const trip = picked === null ? null : shown[picked];
  const [nearest, next] = roads;
  const gap = nearest && next ? Math.max(0, next.minutes - nearest.minutes) : null;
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
    : measure === "next"
      ? {
          title: "The two closest major roads",
          body: gap === null ? <p className="nh-mp-hint">{nearest ? "We found only one major road close enough to measure." : "We haven't measured these drives yet."}</p> : (
            <ul className="nh-mp-items">
              <Item title={nearest.name} value={exact(nearest.minutes)} note="Your nearest" colour={NEAREST} />
              <Item title={next.name} value={exact(next.minutes)} note="The next nearest" valueNote={`${gap.toFixed(1)} min longer`} />
            </ul>
          ),
        }
      : {
          title: "A quiet hour against the morning peak",
          body: shown.length === 0 ? <p className="nh-mp-hint">We haven&apos;t measured these drives yet.</p> : (
            <>
              <p className="nh-mp-hint">Tap a place to see only its drive.</p>
              <ul className="nh-mp-items">
                {shown.map((route, index) => (
                  <Item key={route.key} title={route.name} on={picked === index} onPick={() => pick(index)} colour={PEAK} note={`Usually ${about(route.usual)}`} value={`+${extraText(route.extra ?? 0)}`} valueNote={`${about(route.usual + (route.extra ?? 0))} at 8 am`} />
                ))}
              </ul>
            </>
          ),
        };
  const caption = measure === "road"
    ? road && <><b>{about(road.minutes)}</b> drive to {road.name} at a quiet hour.</>
    : measure === "next"
      ? gap !== null && <>After {nearest.name}, the next nearest is {next.name}. <b>{exact(next.minutes)}</b> at a quiet hour, against {exact(nearest.minutes)}.</>
      : trip ? <>The drive to {trip.name} takes about <b>{extraText(trip.extra ?? 0)} longer</b> at the morning peak.</> : <>The same drives take longer at the morning peak. The figure at the top is the average over these places.</>;
  return (
    <SectionShell id="sec-driving" demoId="comparison-driving" title="Driving and road access" intro="How quickly you reach a major road, how much longer drives take at peak hour, and how much further the next nearest major road is. Each is compared with every HDB block in Singapore." sectionRef={section}>
      <MeasureButtons label="What to compare" options={OPTIONS} value={measure} onChange={setMeasure} />
      <h4 className="nh-mp-heading">{DRIVING_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => ({ value: measureText(measurements[index]), tone: tones[index], below: <RankBelow pct={pcts[index]} tone={tones[index]} /> })} />
      <ListAndMap list={{ ...list, title: `${flats[open].name}: ${list.title}` }} caption={caption} map={flat && picture ? <StreetMap picture={picture} /> : <MapWaiting query={query} found={Boolean(flat)} />} />
    </SectionShell>
  );
}
