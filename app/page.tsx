"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect } from "react";
import Pulse from "./workspace/Pulse";

// The front door: one screen, no scrolling.
//
// This was a long marketing page — a hero, a feature grid, a rules section, an
// FAQ and a footer. All of it argued for a product you could reach by pressing
// one button, and none of it was worth the scroll on a phone.
//
// What is left is what someone actually needs to decide whether to go in: what
// this is, in one line, and the way in. The app behind it is a single line of
// type, so a front door that takes a minute to read would be a promise the
// product does not keep.

export default function Landing() {
  const router = useRouter();
  const open = () => router.push("/workspace");

  // Warm the app's route while they read the one line, so pressing the button
  // lands on something already fetched.
  useEffect(() => { router.prefetch("/workspace"); }, [router]);

  return (
    <main className="lp2">
      {/* The same market-coloured wash the app has, so the front door and the
          room behind it feel like one place. */}
      <Pulse />
      <div className="lp2-mid">
        <p className="lp2-brand">traxora</p>

        <h1 className="lp2-head">
          Ask anything about the market.<br />
          <em>Get an answer, not a dashboard.</em>
        </h1>

        <p className="lp2-sub">
          One line of type. Companies priced below what their own audited filings
          say they are worth, explained in plain words — and anything else you
          want to ask.
        </p>

        <button type="button" onClick={open} className="lp2-go">
          Open Traxora
        </button>

        <p className="lp2-small">
          Educational only · Not financial advice
        </p>
      </div>

      <footer className="lp2-foot">
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/guide">Guide</Link>
      </footer>
    </main>
  );
}
