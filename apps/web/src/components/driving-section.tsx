"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { StreetMap, useNearView } from "@/components/map-stage";
import { FlatCards, Item, ListAndMap, MapWaiting, MeasureButtons, RankBelow, SectionShell, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { DRIVING_MEASURES, measureText, nationalPct, tonesFor } from "@/components/result-cards";
import type { LocationBenchmarks, ModelRollupData } from "@/lib/api";
import type { DrivingFlat } from "@/lib/flat-maps-types";
import { measurementFor } from "@/lib/location-benchmarks";
import { backupDrive, majorRoads, peakTimes, type DriveTimes, type MajorRoad } from "@/lib/map-evidence";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import { PINE } from "@/lib/maps/map-style";
import { decodeLine } from "@/lib/polyline";

type Measure = "road" | "peak" | "next";
const KEYS: Record<Measure, string> = { road: "drive_major_road_baseline_minutes", peak: "drive_peak_delay_minutes", next: "drive_next_road_extra_minutes" };
/** Far from the usual way's dark green, so the two drives are easy to tell apart. */
const BACKUP = "#1f5fbf";
const PEAK = "#b04a12";
const ROAD_INFO = (
  <div>
    <p>A major road is an expressway or another road on the Singapore Land Authority&apos;s list of major roads.</p>
    <p>We time a real drive from the block to the nearest place where a car can join one, such as a slip road or junction. A road that looks close but has no way on doesn&apos;t count.</p>
    <p>The time is for a quiet hour, without traffic. If several roads are close, we use the quickest to reach.</p>
  </div>
);
const PEAK_INFO = (
  <div>
    <p>This is how much longer the same drives take in the morning rush. We compare 8 am with 11 am on a typical Tuesday.</p>
    <p>There are two drives: to the nearest major road, and to the city centre (Raffles Place). The figure is the average extra time of the two, so your own trip may differ.</p>
    <p>Lower is better. Actual traffic changes from day to day.</p>
  </div>
);
const NEXT_INFO = (
  <div>
    <p>This is your backup when the usual way to a major road is jammed.</p>
    <p>It&apos;s the next quickest drive that avoids at least a third of your usual one, as the first streets out of the estate are often shared. It can join a different major road, or the same road by another path.</p>
    <p>If every other drive we measured uses most of your usual way, we say no backup is available and rank the block lowest.</p>
  </div>
);
const OPTIONS: Array<{ key: Measure; text: string; info?: ReactNode }> = [{ key: "road", text: "Nearest major road", info: ROAD_INFO }, { key: "peak", text: "Peak hour", info: PEAK_INFO }, { key: "next", text: "Next nearest major road", info: NEXT_INFO }];

/** The set destinations are far apart on purpose, so each says which way it lies. */
const PLACE_NAMES: Record<string, string> = { "CBD (Raffles Place)": "City centre (Raffles Place)", "Jurong East": "West (Jurong East)", Tampines: "East (Tampines)" };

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

function drivingPicture(measure: Measure, flat: DrivingFlat, roads: MajorRoad[], backup: MajorRoad | null, shown: ReturnType<typeof peakDrives>, picked: number | null): Picture {
  const home = flat.at;
  // The saved drive to a road where there is one, or else the same drive worked out from the road map.
  const driveOnto = (road: MajorRoad | null | undefined) => {
    const line = decodeLine((road?.line ?? (road === roads[0] ? flat.routes.find((route) => route.key === "road")?.line : null)) ?? "");
    return { road, line, end: line[line.length - 1] ?? road?.at };
  };
  if (measure === "road") {
    const { road, line, end } = driveOnto(roads[picked ?? 0]);
    if (!road || !end) return { home, room: "tags", fit: [] };
    return { home, room: "tags", fit: [...line, end], routes: line.length ? [{ line, colour: PINE }] : [], walks: line.length ? [{ line: [home, line[0]], colour: "#586761" }] : [], tags: [{ at: end, text: road.name, colour: PINE }] };
  }
  if (measure === "next") {
    const drives = [{ ...driveOnto(roads[0]), colour: PINE }, { ...driveOnto(backup), colour: BACKUP }].flatMap(({ road, end, ...drive }) => (road && end ? [{ ...drive, road, end }] : []));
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
    const [road] = majorRoads(rollups[flat.id]);
    return { address: flat.address, ...(road?.at ? { road: { name: road.name, at: road.at } } : {}) };
  });
  const query = useQuery({ queryKey: ["maps", "driving", requests], queryFn: ({ signal }) => fetchMaps("driving", requests, signal), enabled: near, staleTime: Infinity });
  const flat = query.data?.[open] ?? null;
  const rollup = rollups[flats[open].id];
  const roads = useMemo(() => majorRoads(rollup), [rollup]);
  const next = useMemo(() => backupDrive(rollup), [rollup]);
  const shown = useMemo(() => (flat ? peakDrives(flat, peakTimes(rollup)) : []), [flat, rollup]);
  const picture = useMemo(() => flat && drivingPicture(measure, flat, roads, next, shown, picked), [flat, measure, roads, next, shown, picked]);

  const measurements = flats.map(({ id }) => measurementFor(benchmarks[id], KEYS[measure]));
  const pcts = measurements.map(nationalPct);
  const tones = tonesFor(pcts, true);

  const road = roads[picked ?? 0];
  const trip = picked === null ? null : shown[picked];
  const [nearest] = roads;
  const noBackup = measurements[open]?.value_status === "worst";
  const sameRoad = nearest && next && nearest.name === next.name;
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
          title: "Your usual way and a backup",
          body: !next || gap === null ? <p className="nh-mp-hint">{noBackup ? "No backup available. Every other drive we measured uses most of your usual way." : "We haven't measured these drives yet."}</p> : (
            <ul className="nh-mp-items">
              <Item title={nearest.name} value={exact(nearest.minutes)} note="Your nearest major road" colour={PINE} />
              <Item title={next.name} value={exact(next.minutes)} note={sameRoad ? "The same road by another path" : "A different major road and path"} valueNote={`${gap.toFixed(1)} min longer`} colour={BACKUP} />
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
      ? next && gap !== null ? <>If the usual way to {nearest.name} is jammed, {sameRoad ? <>another path joins it</> : <>you can join {next.name}</>} in <b>{exact(next.minutes)}</b> instead of {exact(nearest.minutes)}. Both are at a quiet hour.</> : noBackup && nearest && <>There is no backup to your usual way to {nearest.name}.</>
      : trip ? <>The drive to {trip.name} takes about <b>{extraText(trip.extra ?? 0)} longer</b> at the morning peak.</> : <>The same drives take longer at the morning peak. The figure at the top is the average over these places.</>;
  return (
    <SectionShell id="sec-driving" demoId="comparison-driving" title="Driving and road access" intro="How quickly you reach a major road, how much longer drives take at peak hour, and how much longer the next nearest major road takes by a different path. Each is compared with every HDB block in Singapore." sectionRef={section}>
      <MeasureButtons label="What to compare" options={OPTIONS} value={measure} onChange={setMeasure} />
      <h4 className="nh-mp-heading">{DRIVING_MEASURES.find(({ key }) => key === KEYS[measure])?.label}</h4>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => ({ value: measureText(measurements[index]), tone: tones[index], below: <RankBelow pct={pcts[index]} tone={tones[index]} /> })} />
      <ListAndMap list={{ ...list, title: `${flats[open].name}: ${list.title}` }} caption={caption} map={flat && picture ? <StreetMap picture={picture} /> : <MapWaiting query={query} found={Boolean(flat)} />} />
    </SectionShell>
  );
}
