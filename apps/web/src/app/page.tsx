"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ClipboardPaste, Globe, Layers, ListChecks, Repeat, SlidersHorizontal } from "lucide-react";
import { getSession } from "@/lib/api";
import { DemoVideo } from "@/components/demo-video";
import { FeatureCards } from "@/components/feature-cards";
import { useStartComparison } from "@/lib/use-start-comparison";
import { BlockIcons, topBottomLabel } from "@/components/result-cards";

type ReturningSession = { id: string; names: string[]; hasFlats: boolean };

export default function HomePage() {
  const { start, pending, error: createError, label: startLabel } = useStartComparison();
  const [returning, setReturning] = useState<ReturningSession | null>(null);

  useEffect(() => {
    const existing = localStorage.getItem("nearhome_session_id");
    if (!existing) return;
    let cancelled = false;
    getSession(existing)
      .then((session) => {
        if (cancelled) return;
        const names = session.listings.map((listing) => listing.display_name || listing.address || "").filter(Boolean);
        setReturning({ id: existing, names, hasFlats: session.listing_count >= 2 });
      })
      .catch(() => {
        /* The saved comparison is gone or the API is unreachable: show nothing. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="nh-landing nh-v2">
      {returning && (
        <div className="nh-welcome" role="region" aria-label="Your saved comparison">
          <div className="nh-v2-shell nh-welcome-inner">
            <div>
              <b>Welcome back</b>
              <p>{returning.names.length >= 2 ? `Your comparison: ${returning.names.slice(0, 2).join(" vs ")}${returning.names.length > 2 ? ` and ${returning.names.length - 2} more` : ""}` : "Pick up your comparison where you left off."}</p>
            </div>
            <Link className="nh-welcome-open" href={returning.hasFlats ? `/session/${returning.id}/comparison` : `/session/${returning.id}`}>Open it <span aria-hidden="true">→</span></Link>
          </div>
        </div>
      )}
      <section className="nh-v2-shell nh-v2-hero">
        <div className="nh-v2-hero-copy">
          <p className="nh-v2-eyebrow">BUYING AN HDB RESALE FLAT?</p>
          <h1>A home is more than its asking price.</h1>
          <p className="nh-v2-lede">
            Got a few flats in mind? Paste the listings and see how they really compare on price, getting around and schools, sorted by what matters most to you.
          </p>
          <div className="nh-v2-actions">
            <button id="start-comparison" type="button" data-demo-id="start-comparison" className="nh-v2-button nh-v2-button-primary" onClick={start} disabled={pending}>
              {startLabel} <span aria-hidden="true">→</span>
            </button>
            <a className="nh-v2-button nh-v2-button-secondary" href="#how-it-works-demo">Watch the demo <span aria-hidden="true">↓</span></a>
          </div>
          <p className="nh-v2-micro">Free · no sign-up · about 5 minutes</p>
          {createError && <p className="nh-landing-error" role="alert">{createError}</p>}
        </div>

        <Link className="nh-v2-hero-card nh-prev" href="/sample-comparison" aria-label="See the full comparison of Blk 470 Segar Rd and Blk 206 Serangoon Ctrl">
          <div className="nh-prev-head">
            <b>Two flats, compared</b>
            <span className="nh-prev-corner">See it in full <span aria-hidden="true">→</span></span>
          </div>
          <div className="nh-prev-banner">
            <span>Best match</span>
            <b>Blk 470 Segar Rd</b>
            <small>vs Blk 206 Serangoon Ctrl</small>
          </div>
          <table className="nh-prev-table">
            <thead><tr><th scope="col"><span className="sr-only">Measure</span></th><th scope="col">Segar</th><th scope="col">Serangoon</th></tr></thead>
            <tbody>
              <tr><th scope="row">Asking price</th><td className="nh-rc-better">$480,000</td><td className="nh-rc-worse">$548,000</td></tr>
              <tr><th scope="row">Floor area</th><td className="nh-rc-better">90 sqm</td><td className="nh-rc-worse">64 sqm</td></tr>
              <tr><th scope="row">Net gain after 10 years</th><td className="nh-rc-better">+$24,800</td><td className="nh-rc-worse">−$121,600</td></tr>
              <tr><th scope="row">Public transport connectivity</th><td className="nh-rc-worse">{topBottomLabel(14.6)}<BlockIcons betterThanPct={14.6} tone="worse" /></td><td className="nh-rc-better">{topBottomLabel(85.8)}<BlockIcons betterThanPct={85.8} tone="better" /></td></tr>
              <tr><th scope="row">Driving connectivity</th><td className="nh-rc-worse">{topBottomLabel(14)}<BlockIcons betterThanPct={14} tone="worse" /></td><td className="nh-rc-better">{topBottomLabel(58.3)}<BlockIcons betterThanPct={58.3} tone="better" /></td></tr>
            </tbody>
          </table>
          <p className="nh-prev-more">Plus value for money, investment potential, nearby amenities, schools and your trips.</p>
        </Link>
      </section>

      <section className="nh-v2-shell nh-v2-steps" aria-label="How NearHome works">
        <article><small>STEP 1 · 1 MIN</small><h2>Tell us what matters</h2><p>Your budget, your top 3 priorities, where you go often, and any schools you care about.</p></article>
        <article><small>STEP 2 · 2 MIN</small><h2>Paste your listings</h2><p>Copy each listing from any property site. We pull out the price, size and address for you to check.</p></article>
        <article><small>STEP 3 · 1 MIN</small><h2>See them side by side</h2><p>One table, sorted by your priorities, with the source behind every number.</p></article>
      </section>

      <section className="nh-v2-shell nh-v2-section" id="why-nearhome">
        <h2 className="nh-v2-h2">Stop juggling ten tabs.</h2>
        <div className="nh-why-contrast">
          <div className="nh-why-diy">
            <p className="nh-why-label">DOING IT YOURSELF</p>
            <ul>
              <li><Globe size={16} aria-hidden="true" /> A transport map in one tab</li>
              <li><Globe size={16} aria-hidden="true" /> Recent resale prices in another</li>
              <li><Globe size={16} aria-hidden="true" /> School maps and road routes elsewhere</li>
              <li><Repeat size={16} aria-hidden="true" /> Then doing it all again for the next flat</li>
            </ul>
          </div>
          <div className="nh-why-with">
            <p className="nh-why-label nh-why-label-teal">WITH NEARHOME</p>
            <ul>
              <li><ClipboardPaste size={16} aria-hidden="true" /> Paste each listing</li>
              <li><SlidersHorizontal size={16} aria-hidden="true" /> Tell us what matters</li>
              <li><Layers size={16} aria-hidden="true" /> Get one side-by-side view</li>
              <li><ListChecks size={16} aria-hidden="true" /> Check where every number comes from</li>
            </ul>
          </div>
        </div>
      </section>

      <FeatureCards />

      <DemoVideo />

      <section className="nh-v2-shell nh-v2-final">
        <div>
          <h2>Ready to compare your flats?</h2>
          <p>Keep the listing pages open. It takes about 5 minutes.</p>
        </div>
        <button type="button" className="nh-v2-button nh-v2-button-primary" onClick={start} disabled={pending}>
          {startLabel} <span aria-hidden="true">→</span>
        </button>
      </section>

      <footer className="nh-v2-footer">
        <div className="nh-v2-shell nh-v2-footer-grid">
          <div>
            <Link className="nh-landing-brand" href="/">nearhome<span>.</span></Link>
            <p>Compare the flat. Understand the trade-offs.</p>
          </div>
          <nav aria-label="Footer">
            <b>Product</b>
            <Link href="/how-flats-are-evaluated">How we compare flats</Link>
            <Link href="/how-it-works">Help and FAQ</Link>
          </nav>
          <nav aria-label="Data">
            <b>Data</b>
            <Link href="/how-flats-are-evaluated#data-sources">Where the data comes from</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
