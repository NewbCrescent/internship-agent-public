import type { DatabaseSync } from "node:sqlite";

import {
  applicationReceiptConfirmed,
  closeProfileDatabase,
  findJobIds,
  getApplicationHold,
  getDiscoverySkip,
  getJobPosting,
  getProfileDatabase,
  listApplicationEvents,
  listBrowserRuns,
  listJobSummaries,
  listOutcomeEvents,
  logApplicationEvent,
  resolveProfileDataDirectory,
  saveDiscoverySkip,
  setJobStatus,
  withApplicationHoldTransaction
} from "@internship-agent/db";
import { closedPostingNotice, smartRecruitersOneClickReason } from "@internship-agent/browser";
import { normalizeCompanyName, QUICK_SKIP_REASONS, workspaceProfileSchema, type JobPosting, type WorkspaceProfile } from "@internship-agent/domain";

import { mayHaveSubmitted, observeApplicationHolds } from "./application-holds";
import {
  applicationClaimState, applicationIdentity, describeApplicationKey, DUPLICATE_CLOSE_PREFIX, DUPLICATE_SKIP_PREFIX,
  recordDuplicateClose, type ApplicationIdentity
} from "./application-identity";
import { jobSubmitAttempt } from "./automatic-retry";
import { applicationUrlFor, cancelBrowserRun, closedPostingReason } from "./browser-orchestrator";
import { ANSWERED_CONTINUE_FAILURE } from "./continued-auto-submit";
import { acquirePipelineLock } from "./pipeline-lock";
import { readStopEvidence, readSubmitEvidence } from "./submit-evidence";

/**
 * Track 121: settles a job-level stop logged before a fix, from evidence
 * already saved, without opening a browser or reading the network.
 * `--from-capture` reads the stop's own Track 42 capture with today's pure
 * readers: a page the current code reads as a closed posting is closed as the
 * pipeline's own PostingClosed path closes it (skipped as "Posting closed"),
 * and SmartRecruiters' one-click page is restated with the stop the current
 * code gives it (Track 102). `--duplicate-of` closes a posting listed at a
 * second address as a duplicate of the record that applies to the same
 * application. Neither sends anything nor uses a candidate fact.
 * Since Track 167, `--duplicate-of` accepts two records with the same ATS
 * application key (application-identity.ts) whatever their company names or
 * titles, refuses two records with different keys, and `--duplicates` lists
 * the current duplicates by key, read-only.
 * Since Track 132, `--from-capture` also closes an answered run whose continue
 * stopped with no form on a page its own capture shows closed
 * (runCaptureSettlement / settleRunFromCapture).
 * Since Track 172 that run's capture saved at or after its last change counts too, since a second failed continue saves none.
 */

// The same literals as pipeline-orchestrator.ts's private constants (AUTOMATIC_STOP, AUTOMATIC_CLOSED), so the hold
// observation and the pass read a settlement's events as theirs (as captcha-session.ts does).
const AUTOMATIC_STOP = "Automatic browser run needs you: ";
const AUTOMATIC_CLOSED = "Automatic browser run found the posting closed: ";

// Track 167: the duplicate-close note and skip prefixes moved to application-identity.ts; re-exported unchanged.
export { DUPLICATE_CLOSE_PREFIX, DUPLICATE_SKIP_PREFIX };

export class StopSettlementRefused extends Error {}

/** A stop capture counts as the stop's own when it was saved within this long before the stop event (or a minute after it). */
export const CAPTURE_WINDOW_MS = 10 * 60_000;
const CAPTURE_AFTER_MS = 60_000;

const NO_FORM_STOP = /^No application form was (?:found|reached) at /;

/** What the stop's capture shows, with `text` the exact reason the current code gives that page. */
export type CaptureSettlement =
  | { kind: "close"; notice: string; text: string; capturedAt: string }
  | { kind: "restate"; text: string; capturedAt: string };

function statusWords(status: string): string {
  return status.toLocaleLowerCase("en-US").replace(/_/g, " ");
}

function liveRun(database: DatabaseSync, jobId: string) {
  return listBrowserRuns(database, jobId).find((run) => run.status !== "cancelled");
}

/**
 * How the job's job-level no-form stop settles from its saved stop capture,
 * or why it does not: the job is ready for review with no run that is not
 * cancelled and no skip, its stored job-level hold is an active manager-owned
 * automation fault the current observation still matches, the hold's source
 * is a no-form stop, nothing shows a submission (a SUBMITTED event, an
 * employer outcome, a receipt, a confirmation, a submitted or submitting
 * run; earlier approvals on cancelled runs do not refuse, since closing or
 * renaming sends nothing), and a job-level no-form capture was saved with the
 * stop that the current readers name differently. Read-only.
 */
export function captureSettlement(database: DatabaseSync, dataDir: string, jobId: string): CaptureSettlement | string {
  const posting = getJobPosting(database, jobId);
  if (!posting) return "the posting is unknown.";
  if (posting.status !== "READY_FOR_REVIEW") return `its application is ${statusWords(posting.status)}, not ready for review.`;
  const live = liveRun(database, jobId);
  if (live) return `it has a browser run that is not cancelled (${live.id.slice(0, 8)}, ${live.status}); this settles only a stop logged before any run was saved.`;
  const skip = getDiscoverySkip(database, jobId);
  if (skip) return `it is already skipped as "${skip.reason}".`;
  const hold = getApplicationHold(database, jobId, null);
  if (!hold || !hold.active || hold.owner !== "manager" || hold.reason !== "automation-fault") {
    return "there is no active manager-owned job-level automation fault.";
  }
  const observed = observeApplicationHolds(database, dataDir).observations.find((item) => item.jobId === jobId && item.runId === null);
  if (!observed || observed.owner !== hold.owner || observed.reason !== hold.reason || observed.identity !== hold.identity) {
    return "the hold evidence or reason changed; refresh and review the trace.";
  }
  const events = listApplicationEvents(database, jobId);
  const source = events.find((event) => event.id === observed.sourceEventId);
  const detail = source?.detail ?? "";
  if (!source || !detail.startsWith(AUTOMATIC_STOP) || !NO_FORM_STOP.test(detail.slice(AUTOMATIC_STOP.length))) {
    return "its stop is not a no-form stop, or it already reads as the current code names it.";
  }
  const runs = listBrowserRuns(database, jobId);
  if (events.some((event) => event.toStatus === "SUBMITTED") || listOutcomeEvents(database, jobId).length > 0
    || runs.some((run) => applicationReceiptConfirmed(database, run.id) || (run.confirmationText ?? "").trim() !== ""
      || run.status === "submitted" || run.status === "submitting")) {
    return "it may have been submitted; check the application on the site.";
  }
  const stoppedAt = Date.parse(source.createdAt);
  const capture = readStopEvidence(dataDir, jobId).find((entry) => {
    if (entry.runId !== null || entry.kind !== "no-form") return false;
    const at = Date.parse(entry.capturedAt);
    return at >= stoppedAt - CAPTURE_WINDOW_MS && at <= stoppedAt + CAPTURE_AFTER_MS;
  });
  if (!capture) return "no stop capture was saved with this stop, so nothing shows what the page was; it stays held.";
  const notice = closedPostingNotice(capture.text, capture.url);
  if (notice) return { kind: "close", notice, text: closedPostingReason(capture.url, notice), capturedAt: capture.capturedAt };
  const oneClick = smartRecruitersOneClickReason(capture.url, applicationUrlFor(posting.source) ?? capture.url);
  if (oneClick) return { kind: "restate", text: oneClick, capturedAt: capture.capturedAt };
  return "its stop capture shows neither a closed posting nor a page the current code names differently; it stays held.";
}

/**
 * Settles the job's no-form stop from its capture (captureSettlement, checked
 * again in the same transaction): a closed posting logs the pipeline's
 * closed-posting note and the "Posting closed" skip, and its hold resolves at
 * the next hold refresh; SmartRecruiters' one-click page logs the stop the
 * current code gives it, and its hold stays with the manager.
 */
export function settleFromCapture(database: DatabaseSync, dataDir: string, jobId: string, reason: string): CaptureSettlement {
  const why = reason.replace(/\s+/g, " ").trim();
  if (!why) throw new StopSettlementRefused("a reason is required.");
  return withApplicationHoldTransaction(database, () => {
    const settlement = captureSettlement(database, dataDir, jobId);
    if (typeof settlement === "string") throw new StopSettlementRefused(settlement);
    if (settlement.kind === "close") {
      logApplicationEvent(database, {
        jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
        detail: (AUTOMATIC_CLOSED + settlement.text + ' It is skipped as "Posting closed" and not retried. Settled from its stop capture of '
          + settlement.capturedAt + ": " + why).slice(0, 1_000)
      });
      saveDiscoverySkip(database, { jobId, reason: QUICK_SKIP_REASONS.closed, preferenceNote: null });
    } else {
      logApplicationEvent(database, {
        jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
        detail: (AUTOMATIC_STOP + settlement.text + " Restated from its stop capture of " + settlement.capturedAt + ": " + why).slice(0, 1_000)
      });
    }
    return settlement;
  });
}

/** What an answered run's failed continue settles to: its run cancelled and the job closed as "Posting closed" (Track 132). */
export type RunCaptureSettlement = { kind: "close"; runId: string; notice: string; text: string; capturedAt: string };

/**
 * Track 132: how an answered run whose continue failed with a no-form stop
 * before the fix settles from that run's own stop capture, or why it does
 * not: the job is applying with exactly one run that is not cancelled, that
 * run is paused, the job has no skip, nothing shows a submission (the run's
 * approval or post-submit evidence, a SUBMITTED event, an employer outcome, a
 * receipt, a confirmation, a submitted or submitting run), the run's stored
 * hold is an active manager-owned automation fault the current observation
 * still matches, its newest "the answered run could not be continued" event
 * at or after the run's last change is a no-form stop, and the run's no-form
 * capture saved with that event (within the window, or at or after the run's
 * last change, since a run saves one capture of each kind: Track 172) shows a
 * page the current readers name as a closed posting. Read-only.
 */
export function runCaptureSettlement(database: DatabaseSync, dataDir: string, jobId: string): RunCaptureSettlement | string {
  const posting = getJobPosting(database, jobId);
  if (!posting) return "the posting is unknown.";
  if (posting.status !== "APPLYING") return `its application is ${statusWords(posting.status)}, not applying.`;
  const runs = listBrowserRuns(database, jobId);
  const live = runs.filter((run) => run.status !== "cancelled");
  if (live.length !== 1) return live.length === 0 ? "it has no run that is not cancelled." : "it has more than one run that is not cancelled.";
  const run = live[0]!;
  if (run.status !== "paused-needs-input") return `its run ${run.id.slice(0, 8)} is ${run.status}; this settles only a paused run whose answered continue failed.`;
  const skip = getDiscoverySkip(database, jobId);
  if (skip) return `it is already skipped as "${skip.reason}".`;
  const events = listApplicationEvents(database, jobId);
  if (run.submissionApprovedAt !== null || mayHaveSubmitted(run, readSubmitEvidence(dataDir, run))
    || events.some((event) => event.toStatus === "SUBMITTED") || listOutcomeEvents(database, jobId).length > 0
    || runs.some((entry) => applicationReceiptConfirmed(database, entry.id) || (entry.confirmationText ?? "").trim() !== ""
      || entry.status === "submitted" || entry.status === "submitting")) {
    return "it may have been submitted; check the application on the site.";
  }
  const hold = getApplicationHold(database, jobId, run.id);
  if (!hold || !hold.active || hold.owner !== "manager" || hold.reason !== "automation-fault") {
    return "there is no active manager-owned automation fault on its run.";
  }
  const observed = observeApplicationHolds(database, dataDir).observations.find((item) => item.jobId === jobId && item.runId === run.id);
  if (!observed || observed.owner !== hold.owner || observed.reason !== hold.reason || observed.identity !== hold.identity) {
    return "the hold evidence or reason changed; refresh and review the trace.";
  }
  const failure = events
    .filter((event) => (event.detail ?? "").startsWith(ANSWERED_CONTINUE_FAILURE) && event.createdAt >= run.updatedAt)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    .at(-1);
  if (!failure || !NO_FORM_STOP.test(failure.detail!.slice(ANSWERED_CONTINUE_FAILURE.length))) {
    return "its answered continue did not fail with a no-form stop, or the run changed since.";
  }
  const failedAt = Date.parse(failure.createdAt);
  // (Track 172) A run saves one capture of each stop kind (saveStopEvidenceQuietly), so a later failed continue of the same
  // unchanged run saves none: the run's capture saved since its last change is that failure's capture too.
  const from = Math.min(failedAt - CAPTURE_WINDOW_MS, Date.parse(run.updatedAt));
  const capture = readStopEvidence(dataDir, jobId)
    .filter((entry) => {
      if (entry.runId !== run.id || entry.kind !== "no-form") return false;
      const at = Date.parse(entry.capturedAt);
      return at >= from && at <= failedAt + CAPTURE_AFTER_MS;
    })
    .sort((a, b) => Date.parse(b.capturedAt) - Date.parse(a.capturedAt))[0];
  if (!capture) return "no stop capture was saved with its failed continue, so nothing shows what the page was; it stays held.";
  const notice = closedPostingNotice(capture.text, capture.url);
  if (!notice) return "its stop capture does not show a closed posting; it stays held.";
  return { kind: "close", runId: run.id, notice, text: closedPostingReason(capture.url, notice), capturedAt: capture.capturedAt };
}

/**
 * Settles the answered run's failed continue from its capture
 * (runCaptureSettlement, checked again in the same transaction): the run is
 * cancelled, the job moves from APPLYING to READY_FOR_REVIEW with the
 * pipeline's closed-posting note, and it is skipped as "Posting closed"; its
 * hold resolves at the next hold refresh. Sends nothing.
 */
export function settleRunFromCapture(database: DatabaseSync, dataDir: string, jobId: string, reason: string): RunCaptureSettlement {
  const why = reason.replace(/\s+/g, " ").trim();
  if (!why) throw new StopSettlementRefused("a reason is required.");
  return withApplicationHoldTransaction(database, () => {
    const settlement = runCaptureSettlement(database, dataDir, jobId);
    if (typeof settlement === "string") throw new StopSettlementRefused(settlement);
    cancelBrowserRun(settlement.runId, database);
    setJobStatus(database, jobId, "APPLYING", "READY_FOR_REVIEW",
      (AUTOMATIC_CLOSED + settlement.text + ' It is skipped as "Posting closed" and not retried. Settled from its stop capture of '
        + settlement.capturedAt + ": " + why).slice(0, 1_000));
    saveDiscoverySkip(database, { jobId, reason: QUICK_SKIP_REASONS.closed, preferenceNote: null });
    return settlement;
  });
}

function titleKey(title: string): string {
  return title.toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, " ").trim();
}

/**
 * Track 167: the ATS application key two records share, `different` when each
 * resolves to exactly one key and the keys differ, or null when either has no
 * key or more than one. Read-only.
 */
export function sharedApplicationKey(
  database: DatabaseSync, dataDir: string, duplicate: JobPosting, kept: JobPosting
): { key: string } | { different: [string, string] } | null {
  const a = applicationIdentity(database, dataDir, duplicate).keys;
  const b = applicationIdentity(database, dataDir, kept).keys;
  if (a.length !== 1 || b.length !== 1) return null;
  return a[0] === b[0] ? { key: a[0]! } : { different: [a[0]!, b[0]!] };
}

/**
 * Why the job may not be closed as a duplicate of the kept job, or null when it may. Read-only. Since Track 167, two
 * records with the same ATS application key need neither the same company and title nor a hold (closing a record that
 * never ran sends nothing); two records with different keys are refused; unknown keys keep the company-and-title rule.
 */
export function duplicateCloseBlocker(database: DatabaseSync, dataDir: string, jobId: string, keptJobId: string): string | null {
  const duplicate = getJobPosting(database, jobId);
  const kept = getJobPosting(database, keptJobId);
  if (!duplicate || !kept) return "the posting is unknown.";
  if (duplicate.id === kept.id) return "it names itself.";
  const shared = sharedApplicationKey(database, dataDir, duplicate, kept);
  if (shared !== null && "different" in shared) {
    return `they are different applications (${describeApplicationKey(shared.different[0])} and ${describeApplicationKey(shared.different[1])}).`;
  }
  const byKey = shared !== null && "key" in shared;
  if (!byKey && (normalizeCompanyName(duplicate.companyName) !== normalizeCompanyName(kept.companyName) || titleKey(duplicate.title) !== titleKey(kept.title))) {
    return "the two postings are not the same company and title.";
  }
  if (applicationUrlFor(duplicate.source) === applicationUrlFor(kept.source)) return "they are the same listing.";
  if (duplicate.status !== "READY_FOR_REVIEW") return `its application is ${statusWords(duplicate.status)}, not ready for review.`;
  const live = liveRun(database, jobId);
  if (live) return `it has a browser run that is not cancelled (${live.id.slice(0, 8)}, ${live.status}).`;
  const skip = getDiscoverySkip(database, jobId);
  if (skip) return `it is already skipped as "${skip.reason}".`;
  const hold = getApplicationHold(database, jobId, null);
  if (!byKey && (!hold || !hold.active || hold.owner !== "manager" || (hold.reason !== "automation-fault" && hold.reason !== "account-stop"))) {
    return "there is no active manager-owned job-level automation fault or account stop.";
  }
  const attempt = jobSubmitAttempt(database, dataDir, jobId);
  if (attempt) return attempt;
  if (kept.status === "NOT_QUALIFIED" || kept.status === "REJECTED" || kept.status === "WITHDRAWN" || getDiscoverySkip(database, kept.id)) {
    return `the posting it duplicates is ${statusWords(kept.status)} or skipped; keep this one.`;
  }
  return null;
}

/** Closes the job as a duplicate of the kept job (duplicateCloseBlocker, checked again in the same transaction): a note and a skip on the duplicate only. */
export function closeDuplicate(database: DatabaseSync, dataDir: string, jobId: string, keptJobId: string, reason: string): void {
  const why = reason.replace(/\s+/g, " ").trim();
  if (!why) throw new StopSettlementRefused("a reason is required.");
  withApplicationHoldTransaction(database, () => {
    const blocker = duplicateCloseBlocker(database, dataDir, jobId, keptJobId);
    if (blocker) throw new StopSettlementRefused(blocker);
    const kept = getJobPosting(database, keptJobId)!;
    recordDuplicateClose(database, jobId, kept, why);
  });
}

// ---- pnpm pipeline:settle ----

export type SettleCommandDeps = {
  open(profile: WorkspaceProfile): DatabaseSync;
  close(profile: WorkspaceProfile): void;
  dataDir(profile: WorkspaceProfile): string;
  log(line: string): void;
  acquireLock(dataDir: string): () => void;
};

const SETTLE_USAGE = "Usage: pnpm pipeline:settle [--profile real|demo] (--job <id or 8-character prefix> (--from-capture | --duplicate-of <id or 8-character prefix>) --reason \"<text>\" [--dry-run] | --duplicates)";
const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SettleArgs =
  | { mode: "settle"; profile: WorkspaceProfile; job: string; fromCapture: boolean; duplicateOf: string | null; reason: string; dryRun: boolean }
  /** Track 167: lists duplicate applications by ATS application key; always read-only. */
  | { mode: "duplicates"; profile: WorkspaceProfile; dryRun: true };

/**
 * Each flag at most once; --job, a non-empty --reason, and exactly one of --from-capture / --duplicate-of; or
 * --duplicates with only --profile and --dry-run beside it; null otherwise.
 */
function parseSettleArgs(argv: string[]): SettleArgs | null {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  let profileText: string | undefined;
  let job: string | undefined;
  let duplicateOf: string | undefined;
  let reason: string | undefined;
  let fromCapture = false;
  let dryRun = false;
  let duplicates = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--duplicates") {
      if (duplicates) return null;
      duplicates = true;
    } else if (arg === "--from-capture" || arg === "--dry-run") {
      if (arg === "--from-capture" ? fromCapture : dryRun) return null;
      if (arg === "--from-capture") fromCapture = true;
      else dryRun = true;
    } else if (arg === "--job" || arg === "--duplicate-of") {
      const value = args[index + 1]?.trim();
      if (!value || value.startsWith("--")) return null;
      if (arg === "--job") {
        if (job !== undefined) return null;
        job = value;
      } else {
        if (duplicateOf !== undefined) return null;
        duplicateOf = value;
      }
      index += 1;
    } else if (arg === "--profile" || arg === "--reason") {
      const value = args[index + 1];
      if (value === undefined || (arg === "--profile" ? profileText !== undefined : reason !== undefined)) return null;
      if (arg === "--profile") profileText = value;
      else reason = value;
      index += 1;
    } else {
      return null;
    }
  }
  const profile = workspaceProfileSchema.safeParse(profileText ?? "real");
  if (!profile.success) return null;
  if (duplicates) {
    if (job !== undefined || fromCapture || duplicateOf !== undefined || reason !== undefined) return null;
    return { mode: "duplicates", profile: profile.data, dryRun: true };
  }
  if (job === undefined) return null;
  if (fromCapture === (duplicateOf !== undefined)) return null;
  const trimmed = reason?.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return { mode: "settle", profile: profile.data, job, fromCapture, duplicateOf: duplicateOf ?? null, reason: trimmed, dryRun };
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The job a typed reference (full id or 8+ character prefix) names, or why none is chosen. */
function resolveJobRef(database: DatabaseSync, typed: string): JobPosting | string {
  const shown = clip(typed, 40);
  if (FULL_ID.test(typed)) return getJobPosting(database, typed.toLowerCase()) ?? `no job matches "${shown}".`;
  const ids = findJobIds(database, typed);
  if (ids.length === 0) return `no job matches "${shown}".`;
  if (ids.length > 1) return `several jobs match "${shown}"; give more characters.`;
  return getJobPosting(database, ids[0]!) ?? `no job matches "${shown}".`;
}

function describeJob(posting: JobPosting): string {
  return `job ${posting.id.slice(0, 8)} ${clip(posting.companyName, 120)} — ${clip(posting.title, 120)} (${statusWords(posting.status)})`;
}

function messageOf(error: unknown): string {
  return clip(error instanceof Error ? error.message : String(error), 300);
}

/** One settlement (or, in a dry run, its check); 0 when it settles or would, 1 when refused. */
function settleTarget(io: SettleCommandDeps, database: DatabaseSync, args: Extract<SettleArgs, { mode: "settle" }>): number {
  const posting = resolveJobRef(database, args.job);
  if (typeof posting === "string") {
    io.log(`refused ${clip(args.job, 40)} (${posting})`);
    return 1;
  }
  const label = describeJob(posting);
  const dataDir = io.dataDir(args.profile);
  if (args.duplicateOf !== null) {
    const kept = resolveJobRef(database, args.duplicateOf);
    if (typeof kept === "string") {
      io.log(`refused ${clip(args.duplicateOf, 40)} (${kept})`);
      return 1;
    }
    const shared = posting.id !== kept.id ? sharedApplicationKey(database, dataDir, posting, kept) : null;
    const keptLabel = describeJob(kept) + (shared !== null && "key" in shared ? `, the same application (${describeApplicationKey(shared.key)})` : "");
    if (args.dryRun) {
      const blocker = duplicateCloseBlocker(database, dataDir, posting.id, kept.id);
      if (blocker) {
        io.log(`refused ${label} (${blocker})`);
        return 1;
      }
      io.log(`would close ${label} as a duplicate of ${keptLabel}.`);
      return 0;
    }
    try {
      closeDuplicate(database, dataDir, posting.id, kept.id, args.reason);
    } catch (error) {
      io.log(`refused ${label} (${messageOf(error)})`);
      return 1;
    }
    io.log(`closed ${label} as a duplicate of ${keptLabel}; skipped as "Duplicate posting", and its hold resolves at the next hold refresh.`);
    return 0;
  }
  if (posting.status === "APPLYING" && listBrowserRuns(database, posting.id).some((run) => run.status !== "cancelled")) {
    let closed: RunCaptureSettlement | string;
    if (args.dryRun) closed = runCaptureSettlement(database, dataDir, posting.id);
    else {
      try {
        closed = settleRunFromCapture(database, dataDir, posting.id, args.reason);
      } catch (error) {
        closed = messageOf(error);
      }
    }
    if (typeof closed === "string") {
      io.log(`refused ${label} (${closed})`);
      return 1;
    }
    io.log(args.dryRun
      ? `would close ${label}: its run ${closed.runId.slice(0, 8)}'s stop capture of ${closed.capturedAt} says "${closed.notice}", so the run would be cancelled and the job skipped as "Posting closed".`
      : `closed ${label}: its run ${closed.runId.slice(0, 8)}'s stop capture of ${closed.capturedAt} says "${closed.notice}"; the run is cancelled, the job is skipped as "Posting closed", and its hold resolves at the next hold refresh.`);
    return 0;
  }
  let settlement: CaptureSettlement | string;
  if (args.dryRun) settlement = captureSettlement(database, dataDir, posting.id);
  else {
    try {
      settlement = settleFromCapture(database, dataDir, posting.id, args.reason);
    } catch (error) {
      settlement = messageOf(error);
    }
  }
  if (typeof settlement === "string") {
    io.log(`refused ${label} (${settlement})`);
    return 1;
  }
  if (settlement.kind === "close") {
    io.log(args.dryRun
      ? `would close ${label}: its stop capture of ${settlement.capturedAt} says "${settlement.notice}", so it would be skipped as "Posting closed".`
      : `closed ${label}: its stop capture of ${settlement.capturedAt} says "${settlement.notice}"; skipped as "Posting closed", and its hold resolves at the next hold refresh.`);
  } else {
    const shown = settlement.text.length > 160 ? `${settlement.text.slice(0, 160)}…` : settlement.text;
    io.log(args.dryRun
      ? `would restate ${label}: its stop capture of ${settlement.capturedAt} is SmartRecruiters' one-click application; the stop would read "${shown}".`
      : `restated ${label}: its stop capture of ${settlement.capturedAt} is SmartRecruiters' one-click application; the stop now reads "${shown}".`);
  }
  return 0;
}

const DUPLICATE_LIST_STATUSES: ReadonlySet<string> = new Set(["READY_FOR_REVIEW", "APPROVED", "APPLYING", "SUBMITTED", "INTERVIEW", "OFFER"]);
const BASIS_RANK: Record<string, number> = { address: 0, "posting page": 1, evidence: 2 };

function claimRank(state: string | null): number {
  if (state === null) return 3;
  return state === "submitted" ? 0 : state.startsWith("possibly submitted") ? 1 : 2;
}

/**
 * Track 167 (`--duplicates`): every group of two or more unskipped records (ready, approved, applying, or submitted)
 * that resolve to the same single ATS application key, with the record to keep (submitted, then possibly submitted,
 * then running, then the strongest key basis, then the oldest) and, for each other record, the settle command that
 * would close it or why it would be refused. Read-only; returns 0.
 */
function listDuplicateApplications(io: SettleCommandDeps, database: DatabaseSync, dataDir: string): number {
  type Entry = { posting: JobPosting; identity: ApplicationIdentity; state: string | null };
  const groups = new Map<string, Entry[]>();
  for (const summary of listJobSummaries(database)) {
    if (!DUPLICATE_LIST_STATUSES.has(summary.status) || getDiscoverySkip(database, summary.id)) continue;
    const posting = getJobPosting(database, summary.id);
    if (!posting) continue;
    const identity = applicationIdentity(database, dataDir, posting);
    if (identity.keys.length !== 1) continue;
    const key = identity.keys[0]!;
    const list = groups.get(key) ?? [];
    list.push({ posting, identity, state: applicationClaimState(database, posting.id) });
    groups.set(key, list);
  }
  const duplicated = [...groups].filter(([, list]) => list.length >= 2).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  io.log("Duplicate applications by ATS application key (read-only):");
  let wouldClose = 0;
  let refused = 0;
  for (const [key, list] of duplicated) {
    const ordered = [...list].sort((a, b) =>
      claimRank(a.state) - claimRank(b.state)
      || (BASIS_RANK[a.identity.basis ?? ""] ?? 3) - (BASIS_RANK[b.identity.basis ?? ""] ?? 3)
      || (a.posting.createdAt < b.posting.createdAt ? -1 : a.posting.createdAt > b.posting.createdAt ? 1 : 0)
      || (a.posting.id < b.posting.id ? -1 : a.posting.id > b.posting.id ? 1 : 0));
    const [kept, ...others] = ordered;
    const described = describeApplicationKey(key);
    io.log(`${key} — ${described}:`);
    io.log(`  keep ${describeJob(kept!.posting)} (${kept!.identity.basis})`);
    for (const other of others) {
      const blocker = duplicateCloseBlocker(database, dataDir, other.posting.id, kept!.posting.id);
      if (blocker) {
        refused += 1;
        io.log(`  close ${describeJob(other.posting)} (${other.identity.basis}): refused (${blocker})`);
      } else {
        wouldClose += 1;
        io.log(`  close ${describeJob(other.posting)} (${other.identity.basis}): would close — pnpm pipeline:settle --job ${other.posting.id.slice(0, 8)} --duplicate-of ${kept!.posting.id.slice(0, 8)} --reason "Same application: ${described} listed at another address"`);
      }
    }
  }
  io.log(duplicated.length === 0 ? "No duplicate applications found." : `${duplicated.length} group(s): ${wouldClose} would close, ${refused} refused.`);
  return 0;
}

/**
 * `pnpm pipeline:settle`: settles one job-level stop logged before a fix,
 * from evidence already saved, under the workspace's pipeline lock.
 * `--from-capture` closes a closed posting (skipped as "Posting closed") or
 * restates SmartRecruiters' one-click stop from the stop's own capture
 * (settleFromCapture); `--duplicate-of <ref>` closes a posting listed twice
 * as a duplicate of the other record (closeDuplicate). Since Track 132,
 * `--from-capture` also closes an answered run whose continue stopped with no
 * form on a page its own capture shows closed (settleRunFromCapture). Since Track 167, `--duplicate-of` accepts two
 * records of the same ATS application key whatever their company names (sharedApplicationKey), and `--duplicates`
 * lists the current duplicates by key with the command that would close each (always read-only). Prints one line,
 * `closed`, `restated`, or `refused (<why>)`; `--dry-run` checks, writes
 * nothing, and takes no lock. No browser, no network, no model. Returns 0,
 * 1 (refused or lock), or 2 (usage).
 */
export async function runSettleCommand(argv: string[], deps: Partial<SettleCommandDeps> = {}): Promise<number> {
  const io: SettleCommandDeps = {
    open: deps.open ?? getProfileDatabase,
    close: deps.close ?? closeProfileDatabase,
    dataDir: deps.dataDir ?? resolveProfileDataDirectory,
    log: deps.log ?? ((line) => console.log(line)),
    acquireLock: deps.acquireLock ?? ((dataDir) => acquirePipelineLock(dataDir))
  };
  const args = parseSettleArgs(argv);
  if (!args) {
    io.log(SETTLE_USAGE);
    return 2;
  }
  let release: () => void = () => {};
  if (!args.dryRun) {
    try {
      release = io.acquireLock(io.dataDir(args.profile));
    } catch (error) {
      io.log(`Not run: ${messageOf(error)}`);
      return 1;
    }
  }
  try {
    const database = io.open(args.profile);
    try {
      const exit = args.mode === "duplicates" ? listDuplicateApplications(io, database, io.dataDir(args.profile)) : settleTarget(io, database, args);
      if (args.dryRun) io.log("Dry run: nothing written.");
      return exit;
    } finally {
      io.close(args.profile);
    }
  } finally {
    release();
  }
}
