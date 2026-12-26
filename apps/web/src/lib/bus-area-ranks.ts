import ranks from "@/data/bus-area-ranks.json";

/** The longest whole trips to choose from, in minutes. */
export const TRIP_LIMITS = [30, 45, 60, 90] as const;
export type TripLimit = (typeof TRIP_LIMITS)[number];

/** The percentage of HDB blocks that reach fewer areas within this time, by direct bus or changing once at most. */
export const areasBetterThan = (count: number, limit: TripLimit, measure: "direct" | "change"): number => ranks[measure][limit][count];
