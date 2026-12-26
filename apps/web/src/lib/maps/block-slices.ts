import type { LonLat } from "@/lib/polyline";

/* Cuts a block's outline into equal lengths, so sales on the same floors sit next to each other on the 3D map. */

const SCALE = 111_195;
type Point = [number, number];

export interface Slice { rings: LonLat[][]; centre: LonLat }

const area = (ring: Point[]) => ring.reduce((sum, [x, y], index) => { const [nx, ny] = ring[(index + 1) % ring.length]; return sum + x * ny - nx * y; }, 0) / 2;

/** Moves every wall outward, so a coloured band shows outside the block it sits on. */
function grow(ring: Point[], by: number): Point[] {
  const turn = area(ring) > 0 ? 1 : -1;
  const normal = ([ax, ay]: Point, [bx, by_]: Point): Point => { const length = Math.hypot(bx - ax, by_ - ay) || 1; return [((by_ - ay) / length) * turn, (-(bx - ax) / length) * turn]; };
  return ring.map((point, index) => {
    const before = normal(ring[(index + ring.length - 1) % ring.length], point);
    const after = normal(point, ring[(index + 1) % ring.length]);
    // Sharp corners would shoot out a long way, so cap them at twice the distance.
    const share = Math.max(0.5, 1 + before[0] * after[0] + before[1] * after[1]);
    return [point[0] + ((before[0] + after[0]) * by) / share, point[1] + ((before[1] + after[1]) * by) / share];
  });
}

/** Keeps the part of the ring where x is above or below a line. */
function clip(ring: Point[], at: number, above: boolean): Point[] {
  const inside = ([x]: Point) => (above ? x >= at : x <= at);
  return ring.flatMap((point, index) => {
    const next = ring[(index + 1) % ring.length];
    const kept = inside(point) ? [point] : [];
    if (inside(point) === inside(next)) return kept;
    const share = (at - point[0]) / (next[0] - point[0]);
    return [...kept, [at, point[1] + (next[1] - point[1]) * share] as Point];
  });
}

/** The direction in which the outline is longest: along the side of its smallest bounding box. */
function longAxis(ring: Point[]): number {
  let best = { size: Infinity, angle: 0 };
  ring.forEach(([ax, ay], index) => {
    const [bx, by] = ring[(index + 1) % ring.length];
    const angle = Math.atan2(by - ay, bx - ax);
    const along = ring.map(([x, y]) => x * Math.cos(angle) + y * Math.sin(angle));
    const across = ring.map(([x, y]) => -x * Math.sin(angle) + y * Math.cos(angle));
    const [length, width] = [along, across].map((values) => Math.max(...values) - Math.min(...values));
    if (length * width < best.size) best = { size: length * width, angle: length >= width ? angle : angle + Math.PI / 2 };
  });
  return best.angle;
}

export function sliceBlock(outline: LonLat[], pieces: number): Slice[] {
  const [lon, lat] = outline[0];
  const squash = Math.cos((lat * Math.PI) / 180);
  const closed = outline.length > 1 && outline[0].join() === outline[outline.length - 1].join();
  const ring = grow((closed ? outline.slice(0, -1) : outline).map(([x, y]): Point => [(x - lon) * SCALE * squash, (y - lat) * SCALE]), 0.8);
  const angle = longAxis(ring);
  const turn = ([x, y]: Point, by: number): Point => [x * Math.cos(by) - y * Math.sin(by), x * Math.sin(by) + y * Math.cos(by)];
  const flat = ring.map((point) => turn(point, -angle));
  const low = Math.min(...flat.map(([x]) => x));
  const span = Math.max(...flat.map(([x]) => x)) - low;
  const back = (point: Point): LonLat => { const [x, y] = turn(point, angle); return [lon + x / SCALE / squash, lat + y / SCALE]; };
  return Array.from({ length: pieces }, (_, index) => {
    let piece = flat;
    if (index > 0) piece = clip(piece, low + (span * index) / pieces, true);
    if (index < pieces - 1) piece = clip(piece, low + (span * (index + 1)) / pieces, false);
    const size = area(piece);
    let centre: Point = [0, 0];
    piece.forEach(([x, y], at) => { const [nx, ny] = piece[(at + 1) % piece.length]; const part = x * ny - nx * y; centre = [centre[0] + (x + nx) * part, centre[1] + (y + ny) * part]; });
    centre = Math.abs(size) > 0.1 ? [centre[0] / (6 * size), centre[1] / (6 * size)] : piece[0];
    return { rings: [[...piece, piece[0]].map(back)], centre: back(centre) };
  });
}
