"use client";

import { startTransition, useCallback, useEffect, useRef, useState } from "react";

import { DEMO_CHAPTERS, DEMO_STEPS, demoChapterIndex, demoChapterSteps } from "@/demo/script";

const FIRST_STEP = Math.max(0, DEMO_STEPS.findIndex((step) => step.id === DEMO_CHAPTERS[0].first));
const chapterStart = (chapter: number) => Math.max(0, DEMO_STEPS.findIndex((step) => step.id === DEMO_CHAPTERS[chapter].first));
const visibleSteps = (chapter: number) => demoChapterSteps(chapter).filter((index) => index >= FIRST_STEP);

/** Scrolls to the demo and opens one of its four stages (0 to 3). */
export function openDemoStage(stage: number) {
  window.dispatchEvent(new CustomEvent("nearhome-demo-stage", { detail: stage }));
}

export function InlineDemo() {
  const [show, setShow] = useState(false);
  const [step, setStep] = useState(FIRST_STEP);
  const [playing, setPlaying] = useState(false);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const pendingStep = useRef<number | null>(null);
  const ready = useRef(false);

  useEffect(() => {
    // The walkthrough runs in this frame; never embed a copy inside itself.
    if (new URLSearchParams(window.location.search).get("demoEmbed") !== "1") startTransition(() => setShow(true));
  }, []);

  const send = useCallback((message: { action: "go" | "play" | "pause"; step?: number }) => {
    const target = frame.current?.contentWindow;
    if (!target || !ready.current) {
      if (message.action === "go") pendingStep.current = message.step ?? null;
      return;
    }
    target.postMessage({ type: "nearhome-demo-control", ...message }, window.location.origin);
  }, []);

  const go = useCallback((index: number) => {
    const next = Math.max(FIRST_STEP, Math.min(DEMO_STEPS.length - 1, index));
    setStep(next);
    setPlaying(false);
    send({ action: "go", step: next });
  }, [send]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type !== "nearhome-demo-state") return;
      if (!ready.current) {
        ready.current = true;
        if (pendingStep.current !== null && pendingStep.current !== event.data.step) {
          const wanted = pendingStep.current;
          pendingStep.current = null;
          send({ action: "go", step: wanted });
          return;
        }
        pendingStep.current = null;
      }
      if (typeof event.data.step === "number") setStep(event.data.step);
      setPlaying(Boolean(event.data.playing));
    };
    const onStage = (event: Event) => {
      const stage = Number((event as CustomEvent).detail);
      if (Number.isInteger(stage) && DEMO_CHAPTERS[stage]) go(chapterStart(stage));
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("nearhome-demo-stage", onStage);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("nearhome-demo-stage", onStage);
    };
  }, [go, send]);

  const chapter = demoChapterIndex(step);
  const steps = visibleSteps(chapter);
  const togglePlay = () => {
    setPlaying(!playing);
    send({ action: playing ? "pause" : "play" });
  };

  return (
    <section className="nh-v2-shell nh-demo2" id="how-it-works-demo" aria-labelledby="inline-demo-heading">
      <h2 className="nh-v2-h2" id="inline-demo-heading">Try a comparison, step by step</h2>
      <p className="nh-v2-sub">Pick a stage, then click through each step. Everything before it is already filled in with two sample flats.</p>
      <div className="nh-demo2-stages" role="tablist" aria-label="Demo stages">
        {DEMO_CHAPTERS.map((item, index) => (
          <button key={item.name} type="button" role="tab" aria-selected={chapter === index} className={chapter === index ? "is-on" : ""} onClick={() => go(chapterStart(index))}>
            <span aria-hidden="true">{index + 1}</span>{item.name}
          </button>
        ))}
      </div>
      <div className="nh-demo2-body">
        <aside className="nh-demo2-side" aria-label={`Steps in ${DEMO_CHAPTERS[chapter].name}`}>
          <ol>
            {steps.map((index, position) => {
              const state = index < step ? "is-done" : index === step ? "is-on" : "";
              return (
                <li key={DEMO_STEPS[index].id} className={state}>
                  <button type="button" onClick={() => go(index)} aria-current={index === step ? "step" : undefined}>
                    <span className="nh-demo2-mark" aria-hidden="true">{index < step ? "✓" : position + 1}</span>
                    <span className="nh-demo2-caption">{DEMO_STEPS[index].caption}</span>
                  </button>
                  {index === step && <p className="nh-demo2-why">{DEMO_STEPS[index].why}</p>}
                </li>
              );
            })}
          </ol>
          <div className="nh-demo2-bar">
            <button type="button" className="nh-back" onClick={() => go(step - 1)} disabled={step <= FIRST_STEP}>← Back</button>
            <button type="button" className="nh-demo2-next" onClick={() => go(step + 1)} disabled={step >= DEMO_STEPS.length - 1}>Next step →</button>
          </div>
          <button type="button" className="nh-demo2-play" onClick={togglePlay} aria-pressed={playing}>
            <span aria-hidden="true">{playing ? "❚❚" : "▶"}</span> {playing ? "Pause" : "Autoplay"}
          </button>
        </aside>
        <div className="nh-demo2-frame">
          {show ? (
            <iframe
              ref={frame}
              src={`${DEMO_STEPS[FIRST_STEP].route}?demo=1&demoStep=${FIRST_STEP}&demoEmbed=1`}
              title="Interactive NearHome walkthrough"
              loading="lazy"
              sandbox="allow-scripts allow-same-origin allow-forms"
              allow="clipboard-read; clipboard-write"
            />
          ) : (
            <div className="nh-demo2-loading" aria-hidden="true" />
          )}
        </div>
        <div className="nh-demo2-mobile">
          <div className="nh-demo2-mstep" aria-live="polite">
            <small>{DEMO_CHAPTERS[chapter].name} · step {Math.max(1, steps.indexOf(step) + 1)} of {steps.length}</small>
            <b>{DEMO_STEPS[step].caption}</b>
            <p>{DEMO_STEPS[step].why}</p>
            <details>
              <summary>All steps in this stage</summary>
              <ol>
                {steps.map((index) => (
                  <li key={DEMO_STEPS[index].id}><button type="button" onClick={() => go(index)} aria-current={index === step ? "step" : undefined}>{DEMO_STEPS[index].caption}</button></li>
                ))}
              </ol>
            </details>
          </div>
          <div className="nh-demo2-mbar">
            <button type="button" className="nh-back" onClick={() => go(step - 1)} disabled={step <= FIRST_STEP} aria-label="Previous step">←</button>
            <button type="button" className="nh-demo2-play" onClick={togglePlay} aria-pressed={playing}>
              <span aria-hidden="true">{playing ? "❚❚" : "▶"}</span> {playing ? "Pause" : "Autoplay"}
            </button>
            <button type="button" className="nh-demo2-next" onClick={() => go(step + 1)} disabled={step >= DEMO_STEPS.length - 1}>Next →</button>
          </div>
          <a className="nh-demo2-full" href={`${DEMO_STEPS[step].route}?demo=1&demoStep=${step}`}>Open full screen <span aria-hidden="true">⤢</span></a>
        </div>
      </div>
    </section>
  );
}
