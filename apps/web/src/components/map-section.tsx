"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";

import { BlockIcons, type Tone } from "@/components/result-cards";
import { toneClass, topBottomLabel } from "@/lib/percentile-labels";
import { starPath } from "@/lib/star";

/** As wide as .nh-mp-tip, so it stays inside the section. */
const TIP_WIDTH = 440;

export interface MapFlat { id: string; name: string; address: string }

/** Which flat every section has open. */
export interface OpenFlat { open: number; onOpen: (index: number) => void }


/** The homepage's shorter version of a section: its own intro, fewer measures if named, and the map without the full list. */
export interface ShortSection { intro: string; measures?: string[] }
/** Set around the sections on the homepage, by section id. */
export const ShortSections = createContext<Record<string, ShortSection>>({});
const Short = createContext<ShortSection | null>(null);

/** The item tapped in a list or on a map. It is dropped when `about` (the flat and measure shown) changes. */
export function usePick<T>(about: string): [T | null, (item: T) => void] {
  const [state, setState] = useState<{ about: string; item: T | null }>({ about, item: null });
  const picked = state.about === about ? state.item : null;
  return [picked, (item) => setState({ about, item: item === picked ? null : item })];
}

/** One card a flat, side by side. Pressing one opens that flat below, in every section. */
export function FlatCards({ flats, open, onOpen, card }: OpenFlat & { flats: MapFlat[]; card: (index: number) => { value: ReactNode; tone: Tone; below?: ReactNode } }) {
  return (
    <div className="nh-mp-cards" role="group" aria-label="Choose a flat to see on the map" style={{ "--flats": flats.length } as CSSProperties}>
      {flats.map((flat, index) => {
        const { value, tone, below } = card(index);
        return (
          <button key={flat.id} type="button" className="nh-mp-card" aria-pressed={index === open} onClick={() => onOpen(index)}>
            <span className="nh-mp-who">{flat.name}</span>
            <strong className={toneClass(tone)}>{typeof value === "string" && !/\d/.test(value) ? <span className="nh-mp-words">{value}</span> : value}</strong>
            {below}
          </button>
        );
      })}
    </div>
  );
}

export function RankBelow({ pct, tone }: { pct: number | null; tone: Tone }) {
  return (
    <>
      <BlockIcons betterThanPct={pct} tone={tone} />
      <small>{pct === null ? "Not ranked" : `${topBottomLabel(pct)} of HDB blocks`}</small>
    </>
  );
}

/** The measures to choose from. One with `info` has an "i": hovering over it, or tapping the "i", explains the measure. */
export function MeasureButtons<K extends string>({ label, options, value, onChange }: { label: string; options: Array<{ key: K; text: string; icon?: ReactNode; className?: string; info?: ReactNode }>; value: K; onChange: (key: K) => void }) {
  const measures = useContext(Short)?.measures;
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ key: K; left: number; top: number; tapped: boolean } | null>(null);
  const open = options.find((option) => option.key === tip?.key);
  const show = (key: K, item: HTMLElement, tapped: boolean) => {
    const [around, at] = [box.current!.getBoundingClientRect(), item.getBoundingClientRect()];
    setTip({ key, tapped, left: Math.max(0, Math.min(at.left - around.left, around.width - TIP_WIDTH)), top: at.bottom - around.top });
  };
  const itemOf = (event: { currentTarget: HTMLElement }) => event.currentTarget.closest<HTMLElement>(".nh-mp-measure")!;
  useEffect(() => {
    if (!tip) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setTip(null); };
    const onDown = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setTip(null); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [tip]);
  return (
    <div ref={box} className="nh-mp-measures-box" onPointerLeave={(event) => { if (event.pointerType === "mouse") setTip(null); }}>
      <div className="nh-mp-measures" role="group" aria-label={label} onScroll={() => setTip(null)}>
        {options.filter((option) => !measures || measures.includes(option.key)).map((option) => {
          const button = <button key={option.key} type="button" className={option.className} aria-pressed={option.key === value} onClick={() => onChange(option.key)}>{option.icon}{option.text}</button>;
          if (!option.info) return <span key={option.key} className="nh-mp-measure" onPointerEnter={(event) => { if (event.pointerType === "mouse") setTip(null); }}>{button}</span>;
          return (
            <span key={option.key} className="nh-mp-measure has-info" onPointerEnter={(event) => { if (event.pointerType === "mouse") show(option.key, itemOf(event), false); }}>
              {button}
              <button type="button" className="nh-mp-info" aria-label={`How we choose: ${option.text}`} aria-expanded={tip?.key === option.key} aria-describedby={tip?.key === option.key ? id : undefined} onClick={(event) => (tip?.key === option.key && tip.tapped ? setTip(null) : show(option.key, itemOf(event), true))}><i aria-hidden="true">i</i></button>
            </span>
          );
        })}
      </div>
      {tip && open?.info && <div id={id} role="tooltip" className="nh-mp-tip" style={{ left: tip.left, top: tip.top }}>{open.info}</div>}
    </div>
  );
}

/** The full list for the open flat on the left, one map on the right. Without a list, the map takes the full width. */
export function ListAndMap({ list, map, caption }: { list?: { title?: string; body: ReactNode } | null; map: ReactNode; caption: ReactNode }) {
  const short = useContext(Short);
  return (
    <div className={list && !short ? "nh-mp-split" : "nh-mp-split is-wide"}>
      <div className="nh-mp-side">
        <div className="nh-mp-stage">{map}</div>
        <p className="nh-mp-caption" aria-live="polite">{caption}</p>
      </div>
      {list && !short && <div className="nh-mp-list">{list.title && <h4>{list.title}</h4>}{list.body}</div>}
    </div>
  );
}

/** The buyer's own choice, as on the map. */
export const Star = ({ colour, children }: { colour: string; children?: ReactNode }) => (
  <svg className={children ? "nh-mp-star" : "nh-mp-star is-key"} viewBox="-20 -20 40 40" aria-hidden="true"><path d={starPath(19)} fill={colour} />{children && <text y="6" textAnchor="middle">{children}</text>}</svg>
);

/** One line of a list. With `onPick` it is a button that shows the item on the map. */
export function Item({ mark, star, colour, title, note, value, valueNote, below, on, own, onPick }: {
  mark?: ReactNode; star?: boolean; colour?: string; title: ReactNode; note?: ReactNode; value?: ReactNode; valueNote?: ReactNode; below?: ReactNode; on?: boolean; own?: boolean; onPick?: () => void;
}) {
  const inside = (
    <>
      {star ? <Star colour={colour ?? "var(--pine)"}>{mark}</Star> : <span className="nh-mp-mark" style={{ background: colour ?? "var(--pine)" }} aria-hidden="true">{mark}</span>}
      <span><b>{title}</b>{note && <small>{note}</small>}</span>
      <span className="nh-mp-right"><b>{value}</b>{valueNote && <small>{valueNote}</small>}</span>
      {below}
    </>
  );
  if (!onPick) return <li className={own ? "nh-mp-item is-own" : "nh-mp-item"}>{inside}</li>;
  return <li><button type="button" className="nh-mp-item" aria-pressed={Boolean(on)} onClick={onPick}>{inside}</button></li>;
}

/** Buses, each as a bus icon with its number. With `then`, they are taken one after the other. */
export const BusNumbers = ({ buses, label = "Buses at this stop", then = false }: { buses: string[]; label?: string; then?: boolean }) => (
  <span className="nh-mp-buses" role="list" aria-label={label}>
    {buses.map((bus, index) => (
      <span key={bus} role="listitem" data-then={then && index > 0 ? "" : undefined}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 1.5h9A1.5 1.5 0 0 1 14 3v9.5h-1V14h-2v-1.5H5V14H3v-1.5H2V3a1.5 1.5 0 0 1 1.5-1.5ZM3.6 4v4h8.8V4ZM4 9.6v1.3h1.8V9.6Zm6.2 0v1.3H12V9.6Z" fill="currentColor" fillRule="evenodd" /></svg>
        {bus}
      </span>
    ))}
  </span>
);

export const Key = ({ colour }: { colour: string }) => <i className="nh-mp-key" style={{ background: colour }} aria-hidden="true" />;

export function MapWaiting({ query, found }: { query: { isError: boolean; isPending: boolean; refetch: () => void }; found: boolean }) {
  if (query.isError) return <p className="nh-map-gone" role="alert"><span>The map could not be loaded. <button type="button" onClick={() => query.refetch()}>Try again</button></span></p>;
  if (query.isPending) return <p className="nh-map-gone" role="status">Loading the map…</p>;
  return found ? null : <p className="nh-map-gone">We couldn&apos;t find this block, so its map can&apos;t be shown.</p>;
}

export function SectionShell({ id, demoId, title, intro, children, sectionRef }: { id: string; demoId: string; title: string; intro: ReactNode; children: ReactNode; sectionRef: RefObject<HTMLElement | null> }) {
  const short = useContext(ShortSections)[id] ?? null;
  return (
    <section id={id} ref={sectionRef} data-demo-id={demoId} className={`nh-card nh-rc-card${short ? " is-short" : ""}`} aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="nh-rc-title">{title}</h3>
      <p className="nh-rc-intro">{short ? short.intro : intro}</p>
      <Short.Provider value={short}>{children}</Short.Provider>
    </section>
  );
}
