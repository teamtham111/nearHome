"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useRef, type ReactNode } from "react";

import { useNearView } from "@/components/map-stage";
import { NetGainGraph, netGainAfter } from "@/components/net-gain-graph";
import { DRIVING_MEASURES, TRANSPORT_MEASURES, groupPct, tonesFor, topBottomLabel } from "@/components/result-cards";
import { buildResultsPreview } from "@/demo/fixtures";
import { formatValuationDifference } from "@/lib/fair-price";
import { FUTURE_VALUE_NAME, STANDARD_YEARS, valueInputs } from "@/lib/future-value";
import { AMENITY_GROUPS, MODE_LIMITS, fetchAmenities } from "@/lib/nearby-amenities";
import { toneClass } from "@/lib/percentile-labels";

// Six short cards on the sample flats. Each opens its section on the full sample comparison,
// whose data they share. The pictures are of that page's own maps, for the first flat.

/** Shown until the live count arrives, or if it doesn't. feature-cards.test.tsx checks both against the data. */
export const SAVED_PLACES = [15, 18];
export const SCHOOLS_WITHIN_1KM = [4, 6];

interface Card { section: string; title: string; intro: string; picture: ReactNode; values: Array<number | null>; higherIsBetter: boolean; show: (value: number) => string; note: string }

const picture = (name: string, alt: string) => (
  // eslint-disable-next-line @next/next/no-img-element -- already sized and compressed for the card
  <img src={`/homepage-cards/${name}.webp`} alt={alt} width={1200} height={588} loading="lazy" />
);
const rank = (value: number) => topBottomLabel(value) ?? "Not ranked yet";

export function FeatureCards() {
  const section = useRef<HTMLElement>(null);
  const near = useNearView(section);
  const { comparison, session } = useMemo(() => buildResultsPreview("BOTH"), []);
  const flats = session.listings.map((listing) => ({ id: listing.listing_id, name: listing.display_name.split(" · ")[0], address: listing.address ?? "" }));
  const addresses = flats.map((flat) => flat.address);
  const amenities = useQuery({ queryKey: ["homepage-amenities", addresses], queryFn: ({ signal }) => fetchAmenities(addresses, "walk", signal), enabled: near, staleTime: Infinity });
  const places = flats.map((_, index) => {
    const found = amenities.data?.flats[index];
    return found ? AMENITY_GROUPS.reduce((total, group) => total + found.groups[group].within, 0) : SAVED_PLACES[index];
  });
  const values = session.listings.map((listing, index) => {
    const { estimate, leaseYears } = valueInputs(listing, comparison.fair_price_by_listing[listing.listing_id]);
    return { name: flats[index].name, asking: listing.asking_price!, estimate: estimate!, leaseYears: leaseYears! };
  });
  const ranks = (measures: Array<{ key: string }>) => flats.map((flat) => groupPct(comparison.location_benchmarks_by_listing[flat.id], measures.map((measure) => measure.key)));

  const cards: Card[] = [
    {
      section: "sec-fair-price", title: "Value for money", intro: "How the asking price compares with what the flat would likely sell for today.",
      picture: picture("value-for-money", "3D map of similar flats that sold near Blk 470 Segar Road, with their prices and floors"),
      values: values.map((flat) => formatValuationDifference(flat.asking, flat.estimate).percentage), higherIsBetter: false,
      show: (value) => `${Math.abs(value).toFixed(1)}% ${value < 0 ? "below" : "above"}`, note: "Compared with our market estimate",
    },
    {
      section: "sec-value", title: FUTURE_VALUE_NAME, intro: "What you might make or lose if you buy the flat, live in it, then sell it.",
      picture: <NetGainGraph flats={values} />,
      values: values.map((flat) => netGainAfter(flat, STANDARD_YEARS)), higherIsBetter: true,
      show: (value) => `${value < 0 ? "−" : "+"}$${Math.abs(value).toLocaleString("en-SG")}`, note: `Net gain after ${STANDARD_YEARS} years. A projection, not a promise`,
    },
    {
      section: "sec-transport", title: "Public transport connectivity", intro: "How soon you’re on a train or bus, and how many towns and stations it takes you to.",
      picture: picture("public-transport", "Map of the ways to Choa Chu Kang, Bukit Panjang and Orchard from Blk 470 Segar Road"),
      values: ranks(TRANSPORT_MEASURES), higherIsBetter: true, show: rank, note: "Of HDB blocks in Singapore",
    },
    {
      section: "sec-driving", title: "Driving connectivity", intro: "How quickly you reach a major road, on a normal day and at the morning peak.",
      picture: picture("driving", "Map of the drive from Blk 470 Segar Road to Bukit Panjang Road"),
      values: ranks(DRIVING_MEASURES), higherIsBetter: true, show: rank, note: "Of HDB blocks in Singapore",
    },
    {
      section: "sec-amenities", title: "Nearby amenities", intro: "The supermarkets, malls, clinics and parks you can really walk to, and how long it takes.",
      picture: picture("amenities", "Map of the nearest supermarkets and malls to Blk 470 Segar Road"),
      values: places, higherIsBetter: true, show: (value) => `${value} places`, note: `Within a ${MODE_LIMITS.walk} min walk`,
    },
    {
      section: "sec-schools", title: "School access", intro: "The schools within 1 km and 2 km, the distances that matter for Primary 1 registration.",
      picture: picture("schools", "Map of the schools within 1 km and 2 km of Blk 470 Segar Road"),
      values: SCHOOLS_WITHIN_1KM, higherIsBetter: true, show: (value) => `${value} schools`, note: "Within 1 km",
    },
  ];

  return (
    <section ref={section} className="nh-v2-shell nh-v2-section" id="features" aria-labelledby="features-heading">
      <div className="nh-home-compare-head">
        <div>
          <h2 className="nh-v2-h2" id="features-heading">What the listing doesn’t tell you</h2>
          <p className="nh-v2-sub">NearHome works these out for every flat you paste. Here’s how two flats compare. Tap a card to see it in full.</p>
        </div>
        <Link className="nh-v2-button nh-v2-button-secondary" href="/sample-comparison">See a full sample comparison <span aria-hidden="true">→</span></Link>
      </div>
      <div className="nh-features">
        {cards.map((card) => {
          const tones = tonesFor(card.values, card.higherIsBetter);
          return (
            <article key={card.section} className="nh-feature">
              <div className="nh-feature-picture">{card.picture}</div>
              <div className="nh-feature-text">
                <h3><Link href={`/sample-comparison#${card.section}`}>{card.title}</Link></h3>
                <p>{card.intro}</p>
                <dl>
                  {flats.map((flat, index) => {
                    const value = card.values[index];
                    return <div key={flat.id}><dt>{flat.name}</dt><dd className={toneClass(tones[index])}>{value === null ? "Not available" : card.show(value)}</dd></div>;
                  })}
                </dl>
                <small>{card.note}</small>
              </div>
            </article>
          );
        })}
      </div>
      <p className="nh-v2-footnote">Sample flats: Blk 470 Segar Rd and Blk 206 Serangoon Ctrl. The map pictures show Blk 470. The blocks, past sales and maps are real. The asking prices are made up and the rankings are approximate. Maps © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Schools: MOE.</p>
    </section>
  );
}
