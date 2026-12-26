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

/** Straight-line metres from a point to the closest part of a line. */
export function metresToLine(point: LonLat, line: LonLat[]): number {
  const flat = ([lon, lat]: LonLat) => [(lon - point[0]) * SQUASH * 111_195, (lat - point[1]) * 111_195];
  let closest = Infinity;
  for (let index = 1; index < line.length; index += 1) {
    const [[ax, ay], [bx, by]] = [flat(line[index - 1]), flat(line[index])];
    const [dx, dy] = [bx - ax, by - ay];
    const along = dx || dy ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy))) : 0;
    closest = Math.min(closest, Math.hypot(ax + along * dx, ay + along * dy));
  }
  return closest;
}
