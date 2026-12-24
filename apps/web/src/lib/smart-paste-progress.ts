export type ProgressStage = {
  label: string;
  startMs: number;
  endMs: number;
  startPercent: number;
  endPercent: number;
};

/** Stages mirror the backend pipeline: prepare → LLM extract → validate. */
export const PROGRESS_STAGES: ProgressStage[] = [
  {
    label: "Preparing content…",
    startMs: 0,
    endMs: 1_500,
    startPercent: 0,
    endPercent: 18,
  },
  {
    label: "Extracting property information…",
    startMs: 1_500,
    endMs: 22_000,
    startPercent: 18,
    endPercent: 88,
  },
  {
    label: "Validating extracted fields…",
    startMs: 22_000,
    endMs: Number.POSITIVE_INFINITY,
    startPercent: 88,
    endPercent: 94,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function interpolateStage(elapsedMs: number, stage: ProgressStage): number {
  if (elapsedMs <= stage.startMs) return stage.startPercent;
  if (Number.isFinite(stage.endMs) && elapsedMs >= stage.endMs) return stage.endPercent;

  if (!Number.isFinite(stage.endMs)) {
    const overshootMs = elapsedMs - stage.startMs;
    const approachSpanMs = 20_000;
    const ratio = 1 - Math.exp(-overshootMs / approachSpanMs);
    return stage.startPercent + (stage.endPercent - stage.startPercent) * ratio;
  }

  const span = stage.endMs - stage.startMs;
  if (span <= 0) return stage.endPercent;

  const ratio = (elapsedMs - stage.startMs) / span;
  return stage.startPercent + (stage.endPercent - stage.startPercent) * ratio;
}

export function getSmartPasteProgress(
  elapsedMs: number,
  pending: boolean,
): { percent: number; label: string } {
  const stages = PROGRESS_STAGES;
  const activeStage =
    stages.find((stage) => elapsedMs >= stage.startMs && elapsedMs < stage.endMs) ??
    stages[stages.length - 1];
  const percentCap = pending ? 94 : 100;
  const percent = clamp(interpolateStage(elapsedMs, activeStage), 0, percentCap);

  return { percent, label: activeStage.label };
}
