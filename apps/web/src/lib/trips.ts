import type { ComparisonResponse, TravelMode, TripRoute } from "@/lib/api";
import { decodeLine, type LonLat } from "@/lib/polyline";
import { lineName } from "@/lib/public-transport";

/** The most trips a comparison can have. The API has the same limit (MAX_TRIPS). */
export const MAX_TRIPS = 5;

export type TripTone = "better" | "middle" | "worse" | "neutral";
export type TripStep = { kind: "walk" | "wait" | "bus" | "train" | "drive"; minutes: number; text: string; note: string; line: string; from: string; path: LonLat[] };
export type TripWay = { minutes: number; steps: TripStep[] };
/** `ways` is empty when the trip was timed without its route. */
export type TripValue = { listingId: string; minutes: number | null; tone: TripTone; note: string; ways: TripWay[] };
export type Trip = { id: string; label: string; address: string | null; mode: TravelMode; dayType: string; time: string; values: TripValue[]; sources: string[] };

type SavedPlace = { important_location_id?: string | null; label?: string | null; formatted_address?: string | null; transport_mode?: string | null };
type Leg = { listing_id: string; status: string; duration_minutes: number | null; route?: TripRoute | null };

const SOURCE_NAMES: Record<string, string> = { ONEMAP: "OneMap", ONEMAP_ROUTING: "OneMap", MAPBOX: "Mapbox", MAPBOX_DRIVING_TRAFFIC: "Mapbox", OSRM_ROUTING: "OSRM", GOOGLE_ROUTES: "Google Routes", MOCK: "demo estimates" };

const sourceName = (value: string) =>
  SOURCE_NAMES[value] ?? value.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

/** Drops "Singapore 048618", and turns OneMap's capitals into normal case ("MRT" and "(EW14 / NS26)" stay). */
function shortAddress(value?: string | null) {
  const address = value?.replace(/[\s,]+singapore(\s+\d{6})?\s*$/i, "").trim();
  if (!address) return null;
  return normalCase(address);
}

function normalCase(text: string) {
  if (text !== text.toUpperCase()) return text;
  return text.replace(/[A-Z][A-Z']*(?![A-Z]*\d)/g, (word) => (/^(MRT|LRT|HDB|CBD)$/.test(word) ? word : word[0] + word.slice(1).toLowerCase()));
}

/** The line codes used across the site, from OneMap's "NS" or "EW". The LRT lines share one. */
function lineCode(line?: string | null) {
  const code = (line ?? "").toUpperCase();
  if (/^(BP|SE|SW|PE|PW|ST|PT)L?$/.test(code)) return "LRT";
  return { NS: "NSL", EW: "EWL", CG: "EWL", NE: "NEL", CC: "CCL", CE: "CCL", DT: "DTL", TE: "TEL" }[code] ?? code;
}

const stationName = (name?: string | null) => normalCase(name ?? "").replace(/ (MRT|LRT)( STATION)?$/i, "") || "the station";
const stopsText = (stops?: number) => (stops ? `${stops} ${stops === 1 ? "stop" : "stops"}` : "");

/** The steps in words, with whole minutes that add up to the trip's total. */
function readWay(way: TripRoute["ways"][number], label: string): TripWay {
  let seconds = 0;
  let told = 0;
  const steps = way.steps.map((step, index): TripStep => {
    seconds += step.seconds;
    const minutes = Math.round(seconds / 60) - told;
    told += minutes;
    const before = way.steps[index - 1];
    const next = way.steps.slice(index + 1).find((item) => item.kind === "bus" || item.kind === "train");
    const words = (): [string, string] => {
      if (step.kind === "drive") return [step.metres ? `Drive about ${distance(step.metres)}` : "Drive", "With the usual traffic at that time"];
      if (step.kind === "train") return [`${lineCode(step.line) === "LRT" ? "LRT" : lineName(lineCode(step.line))} to ${stationName(step.to)}`, stopsText(step.stops)];
      if (step.kind === "bus") return [`Bus ${step.line ?? ""} to ${normalCase(step.to ?? "your stop")}`, stopsText(step.stops)];
      if (step.kind === "wait") return [next?.kind === "bus" ? `Wait for bus ${next.line ?? ""}`.trim() : next ? "Wait for the train" : "Wait", ""];
      if (!next) return [`Walk to ${label}`, ""];
      if (before?.kind === "train" && next.kind === "train" && stationName(before.to) === stationName(step.to)) return [`Change trains at ${stationName(step.to)}`, ""];
      return next.kind === "train" ? [`Walk to ${stationName(step.to)} station`, ""] : ["Walk to the bus stop", normalCase(step.to ?? "")];
    };
    const [text, note] = words();
    return { kind: step.kind, minutes, text, note, line: step.kind === "train" ? lineCode(step.line) : step.line ?? "", from: step.kind === "train" && step.from ? `${stationName(step.from)} station` : "", path: step.path ? decodeLine(step.path) : [] };
  });
  return { minutes: told, steps };
}

export const distance = (metres: number) => (metres < 950 ? `${Math.max(1, Math.round(metres / 100)) * 100} m` : `${Math.round(metres / 1000)} km`);

function readValues(legs: Leg[], listingIds: string[], label: string): TripValue[] {
  const minutes = listingIds.map((id) => {
    const leg = legs.find((item) => item.listing_id === id);
    return leg?.status === "AVAILABLE" && leg.duration_minutes != null ? Math.round(leg.duration_minutes) : null;
  });
  const known = minutes.filter((value): value is number => value !== null);
  const fastest = Math.min(...known);
  const slowest = Math.max(...known);
  const same = known.every((value) => value === fastest);
  const compare = (value: number | null): { tone: TripTone; note: string } => {
    if (value === null) return { tone: "neutral", note: "We couldn't time this trip." };
    if (known.length < 2) return { tone: "neutral", note: "" };
    if (same) return { tone: "neutral", note: "Same time" };
    return value === fastest ? { tone: "better", note: "Fastest" } : { tone: value === slowest ? "worse" : "middle", note: `${value - fastest} min longer` };
  };
  return listingIds.map((listingId, index) => {
    const route = legs.find((item) => item.listing_id === listingId)?.route;
    return { listingId, minutes: minutes[index], ...compare(minutes[index]), ways: minutes[index] === null ? [] : (route?.ways ?? []).map((way) => readWay(way, label)) };
  });
}

/** One entry for each saved place, timed from every flat by the way of travel chosen for it. */
export function buildTrips(
  data: Pick<ComparisonResponse, "journey_results" | "regular_destination_journeys">,
  listingIds: string[],
  places: SavedPlace[] = [],
): Trip[] {
  const transit = data.journey_results.filter((journey) => journey.mode !== "DRIVING");
  const drives = data.journey_results.filter((journey) => journey.mode === "DRIVING");
  const driving = data.regular_destination_journeys ?? [];
  const timed = new Set([...transit, ...driving].map((journey) => journey.important_location_id));
  // In the order the places were saved.
  const saved = places.flatMap((place) => place.important_location_id ?? []).filter((id) => timed.has(id));
  const ids = [...new Set([...saved, ...timed])];

  return ids.map((id) => {
    const place = places.find((item) => item.important_location_id === id);
    const transitLegs = transit.filter((journey) => journey.important_location_id === id);
    const drivingLegs = driving.filter((journey) => journey.important_location_id === id)
      .map((leg) => ({ ...leg, route: drives.find((drive) => drive.important_location_id === id && drive.listing_id === leg.listing_id)?.route }));
    // Older trips may hold both ways of travel, or only the other one until they are timed again.
    const byCar = drivingLegs.length > 0 && (place?.transport_mode === "DRIVING" || !transitLegs.length);
    const label = place?.label || drivingLegs[0]?.destination_label || "Saved place";
    const address = shortAddress(place?.formatted_address ?? drivingLegs[0]?.destination_address);
    return {
      id,
      label,
      address: address === label ? null : address,
      mode: byCar ? "DRIVING" : "PUBLIC_TRANSPORT",
      dayType: byCar ? drivingLegs[0].selected_day_type : transitLegs[0].requested_day_type,
      time: byCar ? drivingLegs[0].selected_time_local : transitLegs[0].requested_time_local,
      values: readValues(byCar ? drivingLegs : transitLegs, listingIds, label),
      sources: [...new Set((byCar ? drivingLegs : transitLegs).map((leg) => leg.provider).filter(Boolean).map(sourceName))],
    };
  });
}
