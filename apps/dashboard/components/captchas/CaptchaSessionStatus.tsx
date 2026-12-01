"use client";

import { useEffect, useState } from "react";

import type { CaptchaSessionView } from "@internship-agent/agent";

/** (Track 113) The open (or last) session: its phase message, the idle countdown, the outcome, and Cancel; (Track 116) the step after a solve. */
export function CaptchaSessionStatus({ session, pending, onCancel }: {
  session: CaptchaSessionView;
  pending: boolean;
  onCancel(): void;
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
  const open = session.phase !== "finished";

  return (
    <section className="panel captcha-session" aria-label="CAPTCHA session" role="status">
      <div className="captcha-session-heading">
        <h2>{session.company} — {session.title}</h2>
        {open ? (
          <button type="button" className="secondary-button" onClick={onCancel} disabled={pending}>Cancel</button>
        ) : null}
      </div>
      {session.step ? <p className="captcha-session-step" role="alert">{session.step}</p> : null}
      <p className="captcha-session-message">{session.message}</p>
      {session.challenge ? <p className="captcha-session-detail">CAPTCHA: {session.challenge}</p> : null}
      {left !== null ? (
        <p className="captcha-session-detail">The agent gives up in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} without your input; the application then stays held.</p>
      ) : null}
      {session.outcome ? <p className={`captcha-session-outcome captcha-outcome-${session.outcome.result}`}>{session.outcome.text}</p> : null}
    </section>
  );
}
