import type { DatabaseSync } from "node:sqlite";

import {
  applicationReceiptConfirmed,
  getCurrentPackage,
  getDiscoverySkip,
  getJobMatch,
  getJobPosting,
  getRequirementLabelHold,
  listApplicationEvents,
  listApplicationHolds,
  listBrowserRuns,
  listJobSummaries,
  type ApplicationHold
} from "@internship-agent/db";
import {
  FORM_CHANGED_CLEARED_NOTE,
  FORM_CHANGED_FIELD,
  FORM_CHANGED_KEPT_NOTE,
  readConfirmationFromText
} from "@internship-agent/browser";
import {
  AUTO_SUBMIT_EVENT,
  AUTOMATIC_START_MARK,
  autoSubmitBlockers,
  isPossibleSubmissionNote,
  isSteppedRun,
  manualOnly,
  parseWorkdayUrl,
  profileOfRun,
  runStartedByPipeline,
  type BrowserRun
} from "@internship-agent/domain";

import { mayHaveSubmitted } from "./application-holds";
import { profileLabel, type CompanyStanding } from "./company-policy";
import { unverifiedRequirements } from "./fit-pursuit";
import { isTransientPageLoadFailure } from "./run-errors";
import { readSubmitEvidence, SUBMIT_EVIDENCE_EVENT, type StoredSubmitEvidence } from "./submit-evidence";

/**
 * Runs the pipeline started that reach the submit step clean after their
 * start pass (answered with `pnpm run:answer` or on the application page, or
 * held earlier only by the target, the AI fit, or a cap) are taken up again by
 * each later pass through the same `submitAutomatically` check (candidate
 * decision 2026-11-21: "even if the application had to ask me a question, they
 * should still auto apply"). Deterministic: no model, no network.
 * `answeredHeldRuns` lists the held runs the pipeline started whose every
 * question was answered without a continue, which each pass continues before
 * this sweep (Track 78). Workday runs among them are continued with the pass's
 * Workday account runtime, behind the same account gate as a start (Track 93).
 * A one-page run held only by the submit-time form-changed check is continued
 * once so its continue can re-check the hold, and the sweep may approve it again
 * when that continue cleared it (Track 171).
 * Every run at the submit step the sweep does not take is returned with the board's held reason, so the pass reports it
 * instead of skipping it silently (Track 176).
 */

/** Logged by the pass when an answered held run could not be continued (Track 78); the same run is tried again only after it changes. */
export const ANSWERED_CONTINUE_FAILURE = "Automatic browser run failed: the answered run could not be continued: ";
/** (Track 186) A logged continue failure whose page load ran into a redirect loop; since Track 186 Greenhouse's closed-job redirect behind it reads as Posting closed. */
const REDIRECT_LOOP_PAGE_LOAD = /^page\.goto: net::ERR_TOO_MANY_REDIRECTS\b/;
/** (Tracks 185 and 186) How many logged continue failures since the run last changed, each a page load a later fix reads differently (retriedPageLoadFailure), before the run waits for a change. */
export const PAGE_OPEN_CONTINUE_ATTEMPTS = 3;

/** (Track 147) What `submitBrowserRun` throws when a Workday submit walk returns before Review (browser-orchestrator.ts, the same literal). */
export const WORKDAY_BEFORE_REVIEW_ERROR = "Workday asked for more before Review. Answer the new questions, continue the run, and approve again.";
/** (Track 147) The pass's timeline note for it: submitAutomatically's "Automatic submission failed: " prefix and the error. */
export const WORKDAY_BEFORE_REVIEW_NOTE = `Automatic submission failed: ${WORKDAY_BEFORE_REVIEW_ERROR}`;
/** (Track 147) How many earlier policy approvals of one run may be proven never to have submitted; with more, the run waits for the candidate. */
export const WORKDAY_REAPPROVAL_LIMIT = 2;

const SUBMIT_FAILURE_PREFIX = "Automatic submission failed: ";
const ALREADY_ATTEMPTED = "its submission was already approved or attempted, so it is never submitted again automatically.";

/**
 * (Track 176) Prefix of the board's held reason when the sweep refuses a run at the submit step for a reason of its own
 * (not autoSubmitBlockers').
 */
export const SWEEP_HELD_PREFIX = "Auto-submit: ";
/** (Track 176) A run at the submit step the sweep did not take, with the board's held reasons. */
export type SweepHeldRun = { jobId: string; runId: string; reasons: string[] };
/** Capture outcomes a Workday walk saves before any submit click. */
const WORKDAY_STOP_OUTCOMES: ReadonlySet<string> = new Set(["workday-errors", "workday-account", "workday-entry"]);
/** The detail of a workday-errors capture (browser-orchestrator.ts workdayErrorsDetail). */
const WORKDAY_STEP_NOT_SAVED = /^Workday could not save (.+)\.$/;

/** The requisition segment of a Workday job URL (the one before `apply`, else the last), decoded; null when it is not a Workday job URL. */
function workdayJobSlug(url: string): string | null {
  const path = parseWorkdayUrl(url)?.jobPath;
  if (!path) return null;
  const segments = path.split("/").filter(Boolean).map((segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const apply = segments.findIndex((segment) => segment.toLowerCase() === "apply");
  const slug = apply === -1 ? segments.at(-1) : apply > 0 ? segments[apply - 1] : undefined;
  return slug ? slug : null;
}

/** (Track 147) Whether two URLs name the same Workday job: the same host and career site and the same requisition segment (locale, encoding, and `/apply…` ignored). Pure. */
export function sameWorkdayJob(runUrl: string, captureUrl: string): boolean {
  const run = parseWorkdayUrl(runUrl);
  const capture = parseWorkdayUrl(captureUrl);
  if (!run || !capture || run.host !== capture.host || run.site !== capture.site) return false;
  const slug = workdayJobSlug(runUrl);
  return slug !== null && slug === workdayJobSlug(captureUrl);
}

type TimelineEvent = { detail: string | null; toStatus: string; createdAt: string };
type RunCapture = Pick<StoredSubmitEvidence, "outcome" | "url" | "text" | "challenge" | "detail" | "capturedAt">;

/**
 * (Track 147) Whether every auto-submit policy approval logged since the run began is proven never to have submitted,
 * so the sweep may approve the run again; true when none was logged. Only a Workday run (its URL and confirmed kind)
 * that is back at the submit step with no standing approval qualifies, with at most WORKDAY_REAPPROVAL_LIMIT earlier
 * approvals, each of which, up to the next approval: logged WORKDAY_BEFORE_REVIEW_NOTE (submitBrowserRun throws it only
 * when the walk returned before Review, and the walk clicks Submit only on Review) and no other submit outcome (another
 * failure, a possible-submission note, post-submit evidence, a SUBMITTED event); kept only Workday stop captures, one of
 * them a workday-errors capture of the same Workday job, taken at or after the approval and by the note, of a step other
 * than Review, with no challenge and no confirmation text; and was followed by an update of the run after the note (a
 * Workday run gets back to awaiting-approval only through a continue that reached Review). Every other sweep check
 * still applies. Pure.
 */
export function workdayApprovalsNeverSubmitted(
  run: Pick<BrowserRun, "applicationUrl" | "atsKind" | "status" | "submissionApprovedAt" | "createdAt" | "updatedAt">,
  timeline: ReadonlyArray<TimelineEvent>,
  captures: ReadonlyArray<RunCapture>
): boolean {
  const time = (iso: string) => Date.parse(iso);
  const created = time(run.createdAt);
  const updated = time(run.updatedAt);
  if (Number.isNaN(created) || Number.isNaN(updated)) return false;
  // An approval whose time cannot be read is kept, and refused below.
  const approvals = timeline
    .filter((event) => (event.detail ?? "").startsWith(AUTO_SUBMIT_EVENT) && !(time(event.createdAt) < created))
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  if (approvals.length === 0) return true;
  if (approvals.length > WORKDAY_REAPPROVAL_LIMIT || approvals.some((event) => Number.isNaN(time(event.createdAt)))) return false;
  if (run.atsKind !== "workday" || parseWorkdayUrl(run.applicationUrl) === null) return false;
  if (run.status !== "awaiting-approval" || run.submissionApprovedAt !== null) return false;
  return approvals.every((approval, index) => {
    const from = time(approval.createdAt);
    const next = approvals[index + 1];
    const until = next ? time(next.createdAt) : Number.POSITIVE_INFINITY;
    const within = (iso: string) => {
      const at = time(iso);
      return !Number.isNaN(at) && at >= from && at < until;
    };
    const outcomes = timeline.filter((event) => within(event.createdAt) && (event.toStatus === "SUBMITTED"
      || isPossibleSubmissionNote(event.detail)
      || (event.detail ?? "").startsWith(SUBMIT_FAILURE_PREFIX)
      || (event.detail ?? "").startsWith(SUBMIT_EVIDENCE_EVENT)));
    if (outcomes.length === 0 || outcomes.some((event) => event.detail !== WORKDAY_BEFORE_REVIEW_NOTE)) return false;
    const failedAt = Math.max(...outcomes.map((event) => time(event.createdAt)));
    if (!(updated > failedAt)) return false;
    const taken = captures.filter((capture) => within(capture.capturedAt));
    if (taken.some((capture) => !WORKDAY_STOP_OUTCOMES.has(capture.outcome))) return false;
    return taken.some((capture) => {
      const step = WORKDAY_STEP_NOT_SAVED.exec(capture.detail ?? "")?.[1]?.trim();
      return capture.outcome === "workday-errors" && time(capture.capturedAt) <= failedAt
        && step !== undefined && step !== "" && !/^review$/i.test(step)
        && sameWorkdayJob(run.applicationUrl, capture.url) && capture.challenge === null
        && readConfirmationFromText(capture.text) === null;
    });
  });
}

/**
 * (Track 171) The pass's timeline note when an automatic submit was held by the form-changed check: submitAutomatically's
 * "Automatic submission failed: " prefix (pipeline-orchestrator.ts) and the question of formChangedPause.
 */
export const FORM_CHANGED_FAILURE_NOTE = /^Automatic submission failed: \d+ answer\(s\) the approval covered are no longer on the application form/;

/**
 * (Track 171) At most this many automatic submits of one run may end in the form-changed hold: the run is re-checked by a
 * continue after the first only. Also the most earlier policy approvals formChangedApprovalsNeverSubmitted accepts.
 */
export const FORM_CHANGED_RECHECK_LIMIT = 2;

/** Whether the run's only open pause is the form-changed hold and no other pause is a safeguard. */
function heldOnlyOnFormChange(run: Pick<BrowserRun, "pauses">): boolean {
  const open = run.pauses.filter((pause) => pause.status === "open");
  return open.length === 1 && open[0]?.fieldId === FORM_CHANGED_FIELD && open[0].safeguard
    && run.pauses.every((pause) => pause.fieldId === FORM_CHANGED_FIELD || !pause.safeguard);
}

/**
 * (Track 171) Why a pass would not continue a run held only by the form-changed check so its continue re-checks the
 * hold (the first reason found), or null when it may: a one-page, non-Workday run whose automatic submit was held that
 * way since the run began, fewer than FORM_CHANGED_RECHECK_LIMIT times, and not already kept by a continue since the
 * newest such hold. Pure.
 */
export function formChangedRecheckBlocker(
  run: Pick<BrowserRun, "applicationUrl" | "decisions" | "pauses" | "createdAt">,
  timeline: ReadonlyArray<{ detail: string | null; createdAt: string }>
): string | null {
  if (isSteppedRun(run) || parseWorkdayUrl(run.applicationUrl) !== null) {
    return "a several-page or Workday run's form-changed hold is not re-checked by a continue; start it again with pnpm pipeline:retry --reopen-unsubmitted.";
  }
  const time = (iso: string) => Date.parse(iso);
  const created = time(run.createdAt);
  const failures = timeline.filter((event) => {
    const at = time(event.createdAt);
    return !Number.isNaN(at) && !(at < created) && FORM_CHANGED_FAILURE_NOTE.test(event.detail ?? "");
  });
  if (failures.length === 0) return "no automatic submit was held by the form-changed check, so it stays as it is.";
  if (failures.length >= FORM_CHANGED_RECHECK_LIMIT) {
    return `its approved answers were off the form at ${FORM_CHANGED_RECHECK_LIMIT} automatic submit clicks, so a continue does not check it again; start it again with pnpm pipeline:retry --reopen-unsubmitted.`;
  }
  const newest = Math.max(...failures.map((event) => time(event.createdAt)));
  if (timeline.some((event) => (event.detail ?? "").startsWith(FORM_CHANGED_KEPT_NOTE) && time(event.createdAt) >= newest)) {
    return "a continue already found its approved answers off the form, so it is not checked again; start it again with pnpm pipeline:retry --reopen-unsubmitted.";
  }
  return null;
}

/**
 * (Track 171) Whether every auto-submit policy approval logged since the run began ended only in the form-changed hold
 * (thrown before anything is typed or clicked) and a later continue cleared it, so the sweep may approve the run again;
 * true when none was logged. Only a one-page, non-Workday run back at the submit step with no standing approval
 * qualifies, with at most FORM_CHANGED_RECHECK_LIMIT earlier approvals, each of which, up to the next approval: logged
 * only form-changed failures as submit outcomes (no other failure, possible-submission note, post-submit evidence, or
 * SUBMITTED event), was followed by FORM_CHANGED_CLEARED_NOTE at or after the newest failure and by an update of the run
 * after it, and kept no capture. Every other sweep check still applies. Pure.
 */
export function formChangedApprovalsNeverSubmitted(
  run: Pick<BrowserRun, "applicationUrl" | "decisions" | "pauses" | "status" | "submissionApprovedAt" | "createdAt" | "updatedAt">,
  timeline: ReadonlyArray<TimelineEvent>,
  captures: ReadonlyArray<RunCapture>
): boolean {
  const time = (iso: string) => Date.parse(iso);
  const created = time(run.createdAt);
  const updated = time(run.updatedAt);
  if (Number.isNaN(created) || Number.isNaN(updated)) return false;
  // An approval whose time cannot be read is kept, and refused below.
  const approvals = timeline
    .filter((event) => (event.detail ?? "").startsWith(AUTO_SUBMIT_EVENT) && !(time(event.createdAt) < created))
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  if (approvals.length === 0) return true;
  if (approvals.length > FORM_CHANGED_RECHECK_LIMIT || approvals.some((event) => Number.isNaN(time(event.createdAt)))) return false;
  if (isSteppedRun(run) || parseWorkdayUrl(run.applicationUrl) !== null) return false;
  if (run.status !== "awaiting-approval" || run.submissionApprovedAt !== null) return false;
  return approvals.every((approval, index) => {
    const from = time(approval.createdAt);
    const next = approvals[index + 1];
    const until = next ? time(next.createdAt) : Number.POSITIVE_INFINITY;
    const within = (iso: string) => {
      const at = time(iso);
      return !Number.isNaN(at) && at >= from && at < until;
    };
    const outcomes = timeline.filter((event) => within(event.createdAt) && (event.toStatus === "SUBMITTED"
      || isPossibleSubmissionNote(event.detail)
      || (event.detail ?? "").startsWith(SUBMIT_FAILURE_PREFIX)
      || (event.detail ?? "").startsWith(SUBMIT_EVIDENCE_EVENT)));
    if (outcomes.length === 0 || outcomes.some((event) => !FORM_CHANGED_FAILURE_NOTE.test(event.detail ?? ""))) return false;
    const failedAt = Math.max(...outcomes.map((event) => time(event.createdAt)));
    if (!timeline.some((event) => within(event.createdAt) && time(event.createdAt) >= failedAt
      && (event.detail ?? "").startsWith(FORM_CHANGED_CLEARED_NOTE))) return false;
    if (!(updated > failedAt)) return false;
    return !captures.some((capture) => within(capture.capturedAt));
  });
}

/**
 * Whether the pipeline started this run. Unlike `runStartedByPipeline` alone
 * (which counts a run with no start event as automatic for the company cap), a
 * run with no "started automatically" event at or before its creation is not
 * counted, and a later candidate start ("…started from the approved package",
 * "…restarted…") wins.
 */
export function startedByPipelineStrictly(database: DatabaseSync, run: BrowserRun): boolean {
  const events = listApplicationEvents(database, run.jobId)
    .filter((event) => event.toStatus === "APPLYING")
    .map((event) => ({ detail: event.detail, at: event.createdAt }));
  return events.some((event) => event.at <= run.createdAt && (event.detail?.includes(AUTOMATIC_START_MARK) ?? false))
    && runStartedByPipeline(run.createdAt, events);
}

/**
 * (Track 176) The sweep's refusal of a run: the first reason found as text, and the board's held reasons for it (autoSubmitBlockers'
 * sentences as they are, otherwise SWEEP_HELD_PREFIX and the reason); null when it goes through `submitAutomatically`.
 */
function continuedAutoSubmitRefusal(
  database: DatabaseSync,
  dataDir: string,
  run: BrowserRun,
  holds: ReadonlyArray<ApplicationHold>
): { text: string; reasons: string[] } | null {
  const refuse = (text: string) => ({ text, reasons: [SWEEP_HELD_PREFIX + text] });
  if (manualOnly()) return refuse("manual checklist mode is on.");
  if (run.status !== "awaiting-approval") return refuse(`the run is ${run.status}, not waiting at the submit step.`);
  if (!startedByPipelineStrictly(database, run)) {
    return refuse("you started this run yourself; the auto-submit policy submits only runs the pipeline started.");
  }
  const blockers = autoSubmitBlockers(run);
  if (blockers.length > 0) return { text: blockers.join(" "), reasons: blockers };
  // Track 147: an earlier policy approval keeps the run out unless its Workday walk is proven to have stopped before Review;
  // Track 171: or unless the run is one page and each earlier policy approval ended only in the form-changed hold, which
  // a later continue cleared.
  const evidence = readSubmitEvidence(dataDir, run);
  const timeline = listApplicationEvents(database, run.jobId);
  if (run.submissionApprovedAt !== null
    || !(workdayApprovalsNeverSubmitted(run, timeline, evidence) || formChangedApprovalsNeverSubmitted(run, timeline, evidence))) {
    return { text: ALREADY_ATTEMPTED, reasons: [SWEEP_HELD_PREFIX + ALREADY_ATTEMPTED + lastAttemptSentence(run, timeline)] };
  }
  // Any post-submit evidence of this run counts, field errors included: stricter than application-holds'
  // explainsPriorSubmit on purpose, so a run whose submit was ever clicked is never re-submitted automatically.
  if (mayHaveSubmitted(run, evidence) || applicationReceiptConfirmed(database, run.id)
    || holds.some((hold) => hold.jobId === run.jobId && Boolean(hold.active) && hold.reason === "possible-submission")) {
    return refuse("it may already have reached the site.");
  }
  const posting = getJobPosting(database, run.jobId);
  if (!posting || posting.status !== "APPLYING") return refuse("its application is not applying.");
  if (listBrowserRuns(database, run.jobId).some((other) => other.id !== run.id && other.status !== "cancelled")) {
    return refuse("another run of this application is open, failed, or submitted.");
  }
  if (getDiscoverySkip(database, run.jobId) || getRequirementLabelHold(database, run.jobId)) {
    return refuse("the posting is skipped or waits for AI requirement labels.");
  }
  if (posting.requirements.some((requirement) => requirement.extraction !== "MODEL")) {
    return refuse("its requirement labels came from rules, not the AI.");
  }
  const current = getCurrentPackage(database, run.jobId);
  if (!current?.verification || current.verification.blocked || current.package.id !== run.packageId) {
    return refuse("its package changed or is no longer verified since the run was filled.");
  }
  // The needs-review pursuit gate; its target and AI fit "apply" requirement is enforced by submitAutomatically.
  const verdict = getJobMatch(database, run.jobId)?.verdict;
  if (verdict !== "QUALIFIED" && !(verdict === "NEEDS_REVIEW" && unverifiedRequirements(database, run.jobId).length > 0)) {
    return refuse("the posting is no longer qualified or pursued on its AI fit.");
  }
  return null;
}

/** Why the sweep would not take this run (the first reason found), or null when it goes through `submitAutomatically`. */
export function continuedAutoSubmitBlocker(
  database: DatabaseSync,
  dataDir: string,
  run: BrowserRun,
  holds: ReadonlyArray<ApplicationHold> = listApplicationHolds(database)
): string | null {
  return continuedAutoSubmitRefusal(database, dataDir, run, holds)?.text ?? null;
}

/**
 * (Track 176) The newest automatic submit outcome logged since the run began (a submit failure or a possible-submission
 * note) as a sentence for the board, clipped to 300 characters; "" when none. Pure.
 */
function lastAttemptSentence(run: Pick<BrowserRun, "createdAt">, timeline: ReadonlyArray<TimelineEvent>): string {
  const time = (iso: string) => Date.parse(iso);
  const created = time(run.createdAt);
  let newest: TimelineEvent | null = null;
  for (const event of timeline) {
    const at = time(event.createdAt);
    if (Number.isNaN(at) || at < created) continue;
    const detail = event.detail ?? "";
    if (!detail.startsWith(SUBMIT_FAILURE_PREFIX) && !isPossibleSubmissionNote(detail)) continue;
    if (newest === null || !(at < time(newest.createdAt))) newest = event;
  }
  if (newest === null) return "";
  const collapsed = (newest.detail ?? "").replace(/\s+/g, " ").trim();
  const text = collapsed.length > 300 ? `${collapsed.slice(0, 299)}…` : collapsed;
  return ` Its last automatic submit (${newest.createdAt}) logged: ${text}`;
}

/**
 * (Tracks 185 and 186) Whether a logged continue failure's reason is a page load that a later fix reads differently, so the
 * continue is tried again: Playwright's page-load error for a passing network error on a Workday run (since Track 185 such an
 * error is a wait), or a redirect loop on any site (since Track 186 Greenhouse's closed-job redirect reads as Posting closed).
 * A page-load timeout, and a passing network error elsewhere, still wait for the run to change.
 */
function retriedPageLoadFailure(run: BrowserRun, reason: string): boolean {
  const trimmed = reason.trim();
  return REDIRECT_LOOP_PAGE_LOAD.test(trimmed) || (parseWorkdayUrl(run.applicationUrl) !== null && isTransientPageLoadFailure(trimmed));
}

/** Why the pass would not continue this held run (the first reason found), or null when every question is answered and it may be continued. */
export function answeredContinueBlocker(
  database: DatabaseSync,
  dataDir: string,
  run: BrowserRun,
  holds: ReadonlyArray<ApplicationHold> = listApplicationHolds(database)
): string | null {
  if (manualOnly()) return "manual checklist mode is on.";
  if (run.status !== "paused-needs-input") return `the run is ${run.status}, not paused.`;
  if (heldOnlyOnFormChange(run)) {
    // (Track 171) A run held only by the submit-time form-changed check is continued once, so its continue re-checks the hold.
    const recheck = formChangedRecheckBlocker(run, listApplicationEvents(database, run.jobId));
    if (recheck) return recheck;
  } else {
    if (run.pauses.length === 0 || run.pauses.some((pause) => pause.status === "open")) return "it still has open questions.";
    if (run.pauses.some((pause) => pause.safeguard)) return "the site showed a safeguard challenge.";
  }
  if (!startedByPipelineStrictly(database, run)) return "you started this run yourself; continue it with pnpm run:answer --continue.";
  if (run.submissionApprovedAt !== null) return "its submission was approved.";
  if (mayHaveSubmitted(run, readSubmitEvidence(dataDir, run)) || applicationReceiptConfirmed(database, run.id)
    || holds.some((hold) => hold.jobId === run.jobId && Boolean(hold.active) && hold.reason === "possible-submission")) {
    return "it may already have reached the site.";
  }
  const posting = getJobPosting(database, run.jobId);
  if (!posting || posting.status !== "APPLYING") return "its application is not applying.";
  if (listBrowserRuns(database, run.jobId).some((other) => other.id !== run.id && other.status !== "cancelled")) {
    return "another run of this application is open, failed, or submitted.";
  }
  if (getDiscoverySkip(database, run.jobId) || getRequirementLabelHold(database, run.jobId)) {
    return "the posting is skipped or waits for AI requirement labels.";
  }
  const current = getCurrentPackage(database, run.jobId);
  if (!current?.verification || current.verification.blocked || current.package.id !== run.packageId) {
    return "its package changed or is no longer verified since the run was filled.";
  }
  // A failed continue throws before the run is updated, so a failure event at or after updatedAt means nothing changed since.
  // (Tracks 185 and 186) A failed continue whose every logged failure since then is a page load a later fix reads differently
  // (retriedPageLoadFailure) is tried again, up to PAGE_OPEN_CONTINUE_ATTEMPTS failures in all; any other failure waits for a change.
  const failures = listApplicationEvents(database, run.jobId)
    .filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE) && event.createdAt >= run.updatedAt);
  const retried = failures.length < PAGE_OPEN_CONTINUE_ATTEMPTS
    && failures.every((event) => retriedPageLoadFailure(run, (event.detail ?? "").slice(ANSWERED_CONTINUE_FAILURE.length)));
  if (failures.length > 0 && !retried) return "continuing it failed, and it has not changed since.";
  return null;
}

/** The held runs the pass continues before the sweep, oldest first: pipeline-started, every question answered, nobody continued them (Track 78). */
export function answeredHeldRuns(database: DatabaseSync, dataDir: string): BrowserRun[] {
  if (manualOnly()) return [];
  const holds = listApplicationHolds(database);
  const runs: BrowserRun[] = [];
  for (const job of listJobSummaries(database, { status: "APPLYING" })) {
    const run = listBrowserRuns(database, job.id).find((entry) => entry.status !== "cancelled");
    if (run && answeredContinueBlocker(database, dataDir, run, holds) === null) runs.push(run);
  }
  return runs.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

/**
 * (Track 176) The sweep's runs and every run at the submit step it does not take, with the board's reasons, both oldest
 * first, so no awaiting-approval run is skipped silently. Paused, failed, and submitted runs are in neither list.
 */
export function continuedAutoSubmitSweep(database: DatabaseSync, dataDir: string): { runs: BrowserRun[]; held: SweepHeldRun[] } {
  if (manualOnly()) return { runs: [], held: [] };
  const holds = listApplicationHolds(database);
  const runs: BrowserRun[] = [];
  const held: Array<{ run: BrowserRun; reasons: string[] }> = [];
  for (const job of listJobSummaries(database, { status: "APPLYING" })) {
    const run = listBrowserRuns(database, job.id).find((entry) => entry.status !== "cancelled");
    if (!run) continue;
    const refusal = continuedAutoSubmitRefusal(database, dataDir, run, holds);
    if (refusal === null) runs.push(run);
    else if (run.status === "awaiting-approval") held.push({ run, reasons: refusal.reasons });
  }
  const byCreated = (a: BrowserRun, b: BrowserRun) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
  return {
    runs: runs.sort(byCreated),
    held: held.sort((a, b) => byCreated(a.run, b.run)).map(({ run, reasons }) => ({ jobId: run.jobId, runId: run.id, reasons }))
  };
}

/** The runs the sweep takes this pass, oldest first (answered runs that waited longest use the daily cap first). */
export function continuedAutoSubmitRuns(database: DatabaseSync, dataDir: string): BrowserRun[] {
  return continuedAutoSubmitSweep(database, dataDir).runs;
}

/** Why a run is held when it used a different graduation profile than the one its company already saw; null when it matches. */
export function profileMismatchReason(
  database: DatabaseSync,
  candidateId: string,
  run: BrowserRun,
  standing: CompanyStanding | null
): string | null {
  if (!standing?.profile) return null;
  const used = profileOfRun(run, getJobPosting(database, run.jobId)?.source.applicationType);
  if (used === standing.profile) return null;
  return `${standing.company} already saw your ${profileLabel(database, candidateId, standing.profile)}; this run used your ${profileLabel(database, candidateId, used)}, so it is held for you: ${standing.company} should see one graduation year.`;
}

/** What `pnpm run:answer` prints when a continued run reaches the submit step. */
export function continuedRunNote(database: DatabaseSync, dataDir: string, run: BrowserRun, autoSubmitOn: boolean): string {
  if (!autoSubmitOn) return "It waits for your submit approval; the auto-submit policy is off.";
  const blocker = continuedAutoSubmitBlocker(database, dataDir, run);
  if (blocker) return `It waits for your submit approval: ${blocker}`;
  return "The next pipeline pass submits it under your auto-submit policy if the target, AI fit, company cap, and daily cap still allow; otherwise it waits for your submit approval. A pass runs when a watched list changes, or with pnpm pipeline:run --skip-discovery.";
}
