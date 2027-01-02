import type { SessionListing } from "@/lib/api";
import { flatName, flatType } from "@/lib/flat-name";

/** The shortlist as a row of blocks, in the same colours as on the comparison. */
export function Shortlist({ flats, ready, checking, busy, onRemove }: { flats: SessionListing[]; ready: Set<string>; checking: Set<string>; busy: boolean; onRemove: (flat: SessionListing) => void }) {
  return (
    <ul className="ld-street">
      {flats.map((flat, i) => {
        const name = flatName(flat.display_name || flat.address);
        const tag = checking.has(flat.listing_id) ? "Checking now" : !ready.has(flat.listing_id) && ready.size > 0 ? "New, not checked yet" : null;
        return (
          <li key={flat.listing_id} className={`ld-b${i}`}>
            {tag && <b className="ld-sign">{tag}</b>}
            <div className="ld-face">
              <strong>{name.number || i + 1}</strong>
              <span><b>{name.street}</b>{flatType(flat.flat_type)}, {flat.floor_area_sqm} sqm</span>
              <em>${Number(flat.asking_price).toLocaleString("en-SG")}</em>
              <button type="button" disabled={busy} aria-label={`Remove flat ${flat.address}`} onClick={() => onRemove(flat)}>Remove</button>
            </div>
            <div className="ld-base" aria-hidden="true"><i /><i /><i /><i /></div>
          </li>
        );
      })}
    </ul>
  );
}
