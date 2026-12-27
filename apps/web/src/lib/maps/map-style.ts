import type { FilterSpecification, LayerSpecification, Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

import type { LonLat } from "@/lib/polyline";

/* The street map both live maps draw on. Its tiles are ours, in public/map-tiles, built from OpenStreetMap. */

type MapLibre = typeof import("maplibre-gl");

export const PINE = "#174d45";
export const INK = "#182e2b";
export const WARN_RED = "#b3261e";
export const ASKING_YELLOW = "#ffc21a";
/** Told apart from each other on the map; the first is the most used. */
export const AREA_COLOURS = ["#d1342b", "#1f5fbf", "#8a2fb0", "#d9730d", "#00857a", "#c2257a", "#5b6b00", "#7a4a24", "#3a3f99", "#0a8f3c", "#9a6c00", "#b83a5e", "#3f7089", "#333333", "#4f7a00", "#a0522d", "#4560d8", "#007f7f", "#7a48c0", "#6f6f00", "#b0006d", "#46637f", "#9a6a00", "#2f7d32"];
export const BUS_COLOURS = ["#d1342b", "#1f5fbf", "#00857a", "#c25a00", "#8a2fb0", INK];

let ready: Promise<MapLibre> | null = null;

/** Loads the map library once, along with the list of tiles we have, so the sea isn't asked for. */
export function loadMapLibre(): Promise<MapLibre> {
  ready ??= Promise.all([import("maplibre-gl"), import("@/data/map-tiles.json")]).then(([library, tiles]) => {
    const maplibre = (library as unknown as { default?: MapLibre }).default ?? library;
    const known = new Set(tiles.default as string[]);
    maplibre.addProtocol("nearhome", async ({ url }, abort) => {
      const tile = url.slice("nearhome://".length);
      if (!known.has(tile)) return { data: new ArrayBuffer(0) };
      const response = await fetch(`/map-tiles/${tile}.pbf`, { signal: abort.signal });
      if (!response.ok) throw new Error(`Map tile ${tile}: ${response.status}`);
      return { data: await response.arrayBuffer() };
    });
    return maplibre;
  }).catch((error) => { ready = null; throw error; });
  return ready;
}

/** A width or size that grows with the zoom. Pairs of zoom, value. */
export const byZoom = (...stops: unknown[]) => ["interpolate", ["exponential", 1.6], ["zoom"], ...stops] as never;

const kinds = (...names: string[]) => ["in", ["get", "k"], ["literal", names]] as FilterSpecification;
const ROADS: Array<{ id: string; filter: FilterSpecification; from: number; colour: string; width: number[] }> = [
  { id: "service", filter: kinds("v"), from: 14, colour: "#fff", width: [14, 0.6, 19, 12] },
  { id: "small", filter: kinds("r"), from: 13, colour: "#fff", width: [13, 0.8, 19, 24] },
  { id: "middle", filter: kinds("t", "s"), from: 11.5, colour: "#fff", width: [11.5, 0.8, 14, 4, 19, 34] },
  { id: "main", filter: kinds("p"), from: 10.5, colour: "#fff", width: [10.5, 0.8, 14, 5, 19, 40] },
  { id: "expressway", filter: kinds("ml", "m"), from: 9, colour: "#f6d9a0", width: [9, 0.9, 14, 6, 19, 44] },
];
// MapLibre draws text at 10px when a font's name contains a number, so "Source Sans 3" can't be first.
export const MAP_FONT = ["Label Semibold", "Avenir Next", "Segoe UI", "Roboto", "Arial"];
export const HALO = { "text-halo-color": "#fff", "text-halo-width": 1.6 };
const ROUND = { "line-cap": "round", "line-join": "round" } as const;

export const GROUND: LayerSpecification[] = [
  { id: "sea", type: "background", paint: { "background-color": "#b9d8e6" } },
  ...[["land", "#f3efe6"], ["park", "#d5e6cb"], ["water", "#b9d8e6"]].map(([name, colour]): LayerSpecification => ({ id: name, type: "fill", source: "streets", "source-layer": name, paint: { "fill-color": colour } })),
];
export const ROAD_EDGES: LayerSpecification[] = ROADS.map(({ id, filter, from, width }) => ({
  id: `edge-${id}`, type: "line", source: "streets", "source-layer": "road", filter, minzoom: Math.max(from, 12.5), layout: ROUND,
  paint: { "line-color": id === "expressway" ? "#d9b066" : "#cfcabd", "line-width": byZoom(...width.map((value, index) => (index % 2 ? value + 1.6 : value))) },
}));
export const ROAD_LINES: LayerSpecification[] = ROADS.map(({ id, filter, from, colour, width }) => ({
  id: `road-${id}`, type: "line", source: "streets", "source-layer": "road", filter, minzoom: from, layout: ROUND, paint: { "line-color": colour, "line-width": byZoom(...width) },
}));
export const RAIL_LINES: LayerSpecification = { id: "rail", type: "line", source: "streets", "source-layer": "rail", minzoom: 12, paint: { "line-color": "#8b9490", "line-width": 1.4, "line-dasharray": [3, 2] } };
export const STREET_NAMES: LayerSpecification = {
  id: "street-names", type: "symbol", source: "streets", "source-layer": "road", minzoom: 13, filter: ["has", "n"],
  layout: { "symbol-placement": "line", "text-field": ["get", "n"], "text-font": MAP_FONT, "text-size": 12, "symbol-spacing": 320 }, paint: { "text-color": "#4c5a56", ...HALO },
};

export function mapStyle(sources: string[], layers: LayerSpecification[], extra: Partial<StyleSpecification> = {}): StyleSpecification {
  return {
    version: 8,
    sources: {
      streets: { type: "vector", tiles: ["nearhome://{z}/{x}/{y}"], minzoom: 9, maxzoom: 14 },
      ...Object.fromEntries(sources.map((name) => [name, { type: "geojson" as const, data: features([]), tolerance: 0.05 }])),
    },
    layers,
    ...extra,
  };
}

export const MAP_CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>';

export const features = (list: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: list });
export const pointAt = (coordinates: LonLat, properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Point", coordinates } });
export const lineOf = (coordinates: LonLat[], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "LineString", coordinates } });
export const areaOf = (coordinates: LonLat[][], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: "Feature", properties, geometry: { type: "Polygon", coordinates } });

export function setData(map: MapLibreMap, source: string, list: GeoJSON.Feature[]) {
  (map.getSource(source) as import("maplibre-gl").GeoJSONSource | undefined)?.setData(features(list));
}

export const prefersStill = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
