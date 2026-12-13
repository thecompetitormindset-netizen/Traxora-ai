import type { SectionId } from "./sections";

// One mark per section.
//
// Twenty-three names in a list is a wall of text to read every time; the same
// twenty-three with a shape beside each becomes something you recognise rather
// than something you read. They are deliberately plain — one weight, one
// style, drawn on the same 24-unit grid — so the screen reads as one set
// rather than twenty-three decisions.
//
// Everything is stroked in currentColor, so a mark takes the colour of
// whatever it sits in and stays right in every theme.

const S = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

const svg = (children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" {...S}>{children}</svg>
);

export const SECTION_ICON: Record<SectionId, React.ReactNode> = {
  // ── Trade ─────────────────────────────────────────────────────────────────
  overview: svg(<>
    <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2" />
    <rect x="13" y="3.5" width="7.5" height="7.5" rx="2" />
    <rect x="3.5" y="13" width="7.5" height="7.5" rx="2" />
    <rect x="13" y="13" width="7.5" height="7.5" rx="2" />
  </>),
  signals: svg(<>
    <path d="M3 16.5 8 10l3.5 4L21 4" />
    <path d="M16.5 4H21v4.5" />
  </>),
  options: svg(<>
    <path d="M4 20V9M9.5 20V4M15 20v-7M20.5 20V11" />
  </>),
  practice: svg(<>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="3.5" />
    <circle cx="12" cy="12" r="0.6" fill="currentColor" />
  </>),
  journal: svg(<>
    <path d="M5.5 4.5A1.5 1.5 0 0 1 7 3h12v18H7a1.5 1.5 0 0 0-1.5 1.5z" />
    <path d="M9 7.5h6M9 11.5h6" />
  </>),

  // ── Markets ───────────────────────────────────────────────────────────────
  markets: svg(<>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.5 12h17M12 3.5c2.6 2.7 2.6 14.3 0 17M12 3.5c-2.6 2.7-2.6 14.3 0 17" />
  </>),
  stocks: svg(<>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5 21 21" />
    <path d="M8 12l2-2.5 2 2 2.5-3" />
  </>),
  value: svg(<>
    <path d="M12 2.5 21 8v8l-9 5.5L3 16V8z" />
    <path d="M12 8.5v7M14.5 10h-3.8a1.6 1.6 0 0 0 0 3.2h2.6a1.6 1.6 0 0 1 0 3.2H9.5" />
  </>),
  earnings: svg(<>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </>),
  news: svg(<>
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h12v12.5A2.5 2.5 0 0 0 19.5 20H6a2.5 2.5 0 0 1-2.5-2.5z" />
    <path d="M17 9h3.5v8.5a2.5 2.5 0 0 1-2.5 2.5" />
    <path d="M7 9h6M7 12.5h6M7 16h4" />
  </>),
  futures: svg(<>
    <path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z" />
    <path d="M3.5 7.5 12 12l8.5-4.5M12 12v9" />
  </>),
  sports: svg(<>
    <path d="M7 4h10v3a5 5 0 0 1-10 0z" />
    <path d="M7 5H4.5v1.5A3.5 3.5 0 0 0 8 10M17 5h2.5v1.5A3.5 3.5 0 0 1 16 10" />
    <path d="M12 12v4M8.5 20h7M10 20c0-2 .8-4 2-4s2 2 2 4" />
  </>),
  listings: svg(<>
    <path d="M12 3v6M12 15v6M3 12h6M15 12h6" />
    <circle cx="12" cy="12" r="3" />
  </>),
  mood: svg(<>
    <path d="M3.5 17a8.5 8.5 0 1 1 17 0" />
    <path d="M12 17 16.5 9.5" />
    <circle cx="12" cy="17" r="1.2" fill="currentColor" stroke="none" />
  </>),
  companies: svg(<>
    <path d="M3.5 20.5V8l6-3v15.5" />
    <path d="M9.5 20.5V11l5-2v11.5" />
    <path d="M14.5 20.5v-6l6-2.5v8.5" />
    <path d="M2.5 20.5h19" />
  </>),

  // ── Research ──────────────────────────────────────────────────────────────
  compare: svg(<>
    <path d="M12 3.5v17" />
    <path d="M7 8.5 3.5 15h7zM17 8.5 13.5 15h7z" />
    <path d="M5 6.5h4M15 6.5h4" />
  </>),
  results: svg(<>
    <path d="M4 20h16" />
    <rect x="5.5" y="12" width="3.5" height="8" rx="1" />
    <rect x="10.5" y="7.5" width="3.5" height="12.5" rx="1" />
    <rect x="15.5" y="4" width="3.5" height="16" rx="1" />
  </>),
  history: svg(<>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
    <path d="M3.5 4.5V9H8" />
    <path d="M12 7.5V12l3 2" />
  </>),
  intelligence: svg(<>
    <path d="M9 18.5h6M10 21h4" />
    <path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2h5c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z" />
  </>),
  ask: svg(<>
    <path d="M20.5 12.5c0 4-3.8 7-8.5 7-1 0-2-.1-2.9-.4L4 21l1.3-3.6A6.9 6.9 0 0 1 3.5 12.5c0-4 3.8-7 8.5-7s8.5 3 8.5 7Z" />
    <path d="M9 11.5h6M9 14.5h3.5" />
  </>),

  // ── Account ───────────────────────────────────────────────────────────────
  alerts: svg(<>
    <path d="M6 10a6 6 0 1 1 12 0c0 4 1.5 5.5 1.5 5.5h-15S6 14 6 10Z" />
    <path d="M10 19a2 2 0 0 0 4 0" />
  </>),
  guide: svg(<>
    <path d="M12 6.5C10.5 5 8.5 4.5 3.5 4.5v13c5 0 7 .5 8.5 2 1.5-1.5 3.5-2 8.5-2v-13c-5 0-7 .5-8.5 2Z" />
    <path d="M12 6.5v13" />
  </>),
  settings: svg(<>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3 5.5 5.5" />
  </>),
};

/** The chevron that turns when a block opens. */
export const Chevron = ({ open }: { open: boolean }) => (
  <svg
    viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" {...S}
    style={{
      transform: open ? "rotate(90deg)" : "none",
      transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
    }}
  >
    <path d="M9 5l7 7-7 7" />
  </svg>
);
