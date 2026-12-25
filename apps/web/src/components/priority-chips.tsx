"use client";

export type PriorityChipOption = {
  value: string;
  label: string;
  description: string;
  demoId?: string;
};

type PriorityChipsProps = {
  priorities: string[];
  options: readonly PriorityChipOption[];
  onChange: (priorities: string[]) => void;
  maxPriorities?: number;
  size?: "default" | "small";
};

/**
 * Every priority as a chip. Tapping adds it to the end of the order, and the
 * chip shows its rank; tapping a picked chip removes it and the rest move up.
 * Each picked priority gets a line saying what it looks at.
 */
export function PriorityChips({ priorities, options, onChange, maxPriorities = 3, size = "default" }: PriorityChipsProps) {
  const full = priorities.length >= maxPriorities;
  function toggle(value: string) {
    if (priorities.includes(value)) onChange(priorities.filter((item) => item !== value));
    else if (!full) onChange([...priorities, value]);
  }
  return (
    <div>
      <ul className={`nh-chip-list ${size === "small" ? "nh-chip-list-small" : ""}`} aria-label="Priorities">
        {options.map((option) => {
          const rank = priorities.indexOf(option.value);
          const picked = rank >= 0;
          return (
            <li key={option.value}>
              <button
                type="button"
                className="nh-chip"
                aria-pressed={picked}
                aria-label={picked ? `${option.label}, priority ${rank + 1}. Tap to remove.` : option.label}
                title={option.description}
                disabled={!picked && full}
                data-demo-id={option.demoId}
                onClick={() => toggle(option.value)}
              >
                <span className="nh-chip-badge" aria-hidden="true">{picked ? rank + 1 : "+"}</span>
                {option.label}
              </button>
            </li>
          );
        })}
      </ul>
      {size === "default" && priorities.length > 0 && (
        <ol className="nh-chip-notes" aria-label="What your priorities mean">
          {priorities.map((value, index) => {
            const option = options.find((item) => item.value === value);
            return option && (
              <li key={value}>
                <span className="nh-chip-notes-rank" aria-hidden="true">{index + 1}</span>
                <span><strong>{option.label}</strong> – {option.description}</span>
              </li>
            );
          })}
        </ol>
      )}
      {size === "default" && (
        <p className="mt-2 text-sm text-slate-600" aria-live="polite">
          {priorities.length} of {maxPriorities} picked{priorities.length ? " · tap again to remove" : ""}
        </p>
      )}
    </div>
  );
}
