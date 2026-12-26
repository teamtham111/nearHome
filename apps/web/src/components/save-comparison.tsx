"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

function BookmarkIcon() {
  return (
    <svg viewBox="0 0 16 20" width="13" height="16" aria-hidden="true">
      <path d="M2 1h12v18l-6-4-6 4z" fill="currentColor" />
    </svg>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers, or a page without clipboard permission.
    try {
      const field = document.createElement("textarea");
      field.value = text;
      field.setAttribute("readonly", "");
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      const ok = document.execCommand("copy");
      field.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function comparisonLink(sessionId: string) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/session/${sessionId}/comparison`;
}

/**
 * The row above the results: the back button on the left and, once the
 * comparison is ready, "Save this comparison" on the right. Saving copies a
 * link that reopens this comparison on any device; there are no accounts.
 * "Give feedback" sits beside it.
 */
export function ResultsTopBar({ sessionId, backLabel, showSave, onFeedback }: { sessionId: string; backLabel: string; showSave: boolean; onFeedback?: () => void }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function save() {
    setState((await copyText(comparisonLink(sessionId))) ? "copied" : "failed");
  }

  return (
    <div className="nh-results-top">
      <div className="nh-results-top-row">
        <Link href={`/session/${sessionId}`} className="nh-back">{backLabel}</Link>
        {showSave && (
          <div className="nh-save">
            {onFeedback && <button type="button" className="nh-give-feedback" onClick={onFeedback}><MessageSquare size={16} aria-hidden="true" /> Give feedback</button>}
            <button type="button" className={state === "copied" ? "nh-save-button is-done" : "nh-save-button"} onClick={save} aria-describedby="nh-save-hint">
              <BookmarkIcon /> {state === "copied" ? "Link copied" : "Save this comparison"}
            </button>
            <small id="nh-save-hint" className="nh-save-hint">Get a link to reopen it later</small>
          </div>
        )}
      </div>
      {showSave && state === "copied" && (
        <p className="nh-save-note" role="status">
          <b>Link copied.</b> Paste it into your notes or a chat with yourself. It opens this comparison again on any phone or computer, no account needed. Anyone with the link can see it.
        </p>
      )}
      {showSave && state === "failed" && (
        <p className="nh-save-note" role="status">
          <b>Copy this link to save your comparison:</b> <span className="nh-save-link">{comparisonLink(sessionId)}</span> It opens this comparison again on any phone or computer. Anyone with the link can see it.
        </p>
      )}
    </div>
  );
}
