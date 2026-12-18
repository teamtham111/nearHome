export type DemoAction = "click" | "type" | "copy" | "paste" | "wait" | "navigate";

export type DemoStep = {
  id: string;
  route: string;
  stage: number;
  action: DemoAction;
  target?: string;
  value?: string;
  caption: string;
  why: string;
  holdMs?: number;
  pauseAfter?: boolean;
};

export const DEMO_STEPS: DemoStep[] = [
  { id: "start", route: "/", stage: 1, action: "click", target: "start-comparison", caption: "Start your comparison", why: "NearHome begins with the factors that matter to your household.", pauseAfter: true },
  { id: "budget", route: "/session/demo-session", stage: 2, action: "type", target: "budget", value: "750000", caption: "Set your maximum budget", why: "This gives the comparison a clear affordability ceiling." },
  { id: "transport", route: "/session/demo-session", stage: 2, action: "click", target: "transport-both", caption: "Choose your main transport mode", why: "Both modes lets the results show public transport and driving connectivity." },
  { id: "priority-1", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-affordability", caption: "Tap your first priority: price vs budget", why: "Pick the factor that matters most to your household. NearHome weighs your first priority most heavily." },
  { id: "priority-2", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-space", caption: "Tap your second priority: space", why: "Order matters. Balance staying in budget with the room your household needs." },
  { id: "priority-3", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-transport", caption: "Tap your third priority: bus and train", why: "You can rank up to three factors, from most to least important." },
  { id: "destination", route: "/session/demo-session", stage: 2, action: "click", target: "destination-add", caption: "Add a regular destination", why: "A usual destination lets you compare the journeys from each flat." },
  { id: "schools", route: "/session/demo-session", stage: 2, action: "click", target: "schools-toggle", caption: "Turn on schools", why: "Switch this on to see which schools are near each flat, and to add schools you care about." },
  { id: "school-search", route: "/session/demo-session", stage: 2, action: "type", target: "school-query", value: "Ang Mo Kio Primary School", caption: "Add a school you want your children to attend", why: "Search for a specific school and select it. At the end, NearHome shows how far each flat is from it, and whether it is within 2 km." },
  { id: "save-profile", route: "/session/demo-session", stage: 2, action: "click", target: "save-profile", caption: "Save your preferences", why: "Your budget, priorities, destination and schools are saved, then you can add the flats you are considering." },
  { id: "copy-flat-1", route: "/demo/listing/1", stage: 3, action: "copy", target: "mock-listing", caption: "Copy the first listing", why: "The mock listing demonstrates the copy step without connecting to a property site.", pauseAfter: true },
  { id: "paste-flat-1", route: "/session/demo-session", stage: 3, action: "paste", target: "listing-text", value: "1", caption: "Paste the listing into NearHome", why: "Smart Paste reads the price, floor area and address for you to review.", pauseAfter: true },
  { id: "review-flat-1", route: "/session/demo-session", stage: 3, action: "type", target: "flag-lease", value: "63", caption: "Check the flagged field", why: "Smart Paste could not find the remaining lease in this listing, so it flags the field instead of guessing. Type it in from the listing." },
  { id: "confirm-flat-1", route: "/session/demo-session", stage: 3, action: "click", target: "confirm-listing", caption: "Confirm flat one", why: "Once the details look right, confirm to add the flat to your shortlist.", pauseAfter: true },
  { id: "copy-flat-2", route: "/demo/listing/2", stage: 3, action: "copy", target: "mock-listing", caption: "Copy the second listing", why: "A second flat gives NearHome a shortlist to compare.", pauseAfter: true },
  { id: "paste-flat-2", route: "/session/demo-session", stage: 3, action: "paste", target: "listing-text", value: "2", caption: "Paste and confirm flat two", why: "This time every field was found, so the review is quick. Confirm to add it.", pauseAfter: true },
  { id: "run", route: "/session/demo-session", stage: 4, action: "click", target: "run-comparison", caption: "Run the comparison", why: "NearHome brings your preferences and both flats together." , pauseAfter: true},
  { id: "results-loading", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "enrichment-progress-bar", caption: "Preparing your comparison", why: "NearHome checks both flats. In this demo, the loading bar finishes quickly so you can explore the results.", holdMs: 1200 },
  { id: "results-overview", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-results", caption: "Your best match", why: "The flat that does best on your three priorities, and how many points it leads by.", holdMs: 1800 },
  { id: "results-priorities", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-priorities", caption: "Try other priorities", why: "Tap a priority to add or remove it. The best match updates straight away, with no need to start again.", holdMs: 2200 },
  { id: "results-price", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-price", caption: "Read the table", why: "Green is the better flat on each line, red the weaker. Tap a line under At a glance to jump to its details.", holdMs: 2200 },
  { id: "results-fair-price", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-fair-price", caption: "Check the fair price", why: "Each asking price is set against our estimate of what the flat would sell for, and its likely range.", holdMs: 2000 },
  { id: "results-fair-price-comparables", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-fair-price-comparables", caption: "See the sales behind the estimate", why: "Open the recent sales and switch between the flats to see the records the estimate rests on.", holdMs: 2400 },
  { id: "results-transport", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-transport", caption: "Compare bus and train", why: "\"Top 32%\" means the block does better than 68% of HDB blocks in Singapore. Each of the five measures has its own row.", holdMs: 2200 },
  { id: "results-driving", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-driving", caption: "Compare driving and parking", why: "Road access is ranked against every HDB block. Parking is shown as plain numbers.", holdMs: 2000 },
  { id: "results-schools", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-schools", caption: "See the schools nearby", why: "Rings at 1 km and 2 km around each flat. The school you chose is the orange dot.", holdMs: 3000 },
];

/** The walkthrough's four chapters. Each tab jumps to its first step. */
export const DEMO_CHAPTERS: { name: string; first: string }[] = [
  { name: "Set your priorities", first: "budget" },
  { name: "Add your flats", first: "copy-flat-1" },
  { name: "Run the comparison", first: "run" },
  { name: "Read the results", first: "results-overview" },
];

/** Index of the chapter a step belongs to. The opening homepage step counts as the first chapter. */
export function demoChapterIndex(stepIndex: number): number {
  const starts = DEMO_CHAPTERS.map((chapter) => DEMO_STEPS.findIndex((step) => step.id === chapter.first));
  let chapter = 0;
  starts.forEach((start, index) => { if (stepIndex >= start) chapter = index; });
  return chapter;
}

/** Step indexes in a chapter, in order. */
export function demoChapterSteps(chapter: number): number[] {
  const start = chapter === 0 ? 0 : DEMO_STEPS.findIndex((step) => step.id === DEMO_CHAPTERS[chapter].first);
  const nextFirst = DEMO_CHAPTERS[chapter + 1]?.first;
  const end = nextFirst ? DEMO_STEPS.findIndex((step) => step.id === nextFirst) : DEMO_STEPS.length;
  return Array.from({ length: end - start }, (_, offset) => start + offset);
}
