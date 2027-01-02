"use client";

import { useEffect, useRef, useState } from "react";

import { floorTones, type Block, type Floor } from "@/components/laundry/blocks";
import { flatName } from "@/lib/flat-name";

export interface PriorityChoice {
  chosen: string[];
  /** Every priority on offer, in order. */
  all: string[];
  names: Record<string, string>;
  /** Left out when the flats can't be ranked again here. */
  onPick?: (priorities: string[]) => void;
}

type Result = { tone: "won" | "lost" | "even"; winner: number; text: string };

/** Who wins one priority, and what that means for the best match. */
export function priorityResult(floor: Floor | undefined, blocks: Block[], best: number): Result {
  // A flat without a result could still be the better one, so make no claim.
  if (!floor || floor.values.some((value) => value === null)) return { tone: "even", winner: -1, text: "Some results are missing" };
  const winners = floorTones(floor).flatMap((tone, i) => (tone === "better" ? [i] : []));
  if (winners.length !== 1) return { tone: "even", winner: -1, text: "No clear winner" };
  const winner = winners[0];
  const name = flatName(blocks[winner].name).short;
  if (best < 0) return { tone: "even", winner, text: `${name} wins` };
  return winner === best ? { tone: "won", winner, text: `${name} wins` } : { tone: "lost", winner, text: `Loses to ${name}` };
}

const Mark = ({ tone }: { tone: Result["tone"] }) => (tone === "even" ? null : <svg className="ld-sig" viewBox="0 0 20 20" aria-hidden="true"><path d={tone === "won" ? "M4 10.5l4 4L16 6" : "M5.5 5.5l9 9M14.5 5.5l-9 9"} /></svg>);

/** The one place to change the priorities. Nothing moves until "Use these". */
function Editor({ choice, onPick, onDone }: { choice: PriorityChoice; onPick: (priorities: string[]) => void; onDone: () => void }) {
  const [draft, setDraft] = useState(choice.chosen);
  const box = useRef<HTMLDivElement>(null);
  const full = draft.length >= 3;
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="ld-edit" ref={box} tabIndex={-1} role="group" aria-label="Change your priorities" onKeyDown={(event) => { if (event.key === "Escape") onDone(); }}>
      <div className="ld-edit-head">
        <b>Pick three, most important first</b>
        <button type="button" className="ld-text" disabled={!draft.length} onClick={() => { setDraft([]); box.current?.focus({ preventScroll: true }); }}>Clear all</button>
      </div>
      <div className="ld-edit-list">
        {choice.all.map((value) => {
          const rank = draft.indexOf(value);
          const on = rank >= 0;
          return (
            <button key={value} type="button" aria-pressed={on} disabled={!on && full} onClick={() => setDraft(on ? draft.filter((item) => item !== value) : [...draft, value])}>
              <span className={`ld-dot${on ? " is-on" : ""}`}>{on ? rank + 1 : ""}</span>{choice.names[value]}
            </button>
          );
        })}
      </div>
      <p aria-live="polite">{full ? "Three picked. Tap one to take it off and choose another." : `${draft.length} of 3 picked.`}</p>
      <div className="ld-edit-foot">
        <button type="button" className="ld-use" disabled={!draft.length} onClick={() => { onPick(draft); onDone(); }}>Use these</button>
        <button type="button" className="ld-text" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** A card for each priority that says which flat wins it, and the button that changes them. */
export function PriorityResults({ choice, blocks, floors, best }: { choice: PriorityChoice; blocks: Block[]; floors: Floor[]; best: number }) {
  const [editing, setEditing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const done = () => { setEditing(false); window.setTimeout(() => button.current?.focus({ preventScroll: true })); };
  return (
    <div className="ld-prio" data-demo-id="comparison-priorities">
      <div className="ld-prio-top">
        <p>{best < 0 || !choice.chosen.length ? "Your priorities" : `How ${flatName(blocks[best].name).short} does on your priorities`}</p>
        {choice.onPick && <button type="button" ref={button} className="ld-change" aria-expanded={editing} onClick={() => setEditing(!editing)}>{choice.chosen.length ? "Change priorities" : "Pick priorities"}</button>}
      </div>
      {editing && choice.onPick ? <Editor choice={choice} onPick={choice.onPick} onDone={done} /> : choice.chosen.length > 0 && (
        <ol className="ld-results">
          {choice.chosen.map((value, rank) => {
            const result = priorityResult(floors.find((floor) => floor.priority === value), blocks, best);
            return (
              <li key={value} className={`is-${result.tone}`}>
                <span className="ld-rank">{rank + 1}</span>
                <span><b>{choice.names[value]}</b><small><Mark tone={result.tone} />{result.text}</small></span>
                {result.winner >= 0 && <span className={`ld-mini ld-b${result.winner}`} aria-hidden="true"><b>{flatName(blocks[result.winner].name).number || result.winner + 1}</b></span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
