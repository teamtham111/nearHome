"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { DrivingSection } from "@/components/driving-section";
import { FairPriceSection } from "@/components/fair-price-section";
import { FutureValueCard } from "@/components/future-value-card";
import { ShortSections, type ShortSection } from "@/components/map-section";
import { NearbyAmenities } from "@/components/nearby-amenities";
import { SchoolsSection } from "@/components/schools-section";
import { TransportSection } from "@/components/transport-section";
import { buildResultsPreview } from "@/demo/fixtures";
import { valueInputs } from "@/lib/future-value";

// The comparison page's own sections, in their shorter version, on the sample flats.
// They share the page's components and data, so the two can't drift apart.

const SHORT: Record<string, ShortSection> = {
  "sec-fair-price": { intro: "Is the asking price fair? The percentage is how far it is above or below our estimate of what the flat would sell for today. The map shows similar flats on the blocks and floors where they sold." },
  "sec-transport": { intro: "Where can you get to without a car? We count the towns you can reach by bus and the stations you can reach by train, not how many bus numbers stop nearby.", measures: ["direct", "change", "train"] },
  "sec-driving": { intro: "How quickly can you get out of the estate and onto a major road? See the real route on a normal day, at the morning peak, and when the usual way is jammed." },
  "sec-amenities": { intro: "What’s really close by? See the supermarkets, malls, clinics and parks you can get to, and how long each one takes. Tap a number on the map to see what it is." },
  "sec-schools": { intro: "Which schools are within 1 km and 2 km? Those are the distances that matter for Primary 1 registration. Tap a number to see the school. The star is one the sample buyer chose." },
};
const VALUE_INTRO = "What might you make or lose if you buy the flat, live in it, then sell it? Move the sliders, or change the asking price to try an offer. This is a projection, not a promise.";

export function FeatureCards() {
  const { comparison, session } = useMemo(() => buildResultsPreview("BOTH"), []);
  const flats = useMemo(() => session.listings.map((listing) => ({ id: listing.listing_id, name: listing.display_name.split(" · ")[0], address: listing.address ?? "" })), [session]);
  // Choosing a flat in one section opens it in every section, as on the comparison page.
  const [open, setOpen] = useState(0);
  const opened = { flats, open, onOpen: setOpen };
  const benchmarks = comparison.location_benchmarks_by_listing;
  const valueFlats = session.listings.map((listing, index) => ({ ...flats[index], ...valueInputs(listing, comparison.fair_price_by_listing[listing.listing_id]), asking: listing.asking_price }));

  return (
    <section className="nh-v2-shell nh-v2-section" id="features" aria-labelledby="features-heading">
      <div className="nh-home-compare-head">
        <div>
          <h2 className="nh-v2-h2" id="features-heading">What the listing doesn’t tell you</h2>
          <p className="nh-v2-sub">NearHome works these out for every flat you paste. Here’s how two flats compare. Tap a flat to see it on the maps.</p>
        </div>
        <Link className="nh-v2-button nh-v2-button-secondary" href="/sample-comparison">See a full sample comparison <span aria-hidden="true">→</span></Link>
      </div>
      <ShortSections.Provider value={SHORT}>
        <div className="nh-home-sections">
          <FairPriceSection {...opened} listings={session.listings} fairPrice={comparison.fair_price_by_listing} status={comparison.fair_price_status} />
          <FutureValueCard flats={valueFlats} short={VALUE_INTRO} />
          <TransportSection {...opened} benchmarks={benchmarks} rollups={comparison.transport_by_listing} />
          <DrivingSection {...opened} benchmarks={benchmarks} rollups={comparison.driving_by_listing} />
          <NearbyAmenities {...opened} />
          <SchoolsSection {...opened} assessments={comparison.schools_by_listing ?? {}} chosen={[]} />
        </div>
      </ShortSections.Provider>
      <p className="nh-v2-footnote">Sample flats: Blk 470 Segar Rd and Blk 206 Serangoon Ctrl. The blocks, past sales and maps are real. The asking prices are made up and the rankings are approximate.</p>
    </section>
  );
}
