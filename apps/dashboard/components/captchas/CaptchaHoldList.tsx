"use client";

import type { CaptchaHold } from "@internship-agent/agent";
import type { CaptchaHoldKind } from "@internship-agent/domain";

const KIND_LABELS: Record<CaptchaHoldKind, string> = {
  "after-submit": "After the submit click",
  "on-form": "On the form",
  page: "Instead of the page",
  step: "On a step before the form",
  account: "Account step"
};

/** A held time the server and the browser print alike (no time zone of the viewer). */
function heldAtText(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? `${value.slice(0, 10)} ${value.slice(11, 16)} UTC` : "unknown time";
}

/** (Track 113) The applications a CAPTCHA holds, newest first, each with Solve or the reason it cannot be solved here. */
export function CaptchaHoldList({ holds, sessionOpen, pending, onSolve }: {
  holds: CaptchaHold[];
  sessionOpen: boolean;
  pending: boolean;
  onSolve(jobId: string): void;
}) {
  if (holds.length === 0) return <p className="captcha-empty">No application is held by a CAPTCHA.</p>;
  return (
    <ul className="captcha-hold-list" aria-label="Applications held by a CAPTCHA">
      {holds.map((hold) => (
        <li className="captcha-hold" key={`${hold.jobId}:${hold.runId ?? "job"}`}>
          <div className="captcha-hold-main">
            <strong>{hold.company}</strong>
            <span>{hold.title}</span>
            <span className="captcha-hold-meta">
              {hold.site || "unknown site"} · <span className="captcha-kind">{KIND_LABELS[hold.kind]}</span> · {hold.challenge} · {heldAtText(hold.heldAt)}
            </span>
            {hold.blocker ? <p className="captcha-hold-blocker">{hold.blocker}</p> : null}
          </div>
          <button
            type="button"
            className="primary-button"
            disabled={!hold.solvable || sessionOpen || pending}
            onClick={() => onSolve(hold.jobId)}
            aria-label={`Solve the CAPTCHA for ${hold.company} — ${hold.title}`}
          >
            Solve
          </button>
        </li>
      ))}
    </ul>
  );
}
