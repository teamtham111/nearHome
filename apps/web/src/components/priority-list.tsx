"use client";

import { Pole } from "@/components/laundry/drawings";
import { PRIORITY_WEIGHTS_BY_RANK } from "@/lib/methodology-scoring";

export type PriorityOption = {
  value: string;
  label: string;
  description: string;
  demoId?: string;
};

const MAX = PRIORITY_WEIGHTS_BY_RANK.length;

/**
 * Every priority on one list. Tapping adds it to the end of the order; tapping a picked one takes it
 * off and the rest move up. A picked one hangs out washing for how much it counts.
 */
export function PriorityList({ priorities, options, onChange }: { priorities: string[]; options: readonly PriorityOption[]; onChange: (priorities: string[]) => void }) {
  const full = priorities.length >= MAX;
  return (
    <div className="ld-picks">
      <ul aria-label="Priorities">
        {options.map((option) => {
          const rank = priorities.indexOf(option.value);
          const on = rank >= 0;
          const weight = on ? Math.round(PRIORITY_WEIGHTS_BY_RANK[rank] * 100) : 0;
          return (
            <li key={option.value}>
              <button
                type="button"
                aria-pressed={on}
                aria-label={on ? `${option.label}, priority ${rank + 1}, counts ${weight}%. Tap to remove.` : `${option.label}. ${option.description}`}
                disabled={!on && full}
                data-demo-id={option.demoId}
                onClick={() => onChange(on ? priorities.filter((item) => item !== option.value) : [...priorities, option.value])}
              >
                <span className="ld-dot">{on ? rank + 1 : ""}</span>
                <span className="ld-pick-text"><b>{option.label}</b><small>{option.description}</small></span>
                {on && <span className="ld-pick-pole" aria-hidden="true"><em>{weight}%</em><Pole score={weight * 2} tone="fresh" len={200} /></span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p aria-live="polite">{priorities.length} of {MAX} picked{full ? ". Tap one again to take it off." : ""}</p>
    </div>
  );
}
