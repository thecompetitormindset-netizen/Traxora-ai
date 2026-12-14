"use client";

import { signIn, useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { useEffect, Suspense } from "react";
import { useClientValue } from "@/app/lib/useClientValue";

// Signing in: one screen, like everything else.
//
// This was a two-column page selling the benefits of an account beside the
// button — a sales pitch shown to somebody who has already decided. Worse,
// the browser's back button could land you on it at any point, so the old
// interface kept reappearing after the rest of the app had moved on.
//
// Every piece of real behaviour is kept: where to go afterwards, what each
// auth error actually means, the warning about in-app browsers, and not
// bouncing somebody straight back in after they deliberately signed out.

const AUTH_ERRORS: Record<string, string> = {
  OAuthSignin:      "Could not start the sign-in. Try again.",
  OAuthCallback:    "Google did not complete the sign-in. Try again.",
  Configuration:    "Auth configuration error — check AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET in Vercel.",
  AccessDenied:     "That account was not allowed in.",
  Verification:     "That sign-in link has expired. Start again.",
  Default:          "Something went wrong signing in. Try again.",
};

/**
 * Social apps open links in their own cut-down browser, and Google refuses to
 * sign you in inside one. Saying so beforehand saves a dead end.
 */
function isInAppBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  return /FBAN|FBAV|Instagram|Twitter|LinkedInApp|MicroMessenger|WhatsApp|Telegram|Line\/|Snapchat|TikTok|Pinterest|Reddit|GSA\//
    .test(navigator.userAgent);
}

function LoginContent() {
  const { data: session } = useSession();
  const params = useSearchParams();

  const errorCode = params.get("error");
  const errorMsg = errorCode ? (AUTH_ERRORS[errorCode] ?? AUTH_ERRORS.Default) : null;
  const callbackUrl = params.get("callbackUrl") ?? "/workspace";
  const justSignedOut = params.get("signedOut");
  const inAppBrowser = useClientValue(isInAppBrowser, false);

  // Already signed in: go where they were headed, unless they just signed out
  // on purpose — in which case bouncing them back in would be maddening.
  useEffect(() => {
    if (session && !justSignedOut) window.location.href = callbackUrl;
  }, [session, justSignedOut, callbackUrl]);

  return (
    <main className="lp2">
      <div className="lp2-mid">
        <p className="lp2-brand">traxora</p>
        <h1 className="lp2-head">Sign in</h1>
        <p className="lp2-sub">
          Free, and no password — just your Google account. It keeps your
          watchlist and practice trades on whatever you next pick up.
        </p>

        {inAppBrowser && (
          <p className="lp2-warn">
            You are inside an app&apos;s own browser, and Google will not sign you in
            here. Open this page in Safari or Chrome first.
          </p>
        )}

        {errorMsg && <p className="lp2-error">{errorMsg}</p>}

        <button
          type="button"
          className="lp2-go"
          onClick={() => signIn("google", { callbackUrl }, { prompt: "select_account" })}
        >
          Continue with Google
        </button>

        <a className="lp2-skip" href="/workspace">Keep looking without an account</a>
      </div>

      <footer className="lp2-foot">
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
      </footer>
    </main>
  );
}

export default function LoginPage() {
  // useSearchParams needs a Suspense boundary or the route cannot prerender.
  return (
    <Suspense fallback={<main className="lp2" aria-busy="true" />}>
      <LoginContent />
    </Suspense>
  );
}
