import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getJobMatch,
  getJobStatus,
  listApplicationEvents,
  persistNormalizedPosting,
  persistOutcomeUpdate,
  saveJobMatch,
  setJobStatus,
  transitionJobStatus
} from "@internship-agent/db";
import {
  IllegalJobStatusTransitionError,
  KEPT_JOB_STATUS_MARKER,
  StaleJobStatusError,
  type JobMatchReport,
  type JobPostingStatus,
  type MatchVerdict
} from "@internship-agent/domain";

/**
 * (Track 220) Every job-status write is guarded by the transition table and compare-and-set; saveJobMatch never moves a job past matching backward.
 * Round 2: the run and submit paths (setJobStatus's default) never throw for a concurrent status change, a SUBMITTED write is ground truth,
 * and the match, manual and audit paths stay strict.
 */

const temporaryDirectories: string[] = [];
const openDatabases: DatabaseSync[] = [];

afterEach(() => {
  for (const database of openDatabases.splice(0)) if (database.isOpen) database.close();
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function databasePath(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-job-status-"));
  temporaryDirectories.push(directory);
  return join(directory, "x.sqlite");
}

function open(path: string): DatabaseSync {
  const database = createDatabase(path);
  openDatabases.push(database);
  return database;
}

function addPosting(database: DatabaseSync): string {
  const unique = randomUUID().slice(0, 8);
  return persistNormalizedPosting(database, {
    companyName: `Fixture Status Labs ${unique}`, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl: `https://fixture-status-${unique}.example.com/jobs/${unique}`,
    externalApplicationUrl: null, companyCareersUrl: null, contentHash: `job-status-${unique}`,
    normalizedText: "Software Intern\nFixture posting for the job-status machine.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  }).jobId;
}

/** Fixture history only: puts the job in a status with a raw write and no event. */
function forceStatus(database: DatabaseSync, jobId: string, status: JobPostingStatus): void {
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(status, jobId);
}

function updatedAt(database: DatabaseSync, jobId: string): string {
  return (database.prepare("SELECT updated_at FROM jobs WHERE id = ?").get(jobId) as { updated_at: string }).updated_at;
}

function outcomeEventCount(database: DatabaseSync, jobId: string): number {
  return (database.prepare("SELECT COUNT(*) AS count FROM outcome_events WHERE job_id = ?").get(jobId) as { count: number }).count;
}

function expectKeptNote(database: DatabaseSync, jobId: string, kept: JobPostingStatus, detailPrefix: string | null): void {
  const events = listApplicationEvents(database, jobId);
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ fromStatus: kept, toStatus: kept });
  expect(events[0]!.detail).toContain(`${KEPT_JOB_STATUS_MARKER}${kept}`);
  if (detailPrefix !== null) expect(events[0]!.detail!.startsWith(detailPrefix)).toBe(true);
  expect(getJobStatus(database, jobId)).toBe(kept);
}

function report(jobId: string, verdict: MatchVerdict, fitScore = 60, evaluatedAt = "2026-12-11T12:00:00.000Z"): JobMatchReport {
  return { jobId, verdict, eligible: verdict !== "NOT_QUALIFIED", fitScore, findings: [], reasons: [], evaluatedAt, scoringVersion: 1 };
}

describe("guarded job-status writes (Track 220)", () => {
  it("writes a legal edge with exactly one event from the actual current status", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "QUALIFIED");
    const event = setJobStatus(database, jobId, null, "PREPARING", "Fixture prepare.");
    expect(getJobStatus(database, jobId)).toBe("PREPARING");
    expect(event).toMatchObject({ fromStatus: "QUALIFIED", toStatus: "PREPARING", detail: "Fixture prepare." });
    expect(listApplicationEvents(database, jobId)).toHaveLength(1);
  });

  it("refuses an illegal edge loudly and writes nothing when strict", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    expect(() => setJobStatus(database, jobId, null, "PREPARING", undefined, { onConflict: "throw" })).toThrowError(IllegalJobStatusTransitionError);
    expect(() => transitionJobStatus(database, { jobId, to: "PREPARING" })).toThrowError(IllegalJobStatusTransitionError);
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });

  it("logs a kept-status note for an illegal edge by default, and keeps the status", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    const event = setJobStatus(database, jobId, null, "PREPARING");
    expect(event.detail).toBe("(Status left at SUBMITTED: a move to PREPARING is not allowed from it; Track 220.)");
    expectKeptNote(database, jobId, "SUBMITTED", null);
  });

  it("refuses a stale expected status when strict", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    expect(() => setJobStatus(database, jobId, "APPLYING", "READY_FOR_REVIEW", "Fixture stop.", { onConflict: "throw" })).toThrowError(StaleJobStatusError);
    expect(() => transitionJobStatus(database, { jobId, to: "READY_FOR_REVIEW", expected: "APPLYING" })).toThrowError(StaleJobStatusError);
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });

  it("logs a kept-status note for a stale expected status by default", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    const event = setJobStatus(database, jobId, "APPLYING", "READY_FOR_REVIEW", "Fixture stop.");
    expect(event.detail).toBe("Fixture stop. (Status left at SUBMITTED: it was expected to be APPLYING; Track 220.)");
    expectKeptNote(database, jobId, "SUBMITTED", "Fixture stop.");
  });

  it("does not throw on a stale write after another connection recorded a submission, and keeps SUBMITTED", () => {
    const path = databasePath();
    const first = open(path);
    const second = open(path);
    const jobId = addPosting(first);
    forceStatus(first, jobId, "APPLYING");
    expect(getJobStatus(first, jobId)).toBe("APPLYING");
    setJobStatus(second, jobId, "APPLYING", "SUBMITTED", "Fixture submission on another connection.");
    const event = setJobStatus(first, jobId, "APPLYING", "READY_FOR_REVIEW", "Fixture stale stop.");
    expect(event).toMatchObject({ fromStatus: "SUBMITTED", toStatus: "SUBMITTED" });
    expect(event.detail!.startsWith("Fixture stale stop.")).toBe(true);
    expect(event.detail).toContain(`${KEPT_JOB_STATUS_MARKER}SUBMITTED`);
    expect(getJobStatus(first, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(first, jobId).map((event) => [event.fromStatus, event.toStatus])).toEqual([["APPLYING", "SUBMITTED"], ["SUBMITTED", "SUBMITTED"]]);
    expect(() => setJobStatus(first, jobId, "APPLYING", "READY_FOR_REVIEW", "Fixture strict stop.", { onConflict: "throw" })).toThrowError(StaleJobStatusError);
  });

  it("logs an idempotent self-loop when the job already reached the target", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "READY_FOR_REVIEW");
    const event = setJobStatus(database, jobId, "APPLYING", "READY_FOR_REVIEW", "Fixture repeated stop.");
    expect(event).toMatchObject({ fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail: "Fixture repeated stop." });
    expect(getJobStatus(database, jobId)).toBe("READY_FOR_REVIEW");
  });

  it("logs a self-loop for the same status", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "APPLYING");
    expect(setJobStatus(database, jobId, "APPLYING", "APPLYING", "Fixture restart.")).toMatchObject({ fromStatus: "APPLYING", toStatus: "APPLYING" });
    expect(listApplicationEvents(database, jobId)).toHaveLength(1);
  });

  it("allows SUBMITTED → APPLYING only as a correction with a reason", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    expect(() => setJobStatus(database, jobId, "SUBMITTED", "APPLYING", "Fixture correction.", { onConflict: "throw" })).toThrowError(IllegalJobStatusTransitionError);
    expect(() => setJobStatus(database, jobId, "SUBMITTED", "APPLYING", "  ", { correction: true })).toThrowError(/needs a reason/);
    expect(() => setJobStatus(database, jobId, "SUBMITTED", "APPLYING", "  ", { correction: true, onConflict: "throw" })).toThrowError(/needs a reason/);
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    setJobStatus(database, jobId, "SUBMITTED", "APPLYING", "Fixture correction.", { correction: true });
    expect(getJobStatus(database, jobId)).toBe("APPLYING");
    expect(listApplicationEvents(database, jobId)).toHaveLength(1);
  });

  it("commits with an outer transaction, and an illegal move inside one leaves it usable", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "APPLYING");
    database.exec("BEGIN IMMEDIATE;");
    transitionJobStatus(database, { jobId, to: "SUBMITTED", expected: "APPLYING", detail: "Fixture submission." });
    expect(() => transitionJobStatus(database, { jobId, to: "PREPARING" })).toThrowError(IllegalJobStatusTransitionError);
    database.exec("COMMIT;");
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(database, jobId).map((event) => event.toStatus)).toEqual(["SUBMITTED"]);
  });
});

describe("submit path: a SUBMITTED write is ground truth (Track 220 round 2)", () => {
  it.each<JobPostingStatus>(["DISCOVERED", "NOT_QUALIFIED", "READY_FOR_REVIEW", "APPLYING", "WITHDRAWN"])(
    "moves %s to SUBMITTED with one event naming the prior status", (prior) => {
      const database = open(databasePath());
      const jobId = addPosting(database);
      forceStatus(database, jobId, prior);
      const event = setJobStatus(database, jobId, null, "SUBMITTED", "Submitted with confirmation: fixture.");
      expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
      expect(event).toMatchObject({ fromStatus: prior, toStatus: "SUBMITTED", detail: "Submitted with confirmation: fixture." });
      expect(listApplicationEvents(database, jobId)).toHaveLength(1);
    });

  it("ignores a stale expected status for a submission", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "READY_FOR_REVIEW");
    const event = setJobStatus(database, jobId, "APPLYING", "SUBMITTED", "Submitted with confirmation: receipt.", { onConflict: "throw" });
    expect(event).toMatchObject({ fromStatus: "READY_FOR_REVIEW", toStatus: "SUBMITTED" });
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
  });

  it.each<JobPostingStatus>(["INTERVIEW", "OFFER", "REJECTED"])(
    "never throws past submission (%s): keeps the status with one note in every mode", (later) => {
      for (const write of [
        (database: DatabaseSync, jobId: string) => setJobStatus(database, jobId, null, "SUBMITTED", "Submitted with confirmation: late."),
        (database: DatabaseSync, jobId: string) => setJobStatus(database, jobId, "APPLYING", "SUBMITTED", "Submitted with confirmation: late.", { onConflict: "throw" }),
        (database: DatabaseSync, jobId: string) => transitionJobStatus(database, { jobId, to: "SUBMITTED", detail: "Submitted with confirmation: late." })
      ]) {
        const database = open(databasePath());
        const jobId = addPosting(database);
        forceStatus(database, jobId, later);
        const event = write(database, jobId);
        expect(event.detail).toBe(`Submitted with confirmation: late. (Status left at ${later}: it is already past submission; Track 220.)`);
        expectKeptNote(database, jobId, later, "Submitted with confirmation: late.");
      }
    });

  it("logs a SUBMITTED self-loop", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    expect(setJobStatus(database, jobId, null, "SUBMITTED", "Submitted again.")).toMatchObject({ fromStatus: "SUBMITTED", toStatus: "SUBMITTED", detail: "Submitted again." });
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(database, jobId)).toHaveLength(1);
  });
});

describe("run path: lenient, never throws for a concurrent status change (Track 220 round 2)", () => {
  it.each<JobPostingStatus>(["NOT_QUALIFIED", "WITHDRAWN", "SUBMITTED"])(
    "a run start on %s keeps the status and logs the caller's detail with a note", (current) => {
      const database = open(databasePath());
      const jobId = addPosting(database);
      forceStatus(database, jobId, current);
      const event = setJobStatus(database, jobId, null, "APPLYING", "Browser run started from the approved package.");
      expect(event.detail).toBe(`Browser run started from the approved package. (Status left at ${current}: a move to APPLYING is not allowed from it; Track 220.)`);
      expectKeptNote(database, jobId, current, "Browser run started from the approved package.");
    });

  it.each<JobPostingStatus>(["SUBMITTED", "NEEDS_INPUT", "APPROVED", "PREPARING"])(
    "a run stop expecting APPLYING on %s keeps the status and logs a note", (current) => {
      const database = open(databasePath());
      const jobId = addPosting(database);
      forceStatus(database, jobId, current);
      const event = setJobStatus(database, jobId, "APPLYING", "READY_FOR_REVIEW", "Automatic retry: fixture.");
      expect(event.detail).toBe(`Automatic retry: fixture. (Status left at ${current}: it was expected to be APPLYING; Track 220.)`);
      expectKeptNote(database, jobId, current, "Automatic retry: fixture.");
    });

  it("a run stop on APPLYING moves, and on READY_FOR_REVIEW logs a self-loop", () => {
    const database = open(databasePath());
    const applying = addPosting(database);
    forceStatus(database, applying, "APPLYING");
    expect(setJobStatus(database, applying, "APPLYING", "READY_FOR_REVIEW", "Fixture stop.")).toMatchObject({ fromStatus: "APPLYING", toStatus: "READY_FOR_REVIEW", detail: "Fixture stop." });
    expect(getJobStatus(database, applying)).toBe("READY_FOR_REVIEW");
    const ready = addPosting(database);
    forceStatus(database, ready, "READY_FOR_REVIEW");
    expect(setJobStatus(database, ready, "APPLYING", "READY_FOR_REVIEW", "Fixture stop.")).toMatchObject({ fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail: "Fixture stop." });
  });

  it("a note leaves updated_at untouched", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "NOT_QUALIFIED");
    database.prepare("UPDATE jobs SET updated_at = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", jobId);
    setJobStatus(database, jobId, null, "APPLYING", "Fixture start.");
    expect(updatedAt(database, jobId)).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("manual and dashboard path: strict (Track 220 round 2)", () => {
  it("a recorded interview on a job that was never submitted throws and rolls back the outcome", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "READY_FOR_REVIEW");
    expect(() => persistOutcomeUpdate(database, jobId, "INTERVIEW", null)).toThrowError(IllegalJobStatusTransitionError);
    expect(getJobStatus(database, jobId)).toBe("READY_FOR_REVIEW");
    expect(outcomeEventCount(database, jobId)).toBe(0);
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });

  it("a strict prepare on a submitted job throws", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    expect(() => setJobStatus(database, jobId, null, "PREPARING", "Application preparation started.", { onConflict: "throw" })).toThrowError(IllegalJobStatusTransitionError);
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });
});

describe("audit and correction path: strict (Track 220 round 2)", () => {
  it("a correction whose expected status no longer holds throws and changes nothing", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "INTERVIEW");
    expect(() => setJobStatus(database, jobId, "SUBMITTED", "APPLYING", "Fixture correction.", { correction: true, onConflict: "throw" })).toThrowError(StaleJobStatusError);
    expect(getJobStatus(database, jobId)).toBe("INTERVIEW");
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });

  it("a correction without a reason throws in both modes and writes nothing", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "QUALIFIED");
    expect(() => setJobStatus(database, jobId, "QUALIFIED", "READY_FOR_REVIEW", undefined, { correction: true })).toThrowError(/needs a reason/);
    expect(() => setJobStatus(database, jobId, "QUALIFIED", "READY_FOR_REVIEW", "", { correction: true, onConflict: "throw" })).toThrowError(/needs a reason/);
    expect(getJobStatus(database, jobId)).toBe("QUALIFIED");
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });
});

describe("saveJobMatch never moves a job past matching backward (Track 220)", () => {
  it("keeps APPLYING and updates the match", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "APPLYING");
    saveJobMatch(database, report(jobId, "QUALIFIED", 77));
    expect(getJobStatus(database, jobId)).toBe("APPLYING");
    expect(getJobMatch(database, jobId)?.fitScore).toBe(77);
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
  });

  it("keeps READY_FOR_REVIEW on a NEEDS_REVIEW re-match", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "READY_FOR_REVIEW");
    saveJobMatch(database, report(jobId, "NEEDS_REVIEW"));
    expect(getJobStatus(database, jobId)).toBe("READY_FOR_REVIEW");
  });

  it("keeps SUBMITTED on a QUALIFIED re-match", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "SUBMITTED");
    saveJobMatch(database, report(jobId, "QUALIFIED"));
    expect(getJobStatus(database, jobId)).toBe("SUBMITTED");
  });

  it("moves a ready job to NOT_QUALIFIED on a NOT_QUALIFIED re-match, with one event", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "READY_FOR_REVIEW");
    saveJobMatch(database, report(jobId, "NOT_QUALIFIED", 10));
    expect(getJobStatus(database, jobId)).toBe("NOT_QUALIFIED");
    const events = listApplicationEvents(database, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ fromStatus: "READY_FOR_REVIEW", toStatus: "NOT_QUALIFIED", detail: null });
  });

  it("moves a first match of a discovered job and logs it", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    saveJobMatch(database, report(jobId, "QUALIFIED"));
    expect(getJobStatus(database, jobId)).toBe("QUALIFIED");
    expect(listApplicationEvents(database, jobId).map((event) => [event.fromStatus, event.toStatus])).toEqual([["DISCOVERED", "QUALIFIED"]]);
    expect(updatedAt(database, jobId)).toBe("2026-12-11T12:00:00.000Z");
  });

  it("logs nothing for a same-status re-match but sets updated_at, and logs a given detail", () => {
    const database = open(databasePath());
    const jobId = addPosting(database);
    forceStatus(database, jobId, "QUALIFIED");
    saveJobMatch(database, report(jobId, "QUALIFIED", 60, "2026-12-11T13:00:00.000Z"));
    expect(listApplicationEvents(database, jobId)).toHaveLength(0);
    expect(updatedAt(database, jobId)).toBe("2026-12-11T13:00:00.000Z");
    saveJobMatch(database, report(jobId, "QUALIFIED", 61, "2026-12-11T14:00:00.000Z"), { detail: "Fixture re-evaluation." });
    const events = listApplicationEvents(database, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ fromStatus: "QUALIFIED", toStatus: "QUALIFIED", detail: "Fixture re-evaluation." });
  });
});
