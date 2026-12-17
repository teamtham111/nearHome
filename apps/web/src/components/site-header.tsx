"use client";

import Link from "next/link";
import { Home, Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";

const links = [
  { href: "/#why-nearhome", label: "Why NearHome" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/how-flats-are-evaluated", label: "Resources" },
];

export function SiteHeader({ demoMode = false }: { demoMode?: boolean }) {
  const pathname = usePathname();
  const isHomepage = pathname === "/";
  // Once someone is working through a comparison, keep the header to just the logo so nothing pulls them away.
  const isWorkflow = pathname.startsWith("/session") || pathname.startsWith("/demo");
  // The methodology page keeps the header to the logo and one way into the product.
  const isMethod = pathname === "/how-flats-are-evaluated";
  const [open, setOpen] = useState(false);
  const visibleLinks = isHomepage
    ? [{ href: "/#how-it-works-demo", label: "How it works" }, { href: "/how-flats-are-evaluated", label: "How flats are evaluated" }]
    : links;

  return (
    <header className="sticky top-0 z-40 border-b border-[#d7e1dc]/80 bg-white/95 backdrop-blur">
      <div className="nh-page-grid flex min-h-[56px] items-center gap-3 py-2 md:min-h-[68px] md:gap-4">
        <Link href="/" className="inline-flex items-center gap-1.5 rounded-md text-[25px] font-extrabold tracking-[-1.2px] text-[#087b72] focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-2" onClick={() => setOpen(false)}>
          <Home size={21} strokeWidth={2.1} aria-hidden="true" />
          <span>nearhome<span className="text-[#e1a74e]">.</span></span>
          {demoMode && <span className="nh-badge-demo" aria-label="Demo data mode">Demo data</span>}
        </Link>

        {!isWorkflow && !isMethod && <nav className="ml-auto hidden min-w-0 flex-wrap items-center justify-end gap-7 text-[15px] text-[#344742] md:flex" aria-label="Primary navigation">
          {visibleLinks.map((link) => (
            <Link key={link.href} href={link.href} className={`py-3 font-medium underline-offset-4 transition hover:underline focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-2 ${pathname === link.href ? "text-[#087b72]" : "hover:text-[#087b72]"}`}>
              {link.label}
            </Link>
          ))}
        </nav>}

        {!isWorkflow && <Link href="/#start-comparison" onClick={(event) => { const start = isHomepage ? document.getElementById("start-comparison") : null; if (start) { event.preventDefault(); start.click(); } }} className={`${isMethod ? "ml-auto" : "ml-auto md:ml-0"} inline-flex min-h-[44px] items-center rounded-[8px] bg-[var(--pine)] px-4 text-[15px] font-semibold text-[#fffdf7] transition hover:bg-[#0f403a] md:px-5`}>
          <span className="md:hidden">Compare</span><span className="hidden md:inline">Compare your flats →</span>
        </Link>}

        {!isWorkflow && !isMethod && <button type="button" className="nh-icon-button border-[#bdcbc5] text-[#17634e] md:hidden" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? <X size={20} /> : <Menu size={20} />}
        </button>}
      </div>
      {open && !isWorkflow && !isMethod && (
        <nav className="border-t border-[#d7e1dc] bg-white px-4 py-3 md:hidden" aria-label="Mobile navigation">
          <div className="mx-auto flex max-w-7xl flex-col gap-1">
            {visibleLinks.map((link) => <Link key={link.href} href={link.href} onClick={() => setOpen(false)} className={`rounded-lg px-3 py-3 text-sm font-medium ${pathname === link.href ? "bg-teal-50 text-teal-800" : "text-slate-700"}`}>{link.label}</Link>)}
          </div>
        </nav>
      )}
    </header>
  );
}
