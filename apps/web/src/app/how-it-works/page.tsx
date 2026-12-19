import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Help · NearHome",
  description: "Answers to common questions about comparing HDB resale flats with NearHome, how to copy a listing, and where our data comes from.",
};

// The step-by-step walkthrough now lives in the homepage demo. This page keeps
// what people come back for: answers, the copy-a-listing guide, and limits.
const FAQS = [
  { q: "How many flats can I compare?", a: "2 to 5 at a time." },
  { q: "Which property sites work?", a: "Paste the page from PropertyGuru or 99.co, paste a link to one, or type the details in yourself." },
  { q: "Why copy the whole page instead of the link?", a: "Some sites block us from reading links. Copying the page always works, and messy text is fine." },
  { q: "What if you read something wrong?", a: "You check every detail before a flat is added, and you can fix anything that looks off." },
  { q: "How long does it take?", a: "About 5 minutes to set up. Most comparisons are ready a minute or two after that." },
  { q: "Why is something marked “Unavailable”?", a: "We couldn’t find it in the listing or our data, so we say so instead of guessing." },
  {
    q: "Do you give each flat one score?",
    a: "Each flat gets a fit score built only from the priorities you pick, in the order you pick them. You also see every measure behind it, side by side, so you can check the reasoning.",
  },
] as const;

const COPY_STEPS = [
  { src: "/paste-guide/open-page.jpg", alt: "A property listing open in a browser", title: "Open the listing" },
  { src: "/paste-guide/select-page.jpg", alt: "The listing page with all its text selected", title: "Select all and copy", note: "Mac: ⌘A then ⌘C. Windows: Ctrl+A then Ctrl+C." },
  { src: "/paste-guide/paste-nearhome.jpg", alt: "The copied text pasted into NearHome", title: "Paste it into NearHome" },
] as const;

export default function HelpPage() {
  return (
    <div className="nh-help">
      <header className="nh-v2-shell nh-help-head">
        <h1>Questions people ask</h1>
        <p className="nh-v2-lede">
          New here? <Link href="/#how-it-works-demo">Watch the demo on the homepage</Link> to see a comparison from start to finish.
        </p>
      </header>

      <section className="nh-v2-shell nh-help-faq" aria-label="Frequently asked questions">
        {FAQS.map(({ q, a }, index) => (
          <details key={q} open={index < 2}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>

      <section id="copy-and-paste" className="nh-v2-shell nh-help-section" aria-labelledby="copy-heading">
        <h2 id="copy-heading" className="nh-v2-h2">Copying a listing</h2>
        <p className="nh-v2-sub">Copy the whole listing page and paste it in. You’ll check what we found before the flat is added.</p>
        <ol className="nh-help-steps">
          {COPY_STEPS.map((step) => (
            <li key={step.title}>
              <Image src={step.src} alt={step.alt} width={800} height={600} unoptimized />
              <b>{step.title}</b>
              {"note" in step && <span>{step.note}</span>}
            </li>
          ))}
        </ol>
      </section>

      <section className="nh-v2-shell nh-help-section nh-help-two" aria-label="Supported sites and limits">
        <div>
          <h2 className="nh-v2-h2">Sites that work</h2>
          <ul>
            <li><b>Copied page (best):</b> any PropertyGuru or 99.co Singapore listing.</li>
            <li><b>Link:</b> a full PropertyGuru or 99.co listing link, when the site lets us read it.</li>
            <li><b>Type it in:</b> enter the address, price, size and flat type yourself.</li>
          </ul>
        </div>
        <div>
          <h2 className="nh-v2-h2">Limits</h2>
          <ul>
            <li>Listings can be wrong or out of date, so check every detail.</li>
            <li>Travel times are estimates, not promises.</li>
            <li>Fair price compares with past resale sales. It is not a valuation.</li>
            <li>Every data source is listed on <Link href="/how-flats-are-evaluated#data-sources">How we compare flats</Link>.</li>
          </ul>
        </div>
      </section>

      <section className="nh-v2-shell nh-help-cta">
        <div>
          <h2>Ready to compare your flats?</h2>
          <p>Free, no sign-up, about 5 minutes.</p>
        </div>
        <Link className="nh-v2-button nh-help-cta-button" href="/#start-comparison">Compare your flats <span aria-hidden="true">→</span></Link>
      </section>
    </div>
  );
}
