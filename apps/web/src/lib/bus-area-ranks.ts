import ranks from "@/data/bus-area-ranks.json";

/** The longest whole trips to choose from, in minutes. */
export const TRIP_LIMITS = [30, 45, 60, 90] as const;
export type TripLimit = (typeof TRIP_LIMITS)[number];

/** The percentage of HDB blocks that reach fewer areas by bus, changing once at most, within this time. */
export const areasBetterThan = (count: number, limit: TripLimit): number => ranks.betterThan[limit][count];
