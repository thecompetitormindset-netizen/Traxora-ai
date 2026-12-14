// There is no top bar in this app.
//
// It carried a symbol search, a scrolling ticker tape, a theme toggle and an
// account menu across the top of every page. The search is the one line the
// whole app is built on now, the tape was motion nobody asked for, and the
// account lives in settings.
//
// Kept as a component for the same reason as the rail: the pages still import
// it, and editing twenty-six of them to remove an import that already renders
// nothing is risk without benefit.

type TopbarProps = {
  /** Pages passed this to be told about a symbol search. Nothing searches here now. */
  onSearch?: (symbol: string) => void;
};

export default function Topbar({ onSearch }: TopbarProps) {
  void onSearch;
  return null;
}
