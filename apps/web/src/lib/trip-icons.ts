import type { TripStep, TripWay } from "@/lib/trips";
import diagram from "@/data/mrt-diagram.json";

export type TripIconName = TripStep["kind"];

/** Line icons on a 24 by 24 grid, used in the lists and on the map. */
export const TRIP_ICONS: Record<TripIconName, string> = {
  walk: "M11.2 4a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0M10 21l2-6-2.5-2.5L11 8l3 1 1.5 3H18M12 15l3 2 1 4M11 8l-3 2v3",
  wait: "M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0M12 7.5V12l3 2",
  bus: "M5 5h14v12H5zM5 12h14M8 17v2.5M16 17v2.5",
  train: "M7 3.5h10v13H7zM7 11h10M9 16.5L7 20.5M15 16.5l2 4",
  drive: "M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2.5M17 16v2.5",
};

const LINES: Record<string, string> = diagram.colors;
export const WALK_COLOUR = "#586761";
const BUS_COLOUR = "#0b6f8a";
const DRIVE_COLOUR = "#174d45";

export const stepColour = ({ kind, line }: Pick<TripStep, "kind" | "line">) =>
  kind === "train" ? LINES[line] ?? WALK_COLOUR : kind === "bus" ? BUS_COLOUR : kind === "drive" ? DRIVE_COLOUR : WALK_COLOUR;

export interface LineTag { kind: TripIconName; text: string; colour: string }

/** The trains and buses to take, in order: "NSL", "54". A trip without any is a drive or a walk. */
export function lineTags({ steps }: TripWay): LineTag[] {
  const rides = steps.filter((step) => step.kind === "bus" || step.kind === "train");
  if (rides.length) return rides.map((step) => ({ kind: step.kind, text: step.line, colour: stepColour(step) }));
  const kind = steps.some((step) => step.kind === "drive") ? "drive" : "walk";
  return [{ kind, text: kind === "drive" ? "Drive" : "Walk", colour: stepColour({ kind, line: "" }) }];
}
