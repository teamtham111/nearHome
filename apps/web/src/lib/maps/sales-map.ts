import type { FillExtrusionLayerSpecification, LayerSpecification, Map as MapLibreMap } from "maplibre-gl";

import type { SalesFlat } from "@/lib/flat-maps-types";
import { sliceBlock, type Slice } from "@/lib/maps/block-slices";
import { ASKING_YELLOW, GROUND, INK, MAP_CREDIT, RAIL_LINES, ROAD_LINES, STREET_NAMES, areaOf, loadMapLibre, mapStyle, prefersStill, setData } from "@/lib/maps/map-style";
import { decodeLine, metresBetween, type LonLat } from "@/lib/polyline";

export const SALE_COLOURS = { less: "#1f5fa8", same: "#5d6662", more: "#b04a12" };

export interface SaleOnMap {
  /** Place in the caller's own list. */
  index: number;
  /** The building it was in. */
  block: number;
  floors: [number, number];
  label: string;
  note: string;
  kind: keyof typeof SALE_COLOURS;
}

export interface SalesScene {
  map: SalesFlat;
  sales: SaleOnMap[];
  /** This flat. Without floors, its whole block is marked. */
  own: { label: string; note: string; floors: [number, number] | null };
  picked: number | null;
}

/** Floors are drawn 4.2 m apart, about one and a half times their real height, so a three-floor band can be seen. */
const FLOOR = 4.2;
const LOW_BLOCK = 7;

type Corner = { x: number; y: number };
interface Item {
  index: number;
  colour: string;
  floors: [number, number];
  slice: Slice;
  block: { floors: number };
  tag: HTMLButtonElement;
  width: number;
  height: number;
  z: number;
  /** The middles of its longer walls, where the line to its label can start. */
  walls: Array<Corner & { length: number }>;
}

const solid = (id: string, colour: unknown, opacity: number): FillExtrusionLayerSpecification => ({
  id, type: "fill-extrusion", source: id,
  paint: { "fill-extrusion-color": colour as string, "fill-extrusion-base": ["get", "low"], "fill-extrusion-height": ["get", "high"], "fill-extrusion-opacity": opacity },
});
const LAYERS: LayerSpecification[] = [
  ...GROUND, ...ROAD_LINES, RAIL_LINES,
  { id: "buildings", type: "fill", source: "streets", "source-layer": "building", minzoom: 14, paint: { "fill-color": "#e6dfd0" } },
  STREET_NAMES,
  // Sales, then their blocks, then see-through neighbours, so a sale still shows behind another block.
  solid("bands", ["get", "colour"], 1), solid("storeys", "#bdb298", 1), solid("blocks", ["get", "colour"], 1), solid("around", "#ddd5c4", 0.42),
];

export class SalesMap {
  private map: MapLibreMap | null = null;
  private maplibre: typeof import("maplibre-gl") | null = null;
  private loaded = false;
  private gone = false;
  private scene: SalesScene | null = null;
  private items: Item[] = [];
  private matrix: ArrayLike<number> | null = null;
  private lines: SVGSVGElement;
  private standing = true;

  constructor(private host: HTMLElement, private tags: HTMLElement, private onPick: (index: number) => void) {
    this.lines = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.lines.setAttribute("aria-hidden", "true");
  }

  async show(scene: SalesScene) {
    const before = this.scene;
    this.scene = scene;
    if (!before) return this.make(scene);
    if (!this.loaded) return;
    this.draw();
    if (before.map !== scene.map || before.picked !== scene.picked) this.look(before.map !== scene.map);
  }

  remove() {
    this.gone = true;
    this.map?.remove();
    this.tags.replaceChildren();
  }

  private async make({ map: { at } }: SalesScene) {
    const maplibre = await loadMapLibre();
    if (this.gone) return;
    this.maplibre = maplibre;
    const map = new maplibre.Map({
      container: this.host, center: at, zoom: 16, minZoom: 12, maxZoom: 19, maxPitch: 75, cooperativeGestures: true, canvasContextAttributes: { antialias: true }, attributionControl: { compact: false, customAttribution: MAP_CREDIT },
      style: mapStyle(["bands", "storeys", "blocks", "around"], LAYERS, { light: { anchor: "viewport", position: [1.3, 210, 40], intensity: 0.28 } }),
    });
    this.map = map;
    map.addControl(new maplibre.NavigationControl({ showCompass: false }), "bottom-left");
    const buttons = document.createElement("div");
    buttons.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const button = (text: string, label: string, act: (it: HTMLButtonElement) => void) => {
      const it = document.createElement("button");
      it.type = "button";
      it.textContent = text;
      it.setAttribute("aria-label", label);
      it.addEventListener("click", () => act(it));
      buttons.append(it);
    };
    button("2D", "Look from above", (it) => {
      this.standing = !this.standing;
      it.textContent = this.standing ? "2D" : "3D";
      it.setAttribute("aria-label", this.standing ? "Look from above" : "Look from the side");
      this.draw();
      this.look();
    });
    button("↻", "Turn the map", () => map.easeTo({ bearing: map.getBearing() - 45, duration: prefersStill() ? 0 : 900 }));
    map.addControl({ onAdd: () => buttons, onRemove: () => buttons.remove() }, "top-right");
    map.on("load", () => {
      // Draws nothing: it hands over the camera each frame, which is what places the price labels.
      map.addLayer({ id: "labels", type: "custom", renderingMode: "3d", render: (_, { defaultProjectionData }) => { this.matrix = defaultProjectionData.mainMatrix as ArrayLike<number>; this.place(); } });
      this.loaded = true;
      this.draw();
      this.look(true);
    });
    map.on("click", ({ point }) => { const index = map.queryRenderedFeatures(point, { layers: ["bands"] })[0]?.properties.index; if (typeof index === "number" && index >= 0) this.onPick(index); });
  }

  private blockTop = (floors: number) => floors * FLOOR + 1.4;

  private draw() {
    const { map, scene, maplibre } = this;
    if (!map || !scene || !maplibre) return;
    const highest = new Map<number, number>();
    for (const sale of scene.sales) highest.set(sale.block, Math.max(highest.get(sale.block) ?? 0, sale.floors[1]));
    if (scene.map.own !== null && scene.own.floors) highest.set(scene.map.own, Math.max(highest.get(scene.map.own) ?? 0, scene.own.floors[1]));
    // A sale above the recorded number of floors means the record is short.
    const blocks = new Map(scene.map.blocks.map((block) => [block.id, { floors: Math.max(block.floors, highest.get(block.id) ?? 0, 1), rings: block.rings.map(decodeLine) }]));

    type Entry = { index: number; block: number; floors: [number, number]; whole: boolean; colour: string; label: string; note: string };
    const own = scene.map.own !== null ? blocks.get(scene.map.own) : undefined;
    const entries: Entry[] = [
      ...(own ? [{ index: -1, block: scene.map.own as number, floors: scene.own.floors ?? [own.floors, own.floors] as [number, number], whole: !scene.own.floors, colour: ASKING_YELLOW, label: scene.own.label, note: scene.own.note }] : []),
      ...scene.sales.filter((sale) => blocks.has(sale.block)).map((sale) => ({ ...sale, whole: false, colour: SALE_COLOURS[sale.kind] })),
    ];
    const shared = new Map<string, Entry[]>();
    for (const entry of entries) {
      const key = entry.whole ? "whole" : this.standing ? `${entry.block}/${entry.floors[0]}` : `${entry.block}`;
      shared.set(key, [...(shared.get(key) ?? []), entry]);
    }
    const slices = new Map<Entry, Slice>();
    for (const group of shared.values()) {
      const pieces = sliceBlock(blocks.get(group[0].block)!.rings[0], group.length);
      group.forEach((entry, index) => slices.set(entry, pieces[index]));
    }

    const span = (entry: Entry): [number, number] => {
      const top = this.blockTop(blocks.get(entry.block)!.floors);
      return this.standing ? [(entry.floors[0] - 1) * FLOOR + 0.15, entry.floors[1] * FLOOR - 0.15] : [top, top + 1];
    };
    setData(map, "bands", entries.filter((entry) => !entry.whole).map((entry) => { const [low, high] = span(entry); return areaOf(slices.get(entry)!.rings, { index: entry.index, colour: entry.colour, low, high }); }));
    setData(map, "blocks", [...blocks].map(([id, block]) => areaOf(block.rings, { low: 0, high: block.floors * FLOOR + 1.2, colour: id === scene.map.own && !scene.own.floors ? "#ffd766" : "#fbf7ec" })));
    setData(map, "storeys", [...blocks.values()].flatMap((block) => { const { rings } = sliceBlock(block.rings[0], 1)[0]; return Array.from({ length: block.floors }, (_, floor) => areaOf(rings, { low: (floor + 1) * FLOOR - 0.12, high: (floor + 1) * FLOOR + 0.12 })); }));
    setData(map, "around", scene.map.around.map((block) => areaOf(block.rings.map(decodeLine), { low: 0, high: block.floors ? block.floors * FLOOR : LOW_BLOCK })));

    const tags = entries.map((entry) => {
      const tag = document.createElement("button");
      tag.type = "button";
      tag.className = [entry.index < 0 && "is-own", entry.index === scene.picked && "is-on"].filter(Boolean).join(" ");
      tag.style.background = entry.colour;
      const note = document.createElement("small");
      note.textContent = entry.note;
      tag.append(entry.label, note);
      if (entry.index >= 0) tag.addEventListener("click", () => this.onPick(entry.index));
      return tag;
    });
    this.tags.replaceChildren(this.lines, ...tags);
    const flat = (at: LonLat) => maplibre.MercatorCoordinate.fromLngLat(at);
    this.items = entries.map((entry, index) => {
      const slice = slices.get(entry)!;
      const centre = flat(slice.centre);
      const unit = centre.meterInMercatorCoordinateUnits();
      const corners = slice.rings[0].map(flat);
      const walls = corners.slice(1).map((corner, at) => ({ x: (corner.x + corners[at].x) / 2, y: (corner.y + corners[at].y) / 2, length: Math.hypot(corner.x - corners[at].x, corner.y - corners[at].y) / unit })).filter((wall) => wall.length > 9);
      const block = blocks.get(entry.block)!;
      return {
        index: entry.index, colour: entry.colour, floors: entry.floors, slice, block, tag: tags[index], width: tags[index].offsetWidth, height: tags[index].offsetHeight,
        z: unit * (this.standing ? ((entry.floors[0] - 1 + entry.floors[1]) / 2) * FLOOR : this.blockTop(block.floors)),
        walls: walls.length && this.standing ? walls : [{ x: centre.x, y: centre.y, length: 0 }],
      };
    });
    this.place();
  }

  /** Puts each price label beside its sale, moving it further out until it covers no other label. */
  private place() {
    const { matrix: m, items } = this;
    if (!m || !items.length) return;
    const [width, height] = [this.host.clientWidth, this.host.clientHeight];
    type Box = [number, number, number, number];
    const used: Box[] = [[width - 58, 0, width, 100], [0, height - 100, 54, height]];
    const covered = (box: Box) => used.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
    const spots = items.map((item) => item.walls.map((wall) => {
      const w = m[3] * wall.x + m[7] * wall.y + m[11] * item.z + m[15];
      return { item, front: w > 0, length: wall.length, x: (((m[0] * wall.x + m[4] * wall.y + m[8] * item.z + m[12]) / w + 1) / 2) * width, y: ((1 - (m[1] * wall.x + m[5] * wall.y + m[9] * item.z + m[13]) / w) / 2) * height };
    }).reduce((best, spot) => (spot.y + spot.length * 0.4 > best.y + best.length * 0.4 ? spot : best)));
    for (const spot of spots) if (spot.front) used.push([spot.x - 7, spot.y - 5, spot.x + 7, spot.y + 5]);
    const picked = this.scene?.picked ?? null;
    const first = (item: Item) => (item.index === picked ? 2 : item.index < 0 ? 1 : 0);
    let drawn = "";
    for (const { item, front, x, y } of [...spots].sort((a, b) => first(b.item) - first(a.item) || b.y - a.y)) {
      const { width: w, height: h, tag } = item;
      let at: { x: number; y: number; box: Box } | null = null;
      if (front && x > -10 && x < width && y > 0 && y < height) {
        search: for (const away of [16, 30, 48, 70, 95, 125, 160]) {
          for (const [dx, dy] of [[0, -1], [0.6, -1], [-0.6, -1], [1, 0], [-1, 0], [0, 1], [0.7, 1], [-0.7, 1]]) {
            const cx = Math.max(w / 2 + 6, Math.min(width - w / 2 - 4, x + dx * (away + w / 2)));
            const cy = Math.max(h / 2 + 4, Math.min(height - h / 2 - 22, y + dy * (away + h / 2)));
            const box: Box = [cx - w / 2 - 2, cy - h / 2 - 2, cx + w / 2 + 2, cy + h / 2 + 2];
            if (!covered(box)) { at = { x: cx, y: cy, box }; break search; }
          }
        }
      }
      tag.style.visibility = at ? "" : "hidden";
      if (!at) continue;
      used.push(at.box);
      tag.style.transform = `translate(${(at.x - w / 2).toFixed(1)}px, ${(at.y - h / 2).toFixed(1)}px)`;
      const colour = item.index < 0 ? INK : item.colour;
      const line = `M${x.toFixed(1)} ${y.toFixed(1)}L${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
      drawn += `<path d="${line}" stroke="#fff" stroke-width="4"/><path d="${line}" stroke="${colour}" stroke-width="2"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#fff" stroke="${colour}" stroke-width="2"/>`;
    }
    this.lines.innerHTML = drawn;
  }

  /** Points the camera at the picked sale, or at this flat and the sales within 500 m. */
  private look(jump = false) {
    const { map, scene } = this;
    if (!map || !scene) return;
    map.resize();
    const camera = { pitch: this.standing ? 55 : 0, bearing: this.standing ? -24 : 0, duration: jump || prefersStill() ? 0 : 900 };
    const picked = this.items.find((item) => item.index === scene.picked);
    if (picked) { map.easeTo({ center: picked.slice.centre, zoom: 16.8, offset: [0, 40], ...camera }); return; }
    const near = [scene.map.at, ...this.items.map((item) => item.slice.centre).filter((at) => metresBetween(at, scene.map.at) <= 500)];
    const [lons, lats] = [near.map(([lon]) => lon), near.map(([, lat]) => lat)];
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: this.host.clientWidth < 500 ? { left: 24, right: 50, top: 60, bottom: 30 } : { left: 80, right: 80, top: 110, bottom: 50 }, maxZoom: 17.2, ...camera });
  }
}
