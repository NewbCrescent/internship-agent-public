import { describe, expect, it } from "vitest";

import {
  auditJobStatus,
  isJobStatusTransitionAllowed,
  JOB_STATUS_CORRECTIONS,
  JOB_STATUS_TRANSITIONS,
  jobPostingStatusSchema,
  jobStatusAfterMatch,
  KEPT_JOB_STATUS_MARKER,
  keptJobStatusNote,
  matchStatusForVerdict,
  matchVerdictSchema,
  MATCHING_JOB_STATUSES,
  PRE_RUN_JOB_STATUSES,
  type JobPostingStatus,
  type JobStatusAuditInput,
  type MatchVerdict
} from "@internship-agent/domain";

/** (Track 220) The job-status state machine: the transition table, the match rule, and the status audit's classifier. */

const STATUSES = jobPostingStatusSchema.options;

/** Every edge a job-status writer uses today, labelled with its caller. */
const USED_EDGES: Array<[JobPostingStatus, JobPostingStatus, string]> = [
  ["DISCOVERED", "QUALIFIED", "saveJobMatch first match"],
  ["DISCOVERED", "NOT_QUALIFIED", "saveJobMatch first match"],
  ["DISCOVERED", "ANALYZING", "saveJobMatch NEEDS_REVIEW"],
  ["ANALYZING", "QUALIFIED", "saveJobMatch re-match"],
  ["ANALYZING", "NOT_QUALIFIED", "saveJobMatch re-match"],
  ["QUALIFIED", "ANALYZING", "saveJobMatch re-match"],
  ["QUALIFIED", "NOT_QUALIFIED", "saveJobMatch re-match"],
  ["NOT_QUALIFIED", "QUALIFIED", "saveJobMatch re-match"],
  ["NOT_QUALIFIED", "ANALYZING", "saveJobMatch re-match"],
  ["PREPARING", "NOT_QUALIFIED", "saveJobMatch NOT_QUALIFIED re-match"],
  ["NEEDS_INPUT", "NOT_QUALIFIED", "saveJobMatch NOT_QUALIFIED re-match"],
  ["READY_FOR_REVIEW", "NOT_QUALIFIED", "saveJobMatch NOT_QUALIFIED re-match"],
  ["APPROVED", "NOT_QUALIFIED", "saveJobMatch NOT_QUALIFIED re-match"],
  ["QUALIFIED", "PREPARING", "application-orchestrator prepareApplication"],
  ["ANALYZING", "PREPARING", "application-orchestrator prepareApplication (pursued on fit)"],
  ["READY_FOR_REVIEW", "PREPARING", "resume refresh re-prepares"],
  ["NEEDS_INPUT", "PREPARING", "resume refresh re-prepares"],
  ["APPROVED", "PREPARING", "resume refresh re-prepares"],
  ["APPLYING", "PREPARING", "resume refresh re-prepares"],
  ["PREPARING", "NEEDS_INPUT", "application-orchestrator blocked package"],
  ["PREPARING", "READY_FOR_REVIEW", "application-orchestrator verified package"],
  ["READY_FOR_REVIEW", "APPROVED", "application-orchestrator approveApplication"],
  ["READY_FOR_REVIEW", "WITHDRAWN", "application-orchestrator withdrawApplication"],
  ["SUBMITTED", "WITHDRAWN", "application-orchestrator withdrawApplication"],
  ["READY_FOR_REVIEW", "SUBMITTED", "application-orchestrator recordManualApplication"],
  ["NEEDS_INPUT", "SUBMITTED", "application-orchestrator recordManualApplication"],
  ["APPROVED", "APPLYING", "browser-orchestrator startBrowserRun"],
  ["READY_FOR_REVIEW", "APPLYING", "browser-orchestrator automatic start"],
  ["APPLYING", "SUBMITTED", "browser-orchestrator / stepped-form-run submission"],
  ["APPLYING", "READY_FOR_REVIEW", "pipeline-orchestrator, stale-stop-settlement, automatic-retry, captcha-session"],
  ["SUBMITTED", "INTERVIEW", "outcome-repository recordOutcome"],
  ["SUBMITTED", "REJECTED", "outcome-repository recordOutcome"],
  ["SUBMITTED", "OFFER", "outcome-repository recordOutcome"],
  ["INTERVIEW", "OFFER", "outcome-repository recordOutcome"],
  ["INTERVIEW", "REJECTED", "outcome-repository recordOutcome"],
  ["INTERVIEW", "WITHDRAWN", "outcome-repository recordOutcome"],
  ["APPROVED", "SUBMITTED", "application-hold-repository submitOnReceipt"],
  ["WITHDRAWN", "SUBMITTED", "a confirmed submission after a withdraw"]
];

const ILLEGAL_EDGES: Array<[JobPostingStatus, JobPostingStatus]> = [
  ["SUBMITTED", "PREPARING"],
  ["SUBMITTED", "READY_FOR_REVIEW"],
  ["SUBMITTED", "APPLYING"],
  ["SUBMITTED", "QUALIFIED"],
  ["WITHDRAWN", "APPLYING"],
  ["REJECTED", "INTERVIEW"],
  ["OFFER", "SUBMITTED"],
  ["INTERVIEW", "SUBMITTED"],
  ["APPLYING", "ANALYZING"],
  ["APPLYING", "QUALIFIED"],
  ["APPLYING", "NOT_QUALIFIED"],
  ["READY_FOR_REVIEW", "ANALYZING"],
  ["READY_FOR_REVIEW", "QUALIFIED"],
  ["DISCOVERED", "READY_FOR_REVIEW"],
  ["DISCOVERED", "APPLYING"],
  ["NOT_QUALIFIED", "PREPARING"]
];

describe("job-status transition table (Track 220)", () => {
  it("has a row for every status with only valid, distinct targets", () => {
    expect(Object.keys(JOB_STATUS_TRANSITIONS).sort()).toEqual([...STATUSES].sort());
    for (const from of STATUSES) {
      const targets = JOB_STATUS_TRANSITIONS[from];
      expect(new Set(targets).size).toBe(targets.length);
      for (const to of targets) {
        expect(STATUSES).toContain(to);
        expect(to).not.toBe(from);
      }
    }
    for (const [from, targets] of Object.entries(JOB_STATUS_CORRECTIONS)) {
      expect(STATUSES).toContain(from);
      for (const to of targets ?? []) expect(STATUSES).toContain(to);
    }
  });

  it.each(USED_EDGES)("allows %s → %s (%s)", (from, to) => {
    expect(isJobStatusTransitionAllowed(from, to)).toBe(true);
  });

  it("allows every status to move to itself", () => {
    for (const status of STATUSES) expect(isJobStatusTransitionAllowed(status, status)).toBe(true);
  });

  it("allows WITHDRAWN from every other status and SUBMITTED from every status before it", () => {
    for (const status of STATUSES) expect(isJobStatusTransitionAllowed(status, "WITHDRAWN")).toBe(true);
    for (const status of ["DISCOVERED", "ANALYZING", "QUALIFIED", "NOT_QUALIFIED", "PREPARING", "NEEDS_INPUT", "READY_FOR_REVIEW", "APPROVED", "APPLYING", "WITHDRAWN"] as const) {
      expect(isJobStatusTransitionAllowed(status, "SUBMITTED")).toBe(true);
    }
  });

  it.each(ILLEGAL_EDGES)("rejects %s → %s", (from, to) => {
    expect(isJobStatusTransitionAllowed(from, to)).toBe(false);
  });

  it("opens correction edges only with correction: true", () => {
    expect(isJobStatusTransitionAllowed("SUBMITTED", "APPLYING")).toBe(false);
    expect(isJobStatusTransitionAllowed("SUBMITTED", "APPLYING", { correction: true })).toBe(true);
    for (const from of ["ANALYZING", "QUALIFIED"] as const) {
      expect(isJobStatusTransitionAllowed(from, "READY_FOR_REVIEW")).toBe(false);
      expect(isJobStatusTransitionAllowed(from, "READY_FOR_REVIEW", { correction: true })).toBe(true);
    }
    expect(isJobStatusTransitionAllowed("SUBMITTED", "PREPARING", { correction: true })).toBe(false);
    expect(isJobStatusTransitionAllowed("SUBMITTED", "QUALIFIED", { correction: true })).toBe(false);
  });
});

describe("the status a saved match leaves a job in (Track 220)", () => {
  it("maps each verdict to its matching status", () => {
    expect(matchStatusForVerdict("QUALIFIED")).toBe("QUALIFIED");
    expect(matchStatusForVerdict("NOT_QUALIFIED")).toBe("NOT_QUALIFIED");
    expect(matchStatusForVerdict("NEEDS_REVIEW")).toBe("ANALYZING");
  });

  const verdicts: readonly MatchVerdict[] = matchVerdictSchema.options;
  const cases = STATUSES.flatMap((status) => verdicts.map((verdict) => [status, verdict] as const));

  it.each(cases)("%s with a %s match", (current, verdict) => {
    const next = jobStatusAfterMatch(current, verdict);
    if (MATCHING_JOB_STATUSES.has(current)) expect(next).toBe(matchStatusForVerdict(verdict));
    else if (PRE_RUN_JOB_STATUSES.has(current)) expect(next).toBe(verdict === "NOT_QUALIFIED" ? "NOT_QUALIFIED" : current);
    else expect(next).toBe(current);
    expect(isJobStatusTransitionAllowed(current, next)).toBe(true);
  });

  it("never moves APPLYING or a submitted or settled job", () => {
    for (const status of ["APPLYING", "SUBMITTED", "INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"] as const) {
      for (const verdict of verdicts) expect(jobStatusAfterMatch(status, verdict)).toBe(status);
    }
  });
});

describe("the status audit's classifier (Track 220)", () => {
  const base: JobStatusAuditInput = {
    status: "ANALYZING",
    latestEvent: { toStatus: "READY_FOR_REVIEW", createdAt: "2026-12-01T00:00:00.000Z" },
    match: { verdict: "NEEDS_REVIEW", evaluatedAt: "2026-12-02T00:00:00.000Z" },
    runStatuses: [],
    activeHolds: 0,
    everSubmitted: false,
    hasPackage: true
  };

  it("restores a ready status a later NEEDS_REVIEW match overwrote", () => {
    expect(auditJobStatus(base)).toEqual({ kind: "match-overwrote", repairTo: "READY_FOR_REVIEW" });
    expect(auditJobStatus({ ...base, status: "QUALIFIED", match: { verdict: "QUALIFIED", evaluatedAt: "2026-12-02T00:00:00.000Z" } }))
      .toEqual({ kind: "match-overwrote", repairTo: "READY_FOR_REVIEW" });
  });

  it("explains, without repairing, a NOT_QUALIFIED match and a job with no package", () => {
    expect(auditJobStatus({ ...base, status: "NOT_QUALIFIED", match: { verdict: "NOT_QUALIFIED", evaluatedAt: "2026-12-02T00:00:00.000Z" } }))
      .toEqual({ kind: "explained-by-match", repairTo: null });
    expect(auditJobStatus({ ...base, hasPackage: false })).toEqual({ kind: "explained-by-match", repairTo: null });
    expect(auditJobStatus({ ...base, status: "NOT_QUALIFIED", latestEvent: { toStatus: "DISCOVERED", createdAt: "2026-12-01T00:00:00.000Z" }, match: { verdict: "NOT_QUALIFIED", evaluatedAt: "2026-12-02T00:00:00.000Z" } }))
      .toEqual({ kind: "explained-by-match", repairTo: null });
  });

  it("calls a status unexplained when the match is older than the event or disagrees with the status", () => {
    expect(auditJobStatus({ ...base, match: { verdict: "NEEDS_REVIEW", evaluatedAt: "2026-11-30T00:00:00.000Z" } }))
      .toEqual({ kind: "unexplained", repairTo: null });
    expect(auditJobStatus({ ...base, status: "NOT_QUALIFIED", latestEvent: { toStatus: "APPLYING", createdAt: "2026-12-01T00:00:00.000Z" }, match: { verdict: "QUALIFIED", evaluatedAt: "2026-12-02T00:00:00.000Z" } }))
      .toEqual({ kind: "unexplained", repairTo: null });
  });

  it("restores a job stranded in APPLYING after a failed start and leaves a stuck one", () => {
    const applying = { ...base, status: "APPLYING" as const, runStatuses: ["cancelled", "cancelled"] };
    expect(auditJobStatus(applying)).toEqual({ kind: "stranded-applying", repairTo: "READY_FOR_REVIEW" });
    expect(auditJobStatus({ ...applying, runStatuses: [], latestEvent: { toStatus: "APPLYING", createdAt: "2026-12-01T00:00:00.000Z" } }))
      .toEqual({ kind: "stuck-applying", repairTo: null });
  });

  it("never repairs a possible submission", () => {
    expect(auditJobStatus({ ...base, status: "APPLYING", runStatuses: ["cancelled", "failed"] }))
      .toEqual({ kind: "possible-submission", repairTo: null });
    expect(auditJobStatus({ ...base, status: "APPLYING", runStatuses: [], activeHolds: 1 }))
      .toEqual({ kind: "possible-submission", repairTo: null });
    expect(auditJobStatus({ ...base, everSubmitted: true })).toEqual({ kind: "possible-submission", repairTo: null });
    expect(auditJobStatus({ ...base, activeHolds: 1 })).toEqual({ kind: "possible-submission", repairTo: null });
  });

  it("finds nothing in a consistent job or one with no events", () => {
    expect(auditJobStatus({ ...base, status: "READY_FOR_REVIEW" })).toBeNull();
    expect(auditJobStatus({ ...base, latestEvent: null })).toBeNull();
    expect(auditJobStatus({ ...base, status: "APPLYING", latestEvent: { toStatus: "APPLYING", createdAt: "2026-12-01T00:00:00.000Z" }, runStatuses: ["started"] })).toBeNull();
  });
});

describe("kept-status notes (Track 220 round 2)", () => {
  it("keeps the caller's detail as the prefix and names the kept status and the reason", () => {
    const note = keptJobStatusNote("Browser run started from the approved package.", "NOT_QUALIFIED", "a move to APPLYING is not allowed from it");
    expect(note).toBe("Browser run started from the approved package. (Status left at NOT_QUALIFIED: a move to APPLYING is not allowed from it; Track 220.)");
    expect(note.startsWith("Browser run started from the approved package.")).toBe(true);
    expect(note).toContain(`${KEPT_JOB_STATUS_MARKER}NOT_QUALIFIED`);
  });

  it("is just the parenthesis when there is no detail", () => {
    expect(keptJobStatusNote(undefined, "SUBMITTED", "it is already past submission")).toBe("(Status left at SUBMITTED: it is already past submission; Track 220.)");
    expect(keptJobStatusNote("   ", "APPROVED", "x")).toBe("(Status left at APPROVED: x; Track 220.)");
    expect(keptJobStatusNote(null, "APPROVED", "x")).toBe("(Status left at APPROVED: x; Track 220.)");
  });

  it("stays within 1,000 characters, shortening the prefix so the marker survives", () => {
    const detail = `Automatic retry: ${"x".repeat(1_200)}`;
    const note = keptJobStatusNote(detail, "SUBMITTED", "it was expected to be APPLYING");
    expect(note.length).toBeLessThanOrEqual(1_000);
    expect(note.startsWith("Automatic retry: x")).toBe(true);
    expect(note.endsWith("(Status left at SUBMITTED: it was expected to be APPLYING; Track 220.)")).toBe(true);
  });
});
