"use client";

import { useEffect, useState } from "react";

// The page takes its colour from the market.
//
// Most "vibrant" interfaces are decoration: a gradient that means nothing,
// moving because movement looks modern. This one is the market. The wash
// behind the page leans green when the indexes are up and red when they are
// down; the further they have moved, the stronger it is and the more restless
// it gets. So the screen has already told you the shape of the day before you
// have read a word of it.
//
// It is deliberately faint. A background that competes with the text would
// make a plain screen worse, and an app that shouts about a 0.2% move is
// lying with colour.

type Index = { symbol?: string; change?: number | null };

/** The indexes that stand for "the market". Gold and Bitcoin move on their
 *  own logic and a 6% Bitcoin day would drown out everything else. */
const BOARD = ["SPY", "QQQ", "DIA"];

export default function Pulse() {
  /** Where the market is, between -1 (hard down) and 1 (hard up). */
  const [lean, setLean] = useState(0);

  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const res = await fetch("/api/market/indices", { cache: "no-store" });
        if (!res.ok) return;                 // signed out, or the board is down
        const rows: unknown = await res.json();
        if (!live || !Array.isArray(rows)) return;

        const moves = (rows as Index[])
          .filter(r => BOARD.includes(String(r.symbol)))
          .map(r => r.change)
          .filter((n): n is number => typeof n === "number" && Number.isFinite(n));
        if (moves.length === 0) return;      // no colour beats a wrong one

        // The average move, where a 1% day is already a strong colour. Past 2%
        // it stops getting stronger, because the difference between a bad day
        // and a terrible one is not something a background can say.
        const avg = moves.reduce((a, b) => a + b, 0) / moves.length;
        setLean(Math.max(-1, Math.min(1, avg / 2)));
      } catch {
        // Leave the last colour up rather than flashing to neutral on a blip.
      }
    };
    read();
    const t = setInterval(read, 60_000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const strength = Math.abs(lean);
  const tint = lean >= 0 ? "--buy" : "--sell";

  return (
    <div
      className="pulse"
      aria-hidden="true"
      style={{
        // Almost nothing on a flat day, which is honest and also the most
        // common state.
        opacity: 0.24 + strength * 0.76,
        // A quiet market barely moves; a violent one is restless.
        ["--pulse-beat" as string]: `${42 - strength * 24}s`,
        // Both washes the same colour. An earlier version put the opposite
        // colour in the second one as a counterpoint, and on an up day the
        // screen read red — a decoration that contradicts the data is worse
        // than no decoration at all.
        // Sized as a share of the screen, not in rem. At a fixed pixel size a
        // phone sees only the dense middle of the wash and ends up drenched
        // in colour while a desktop gets a tasteful corner — the same code
        // reading as two different designs.
        background:
          `radial-gradient(62% 48% at 6% 2%, var(${tint}), transparent 66%),` +
          `radial-gradient(54% 42% at 96% 98%, var(${tint}), transparent 64%)`,
      }}
    />
  );
}
