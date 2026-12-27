import type { ModelRollupData } from "@/lib/api";
import type { EntryWay } from "@/lib/flat-maps-types";
import { decodeLine, metresBetween, metresToLine, type LonLat } from "@/lib/polyline";

/* Reads what the rankings already measured, so the maps and the rankings show the same thing. */

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {});
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function component(rollup: ModelRollupData | undefined, name: string) {
  const found = rollup?.components?.find((item) => item.name === name);
  return { value: row(found?.value), evidence: rows(found?.evidence) };
}

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
const serviceNumber = (value: unknown) => text(value) ?? text(row(value).service) ?? text(row(value).service_no);

const busesOn = (path: Row) => [...new Set([path.services, path.feeder_services].flatMap((list) => (Array.isArray(list) ? list : [])).flatMap((service) => serviceNumber(service) ?? []))].sort(byNumber);

/** `atStops` has every bus at each stop. A trip to a station can also name buses it changes to, which don't call at the stop it starts from. */
function entryWay(path: Row, atStops?: Map<string, Set<string>>): EntryWay | null {
  const station = path.access_mode === "direct_walk";
  const id = station ? text(path.physical_station_id) ?? text(path.station_name) : text(path.bus_stop_code);
  const minutes = number(path.total_expected_minutes);
  const cost = number(path.generalised_access_cost);
  if (!id || minutes === null || cost === null) return null;
  const walk = number(path.walk_minutes) ?? number(path.walk_to_boarding_stop_minutes) ?? (station ? Math.max(0, minutes - (number(path.station_entry_minutes) ?? 0)) : 0);
  const corridor = text(path.corridor_id);
  const calling = atStops?.get(id);
  return {
    kind: station ? "station" : "stop", id, walk, wait: Math.max(0, minutes - walk), minutes, cost,
    buses: station ? [] : calling ? busesOn(path).filter((bus) => calling.has(bus)) : busesOn({ services: path.services }),
    // A corridor's id includes its stop, so the bus numbers are what show that two stops share a bus.
    lines: [...(Array.isArray(path.direct_lines) ? path.direct_lines.map((line) => `line:${line}`) : []), ...(corridor && !station ? [`corridor:${corridor}`] : []), ...busesOn(path).map((bus) => `bus:${bus}`)],
  };
}

/** Every way into the bus and train network the ranking measured, best first; null when it has none to show. */
export function measuredWays(rollup: ModelRollupData | undefined): EntryWay[] | null {
  const { value, evidence } = component(rollup, "access");
  const atStops = new Map(evidence.flatMap((path) => { const code = text(path.bus_stop_code); return path.path_type === "walk_to_bus_stop" && code ? [[code, new Set(busesOn(path))] as const] : []; }));
  const chosen = entryWay(row(value.selected_access_path), atStops);
  const ways = evidence.flatMap((path) => entryWay(path, atStops) ?? []).sort((a, b) => a.cost - b.cost);
  if (!chosen || !ways.length) return null;
  const same = (way: EntryWay) => way.id === chosen.id && way.cost === chosen.cost && way.lines.join() === chosen.lines.join();
  // With the usual stop down, every bus calling there is out, but not one the usual trip only changes to later.
  const calling = [row(value.selected_access_path), ...evidence.filter((path) => chosen.kind === "stop" && path.access_mode !== "direct_walk" && text(path.bus_stop_code) === chosen.id)].flatMap((path) => busesOn({ services: path.services }));
  const lines = calling.length ? [...chosen.lines.filter((line) => !line.startsWith("bus:")), ...calling.map((bus) => `bus:${bus}`)] : chosen.lines;
  return [{ ...chosen, lines: [...new Set(lines)] }, ...ways.filter((way) => !same(way))];
}

/** The best way that uses another stop or station and none of the same buses or lines, which is how the backup is ranked. */
export function backupWay(ways: EntryWay[]): EntryWay | null {
  const [usual, ...others] = ways;
  return others.find((way) => way.id !== usual.id && way.lines.length > 0 && !way.lines.some((line) => usual.lines.includes(line))) ?? null;
}

/** The station the ranking starts train rides at. */
export function rankedStart(rollup: ModelRollupData | undefined): { station?: string } {
  const { value } = component(rollup, "access");
  const station = text(row(value.primary_rail_entry).station_name);
  return station ? { station } : {};
}

/** "UPPER SERANGOON ROAD" becomes "Upper Serangoon Road"; "PIE" stays. */
function roadName(name: string) {
  return name === name.toUpperCase() ? name.replace(/[A-Z][A-Z']+/g, (word) => (/^(PIE|AYE|CTE|ECP|SLE|TPE|KPE|BKE|KJE|MCE|NSC)$/.test(word) ? word : word[0] + word.slice(1).toLowerCase())) : name;
}

export interface MajorRoad { name: string; minutes: number; line: string | null; at: LonLat | null }

/** Every drive to a major road the ranking measured, with the one it chose first. */
function roadDrives(rollup: ModelRollupData | undefined): MajorRoad[] {
  const { evidence } = component(rollup, "major_road_access");
  return evidence.filter((item) => item.rejected !== true).flatMap((item) => {
    const name = text(item.sla_major_road_name) ?? text(item.expressway) ?? text(item.name);
    const minutes = number(item.baseline_driving_duration_minutes) ?? number(item.off_peak_duration_minutes);
    const [lat, lon] = [number(item.catalogue_target_latitude), number(item.catalogue_target_longitude)];
    return name && minutes !== null ? [{ name: roadName(name), minutes, line: text(item.encoded_polyline), at: lat !== null && lon !== null ? [lon, lat] as LonLat : null, chosen: item.selected === true }] : [];
  }).sort((a, b) => Number(b.chosen) - Number(a.chosen) || a.minutes - b.minutes).map(({ name, minutes, line, at }) => ({ name, minutes, line, at }));
}

/** The major roads the ranking could drive to, once each, with the one it chose first. */
export function majorRoads(rollup: ModelRollupData | undefined): MajorRoad[] {
  const drives = roadDrives(rollup);
  return drives.filter((road, index) => drives.findIndex((other) => other.name === road.name) === index);
}

// The same numbers as the API's major_road_geometry.py, so the map shows the backup that was ranked.
const BACKUP_MAX_SHARED = 2 / 3;
const SAME_ROAD_METRES = 25;
const SAMPLE_METRES = 10;

/** How much of the usual drive the other drive also uses, from 0 to 1. */
export function sharedDrive(usual: LonLat[], other: LonLat[]): number {
  let [total, shared] = [0, 0];
  usual.slice(1).forEach((end, index) => {
    const start = usual[index];
    const length = metresBetween(start, end);
    const parts = Math.max(1, Math.ceil(length / SAMPLE_METRES));
    total += length;
    for (let part = 0; part < parts; part += 1) {
      const along = (part + 0.5) / parts;
      const point: LonLat = [start[0] + (end[0] - start[0]) * along, start[1] + (end[1] - start[1]) * along];
      if (metresToLine(point, other) <= SAME_ROAD_METRES) shared += length / parts;
    }
  });
  return total ? shared / total : 1;
}

/** The quickest other drive to a major road that avoids at least a third of the usual one. It can join the same road by another path. */
export function backupDrive(rollup: ModelRollupData | undefined): MajorRoad | null {
  const [usual, ...others] = roadDrives(rollup);
  if (!usual?.line) return null;
  const line = decodeLine(usual.line);
  return others.find((drive) => drive.line && sharedDrive(line, decodeLine(drive.line)) <= BACKUP_MAX_SHARED) ?? null;
}

export interface DriveTimes { key: string; usual: number | null; extra: number | null }

/** Turns the rankings' destination names into the ones /api/maps uses. */
const destination = (item: Row) => { const name = text(item.destination); return name && (name.startsWith("Selected entry:") ? "road" : name); };

/** Morning peak against a quiet hour, by destination. */
export function peakTimes(rollup: ModelRollupData | undefined): DriveTimes[] {
  return component(rollup, "peak_access_penalty").evidence.flatMap((item) => {
    const key = destination(item);
    return key && number(item.delay_minutes) !== null ? [{ key, usual: number(item.off_peak_minutes), extra: number(item.delay_minutes) }] : [];
  });
}

/** The floors in "07 TO 09" or "12"; null when none are given. */
export function floorsIn(range: string | null | undefined): [number, number] | null {
  const found = (range?.match(/\d+/g) ?? []).map(Number).filter((floor) => floor >= 1 && floor <= 60);
  return found.length ? [Math.min(...found), Math.max(...found)] : null;
}
