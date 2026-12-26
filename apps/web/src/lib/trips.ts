import type { ComparisonResponse } from "@/lib/api";

/** The most trips a comparison can have. The API has the same limit (MAX_TRIPS). */
export const MAX_TRIPS = 5;

export type TripTone = "better" | "middle" | "worse" | "neutral";
export type TripValue = { listingId: string; minutes: number | null; tone: TripTone; note: string; share: number };
export type TripMode = { mode: "PUBLIC_TRANSPORT" | "DRIVING"; label: string; values: TripValue[] };
export type Trip = { id: string; label: string; address: string | null; dayType: string; time: string; modes: TripMode[]; sources: string[] };

type SavedPlace = { important_location_id?: string | null; label?: string | null; formatted_address?: string | null };
type Leg = { listing_id: string; status: string; duration_minutes: number | null };

const SOURCE_NAMES: Record<string, string> = { ONEMAP: "OneMap", ONEMAP_ROUTING: "OneMap", MAPBOX: "Mapbox", MAPBOX_DRIVING_TRAFFIC: "Mapbox", OSRM_ROUTING: "OSRM", GOOGLE_ROUTES: "Google Routes", MOCK: "demo estimates" };

const sourceName = (value: string) =>
  SOURCE_NAMES[value] ?? value.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

/** Drops "Singapore 048618", and turns OneMap's capitals into normal case ("MRT" and "(EW14 / NS26)" stay). */
function shortAddress(value?: string | null) {
  const address = value?.replace(/[\s,]+singapore(\s+\d{6})?\s*$/i, "").trim();
  if (!address) return null;
  if (address !== address.toUpperCase()) return address;
  return address.replace(/[A-Z][A-Z']*(?![A-Z]*\d)/g, (word) => (/^(MRT|LRT|HDB|CBD)$/.test(word) ? word : word[0] + word.slice(1).toLowerCase()));
}

function readMode(mode: TripMode["mode"], label: string, legs: Leg[], listingIds: string[]) {
  const minutes = listingIds.map((id) => {
    const leg = legs.find((item) => item.listing_id === id);
    return leg?.status === "AVAILABLE" && leg.duration_minutes != null ? Math.round(leg.duration_minutes) : null;
  });
  const known = minutes.filter((value): value is number => value !== null);
  const fastest = Math.min(...known);
  const slowest = Math.max(...known);
  const same = known.every((value) => value === fastest);
  return {
    mode,
    label,
    minutes,
    note: (value: number | null): { tone: TripTone; note: string } => {
      if (value === null) return { tone: "neutral", note: "We couldn't time this trip." };
      if (known.length < 2) return { tone: "neutral", note: "" };
      if (same) return { tone: "neutral", note: "Same time" };
      return value === fastest ? { tone: "better", note: "Fastest" } : { tone: value === slowest ? "worse" : "middle", note: `${value - fastest} min longer` };
    },
  };
}

/** One entry for each saved place, with each travel mode's time for every flat. */
export function buildTrips(
  data: Pick<ComparisonResponse, "journey_results" | "regular_destination_journeys">,
  listingIds: string[],
  places: SavedPlace[] = [],
): Trip[] {
  const transit = data.journey_results.filter((journey) => journey.mode !== "DRIVING");
  const driving = data.regular_destination_journeys ?? [];
  const timed = new Set([...transit, ...driving].map((journey) => journey.important_location_id));
  // In the order the places were saved.
  const saved = places.flatMap((place) => place.important_location_id ?? []).filter((id) => timed.has(id));
  const ids = [...new Set([...saved, ...timed])];

  return ids.map((id) => {
    const place = places.find((item) => item.important_location_id === id);
    const transitLegs = transit.filter((journey) => journey.important_location_id === id);
    const drivingLegs = driving.filter((journey) => journey.important_location_id === id);
    const modes = [
      ...(transitLegs.length ? [readMode("PUBLIC_TRANSPORT", "Public transport", transitLegs, listingIds)] : []),
      ...(drivingLegs.length ? [readMode("DRIVING", "Driving", drivingLegs, listingIds)] : []),
    ];
    // Both modes share one scale, so a drive and a train ride to the same place can be compared.
    const longest = Math.max(1, ...modes.flatMap((mode) => mode.minutes.map((value) => value ?? 0)));
    const label = place?.label || drivingLegs[0]?.destination_label || "Saved place";
    const address = shortAddress(place?.formatted_address ?? drivingLegs[0]?.destination_address);
    return {
      id,
      label,
      address: address === label ? null : address,
      dayType: transitLegs[0]?.requested_day_type ?? drivingLegs[0].selected_day_type,
      time: transitLegs[0]?.requested_time_local ?? drivingLegs[0].selected_time_local,
      modes: modes.map((mode) => ({
        mode: mode.mode,
        label: mode.label,
        values: mode.minutes.map((value, index) => ({
          listingId: listingIds[index],
          minutes: value,
          share: value === null ? 0 : Math.round((value / longest) * 100),
          ...mode.note(value),
        })),
      })),
      sources: [...new Set([...transitLegs.map((leg) => leg.provider), ...drivingLegs.map((leg) => leg.provider)].filter(Boolean).map(sourceName))],
    };
  });
}
