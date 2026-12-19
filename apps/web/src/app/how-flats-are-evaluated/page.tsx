import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Database, EyeOff, Ruler } from "lucide-react";
import { MethodologyWalkthrough, WALKTHROUGH_SECTIONS } from "@/components/methodology-walkthrough";
import { HowWeCompareRules, RULES_SECTIONS } from "@/components/how-we-compare-rules";

export const metadata: Metadata = {
  title: "How we compare flats — NearHome",
};

const principles = [
  { icon: Ruler, title: "Fixed rules", text: "Every result follows published rules. Never an AI-generated rating." },
  { icon: Database, title: "Real data", text: "LTA, HDB and MOE reference data, plus confirmed routing." },
  { icon: EyeOff, title: "No guessing", text: "Missing evidence is shown as unavailable, never filled in." },
];

export default function HowWeCompareFlatsPage() {
  return (
    <div className="nh-method">
      <div className="nh-method-layout">
        <nav className="nh-method-nav" aria-label="On this page">
          <p>THE COMPARISON PAGE, PART BY PART</p>
          <ul>
            {WALKTHROUGH_SECTIONS.map((section) => <li key={section.id}><a href={`#${section.id}`}>{section.label}</a></li>)}
          </ul>
          <p>THE FULL RULES</p>
          <ul>
            {RULES_SECTIONS.map((section) => <li key={section.id}><a href={`#${section.id}`}>{section.label}</a></li>)}
          </ul>
        </nav>

        <div className="nh-method-main">
          <header className="nh-method-intro">
            <h1>How we compare flats</h1>
            <p>This page follows the comparison page from top to bottom: what each part shows and where the numbers come from. The full rules, with the exact sums, come after.</p>
            <div className="nh-method-principles">
              {principles.map(({ icon: Icon, title, text }) => (
                <div key={title}><h2><Icon size={17} aria-hidden="true" /> {title}</h2><p>{text}</p></div>
              ))}
            </div>
          </header>

          <MethodologyWalkthrough />

          <HowWeCompareRules />

          <Link className="nh-method-cta" href="/">Back to NearHome <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      </div>
    </div>
  );
}
