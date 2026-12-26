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
  { id: "budget", route: "/session/demo-session", stage: 2, action: "type", target: "budget", value: "750000", caption: "Set your maximum budget", why: "This gives the comparison a clear affordability ceiling." },
  { id: "transport", route: "/session/demo-session", stage: 2, action: "click", target: "transport-both", caption: "Choose your main transport mode", why: "Both modes lets the results show public transport and driving connectivity." },
  { id: "priority-1", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-affordability", caption: "Tap your first priority: price vs budget", why: "Pick the factor that matters most to your household. NearHome weighs your first priority most heavily." },
  { id: "priority-2", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-space", caption: "Tap your second priority: space", why: "Order matters. Balance staying in budget with the room your household needs." },
  { id: "priority-3", route: "/session/demo-session", stage: 2, action: "click", target: "priority-option-transport", caption: "Tap your third priority: public transport", why: "You can rank up to three factors, from most to least important." },
  { id: "destination", route: "/session/demo-session", stage: 2, action: "click", target: "destination-add", caption: "Add a regular destination", why: "A usual destination lets you compare the journeys from each flat." },
  { id: "schools", route: "/session/demo-session", stage: 2, action: "click", target: "schools-toggle", caption: "Turn on schools", why: "Switch this on to see which schools are near each flat, and to add schools you care about." },
  { id: "school-search", route: "/session/demo-session", stage: 2, action: "type", target: "school-query", value: "Ang Mo Kio Primary School", caption: "Add a school you want your children to attend", why: "Search for a specific school and select it. At the end, NearHome shows how far each flat is from it, and whether it is within 2 km." },
  { id: "save-profile", route: "/session/demo-session", stage: 2, action: "click", target: "save-profile", caption: "Save your preferences", why: "Your budget, priorities, destination and schools are saved, then you can add the flats you are considering." },
  { id: "copy-flat-1", route: "/demo/listing/1", stage: 3, action: "copy", target: "mock-listing", caption: "Open a listing and copy the whole page", why: "On any property site, press Ctrl+A (⌘A on a Mac) to select everything, then Ctrl+C to copy it. No need to pick out the details. This listing site is a made-up sample.", pauseAfter: true },
  { id: "paste-flat-1", route: "/session/demo-session", stage: 3, action: "paste", target: "listing-text", value: "1", caption: "Switch back, paste it and read it", why: "Paste the whole page into NearHome, then press Read this listing. The price, size, storey and lease appear filled in.", pauseAfter: true },
  { id: "confirm-flat-1", route: "/session/demo-session", stage: 3, action: "click", target: "confirm-listing", caption: "Check the details and confirm", why: "Everything we found shows here. Fix anything that looks off, then confirm to add the flat.", pauseAfter: true },
  { id: "copy-flat-2", route: "/demo/listing/2", stage: 3, action: "copy", target: "mock-listing", caption: "Copy the second listing", why: "Same again: open the second flat, select everything and copy it.", pauseAfter: true },
  { id: "paste-flat-2", route: "/session/demo-session", stage: 3, action: "paste", target: "listing-text", value: "2", caption: "Paste, read and confirm flat two", why: "Paste, press Read this listing, check the details and confirm. Both flats are now on your shortlist.", pauseAfter: true },
  { id: "run", route: "/session/demo-session", stage: 4, action: "click", target: "run-comparison", caption: "Run the comparison", why: "NearHome brings your preferences and both flats together." , pauseAfter: true},
  { id: "results-loading", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "enrichment-progress-bar", caption: "Preparing your comparison", why: "NearHome checks both flats. In this demo, the loading bar finishes quickly so you can explore the results.", holdMs: 1200 },
  { id: "results-overview", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-results", caption: "Your best match", why: "The flat that does best on your three priorities. The ticks show which ones it wins.", holdMs: 1800 },
  { id: "results-priorities", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-priorities", caption: "Try other priorities", why: "Tap a priority to add or remove it. The best match updates straight away, with no need to start again.", holdMs: 2200 },
  { id: "results-price", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-price", caption: "Read the table", why: "Green is the better flat on each line, red the weaker. Tap an underlined name to jump to its section.", holdMs: 2200 },
  { id: "results-fair-price", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-fair-price", caption: "Check the fair price", why: "Each asking price is set against our estimate of what the flat would sell for, and its likely range.", holdMs: 2000 },
  { id: "results-fair-price-comparables", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-fair-price-comparables", caption: "See the sales behind the estimate", why: "Every similar sale in one list, sorted by price or by date. The 3D map shows the block and floors each one sold on.", holdMs: 2400 },
  { id: "results-future-value", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-future-value", caption: "Look ahead to when you sell", why: "See how much each flat could gain or lose on its price. Change the years, the market or the price you'd pay.", holdMs: 2400 },
  { id: "results-transport", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-transport", caption: "Compare public transport", why: "Pick a measure and a flat to see its buses, stops or trains on the map. \"Top 32%\" means the block does better than 68% of HDB blocks.", holdMs: 2200 },
  { id: "results-driving", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-driving", caption: "Compare driving", why: "See the drive to a major road, the extra time at the morning peak, and the detour if you can’t take your usual route.", holdMs: 2000 },
  { id: "results-schools", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-schools", caption: "See the schools nearby", why: "Every school on the map, with rings at 1 km and 2 km. The school you chose is in orange.", holdMs: 3000 },
  { id: "results-trips", route: "/session/demo-session/comparison", stage: 5, action: "wait", target: "comparison-trips", caption: "Check your trips", why: "Door to door to the place you go often, at the day and hour you set.", holdMs: 2400 },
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
