import { services, servicesByStop, type BusService } from "@/lib/map-network";

/*
 * Groups the buses near a flat into the areas they serve. This mirrors apps/api/app/networks/bus_network.py and
 * bus_coverage.py, which rank every block on the same count, so the map and the ranking agree.
 */

const OVERLAP = 0.7;
const MAX_INTERVAL = 15;

interface Ride { service: BusService; board: string; stops: string[] }

/** Length of the longest run of stops both rides make in the same order. */
function sharedStops(left: string[], right: string[]): number {
  const positions = new Map<string, number[]>();
  right.forEach((stop, index) => { const list = positions.get(stop); if (list) list.push(index); else positions.set(stop, [index]); });
  const tails: number[] = [];
  for (const stop of left) {
    const found = positions.get(stop);
    if (!found) continue;
    for (let i = found.length - 1; i >= 0; i -= 1) {
      let low = 0;
      let high = tails.length;
      while (low < high) { const middle = (low + high) >> 1; if (tails[middle] < found[i]) low = middle + 1; else high = middle; }
      tails[low] = found[i];
    }
  }
  return tails.length;
}

/** Minutes between buses when several share the same stop and corridor: [shortest, longest], or null without a schedule. */
export function sharedInterval(group: BusService[]): [number, number] | null {
  const known = group.flatMap((service) => (service.peak ? [service.peak] : []));
  if (!known.length) return null;
  return [1 / known.reduce((sum, [low]) => sum + 1 / low, 0), 1 / known.reduce((sum, [, high]) => sum + 1 / high, 0)];
}

/** Groups of rides that go the same way from these stops and come at least every 15 minutes at the morning peak. */
export function directCorridors(stopCodes: string[]): Ride[][] {
  const rides: Ride[] = [...new Set(stopCodes)].flatMap((board) => (servicesByStop().get(board) ?? []).map(([service, index]) => ({ service, board, stops: service.stops.slice(index) }))).filter((ride) => ride.stops.length > 1);
  const parent = rides.map((_, index) => index);
  const root = (index: number): number => { let at = index; while (parent[at] !== at) at = parent[at]; return at; };
  for (let a = 0; a < rides.length; a += 1) {
    for (let b = a + 1; b < rides.length; b += 1) {
      if (root(a) === root(b)) continue;
      const shorter = Math.min(rides[a].stops.length, rides[b].stops.length);
      if (sharedStops(rides[a].stops, rides[b].stops) / shorter >= OVERLAP) parent[root(a)] = root(b);
    }
  }
  const groups = new Map<number, Ride[]>();
  rides.forEach((ride, index) => { const key = root(index); const list = groups.get(key); if (list) list.push(ride); else groups.set(key, [ride]); });
  return [...groups.values()].filter((group) => [...new Set(group.map((ride) => ride.board))].some((board) => {
    const interval = sharedInterval(group.filter((ride) => ride.board === board).map((ride) => ride.service));
    return interval !== null && interval[1] <= MAX_INTERVAL;
  }));
}

/** Every stop a bus from these corridors reaches, then every further stop one change away. */
export function stopsReached(corridors: Ride[][]): { direct: Set<string>; change: Set<string> } {
  const direct = new Set(corridors.flatMap((group) => group.flatMap((ride) => ride.stops)));
  const change = new Set<string>();
  for (const service of services()) {
    if (!service.peak) continue;
    const from = service.stops.findIndex((stop) => direct.has(stop));
    if (from >= 0) for (const stop of service.stops.slice(from + 1)) if (!direct.has(stop)) change.add(stop);
  }
  return { direct, change };
}
