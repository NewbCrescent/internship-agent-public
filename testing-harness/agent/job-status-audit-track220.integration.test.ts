import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  listApplicationEvents,
  logApplicationEvent,
  persistNormalizedPosting,
  saveApplicationPackage,
  saveBrowserRun,
  saveJobMatch
} from "@internship-agent/db";
import type { BrowserRun, JobPostingStatus, MatchVerdict } from "@internship-agent/domain";
import {
  acquirePipelineLock,
  JOB_STATUS_AUDIT_USAGE,
  matchOverwriteRepairDetail,
  runJobStatusAuditCommand,
  STRANDED_APPLYING_REPAIR_DETAIL
} from "@internship-agent/agent";

/**
 * `pnpm jobs:status-audit` (Track 220) against disposable SQLite: a dry run
 * writes nothing and takes no lock; --repair restores only a pre-run status a
 * re-saved match overwrote and a job stranded in APPLYING after a failed
 * start, never a job with a possible submission. Fictional companies.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

type Key = "overwrote" | "stranded" | "stuck" | "failedRun" | "everSubmitted" | "explained" | "unexplained" | "consistent";

const LATER = () => new Date(Date.now() + 60_000).toISOString();

function addPosting(database: DatabaseSync, companyName: string): string {
  const unique = randomUUID().slice(0, 8);
  return persistNormalizedPosting(database, {
    companyName, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl: `https://example.test/jobs/status-audit-${unique}`, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `status-audit-${unique}`,
    normalizedText: "Software Intern\nFixture posting for the job status audit.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  }).jobId;
}

function forceStatus(database: DatabaseSync, jobId: string, status: JobPostingStatus): void {
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(status, jobId);
}

function event(database: DatabaseSync, jobId: string, fromStatus: JobPostingStatus | null, toStatus: JobPostingStatus, detail?: string): void {
  logApplicationEvent(database, { jobId, fromStatus, toStatus, detail });
}

function addPackage(database: DatabaseSync, jobId: string): string {
  const id = randomUUID();
  saveApplicationPackage(database, { id, jobId, createdAt: new Date().toISOString(), summary: "Fixture", answers: [], bullets: [], claims: [] });
  return id;
}

function addRun(database: DatabaseSync, jobId: string, packageId: string, status: BrowserRun["status"]): void {
  const now = new Date().toISOString();
  saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply", status, packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: [], pauses: [], submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: now, updatedAt: now
  });
}

function match(database: DatabaseSync, jobId: string, verdict: MatchVerdict, evaluatedAt: string): void {
  saveJobMatch(database, {
    jobId, verdict, eligible: verdict !== "NOT_QUALIFIED", fitScore: 50, findings: [], reasons: [], evaluatedAt, scoringVersion: 1
  });
}

function workspace(): { directory: string; path: string; database: DatabaseSync; ids: Record<Key, string> } {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-status-audit-"));
  temporaryDirectories.push(directory);
  const path = join(directory, "test.sqlite");
  const database = createDatabase(path);

  // A ready job a later NEEDS_REVIEW match overwrote to ANALYZING without an event.
  const overwrote = addPosting(database, "Overwritten Fixture Co");
  event(database, overwrote, "PREPARING", "READY_FOR_REVIEW", "Fixture ready.");
  addPackage(database, overwrote);
  forceStatus(database, overwrote, "ANALYZING");
  match(database, overwrote, "NEEDS_REVIEW", LATER());

  // Stranded in APPLYING after a failed start: every run cancelled, latest event a READY_FOR_REVIEW note.
  const stranded = addPosting(database, "Stranded Fixture Co");
  const strandedPackage = addPackage(database, stranded);
  addRun(database, stranded, strandedPackage, "cancelled");
  addRun(database, stranded, strandedPackage, "cancelled");
  event(database, stranded, "READY_FOR_REVIEW", "APPLYING", "Fixture automatic start.");
  event(database, stranded, "APPLYING", "READY_FOR_REVIEW", "Automatic browser run failed: database is locked");
  forceStatus(database, stranded, "APPLYING");

  // Stuck in APPLYING with no run; the latest event agrees.
  const stuck = addPosting(database, "Stuck Fixture Co");
  event(database, stuck, "READY_FOR_REVIEW", "APPLYING", "Fixture automatic start.");
  forceStatus(database, stuck, "APPLYING");

  // APPLYING with a failed run: a possible submission.
  const failedRun = addPosting(database, "Failed Run Fixture Co");
  addRun(database, failedRun, addPackage(database, failedRun), "failed");
  event(database, failedRun, "APPLYING", "READY_FOR_REVIEW", "Fixture stop note.");
  forceStatus(database, failedRun, "APPLYING");

  // A demoted job that was once submitted.
  const everSubmitted = addPosting(database, "Ever Submitted Fixture Co");
  addPackage(database, everSubmitted);
  event(database, everSubmitted, "APPLYING", "SUBMITTED", "Fixture submission.");
  event(database, everSubmitted, "SUBMITTED", "READY_FOR_REVIEW", "Fixture old hand restore.");
  forceStatus(database, everSubmitted, "ANALYZING");
  match(database, everSubmitted, "NEEDS_REVIEW", LATER());

  // NOT_QUALIFIED by a newer match after a DISCOVERED note.
  const explained = addPosting(database, "Explained Fixture Co");
  event(database, explained, "DISCOVERED", "DISCOVERED", "Fixture discovery note.");
  forceStatus(database, explained, "NOT_QUALIFIED");
  match(database, explained, "NOT_QUALIFIED", LATER());

  // NOT_QUALIFIED with a QUALIFIED match after an APPLYING event: unexplained.
  const unexplained = addPosting(database, "Unexplained Fixture Co");
  match(database, unexplained, "QUALIFIED", new Date().toISOString());
  event(database, unexplained, "READY_FOR_REVIEW", "APPLYING", "Fixture automatic start.");
  forceStatus(database, unexplained, "NOT_QUALIFIED");

  // Consistent: the first match moved it and logged the move.
  const consistent = addPosting(database, "Consistent Fixture Co");
  match(database, consistent, "QUALIFIED", new Date().toISOString());

  return { directory, path, database, ids: { overwrote, stranded, stuck, failedRun, everSubmitted, explained, unexplained, consistent } };
}

function snapshot(database: DatabaseSync): unknown {
  return database.prepare(`SELECT j.id, j.status, j.updated_at, (SELECT COUNT(*) FROM application_events e WHERE e.job_id = j.id) AS events
    FROM jobs j ORDER BY j.id`).all();
}

function statusOf(database: DatabaseSync, jobId: string): string {
  return (database.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as { status: string }).status;
}

type ParsedReport = { profile: string; repair: boolean; checked: number; counts: Record<string, number>; findings: Array<{ job: string; kind: string; outcome: string; repairTo: string | null }>; errors: string[] };

function parseReport(output: string[]): ParsedReport {
  const line = output.find((entry) => entry.startsWith("JOB_STATUS_AUDIT_REPORT "));
  expect(line).toBeDefined();
  return JSON.parse(line!.slice("JOB_STATUS_AUDIT_REPORT ".length)) as ParsedReport;
}

describe("pnpm jobs:status-audit (Track 220)", () => {
  it("classifies each job in a dry run, writes nothing, takes no lock, and repairs only the two repairable jobs", () => {
    const { directory, path, database, ids } = workspace();
    let output: string[] = [];
    let writable: DatabaseSync | null = null;
    let locks = 0;
    const deps = {
      log: (line: string) => output.push(line),
      openReadOnly: () => new DatabaseSync(path, { readOnly: true }),
      openForWrite: () => (writable = createDatabase(path)),
      closeForWrite: () => {
        writable?.close();
        writable = null;
      },
      dataDir: () => directory,
      acquireLock: (dataDir: string) => {
        locks += 1;
        return acquirePipelineLock(dataDir);
      }
    };

    const before = snapshot(database);
    expect(runJobStatusAuditCommand(["--profile", "demo"], deps)).toBe(0);
    expect(locks).toBe(0);
    expect(snapshot(database)).toEqual(before);
    const dryRun = parseReport(output);
    expect(dryRun).toMatchObject({ profile: "demo", repair: false, checked: 8, errors: [] });
    const kindOf = (report: ParsedReport, jobId: string) => report.findings.find((finding) => finding.job === jobId.slice(0, 8));
    expect(kindOf(dryRun, ids.overwrote)).toMatchObject({ kind: "match-overwrote", repairTo: "READY_FOR_REVIEW", outcome: "would restore" });
    expect(kindOf(dryRun, ids.stranded)).toMatchObject({ kind: "stranded-applying", repairTo: "READY_FOR_REVIEW", outcome: "would restore" });
    expect(kindOf(dryRun, ids.stuck)).toMatchObject({ kind: "stuck-applying", repairTo: null, outcome: "left" });
    expect(kindOf(dryRun, ids.failedRun)).toMatchObject({ kind: "possible-submission", outcome: "left" });
    expect(kindOf(dryRun, ids.everSubmitted)).toMatchObject({ kind: "possible-submission", outcome: "left" });
    expect(kindOf(dryRun, ids.explained)).toMatchObject({ kind: "explained-by-match", outcome: "left" });
    expect(kindOf(dryRun, ids.unexplained)).toMatchObject({ kind: "unexplained", outcome: "left" });
    expect(kindOf(dryRun, ids.consistent)).toBeUndefined();
    expect(dryRun.findings).toHaveLength(7);
    expect(output.join("\n")).toContain("Dry run: nothing was written.");

    output = [];
    const release = acquirePipelineLock(directory);
    expect(runJobStatusAuditCommand(["--profile", "demo", "--repair"], deps)).toBe(1);
    expect(output.join("\n")).toContain("Not started:");
    expect(snapshot(database)).toEqual(before);
    release();

    output = [];
    expect(runJobStatusAuditCommand(["--repair", "--profile", "demo"], deps)).toBe(0);
    expect(existsSync(join(directory, "pipeline.lock"))).toBe(false);
    const repaired = parseReport(output);
    expect(repaired.repair).toBe(true);
    expect(repaired.findings.filter((finding) => finding.outcome === "restored").map((finding) => finding.job).sort())
      .toEqual([ids.overwrote.slice(0, 8), ids.stranded.slice(0, 8)].sort());
    expect(statusOf(database, ids.overwrote)).toBe("READY_FOR_REVIEW");
    expect(statusOf(database, ids.stranded)).toBe("READY_FOR_REVIEW");
    expect(listApplicationEvents(database, ids.overwrote).at(-1)).toMatchObject({
      fromStatus: "ANALYZING", toStatus: "READY_FOR_REVIEW", detail: matchOverwriteRepairDetail("ANALYZING", "READY_FOR_REVIEW")
    });
    expect(listApplicationEvents(database, ids.stranded).at(-1)).toMatchObject({
      fromStatus: "APPLYING", toStatus: "READY_FOR_REVIEW", detail: STRANDED_APPLYING_REPAIR_DETAIL
    });
    const after = snapshot(database) as Array<{ id: string }>;
    const untouched = (rows: Array<{ id: string }>) => rows.filter((row) => row.id !== ids.overwrote && row.id !== ids.stranded);
    expect(untouched(after)).toEqual(untouched(before as Array<{ id: string }>));
    for (const jobId of [ids.overwrote, ids.stranded]) {
      const rowBefore = (before as Array<{ id: string; events: number }>).find((row) => row.id === jobId)!;
      const rowAfter = (after as Array<{ id: string; events: number }>).find((row) => row.id === jobId)!;
      expect(rowAfter.events).toBe(rowBefore.events + 1);
    }

    output = [];
    const second = snapshot(database);
    expect(runJobStatusAuditCommand(["--profile", "demo", "--repair"], deps)).toBe(0);
    expect(parseReport(output).findings.filter((finding) => finding.outcome === "restored")).toHaveLength(0);
    expect(snapshot(database)).toEqual(second);
  });

  it("prints the usage for an unknown or repeated argument", () => {
    for (const args of [["--apply"], ["--profile"], ["--profile", "staging"], ["--repair", "--repair"], ["--profile", "demo", "--profile", "real"]]) {
      const output: string[] = [];
      expect(runJobStatusAuditCommand(args, { log: (line) => output.push(line) }), args.join(" ")).toBe(1);
      expect(output).toEqual([JOB_STATUS_AUDIT_USAGE]);
    }
  });
});
