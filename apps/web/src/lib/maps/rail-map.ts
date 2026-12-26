import diagram from "@/data/mrt-diagram.json";
import { prefersStill } from "@/lib/maps/map-style";

/* The MRT and LRT map: opens on the whole network, then zooms and drags like the street map. */

type Point = [number, number];
interface Diagram {
  colors: Record<string, string>;
  stations: Record<string, { x: number; y: number; side: string; lines: string[] }>;
  segments: Array<{ l: string; a: string; b: string; p: Point[] }>;
}
const { colors: LINE_COLOURS, stations: STATIONS, segments: SEGMENTS } = diagram as unknown as Diagram;

export interface RailScene {
  station: string;
  /** Longest train ride in minutes, and the stations within it, drawn at full strength. */
  limit: number;
  within: Set<string>;
  picked: string | null;
}

interface View { scale: number; x: number; y: number }
interface Stop { name: string; x: number; y: number; side: string; home: boolean; near: boolean; radius: number; colour: string; order: number; dot: SVGGElement }

/** The drawing's own size, with room for the outermost names. */
const NETWORK = { x: -8, y: -40, width: 1336, height: 880 };
const MAX_SCALE = 3;
/** Named first when there isn't room for every name. */
const HUBS = ["Jurong East", "Woodlands", "Changi Airport", "HarbourFront", "Punggol", "Orchard", "Tampines", "Bishan", "Serangoon", "Paya Lebar", "Marina Bay", "Buona Vista"];
const FADED = "#76817c";

export class RailMap {
  private svg: SVGSVGElement;
  private art: SVGGElement;
  private names: SVGGElement;
  private whole: HTMLButtonElement;
  private hint: HTMLParagraphElement;
  private stops: Stop[] = [];
  private view: View | null = null;
  private least = 1;
  private labelled = 0;
  private frame = 0;
  private hintTimer = 0;
  private station = "";
  private limit = 0;
  private watcher: ResizeObserver | null = null;
  private parts: Element[];
  private pen = document.createElement("canvas").getContext("2d");

  constructor(private host: HTMLElement, private onPick: (station: string) => void) {
    host.innerHTML = '<svg role="application" tabindex="0"><g></g></svg><div class="nh-rail-zoom"><button type="button" aria-label="Zoom in">+</button><button type="button" aria-label="Zoom out">−</button></div><button type="button" class="nh-rail-whole" hidden>Whole map</button><p class="nh-rail-hint" hidden></p>';
    this.parts = [...host.children];
    this.svg = host.querySelector("svg")!;
    this.art = this.svg.querySelector("g")!;
    this.names = document.createElementNS("http://www.w3.org/2000/svg", "g");
    this.whole = host.querySelector<HTMLButtonElement>(".nh-rail-whole")!;
    this.hint = host.querySelector<HTMLParagraphElement>(".nh-rail-hint")!;
    const [closer, further] = host.querySelectorAll<HTMLButtonElement>(".nh-rail-zoom button");
    closer.addEventListener("click", () => this.glide(1.6));
    further.addEventListener("click", () => this.glide(1 / 1.6));
    this.whole.addEventListener("click", () => this.glideTo(this.fit()));
    this.listen();
    if (typeof ResizeObserver !== "undefined") {
      this.watcher = new ResizeObserver(() => {
        if (!host.clientWidth || !this.stops.length) return;
        const full = !this.view || this.isWhole();
        const fitted = this.fit();
        this.view = full ? fitted : this.clamp(this.view!);
        this.labelled = 0;
        this.draw();
      });
      this.watcher.observe(host);
    }
  }

  show({ station, limit, within, picked }: RailScene) {
    if (station !== this.station || limit !== this.limit) this.build(station, limit, within);
    for (const stop of this.stops) stop.dot.classList.toggle("is-on", stop.name === picked);
  }

  remove() {
    this.watcher?.disconnect();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.hintTimer);
    // Only its own parts: another map may have been opened in the same place since.
    for (const part of this.parts) part.remove();
  }

  private build(station: string, limit: number, within: Set<string>) {
    // A new time limit recolours the same map, so it stays where the reader had zoomed to.
    const kept = station === this.station ? this.view : null;
    this.station = station;
    this.limit = limit;
    this.svg.setAttribute("aria-label", `MRT and LRT map, showing the stations within ${limit} minutes of ${station}`);
    const seen = new Map<string, number>();
    const [faded, strong]: [string[], string[]] = [[], []];
    for (const { l, a, b, p } of SEGMENTS) {
      const key = [a, b].sort().join("|");
      const copies = seen.get(key) ?? 0;
      seen.set(key, copies + 1);
      const level = p[0][1] === p[p.length - 1][1];
      // Two lines between the same stations are drawn side by side.
      const points = copies ? p.map(([x, y]): Point => [x + 0.62, y + (level ? 0.62 : 0)]) : p;
      const near = within.has(a) && within.has(b);
      (near ? strong : faded).push(`<path d="M${points.map(([x, y]) => `${(x * 10).toFixed(1)} ${(y * 10).toFixed(1)}`).join("L")}" stroke="${LINE_COLOURS[l]}" style="stroke-width:calc(var(--k) * ${l === "LRT" ? 4 : 7.5}px)"${near ? "" : ' opacity=".18"'}/>`);
    }
    const stops = Object.entries(STATIONS).map(([name, { x, y, side, lines }]) => {
      const home = name === station;
      const near = within.has(name);
      const interchange = lines.length > 1;
      const lrt = !interchange && lines[0] === "LRT";
      const hub = HUBS.indexOf(name);
      return {
        name, x: x * 10, y: y * 10, side, home, near,
        radius: home ? 10 : interchange ? 6 : lrt ? 3.2 : 4.4,
        colour: near ? (interchange || home ? "#182e2b" : LINE_COLOURS[lines[0]]) : "#c3c9c6",
        order: home ? 0 : hub >= 0 ? hub + 1 : interchange ? 20 : lrt ? 60 : 40,
      };
    }).sort((a, b) => a.order - b.order);
    // The flat's station goes last so it is drawn on top.
    this.art.innerHTML = faded.join("") + strong.join("") + [...stops].reverse().map((stop) => `<g class="nh-rail-stop"><circle r="${stop.radius * 1.45}" fill="${stop.home ? "#e2a74e" : "#fff"}" stroke="${stop.colour}" stroke-width="${stop.home ? 5 : 3.4}"/></g>`).join("");
    const dots = [...this.art.querySelectorAll<SVGGElement>(".nh-rail-stop")].reverse();
    this.stops = stops.map((stop, index) => ({ ...stop, dot: dots[index] }));
    this.names.setAttribute("pointer-events", "none");
    this.art.append(this.names);
    this.labelled = 0;
    if (this.host.clientWidth) { this.view = kept ?? this.fit(); this.draw(); }
  }

  private get size() { return { width: this.host.clientWidth, height: this.host.clientHeight }; }

  private fit(): View {
    const { width, height } = this.size;
    const scale = Math.min((width - 12) / NETWORK.width, (height - 12) / NETWORK.height);
    this.least = scale;
    return { scale, x: (width - NETWORK.width * scale) / 2 - NETWORK.x * scale, y: (height - NETWORK.height * scale) / 2 - NETWORK.y * scale };
  }

  private isWhole() { return !this.view || this.view.scale < this.least * 1.02; }

  /** Keeps the network on screen. */
  private clamp({ scale, x, y }: View): View {
    const whole = this.fit();
    const next = Math.min(MAX_SCALE, scale);
    if (next <= whole.scale) return whole;
    const { width, height } = this.size;
    const hold = (value: number, start: number, length: number, room: number) => {
      const low = room - (start + length) * next - 30;
      const high = 30 - start * next;
      return low > high ? (low + high) / 2 : Math.max(low, Math.min(high, value));
    };
    return { scale: next, x: hold(x, NETWORK.x, NETWORK.width, width), y: hold(y, NETWORK.y, NETWORK.height, height) };
  }

  private zoomed(from: View, by: number, [px, py]: Point): View {
    const scale = Math.max(this.least, Math.min(MAX_SCALE, from.scale * by));
    const ratio = scale / from.scale;
    return this.clamp({ scale, x: px - (px - from.x) * ratio, y: py - (py - from.y) * ratio });
  }

  private glide(by: number) {
    if (this.view) this.glideTo(this.zoomed(this.view, by, [this.size.width / 2, this.size.height / 2]));
  }

  private glideTo(to: View) {
    cancelAnimationFrame(this.frame);
    const from = this.view;
    if (!from || prefersStill()) { this.view = to; this.draw(); return; }
    const start = performance.now();
    const step = (now: number) => {
      const done = Math.min(1, (now - start) / 260);
      const eased = 1 - (1 - done) ** 3;
      this.view = { scale: from.scale + (to.scale - from.scale) * eased, x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased };
      this.draw();
      if (done < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private draw() {
    if (!this.view) return;
    const { scale, x, y } = this.view;
    this.art.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(4)})`);
    this.whole.hidden = this.isWhole();
    if (this.labelled === scale) return;
    this.labelled = scale;
    // Lines and dots grow more slowly than the map, so they stay readable at both ends.
    const grow = Math.min(1.35, Math.sqrt(0.53 / scale));
    this.svg.style.setProperty("--k", grow.toFixed(3));
    for (const stop of this.stops) stop.dot.setAttribute("transform", `translate(${stop.x} ${stop.y}) scale(${grow.toFixed(3)})`);
    this.names.innerHTML = this.labels(scale, grow);
  }

  /** Station names, one size on screen. The flat's station and the hubs go first; a name that would overlap waits for more zoom. */
  private labels(scale: number, grow: number): string {
    type Box = [number, number, number, number];
    const used: Box[] = [];
    const hits = (box: Box, others: Box[]) => others.some((other) => box[0] < other[2] && box[2] > other[0] && box[1] < other[3] && box[3] > other[1]);
    const dots = this.stops.map((stop) => { const r = stop.radius * 1.3 * grow * scale; return { name: stop.name, box: [stop.x * scale - r, stop.y * scale - r, stop.x * scale + r, stop.y * scale + r] as Box }; });
    return this.stops.map((stop) => {
      const size = stop.home ? 16 : 13;
      const weight = stop.order < 30 ? 700 : 600;
      if (this.pen) this.pen.font = `${weight} ${size}px "Source Sans 3", system-ui, sans-serif`;
      const width = this.pen?.measureText(stop.name).width ?? stop.name.length * size * 0.5;
      const gap = stop.radius * 1.45 * grow * scale + 4;
      const [cx, cy] = [stop.x * scale, stop.y * scale];
      const places = { R: [cx + gap, cy + size * 0.35, "start"], L: [cx - gap, cy + size * 0.35, "end"], U: [cx, cy - gap - 1, "middle"], D: [cx, cy + gap + size * 0.8, "middle"] } as Record<string, [number, number, string]>;
      for (const side of new Set([stop.side[0], "R", "L", "U", "D"])) {
        const [tx, ty, anchor] = places[side] ?? places.R;
        const left = anchor === "start" ? tx : anchor === "end" ? tx - width : tx - width / 2;
        const box: Box = [left - 3, ty - size * 0.85, left + width + 3, ty + size * 0.3];
        const outside = left < NETWORK.x * scale - 4 || left + width > (NETWORK.x + NETWORK.width) * scale + 4;
        if (outside || hits(box, used) || (stop.order > 12 && hits(box, dots.filter((dot) => dot.name !== stop.name).map((dot) => dot.box)))) continue;
        used.push(box);
        return `<text stroke-width="${(4 / scale).toFixed(2)}" x="${(tx / scale).toFixed(1)}" y="${(ty / scale).toFixed(1)}" text-anchor="${anchor}" font-size="${(size / scale).toFixed(2)}" font-weight="${weight}" fill="${stop.home ? "#174d45" : stop.near ? "#182e2b" : FADED}">${stop.name}</text>`;
      }
      return "";
    }).join("");
  }

  private pick(clientX: number, clientY: number) {
    if (!this.view) return;
    const { left, top } = this.host.getBoundingClientRect();
    const x = (clientX - left - this.view.x) / this.view.scale;
    const y = (clientY - top - this.view.y) / this.view.scale;
    let best: { name: string; away: number } | null = null;
    for (const stop of this.stops) {
      const away = Math.hypot(stop.x - x, stop.y - y);
      if (away < (best?.away ?? 20 / this.view.scale)) best = { name: stop.name, away };
    }
    if (best) this.onPick(best.name);
  }

  private say(text: string) {
    this.hint.textContent = text;
    this.hint.hidden = false;
    clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => { this.hint.hidden = true; }, 1400);
  }

  private listen() {
    const { svg } = this;
    const at = ({ clientX, clientY }: { clientX: number; clientY: number }): Point => { const { left, top } = this.host.getBoundingClientRect(); return [clientX - left, clientY - top]; };
    let drag: { x: number; y: number; view: View; far: number } | null = null;
    let dragged = false;
    svg.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch" || event.button || !this.view) return;
      cancelAnimationFrame(this.frame);
      drag = { x: event.clientX, y: event.clientY, view: this.view, far: 0 };
      svg.setPointerCapture(event.pointerId);
      svg.classList.add("is-dragged");
    });
    svg.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
      drag.far = Math.max(drag.far, Math.hypot(dx, dy));
      this.view = this.clamp({ scale: drag.view.scale, x: drag.view.x + dx, y: drag.view.y + dy });
      this.draw();
    });
    const drop = () => { if (!drag) return; dragged = drag.far > 5; drag = null; svg.classList.remove("is-dragged"); };
    svg.addEventListener("pointerup", drop);
    svg.addEventListener("pointercancel", drop);
    svg.addEventListener("click", (event) => { if (!dragged) this.pick(event.clientX, event.clientY); dragged = false; });
    svg.addEventListener("dblclick", (event) => { if (this.view) this.glideTo(this.zoomed(this.view, 1.8, at(event))); });
    svg.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) { this.say(`Use ${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} + scroll to zoom the map`); return; }
      event.preventDefault();
      if (!this.view) return;
      cancelAnimationFrame(this.frame);
      this.view = this.zoomed(this.view, Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0035)), at(event));
      this.draw();
    }, { passive: false });

    let pinch: { x: number; y: number; apart: number; view: View } | null = null;
    const fingers = ({ touches }: TouchEvent) => { const [a, b] = [at(touches[0]), at(touches[1])]; return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, apart: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 }; };
    svg.addEventListener("touchstart", (event) => {
      pinch = null;
      if (event.touches.length !== 2 || !this.view) return;
      event.preventDefault();
      cancelAnimationFrame(this.frame);
      pinch = { ...fingers(event), view: this.view };
    }, { passive: false });
    svg.addEventListener("touchmove", (event) => {
      if (event.touches.length === 1) { this.say("Use two fingers to move the map"); return; }
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const now = fingers(event);
      const scale = Math.max(this.least, Math.min(MAX_SCALE, (pinch.view.scale * now.apart) / pinch.apart));
      const ratio = scale / pinch.view.scale;
      this.view = this.clamp({ scale, x: now.x - (pinch.x - pinch.view.x) * ratio, y: now.y - (pinch.y - pinch.view.y) * ratio });
      this.draw();
    }, { passive: false });
    svg.addEventListener("touchend", () => { pinch = null; });

    const MOVES: Record<string, Point> = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] };
    svg.addEventListener("keydown", (event) => {
      const move = MOVES[event.key];
      if (move && this.view) {
        event.preventDefault();
        this.view = this.clamp({ ...this.view, x: this.view.x + move[0], y: this.view.y + move[1] });
        this.draw();
      } else if (["+", "=", "-"].includes(event.key)) {
        event.preventDefault();
        this.glide(event.key === "-" ? 1 / 1.6 : 1.6);
      }
    });
  }
}
