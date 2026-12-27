"use client";

import { useEffect, useState } from "react";

export type Measure = {
  id: string;
  title: string;
  how: string;
  example: string;
  better: string;
  image: string;
  width: number;
  height: number;
};

/** One button per measure, named as on the comparison page, with its rule and a real map beside it. */
export function MeasureTabs({ measures, flat }: { measures: Measure[]; flat: string }) {
  const [active, setActive] = useState(measures[0].id);
  const measure = measures.find(({ id }) => id === active) ?? measures[0];
  return (
    <div className="nh-hc-measures">
      <div className="nh-hc-tabs" role="group" aria-label="Measures">
        {measures.map(({ id, title }) => (
          <button key={id} type="button" aria-pressed={id === measure.id} onClick={() => setActive(id)}>{title}</button>
        ))}
      </div>
      <div className="nh-hc-split">
        <div aria-live="polite">
          <h3>{measure.title}</h3>
          <p>{measure.how}</p>
          <p className="nh-hc-example">{measure.example}</p>
          <p className="nh-hc-fine">{measure.better}</p>
        </div>
        <figure>
          <img key={measure.id} src={`/how-we-compare/${measure.image}.webp`} alt={`Map from the comparison page for ${flat}: ${measure.title}`} width={measure.width} height={measure.height} loading="lazy" />
        </figure>
      </div>
    </div>
  );
}

/** The page's side list, which marks the section being read. */
export function SectionNav({ sections }: { sections: Array<{ id: string; label: string }> }) {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const passed = sections.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < 170);
      setCurrent(passed.at(-1)?.id ?? null);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [sections]);
  return (
    <nav className="nh-hc-nav" aria-label="On this page">
      {sections.map(({ id, label }) => <a key={id} href={`#${id}`} aria-current={id === current ? "location" : undefined}>{label}</a>)}
    </nav>
  );
}
