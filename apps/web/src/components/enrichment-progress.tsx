"use client";

import { useEffect, useRef, useState } from "react";
import { getEnrichmentJob, getEnrichmentStatus } from "@/lib/api";
import type { SessionListing } from "@/lib/api";
import { deriveEnrichmentProgress, expectedStageTypes, flatStages, type EnrichmentProgressSnapshot } from "@/lib/enrichment-progress";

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

  return (
    <section data-demo-id="enrichment-progress" className="nh-card nh-checking" aria-label="Checking your flats">
      <div className="nh-checking-head"><h3 aria-live="polite">{title}</h3><span className="nh-checking-percent">{percent}%</span></div>
      <div data-demo-id="enrichment-progress-bar" className="nh-checking-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${percent}%, ${title}`}><i style={{ width: `${percent}%` }} /></div>
      {pollingIssue && !progress.terminal
        ? <p role="status">We lost the connection for a moment. Trying again…</p>
        : <p>You can go back while this runs. It won&apos;t stop, and it won&apos;t start again.</p>}
      <ul className="nh-checking-flats">
        {flats.map(({ listing, stages }) => (
          <li key={listing.listing_id}>
            <h4>{listing.display_name || listing.address}</h4>
            <ol>
              {stages.map((stage) => (
                <li key={stage.label} className={`is-${stage.state}`}>
                  <i aria-hidden="true">{stage.state === "done" ? "✓" : ""}</i>{stage.label}
                  <span className="sr-only">{{ done: ", done", running: ", checking now", waiting: ", waiting" }[stage.state]}</span>
                </li>
              ))}
            </ol>
          </li>
        ))}
        {checkedListings.map((listing) => (
          <li key={listing.listing_id} className="is-reused">
            <h4>{listing.display_name || listing.address}</h4>
            <p className="nh-flat-tag">✓ Already checked</p>
            <p>We&apos;re using the results you have.</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
