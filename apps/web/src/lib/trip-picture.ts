import type { Picture } from "@/lib/maps/flat-map";
import { metresBetween, type LonLat } from "@/lib/polyline";
import { WALK_COLOUR, stepColour } from "@/lib/trip-icons";
import type { TripWay } from "@/lib/trips";

const INK = "#182e2b";

/** The point halfway along a line, by distance. */
export function halfway(line: LonLat[]): LonLat {
  const lengths = line.slice(1).map((point, index) => metresBetween(line[index], point));
  let left = lengths.reduce((total, length) => total + length, 0) / 2;
  let index = 0;
  while (index < lengths.length - 1 && left > lengths[index]) { left -= lengths[index]; index += 1; }
  if (!lengths[index]) return line[0];
  const [from, to, part] = [line[index], line[index + 1], left / lengths[index]];
  return [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
}

const kilometres = (line: LonLat[]) => line.slice(1).reduce((total, point, index) => total + metresBetween(line[index], point), 0) / 1000;

/** What the map draws for one way to make a trip, or null when its route isn't known. */
export function tripPicture(way: TripWay, label: string): Picture | null {
  const drawn = way.steps.filter((step) => step.path.length > 1);
  if (!drawn.length) return null;
  const rides = drawn.filter((step) => step.kind !== "walk" && step.kind !== "wait");
  const points = drawn.flatMap((step) => step.path);
  const end = points[points.length - 1];
  const stops = rides.filter((step) => step.kind !== "drive").map((step, index) => ({
    at: step.path[0],
    text: index > 0 ? "Change here" : step.kind === "bus" ? "Bus stop" : step.from || "Station",
    colour: WALK_COLOUR,
    order: 1,
  }));
  return {
    home: points[0],
    room: "tags",
    fit: points,
    routes: rides.map((step) => ({ line: step.path, colour: stepColour(step) })),
    walks: drawn.filter((step) => step.kind === "walk").map((step) => ({ line: step.path, colour: WALK_COLOUR })),
    icons: rides.map((step) => ({ at: halfway(step.path), kind: step.kind, text: step.kind === "drive" ? `${Math.max(1, Math.round(kilometres(step.path)))} km` : step.line, colour: stepColour(step) })),
    tags: [...stops, { at: end, text: `${label}\n${way.minutes} min`, colour: INK, order: 0 }],
  };
}
