import type { Metadata } from "next";
import { COMPARE_SECTIONS, HowWeCompare } from "@/components/how-we-compare";
import { SectionNav } from "@/components/how-we-compare-measures";

export const metadata: Metadata = {
  title: "How we compare flats — NearHome",
};

export default function HowWeCompareFlatsPage() {
  return (
    <div className="nh-hc">
      <SectionNav sections={COMPARE_SECTIONS} />
      <div className="nh-hc-main">
        <h1>How we compare flats</h1>
        <p className="nh-hc-lead">You choose up to three priorities. We score every flat on them from 0 to 100, using the same fixed rules. The flat with the highest total is the best match.</p>
        <HowWeCompare />
      </div>
    </div>
  );
}
