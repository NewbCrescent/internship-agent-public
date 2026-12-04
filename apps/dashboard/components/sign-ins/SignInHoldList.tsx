"use client";

import type { BrowserSessionStatus } from "@internship-agent/domain";

/** One host held by a sign-in, as plain props. */
export type SignInHoldItem = {
  host: string;
  url: string;
  jobs: Array<{ jobId: string; company: string; title: string; stoppedAt: string }>;
  session: { status: BrowserSessionStatus; detail: string; checkedAt: string } | null;
};

const STATUS_LABELS: Record<BrowserSessionStatus, string> = {
  connected: "Connected",
  signed_out: "Signed out",
  unknown: "Unknown"
};

/** A time the server and the browser print alike (no time zone of the viewer). */
function checkedAtText(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) ? `${value.slice(0, 10)} ${value.slice(11, 16)} UTC` : "unknown time";
}

/** (Track 155) The hosts whose apply page showed only sign-in choices, each with its held applications, its last sign-in state, and Sign in. */
export function SignInHoldList({ holds, sessionOpen, pending, onSignIn }: {
  holds: SignInHoldItem[];
  sessionOpen: boolean;
  pending: boolean;
  onSignIn(host: string): void;
}) {
  if (holds.length === 0) return <p className="captcha-empty">No application is held by a sign-in.</p>;
  return (
    <ul className="captcha-hold-list" aria-label="Sites held by a sign-in">
      {holds.map((hold) => (
        <li className="captcha-hold" key={hold.host}>
          <div className="captcha-hold-main">
            <strong>{hold.host}</strong>
            <span>
              {hold.jobs.length} held application(s): {hold.jobs.slice(0, 3).map((job) => `${job.company} — ${job.title}`).join("; ")}
              {hold.jobs.length > 3 ? "; …" : ""}
            </span>
            <span className="captcha-hold-meta">
              <span className="pill">{hold.session ? STATUS_LABELS[hold.session.status] : "Not signed in"}</span>
              {hold.session ? ` ${hold.session.detail} (${checkedAtText(hold.session.checkedAt)})` : ""}
            </span>
          </div>
          <button
            type="button"
            className="primary-button"
            disabled={sessionOpen || pending}
            onClick={() => onSignIn(hold.host)}
            aria-label={`Sign in at ${hold.host}`}
          >
            Sign in
          </button>
        </li>
      ))}
    </ul>
  );
}
