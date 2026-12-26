"use client";

import { useState, type CSSProperties, type ReactNode, type RefObject } from "react";

import { BlockIcons, type Tone } from "@/components/result-cards";
import { topBottomLabel } from "@/lib/percentile-labels";

export interface MapFlat { id: string; name: string; address: string }

/** Which flat every section has open. */
export interface OpenFlat { open: number; onOpen: (index: number) => void }

const toneClass = (tone: Tone) => (tone === "better" ? "nh-rc-better" : tone === "worse" ? "nh-rc-worse" : "");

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
            <strong className={toneClass(tone)}>{value}</strong>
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

export function MeasureButtons<K extends string>({ label, options, value, onChange }: { label: string; options: Array<{ key: K; text: string; icon?: ReactNode; className?: string }>; value: K; onChange: (key: K) => void }) {
  return (
    <div className="nh-mp-measures" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.key} type="button" className={option.className} aria-pressed={option.key === value} onClick={() => onChange(option.key)}>{option.icon}{option.text}</button>
      ))}
    </div>
  );
}

/** The full list for the open flat on the left, one map on the right. Without a list, the map takes the full width. */
export function ListAndMap({ list, map, caption }: { list?: { title: string; body: ReactNode } | null; map: ReactNode; caption: ReactNode }) {
  return (
    <div className={list ? "nh-mp-split" : "nh-mp-split is-wide"}>
      <div className="nh-mp-side">
        <div className="nh-mp-stage">{map}</div>
        <p className="nh-mp-caption" aria-live="polite">{caption}</p>
      </div>
      {list && <div className="nh-mp-list"><h4>{list.title}</h4>{list.body}</div>}
    </div>
  );
}

/** One line of a list. With `onPick` it is a button that shows the item on the map. */
export function Item({ mark, colour, title, note, value, valueNote, on, own, onPick }: {
  mark?: ReactNode; colour?: string; title: ReactNode; note?: ReactNode; value?: ReactNode; valueNote?: ReactNode; on?: boolean; own?: boolean; onPick?: () => void;
}) {
  const inside = (
    <>
      <span className="nh-mp-mark" style={{ background: colour ?? "var(--pine)" }} aria-hidden="true">{mark}</span>
      <span><b>{title}</b>{note && <small>{note}</small>}</span>
      <span className="nh-mp-right"><b>{value}</b>{valueNote && <small>{valueNote}</small>}</span>
    </>
  );
  if (!onPick) return <li className={own ? "nh-mp-item is-own" : "nh-mp-item"}>{inside}</li>;
  return <li><button type="button" className="nh-mp-item" aria-pressed={Boolean(on)} onClick={onPick}>{inside}</button></li>;
}

export const Key = ({ colour }: { colour: string }) => <i className="nh-mp-key" style={{ background: colour }} aria-hidden="true" />;

export function MapWaiting({ query, found }: { query: { isError: boolean; isPending: boolean; refetch: () => void }; found: boolean }) {
  if (query.isError) return <p className="nh-map-gone" role="alert"><span>The map could not be loaded. <button type="button" onClick={() => query.refetch()}>Try again</button></span></p>;
  if (query.isPending) return <p className="nh-map-gone" role="status">Loading the map…</p>;
  return found ? null : <p className="nh-map-gone">We couldn&apos;t find this block, so its map can&apos;t be shown.</p>;
}

export function SectionShell({ id, demoId, title, intro, children, sectionRef }: { id: string; demoId: string; title: string; intro: ReactNode; children: ReactNode; sectionRef: RefObject<HTMLElement | null> }) {
  return (
    <section id={id} ref={sectionRef} data-demo-id={demoId} className="nh-card nh-rc-card" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className="nh-rc-title">{title}</h3>
      <p className="nh-rc-intro">{intro}</p>
      {children}
    </section>
  );
}

/** "50, 55 and 58" */
export const listed = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
