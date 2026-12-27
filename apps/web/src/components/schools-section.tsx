"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef } from "react";

import { StreetMap, useNearView } from "@/components/map-stage";
import { FlatCards, Item, ListAndMap, MapWaiting, SectionShell, Star, usePick, type MapFlat, type OpenFlat } from "@/components/map-section";
import { tonesFor } from "@/components/result-cards";
import type { ComparisonResponse } from "@/lib/api";
import type { SchoolsFlat } from "@/lib/flat-maps-types";
import { fetchMaps } from "@/lib/map-requests";
import type { Picture } from "@/lib/maps/flat-map";
import type { LonLat } from "@/lib/polyline";

type Assessment = ComparisonResponse["schools_by_listing"][string];

const SCHOOL = "#2a5d8f";
/** The star on a school the buyer chose. */
const CHOSEN = "#ffc21a";

interface School { name: string; kind: string; km: number; chosen: boolean; at: LonLat | null }

const sameName = (name: string) => name.toUpperCase().replace(/[^A-Z0-9]/g, "");
const levelName = (level: string | null | undefined) => (level ? level.toLowerCase().replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase()) : "School");
const distance = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);
const ring = (km: number) => (km <= 1 ? "within 1 km" : km <= 2 ? "within 2 km" : "beyond 2 km");

/** The schools the ranking counted, with where the map found each one. Without a ranking, the schools on the map. */
function schoolsOf(assessment: Assessment | undefined, map: SchoolsFlat | null, wanted: string[]): School[] {
  const placed = new Map(map?.schools.map((school) => [sameName(school.name), school]));
  const official = new Set([...wanted, ...Object.values(assessment?.matched_named_schools ?? {}).filter((name): name is string => Boolean(name))].map(sameName));
  const make = (name: string, km: number, level?: string | null): School => {
    const found = placed.get(sameName(name));
    return { name: found?.name ?? name, kind: found?.kind ?? levelName(level), km, chosen: official.has(sameName(name)), at: found?.at ?? null };
  };
  const near = assessment?.nearby_schools?.length
    ? assessment.nearby_schools.map((school) => make(school.school_name, school.distance_km, school.level))
    : (map?.schools ?? []).filter((school) => school.metres <= 2000).map((school) => make(school.name, school.metres / 1000));
  const names = new Set(near.map((school) => sameName(school.name)));
  const further = wanted.flatMap((school) => {
    const name = assessment?.matched_named_schools?.[school] ?? school;
    const km = assessment?.named_school_distances_km?.[school];
    return typeof km === "number" && !names.has(sameName(name)) ? [make(name, km)] : [];
  });
  return [...near, ...further].sort((a, b) => a.km - b.km);
}

/** The schools the buyer chose whose names no flat's results could match, once at least one flat has results. */
export function unmatchedSchools(chosen: string[], assessments: Array<Assessment | undefined>) {
  const known = assessments.filter((assessment): assessment is Assessment => assessment !== undefined && !["missing_input", "unavailable", "error"].includes(assessment.score_status ?? ""));
  return known.length === 0 ? [] : chosen.filter((school) => known.every((assessment) => {
    const matched = assessment.matched_named_schools;
    return matched && school in matched ? matched[school] === null : assessment.named_school_distances_km?.[school] === null;
  }));
}

/** Schools around each flat, with the 1 km and 2 km rings that matter for Primary 1 registration. */
export function SchoolsSection({ flats, assessments, chosen, open, onOpen }: OpenFlat & { flats: MapFlat[]; assessments: Record<string, Assessment>; chosen: string[] }) {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const [picked, pick] = usePick<number>(String(open));
  const requests = flats.map((flat) => ({ address: flat.address, chosen: [...new Set([...chosen, ...Object.values(assessments[flat.id]?.matched_named_schools ?? {}).filter((name): name is string => Boolean(name))])] }));
  const query = useQuery({ queryKey: ["maps", "schools", requests], queryFn: ({ signal }) => fetchMaps("schools", requests, signal), enabled: near, staleTime: Infinity });
  const map = query.data?.[open] ?? null;
  const lists = useMemo(() => flats.map((flat, index) => schoolsOf(assessments[flat.id], query.data?.[index] ?? null, chosen)), [flats, assessments, chosen, query.data]);
  const list = lists[open];
  const counts = flats.map((flat, index) => {
    const known = assessments[flat.id];
    return known?.nearby_schools?.length || query.data?.[index]
      ? { one: known?.schools_within_1km ?? lists[index].filter((school) => school.km <= 1).length, two: known?.schools_within_2km ?? lists[index].filter((school) => school.km <= 2).length }
      : null;
  });
  const tones = tonesFor(counts.map((count) => count?.one ?? null), true);
  const picture = useMemo((): Picture | null => {
    if (!map) return null;
    const placed = list.flatMap((school, index) => (school.at ? [{ school, index, at: school.at }] : []));
    const target = picked === null ? undefined : placed.find((item) => item.index === picked);
    return {
      home: map.at, room: "rings", rings: [1000, 2000], fit: placed.filter(({ school }) => school.chosen).map(({ at }) => at),
      pins: placed.map(({ school, index, at }) => ({ at, text: String(index + 1), colour: school.chosen ? CHOSEN : SCHOOL, star: school.chosen, on: index === picked })),
      walks: target ? [{ line: [map.at, target.at], colour: SCHOOL }] : [],
    };
  }, [map, list, picked]);
  // Pins are numbered like the list, but a school without a position has none.
  const pinned = list.flatMap((school, index) => (school.at ? [index] : []));
  const school = picked === null ? null : list[picked];
  const total = counts[open];
  const unmatched = unmatchedSchools(chosen, flats.map((flat) => assessments[flat.id]));
  return (
    <SectionShell id="sec-schools" demoId="comparison-schools" title="School access" intro={`Schools within 1 km and 2 km of each flat, in a straight line.${chosen.length ? ` ${chosen.length === 1 ? "The school you chose has a yellow star" : "The schools you chose have yellow stars"}.` : ""} Distance does not guarantee a place at the school.`} sectionRef={section}>
      <FlatCards flats={flats} open={open} onOpen={onOpen} card={(index) => ({ value: counts[index]?.one ?? "—", tone: tones[index], below: <small>{counts[index] ? `within 1 km. ${counts[index].two} within 2 km` : query.isPending ? "Finding schools…" : "Not assessed"}</small> })} />
      <ListAndMap
        list={{
          title: "Schools, closest first",
          body: list.length === 0 ? <p className="nh-mp-hint">No schools within 2 km.</p> : (
            <ol className="nh-mp-items nh-mp-scroll" tabIndex={list.length > 8 ? 0 : undefined}>
              {list.map((item, index) => <Item key={`${item.name}-${index}`} mark={index + 1} star={item.chosen} colour={item.chosen ? CHOSEN : SCHOOL} title={item.name} note={item.chosen ? `${item.kind}, your choice` : item.kind} value={distance(item.km)} valueNote={ring(item.km)} on={picked === index} onPick={() => pick(index)} />)}
            </ol>
          ),
        }}
        map={picture ? <StreetMap picture={picture} onPin={(index) => pick(pinned[index])} /> : <MapWaiting query={query} found={Boolean(map)} />}
        caption={school ? <><b>{school.name}</b>, {distance(school.km)} away in a straight line, {ring(school.km)}.{!school.at && map ? " We don't have its place on the map." : ""}</>
          : total && <><b>{total.one}</b> {total.one === 1 ? "school" : "schools"} within 1 km and <b>{total.two}</b> within 2 km, shown by the two rings.{list.some((item) => item.chosen) && <> <Star colour={CHOSEN} />{chosen.length === 1 ? "The school you chose." : "Schools you chose."}</>}</>}
      />
      {unmatched.length > 0 && <p className="nh-mp-hint" role="status">We couldn&apos;t find {unmatched.join(" or ")}. Check the spelling in your preferences.</p>}
      <p className="nh-cp-note">Schools: MOE, under the <a className="underline" href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener noreferrer">Open Data Licence</a>.</p>
    </SectionShell>
  );
}
