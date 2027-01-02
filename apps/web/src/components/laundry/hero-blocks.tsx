import Link from "next/link";

import { LaundryBlocks, type Floor } from "@/components/laundry/blocks";
import { buildResultsPreview } from "@/demo/fixtures";
import { topBottomLabel } from "@/lib/percentile-labels";

// The homepage's first comparison: the two sample flats, with the same figures as the full sample.
const { comparison, session } = buildResultsPreview("BOTH");
const scores = (priority: string) => comparison.preference_scores.map((entry) => (entry.all_priority_scores as Record<string, number>)[priority] ?? null);
const floor = (key: string, label: string, text: string[], values: number[], priority: string, higherIsBetter = true): Floor => ({ key, label, rank: -1, text, note: [], values, score: scores(priority), higherIsBetter });

const FLOORS: Floor[] = [
  floor("vs_estimate", "Value for money", ["5.4% below estimate", "3.7% above estimate"], [-5.4, 3.7], "FAIR_PRICE", false),
  floor("floor_area", "Floor area", ["90 sqm", "64 sqm"], [90, 64], "SPACE"),
  floor("net_gain", "Net gain after 10 years", ["+$24,800", "−$121,600"], [24800, -121600], "FUTURE_VALUE"),
  floor("transport", "Public transport", [14.6, 85.8].map((pct) => topBottomLabel(pct) ?? ""), [14.6, 85.8], "PUBLIC_TRANSPORT"),
  floor("driving", "Driving", [14, 58.3].map((pct) => topBottomLabel(pct) ?? ""), [14, 58.3], "DRIVING"),
];
const BLOCKS = session.listings.map((listing) => ({ id: listing.listing_id, name: listing.display_name, head: <em>${listing.asking_price.toLocaleString("en-SG")}</em> }));

export function HeroBlocks() {
  return (
    <div className="ld-hero-wash">
      <LaundryBlocks compact blocks={BLOCKS} floors={FLOORS} best={0} />
      <p className="ld-hero-foot"><Link className="ld-more" href="/sample-comparison">See a demo comparison</Link></p>
    </div>
  );
}
