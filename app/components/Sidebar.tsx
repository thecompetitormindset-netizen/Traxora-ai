// There is no rail in this app.
//
// This held a list of twenty-three destinations, a mobile tab bar and the
// sheets behind it. Every screen is reached by typing on one line now, so it
// was navigation for a structure that no longer exists — and on the pages
// that are still tools it was the last place the old interface showed
// through.
//
// It stays as a component rather than being deleted outright because
// twenty-six pages import it. Removing the import from each would be
// twenty-six edits to pages that are otherwise untouched, and every one of
// those is a chance to break a page while deleting something that already
// renders nothing. The whole implementation is gone; this is what is left.

export default function Sidebar() {
  return null;
}
