"use client";

export type WorkflowStep = "profile" | "listings" | "compare";

export type WorkflowStepperProps = {
  current: WorkflowStep;
  /** The line under each step's name. */
  notes: Record<WorkflowStep, string>;
  done: Record<WorkflowStep, boolean>;
  /** Steps that can't be opened yet. */
  locked?: Partial<Record<WorkflowStep, boolean>>;
  /** Left out in the walkthrough, which moves between the steps itself. */
  onGo?: (step: WorkflowStep) => void;
};

const STEPS: Array<{ key: WorkflowStep; label: string }> = [
  { key: "profile", label: "Your priorities" },
  { key: "listings", label: "Your flats" },
  { key: "compare", label: "Comparison" },
];

/** The three steps in a bar under the logo. Any finished step can be opened from any page. */
export function WorkflowStepper({ current, notes, done, locked = {}, onGo }: WorkflowStepperProps) {
  return (
    <nav aria-label="Steps" className="nh-steps-bar">
      <ol>
        {STEPS.map(({ key, label }, index) => {
          const isCurrent = key === current;
          const ticked = done[key] && !isCurrent;
          return (
            <li key={key}>
              <button type="button" className={ticked ? "is-done" : undefined} aria-current={isCurrent ? "step" : undefined} disabled={!isCurrent && (!onGo || locked[key])} onClick={() => { if (!isCurrent) onGo?.(key); }}>
                <i aria-hidden="true">{ticked ? "✓" : index + 1}</i>
                <span><b>{label}</b><small>{notes[key]}</small></span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const many = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The bar's lines, ticks and locks for a comparison. */
export function stepperState({ priorities, trips, flats, fresh, ready, checking }: { priorities: number; trips: number; flats: number; fresh: number; ready: number; checking: boolean }) {
  return {
    notes: {
      profile: priorities ? `${priorities} picked${trips ? `, ${many(trips, "trip")}` : ""}` : "Pick at least one",
      listings: `${flats} added`,
      compare: checking ? "Checking now" : ready < 2 ? "Not yet" : fresh ? `${fresh} new to check` : "Ready",
    },
    done: { profile: priorities > 0, listings: flats >= 2, compare: ready >= 2 && !checking },
    locked: { listings: !priorities, compare: !priorities || (ready < 2 && !checking) },
  };
}
