"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { Cord, Grandma, Louvre, Pole, Shine, VoidDeck, type ShirtTone } from "@/components/laundry/drawings";
import { flatName } from "@/lib/flat-name";
import { glide } from "@/lib/glide";
import { tonesFor } from "@/lib/percentile-labels";

/** One flat in the drawing. `head` is what stands under its name: the price, on the comparison page. */
export interface Block { id: string; name: string; type?: string; head: ReactNode }

/** One measure, drawn as a floor of every block. */
export interface Floor {
  key: string;
  label: string;
  /** The section further down the page that explains this measure. */
  section?: string;
  /** The priority this measure belongs to, if it has one. */
  priority?: string;
  /** 0, 1 or 2 when the buyer picked it, otherwise -1. */
  rank: number;
  text: string[];
  note: ReactNode[];
  /** 0 to 100, or null when there is nothing to hang out. */
  score: Array<number | null>;
  values: Array<number | null>;
  higherIsBetter: boolean;
}

/** Green is the best flat on a line, red the weakest, and grey anything in between or not known. */
export const floorTones = (floor: Pick<Floor, "values" | "higherIsBetter">): Array<Exclude<ShirtTone, "fresh">> =>
  tonesFor(floor.values, floor.higherIsBetter).map((tone) => (tone === "better" ? "better" : tone === "worse" ? "weaker" : "even"));

const SAID = { better: "Best: ", weaker: "Weakest: ", even: "" };

export const Rank = ({ rank }: { rank: number }) => (rank < 0 ? null : <span className="ld-rank"><span className="sr-only">Priority </span>{rank + 1}</span>);

/** The classes that set how much room each block gets. */
export const estateClass = (count: number, compact = false) =>
  `ld-estate is-right${count > 2 ? ` is-many is-${Math.min(4, count)}${count > 4 ? " is-5" : ""}` : ""}${compact ? " is-compact" : ""}`;

export const SHIRT_WORDS = <><b>Each laundry shirt is 1 point out of 10.</b> More shirts, better score. Ten is the best!</>;

/** The name looks like plain text, but a click anywhere on the line goes to its section. */
function FloorName({ floor }: { floor: Floor }) {
  const section = floor.section;
  if (!section) return <>{floor.label}</>;
  return <a href={`#${section}`} className="ld-go" onClick={(event) => { if (event.metaKey || event.ctrlKey) return; event.preventDefault(); glide(section); }}>{floor.label}</a>;
}

/** On a phone, the block numbers stay under the header once the blocks have scrolled away. */
function NumberStrip({ blocks }: { blocks: Block[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const check = () => {
      const estate = ref.current?.parentElement;
      const roofs = estate?.querySelector(".ld-roofs");
      if (estate && roofs) setShown(roofs.getBoundingClientRect().bottom < 70 && estate.getBoundingClientRect().bottom > 160);
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, []);
  return <div className={`ld-strip${shown ? " is-on" : ""}`} ref={ref} aria-hidden="true"><div>{blocks.map((block, i) => { const name = flatName(block.name); return <b key={block.id} className={`ld-b${i}`}>{name.number || i + 1}</b>; })}</div></div>;
}

/**
 * The flats as HDB blocks, one floor for each measure, with the scores hung out as washing.
 * `best` is the winning block, or -1 when it's too close to call.
 */
export function LaundryBlocks({ blocks, floors, best, compact = false }: { blocks: Block[]; floors: Floor[]; best: number; compact?: boolean }) {
  const many = blocks.length > 2;
  // With three or more flats there's no room to say the same note on every block, so it goes under the name.
  const shared = (floor: Floor) => (many && typeof floor.note[0] === "string" && floor.note.every((note) => note === floor.note[0]) ? floor.note[0] : null);
  return (
    <div className={estateClass(blocks.length, compact)} style={{ "--n": blocks.length } as CSSProperties}>
      <div className="ld-floor ld-roofs">
        <span className="ld-lab" />
        {blocks.map((block, i) => {
          const name = flatName(block.name);
          return (
            <div key={block.id} className={`ld-roof ld-b${i}`}>
              {best === i && <b className="ld-sign">Best match</b>}
              <div className="ld-face">
                <strong>{name.number || i + 1}</strong>
                <span><b>{name.street}</b>{block.type}</span>
                {block.head}
                {best === i && <>
                  {!compact && <><p className="ld-say" style={{ "--i": i } as CSSProperties}>{SHIRT_WORDS}</p><i className="ld-tail" aria-hidden="true" /></>}
                  <Grandma />
                  <Shine high={many || compact} />
                </>}
              </div>
            </div>
          );
        })}
      </div>
      <NumberStrip blocks={blocks} />
      {floors.map((floor) => {
        const once = shared(floor);
        const tones = floorTones(floor);
        return (
          <div key={floor.key} className={`ld-floor${floor.rank >= 0 ? " is-picked" : ""}`}>
            <div className="ld-lab"><Rank rank={floor.rank} /><span><FloorName floor={floor} />{once && <small>{once}</small>}</span></div>
            {blocks.map((block, i) => {
              const score = floor.score[i];
              return (
                <div key={block.id} className={`ld-wall ld-b${i} on-${tones[i]}`}>
                  <div className="ld-facade">
                    <p><span className="sr-only">{flatName(block.name).short}. {SAID[tones[i]]}</span><b>{floor.text[i]}</b>{!once && floor.note[i] && <small>{floor.note[i]}</small>}</p>
                    <Louvre />
                    {score !== null && <div className="ld-inside"><Cord score={score} tone={tones[i]} /></div>}
                  </div>
                  <div className="ld-out">{score !== null && <Pole score={score} tone={tones[i]} len={!many ? 254 : blocks.length > 3 ? 170 : 200} />}</div>
                </div>
              );
            })}
          </div>
        );
      })}
      <VoidDeck flats={blocks.map((block) => block.id)} />
    </div>
  );
}
