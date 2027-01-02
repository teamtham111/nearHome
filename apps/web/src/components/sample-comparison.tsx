"use client";

import { useMemo } from "react";
import { ComparisonView } from "@/components/comparison-view";
import { buildResultsPreview } from "@/demo/fixtures";
import { useStartComparison } from "@/lib/use-start-comparison";

// The two sample flats, shown as the real comparison page.
// Prices, sizes and leases come from the listings and HDB resale records in
// demo/fixtures.ts; rankings are approximate and trip times illustrative.
export function SampleComparison() {
  const { comparison, session } = useMemo(() => buildResultsPreview("BOTH"), []);
  const data = useMemo(() => ({ ...comparison, demo_mode: false }), [comparison]);
  const { start, pending, error, label } = useStartComparison();
  return (
    <div className="nh-landing nh-v2 nh-sample">
      <section className="nh-v2-shell nh-v2-section" aria-labelledby="sample-comparison-heading">
        {/* The page opens straight on the best match, so its heading is for screen readers only. */}
        <h1 className="sr-only" id="sample-comparison-heading">Sample comparison</h1>
        {error && <p className="nh-landing-error" role="alert">{error}</p>}
        <ComparisonView
          data={data}
          session={session}
          actions={<button type="button" className="nh-v2-button nh-v2-button-primary" onClick={start} disabled={pending}>{label} <span aria-hidden="true">→</span></button>}
        />
        <p className="nh-v2-footnote">
          Prices, floor areas and leases come from the listings, and the market estimate from HDB resale records. The maps use real buses, trains, roads, schools and places. The asking prices are made up, the &ldquo;Top X%&rdquo; rankings are approximate, and the trip times are illustrative.
        </p>
      </section>
    </div>
  );
}
