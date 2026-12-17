"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useState } from "react";
import { ClipboardPaste, Globe, Layers, ListChecks, Repeat, SlidersHorizontal } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { createSession } from "@/lib/api";
import { InlineDemo } from "@/components/inline-demo";

type Better = "a" | "b" | null;
type Row = { label: string; a: string; b: string; better: Better; aNote?: string; bNote?: string };
type Group = { title: string; aRating?: string; bRating?: string; rows: Row[] };

// The two flats from the interactive demo. Price, size, lease and nearby-sale
// figures come from the listings and HDB resale records in demo/fixtures.ts;
// transport, driving and school figures, and the percentiles, are illustrative.
const SAMPLE_FLATS = {
  a: { name: "Blk 214 Bishan St 23", detail: "4-room · $838,000" },
  b: { name: "Blk 11 Holland Dr", detail: "3-room · $598,888" },
};

const beats = (pct: number) => `Beats ${pct}%`;

const SAMPLE_GROUPS: Group[] = [
  {
    title: "Price and space",
    rows: [
      { label: "Asking price", a: "$838,000", b: "$598,888", better: "b", aNote: "$88,000 over a $750,000 budget", bNote: "$151,112 under a $750,000 budget" },
      { label: "Price per sqm", a: "$7,482", b: "$9,214", better: "a" },
      { label: "Asking vs 5 nearby sales", a: "+0.6%", b: "+26.0%", better: "a", aNote: "Average $832,600", bNote: "Average $475,178" },
      { label: "Floor area", a: "112 sqm", b: "65 sqm", better: "a" },
      { label: "Remaining lease", a: "63 years", b: "47 years", better: "a" },
    ],
  },
  {
    title: "Bus and train",
    aRating: "Good · avg 68%",
    bRating: "Fair · avg 56%",
    rows: [
      { label: "Time to your first train or bus", a: "11 min", b: "8 min", better: "b", aNote: beats(62), bNote: beats(81) },
      { label: "Areas you can reach by direct bus", a: "8", b: "5", better: "a", aNote: beats(74), bNote: beats(41) },
      { label: "Areas reachable with one bus change", a: "14", b: "10", better: "a", aNote: beats(69), bNote: beats(47) },
      { label: "Stations within 30 min by train", a: "25", b: "23", better: "a", aNote: beats(77), bNote: beats(71) },
      { label: "Backup route if your usual stop is down", a: "14 min", b: "17 min", better: "a", aNote: beats(58), bNote: beats(39) },
    ],
  },
  {
    title: "Driving",
    aRating: "Fair · avg 52%",
    bRating: "Good · avg 68%",
    rows: [
      { label: "Drive to the expressway at peak", a: "8 min", b: "6 min", better: "b", aNote: beats(55), bNote: beats(72) },
      { label: "Extra time at peak", a: "+3 min", b: "+2 min", better: "b", aNote: beats(48), bNote: beats(63) },
      { label: "Expressways within reach", a: "3", b: "4", better: "b", aNote: beats(52), bNote: beats(70) },
      { label: "Nearest carpark", a: "4 min walk", b: "3 min walk", better: "b" },
    ],
  },
  {
    title: "Your commute and schools",
    rows: [
      { label: "To Raffles Place, weekday 8 am", a: "31 min", b: "25 min", better: "b", aNote: "by bus and train", bNote: "by bus and train" },
      { label: "Ang Mo Kio Primary", a: "1.3 km", b: "2.6 km", better: "a", aNote: "within 2 km", bNote: "outside 2 km" },
      { label: "Schools within 1 km", a: "1", b: "3", better: "b" },
    ],
  },
];

function Cell({ value, note, state }: { value: string; note?: string; state: "better" | "worse" | null }) {
  return (
    <td className={state ? `nh-v2-${state}` : undefined}>
      <span className="nh-v2-value">
        {state === "better" && <span className="nh-v2-mark" aria-label="Better">▲</span>}
        {state === "worse" && <span className="nh-v2-mark" aria-label="Weaker">▼</span>}
        {value}
      </span>
      {note && <span className="nh-v2-note">{note}{note.startsWith("Beats") && <span className="nh-v2-wide"> of HDB blocks</span>}</span>}
    </td>
  );
}

function SampleComparison() {
  return (
    <div className="nh-v2-table-wrap">
      <table className="nh-v2-table">
        <caption className="sr-only">Sample comparison of two HDB flats</caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            <th scope="col">{SAMPLE_FLATS.a.name}<span>{SAMPLE_FLATS.a.detail}</span></th>
            <th scope="col">{SAMPLE_FLATS.b.name}<span>{SAMPLE_FLATS.b.detail}</span></th>
          </tr>
        </thead>
        {SAMPLE_GROUPS.map((group) => (
          <tbody key={group.title}>
            <tr className="nh-v2-group">
              <th scope="rowgroup">{group.title}</th>
              <td>{group.aRating}</td>
              <td>{group.bRating}</td>
            </tr>
            {group.rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <Cell value={row.a} note={row.aNote} state={row.better === null ? null : row.better === "a" ? "better" : "worse"} />
                <Cell value={row.b} note={row.bNote} state={row.better === null ? null : row.better === "b" ? "better" : "worse"} />
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export default function HomePage() {
  const router = useRouter();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: createSession,
    onMutate: () => setCreateError(null),
    onSuccess: (data) => {
      setSessionId(data.session_id);
      if (new URLSearchParams(window.location.search).get("demo") !== "1" && document.body.dataset.demoActive !== "true") {
        localStorage.setItem("nearhome_session_id", data.session_id);
      }
      router.push(`/session/${data.session_id}`);
    },
    onError: (error) => setCreateError(error instanceof Error ? error.message : "Could not create a comparison."),
  });

  useEffect(() => {
    const existing = localStorage.getItem("nearhome_session_id");
    if (existing) startTransition(() => setSessionId(existing));
  }, []);

  const startLabel = create.isPending ? "Getting things ready…" : "Compare your flats";

  return (
    <div className="nh-landing nh-v2">
      <section className="nh-v2-shell nh-v2-hero">
        <div className="nh-v2-hero-copy">
          <p className="nh-v2-eyebrow">BUYING AN HDB RESALE FLAT?</p>
          <h1>A home is more than its asking price.</h1>
          <p className="nh-v2-lede">
            Got a few flats in mind? Paste the listings and see how they really compare on price, getting around and schools, sorted by what matters most to you.
          </p>
          <div className="nh-v2-actions">
            <button id="start-comparison" type="button" data-demo-id="start-comparison" className="nh-v2-button nh-v2-button-primary" onClick={() => create.mutate()} disabled={create.isPending}>
              {startLabel} <span aria-hidden="true">→</span>
            </button>
            <a className="nh-v2-button nh-v2-button-secondary" href="#how-it-works-demo">See how it works <span aria-hidden="true">↓</span></a>
          </div>
          <p className="nh-v2-micro">Free · no sign-up · about 5 minutes</p>
          {sessionId && <p className="nh-v2-micro"><Link href={`/session/${sessionId}`}>Continue your previous comparison →</Link></p>}
          {createError && <p className="nh-landing-error" role="alert">{createError}</p>}
        </div>

        <div className="nh-v2-hero-card" aria-label="Sample comparison preview">
          <div className="nh-v2-hero-card-head">
            <b>Sample comparison</b>
            <span>Priorities: budget › space › transport</span>
          </div>
          <div className="nh-v2-hero-flats">
            <div className="nh-v2-hero-flat nh-v2-hero-flat-lead"><small>{SAMPLE_FLATS.a.detail}</small><b>{SAMPLE_FLATS.a.name}</b></div>
            <div className="nh-v2-hero-flat"><small>{SAMPLE_FLATS.b.detail}</small><b>{SAMPLE_FLATS.b.name}</b></div>
          </div>
          <dl className="nh-v2-hero-rows">
            <div><dt>Asking vs 5 nearby sales</dt><dd><span className="nh-v2-better">▲ +0.6%</span> · <span className="nh-v2-worse">▼ +26.0%</span></dd></div>
            <div><dt>Time to your first train or bus</dt><dd><span className="nh-v2-worse">▼ 11 min</span> · <span className="nh-v2-better">▲ 8 min</span></dd></div>
            <div><dt>Ang Mo Kio Primary</dt><dd><span className="nh-v2-better">▲ 1.3 km</span> · <span className="nh-v2-worse">▼ 2.6 km</span></dd></div>
          </dl>
        </div>
      </section>

      <section className="nh-v2-shell nh-v2-steps" aria-label="How NearHome works">
        <article><small>STEP 1 · 1 MIN</small><h2>Tell us what matters</h2><p>Your budget, your top 3 priorities, where you go often, and any schools you care about.</p></article>
        <article><small>STEP 2 · 2 MIN</small><h2>Paste your listings</h2><p>Copy each listing from any property site. We pull out the price, size and address, and ask you to check anything we couldn&apos;t find.</p></article>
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

      <section className="nh-v2-shell nh-v2-section" aria-labelledby="sample-comparison-heading">
        <h2 className="nh-v2-h2" id="sample-comparison-heading">Two flats, side by side</h2>
        <p className="nh-v2-sub">
          Every measure NearHome checks, for the two flats in our demo. ▲ marks the better flat on each line, ▼ the weaker one. &ldquo;Beats X%&rdquo; compares the block with every HDB block in Singapore.
        </p>
        <SampleComparison />
        <p className="nh-v2-footnote">
          Prices, floor areas, leases and nearby sales come from the listings and HDB resale records. Transport, driving and school figures in this sample are illustrative.
        </p>
      </section>

      <section className="nh-v2-shell nh-v2-trust" id="method">
        <h2>Check our working.</h2>
        <div className="nh-v2-trust-grid">
          <div><h3>Your priorities, your order</h3><p>Change the order and the comparison changes with it.</p></div>
          <div><h3>Fixed rules, not AI scores</h3><p>Every number comes from public data and rules we publish.</p></div>
          <div><h3>Gaps shown, never guessed</h3><p>If we can&apos;t find something, we say so. We never fill it in.</p></div>
        </div>
        <Link href="/how-flats-are-evaluated">See how every number is worked out →</Link>
      </section>

      <InlineDemo />

      <section className="nh-v2-shell nh-v2-final">
        <div>
          <h2>Ready to compare your flats?</h2>
          <p>Keep the listing pages open. It takes about 5 minutes.</p>
        </div>
        <button type="button" className="nh-v2-button nh-v2-button-primary" onClick={() => create.mutate()} disabled={create.isPending}>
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
            <a href="#how-it-works-demo">How it works</a>
            <Link href="/how-flats-are-evaluated">How flats are evaluated</Link>
            <Link href="/how-it-works">Help</Link>
          </nav>
          <nav aria-label="Data">
            <b>Data</b>
            <Link href="/how-flats-are-evaluated">Data sources</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
