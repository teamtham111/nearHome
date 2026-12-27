import type { SessionListing } from "@/lib/api";

type Session = { listings: SessionListing[] };

/** Flats with no results yet. */
export const newFlats = (session: Session) => session.listings.filter((flat) => (flat.check_state ?? "new") === "new");
/** Flats that can be compared. */
export const readyFlats = (session: Session) => session.listings.filter((flat) => flat.check_state === "checked" || flat.check_state === "incomplete");
/** Whether going on to the comparison starts a check. Going back and forward alone never makes this true. */
export const needsCheck = (session: Session) => newFlats(session).length > 0;
