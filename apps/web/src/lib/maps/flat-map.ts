import type { LayerSpecification, Map as MapLibreMap, Marker } from "maplibre-gl";

import { GROUND, HALO, INK, MAP_CREDIT, MAP_FONT, ROAD_EDGES, ROAD_LINES, STREET_NAMES, byZoom, lineOf, loadMapLibre, mapStyle, pointAt, prefersStill, setData } from "@/lib/maps/map-style";
import type { LonLat } from "@/lib/polyline";
import { starPath } from "@/lib/star";
import { TRIP_ICONS, type LineTag } from "@/lib/trip-icons";

/** What the street map draws for one flat and one measure. */
export interface Picture {
  home: LonLat;
  /** Lines on the roads. Lines that share a road are drawn side by side, in the order of `lane`. */
  routes?: Array<{ line: LonLat[]; colour: string; lane?: number }>;
  /** Bus numbers, written along their lines. */
  numbers?: Array<{ line: LonLat[]; text: string; colour: string }>;
  dots?: Array<{ at: LonLat; colour: string }>;
  walks?: Array<{ line: LonLat[]; colour: string }>;
  /** Name tags. Lower `order` wins when two don't fit. */
  tags?: Array<{ at: LonLat; text: string; colour: string; order?: number }>;
  /** A train, bus or car icon with its line, beside a point on the route. */
  icons?: Array<LineTag & { at: LonLat }>;
  /** Circles around the flat, in metres. */
  rings?: number[];
  /** A `star` pin is a star with dark text, for a light colour, instead of a circle. */
  pins?: Array<{ at: LonLat; text: string; colour: string; on?: boolean; star?: boolean }>;
  /** What must be in view, besides the flat. */
  fit: LonLat[];
  /** How the view leaves room around that: tags need the most. */
  room: "tags" | "pins" | "rings" | "lines" | "areas";
  /** Lines stay apart at every zoom, for a few buses rather than all of them. */
  apart?: boolean;
}

const SOURCES = ["dots", "routes", "rings", "walks", "numbers", "towns", "tags", "pins", "home"];
const PILL = { "icon-image": ["get", "colour"], "icon-text-fit": "both", "icon-text-fit-padding": [2, 5, 2, 5] } as const;
const ROUND = { "line-cap": "round", "line-join": "round" } as const;
const colour = ["get", "colour"] as never;
const on = <T,>(yes: T, no: T) => ["case", ["get", "on"], yes, no] as never;

const LAYERS: LayerSpecification[] = [
  ...GROUND, ...ROAD_EDGES, ...ROAD_LINES,
  { id: "buildings", type: "fill", source: "streets", "source-layer": "building", minzoom: 14, paint: { "fill-color": "#e2dac9", "fill-outline-color": "#c9bfa9" } },
  { id: "dots", type: "circle", source: "dots", paint: { "circle-radius": byZoom(9, 1.5, 11, 2.6, 15, 7), "circle-color": colour, "circle-stroke-color": "#fff", "circle-stroke-width": byZoom(9, 0, 12, 0.8) } },
  { id: "routes-edge", type: "line", source: "routes", layout: ROUND, paint: { "line-color": "#fff", "line-width": byZoom(9, 3, 14, 7, 19, 11) } },
  { id: "routes", type: "line", source: "routes", layout: ROUND, paint: { "line-color": colour, "line-width": byZoom(9, 1.8, 14, 4.4, 19, 7) } },
  { id: "rings", type: "line", source: "rings", paint: { "line-color": "#2f6fab", "line-width": 2, "line-dasharray": [3, 2] } },
  { id: "walks", type: "line", source: "walks", layout: { "line-cap": "round" }, paint: { "line-color": colour, "line-width": 5, "line-dasharray": [0.1, 1.7] } },
  { id: "block-numbers", type: "symbol", source: "streets", "source-layer": "num", minzoom: 15.3, layout: { "text-field": ["get", "h"], "text-font": MAP_FONT, "text-size": 12 }, paint: { "text-color": "#5f5542", "text-halo-color": "#f3efe6", "text-halo-width": 1.2 } },
  STREET_NAMES,
  { id: "towns", type: "symbol", source: "towns", maxzoom: 13.5, layout: { "text-field": ["get", "text"], "text-font": MAP_FONT, "text-size": byZoom(9, 11, 13, 16) }, paint: { "text-color": "#4c5a56", ...HALO } },
  { id: "numbers", type: "symbol", source: "numbers", layout: { "symbol-placement": "line", "symbol-spacing": 170, "text-field": ["get", "text"], "text-font": MAP_FONT, "text-size": 13, "text-rotation-alignment": "viewport", "icon-rotation-alignment": "viewport", ...PILL, "icon-text-fit-padding": [1, 3, 1, 3] } as never, paint: { "text-color": "#fff" } },
  { id: "tag-dots", type: "circle", source: "tags", paint: { "circle-radius": 5.5, "circle-color": "#fff", "circle-stroke-color": colour, "circle-stroke-width": 3 } },
  { id: "tags", type: "symbol", source: "tags", layout: { "text-field": ["get", "text"], "text-font": MAP_FONT, "text-size": 13.5, "text-max-width": 14, "text-variable-anchor": ["left", "right", "bottom", "top", "bottom-left", "bottom-right", "top-left", "top-right"], "text-radial-offset": 1.1, "text-justify": "auto", "symbol-sort-key": ["get", "order"], ...PILL } as never, paint: { "text-color": "#fff" } },
  { id: "pins", type: "circle", source: "pins", filter: ["!", ["get", "star"]], layout: { "circle-sort-key": ["get", "order"] }, paint: { "circle-radius": on(17, 13), "circle-color": colour, "circle-stroke-color": on(INK, "#fff"), "circle-stroke-width": on(3, 2) } },
  { id: "pin-stars", type: "symbol", source: "pins", filter: ["get", "star"], layout: { "icon-image": ["concat", "star ", ["get", "colour"], on(" on", "")] as never, "icon-size": on(1.2, 1), "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["get", "order"] } },
  { id: "pin-text", type: "symbol", source: "pins", layout: { "text-field": ["get", "text"], "text-font": MAP_FONT, "text-size": 14, "text-allow-overlap": true, "symbol-sort-key": ["get", "order"] }, paint: { "text-color": ["case", ["get", "star"], INK, "#fff"] } },
  // Keeps other labels off the flat, which is an HTML marker the map doesn't know about.
  { id: "home", type: "symbol", source: "home", layout: { "icon-image": "blank", "icon-allow-overlap": true } },
];

const TOWNS: Array<[string, number, number]> = [
  ["Jurong East", 103.7424, 1.333], ["Choa Chu Kang", 103.7441, 1.3854], ["Woodlands", 103.7861, 1.4368], ["Yishun", 103.835, 1.4294], ["Ang Mo Kio", 103.8496, 1.37], ["Bishan", 103.8485, 1.351],
  ["Toa Payoh", 103.8476, 1.3327], ["Orchard", 103.8322, 1.304], ["City Hall", 103.8525, 1.2932], ["Bukit Merah", 103.8204, 1.2822], ["Clementi", 103.7649, 1.3151], ["Jurong West", 103.7061, 1.3387],
  ["Bukit Panjang", 103.7634, 1.3786], ["Serangoon", 103.8735, 1.3499], ["Hougang", 103.8924, 1.3713], ["Sengkang", 103.8952, 1.3917], ["Punggol", 103.9022, 1.4053], ["Tampines", 103.9455, 1.3532],
  ["Pasir Ris", 103.9493, 1.373], ["Bedok", 103.9302, 1.324], ["Changi Airport", 103.9883, 1.3573], ["Paya Lebar", 103.8927, 1.3181], ["Sembawang", 103.8201, 1.4491], ["Bukit Batok", 103.7496, 1.349], ["HarbourFront", 103.8215, 1.2655],
];

const SQUASH = Math.cos((1.35 * Math.PI) / 180);
const STEP = 0.00018;

/** Splits routes into pieces that each say how many other routes to sit beside, so shared roads show every line. */
function sideBySide(routes: NonNullable<Picture["routes"]>): GeoJSON.Feature[] {
  type Point = { x: number; y: number; dx: number; dy: number; lane: number; offset: number };
  const grid = new Map<number, Point[]>();
  const cell = (value: number) => Math.round(value / STEP);
  const key = (x: number, y: number) => x * 1e6 + y;
  const traced = routes.filter((route) => route.line.length > 1).map((route) => {
    const points: Point[] = [];
    for (let index = 1; index < route.line.length; index += 1) {
      const [from, to] = [route.line[index - 1], route.line[index]];
      const dx = (to[0] - from[0]) * SQUASH;
      const dy = to[1] - from[1];
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const count = Math.ceil(length / STEP);
      for (let step = 0; step < count; step += 1) {
        const point = { x: from[0] + ((to[0] - from[0]) * step) / count, y: from[1] + (dy * step) / count, dx: dx / length, dy: dy / length, lane: route.lane ?? 0, offset: 0 };
        points.push(point);
        const at = key(cell(point.x), cell(point.y));
        const there = grid.get(at);
        if (there) there.push(point); else grid.set(at, [point]);
      }
    }
    return { colour: route.colour, points, end: route.line[route.line.length - 1] };
  });
  return traced.flatMap(({ colour: line, points, end }) => {
    for (const point of points) {
      const beside = new Set<number>();
      for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) {
        for (const other of grid.get(key(cell(point.x) + x, cell(point.y) + y)) ?? []) {
          if (other.lane < point.lane && other.dx * point.dx + other.dy * point.dy > 0.7 && Math.hypot((other.x - point.x) * SQUASH, other.y - point.y) < 0.00016) beside.add(other.lane);
        }
      }
      point.offset = Math.min(beside.size, 5);
    }
    // Group points by offset, then drop groups too short to be a real change of road.
    const pieces: Array<{ offset: number; points: Point[] }> = [];
    let run: Point[] = [];
    points.forEach((point, index) => {
      run.push(point);
      if (index < points.length - 1 && points[index + 1].offset === point.offset) return;
      const last = pieces[pieces.length - 1];
      if (last && (run.length < 9 || last.offset === point.offset)) last.points.push(...run); else pieces.push({ offset: point.offset, points: run });
      run = [];
    });
    return pieces.map((piece, index) => {
      const corners = piece.points.filter((point, at) => at === 0 || at === piece.points.length - 1 || point.dx !== piece.points[at - 1].dx || point.dy !== piece.points[at - 1].dy).map((point): LonLat => [point.x, point.y]);
      const next = pieces[index + 1]?.points[0];
      return lineOf([...corners, next ? [next.x, next.y] : end], { colour: line, offset: piece.offset + 0.5 });
    });
  });
}

function ring(home: LonLat, metres: number): LonLat[] {
  return Array.from({ length: 73 }, (_, index) => {
    const angle = (index * Math.PI) / 36;
    return [home[0] + (Math.sin(angle) * metres) / (111_195 * SQUASH), home[1] + (Math.cos(angle) * metres) / 111_195];
  });
}

/** A rounded, white-edged label background in this colour, stretched to fit its text. */
function addPill(map: MapLibreMap, fill: string) {
  if (map.hasImage(fill)) return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const pen = canvas.getContext("2d");
  if (!pen) return;
  for (const [shade, inset, radius] of [["#fff", 0, 8], [fill, 2.5, 6]] as const) {
    pen.fillStyle = shade;
    pen.beginPath();
    pen.roundRect(inset, inset, 24 - inset * 2, 24 - inset * 2, radius);
    pen.fill();
  }
  map.addImage(fill, pen.getImageData(0, 0, 24, 24), { pixelRatio: 2, stretchX: [[9, 15]], stretchY: [[9, 15]], content: [5, 4, 19, 20] });
}

/** A star in this colour with a dark edge, thicker while it is picked. */
function addStar(map: MapLibreMap, fill: string) {
  for (const [name, edge] of [[`star ${fill}`, 4], [`star ${fill} on`, 8]] as const) {
    if (map.hasImage(name)) continue;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const pen = canvas.getContext("2d");
    if (!pen) return;
    pen.translate(48, 50);
    pen.lineJoin = "round";
    pen.lineWidth = edge;
    pen.strokeStyle = INK;
    pen.fillStyle = fill;
    const star = new Path2D(starPath(41));
    pen.stroke(star);
    pen.fill(star);
    map.addImage(name, pen.getImageData(0, 0, 96, 96), { pixelRatio: 2 });
  }
}

function padding({ room, routes, icons, pins }: Picture, small: boolean) {
  if (icons && small) return { top: 62, bottom: 34, left: 76, right: 96 };
  if (room === "areas") return { top: 44, bottom: 44, left: small ? 76 : 110, right: small ? 76 : 130 };
  if (room === "rings") return { top: 14, bottom: 26, left: small ? 26 : 60, right: small ? 26 : 60 };
  if (room === "pins") return { top: 40, bottom: 40, left: small ? 26 : 60, right: small ? 26 : 60 };
  if (room === "lines") return { top: 44, bottom: 48, left: small ? 64 : 150, right: small ? 64 : 160 };
  if (pins?.length) return { top: 64, bottom: 64, left: small ? 104 : 190, right: small ? 104 : 190 };
  return { top: 64, bottom: 64, left: small ? (routes?.length ? 104 : 96) : 150, right: small ? 116 : 235 };
}

function iconTag({ kind, text, colour: fill }: LineTag): HTMLElement {
  const tag = document.createElement("div");
  tag.className = "nh-map-line";
  tag.innerHTML = `<span class="nh-line"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${TRIP_ICONS[kind]}"/></svg></span>`;
  const label = tag.firstElementChild as HTMLElement;
  label.style.background = fill;
  label.append(text);
  return tag;
}

/** The live street map. Create it once and call `show` for each change, so the map stays open. */
export class FlatMap {
  private map: MapLibreMap | null = null;
  private marker: Marker | null = null;
  private icons: Marker[] = [];
  private addIcon: ((icon: NonNullable<Picture["icons"]>[number]) => Marker) | null = null;
  private loaded = false;
  private gone = false;
  private picture: Picture | null = null;

  constructor(private host: HTMLElement, private onPin: (index: number) => void) {}

  async show(picture: Picture) {
    const first = !this.picture;
    this.picture = picture;
    if (first) await this.make(picture);
    else if (this.loaded) this.draw();
  }

  remove() {
    this.gone = true;
    this.map?.remove();
  }

  private async make({ home }: Picture) {
    const maplibre = await loadMapLibre();
    if (this.gone) return;
    const map = new maplibre.Map({
      container: this.host, center: home, zoom: 12, minZoom: 8, maxZoom: 18, maxBounds: [[103.2, 0.95], [104.5, 1.75]],
      dragRotate: false, pitchWithRotate: false, touchPitch: false, cooperativeGestures: true, attributionControl: { compact: false, customAttribution: MAP_CREDIT },
      style: mapStyle(SOURCES, LAYERS),
    });
    this.map = map;
    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-left");
    const house = document.createElement("div");
    house.className = "nh-map-home";
    house.innerHTML = `<svg viewBox="-11 -11 22 22" aria-hidden="true"><path d="M-9 8v-9l9-8 9 8v9z" fill="${INK}" stroke="#fff" stroke-width="2"/></svg>`;
    this.marker = new maplibre.Marker({ element: house }).setLngLat(home).addTo(map);
    // Icons sit left of the route, so place names have the right.
    this.addIcon = (icon) => new maplibre.Marker({ element: iconTag(icon), anchor: "right", offset: [-9, 0] }).setLngLat(icon.at).addTo(map);
    const shapes = ["pins", "pin-stars"];
    map.on("click", shapes, (event) => { const index = event.features?.[0]?.properties.index; if (typeof index === "number") this.onPin(index); });
    map.on("mouseenter", shapes, () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", shapes, () => { map.getCanvas().style.cursor = ""; });
    map.on("load", () => {
      map.addImage("blank", { width: 34, height: 34, data: new Uint8Array(34 * 34 * 4) });
      this.loaded = true;
      this.draw(true);
    });
  }

  private draw(first = false) {
    const { map, picture } = this;
    if (!map || !picture) return;
    const { home, routes = [], numbers = [], dots = [], walks = [], tags = [], rings = [], pins = [] } = picture;
    for (const { colour: fill } of [...numbers, ...tags]) addPill(map, fill);
    for (const pin of pins) if (pin.star) addStar(map, pin.colour);
    const small = map.getContainer().clientWidth < 500;
    const circles = rings.map((metres) => ring(home, metres));
    setData(map, "dots", dots.map((dot) => pointAt(dot.at, { colour: dot.colour })));
    setData(map, "routes", sideBySide(routes));
    setData(map, "rings", circles.map((line) => lineOf(line)));
    setData(map, "walks", walks.map((walk) => lineOf(walk.line, { colour: walk.colour })));
    setData(map, "numbers", numbers.map((number) => lineOf(number.line, { text: number.text, colour: number.colour })));
    setData(map, "tags", tags.map((tag) => pointAt(tag.at, { text: tag.text, colour: tag.colour, order: tag.order ?? 0 })));
    setData(map, "pins", pins.map((pin, index) => pointAt(pin.at, { index, text: pin.text, colour: pin.colour, on: Boolean(pin.on), star: Boolean(pin.star), order: pin.on ? 99 : pin.star ? 1 : -index })));
    setData(map, "home", [pointAt(home)]);
    setData(map, "towns", TOWNS.filter(([name]) => !tags.some((tag) => tag.text.includes(name))).map(([text, lon, lat]) => pointAt([lon, lat], { text })));
    this.marker?.setLngLat(home);
    this.icons.forEach((icon) => icon.remove());
    this.icons = (picture.icons ?? []).flatMap((icon) => this.addIcon?.(icon) ?? []);
    const shift = (size: number) => ["*", ["get", "offset"], -size];
    for (const layer of ["routes", "routes-edge"]) {
      map.setPaintProperty(layer, "line-offset", picture.apart ? byZoom(9, shift(2.6), 13.5, shift(4.6), 16, shift(6.6)) : byZoom(11, 0, 13.5, shift(3), 16, shift(6.4)));
    }
    map.setLayoutProperty("tags", "text-max-width", small ? (picture.room === "tags" || picture.room === "areas" ? 6 : 8) : picture.room === "lines" ? 10 : 14);
    if (small) map.setLayoutProperty("tags", "text-variable-anchor", [...(picture.icons ? ["left" as const] : []), "bottom", "top", "left", "right", "bottom-left", "bottom-right", "top-left", "top-right"]);
    const all = [home, ...picture.fit, ...circles.flat()];
    const lons = all.map(([lon]) => lon);
    const lats = all.map(([, lat]) => lat);
    map.resize();
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: padding(picture, small), maxZoom: 16.4, duration: first || prefersStill() ? 0 : 900 });
  }
}
