export interface MissingResult {
  listingId: string;
  priorities: string[];
  /** True when the flat has no result for any picked priority, so it can't be ranked. */
  unranked: boolean;
}

/** The flats that have no score for one or more of the picked priorities. */
export function findMissingResults(
  listingIds: string[],
  priorities: string[],
  scoresOf: (listingId: string) => Record<string, number>,
): MissingResult[] {
  return listingIds.flatMap((listingId) => {
    const scores = scoresOf(listingId);
    const missing = priorities.filter((priority) => typeof scores[priority] !== "number");
    return missing.length ? [{ listingId, priorities: missing, unranked: missing.length === priorities.length }] : [];
  });
}

export function missingResultSentence(name: string, priorityNames: string[], unranked: boolean): string {
  const names = priorityNames.map((item) => item.toLowerCase());
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names[0];
  return `${name} has no result for ${list}, so ${unranked ? "it isn't ranked" : "it is ranked on your other priorities only"}.`;
}
