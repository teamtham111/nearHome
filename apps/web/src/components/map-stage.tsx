"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import type { FlatMap, Picture } from "@/lib/maps/flat-map";
import type { RailMap, RailScene } from "@/lib/maps/rail-map";
import type { SalesMap, SalesScene } from "@/lib/maps/sales-map";

/** True once the element is close to the screen, so a map further down the page loads only when it's needed. */
export function useNearView(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(() => typeof window !== "undefined" && typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || !ref.current) return;
    const watcher = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setNear(true); }, { rootMargin: "400px" });
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [near, ref]);
  return near;
}

interface Live<Scene> { show(scene: Scene): void | Promise<void>; remove(): void }

/** Keeps one live map open for as long as the component is, and hands it each new scene. */
function useLiveMap<Scene>(scene: Scene, make: () => Promise<Live<Scene>>): boolean {
  const [failed, setFailed] = useState(false);
  const latest = useRef(scene);
  const live = useRef<Live<Scene> | null>(null);
  const start = useRef(make);
  const show = useCallback((map: Live<Scene>, next: Scene) => { Promise.resolve(map.show(next)).catch((error: unknown) => { console.error("The map could not be drawn", error); setFailed(true); }); }, []);
  useEffect(() => {
    let gone = false;
    start.current().then((map) => {
      if (gone) { map.remove(); return; }
      live.current = map;
      show(map, latest.current);
    }).catch((error: unknown) => { if (!gone) { console.error("The map could not be loaded", error); setFailed(true); } });
    return () => { gone = true; live.current?.remove(); live.current = null; };
  }, [show]);
  useEffect(() => {
    latest.current = scene;
    if (live.current) show(live.current, scene);
  }, [scene, show]);
  return failed;
}

function MapFailed() {
  return <p className="nh-map-gone">This map could not be shown. Reload the page, or try another browser.</p>;
}

/** A callback the map can keep, that always runs the newest version. */
function useLatest<Args extends unknown[]>(act: (...args: Args) => void) {
  const latest = useRef(act);
  useEffect(() => { latest.current = act; });
  return useRef((...args: Args) => latest.current(...args));
}

export function StreetMap({ picture, onPin, hidden = false }: { picture: Picture; onPin?: (index: number) => void; hidden?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const pin = useLatest((index: number) => onPin?.(index));
  const failed = useLiveMap(picture, async () => {
    const { FlatMap: Live } = await import("@/lib/maps/flat-map");
    return new Live(host.current!, pin.current) satisfies FlatMap;
  });
  return <div className="nh-map-layer" style={hidden ? { visibility: "hidden" } : undefined}>{failed ? <MapFailed /> : <div ref={host} className="nh-map-layer" />}</div>;
}

export function SalesMapView({ scene, onPick }: { scene: SalesScene; onPick: (index: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  const pick = useLatest(onPick);
  const failed = useLiveMap(scene, async () => {
    const { SalesMap: Live } = await import("@/lib/maps/sales-map");
    return new Live(host.current!, tags.current!, pick.current) satisfies SalesMap;
  });
  return <div className="nh-map-layer">{failed ? <MapFailed /> : <><div ref={host} className="nh-map-layer" /><div ref={tags} className="nh-map-tags" /></>}</div>;
}

export function RailMapView({ scene, onPick }: { scene: RailScene; onPick: (station: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const pick = useLatest(onPick);
  const failed = useLiveMap(scene, async () => {
    const { RailMap: Live } = await import("@/lib/maps/rail-map");
    return new Live(host.current!, pick.current) satisfies RailMap;
  });
  return failed ? <MapFailed /> : <div ref={host} className="nh-map-layer nh-rail" />;
}
