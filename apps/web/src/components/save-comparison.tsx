"use client";

import { MessageSquare } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
 * "Feedback" and "Save this comparison", beside the best match. Saving copies a link that reopens this
 * comparison on any device; there are no accounts. The note under the buttons floats, so a tap
 * anywhere else or Esc closes it.
 */
export function SaveActions({ sessionId, onFeedback }: { sessionId: string; onFeedback?: () => void }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const [noteOpen, setNoteOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  async function save() {
    setState((await copyText(comparisonLink(sessionId))) ? "copied" : "failed");
    setNoteOpen(true);
  }

  useEffect(() => {
    if (!noteOpen) return;
    const tap = (event: Event) => { if (!box.current?.contains(event.target as Node)) setNoteOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") setNoteOpen(false); };
    document.addEventListener("click", tap, true);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("click", tap, true); document.removeEventListener("keydown", key); };
  }, [noteOpen]);

  const saveLabel = state === "copied" ? "Link copied" : "Save this comparison";
  return (
    <div className="nh-save" ref={box}>
      {onFeedback && <button type="button" className="nh-give-feedback" aria-label="Feedback" onClick={onFeedback}><MessageSquare size={16} aria-hidden="true" /> Feedback</button>}
      <button type="button" className={state === "copied" ? "nh-save-button is-done" : "nh-save-button"} aria-label={saveLabel} onClick={save}>
        <BookmarkIcon /> {saveLabel}
      </button>
      {noteOpen && (
        <p className="nh-save-note" role="status">
          {state === "copied"
            ? <><b>Link copied.</b> Paste it into your notes or a chat with yourself. It opens this comparison again on any phone or computer, no account needed. Anyone with the link can see it.</>
            : <><b>Copy this link to save your comparison:</b> <span className="nh-save-link">{comparisonLink(sessionId)}</span> It opens this comparison again on any phone or computer. Anyone with the link can see it.</>}
        </p>
      )}
    </div>
  );
}
