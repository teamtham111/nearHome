let ride = 0;

/**
 * Scrolls smoothly to a section and follows it, because the maps above it can load late and push it
 * down. Scrolling, tapping or pressing a key takes over at any time.
 */
export function glide(section: string) {
  const el = document.getElementById(section);
  if (!el) return;
  const me = ++ride;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let stopped = false;
  const stop = () => { stopped = true; };
  const events = ["wheel", "touchstart", "keydown", "pointerdown"];
  // The tap that started this must not stop it.
  const arm = window.setTimeout(() => events.forEach((event) => window.addEventListener(event, stop, { once: true, passive: true })), 60);
  const done = () => { window.clearTimeout(arm); events.forEach((event) => window.removeEventListener(event, stop)); };
  const goal = () => {
    const gap = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    return Math.min(Math.max(0, el.getBoundingClientRect().top + window.scrollY - gap), document.documentElement.scrollHeight - window.innerHeight);
  };
  const from = window.scrollY;
  const began = performance.now();
  const length = calm ? 0 : Math.min(1500, Math.max(600, 450 + Math.abs(goal() - from) * 0.22));
  const step = () => {
    if (stopped || me !== ride) { done(); return; }
    const t = length ? Math.min(1, (performance.now() - began) / length) : 1;
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
    const to = t < 1 ? from + (goal() - from) * eased : goal();
    if (Math.abs(to - window.scrollY) > 0.5) window.scrollTo({ top: to, behavior: "instant" });
    if (performance.now() - began < length + 2500) requestAnimationFrame(step);
    else done();
  };
  step();
}
