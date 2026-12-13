// Every section of the app, in one list.
//
// This is the only place the workspace's contents are declared: the group
// pills, the section tabs and the lazy imports all read from here, so a
// section cannot appear in one and be missing from another.

export type SectionId =
  | "overview" | "signals" | "options" | "practice" | "journal"
  | "markets" | "stocks" | "futures" | "sports" | "earnings" | "listings"
  | "news" | "mood" | "companies" | "value"
  | "compare" | "results" | "history" | "intelligence" | "ask"
  | "alerts" | "guide" | "settings";

export type Section = {
  id: SectionId;
  /** What the tab says. */
  label: string;
  /** One line under the heading, so a section explains itself. */
  blurb: string;
  /** The route this section exists at on its own, kept for deep links. */
  route: string;
};

export type Group = {
  id: "trade" | "markets" | "research" | "account";
  label: string;
  sections: Section[];
};

export const GROUPS: Group[] = [
  {
    id: "trade", label: "Trade",
    sections: [
      { id: "overview",     label: "Overview",   blurb: "Positions, balances and what moved today.",                 route: "/dashboard" },
      { id: "signals",      label: "Signals",    blurb: "What the scoring makes of the market right now.",           route: "/analysis" },
      { id: "options",      label: "Options",    blurb: "Chains, spreads and what a contract actually costs.",       route: "/options" },
      { id: "practice",     label: "Practice",   blurb: "Trade with fake money and keep the lesson.",                route: "/paper" },
      { id: "journal",      label: "Journal",    blurb: "What you did, and what you were thinking at the time.",     route: "/journal" },
    ],
  },
  {
    id: "markets", label: "Markets",
    sections: [
      { id: "markets",      label: "Market",     blurb: "Indices, sectors and the shape of the session.",            route: "/market" },
      { id: "stocks",       label: "Stocks",     blurb: "Search any listed company or coin.",                        route: "/explore" },
      { id: "value",        label: "Undervalued", blurb: "Cheap against their own audited filings — and why.",        route: "/value" },
      { id: "earnings",     label: "Earnings",   blurb: "Who reports, when, and what is expected.",                  route: "/earnings" },
      { id: "news",         label: "News",       blurb: "Headlines, with the ticker they concern.",                   route: "/news" },
      { id: "futures",      label: "Futures",    blurb: "Contracts, roll dates and what each one controls.",          route: "/futures" },
      { id: "sports",       label: "Sports",     blurb: "Games, lineups, box scores and the market's line.",         route: "/sports" },
      { id: "listings",     label: "New listings", blurb: "Companies arriving on the market.",                       route: "/ipo" },
      { id: "mood",         label: "Market mood", blurb: "Whether the market is fearful or complacent.",             route: "/market-sentiment" },
      { id: "companies",    label: "Top companies", blurb: "The large caps, by sector.",                             route: "/top-companies" },
    ],
  },
  {
    id: "research", label: "Research",
    sections: [
      { id: "compare",      label: "Compare",    blurb: "Two companies side by side.",                               route: "/compare" },
      { id: "results",      label: "Results",    blurb: "How the signals actually did, graded against outcomes.",    route: "/strategy" },
      { id: "history",      label: "History",    blurb: "Everything this app has said, and when.",                   route: "/history" },
      { id: "intelligence", label: "Intelligence", blurb: "The deeper read on a name.",                              route: "/intelligence" },
      { id: "ask",          label: "Ask AI",     blurb: "Ask a question in plain words.",                            route: "/chat" },
    ],
  },
  {
    id: "account", label: "Account",
    sections: [
      { id: "alerts",       label: "Alerts",     blurb: "What you asked to be told about.",                          route: "/notifications" },
      { id: "guide",        label: "Guide",      blurb: "How each part of this works.",                              route: "/guide" },
      { id: "settings",     label: "Settings",   blurb: "Keys, preferences and your account.",                       route: "/settings" },
    ],
  },
];

export const ALL_SECTIONS: Section[] = GROUPS.flatMap(g => g.sections);

export const SECTION_BY_ID = new Map(ALL_SECTIONS.map(s => [s.id, s]));

export function groupOf(id: SectionId): Group | undefined {
  return GROUPS.find(g => g.sections.some(s => s.id === id));
}

/** The two things that open as overlays rather than panels. */
export const OVERLAYS = [
  { label: "Morning brief", event: "traxora-show-briefing", hint: "The day's summary" },
  { label: "Deep scan",     event: "traxora-open-scanner",  hint: "Scan the market now" },
] as const;
