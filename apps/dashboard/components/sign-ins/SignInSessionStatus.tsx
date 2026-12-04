"use client";

import { useEffect, useState } from "react";

import type { SignInSessionView } from "@internship-agent/agent";

const OBSERVED_TEXT: Record<"form" | "other" | "choices", string> = {
  form: "The page shows the application form.",
  other: "The page no longer shows only sign-in choices.",
  choices: "The page still shows sign-in choices."
};

/** (Track 155) The open (or last) sign-in session: its message, what the page shows, the idle countdown, the outcome, and Done or Cancel. */
export function SignInSessionStatus({ session, pending, onClose }: {
  session: SignInSessionView;
  pending: boolean;
  onClose(): void;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!session.idleDeadline) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [session.idleDeadline]);
  const left = session.idleDeadline && now !== null ? Math.max(0, Math.round((Date.parse(session.idleDeadline) - now) / 1_000)) : null;

  return (
    <section className="panel captcha-session" aria-label="Sign-in session" role="status">
      <div className="captcha-session-heading">
        <h2>{session.host}</h2>
        {session.phase === "open" ? (
          <button type="button" className="secondary-button" onClick={onClose} disabled={pending}>Done</button>
        ) : session.phase === "waiting-for-lock" ? (
          <button type="button" className="secondary-button" onClick={onClose} disabled={pending}>Cancel</button>
        ) : null}
      </div>
      <p className="captcha-session-message">{session.message}</p>
      {session.phase === "open" && session.observed ? <p className="captcha-session-detail">{OBSERVED_TEXT[session.observed]}</p> : null}
      {session.phase === "open" && left !== null ? (
        <p className="captcha-session-detail">The sign-in closes in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} without your input.</p>
      ) : null}
      {session.outcome ? <p className="captcha-session-outcome">{session.outcome.text}</p> : null}
    </section>
  );
}
