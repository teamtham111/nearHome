import { DEMO_STEPS } from "./script";
import { buildDemoFixtureState } from "./fixtures";
import { demoListingClipboardText } from "./listings";

export const PRIORITY_STEPS: Record<string, { option: string; selection: string[] }> = {
  "priority-1": { option: "priority-option-affordability", selection: ["AFFORDABILITY"] },
  "priority-2": { option: "priority-option-space", selection: ["AFFORDABILITY", "SPACE"] },
  "priority-3": { option: "priority-option-transport", selection: ["AFFORDABILITY", "SPACE", "PUBLIC_TRANSPORT"] },
};

export const DEMO_WORK_LOCATION = {
  label: "Work", place_id: "demo-place", description: "Raffles Place, Singapore", main_text: "Raffles Place",
  formatted_address: "Raffles Place, Singapore", latitude: 1.284, longitude: 103.852,
  usual_day_type: "WEEKDAY", departure_time_local: "08:00:00", transport_mode: "PUBLIC_TRANSPORT",
};

const stepValue = (id: string) => DEMO_STEPS.find((step) => step.id === id)?.value ?? "";
export const DEMO_SCHOOL = stepValue("school-search");

export type DemoStepState = {
  /** The interactive demo fixture state (localStorage), or null for none. */
  fixtures: string | null;
  /** The walkthrough's form values (localStorage), or null for none. */
  form: Record<string, unknown> | null;
  /** The copied listing text (sessionStorage), or null for none. */
  clipboard: string | null;
};

/**
 * Everything the walkthrough has filled in by the start of a step, as if every
 * earlier step had played. Jumping to a step applies this directly.
 */
export function demoStateForStep(index: number, now = Date.now()): DemoStepState {
  const done = new Set(DEMO_STEPS.slice(0, Math.max(0, index)).map((step) => step.id));
  const form: Record<string, unknown> = {};
  if (done.has("budget")) form.max_budget = Number(stepValue("budget"));
  if (done.has("transport")) form.main_transport_mode = "BOTH";
  const lastPriority = ["priority-3", "priority-2", "priority-1"].find((id) => done.has(id));
  if (lastPriority) form.priorities = PRIORITY_STEPS[lastPriority].selection;
  if (done.has("destination")) form.important_location = DEMO_WORK_LOCATION;
  if (done.has("schools")) form.schools_matter = true;
  if (done.has("school-search")) form.named_schools = [DEMO_SCHOOL];

  // The body the session page sends when "Save your preferences" is clicked.
  const buyerProfile = done.has("save-profile") ? {
    max_budget: form.max_budget,
    main_transport_mode: form.main_transport_mode,
    priorities: ((form.priorities as string[] | undefined) ?? []).map((priority_type) => ({ priority_type })),
    important_locations: done.has("destination") ? [{
      label: DEMO_WORK_LOCATION.label, place_id: DEMO_WORK_LOCATION.place_id, formatted_address: DEMO_WORK_LOCATION.formatted_address,
      latitude: DEMO_WORK_LOCATION.latitude, longitude: DEMO_WORK_LOCATION.longitude, usual_day_type: DEMO_WORK_LOCATION.usual_day_type,
      departure_time_local: DEMO_WORK_LOCATION.departure_time_local, transport_mode: DEMO_WORK_LOCATION.transport_mode,
    }] : [],
    schools_matter: Boolean(form.schools_matter),
    named_schools: (form.named_schools as string[] | undefined) ?? [],
  } : null;
  const listingCount = done.has("paste-flat-2") ? 2 : done.has("confirm-flat-1") ? 1 : 0;
  // Once the loading step has played, the sample enrichment has long finished.
  const jobStartedAt = done.has("results-loading") ? now - 60_000 : undefined;

  return {
    fixtures: buildDemoFixtureState({ buyerProfile, listingCount, jobStartedAt }),
    form: Object.keys(form).length ? form : null,
    clipboard: done.has("copy-flat-2") ? demoListingClipboardText("2") : done.has("copy-flat-1") ? demoListingClipboardText("1") : null,
  };
}
