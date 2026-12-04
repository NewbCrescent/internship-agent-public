import type { DatabaseSync } from "node:sqlite";

import {
  getBrowserSession,
  getDiscoverySkip,
  listApplicationEvents,
  listBrowserRuns,
  listJobSummaries,
  logApplicationEvent
} from "@internship-agent/db";
import { SIGN_IN_HOST, signInSiteKey, type BrowserSession } from "@internship-agent/domain";

import { isSignInChoicesStop } from "./application-holds";

/**
 * (Track 155) Applications held because their apply page offered only sign-in
 * choices (Microsoft Careers' apply page, Track 153), grouped by that page's
 * host. The dashboard's Sign-ins tab lists them; the start step waits on a
 * listed host instead of spending a run on each new posting there; once the
 * candidate signed in, the host's holds are requeued so the next pass starts
 * them again. Database reads and one event per requeued job; no browser.
 */

// (same literals as pipeline-orchestrator.ts; not imported, to avoid a cycle)
const AUTOMATIC_RUN_EVENT = "Automatic browser run ";
const AUTOMATIC_RETRY = "Automatic run retried after a fix: ";
const VERDICT_REOPEN = "Reopened on the candidate's verdict that it was not submitted: ";
const TARGET_SKIP = "Not pursued for your target: ";

/**
 * Logged on each held job once the candidate signed in at its host. It starts with the retry prefix, so the start step,
 * the start-reason reader, and the hold observation (RETRIED_AFTER_FIX) treat it as a retry after a fix.
 */
export const SIGNED_IN_REQUEUE_PREFIX = "Automatic run retried after a fix: you signed in at ";

const STOP_URL = /^Automatic browser run needs you: No application form was reached at (\S+): the page shows only sign-in choices \(/;

/** The stop page's address and lower-cased host of a sign-in-choices stop, or null for any other event. */
export function signInStopHost(detail: string | null | undefined): { url: string; host: string } | null {
  if (!isSignInChoicesStop(detail)) return null;
  const url = STOP_URL.exec(detail ?? "")?.[1];
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  return SIGN_IN_HOST.test(host) ? { url, host } : null;
}

/**
 * The sign-in-choices stop the job is held by (events oldest first), or null: the newest automatic-run outcome, retry,
 * verdict reopen, or target skip decides. Status changes and not-started notes are ignored, as the start step's
 * stopped-since-retry check ignores them.
 */
export function signInStopOf(events: ReadonlyArray<{ detail: string | null; createdAt: string }>): { url: string; host: string; at: string } | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const { detail, createdAt } = events[index]!;
    const text = detail ?? "";
    if (!text.startsWith(AUTOMATIC_RUN_EVENT) && !text.startsWith(AUTOMATIC_RETRY) && !text.startsWith(VERDICT_REOPEN) && !text.startsWith(TARGET_SKIP)) continue;
    const stop = signInStopHost(text);
    return stop ? { ...stop, at: createdAt } : null;
  }
  return null;
}

export type SignInHold = {
  host: string;
  siteKey: string;
  /** The newest stop's page address at this host. */
  url: string;
  /** Newest stop first. */
  jobs: Array<{ jobId: string; company: string; title: string; stoppedAt: string }>;
  newestStopAt: string;
  session: BrowserSession | null;
};

/**
 * Every ready job held by a sign-in-choices stop (no candidate skip, no run other than cancelled ones), grouped by the
 * stop page's host; hosts with more held jobs first, then by name. Read-only.
 */
export function listSignInHolds(database: DatabaseSync): SignInHold[] {
  const byHost = new Map<string, Array<SignInHold["jobs"][number] & { url: string }>>();
  for (const job of listJobSummaries(database)) {
    if (job.status !== "READY_FOR_REVIEW" || getDiscoverySkip(database, job.id)) continue;
    if (listBrowserRuns(database, job.id).some((run) => run.status !== "cancelled")) continue;
    const stop = signInStopOf(listApplicationEvents(database, job.id));
    if (!stop) continue;
    byHost.set(stop.host, [...(byHost.get(stop.host) ?? []), { jobId: job.id, company: job.companyName, title: job.title, stoppedAt: stop.at, url: stop.url }]);
  }
  const holds: SignInHold[] = [];
  for (const [host, entries] of byHost) {
    const sorted = [...entries].sort((a, b) => (a.stoppedAt < b.stoppedAt ? 1 : a.stoppedAt > b.stoppedAt ? -1 : 0));
    const newest = sorted[0]!;
    const siteKey = signInSiteKey(host);
    holds.push({
      host, siteKey, url: newest.url, newestStopAt: newest.stoppedAt, session: getBrowserSession(database, siteKey),
      jobs: sorted.map(({ jobId, company, title, stoppedAt }) => ({ jobId, company, title, stoppedAt }))
    });
  }
  return holds.sort((a, b) => b.jobs.length - a.jobs.length || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
}

export type SignInWait = { host: string; siteKey: string; jobs: number };

/** Hosts the start step waits on: every listed host unless the candidate's session there was confirmed after its newest stop. */
export function signInWaitHosts(database: DatabaseSync): Map<string, SignInWait> {
  const waits = new Map<string, SignInWait>();
  for (const hold of listSignInHolds(database)) {
    if (hold.session?.status === "connected" && hold.session.checkedAt > hold.newestStopAt) continue;
    waits.set(hold.host, { host: hold.host, siteKey: hold.siteKey, jobs: hold.jobs.length });
  }
  return waits;
}

/** The start step's note for a posting at a host held by a sign-in (after the not-started prefix). */
export function signInWaitNote(host: string): string {
  return `${host}: waiting for you to sign in there in the agent's browser from the dashboard's Sign-ins page; another posting there showed only sign-in choices.`;
}

/**
 * Requeues every job held by a sign-in at this host, after the candidate signed in there: one retry event each, so the
 * next pass starts it again. Returns the requeued job ids. Never touches runs, statuses, or anything else.
 */
export function requeueSignInHolds(database: DatabaseSync, host: string): string[] {
  const wanted = host.toLowerCase();
  const requeued: string[] = [];
  for (const hold of listSignInHolds(database)) {
    if (hold.host !== wanted) continue;
    for (const job of hold.jobs) {
      logApplicationEvent(database, {
        jobId: job.jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
        detail: `${SIGNED_IN_REQUEUE_PREFIX}${wanted} in the agent's browser, so the next pass starts it again.`.slice(0, 1_000)
      });
      requeued.push(job.jobId);
    }
  }
  return requeued;
}
