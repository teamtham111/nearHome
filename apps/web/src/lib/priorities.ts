/** Priorities we no longer offer, and what takes their place. */
const REPLACED: Record<string, string> = { AFFORDABILITY: "FAIR_PRICE" };

/** Saved priorities in the ones we offer now, in the same order and each only once. */
export const currentPriorities = (saved: string[]) => [...new Set(saved.map((priority) => REPLACED[priority] ?? priority))];
