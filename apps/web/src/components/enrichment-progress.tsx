"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { estateClass } from "@/components/laundry/blocks";
import { Grandma, Louvre, Pole, Sun, VoidDeck } from "@/components/laundry/drawings";
import { getEnrichmentJob, getEnrichmentStatus } from "@/lib/api";
import type { SessionListing } from "@/lib/api";
import { flatName, flatType } from "@/lib/flat-name";
import { deriveEnrichmentProgress, expectedStageTypes, flatStages, type EnrichmentProgressSnapshot } from "@/lib/enrichment-progress";

const STATE_WORDS = { done: "Done", running: "Checking…", waiting: "Waiting" };

export function EnrichmentProgress({
  sessionId,
  jobId,
  onTerminal,
  listings,
  checkedListings = [],
  buyerProfile,
}: {
  sessionId: string;
  jobId: string;
  onTerminal?: (status: "completed" | "failed" | "cancelled", jobId: string) => void;
  /** The flats this check is for. */
  listings: SessionListing[];
  /** Flats whose results are reused. */
  checkedListings?: SessionListing[];
  buyerProfile?: { main_transport_mode: string; schools_matter: boolean } | null;
}) {
  const [snapshot, setSnapshot] = useState<EnrichmentProgressSnapshot>({
    jobStatus: "queued",
    progressStage: "queued",
    attempts: 0,
    runs: [],
  });
  const [pollingIssue, setPollingIssue] = useState(false);
  const terminalNotified = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let delayMs = jobId === "demo-job" ? 180 : 1_000;
    let timeout: number | undefined;
    const update = async () => {
      try {
        const [job, stageStatus] = await Promise.all([
          getEnrichmentJob(sessionId, jobId),
          getEnrichmentStatus(sessionId),
        ]);
        if (cancelled) return;
        setPollingIssue(false);
        setSnapshot({
          jobStatus: job.status,
          progressStage: job.progress_stage,
          attempts: job.attempts,
          errorMessage: job.error_message,
          runs: stageStatus.runs,
        });
        if (["completed", "failed", "cancelled"].includes(job.status)) {
          if (!terminalNotified.current) {
            terminalNotified.current = true;
            onTerminal?.(job.status as "completed" | "failed" | "cancelled", jobId);
          }
          return;
        }
        delayMs = jobId === "demo-job" ? 180 : Math.min(8_000, Math.round(delayMs * 1.5));
      } catch {
        setPollingIssue(true);
        delayMs = jobId === "demo-job" ? 180 : Math.min(8_000, Math.round(delayMs * 1.5));
      }
      if (!cancelled) timeout = window.setTimeout(() => void update(), delayMs);
    };
    void update();
    return () => {
      cancelled = true;
      if (timeout) window.clearTimeout(timeout);
    };
  }, [jobId, onTerminal, sessionId]);

  const listingIds = listings.map((listing) => listing.listing_id);
  const expectedTypes = expectedStageTypes(buyerProfile);
  // The status call covers every flat. Older results must not move this check's bar.
  const runs = snapshot.runs.filter((run) => listingIds.includes(run.listing_id));
  const progress = deriveEnrichmentProgress({ ...snapshot, runs }, { listingIds, expectedTypes });
  // Never show less progress than already shown for this job, e.g. when a
  // retry resets the job's checks to queued.
  const [peak, setPeak] = useState({ jobId, percent: 0 });
  const percent = peak.jobId === jobId ? Math.max(peak.percent, progress.percent) : progress.percent;
  if (peak.jobId !== jobId || percent !== peak.percent) setPeak({ jobId, percent });

  const flats = listings.map((listing) => ({ listing, stages: flatStages(listing.listing_id, runs, expectedTypes) }));
  const current = flats.flatMap((flat) => flat.stages).find((stage) => stage.state === "running");
  const title = progress.successful ? "Your comparison is ready"
    : progress.terminal ? "The check didn't finish"
      : current?.label ?? (percent > 0 ? "Finishing up" : "Getting started");

  // Flats with reused results stand first, with all their washing already out.
  const blocks = [
    ...checkedListings.map((listing) => ({ listing, reused: true, stages: (flats[0]?.stages ?? []).map((stage) => ({ ...stage, state: "done" as const })) })),
    ...flats.map((flat) => ({ ...flat, reused: false })),
  ];
  const nameOf = (listing: SessionListing) => flatName(listing.display_name || listing.address);

  return (
    <section data-demo-id="enrichment-progress" className="ld-drying" aria-label="Checking your flats">
      <div className="ld-sky">
        <h3 aria-live="polite">{title}</h3>
        <strong>{percent}%</strong>
        {pollingIssue && !progress.terminal
          ? <p role="status">We lost the connection for a moment. Trying again…</p>
          : <p>You can go back while this runs. It won&apos;t stop, and it won&apos;t start again.</p>}
        <div data-demo-id="enrichment-progress-bar" className="ld-sunway" style={{ "--at": `${percent}%` } as CSSProperties} role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%, ${title}`}>
          <i /><svg viewBox="-62 -62 124 124" aria-hidden="true"><Sun /></svg>
        </div>
      </div>
      <div className={estateClass(blocks.length)} style={{ "--n": blocks.length } as CSSProperties}>
        <div className="ld-floor ld-roofs">
          <span className="ld-lab" />
          {blocks.map(({ listing, reused }, i) => (
            <div key={listing.listing_id} className={`ld-roof ld-b${i}`}>
              {reused && <b className="ld-sign">Already checked</b>}
              <div className="ld-face"><strong>{nameOf(listing).number || i + 1}</strong><span><b>{nameOf(listing).street}</b>{flatType(listing.flat_type)}</span>{i === 0 && <Grandma sitting={!progress.successful} />}</div>
            </div>
          ))}
        </div>
        {(blocks[0]?.stages ?? []).map(({ label }, row) => (
          <div key={label} className="ld-floor">
            <div className="ld-lab"><span>{label}</span></div>
            {blocks.map(({ listing, stages }, i) => {
              const state = stages[row]?.state ?? "waiting";
              return (
                <div key={listing.listing_id} className={`ld-wall ld-b${i} is-${state}`}>
                  <div className="ld-facade"><p><span className="sr-only">{nameOf(listing).short}: </span><b>{STATE_WORDS[state]}</b></p><Louvre /></div>
                  {/* The washing stays white until the results say better or weaker. */}
                  <div className="ld-out" aria-hidden="true"><Pole score={{ done: 100, running: 50, waiting: 0 }[state]} tone="fresh" len={blocks.length > 2 ? 200 : 254} /></div>
                </div>
              );
            })}
          </div>
        ))}
        <VoidDeck flats={blocks.map(({ listing }) => listing.listing_id)} />
      </div>
    </section>
  );
}
