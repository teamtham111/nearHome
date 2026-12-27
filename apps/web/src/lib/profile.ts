import type { getSession } from "@/lib/api";
import { currentPriorities } from "@/lib/priorities";

export type BuyerProfile = NonNullable<Awaited<ReturnType<typeof getSession>>["buyer_profile"]>;

/** A place the buyer goes often. It has an id once it is saved, and keeps its times for as long as it keeps the id. */
export type ProfileTrip = {
  important_location_id?: string;
  label: string;
  place_id?: string | null;
  formatted_address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  usual_day_type?: "WEEKDAY" | "WEEKEND" | null;
  departure_time_local?: string | null;
  transport_mode?: string | null;
};

export type ProfileChoices = {
  max_budget: number;
  main_transport_mode: string;
  priorities: string[];
  trips: ProfileTrip[];
  schools_matter: boolean;
  named_schools: string[];
};

/** What the API saves. The same choices always give the same body, so two can be compared as text. */
export function profileBody({ max_budget, main_transport_mode, priorities, trips, schools_matter, named_schools }: ProfileChoices) {
  return {
    max_budget,
    main_transport_mode,
    priorities: priorities.map((priority_type) => ({ priority_type })),
    important_locations: trips.map((trip) => ({
      ...(trip.important_location_id ? { important_location_id: trip.important_location_id } : {}),
      label: trip.label,
      place_id: trip.place_id,
      formatted_address: trip.formatted_address,
      latitude: trip.latitude,
      longitude: trip.longitude,
      usual_day_type: trip.usual_day_type,
      departure_time_local: trip.departure_time_local ? `${trip.departure_time_local.slice(0, 5)}:00` : null,
      transport_mode: trip.transport_mode,
    })),
    schools_matter,
    named_schools,
  };
}

/** The choices as they were last saved. */
export function savedChoices(profile: BuyerProfile): ProfileChoices {
  return {
    max_budget: profile.max_budget,
    main_transport_mode: profile.main_transport_mode,
    priorities: currentPriorities(profile.priorities ?? []),
    trips: profile.important_locations ?? [],
    schools_matter: profile.schools_matter,
    named_schools: profile.named_schools?.length ? profile.named_schools : profile.named_school ? [profile.named_school] : [],
  };
}

export const sameChoices = (a: ProfileChoices, b: ProfileChoices) => JSON.stringify(profileBody(a)) === JSON.stringify(profileBody(b));
