export type LonLat = [number, number];

/** Google's encoded polyline format, as [longitude, latitude] pairs. */
export function decodeLine(text: string): LonLat[] {
  const points: LonLat[] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = text.charCodeAt(index) - 63;
      index += 1;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) {
    lat += next();
    lon += next();
    points.push([lon / 1e5, lat / 1e5]);
  }
  return points;
}

export function encodeLine(points: LonLat[]): string {
  let out = "";
  let last = [0, 0];
  for (const [lon, lat] of points) {
    const now = [Math.round(lat * 1e5), Math.round(lon * 1e5)];
    now.forEach((value, axis) => {
      const delta = value - last[axis];
      let bits = delta < 0 ? ~(delta << 1) : delta << 1;
      while (bits >= 0x20) {
        out += String.fromCharCode((0x20 | (bits & 0x1f)) + 63);
        bits >>= 5;
      }
      out += String.fromCharCode(bits + 63);
    });
    last = now;
  }
  return out;
}

const SQUASH = Math.cos((1.35 * Math.PI) / 180);

/** Straight-line metres between two points in Singapore. */
export function metresBetween(a: LonLat, b: LonLat): number {
  return 111_195 * Math.hypot((a[0] - b[0]) * SQUASH, a[1] - b[1]);
}

/** Where a line strays most from another, which is where a label tells the two apart. */
export function pointFarthestFrom(line: LonLat[], other: LonLat[]): LonLat {
  let best = line[0];
  let most = -1;
  for (const point of line) {
    const gap = Math.min(...other.map(([lon, lat]) => (lon - point[0]) ** 2 + (lat - point[1]) ** 2));
    if (gap > most) [best, most] = [point, gap];
  }
  return best;
}
