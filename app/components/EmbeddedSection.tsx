"use client";

import { createContext, useContext } from "react";

// Lets a page render as a panel inside the unified workspace instead of as a
// page of its own.
//
// Every app page is built the same way: a paywall guard, then a sidebar, then a
// main element holding a top bar and the page's content. That is right when the
// page IS the screen, and wrong when twenty of them share one screen — the
// workspace would draw twenty sidebars and twenty top bars.
//
// The alternative was to split every page into a content component and a
// wrapper, which is thirty files of mechanical edits to pages that currently
// work. Changing the chrome to stand down when it is nested is three files, and
// it leaves every existing route behaving exactly as it did. The pages
// themselves do not know or care which way they are being rendered.

const EmbeddedContext = createContext(false);

/** True when this subtree is a panel inside the workspace, not a page. */
export function useEmbedded(): boolean {
  return useContext(EmbeddedContext);
}

export function EmbeddedProvider({ children }: { children: React.ReactNode }) {
  return <EmbeddedContext.Provider value={true}>{children}</EmbeddedContext.Provider>;
}
