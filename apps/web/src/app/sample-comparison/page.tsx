import type { Metadata } from "next";
import { SampleComparison } from "@/components/sample-comparison";

export const metadata: Metadata = {
  title: "Sample comparison — NearHome",
  description: "Two real HDB flats in Bishan and Serangoon, compared on price, public transport, driving, investment potential and schools.",
};

export default function SampleComparisonPage() {
  return <SampleComparison />;
}
