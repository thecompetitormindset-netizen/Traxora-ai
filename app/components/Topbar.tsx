"use client";

// The way home from every tool.
//
// The old top bar carried a symbol search, a scrolling ticker tape, a theme
// toggle and an account menu, and it went when the app moved behind one line
// of type. But nothing replaced it on the tool pages, so opening the journal
// or the practice account left you on a page with no way back except the
// browser's own button, which a phone often hides.
//
// This is the smallest thing that fixes that: the name of the app, which takes
// you back to the asking line, and the few tools people move between, as one
// bar that stays at the top while the page scrolls. It sits inside whatever
// padding the page already has, so none of the pages that render it had to
// change.

import Link from "next/link";
import { usePathname } from "next/navigation";

type TopbarProps = {
  /** Pages passed this to be told about a symbol search. Nothing searches here now. */
  onSearch?: (symbol: string) => void;
};

const PLACES: { href: string; label: string }[] = [
  { href: "/workspace", label: "Ask" },
  { href: "/paper", label: "Practice" },
  { href: "/journal", label: "Journal" },
  { href: "/options", label: "Options" },
  { href: "/compare", label: "Compare" },
  { href: "/strategy", label: "Results" },
  { href: "/notifications", label: "Alerts" },
  { href: "/settings", label: "Settings" },
];

export default function Topbar({ onSearch }: TopbarProps) {
  void onSearch;
  const path = usePathname() ?? "";
  const here = (href: string) => path === href || path.startsWith(`${href}/`);

  return (
    <header className="tx-top">
      <Link href="/workspace" className="tx-top-home" aria-label="Back to Traxora">
        <span className="tx-top-mark" aria-hidden="true">T</span>
        <span className="tx-top-word">traxora</span>
      </Link>
      <nav className="tx-top-nav" aria-label="Tools">
        {PLACES.map(p => (
          <Link
            key={p.href}
            href={p.href}
            className={`tx-top-link${here(p.href) ? " is-here" : ""}`}
            aria-current={here(p.href) ? "page" : undefined}
          >
            {p.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
