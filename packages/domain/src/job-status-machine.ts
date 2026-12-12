import type { JobPostingStatus } from "./job-posting";
import type { MatchVerdict } from "./matching";

/**
 * Track 220: the job-status state machine.
 * Every job-status write in packages/db goes through `transitionJobStatus`,
 * which allows only the edges below (plus every status to itself) and the
 * explicit, logged corrections.
 *
 * Its callers fall into five classes (round 2):
 * - submit path (browser, stepped-form and receipt submissions, the manual
 *   check-off): a SUBMITTED write is ground truth, moves from every status
 *   that allows it, and never throws for a status reason;
 * - run path (run start, run stops, retries, CAPTCHA and stale-stop
 *   settlement): lenient, it applies the move when it is legal from the status
 *   it observes under the write lock, otherwise it logs a note that keeps
 *   that status ("Status left at <status>: <reason>");
 * - match (saveJobMatch): strict;
 * - manual / dashboard (prepare, approve, withdraw, recorded outcomes): strict,
 *   fails loudly;
 * - audit / correction (correctSubmittedRun, the status audit's repair):
 *   strict with an explicit correction, fails loudly.
 */

/** Statuses a saved match may move freely between. */
export const MATCHING_JOB_STATUSES: ReadonlySet<JobPostingStatus> = new Set<JobPostingStatus>([
  "DISCOVERED",
  "ANALYZING",
  "QUALIFIED",
  "NOT_QUALIFIED"
]);

/** Prepared or preparing statuses before any browser run starts. */
export const PRE_RUN_JOB_STATUSES: ReadonlySet<JobPostingStatus> = new Set<JobPostingStatus>([
  "PREPARING",
  "NEEDS_INPUT",
  "READY_FOR_REVIEW",
  "APPROVED"
]);

/** Statuses that mean an application went out. */
export const SUBMITTED_OR_LATER_JOB_STATUSES: ReadonlySet<JobPostingStatus> = new Set<JobPostingStatus>([
  "SUBMITTED",
  "INTERVIEW",
  "OFFER",
  "REJECTED"
]);

/** Statuses no matching or preparation step moves a job out of. */
export const SETTLED_JOB_STATUSES: ReadonlySet<JobPostingStatus> = new Set<JobPostingStatus>([
  "SUBMITTED",
  "INTERVIEW",
  "OFFER",
  "REJECTED",
  "WITHDRAWN"
]);

/**
 * Allowed from → to edges (every status may also move to itself, logged).
 * Derived from every job-status writer in the code (Track 220).
 */
export const JOB_STATUS_TRANSITIONS: Readonly<Record<JobPostingStatus, readonly JobPostingStatus[]>> = {
  // saveJobMatch (first match), discovery notes; a confirmed submission; withdraw.
  DISCOVERED: ["ANALYZING", "QUALIFIED", "NOT_QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // saveJobMatch re-match; prepareApplication on a pursued needs-review posting; submission; withdraw.
  ANALYZING: ["QUALIFIED", "NOT_QUALIFIED", "PREPARING", "SUBMITTED", "WITHDRAWN"],
  // saveJobMatch re-match; prepareApplication; submission; withdraw.
  QUALIFIED: ["ANALYZING", "NOT_QUALIFIED", "PREPARING", "SUBMITTED", "WITHDRAWN"],
  // saveJobMatch re-match; submission; withdraw.
  NOT_QUALIFIED: ["ANALYZING", "QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // prepareApplication outcome; a NOT_QUALIFIED re-match; submission; withdraw.
  PREPARING: ["NEEDS_INPUT", "READY_FOR_REVIEW", "NOT_QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // resume refresh re-prepares; a NOT_QUALIFIED re-match; manual submission; withdraw.
  NEEDS_INPUT: ["PREPARING", "NOT_QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // resume refresh; approve; automatic browser start; a NOT_QUALIFIED re-match; manual submission; withdraw.
  READY_FOR_REVIEW: ["PREPARING", "APPROVED", "APPLYING", "NOT_QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // resume refresh; browser start; a NOT_QUALIFIED re-match; submission; withdraw.
  APPROVED: ["PREPARING", "APPLYING", "NOT_QUALIFIED", "SUBMITTED", "WITHDRAWN"],
  // resume refresh; run stops, retries, captcha and stale-stop settlement; browser submission; withdraw.
  APPLYING: ["PREPARING", "READY_FOR_REVIEW", "SUBMITTED", "WITHDRAWN"],
  // recordOutcome; withdraw.
  SUBMITTED: ["INTERVIEW", "REJECTED", "OFFER", "WITHDRAWN"],
  // recordOutcome; withdraw.
  INTERVIEW: ["OFFER", "REJECTED", "WITHDRAWN"],
  // withdraw.
  OFFER: ["WITHDRAWN"],
  // withdraw.
  REJECTED: ["WITHDRAWN"],
  // A submission confirmed after a withdraw is still a real-world fact.
  WITHDRAWN: ["SUBMITTED"]
};

/**
 * Explicit corrections, allowed only with `correction: true` and a reason.
 * SUBMITTED → APPLYING is correctSubmittedRun; ANALYZING/QUALIFIED back to a
 * pre-run status is the status audit restoring what a re-saved match overwrote.
 */
export const JOB_STATUS_CORRECTIONS: Readonly<Partial<Record<JobPostingStatus, readonly JobPostingStatus[]>>> = {
  SUBMITTED: ["APPLYING"],
  ANALYZING: ["PREPARING", "NEEDS_INPUT", "READY_FOR_REVIEW", "APPROVED"],
  QUALIFIED: ["PREPARING", "NEEDS_INPUT", "READY_FOR_REVIEW", "APPROVED"]
};

/** Whether a job may move from `from` to `to`; corrections need `correction: true`. */
export function isJobStatusTransitionAllowed(
  from: JobPostingStatus,
  to: JobPostingStatus,
  options: { correction?: boolean } = {}
): boolean {
  if (from === to) return true;
  if (JOB_STATUS_TRANSITIONS[from].includes(to)) return true;
  return options.correction === true && (JOB_STATUS_CORRECTIONS[from] ?? []).includes(to);
}

/** How a status write treats a stale or illegal move: throw, or log a note that keeps the observed status. */
export type JobStatusConflictMode = "throw" | "note";

/** The text a kept-status note carries after the caller's detail. */
export const KEPT_JOB_STATUS_MARKER = "Status left at ";

/**
 * The detail of a note logged when a lenient status write keeps the observed
 * status: the caller's detail stays the prefix, then why the status was kept;
 * the whole note is at most 1,000 characters (the prefix is shortened first,
 * so the marker always survives).
 */
export function keptJobStatusNote(detail: string | null | undefined, kept: JobPostingStatus, reason: string): string {
  const note = `(${KEPT_JOB_STATUS_MARKER}${kept}: ${reason}; Track 220.)`.slice(0, 1_000);
  const prefix = (detail?.trim() ?? "").slice(0, Math.max(0, 1_000 - note.length - 1)).trimEnd();
  return prefix ? `${prefix} ${note}` : note;
}

/** A status write the transition table does not allow. */
export class IllegalJobStatusTransitionError extends Error {
  readonly jobId: string;
  readonly from: JobPostingStatus;
  readonly to: JobPostingStatus;
  readonly correction: boolean;

  constructor(jobId: string, from: JobPostingStatus, to: JobPostingStatus, correction: boolean) {
    super(`Job status cannot move from ${from} to ${to}${correction ? " as a correction" : ""}.`);
    this.name = "IllegalJobStatusTransitionError";
    this.jobId = jobId;
    this.from = from;
    this.to = to;
    this.correction = correction;
  }
}

/** A status write whose expected current status no longer holds. */
export class StaleJobStatusError extends Error {
  readonly jobId: string;
  readonly expected: JobPostingStatus;
  readonly actual: JobPostingStatus | null;

  constructor(jobId: string, expected: JobPostingStatus, actual: JobPostingStatus | null) {
    super(`The job's status changed: expected ${expected}, found ${actual ?? "no posting"}.`);
    this.name = "StaleJobStatusError";
    this.jobId = jobId;
    this.expected = expected;
    this.actual = actual;
  }
}

/** The matching status a verdict implies: QUALIFIED, NOT_QUALIFIED, or ANALYZING for NEEDS_REVIEW. */
export function matchStatusForVerdict(verdict: MatchVerdict): JobPostingStatus {
  return verdict === "QUALIFIED" ? "QUALIFIED" : verdict === "NOT_QUALIFIED" ? "NOT_QUALIFIED" : "ANALYZING";
}

/**
 * The status a saved match leaves a job in.
 * A job still in matching follows the verdict; a prepared job before any run
 * leaves the ready queue only on a NOT_QUALIFIED verdict; a job in a browser
 * run, submitted, or settled never moves.
 */
export function jobStatusAfterMatch(current: JobPostingStatus, verdict: MatchVerdict): JobPostingStatus {
  if (MATCHING_JOB_STATUSES.has(current)) return matchStatusForVerdict(verdict);
  if (PRE_RUN_JOB_STATUSES.has(current)) return verdict === "NOT_QUALIFIED" ? "NOT_QUALIFIED" : current;
  return current;
}

export type JobStatusAuditInput = {
  status: JobPostingStatus;
  latestEvent: { toStatus: JobPostingStatus; createdAt: string } | null;
  match: { verdict: MatchVerdict; evaluatedAt: string } | null;
  runStatuses: readonly string[];
  activeHolds: number;
  everSubmitted: boolean;
  hasPackage: boolean;
};

export type JobStatusFindingKind =
  | "match-overwrote"
  | "stranded-applying"
  | "stuck-applying"
  | "possible-submission"
  | "explained-by-match"
  | "unexplained";

export type JobStatusFinding = { kind: JobStatusFindingKind; repairTo: JobPostingStatus | null };

/**
 * Classifies a job whose status disagrees with its latest event, or that sits
 * in APPLYING with no live run. Only a pre-run status a re-saved match
 * overwrote and a job stranded in APPLYING after a failed start get a
 * repair target; a job with any sign of a submission never does.
 */
export function auditJobStatus(input: JobStatusAuditInput): JobStatusFinding | null {
  const possibleSubmission = input.everSubmitted
    || input.activeHolds > 0
    || input.runStatuses.some((status) => status === "submitted" || status === "submitting" || status === "failed");

  if (input.status === "APPLYING" && input.runStatuses.every((status) => status === "cancelled")) {
    if (possibleSubmission) return { kind: "possible-submission", repairTo: null };
    if (input.latestEvent?.toStatus === "READY_FOR_REVIEW") return { kind: "stranded-applying", repairTo: "READY_FOR_REVIEW" };
    return { kind: "stuck-applying", repairTo: null };
  }
  if (input.latestEvent === null || input.status === input.latestEvent.toStatus) return null;
  if (possibleSubmission) return { kind: "possible-submission", repairTo: null };

  const { latestEvent, match } = input;
  if (
    MATCHING_JOB_STATUSES.has(input.status)
    && match !== null
    && input.status === matchStatusForVerdict(match.verdict)
    && match.evaluatedAt >= latestEvent.createdAt
  ) {
    if (PRE_RUN_JOB_STATUSES.has(latestEvent.toStatus) && match.verdict !== "NOT_QUALIFIED" && input.hasPackage) {
      return { kind: "match-overwrote", repairTo: latestEvent.toStatus };
    }
    return { kind: "explained-by-match", repairTo: null };
  }
  return { kind: "unexplained", repairTo: null };
}
