"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** A small heading with an "i": hovering over it, or tapping the "i", explains it. With `htmlFor` it labels a field instead. */
export function InfoTitle({ title, info, htmlFor }: { title: string; info: ReactNode; htmlFor?: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<"hovered" | "tapped" | null>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(null); };
    const onDown = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(null); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open]);
  return (
    <div ref={box} className="nh-info-title" onPointerLeave={(event) => { if (event.pointerType === "mouse") setOpen(null); }}>
      <span onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen((now) => now ?? "hovered"); }}>
        {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <h4>{title}</h4>}
        <button type="button" className="nh-mp-info" aria-label={`What this means: ${title}`} aria-expanded={open !== null} aria-describedby={open ? id : undefined} onClick={() => setOpen((now) => (now === "tapped" ? null : "tapped"))}><i aria-hidden="true">i</i></button>
      </span>
      {open && <div id={id} role="tooltip" className="nh-mp-tip">{info}</div>}
    </div>
  );
}
