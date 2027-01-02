"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { startTransition, useCallback, useEffect, useRef, useState } from "react";
import { ComparisonView } from "@/components/comparison-view";
import { SaveActions } from "@/components/save-comparison";
import { EnrichmentProgress } from "@/components/enrichment-progress";
import { RatingPrompt } from "@/components/rating-prompt";
import { WorkflowStepper, stepperState, type WorkflowStep } from "@/components/workflow-stepper";
import { getComparison, getSession, startEnrichment, timeMissingTrips } from "@/lib/api";
import { needsCheck, newFlats, readyFlats } from "@/lib/flat-checks";
import { useSavePriorities } from "@/lib/use-save-priorities";
import { startDemoEnrichmentFixture } from "@/demo/fixtures";
import { DEMO_STEPS } from "@/demo/script";

type TerminalEnrichmentStatus = "completed" | "failed" | "cancelled";
type Job = { job_id: string; listing_ids: string[] };

const flatCount = (count: number) => `${count} new flat${count === 1 ? "" : "s"}`;

export default function SessionComparisonPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;
  const router = useRouter();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const runRequested = searchParams.get("run") === "1";
  const isDemo = searchParams.get("demo") === "1";
  const demoStep = Number(searchParams.get("demoStep") ?? "-1");
  const activeDemoStep = DEMO_STEPS[demoStep];
  const holdDemoLoading = isDemo && activeDemoStep?.id === "results-loading";
  const demoResultsStep = isDemo && activeDemoStep?.stage === 5 && activeDemoStep.id !== "results-loading";
  const autoRunTriggered = useRef(false);
  const [feedbackRequests, setFeedbackRequests] = useState(0);
  // The check this page started. One that was already running comes with the session.
  const [startedJob, setStartedJob] = useState<Job | null>(null);
  const [endedJob, setEndedJob] = useState<{ id: string; status: TerminalEnrichmentStatus } | null>(null);
  const [loadingResults, setLoadingResults] = useState(false);
  // True when this tab opened the comparison straight from a saved link,
  // rather than arriving from the flats and priorities steps.
  const [openedFromLink, setOpenedFromLink] = useState(false);

  useEffect(() => {
    if (isDemo) return;
    const visitedKey = `nearhome:visited:${sessionId}`;
    try {
      if (!runRequested && !window.sessionStorage.getItem(visitedKey)) startTransition(() => setOpenedFromLink(true));
      window.sessionStorage.setItem(visitedKey, "1");
      window.localStorage.setItem("nearhome_session_id", sessionId);
    } catch {
      /* storage blocked: the page still works without the note */
    }
  }, [isDemo, runRequested, sessionId]);

  const sessionQuery = useQuery({
    queryKey: ["session", sessionId],
    queryFn: () => getSession(sessionId),
  });
  const comparisonQuery = useQuery({
    queryKey: ["comparison", sessionId],
    queryFn: ({ signal }) => getComparison(sessionId, signal),
    enabled: Boolean(sessionId),
  });

  // Track the start request from the mutation's own callbacks rather than
  // enrich.isPending: auto-run calls mutate() during mount, and a StrictMode
  // remount detaches useMutation's observer from that in-flight mutation, so
  // its isPending would never clear and the page would stay on "Starting".
  const [enrichStarting, setEnrichStarting] = useState(false);
  const [enrichError, setEnrichError] = useState<string | null>(null);

  const enrich = useMutation({
    mutationFn: () => startEnrichment(sessionId),
    onMutate: () => {
      setEnrichStarting(true);
      setEnrichError(null);
    },
    onSuccess: (result) => {
      const session = qc.getQueryData<Awaited<ReturnType<typeof getSession>>>(["session", sessionId]);
      setEnrichStarting(false);
      setStartedJob({ job_id: result.job_id, listing_ids: (session?.listings ?? []).filter((flat) => flat.check_state !== "checked").map((flat) => flat.listing_id) });
      void qc.invalidateQueries({ queryKey: ["session", sessionId] });
    },
    onError: (error) => {
      setEnrichStarting(false);
      setEnrichError(error instanceof Error ? error.message : "The check could not be started.");
    },
  });

  const session = sessionQuery.data;
  // The server knows which flats the check is for, so its list wins once it is here.
  const latestJob = session?.active_job && (!startedJob || session.active_job.job_id === startedJob.job_id) ? session.active_job : startedJob;
  const job = latestJob && latestJob.job_id !== endedJob?.id ? latestJob : null;

  useEffect(() => {
    if (!runRequested || autoRunTriggered.current || !session || session.listing_count < 2) return;
    autoRunTriggered.current = true;
    const demoRun = isDemo || document.body.dataset.demoActive === "true";
    if (demoRun) {
      // The demo's progress and comparison are local fixtures. Do not start
      // enrichment through the normal mutation path, even if interception is late.
      startDemoEnrichmentFixture();
      startTransition(() => setStartedJob({ job_id: "demo-job", listing_ids: session.listings.map((flat) => flat.listing_id) }));
    } else if (!session.active_job && needsCheck(session)) {
      // Only a new flat starts a check. With none, the results are already here.
      enrich.mutate();
    }
    const demoEmbed = searchParams.get("demoEmbed") === "1" ? "&demoEmbed=1" : "";
    router.replace(demoRun ? `/session/${sessionId}/comparison?demo=1&demoStep=${demoStep}${demoEmbed}` : `/session/${sessionId}/comparison`, { scroll: false });
  }, [demoStep, enrich, isDemo, router, runRequested, searchParams, session, sessionId]);

  const handleEnrichmentTerminal = useCallback(
    (status: TerminalEnrichmentStatus, jobId: string) => {
      if (holdDemoLoading && jobId === "demo-job") return;
      setLoadingResults(true);
      setEndedJob({ id: jobId, status });
      setStartedJob(null);
      void Promise.all([
        qc.refetchQueries({ queryKey: ["comparison", sessionId] }),
        qc.refetchQueries({ queryKey: ["session", sessionId] }),
      ]).finally(() => setLoadingResults(false));
    },
    [holdDemoLoading, qc, sessionId],
  );

  useEffect(() => {
    if (demoResultsStep) startTransition(() => setStartedJob(null));
  }, [demoResultsStep, startedJob]);

  // A trip added in step 1 has no times yet. Work them out here, once, while the rest is on show.
  const tripsToTime = isDemo || job || enrichStarting ? [] : comparisonQuery.data?.trips_to_time ?? [];
  const tripsKey = tripsToTime.join("|");
  const triedTrips = useRef("");
  const [timingTrips, setTimingTrips] = useState(0);
  useEffect(() => {
    if (!tripsKey || triedTrips.current === tripsKey) return;
    triedTrips.current = tripsKey;
    startTransition(() => setTimingTrips(tripsKey.split("|").length));
    void timeMissingTrips(sessionId)
      .then(() => qc.refetchQueries({ queryKey: ["comparison", sessionId] }))
      // The trips section says which times are missing.
      .catch(() => undefined)
      .finally(() => setTimingTrips(0));
  }, [qc, sessionId, tripsKey]);

  const priorities = useSavePriorities(sessionId);
  async function goTo(step: WorkflowStep) {
    await priorities.flush();
    router.push(isDemo ? `/session/${sessionId}?${searchParams}` : `/session/${sessionId}?step=${step === "profile" ? "priorities" : "flats"}`);
  }

  if (sessionQuery.isPending) {
    return <div className="nh-workflow-grid"><p className="nh-card text-sm text-slate-600" role="status">Loading comparison…</p></div>;
  }

  if (sessionQuery.isError || !session) {
    return (
      <div className="nh-workflow-grid space-y-3">
        <Link href={`/session/${sessionId}?step=flats`} className="nh-back">← Back to your flats</Link>
        <p className="text-sm text-red-600" role="alert">
          {String(sessionQuery.error?.message ?? "Unable to load comparison")}
        </p>
      </div>
    );
  }

  const isChecking = isDemo ? !demoResultsStep && Boolean(job) : enrichStarting || Boolean(job);
  // The walkthrough's sample flats always have their results.
  const ready = isDemo ? session.listings : readyFlats(session);
  const fresh = isDemo ? [] : newFlats(session);
  const partly = isDemo ? [] : session.listings.filter((flat) => flat.check_state === "incomplete");
  const inCheck = job?.listing_ids ?? fresh.map((flat) => flat.listing_id);
  const checking = session.listings.filter((flat) => inCheck.includes(flat.listing_id));
  const reused = session.listings.filter((flat) => !inCheck.includes(flat.listing_id) && ready.includes(flat));
  const profile = session.buyer_profile;
  const problem = enrichError ?? (endedJob?.status === "failed" && fresh.length > 0 ? "The last check didn't finish. Please try again." : null);

  const comparison = !isChecking && !loadingResults && ready.length >= 2 && !comparisonQuery.isError ? comparisonQuery.data : undefined;
  let title = "Your comparison";
  let lead = "";
  if (isChecking) {
    title = reused.length ? `Checking your new flat${checking.length === 1 ? "" : "s"}` : "Checking your flats";
    lead = reused.length
      ? `Your other ${reused.length === 1 ? "flat is" : `${reused.length} flats are`} already done, so this is shorter than the first time.`
      : "Most comparisons are ready in a minute or two.";
  } else if (ready.length < 2) {
    title = "Your comparison isn't ready yet";
    lead = "We need results for at least two flats.";
  }

  return (
    <>
      <WorkflowStepper
        current="compare"
        {...stepperState({
          priorities: priorities.picked?.length ?? profile?.priorities?.length ?? 0, trips: profile?.important_locations?.length ?? 0,
          flats: session.listing_count, fresh: fresh.length, ready: ready.length, checking: isChecking,
        })}
        onGo={isDemo ? undefined : (step) => void goTo(step)}
      />
      {/* The comparison opens straight on the best match, so its heading is for screen readers only. */}
      {comparison && <h2 className="sr-only">{title}</h2>}
      <div className={`nh-workflow-grid space-y-7 ${comparison ? "nh-results pb-8 sm:pb-10" : "py-8 sm:py-10"}`}>
        {comparison ? (
          openedFromLink && <p className="nh-saved-banner"><b>Your saved comparison</b>Your flats and priorities are as you left them.</p>
        ) : (
          <div className="space-y-4">
            <button type="button" className="nh-back" onClick={() => void goTo("listings")}>← Back to your flats</button>
            <div className="mt-1">
              <h2 className="mt-1 text-3xl font-bold tracking-tight text-blue-950">{title}</h2>
              {lead && <p className="mt-1 text-slate-600">{lead}</p>}
            </div>
          </div>
        )}

        {isChecking ? (
          job ? (
            <EnrichmentProgress
              key={job.job_id}
              sessionId={sessionId}
              jobId={job.job_id}
              listings={checking}
              checkedListings={reused}
              buyerProfile={profile}
              onTerminal={handleEnrichmentTerminal}
            />
          ) : <section className="nh-card text-sm text-slate-600" role="status">Starting the check…</section>
        ) : loadingResults || (comparisonQuery.isPending && ready.length >= 2) ? (
          <div className="nh-card text-sm text-slate-600" role="status">Preparing your comparison…</div>
        ) : ready.length < 2 ? (
          <section className="nh-card space-y-3">
            {problem && <p className="text-sm text-red-600" role="alert">{problem}</p>}
            {session.listing_count < 2 ? (
              <>
                <p>Add {2 - session.listing_count === 1 ? "one more flat" : "two flats"} to compare.</p>
                <button type="button" className="nh-primary" onClick={() => void goTo("listings")}>Add a flat</button>
              </>
            ) : (
              <button type="button" className="nh-primary" onClick={() => enrich.mutate()}>Check {flatCount(fresh.length)}</button>
            )}
          </section>
        ) : !comparison ? (
          <div className="nh-card text-sm text-red-600" role="alert">
            {String(comparisonQuery.error?.message ?? "Unable to load comparison")}
          </div>
        ) : (
          <>
            {fresh.length > 0 ? (
              <div className="nh-news">
                <p>
                  <b>{fresh.length === 1 ? `${fresh[0].display_name || fresh[0].address} isn't` : `${fresh.length} flats aren't`} in here yet.</b>{" "}
                  {problem ? <span role="alert">{problem}</span> : `Check to add ${fresh.length === 1 ? "it" : "them"}.`}
                </p>
                <button type="button" className="nh-primary" onClick={() => enrich.mutate()}>Check {flatCount(fresh.length)} →</button>
              </div>
            ) : partly.length > 0 && (
              <div className="nh-news">
                <p>
                  <b>Some results are missing for {partly.map((flat) => flat.display_name || flat.address).join(" and ")}.</b>{" "}
                  {enrichError && <span role="alert">{enrichError}</span>}
                </p>
                <button type="button" className="nh-secondary" onClick={() => enrich.mutate()}>Try those again</button>
              </div>
            )}
            {timingTrips > 0 && <p className="nh-news" role="status"><span><span className="nh-busy" aria-hidden="true" />Working out {timingTrips} trip{timingTrips === 1 ? "" : "s"}. Everything else is ready.</span></p>}
            <ComparisonView
              data={comparison}
              session={session}
              onPriorities={isDemo || !profile ? undefined : priorities.save}
              tripsSessionId={isDemo || !profile ? undefined : sessionId}
              actions={isDemo ? undefined : <SaveActions sessionId={sessionId} onFeedback={comparison.demo_mode ? undefined : () => setFeedbackRequests((count) => count + 1)} />}
            />
            {!isDemo && !comparison.demo_mode && <RatingPrompt sessionId={sessionId} requests={feedbackRequests} />}
          </>
        )}
      </div>
    </>
  );
}
