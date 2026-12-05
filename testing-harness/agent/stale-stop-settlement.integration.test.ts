import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getApplicationHold,
  getBrowserRun,
  getDiscoverySkip,
  getJobPosting,
  listApplicationEvents,
  listBrowserRuns,
  listProjectEvidenceProfiles,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  persistNormalizedPosting,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveBrowserRun,
  saveCandidateFact,
  saveDiscoverySkip,
  seedDevelopmentData
} from "@internship-agent/db";
import { AUTO_SUBMIT_EVENT, POSSIBLE_SUBMISSION_NOTE, QUICK_SKIP_REASONS, type BrowserRun } from "@internship-agent/domain";
import { smartRecruitersOneClickReason, type BrowserPage, type RawControl } from "@internship-agent/browser";
import {
  advancePipeline,
  ANSWERED_CONTINUE_FAILURE,
  applicationKeyOf,
  answerRunPause,
  evaluateAndPersistMatch,
  readStopEvidence,
  saveStopEvidenceQuietly,
  UnavailableModelProvider,
  type PageFactory,
  type PipelineSettings
} from "@internship-agent/agent";

import { observeApplicationHolds, refreshApplicationHolds } from "../../packages/agent/src/application-holds";
import {
  applicationClaims,
  applicationClaimState,
  applicationIdentity,
  duplicateApplication,
  knownPostingLinkKeys,
  notePostingPageApplyUrl,
  POSTING_PAGE_APPLY_PREFIX
} from "../../packages/agent/src/application-identity";
import { applicationUrlFor } from "../../packages/agent/src/browser-orchestrator";
import {
  captureSettlement,
  closeDuplicate,
  DUPLICATE_CLOSE_PREFIX,
  DUPLICATE_SKIP_PREFIX,
  runCaptureSettlement,
  runSettleCommand,
  settleFromCapture,
  settleRunFromCapture,
  StopSettlementRefused,
  type RunCaptureSettlement,
  type SettleCommandDeps
} from "../../packages/agent/src/stale-stop-settlement";

/**
 * Track 121: settling a job-level no-form stop logged before a fix from its
 * saved stop capture (`pnpm pipeline:settle --from-capture`), and closing a
 * posting listed at two addresses as a duplicate of the other record
 * (`--duplicate-of`). Disposable SQLite and data directories, fake pages as
 * in the automatic-retry suite; no browser, no network, no model. Track 167:
 * duplicates by ATS application key (settle across company names, the
 * run-start guard, and `--duplicates`), with fictional iCIMS addresses.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function disposableDatabase(): DatabaseSync {
  return createDatabase(join(disposableDirectory("internship-agent-settle-"), "test.sqlite"));
}

/** In-memory stand-in for a page at the given address showing the given text; never touches a browser. */
function fakePage(overrides: { url?: string; body?: string; controls?: RawControl[] } = {}): BrowserPage {
  return {
    url: () => overrides.url ?? "https://boards.greenhouse.io/example/jobs/2",
    title: async () => "Example",
    collectControls: async () => overrides.controls ?? [
      { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
      { tag: "button", label: "Submit application" }
    ],
    bodyText: async () => overrides.body ?? "Please fix the errors below.",
    fillField: async () => {},
    chooseOption: async () => {},
    setChecked: async () => {},
    uploadFile: async () => {},
    clickSubmit: async () => {},
    screenshot: async () => {},
    close: async () => {}
  };
}

function saveFact(
  database: DatabaseSync,
  key: "authorized_to_work" | "requires_sponsorship" | "available_start_date",
  scope: { kind: "country"; code: string } | { kind: "global" },
  value: boolean | string
) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1,
    rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded "Northstar Systems" posting, qualified on AI labels. */
function seededJob(database: DatabaseSync): string {
  seedDevelopmentData(database);
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL'").run();
  saveFact(database, "authorized_to_work", { kind: "country", code: "US" }, true);
  saveFact(database, "requires_sponsorship", { kind: "country", code: "US" }, false);
  saveFact(database, "available_start_date", { kind: "global" }, "2027-06-01");
  const repository = registerGitHubRepository(database, {
    candidateId: LOCAL_CANDIDATE_ID, owner: "example", name: "evidence-demo", url: "https://github.com/example/evidence-demo",
    defaultBranch: "main", description: "Fixture evidence.", observedHeadSha: "sha-fixture"
  });
  reconcileProjectEvidence(database, {
    candidateId: LOCAL_CANDIDATE_ID, repositoryId: repository.id, name: "evidence-demo", summary: "Fixture project.",
    fullSnapshot: true, affectedPaths: ["README.md"],
    claims: [{
      kind: "technology", normalizedKey: "python", text: "Shipped Python services in production.", evidenceFingerprint: "tech-v1",
      evidence: [{
        kind: "readme", commitSha: "sha-fixture", path: "README.md", startLine: 2, endLine: 2,
        sourceUrl: "https://github.com/example/evidence-demo/blob/sha-fixture/README.md#L2",
        excerpt: "Python services in production.", excerptHash: "tech-excerpt-v1"
      }]
    }]
  });
  const tech = listProjectEvidenceProfiles(database, LOCAL_CANDIDATE_ID)[0]!.claims[0]!;
  reviewEvidenceClaim(database, { claimId: tech.id, decision: "ALLOWED" });
  const row = database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string };
  evaluateAndPersistMatch(row.id, { database, candidateId: LOCAL_CANDIDATE_ID });
  return row.id;
}

const on: PipelineSettings = { minFit: 0, autoApply: true };
const neverOpen: PageFactory = async () => { throw new Error("must not open a browser"); };

function pass(database: DatabaseSync, dataDir: string, openPage: PageFactory) {
  return advancePipeline({
    database, dataDir, settings: on, openPage, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }),
    fitProvider: new UnavailableModelProvider(), labelProvider: new UnavailableModelProvider()
  });
}

const details = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId).map((event) => event.detail ?? "");
const statusOf = (database: DatabaseSync, jobId: string) =>
  (database.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as { status: string }).status;

/** Every row a settlement could change, to prove a refusal or a dry run wrote nothing. */
function snapshot(database: DatabaseSync) {
  return {
    runs: database.prepare("SELECT id, status, updated_at FROM browser_runs ORDER BY id").all(),
    jobs: database.prepare("SELECT id, status, updated_at FROM jobs ORDER BY id").all(),
    events: database.prepare("SELECT COUNT(*) AS count FROM application_events").get(),
    feedback: database.prepare("SELECT COUNT(*) AS count FROM discovery_feedback").get(),
    holds: database.prepare("SELECT * FROM application_holds ORDER BY hold_key").all(),
    holdEvents: database.prepare("SELECT COUNT(*) AS count FROM application_hold_events").get()
  };
}

/** Command dependencies over a disposable database; the lock is recorded, never written to the real workspace. */
function commandDeps(database: DatabaseSync, dataDir: string, overrides: Partial<SettleCommandDeps> = {}) {
  const lines: string[] = [];
  const lock = { taken: 0, released: 0, held: false };
  const deps: Partial<SettleCommandDeps> = {
    open: () => database,
    close: () => {},
    dataDir: () => dataDir,
    log: (line) => lines.push(line),
    acquireLock: () => {
      lock.taken += 1;
      lock.held = true;
      return () => { lock.released += 1; lock.held = false; };
    },
    ...overrides
  };
  return { deps, lines, lock };
}

const noLock = (database: DatabaseSync, dataDir: string) =>
  commandDeps(database, dataDir, { acquireLock: () => { throw new Error("a dry run must not take the lock"); } });

const AUTOMATIC_STOP = "Automatic browser run needs you: ";
const NO_FORM: RawControl[] = [{ tag: "button", label: "Apply" }];
const REASON = "Track 121: the posting's own page says so";

/**
 * The seeded posting stopped by the pipeline before a run was saved (a no-form stop, as real data has it), with its
 * manager-owned job-level hold. `pageUrl` is the address the stop page shows and `sourceUrl` replaces the posting's
 * stored address before the pass (Track 167).
 */
async function jobStoppedBeforeRun(database: DatabaseSync, dataDir: string, options: { pageUrl?: string; sourceUrl?: string } = {}) {
  const jobId = seededJob(database);
  if (options.sourceUrl) database.prepare("UPDATE jobs SET source_url = ? WHERE id = ?").run(options.sourceUrl, jobId);
  const stopped = await pass(database, dataDir, async () => fakePage({ controls: NO_FORM, ...(options.pageUrl ? { url: options.pageUrl } : {}) }));
  expect(stopped.stopped).toHaveLength(1);
  expect(listBrowserRuns(database, jobId)).toEqual([]);
  const stop = listApplicationEvents(database, jobId).filter((event) => (event.detail ?? "").startsWith(AUTOMATIC_STOP)).at(-1)!;
  expect(stop.detail).toMatch(/^Automatic browser run needs you: No application form was found at .+ It may sit behind an Apply button; /);
  const hold = refreshApplicationHolds(database, dataDir).find((item) => item.jobId === jobId)!;
  expect(hold).toMatchObject({ key: `job:${jobId}`, runId: null, owner: "manager", reason: "automation-fault" });
  return { jobId, stop };
}

/** A job-level no-form capture of the given page, saved `offsetMs` after the stop event (so it is the newest inside the window). */
async function saveCapture(database: DatabaseSync, dataDir: string, jobId: string, stopAt: string, page: { url: string; body: string }, offsetMs = 30_000) {
  await saveStopEvidenceQuietly({
    database, dataDir, run: { id: null, jobId }, page: fakePage(page),
    stops: [{ kind: "no-form", reason: "No application form was found.", fieldLabel: null, region: { kind: "page" } }],
    now: () => new Date(Date.parse(stopAt) + offsetMs)
  });
  // The capture's own "Stop evidence saved" note is not a hold source; the stored hold is refreshed as a pass would.
  refreshApplicationHolds(database, dataDir);
}

/** The text of Track 121's Snowflake stop captures (captured 2026-11-30): Ashby's page for a closed job (board and id fictional). */
const ASHBY_JOB_GONE = { url: "https://jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c2/application", body: "Job not found\nThe job you requested was not found.\nView all open positions\nPowered by\nPrivacy PolicySecurityVulnerability Disclosure" };
/** Lever's page for a posting it no longer serves (Halcyon Orbital's stop captures of 2026-12-05, Track 172; board and id fictional). */
const LEVER_POSTING_GONE = { url: "https://jobs.lever.co/fixturerobotics/00000000-0000-4000-8000-0000000000e1/apply", body: "Sorry, we couldn't find anything here\nThe job posting you're looking for might have closed, or it has been removed. (404 error).\nJobs powered by" };
/** SmartRecruiters' expired posting (ServiceNow's capture of 2026-11-27, names fictional). */
const SR_EXPIRED = { url: "https://jobs.smartrecruiters.com/FixtureRobotics/0000000000002-robotics-software-intern", body: "Robotics Software Intern\nThis job has expired\nSorry, this job has expired\nSHARE THIS JOB" };
/** SmartRecruiters' one-click application (LLNL's capture of 2026-11-27, names fictional). */
const SR_ONE_CLICK = { url: "https://jobs.smartrecruiters.com/oneclick-ui/company/FixtureRobotics/publication/00000000-0000-4000-8000-0000000000d1", body: "Easy Apply\nPersonal information\nExperience\nEducation\nResume" };

function liveRun(database: DatabaseSync, jobId: string, status: BrowserRun["status"], extra: Partial<BrowserRun> = {}): BrowserRun {
  const packageId = (database.prepare("SELECT id FROM application_packages WHERE job_id = ? AND superseded_at IS NULL").get(jobId) as { id: string }).id;
  const now = new Date().toISOString();
  return saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://boards.greenhouse.io/example/jobs/2", status, packageId, variantId: null,
    baseResumeId: null, applicationProfile: "default", atsKind: "greenhouse", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true,
    decisions: [], pauses: [], submittedAnswers: null, confirmationText: null, submissionApprovedAt: null, createdAt: now, updatedAt: now, ...extra
  });
}

const settleArgs = (jobId: string, extra: string[] = []) => ["--job", jobId.slice(0, 8), "--from-capture", "--reason", REASON, ...extra];

describe("pnpm pipeline:settle --from-capture", () => {
  it("closes a stop whose capture shows Ashby's Job not found page: dry run first, the hold resolves for good, and the next pass does not start it", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, stop } = await jobStoppedBeforeRun(database, dataDir);
    await saveCapture(database, dataDir, jobId, stop.createdAt, ASHBY_JOB_GONE);

    const before = snapshot(database);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId, ["--dry-run"]), dry.deps)).toBe(0);
    expect(dry.lines[0]).toMatch(new RegExp(`^would close job ${jobId.slice(0, 8)} Northstar Systems — .+ \\(ready for review\\): its stop capture of .+ says "The job you requested was not found", so it would be skipped as "Posting closed"\\.$`));
    expect(dry.lines.at(-1)).toBe("Dry run: nothing written.");
    expect(snapshot(database)).toEqual(before);

    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(0);
    expect(lock).toEqual({ taken: 1, released: 1, held: false });
    expect(lines[0]).toMatch(/^closed job .+ says "The job you requested was not found"; skipped as "Posting closed", and its hold resolves at the next hold refresh\.$/);
    const last = details(database, jobId).at(-1)!;
    expect(last.startsWith("Automatic browser run found the posting closed: The posting page at jobs.ashbyhq.com says \"The job you requested was not found\"")).toBe(true);
    expect(last).toContain("Settled from its stop capture of ");
    expect(last.endsWith(`: ${REASON}`)).toBe(true);
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");

    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    expect(getApplicationHold(database, jobId, null)?.active).toBe(0);
    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    expect(getApplicationHold(database, jobId, null)?.active).toBe(0);

    const eventsBefore = details(database, jobId).length;
    const next = await pass(database, dataDir, neverOpen);
    expect(next.started).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    expect(details(database, jobId).slice(eventsBefore).filter((detail) => detail.startsWith("Automatic browser run "))).toEqual([]);

    const again = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), again.deps)).toBe(1);
    expect(again.lines[0]).toMatch(/^refused job .+ \(it is already skipped as "Posting closed"\.\)$/);
    database.close();
  });

  it("closes SmartRecruiters' expired posting even after an earlier approved submit on a cancelled run", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, stop } = await jobStoppedBeforeRun(database, dataDir);
    liveRun(database, jobId, "cancelled", { submissionApprovedAt: new Date(Date.parse(stop.createdAt) - 86_400_000).toISOString() });
    await saveCapture(database, dataDir, jobId, stop.createdAt, SR_EXPIRED);
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(0);
    expect(lines[0]).toMatch(/^closed job .+ says "This job has expired"; skipped as "Posting closed"/);
    expect(details(database, jobId).at(-1)).toMatch(/^Automatic browser run found the posting closed: The posting page at jobs\.smartrecruiters\.com says "This job has expired": the posting looks closed/);
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    database.close();
  });

  it("restates SmartRecruiters' one-click stop with the current code's reason, keeps it held for the manager, and refuses a second restate", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, stop } = await jobStoppedBeforeRun(database, dataDir);
    await saveCapture(database, dataDir, jobId, stop.createdAt, SR_ONE_CLICK);
    const capturedAt = new Date(Date.parse(stop.createdAt) + 30_000).toISOString();

    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId, ["--dry-run"]), dry.deps)).toBe(0);
    expect(dry.lines[0]).toMatch(/^would restate job .+: its stop capture of .+ is SmartRecruiters' one-click application; the stop would read "SmartRecruiters' one-click application at jobs\.smartrecruiters\.com .+…"\.$/);

    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(0);
    expect(lines[0]).toMatch(/^restated job .+: its stop capture of .+ is SmartRecruiters' one-click application; the stop now reads "/);
    const postingUrl = applicationUrlFor(getJobPosting(database, jobId)!.source)!;
    const expected = AUTOMATIC_STOP + smartRecruitersOneClickReason(SR_ONE_CLICK.url, postingUrl)! + ` Restated from its stop capture of ${capturedAt}: ${REASON}`;
    const newest = listApplicationEvents(database, jobId).at(-1)!;
    expect(newest.detail).toBe(expected);
    expect(getDiscoverySkip(database, jobId)).toBeNull();

    const held = refreshApplicationHolds(database, dataDir).find((item) => item.jobId === jobId);
    expect(held).toMatchObject({ key: `job:${jobId}`, runId: null, owner: "manager", reason: "automation-fault", active: 1 });
    expect(observeApplicationHolds(database, dataDir).observations.find((item) => item.jobId === jobId && item.runId === null)?.sourceEventId).toBe(newest.id);

    const again = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), again.deps)).toBe(1);
    expect(again.lines[0]).toMatch(/\(its stop is not a no-form stop, or it already reads as the current code names it\.\)$/);
    database.close();
  });

  type Refusal = [string, (database: DatabaseSync, dataDir: string, jobId: string, stopAt: string) => Promise<void> | void, RegExp];
  const REFUSED: Refusal[] = [
    ["a run that is not cancelled exists", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      liveRun(database, jobId, "paused-needs-input");
    }, /has a browser run that is not cancelled/],
    ["the application is not ready for review", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      database.prepare("UPDATE jobs SET status = 'APPLYING' WHERE id = ?").run(jobId);
    }, /its application is applying, not ready for review/],
    ["the only capture was saved outside the window", async (database, dataDir, jobId, stopAt) => {
      for (const entry of readStopEvidence(dataDir, jobId)) rmSync(entry.dir, { recursive: true, force: true });
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE, -11 * 60_000);
    }, /no stop capture was saved with this stop/],
    ["no capture was saved", (_database, dataDir, jobId) => {
      for (const entry of readStopEvidence(dataDir, jobId)) rmSync(entry.dir, { recursive: true, force: true });
    }, /no stop capture was saved with this stop/],
    ["the capture shows a page neither reader names", () => {}, /shows neither a closed posting nor a page the current code names differently/],
    ["the stop is not a no-form stop", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      logApplicationEvent(database, {
        jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
        detail: `${AUTOMATIC_STOP}The application page at jobs.smartrecruiters.com showed DataDome's challenge; the agent never solves CAPTCHAs, so start this application yourself.`
      });
      refreshApplicationHolds(database, dataDir);
    }, /its stop is not a no-form stop/],
    ["a SUBMITTED event is on the timeline", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      logApplicationEvent(database, { jobId, fromStatus: "SUBMITTED", toStatus: "SUBMITTED", detail: "Marked submitted." });
    }, /it may have been submitted/],
    ["a cancelled run has a confirmation", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      liveRun(database, jobId, "cancelled", { confirmationText: "Thank you for applying." });
    }, /it may have been submitted/],
    ["the job is already skipped", async (database, dataDir, jobId, stopAt) => {
      await saveCapture(database, dataDir, jobId, stopAt, ASHBY_JOB_GONE);
      saveDiscoverySkip(database, { jobId, reason: "Not interested", preferenceNote: null });
    }, /it is already skipped as "Not interested"/]
  ];

  it.each(REFUSED)("refuses when %s and writes nothing", async (_name, setup, reason) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, stop } = await jobStoppedBeforeRun(database, dataDir);
    await setup(database, dataDir, jobId, stop.createdAt);
    expect(captureSettlement(database, dataDir, jobId)).toMatch(reason);
    const before = snapshot(database);
    expect(() => settleFromCapture(database, dataDir, jobId, REASON)).toThrow(StopSettlementRefused);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId, ["--dry-run"]), dry.deps)).toBe(1);
    expect(dry.lines[0]).toMatch(/^refused job /);
    expect(dry.lines[0]).toMatch(reason);
    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(1);
    expect(lock).toEqual({ taken: 1, released: 1, held: false });
    expect(lines[0]).toMatch(/^refused job /);
    expect(lines[0]).toMatch(reason);
    expect(snapshot(database)).toEqual(before);
    database.close();
  });
});

/** A form with a question no saved fact answers, so the automatic run pauses for the candidate. */
const UNANSWERED: RawControl[] = [
  { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
  { tag: "input", type: "text", id: "q2", label: "Favorite color?", required: true },
  { tag: "button", label: "Submit application" }
];

/**
 * CodeRabbit's state before Track 132 (run <run id>): a pipeline-started run paused on one question, answered without
 * a continue, whose continue on the next pass found no form; the failure is held as a run-level automation fault.
 */
async function answeredRunWhoseContinueFailed(database: DatabaseSync, dataDir: string) {
  const jobId = seededJob(database);
  const first = await pass(database, dataDir, async () => fakePage({ controls: UNANSWERED }));
  expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
  const started = listBrowserRuns(database, jobId)[0]!;
  const open = started.pauses.filter((pause) => pause.status === "open");
  expect(open.map((pause) => pause.label)).toEqual(["Favorite color?"]);
  await answerRunPause(started.id, open[0]!.fieldId, "Blue", false, { database });

  const second = await pass(database, dataDir, async () => fakePage({ controls: [] }));
  const stopped = second.stopped.filter((entry) => entry.jobId === jobId);
  expect(stopped).toHaveLength(1);
  expect(stopped[0]!.reason.startsWith("The answered run could not be continued: No application form was reached at ")).toBe(true);
  const run = getBrowserRun(database, started.id)!;
  expect(run.status).toBe("paused-needs-input");
  expect(readStopEvidence(dataDir, jobId).some((entry) => entry.runId === run.id && entry.kind === "no-form")).toBe(true);
  const failure = listApplicationEvents(database, jobId).filter((event) => (event.detail ?? "").startsWith(ANSWERED_CONTINUE_FAILURE)).at(-1)!;
  expect(failure).toBeDefined();

  refreshApplicationHolds(database, dataDir);
  expect(getApplicationHold(database, jobId, run.id)).toMatchObject({ runId: run.id, owner: "manager", reason: "automation-fault", active: 1 });
  return { jobId, run, failure };
}

/** Replaces the job's stop captures with one run-level no-form capture of the given page, saved at `at`. */
async function swapRunCapture(database: DatabaseSync, dataDir: string, jobId: string, runId: string, at: number, page: { url: string; body: string }) {
  for (const entry of readStopEvidence(dataDir, jobId)) rmSync(entry.dir, { recursive: true, force: true });
  await saveStopEvidenceQuietly({
    database, dataDir, run: { id: runId, jobId }, page: fakePage(page),
    stops: [{ kind: "no-form", reason: "No application form was reached.", fieldLabel: null, region: { kind: "page" } }],
    now: () => new Date(at)
  });
  refreshApplicationHolds(database, dataDir);
}

describe("pnpm pipeline:settle --from-capture on an answered run whose continue failed (Track 132)", () => {
  it("closes the run when its own capture shows Ashby's Job not found page: dry run first, the hold resolves, and the next pass starts nothing", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, run, failure } = await answeredRunWhoseContinueFailed(database, dataDir);
    // CodeRabbit's capture was saved 1.23 s before its failure event.
    await swapRunCapture(database, dataDir, jobId, run.id, Date.parse(failure.createdAt) - 1_230, ASHBY_JOB_GONE);
    const check: RunCaptureSettlement | string = runCaptureSettlement(database, dataDir, jobId);
    expect(check).toMatchObject({ kind: "close", runId: run.id, notice: "The job you requested was not found" });

    const before = snapshot(database);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId, ["--dry-run"]), dry.deps)).toBe(0);
    expect(dry.lines[0]).toMatch(new RegExp(`^would close job ${jobId.slice(0, 8)} Northstar Systems — .+ \\(applying\\): its run ${run.id.slice(0, 8)}'s stop capture of .+ says "The job you requested was not found", so the run would be cancelled and the job skipped as "Posting closed"\\.$`));
    expect(dry.lines.at(-1)).toBe("Dry run: nothing written.");
    expect(snapshot(database)).toEqual(before);

    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(0);
    expect(lock).toEqual({ taken: 1, released: 1, held: false });
    expect(lines[0]!.startsWith("closed job ")).toBe(true);
    expect(lines[0]).toContain('the run is cancelled, the job is skipped as "Posting closed", and its hold resolves at the next hold refresh.');
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    const last = details(database, jobId).at(-1)!;
    expect(last.startsWith('Automatic browser run found the posting closed: The posting page at jobs.ashbyhq.com says "The job you requested was not found"')).toBe(true);
    expect(last).toContain("Settled from its stop capture of ");
    expect(last.endsWith(`: ${REASON}`)).toBe(true);

    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);

    const next = await pass(database, dataDir, neverOpen);
    expect(next.started.filter((item) => item.jobId === jobId)).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toHaveLength(1);

    const again = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), again.deps)).toBe(1);
    expect(again.lines[0]).toMatch(/^refused job .+ \(it is already skipped as "Posting closed"\.\)$/);
    database.close();
  });

  it("closes the run from its capture saved since its last change when its failed continue came later than the window (Track 172)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, run, failure } = await answeredRunWhoseContinueFailed(database, dataDir);
    const failedAt = Date.parse(failure.createdAt);
    // Halcyon Orbital <run id>: the run last changed 26 minutes before the pass's failed continue, the first continue saved the
    // only no-form capture 17 s after that change, and the later continues saved none (one capture of each kind per run).
    const changedAt = failedAt - 26 * 60_000;
    database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(new Date(changedAt).toISOString(), run.id);
    await swapRunCapture(database, dataDir, jobId, run.id, changedAt + 16_778, LEVER_POSTING_GONE);
    expect(runCaptureSettlement(database, dataDir, jobId))
      .toMatchObject({ kind: "close", runId: run.id, notice: "The job posting you're looking for might have closed, or it has been removed" });
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(0);
    expect(lines[0]!.startsWith("closed job ")).toBe(true);
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    expect(details(database, jobId).at(-1)!.startsWith(
      'Automatic browser run found the posting closed: The posting page at jobs.lever.co says "The job posting you\'re looking for might have closed, or it has been removed"')).toBe(true);
    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    database.close();
  });

  type Refusal = [string, (database: DatabaseSync, dataDir: string, jobId: string, run: BrowserRun, failedAt: number) => Promise<void> | void, RegExp];
  const REFUSED: Refusal[] = [
    ["the run's capture shows no closed posting", () => {}, /its stop capture does not show a closed posting/],
    ["no capture was saved", (_database, dataDir, jobId) => {
      for (const entry of readStopEvidence(dataDir, jobId)) rmSync(entry.dir, { recursive: true, force: true });
    }, /no stop capture was saved with its failed continue/],
    ["the only capture is outside the window", async (database, dataDir, jobId, run, failedAt) => {
      await swapRunCapture(database, dataDir, jobId, run.id, failedAt - 11 * 60_000, ASHBY_JOB_GONE);
    }, /no stop capture was saved with its failed continue/],
    ["the only capture predates the run's last change and the window (Track 172)", async (database, dataDir, jobId, run, failedAt) => {
      const changedAt = failedAt - 26 * 60_000;
      database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(new Date(changedAt).toISOString(), run.id);
      await swapRunCapture(database, dataDir, jobId, run.id, changedAt - 1_000, LEVER_POSTING_GONE);
    }, /no stop capture was saved with its failed continue/],
    ["the run changed after the failure", async (database, dataDir, jobId, run, failedAt) => {
      await swapRunCapture(database, dataDir, jobId, run.id, failedAt - 1_230, ASHBY_JOB_GONE);
      database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(new Date(failedAt + 1_000).toISOString(), run.id);
      refreshApplicationHolds(database, dataDir);
    }, /did not fail with a no-form stop, or the run changed since/],
    ["its submission was approved", async (database, dataDir, jobId, run, failedAt) => {
      await swapRunCapture(database, dataDir, jobId, run.id, failedAt - 1_230, ASHBY_JOB_GONE);
      database.prepare("UPDATE browser_runs SET submission_approved_at = ? WHERE id = ?").run(new Date(failedAt + 1_000).toISOString(), run.id);
    }, /it may have been submitted/],
    ["the job is already skipped", async (database, dataDir, jobId, run, failedAt) => {
      await swapRunCapture(database, dataDir, jobId, run.id, failedAt - 1_230, ASHBY_JOB_GONE);
      saveDiscoverySkip(database, { jobId, reason: "Not interested", preferenceNote: null });
    }, /it is already skipped as "Not interested"/]
  ];

  it.each(REFUSED)("refuses when %s and writes nothing", async (_name, setup, reason) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, run, failure } = await answeredRunWhoseContinueFailed(database, dataDir);
    await setup(database, dataDir, jobId, run, Date.parse(failure.createdAt));
    expect(runCaptureSettlement(database, dataDir, jobId)).toMatch(reason);
    const before = snapshot(database);
    expect(() => settleRunFromCapture(database, dataDir, jobId, REASON)).toThrow(StopSettlementRefused);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId, ["--dry-run"]), dry.deps)).toBe(1);
    expect(dry.lines[0]).toMatch(/^refused job /);
    expect(dry.lines[0]).toMatch(reason);
    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(settleArgs(jobId), deps)).toBe(1);
    expect(lock).toEqual({ taken: 1, released: 1, held: false });
    expect(lines[0]).toMatch(/^refused job /);
    expect(lines[0]).toMatch(reason);
    expect(snapshot(database)).toEqual(before);
    database.close();
  });
});

/** A second record of the seeded posting: the same company (another case) and title, listed at another address. */
function keptPosting(
  database: DatabaseSync, jobId: string, overrides: { company?: string; title?: string; applicationUrl?: string; sourceUrl?: string } = {}
): string {
  const duplicate = getJobPosting(database, jobId)!;
  const title = overrides.title ?? duplicate.title;
  const sourceUrl = overrides.sourceUrl ?? "https://fixture-systems.wd5.example/careers/job/R0000121";
  const { jobId: kept } = persistNormalizedPosting(database, {
    companyName: overrides.company ?? duplicate.companyName.toUpperCase(), title, employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl, externalApplicationUrl: overrides.applicationUrl ?? null, companyCareersUrl: null, contentHash: `hash-${sourceUrl}`,
    normalizedText: `${title}\nFixture posting listed at a second address.`, locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  expect(kept).not.toBe(jobId);
  return kept;
}

const dupArgs = (jobId: string, keptId: string, extra: string[] = []) =>
  ["--job", jobId.slice(0, 8), "--duplicate-of", keptId.slice(0, 8), "--reason", REASON, ...extra];

describe("pnpm pipeline:settle --duplicate-of", () => {
  function keptState(database: DatabaseSync, keptId: string) {
    return {
      job: database.prepare("SELECT * FROM jobs WHERE id = ?").get(keptId),
      events: database.prepare("SELECT * FROM application_events WHERE job_id = ? ORDER BY id").all(keptId),
      skip: database.prepare("SELECT * FROM discovery_feedback WHERE job_id = ?").all(keptId),
      holds: database.prepare("SELECT * FROM application_holds WHERE job_id = ? ORDER BY hold_key").all(keptId)
    };
  }

  it("closes the duplicate with a dry run first; its hold resolves for good, the kept record is unchanged, and no run starts for it", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir);
    const keptId = keptPosting(database, jobId);

    const before = snapshot(database);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId, ["--dry-run"]), dry.deps)).toBe(0);
    expect(dry.lines[0]).toMatch(new RegExp(`^would close job ${jobId.slice(0, 8)} Northstar Systems — .+ \\(ready for review\\) as a duplicate of job ${keptId.slice(0, 8)} NORTHSTAR SYSTEMS — .+\\.$`));
    expect(dry.lines.at(-1)).toBe("Dry run: nothing written.");
    expect(snapshot(database)).toEqual(before);

    const kept = keptState(database, keptId);
    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId), deps)).toBe(0);
    expect(keptState(database, keptId)).toEqual(kept);
    expect(lock).toEqual({ taken: 1, released: 1, held: false });
    expect(lines[0]).toMatch(/^closed job .+ as a duplicate of job .+; skipped as "Duplicate posting", and its hold resolves at the next hold refresh\.$/);
    const last = details(database, jobId).at(-1)!;
    expect(last.startsWith(`${DUPLICATE_CLOSE_PREFIX}${keptId.slice(0, 8)} (`)).toBe(true);
    expect(last.endsWith(`: ${REASON}`)).toBe(true);
    expect(getDiscoverySkip(database, jobId)?.reason.startsWith(DUPLICATE_SKIP_PREFIX)).toBe(true);

    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    expect(getApplicationHold(database, jobId, null)?.active).toBe(0);
    expect(refreshApplicationHolds(database, dataDir).filter((item) => item.jobId === jobId)).toEqual([]);
    expect(getApplicationHold(database, jobId, null)?.active).toBe(0);

    const next = await pass(database, dataDir, neverOpen);
    expect(next.started.filter((item) => item.jobId === jobId)).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    database.close();
  });

  type Refusal = [string, (database: DatabaseSync, jobId: string) => string, RegExp];
  const REFUSED: Refusal[] = [
    ["the titles differ", (database, jobId) => keptPosting(database, jobId, { title: "Hardware Engineering Intern" }), /not the same company and title/],
    ["the companies differ", (database, jobId) => keptPosting(database, jobId, { company: "Southstar Systems" }), /not the same company and title/],
    ["both apply at the same address", (database, jobId) =>
      keptPosting(database, jobId, { applicationUrl: applicationUrlFor(getJobPosting(database, jobId)!.source)! }), /they are the same listing/],
    ["the duplicate's timeline records a submit approval", (database, jobId) => {
      logApplicationEvent(database, { jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail: `${AUTO_SUBMIT_EVENT}.` });
      return keptPosting(database, jobId);
    }, /timeline records a submit approval, attempt, or submission/],
    ["the kept posting is skipped", (database, jobId) => {
      const kept = keptPosting(database, jobId);
      saveDiscoverySkip(database, { jobId: kept, reason: "Not interested", preferenceNote: null });
      return kept;
    }, /the posting it duplicates is .+ or skipped; keep this one/],
    ["the kept posting is not qualified", (database, jobId) => {
      const kept = keptPosting(database, jobId);
      database.prepare("UPDATE jobs SET status = 'NOT_QUALIFIED' WHERE id = ?").run(kept);
      return kept;
    }, /the posting it duplicates is not qualified or skipped/],
    ["the duplicate has no active hold", (database, jobId) => {
      database.prepare("UPDATE application_holds SET active = 0 WHERE hold_key = ?").run(`job:${jobId}`);
      return keptPosting(database, jobId);
    }, /no active manager-owned job-level automation fault or account stop/],
    ["the duplicate has a live run", (database, jobId) => {
      liveRun(database, jobId, "paused-needs-input");
      return keptPosting(database, jobId);
    }, /has a browser run that is not cancelled/]
  ];

  it.each(REFUSED)("refuses when %s and writes nothing", async (_name, setup, reason) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir);
    const keptId = setup(database, jobId);
    const before = snapshot(database);
    expect(() => closeDuplicate(database, dataDir, jobId, keptId, REASON)).toThrow(StopSettlementRefused);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId, ["--dry-run"]), dry.deps)).toBe(1);
    expect(dry.lines[0]).toMatch(reason);
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId), deps)).toBe(1);
    expect(lines[0]).toMatch(/^refused job /);
    expect(lines[0]).toMatch(reason);
    expect(snapshot(database)).toEqual(before);
    database.close();
  });
});

describe("Track 167: one application per ATS application", () => {
  const ICIMS_4100 = "https://careers-fixture.icims.com/jobs/4100/job";
  const ICIMS_4100_LOGIN = "https://careers-fixture.icims.com/jobs/4100/login";
  const ICIMS_4101 = "https://careers-fixture.icims.com/jobs/4101/job";
  const ICIMS_4100_WORDS = "iCIMS job 4100 at careers-fixture.icims.com";
  const NON_ATS_PAGE = "https://example.test/internships/northstar-software-engineering";
  const WRAPPER = "https://jobs.fixturebeverage.example.com/jobs/4100?lang=en-us";
  const otherCompany = { company: "Fixture Beverage Holdings", title: "Data Science Intern", sourceUrl: ICIMS_4100 };
  const keptRow = (database: DatabaseSync, keptId: string) => ({
    job: database.prepare("SELECT * FROM jobs WHERE id = ?").get(keptId),
    events: database.prepare("SELECT * FROM application_events WHERE job_id = ? ORDER BY id").all(keptId),
    skip: database.prepare("SELECT * FROM discovery_feedback WHERE job_id = ?").all(keptId)
  });

  it("settle closes a duplicate of the same iCIMS job under another company name, dry run first", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: NON_ATS_PAGE });
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN)).toBe(true);
    const keptId = keptPosting(database, jobId, otherCompany);

    const before = snapshot(database);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId, ["--dry-run"]), dry.deps)).toBe(0);
    expect(dry.lines[0]).toMatch(new RegExp(`^would close job ${jobId.slice(0, 8)} Northstar Systems — .+ \\(ready for review\\) as a duplicate of job ${keptId.slice(0, 8)} Fixture Beverage Holdings — Data Science Intern \\(.+\\), the same application \\(iCIMS job 4100 at careers-fixture\\.icims\\.com\\)\\.$`));
    expect(snapshot(database)).toEqual(before);

    const kept = keptRow(database, keptId);
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId), deps)).toBe(0);
    expect(lines[0]).toMatch(/^closed job .+, the same application \(iCIMS job 4100 at careers-fixture\.icims\.com\); skipped as "Duplicate posting"/);
    expect(details(database, jobId).at(-1)!.startsWith(`${DUPLICATE_CLOSE_PREFIX}${keptId.slice(0, 8)} (Fixture Beverage Holdings — Data Science Intern): `)).toBe(true);
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(DUPLICATE_SKIP_PREFIX + keptId.slice(0, 8));
    expect(keptRow(database, keptId)).toEqual(kept);
    database.close();
  });

  it("settle reads the key from the saved evidence of a record whose address is an employer career page", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId, stop } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: WRAPPER, sourceUrl: WRAPPER });
    await saveCapture(database, dataDir, jobId, stop.createdAt, { url: ICIMS_4100_LOGIN, body: "Sign in to apply" });
    expect(applicationIdentity(database, dataDir, getJobPosting(database, jobId)!)).toEqual({ keys: ["icims:careers-fixture.icims.com:4100"], basis: "evidence" });
    const keptId = keptPosting(database, jobId, otherCompany);
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId), deps)).toBe(0);
    expect(lines[0]).toMatch(/^closed job /);
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(DUPLICATE_SKIP_PREFIX + keptId.slice(0, 8));
    database.close();
  });

  it("settle closes a same-key duplicate that has no hold", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: NON_ATS_PAGE });
    database.prepare("UPDATE application_holds SET active = 0 WHERE hold_key = ?").run(`job:${jobId}`);
    notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
    const keptId = keptPosting(database, jobId, otherCompany);
    expect(() => closeDuplicate(database, dataDir, jobId, keptId, REASON)).not.toThrow();
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(DUPLICATE_SKIP_PREFIX + keptId.slice(0, 8));
    database.close();
  });

  type Refusal = [string, (database: DatabaseSync, jobId: string) => string, RegExp];
  const REFUSED: Refusal[] = [
    ["both keys are unknown and the companies differ", (database, jobId) => keptPosting(database, jobId, { company: "Southstar Systems" }),
      /not the same company and title/],
    ["the two records name different iCIMS jobs", (database, jobId) => {
      notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
      return keptPosting(database, jobId, { ...otherCompany, sourceUrl: ICIMS_4101 });
    }, /they are different applications \(iCIMS job 4100 at careers-fixture\.icims\.com and iCIMS job 4101 at careers-fixture\.icims\.com\)/]
  ];

  it.each(REFUSED)("settle refuses when %s and writes nothing", async (_name, setup, reason) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: NON_ATS_PAGE });
    const keptId = setup(database, jobId);
    const before = snapshot(database);
    expect(() => closeDuplicate(database, dataDir, jobId, keptId, REASON)).toThrow(StopSettlementRefused);
    const dry = noLock(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId, ["--dry-run"]), dry.deps)).toBe(1);
    expect(dry.lines[0]).toMatch(reason);
    const { deps, lines } = commandDeps(database, dataDir);
    expect(await runSettleCommand(dupArgs(jobId, keptId), deps)).toBe(1);
    expect(lines[0]).toMatch(/^refused job /);
    expect(lines[0]).toMatch(reason);
    expect(snapshot(database)).toEqual(before);
    database.close();
  });

  type Claimed = [string, (database: DatabaseSync, keptId: string) => void, string];
  const CLAIMED: Claimed[] = [
    ["submitted", (database, keptId) => {
      database.prepare("UPDATE jobs SET status = 'SUBMITTED' WHERE id = ?").run(keptId);
      logApplicationEvent(database, { jobId: keptId, fromStatus: "APPLYING", toStatus: "SUBMITTED", detail: "Marked submitted." });
    }, "which is submitted"],
    ["possibly submitted and awaiting a receipt check", (database, keptId) => {
      database.prepare("UPDATE jobs SET status = 'APPLYING' WHERE id = ?").run(keptId);
      logApplicationEvent(database, { jobId: keptId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: POSSIBLE_SUBMISSION_NOTE + "the site showed no confirmation page." });
    }, "which is possibly submitted and awaiting a receipt check"]
  ];

  it.each(CLAIMED)("the run-start guard closes a duplicate of a record that is %s before any browser opens", async (_name, claim, words) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const jobId = seededJob(database);
    notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
    const keptId = keptPosting(database, jobId, otherCompany);
    claim(database, keptId);

    const report = await pass(database, dataDir, neverOpen);
    expect(report.started).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    expect(report.skipped.some((entry) => entry.jobId === jobId && entry.reasons[0]!.startsWith(DUPLICATE_SKIP_PREFIX + keptId.slice(0, 8)))).toBe(true);
    const newest = details(database, jobId).at(-1)!;
    expect(newest.startsWith(`${DUPLICATE_CLOSE_PREFIX}${keptId.slice(0, 8)} (`)).toBe(true);
    expect(newest).toContain(`the same application (${ICIMS_4100_WORDS}) as that record, ${words};`);
    expect(getDiscoverySkip(database, jobId)?.reason.startsWith(DUPLICATE_SKIP_PREFIX)).toBe(true);

    const eventsBefore = details(database, jobId).length;
    const next = await pass(database, dataDir, neverOpen);
    expect(next.started).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    expect(details(database, jobId).slice(eventsBefore)
      .filter((detail) => detail.startsWith(DUPLICATE_CLOSE_PREFIX) || detail.startsWith("Automatic browser run "))).toEqual([]);
    database.close();
  });

  it("the run-start guard starts a record whose same-key twin never ran, or that names no key", async () => {
    for (const variant of ["twin never ran", "no key"] as const) {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-settle-data-");
      const jobId = seededJob(database);
      const keptId = keptPosting(database, jobId, otherCompany);
      if (variant === "twin never ran") {
        notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
        database.prepare("UPDATE jobs SET status = 'READY_FOR_REVIEW' WHERE id = ?").run(keptId);
      } else {
        database.prepare("UPDATE jobs SET status = 'SUBMITTED' WHERE id = ?").run(keptId);
        logApplicationEvent(database, { jobId: keptId, fromStatus: "APPLYING", toStatus: "SUBMITTED", detail: "Marked submitted." });
      }
      const report = await pass(database, dataDir, async () => fakePage());
      expect(report.started.map((entry) => entry.jobId)).toContain(jobId);
      expect(getDiscoverySkip(database, jobId)).toBeNull();
      database.close();
    }
  });

  it("a running record claims its key, and the auto-submit predicate finds it for another record of the same application", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: NON_ATS_PAGE });
    notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
    expect(applicationClaimState(database, jobId)).toBeNull();
    liveRun(database, jobId, "paused-needs-input");
    expect(applicationClaimState(database, jobId)).toBe("running (paused-needs-input)");
    const keptId = keptPosting(database, jobId, otherCompany);
    const claims = applicationClaims(database, dataDir);
    expect(duplicateApplication(database, dataDir, getJobPosting(database, keptId)!, claims)).toMatchObject({
      jobId, key: "icims:careers-fixture.icims.com:4100", state: "running (paused-needs-input)"
    });
    expect(duplicateApplication(database, dataDir, getJobPosting(database, jobId)!, claims)).toBeNull();
    database.close();
  });

  it("notes a posting page's application address once, only for an ATS address, and counts it as known to discovery", () => {
    const database = disposableDatabase();
    const jobId = seededJob(database);
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN)).toBe(true);
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN)).toBe(false);
    expect(notePostingPageApplyUrl(database, jobId, "https://example.test/apply/4100")).toBe(false);
    expect(details(database, jobId).filter((detail) => detail.startsWith(POSTING_PAGE_APPLY_PREFIX))).toEqual([POSTING_PAGE_APPLY_PREFIX + ICIMS_4100_LOGIN]);
    keptPosting(database, jobId, { ...otherCompany, sourceUrl: ICIMS_4101 });
    const known = knownPostingLinkKeys(database);
    expect(known.has("icims:careers-fixture.icims.com:4100")).toBe(true);
    expect(known.has(applicationKeyOf(ICIMS_4101)!)).toBe(true);
    database.close();
  });

  it("--duplicates lists each same-key group with the command that would close it, writes nothing, and takes no lock", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { jobId } = await jobStoppedBeforeRun(database, dataDir, { pageUrl: NON_ATS_PAGE });
    notePostingPageApplyUrl(database, jobId, ICIMS_4100_LOGIN);
    const keptId = keptPosting(database, jobId, otherCompany);
    database.prepare("UPDATE jobs SET status = 'READY_FOR_REVIEW' WHERE id = ?").run(keptId);
    keptPosting(database, jobId, { company: "Unrelated Robotics", title: "Robotics Intern", sourceUrl: "https://careers.unrelated.example.test/jobs/77" });

    const before = snapshot(database);
    const { deps, lines } = noLock(database, dataDir);
    expect(await runSettleCommand(["--duplicates"], deps)).toBe(0);
    const s8 = jobId.slice(0, 8);
    const k8 = keptId.slice(0, 8);
    expect(lines[0]).toBe("Duplicate applications by ATS application key (read-only):");
    expect(lines[1]).toBe(`icims:careers-fixture.icims.com:4100 — ${ICIMS_4100_WORDS}:`);
    expect(lines[2]).toBe(`  keep job ${k8} Fixture Beverage Holdings — Data Science Intern (ready for review) (address)`);
    expect(lines[3]).toMatch(new RegExp(`^  close job ${s8} Northstar Systems — .+ \\(ready for review\\) \\(posting page\\): would close — `));
    expect(lines[3]!.endsWith(`pnpm pipeline:settle --job ${s8} --duplicate-of ${k8} --reason "Same application: ${ICIMS_4100_WORDS} listed at another address"`)).toBe(true);
    expect(lines[4]).toBe("1 group(s): 1 would close, 0 refused.");
    expect(lines[5]).toBe("Dry run: nothing written.");
    expect(lines).toHaveLength(6);
    expect(snapshot(database)).toEqual(before);
    database.close();
  });

  it("--duplicates takes no --job, --reason, or second --duplicates", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { deps, lines, lock } = commandDeps(database, dataDir);
    expect(await runSettleCommand(["--duplicates", "--job", "0907ae2c"], deps)).toBe(2);
    expect(await runSettleCommand(["--duplicates", "--reason", REASON], deps)).toBe(2);
    expect(await runSettleCommand(["--duplicates", "--duplicates"], deps)).toBe(2);
    expect(lines).toHaveLength(3);
    expect(lines.every((line) => line.startsWith("Usage: pnpm pipeline:settle"))).toBe(true);
    expect(lock.taken).toBe(0);
    database.close();
  });
});

describe("pnpm pipeline:settle usage", () => {
  it("prints the usage and exits 2 on a missing, contradictory, unknown, or repeated flag", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-settle-data-");
    const { deps, lines, lock } = commandDeps(database, dataDir);
    for (const argv of [
      ["--from-capture", "--reason", REASON],
      ["--job", "0907ae2c", "--from-capture", "--duplicate-of", "5aa7e33e", "--reason", REASON],
      ["--job", "0907ae2c", "--reason", REASON],
      ["--job", "0907ae2c", "--from-capture"],
      ["--job", "0907ae2c", "--from-capture", "--reason", "   "],
      ["--job", "0907ae2c", "--from-capture", "--reason", REASON, "--start"],
      ["--job", "0907ae2c", "--job", "5aa7e33e", "--from-capture", "--reason", REASON],
      ["--job", "0907ae2c", "--from-capture", "--from-capture", "--reason", REASON],
      ["--job", "0907ae2c", "--from-capture", "--reason", REASON, "--dry-run", "--dry-run"],
      ["--job", "0907ae2c", "--from-capture", "--reason", REASON, "--profile", "staging"]
    ]) expect(await runSettleCommand(argv, deps)).toBe(2);
    expect(lines).toHaveLength(10);
    expect(lines.every((line) => line.startsWith("Usage: pnpm pipeline:settle"))).toBe(true);
    expect(lock.taken).toBe(0);
    // A leading "--" (pnpm's separator) is ignored; an unknown job is refused, not a usage error.
    const unknown = commandDeps(database, dataDir);
    expect(await runSettleCommand(["--", "--job", "ffffffff", "--from-capture", "--reason", REASON, "--dry-run"], unknown.deps)).toBe(1);
    expect(unknown.lines[0]).toBe("refused ffffffff (no job matches \"ffffffff\".)");
    database.close();
  });
});
