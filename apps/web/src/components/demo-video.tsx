"use client";

import { useEffect, useRef } from "react";

/**
 * The homepage demo: a silent, captioned video of two real listings being compared.
 * It plays once when it scrolls into view, unless the visitor prefers reduced motion
 * or has already used the controls.
 */
export function DemoVideo() {
  const video = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const element = video.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        if (element.paused && element.currentTime === 0) {
          element.play().catch(() => {
            /* The browser blocked autoplay: the poster and controls stay. */
          });
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="nh-v2-shell nh-demo-video" id="how-it-works-demo" aria-labelledby="demo-video-heading">
      <h2 className="nh-v2-h2" id="demo-video-heading">See how it works</h2>
      <p className="nh-v2-sub">Two real listings from PropertyGuru and 99.co, pasted in and compared. About two minutes, no sound.</p>
      <video
        ref={video}
        controls
        muted
        playsInline
        preload="none"
        poster="/demo-video/poster.jpg"
        width={1920}
        height={1080}
        aria-label="Silent, captioned demo: set your priorities and trips, paste two flat listings and correct their details, then compare them on value for money, investment potential, public transport, driving, nearby amenities, schools and your trips, with a map for each place."
      >
        <source src="/demo-video/nearhome-demo.mp4" type="video/mp4" />
      </video>
    </section>
  );
}
