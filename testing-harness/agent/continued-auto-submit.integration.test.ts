import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDatabase,
  getBrowserRun,
  getDiscoverySkip,
  getFitInputVersion,
  getJobPosting,
  listApplicationEvents,
  listBrowserRuns,
  listProjectEvidenceProfiles,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  persistNormalizedPosting,
  reconcileApplicationHolds,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveBrowserRun,
  saveBrowserSession,
  saveCandidateFact,
  saveSemanticFit,
  seedDevelopmentData,
  updateBrowserRun
} from "@internship-agent/db";
import {
  AUTO_SUBMIT_EVENT,
  companySubmitCapReason,
  NO_APPLICATION_CONTENT_BLOCKER,
  POSSIBLE_SUBMISSION_NOTE,
  QUICK_SKIP_REASONS,
  UNCONFIRMED_SITE_VALUE_REASON,
  type BrowserRun,
  type PauseRecord
} from "@internship-agent/domain";
import { FORM_CHANGED_CLEARED_NOTE, FORM_CHANGED_FIELD, FORM_CHANGED_KEPT_NOTE, type BrowserPage, type RawControl } from "@internship-agent/browser";
import {
  acquirePipelineLock,
  advancePipeline,
  ANSWERED_CONTINUE_FAILURE,
  answeredContinueBlocker,
  answeredHeldRuns,
  answerRunPause,
  approveApplication,
  continueBrowserRun,
  continuedAutoSubmitBlocker,
  continuedAutoSubmitRuns,
  continuedAutoSubmitSweep,
  evaluateAndPersistMatch,
  FORM_CHANGED_FAILURE_NOTE,
  FORM_CHANGED_RECHECK_LIMIT,
  formChangedApprovalsNeverSubmitted,
  formChangedRecheckBlocker,
  closedJobRedirectReason,
  PAGE_OPEN_CONTINUE_ATTEMPTS,
  PostingClosed,
  prepareApplication,
  readSubmitEvidence,
  recheckPausedRuns,
  sameWorkdayJob,
  savePostSubmitEvidence,
  startBrowserRun,
  SWEEP_HELD_PREFIX,
  UnavailableModelProvider,
  WORKDAY_BEFORE_REVIEW_ERROR,
  WORKDAY_BEFORE_REVIEW_NOTE,
  WORKDAY_REAPPROVAL_LIMIT,
  type StoredSubmitEvidence,
  type PageFactory,
  type PipelineSettings
} from "@internship-agent/agent";

import { refreshApplicationHolds } from "../../packages/agent/src/application-holds";
import { recheckRunPauses } from "../../packages/agent/src/browser-orchestrator";
import { runAnswerCommand, runQuestionsRecheckCommand, type RunCommandDeps } from "../../packages/agent/src/run-answer";
import { isTransientPageLoadFailure, transientNetworkErrorCode, WorkdaySignInRequired } from "../../packages/agent/src/run-errors";

/**
 * Answered automatic runs under the auto-submit policy (candidate decision
 * 2026-11-21: "even if the application had to ask me a question, they should
 * still auto apply"): a run the pipeline started that paused, was answered
 * with `pnpm run:answer`, and reached the submit step clean is submitted on
 * the next pass through the same policy check, exactly once, with the
 * policy's approval. Runs the candidate started, open pauses, SmartRecruiters
 * sites (Track 80), runs that may have reached the site, and manual checklist mode are
 * never submitted. Disposable SQLite and data directories, fake pages; no
 * browser, no network, no model.
 */

const temporaryDirectories: string[] = [];
const CLEARED_ENV = ["INTERNSHIP_AGENT_MANUAL_ONLY", "INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT", "INTERNSHIP_AGENT_SIGN_ATTESTATIONS"] as const;
let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  savedEnv = Object.fromEntries(CLEARED_ENV.map((name) => [name, process.env[name]]));
  for (const name of CLEARED_ENV) delete process.env[name];
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function disposableDatabase(): DatabaseSync {
  return createDatabase(join(disposableDirectory("internship-agent-continued-"), "test.sqlite"));
}

/** In-memory stand-in for a page: records the submit click, never touches a browser. */
function fakePage(overrides: { controls?: RawControl[]; submitted?: { clicked: boolean } } = {}): BrowserPage {
  let submitted = false;
  return {
    url: () => "https://boards.greenhouse.io/example/jobs/2",
    title: async () => "Example",
    collectControls: async () => overrides.controls ?? [
      { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
      { tag: "button", label: "Submit application" }
    ],
    bodyText: async () => (submitted ? "Thank you! Your application was received." : "Please fix the errors below."),
    fillField: async () => {},
    chooseOption: async () => {},
    setChecked: async () => {},
    uploadFile: async () => {},
    clickSubmit: async () => {
      submitted = true;
      if (overrides.submitted) overrides.submitted.clicked = true;
    },
    screenshot: async () => {},
    close: async () => {}
  };
}

/** A form with a question no saved fact answers, so the automatic run pauses for the candidate. */
const UNANSWERED: RawControl[] = [
  { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
  { tag: "input", type: "text", id: "q2", label: "Favorite color?", required: true },
  { tag: "button", label: "Submit application" }
];

/** Ashby's page for a closed job (CodeRabbit's stop capture of 2026-11-28 and Track 121's Snowflake captures; board and id fictional). */
const ASHBY_JOB_GONE_URL = "https://jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c2/application";
const ASHBY_JOB_GONE_TEXT = "Job not found\nThe job you requested was not found.\nView all open positions\nPowered by\nPrivacy PolicySecurityVulnerability Disclosure";
const closedAshbyPage = (): BrowserPage => ({ ...fakePage({ controls: [] }), url: () => ASHBY_JOB_GONE_URL, bodyText: async () => ASHBY_JOB_GONE_TEXT });

/** Lever's page for a posting it no longer serves (Halcyon Orbital <run id>'s and <run id>'s stop captures of 2026-12-05, Track 172; board and id fictional). */
const LEVER_POSTING_GONE_URL = "https://jobs.lever.co/fixturerobotics/00000000-0000-4000-8000-0000000000e1/apply";
const LEVER_POSTING_GONE_TEXT = "Sorry, we couldn't find anything here\nThe job posting you're looking for might have closed, or it has been removed. (404 error).\nJobs powered by";
const closedLeverPage = (): BrowserPage => ({ ...fakePage({ controls: [] }), url: () => LEVER_POSTING_GONE_URL, bodyText: async () => LEVER_POSTING_GONE_TEXT });

/**
 * (Track 186) Eightfold's job search shown for a position it no longer serves (Lockheed Martin <run id>'s stop capture of 2026-12-05;
 * host and title fictional): a search box and a location box, and the notice at the end of the page.
 */
const EIGHTFOLD_SEARCH_URL = "https://fixture.eightfold.example/careers?start=0&location=United+States&sort_by=";
const EIGHTFOLD_POSITION_GONE_TEXT = "Search for job title or keywords\nLocation\n0 jobs\nThe position Fixture Software Intern is not valid. Please select a different position and try again";
const closedEightfoldPage = (): BrowserPage => ({
  ...fakePage({
    controls: [
      { tag: "input", type: "text", id: "main-search-box", label: "Search for job title or keywords" },
      { tag: "input", type: "text", id: "location-search-box", label: "Location" }
    ]
  }),
  url: () => EIGHTFOLD_SEARCH_URL,
  bodyText: async () => EIGHTFOLD_POSITION_GONE_TEXT
});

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

/** The seeded "Northstar Systems" posting on AI labels, with a strong current AI fit (approved for a candidate-started run). */
function seededJob(database: DatabaseSync, stopAt: "qualified" | "approved" = "qualified"): string {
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
  if (stopAt === "approved") {
    prepareApplication(row.id, { database });
    approveApplication(row.id, { database });
  }
  saveFit(database, row.id, "MEDIUM");
  return row.id;
}

function saveFit(database: DatabaseSync, jobId: string, confidence: "MEDIUM" | "LOW") {
  saveSemanticFit(database, jobId, getFitInputVersion(database, jobId), {
    score: 86, rating: "STRONG", confidence, summary: "Fixture judgment.", strengths: [], gaps: [], unknowns: ["Applicant pool."],
    decisions: [], unknownCount: 1, model: "fixture", evaluatedAt: new Date().toISOString(), version: 2
  });
}

const target = { season: "summer", year: 2027 } as const;
const policy: PipelineSettings = { minFit: 0, autoApply: true, target, autoSubmit: { minFit: 50, dailyCap: 10 } };
const UNANSWERED_NOTE = "The form has unanswered questions waiting for you.";
const AUTO_START = "Browser run started automatically from the verified package; your approval is required before submission.";
const CANDIDATE_START = "Browser run started from the approved package.";

function pass(database: DatabaseSync, dataDir: string, openPage: PageFactory, settings: PipelineSettings = policy) {
  return advancePipeline({
    database, dataDir, settings, openPage, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }),
    fitProvider: new UnavailableModelProvider(), labelProvider: new UnavailableModelProvider(), submitWait: { timeoutMs: 50, pollMs: 5 },
    securityCodeMailbox: null, securityCodeWait: { pollMs: 1, timeoutMs: 20, sleep: async () => undefined }
  });
}

/** A form page whose submit click is recorded in `flag`. */
const formPage = (flag: { clicked: boolean }): PageFactory => async () => fakePage({ controls: UNANSWERED, submitted: flag });

function autoSubmitEvents(database: DatabaseSync, jobId: string) {
  return listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(AUTO_SUBMIT_EVENT));
}

function stubPolicyEnv() {
  vi.stubEnv("INTERNSHIP_AGENT_AUTO_APPLY", "1");
  vi.stubEnv("INTERNSHIP_AGENT_AUTO_SUBMIT", "1");
  vi.stubEnv("INTERNSHIP_AGENT_TARGET_TERM", "summer-2027");
}

/** `pnpm run:answer` over the disposable workspace: the run continues on a fake page, under the real pipeline lock. */
function answerDeps(database: DatabaseSync, dataDir: string, output: string[]): Partial<RunCommandDeps> {
  return {
    open: () => database,
    close: () => {},
    dataDir: () => dataDir,
    log: (line) => output.push(line),
    acquireLock: (directory) => acquirePipelineLock(directory),
    continueRun: (runId, options) => continueBrowserRun(runId, { ...options, openPage: async () => fakePage({ controls: UNANSWERED }) })
  };
}

/** Answers the run's only open question ("Favorite color?") for this run only; returns run:answer's output. */
async function answerFavoriteColor(database: DatabaseSync, dataDir: string, run: BrowserRun): Promise<string[]> {
  const q = run.pauses.findIndex((pause) => pause.status === "open" && pause.label === "Favorite color?") + 1;
  expect(q).toBeGreaterThan(0);
  const output: string[] = [];
  expect(await runAnswerCommand(["--run", run.id, "--q", String(q), "--answer", "Blue", "--once"], answerDeps(database, dataDir, output))).toBe(0);
  const answered = getBrowserRun(database, run.id)!;
  expect(answered.status).toBe("awaiting-approval");
  expect(answered.pauses.some((pause) => pause.status === "open")).toBe(false);
  return output;
}

/** A pipeline-started run that paused on its first pass and was answered with run:answer. */
async function answeredRun(database: DatabaseSync, dataDir: string, flag: { clicked: boolean }, beforeAnswer?: () => void) {
  const jobId = seededJob(database);
  const first = await pass(database, dataDir, formPage(flag));
  expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
  const run = listBrowserRuns(database, jobId)[0]!;
  expect(run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.label)).toEqual(["Favorite color?"]);
  beforeAnswer?.();
  const output = await answerFavoriteColor(database, dataDir, run);
  return { jobId, run: getBrowserRun(database, run.id)!, output, first };
}

/** A posting at another company (or the same one) with one earlier run in `status`, started by the pipeline or the candidate. */
function historyRun(database: DatabaseSync, input: {
  companyName: string; status: BrowserRun["status"]; jobStatus: string; by: "pipeline" | "candidate";
  createdAt?: string; applicationProfile?: "default" | "transcript";
}): BrowserRun {
  const title = "Software Engineering Intern";
  const sourceUrl = `https://example.test/internships/${randomUUID()}`;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: input.companyName, title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `hash-${sourceUrl}`,
    normalizedText: `${title}\nFixture posting for company history.`, locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  const at = input.createdAt ?? new Date().toISOString();
  database.prepare("INSERT INTO application_events (id, job_id, from_status, to_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), jobId, "READY_FOR_REVIEW", "APPLYING", input.by === "pipeline" ? AUTO_START : CANDIDATE_START, at);
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(input.jobStatus, jobId);
  const packageId = randomUUID();
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)")
    .run(packageId, jobId, at, "{}");
  return saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: sourceUrl, status: input.status, packageId, variantId: null, baseResumeId: null,
    applicationProfile: input.applicationProfile ?? "default", atsKind: "greenhouse", atsConfidence: 1, suggestedAtsKind: null,
    atsConfirmed: true, decisions: [], pauses: [], submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: at, updatedAt: at
  });
}

describe("answered automatic runs under the auto-submit policy", () => {
  it("submits an answered, clean, pipeline-started run on the next pass, once, with the policy's approval", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run, output, first } = await answeredRun(database, dataDir, flag);
    expect(first.submitted).toEqual([]);
    expect(first.held.find((entry) => entry.jobId === jobId)?.reasons).toContain(UNANSWERED_NOTE);
    expect(output).toContain(`Run ${run.id.slice(0, 8)} continued: awaiting-approval.`);
    expect(output.some((line) => line.startsWith("The next pipeline pass submits it under your auto-submit policy"))).toBe(true);
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);

    const second = await pass(database, dataDir, formPage(flag));
    expect(second.errors).toEqual([]);
    expect(second.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(flag.clicked).toBe(true);
    expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
    expect(getJobPosting(database, jobId)?.status).toBe("SUBMITTED");
    const approvals = autoSubmitEvents(database, jobId);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.detail).toContain("or from your own answers to this run's questions");
    // The approval is the policy's, never the candidate's.
    expect(listApplicationEvents(database, jobId).some((event) => event.toStatus === "APPROVED")).toBe(false);

    const third = await pass(database, dataDir, formPage(flag));
    expect(third.submitted).toEqual([]);
    expect(autoSubmitEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  it("leaves a run the candidate started for the candidate", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const jobId = seededJob(database, "approved");
    const { run: started } = await startBrowserRun(jobId, "https://boards.greenhouse.io/example/jobs/2", {
      database, dataDir, openPage: async () => fakePage({ controls: UNANSWERED }), voiceDrafter: null
    });
    expect(started.status).toBe("paused-needs-input");
    const output = await answerFavoriteColor(database, dataDir, started);
    expect(output.some((line) => line.startsWith("It waits for your submit approval: you started this run yourself"))).toBe(true);

    const flag = { clicked: false };
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    // Track 176: the run the sweep does not take is reported as held, never skipped silently.
    expect(report.held).toContainEqual({ jobId, reasons: [SWEEP_HELD_PREFIX + "you started this run yourself; the auto-submit policy submits only runs the pipeline started."] });
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);
    const run = getBrowserRun(database, started.id)!;
    expect(run).toMatchObject({ status: "awaiting-approval", submissionApprovedAt: null });
    expect(continuedAutoSubmitBlocker(database, dataDir, run)).toContain("you started this run yourself");
    database.close();
  });

  it("never submits a run with an open pause", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const jobId = seededJob(database);
    const flag = { clicked: false };
    await pass(database, dataDir, formPage(flag));
    const second = await pass(database, dataDir, formPage(flag));
    expect(second.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);
    expect(listBrowserRuns(database, jobId)[0]?.status).toBe("paused-needs-input");
    database.close();
  });

  it("holds a SmartRecruiters site (Track 80)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredRun(database, dataDir, flag);
    updateBrowserRun(database, run.id, { atsConfirmed: false, suggestedAtsKind: "smartrecruiters" });
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);
    expect(continuedAutoSubmitBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toContain("SmartRecruiters application sites are recognized");
    database.close();
  });

  it("holds an unknown-site run with no application content (Track 80)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredRun(database, dataDir, flag);
    // A lone newsletter email box: one profile email fill and nothing else, in the shape of the run's own fill decisions.
    const fill = run.decisions.find((decision) => decision.action === "fill");
    expect(fill).toBeDefined();
    const emailOnly = [{ ...fill!, value: "candidate@example.test", basis: { kind: "profile" as const, field: "email" }, reason: "The profile's email.", pause: null }];
    updateBrowserRun(database, run.id, { atsConfirmed: false, suggestedAtsKind: null, atsKind: "unknown", decisions: emailOnly });
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    // Track 176: Bound's shape, reported with autoSubmitBlockers' own sentence.
    expect(report.held).toContainEqual({ jobId, reasons: [NO_APPLICATION_CONTENT_BLOCKER] });
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);
    expect(continuedAutoSubmitBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toContain("no application content");
    database.close();
  });

  it.each([
    ["an active possible-submission hold", "hold"],
    ["post-submit evidence of the run", "evidence"],
    ["an earlier automatic approval of the run", "approval"]
  ] as const)("never submits a run that may have reached the site: %s", async (_name, kind) => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredRun(database, dataDir, flag);
    if (kind === "hold") {
      reconcileApplicationHolds(database, () => ({
        observations: [{ jobId, runId: run.id, owner: "manager", reason: "possible-submission", identity: "fixture", evidenceRef: null, sourceEventId: null }],
        resolved: new Set<string>()
      }), new Date().toISOString());
    } else if (kind === "evidence") {
      await savePostSubmitEvidence({
        database, dataDir, run, page: fakePage(),
        evidence: { outcome: "unknown", url: "https://boards.greenhouse.io/example/jobs/2", bodyText: "", invalidFields: [], alertText: "", challenge: null }
      });
    } else {
      logApplicationEvent(database, { jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTO_SUBMIT_EVENT + ": earlier." });
    }
    const blocker = continuedAutoSubmitBlocker(database, dataDir, getBrowserRun(database, run.id)!);
    expect(blocker).toBe(kind === "approval"
      ? "its submission was already approved or attempted, so it is never submitted again automatically."
      : "it may already have reached the site.");
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    // Track 176: reported as held with the sweep's reason.
    expect(report.held).toContainEqual({
      jobId,
      reasons: [SWEEP_HELD_PREFIX + (kind === "approval"
        ? "its submission was already approved or attempted, so it is never submitted again automatically."
        : "it may already have reached the site.")]
    });
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toHaveLength(kind === "approval" ? 1 : 0);
    database.close();
  });

  it("reports a run whose shown answer no saved answer confirms as held (Track 176, Littelfuse's shape)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredRun(database, dataDir, flag);
    updateBrowserRun(database, run.id, {
      decisions: [...run.decisions, { ...run.decisions[0]!, fieldId: "q-shown", action: "keep", value: "Shown value", basis: null, reason: UNCONFIRMED_SITE_VALUE_REASON, pause: null }]
    });
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    expect(report.held).toContainEqual({ jobId, reasons: ["The site already shows an answer that none of your saved answers confirms; you review those."] });
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toEqual([]);
    database.close();
  });

  it("reports a run whose earlier automatic submit failed before the form as held with the failure, and never re-approves it (Track 176, Worthington's shape)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredRun(database, dataDir, flag);
    logApplicationEvent(database, { jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTO_SUBMIT_EVENT + ": fixture." });
    logApplicationEvent(database, {
      jobId, fromStatus: "APPLYING", toStatus: "APPLYING",
      detail: "Automatic submission failed: Oracle Cloud HCM at fa-fixture.oraclecloud.com: the email step's Next button could not be clicked; nothing was submitted. Apply in your own browser. Nothing was submitted, and the run still waits for approval."
    });
    expect(getBrowserRun(database, run.id)).toMatchObject({ status: "awaiting-approval", submissionApprovedAt: null });
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    const held = report.held.find((entry) => entry.jobId === jobId);
    expect(held?.reasons).toHaveLength(1);
    expect(held?.reasons[0]).toMatch(/^Auto-submit: its submission was already approved or attempted, so it is never submitted again automatically\. Its last automatic submit \(\d{4}-\d{2}-\d{2}T[^)]+\) logged: Automatic submission failed: Oracle Cloud HCM at fa-fixture\.oraclecloud\.com: the email step's Next button could not be clicked; nothing was submitted\./);
    expect(flag.clicked).toBe(false);
    expect(autoSubmitEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  it("clips a long failure note in the held reason (Track 176)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId } = await answeredRun(database, dataDir, flag);
    logApplicationEvent(database, { jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTO_SUBMIT_EVENT + ": fixture." });
    logApplicationEvent(database, { jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: `Automatic submission failed: ${"x".repeat(400)}` });
    const held = continuedAutoSubmitSweep(database, dataDir).held.find((entry) => entry.jobId === jobId);
    const logged = held?.reasons[0]?.split(" logged: ")[1];
    expect(logged).toHaveLength(300);
    expect(logged?.endsWith("…")).toBe(true);
    database.close();
  });

  it("continuedAutoSubmitSweep partitions runs: clean runs to submit, refused awaiting-approval runs held, paused runs neither (Track 176)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { run } = await answeredRun(database, dataDir, flag);
    expect(continuedAutoSubmitSweep(database, dataDir)).toEqual({ runs: [expect.objectContaining({ id: run.id })], held: [] });

    const paused = historyRun(database, { companyName: "Tidewave", status: "paused-needs-input", jobStatus: "APPLYING", by: "pipeline" });
    const mine = historyRun(database, { companyName: "Fixture Labs", status: "awaiting-approval", jobStatus: "APPLYING", by: "candidate" });
    const sweep = continuedAutoSubmitSweep(database, dataDir);
    expect(sweep.runs.map((entry) => entry.id)).toEqual([run.id]);
    expect(sweep.held).toEqual([{
      jobId: mine.jobId, runId: mine.id,
      reasons: [SWEEP_HELD_PREFIX + "you started this run yourself; the auto-submit policy submits only runs the pipeline started."]
    }]);
    expect(sweep.held.some((entry) => entry.runId === paused.id)).toBe(false);

    const previous = process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
    try {
      process.env.INTERNSHIP_AGENT_MANUAL_ONLY = "1";
      expect(continuedAutoSubmitSweep(database, dataDir)).toEqual({ runs: [], held: [] });
    } finally {
      if (previous === undefined) delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
      else process.env.INTERNSHIP_AGENT_MANUAL_ONLY = previous;
    }
    database.close();
  });

  it("keeps an earlier Workday approval out of the sweep after a pre-Review failure (Track 136)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { run } = await answeredRun(database, dataDir, flag);
    database.prepare("UPDATE browser_runs SET application_url = ? WHERE id = ?")
      .run("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Intern_R1/apply", run.id);
    logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: `${AUTO_SUBMIT_EVENT}: earlier.` });
    logApplicationEvent(database, {
      jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING",
      detail: "Automatic submission failed: Workday asked for more before Review. Answer the new questions, continue the run, and approve again."
    });

    const current = getBrowserRun(database, run.id)!;
    expect(current.status).toBe("awaiting-approval");
    expect(continuedAutoSubmitBlocker(database, dataDir, current))
      .toBe("its submission was already approved or attempted, so it is never submitted again automatically.");
    expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    expect(autoSubmitEvents(database, run.jobId)).toHaveLength(1);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  describe("an earlier policy approval whose Workday walk stopped before Review (Track 147)", () => {
    // Synthetic, shaped like Samsung <run id>'s 2026-12-03 record; tenant and requisition fictional.
    const WD_RUN_URL = "https://acme.wd3.myworkdayjobs.com/Acme_Careers/job/100-Main-St-Plano-TX-USA/Data-Engineer-Intern_R100";
    const WD_CAPTURE_URL = "https://acme.wd3.myworkdayjobs.com/en-US/Acme_Careers/job/100-Main-St%2C-Plano%2C-TX%2C-USA/Data-Engineer-Intern_R100/apply";
    const SELF_IDENTIFY_TEXT = "Data Engineer Intern\ncompleted step 4 of 6\nVoluntary Disclosures\ncurrent step 5 of 6\nSelf Identify\nstep 6 of 6\nReview\nErrors Found\nError-Date\nThe field Date is required and must have a value.\nBack\nSave and Continue";
    const ALREADY = "its submission was already approved or attempted, so it is never submitted again automatically.";

    type StoppedOptions = {
      site?: "workday" | "greenhouse";
      atsKind?: BrowserRun["atsKind"];
      cycles?: number;
      capture?: { url?: string; bodyText?: string; detail?: string } | null;
      note?: string;
      extraEvents?: Array<{ detail: string; atSeconds: number; toStatus?: string }>;
      extraCaptures?: Array<{ outcome: "unknown"; atSeconds: number }>;
      updatedAtSeconds?: number;
    };

    function insertEvent(database: DatabaseSync, jobId: string, detail: string, at: string, toStatus = "APPLYING") {
      database.prepare("INSERT INTO application_events (id, job_id, from_status, to_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(randomUUID(), jobId, "APPLYING", toStatus, detail, at);
    }

    /** An answered automatic run whose policy approvals each ended in Workday's pre-Review failure, then was continued back to Review. */
    async function stoppedBeforeReview(database: DatabaseSync, dataDir: string, options: StoppedOptions = {}) {
      const flag = { clicked: false };
      const { jobId, run } = await answeredRun(database, dataDir, flag);
      const t = (seconds: number) => new Date(Date.parse(run.createdAt) + 60_000 + seconds * 1_000).toISOString();
      if (options.site !== "greenhouse") {
        database.prepare("UPDATE browser_runs SET application_url = ?, ats_kind = ? WHERE id = ?").run(WD_RUN_URL, options.atsKind ?? "workday", run.id);
      } else if (options.atsKind) {
        database.prepare("UPDATE browser_runs SET ats_kind = ? WHERE id = ?").run(options.atsKind, run.id);
      }
      for (let cycle = 0; cycle < (options.cycles ?? 1); cycle += 1) {
        const base = 100 * cycle;
        insertEvent(database, jobId, `${AUTO_SUBMIT_EVENT}: fixture.`, t(base));
        if (options.capture !== null) {
          await savePostSubmitEvidence({
            database, dataDir, run: { id: run.id, jobId }, page: fakePage(), now: new Date(t(base + 55)),
            evidence: {
              outcome: "workday-errors", url: options.capture?.url ?? WD_CAPTURE_URL, bodyText: options.capture?.bodyText ?? SELF_IDENTIFY_TEXT,
              invalidFields: [{ ref: "formField-dateSignedOn", label: "Date", error: "The field Date is required and must have a value." }],
              alertText: "", challenge: null, detail: options.capture?.detail ?? "Workday could not save Self Identify."
            }
          });
        }
        insertEvent(database, jobId, options.note ?? WORKDAY_BEFORE_REVIEW_NOTE, t(base + 58));
      }
      for (const event of options.extraEvents ?? []) insertEvent(database, jobId, event.detail, t(event.atSeconds), event.toStatus);
      for (const capture of options.extraCaptures ?? []) {
        await savePostSubmitEvidence({
          database, dataDir, run: { id: run.id, jobId }, page: fakePage(), now: new Date(t(capture.atSeconds)),
          evidence: { outcome: capture.outcome, url: WD_CAPTURE_URL, bodyText: "", invalidFields: [], alertText: "", challenge: null }
        });
      }
      database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(t(options.updatedAtSeconds ?? 600), run.id);
      return { jobId, run: getBrowserRun(database, run.id)!, flag };
    }

    it("approves a Workday run again when its only earlier approval is proven to have stopped before Review", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { run } = await stoppedBeforeReview(database, dataDir);
      expect(run).toMatchObject({ status: "awaiting-approval", submissionApprovedAt: null, atsKind: "workday", applicationUrl: WD_RUN_URL });
      expect(continuedAutoSubmitBlocker(database, dataDir, run)).toBeNull();
      expect(continuedAutoSubmitRuns(database, dataDir).map((entry) => entry.id)).toEqual([run.id]);
      database.close();
    });

    it("approves it again after two proven approvals but not after three", async () => {
      const twice = disposableDatabase();
      const twiceDir = disposableDirectory("internship-agent-continued-data-");
      const { run: two } = await stoppedBeforeReview(twice, twiceDir, { cycles: 2 });
      expect(continuedAutoSubmitBlocker(twice, twiceDir, two)).toBeNull();
      twice.close();

      const thrice = disposableDatabase();
      const thriceDir = disposableDirectory("internship-agent-continued-data-");
      const { run: three } = await stoppedBeforeReview(thrice, thriceDir, { cycles: WORKDAY_REAPPROVAL_LIMIT + 1 });
      expect(continuedAutoSubmitBlocker(thrice, thriceDir, three)).toBe(ALREADY);
      expect(continuedAutoSubmitRuns(thrice, thriceDir)).toEqual([]);
      thrice.close();
    });

    it.each([
      ["a run on another site", { site: "greenhouse" }],
      ["no workday-errors capture", { capture: null }],
      ["a capture of another Workday job", { capture: { url: "https://acme.wd3.myworkdayjobs.com/en-US/Acme_Careers/job/100-Main-St%2C-Plano%2C-TX%2C-USA/Data-Engineer-Intern_R101/apply" } }],
      ["a capture of the Review step", { capture: { detail: "Workday could not save Review." } }],
      ["confirmation text in the capture", { capture: { bodyText: `${SELF_IDENTIFY_TEXT}\nApplication submitted` } }],
      ["another submit failure after the approval", { note: "Automatic submission failed: The Workday footer button is not Submit; the run is not on the Review step." }],
      ["a possible-submission note after the approval", { extraEvents: [{ detail: `${POSSIBLE_SUBMISSION_NOTE}fixture.`, atSeconds: 59 }] }],
      ["a SUBMITTED event after the approval", { extraEvents: [{ detail: "Submitted on Workday with confirmation: fixture.", atSeconds: 59, toStatus: "SUBMITTED" }] }],
      ["post-submit evidence after the approval", { extraCaptures: [{ outcome: "unknown", atSeconds: 56 }] }],
      ["a run not continued since the failure", { updatedAtSeconds: 30 }]
    ] as Array<[string, StoppedOptions]>)("keeps the run out of the sweep with %s", async (_name, options) => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { run } = await stoppedBeforeReview(database, dataDir, options);
      expect(continuedAutoSubmitBlocker(database, dataDir, run)).toBe(ALREADY);
      expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("still refuses a SmartRecruiters run", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { run } = await stoppedBeforeReview(database, dataDir, { atsKind: "smartrecruiters" });
      expect(continuedAutoSubmitBlocker(database, dataDir, run)).toContain("SmartRecruiters application sites are recognized");
      expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("still refuses a proven run with an active possible-submission hold", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await stoppedBeforeReview(database, dataDir);
      reconcileApplicationHolds(database, () => ({
        observations: [{ jobId, runId: run.id, owner: "manager", reason: "possible-submission", identity: "fixture", evidenceRef: null, sourceEventId: null }],
        resolved: new Set<string>()
      }), new Date().toISOString());
      expect(continuedAutoSubmitBlocker(database, dataDir, run)).toBe("it may already have reached the site.");
      expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("still refuses it in manual checklist mode", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { run } = await stoppedBeforeReview(database, dataDir);
      process.env.INTERNSHIP_AGENT_MANUAL_ONLY = "1";
      expect(continuedAutoSubmitBlocker(database, dataDir, run)).toBe("manual checklist mode is on.");
      expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("matches Workday job URLs by host, site, and requisition", () => {
      expect(sameWorkdayJob(WD_RUN_URL, WD_CAPTURE_URL)).toBe(true);
      expect(sameWorkdayJob(WD_RUN_URL, WD_CAPTURE_URL.replace("_R100", "_R101"))).toBe(false);
      expect(sameWorkdayJob(WD_RUN_URL, "https://other.wd3.myworkdayjobs.com/en-US/Acme_Careers/job/x/Data-Engineer-Intern_R100/apply")).toBe(false);
      expect(sameWorkdayJob(WD_RUN_URL, "https://boards.greenhouse.io/example/jobs/2")).toBe(false);
    });

    it("re-approves and submits once a Workday run whose policy submit stopped before Review, after a continue reaches Review again", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const WD_E2E_URL = "https://acme.wd5.myworkdayjobs.com/External/job/US-CA/Data-Engineer-Intern_R200";
      const jobId = seededJob(database);
      database.prepare("UPDATE jobs SET source_url = ? WHERE id = ?").run(WD_E2E_URL, jobId);
      saveBrowserSession(database, { site: "workday:acme.wd5.myworkdayjobs.com/External", status: "connected", detail: "Signed in.", checkedAt: new Date().toISOString() });

      const steps: Array<{ name: string; controls: RawControl[] }> = [
        { name: "My Information", controls: [{ tag: "input", type: "email", id: "formField-emailAddress", label: "Email", required: true }] },
        { name: "Review", controls: [] }
      ];
      const state = { reviewReached: false, settled: false, clicks: 0, submitted: false };
      const refusal = "The field Email is required and must have a value.";
      const factory: PageFactory = async () => {
        let index = 0;
        const page = {
          ...fakePage(),
          url: () => WD_E2E_URL,
          title: async () => "Workday",
          collectControls: async () => steps[index]!.controls,
          bodyText: async () => (state.submitted ? "Application Submitted. Thank you for applying." : "My Information\nSave and Continue"),
          enterApplication: async () => "flow" as const,
          signInRequired: async () => false,
          activeStep: async () => {
            if (steps[index]!.name === "Review") state.reviewReached = true;
            return { index: index + 1, total: steps.length, name: steps[index]!.name };
          },
          footerAction: async () => (steps[index]!.name === "Review" ? "Submit" : "Save and Continue"),
          fillHistory: async () => null,
          backTo: async () => false,
          nextStep: async () => {
            if (state.reviewReached && !state.settled) {
              return { moved: false, errors: [refusal], details: [{ fieldId: "formField-emailAddress", label: "Email", text: refusal, source: "field" as const }] };
            }
            index += 1;
            return { moved: true, errors: [] };
          },
          clickSubmit: async () => { state.clicks += 1; state.submitted = true; }
        };
        return page as unknown as BrowserPage;
      };

      // Pass 1: the start reaches Review, the policy approves, and the submit walk is refused before Review.
      const first = await pass(database, dataDir, factory);
      expect(first.submitted).toEqual([]);
      expect(state.clicks).toBe(0);
      expect(first.errors).toContain(`Automatic submission failed for ${jobId}: ${WORKDAY_BEFORE_REVIEW_ERROR}`);
      const runs = listBrowserRuns(database, jobId);
      expect(runs).toHaveLength(1);
      const run = runs[0]!;
      expect(run).toMatchObject({ applicationUrl: WD_E2E_URL, status: "paused-needs-input" });
      expect(autoSubmitEvents(database, jobId)).toHaveLength(1);
      // The literal the proof waits for is the one the submit walk throws.
      expect(listApplicationEvents(database, jobId).some((event) => event.detail === WORKDAY_BEFORE_REVIEW_NOTE)).toBe(true);
      const captures = readSubmitEvidence(dataDir, run);
      expect(captures.map((capture) => [capture.outcome, capture.detail])).toEqual([["workday-errors", "Workday could not save My Information."]]);

      // The candidate's settlement: Workday now saves the step, and the error pause is closed without an answer (as Track 136 leaves it).
      state.settled = true;
      updateBrowserRun(database, run.id, { pauses: run.pauses.map((pause) => (pause.status === "open" ? { ...pause, status: "answered" as const, answer: null } : pause)) });
      await new Promise((resolve) => setTimeout(resolve, 5));

      // Pass 2: the continue reaches Review again and the policy approves and submits it, once.
      const second = await pass(database, dataDir, factory);
      expect(second.errors).toEqual([]);
      expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
      expect(second.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("Application Submitted") }]);
      expect(state.clicks).toBe(1);
      expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
      expect(getJobPosting(database, jobId)?.status).toBe("SUBMITTED");
      const approvals = autoSubmitEvents(database, jobId);
      expect(approvals).toHaveLength(2);
      const failure = listApplicationEvents(database, jobId).find((event) => event.detail === WORKDAY_BEFORE_REVIEW_NOTE)!;
      expect(approvals[1]!.createdAt > failure.createdAt).toBe(true);
      // The approval is the policy's, never the candidate's.
      expect(listApplicationEvents(database, jobId).some((event) => event.toStatus === "APPROVED")).toBe(false);

      const third = await pass(database, dataDir, factory);
      expect(third.submitted).toEqual([]);
      expect(autoSubmitEvents(database, jobId)).toHaveLength(2);
      expect(state.clicks).toBe(1);
      database.close();
    });
  });

  describe("re-checks the target, AI fit, company cap, and graduation profile on the later pass", () => {
    it("holds the run when the AI fit no longer says apply", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { jobId } = await answeredRun(database, dataDir, flag);
      saveFit(database, jobId, "LOW");
      const report = await pass(database, dataDir, formPage(flag));
      expect(report.submitted).toEqual([]);
      expect(report.held).toEqual([{ jobId, reasons: ["Fit: the AI's confidence is low."] }]);
      expect(flag.clicked).toBe(false);
      database.close();
    });

    it("holds the run when the company cap filled up since its start", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { jobId } = await answeredRun(database, dataDir, flag, () => {
        for (let index = 0; index < 2; index += 1) {
          historyRun(database, { companyName: "Northstar Systems", status: "submitted", jobStatus: "SUBMITTED", by: "pipeline" });
        }
      });
      const company = getJobPosting(database, jobId)!.companyName;
      const report = await pass(database, dataDir, formPage(flag));
      expect(report.submitted).toEqual([]);
      expect(report.held).toEqual([{ jobId, reasons: [companySubmitCapReason(company, 2)] }]);
      expect(flag.clicked).toBe(false);
      database.close();
    });

    it("holds the run when today's automatic submissions are used up", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { jobId } = await answeredRun(database, dataDir, flag);
      const other = historyRun(database, { companyName: "Tidewave", status: "submitted", jobStatus: "SUBMITTED", by: "pipeline" });
      logApplicationEvent(database, { jobId: other.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTO_SUBMIT_EVENT + ": earlier today." });
      const report = await pass(database, dataDir, formPage(flag), { ...policy, autoSubmit: { minFit: 50, dailyCap: 1 } });
      expect(report.submitted).toEqual([]);
      expect(report.held).toEqual([{ jobId, reasons: ["Today's 1 automatic submissions are used up."] }]);
      expect(flag.clicked).toBe(false);
      database.close();
    });

    it("holds the run when its company already saw another graduation profile", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { jobId, run } = await answeredRun(database, dataDir, flag);
      historyRun(database, {
        companyName: "Northstar Systems", status: "submitted", jobStatus: "SUBMITTED", by: "candidate",
        createdAt: "2026-11-01T00:00:00.000Z", applicationProfile: "transcript"
      });
      expect(run.applicationProfile).toBe("default");
      const report = await pass(database, dataDir, formPage(flag));
      expect(report.submitted).toEqual([]);
      expect(report.held).toHaveLength(1);
      expect(report.held[0]!.jobId).toBe(jobId);
      expect(report.held[0]!.reasons.join(" ")).toContain("should see one graduation year");
      expect(flag.clicked).toBe(false);
      database.close();
    });
  });

  it("submits nothing in manual checklist mode", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    await answeredRun(database, dataDir, flag);
    process.env.INTERNSHIP_AGENT_MANUAL_ONLY = "1";
    expect(continuedAutoSubmitRuns(database, dataDir)).toEqual([]);
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    database.close();
  });
});

describe("answered held runs (Track 78)", () => {
  /** A pipeline-started run that paused on its first pass and whose open question was answered without a continue. */
  async function answeredWithoutContinue(database: DatabaseSync, dataDir: string, flag: { clicked: boolean }) {
    const jobId = seededJob(database);
    const first = await pass(database, dataDir, formPage(flag));
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    const open = run.pauses.filter((pause) => pause.status === "open");
    expect(open.map((pause) => pause.label)).toEqual(["Favorite color?"]);
    // No continue: the state the stop re-check and the application page leave.
    await answerRunPause(run.id, open[0]!.fieldId, "Blue", false, { database });
    const answered = getBrowserRun(database, run.id)!;
    expect(answered.status).toBe("paused-needs-input");
    expect(answered.pauses.some((pause) => pause.status === "open")).toBe(false);
    return { jobId, run: answered };
  }

  it("continues a pipeline-started run whose last question was answered without a continue, and submits it on the same pass", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);
    expect(answeredContinueBlocker(database, dataDir, run)).toBeNull();

    const second = await pass(database, dataDir, formPage(flag));
    expect(second.errors).toEqual([]);
    expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(second.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(flag.clicked).toBe(true);
    expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
    expect(autoSubmitEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  /**
   * (Track 146) Pages whose generated ids change on every load, as Rippling's `field-<n>` and Oracle's `<name>-<n>` do:
   * load n shows UNANSWERED's questions as `field-<n>1` and `field-<n>2`. From load `changeAfter + 1` on, the form keeps
   * the previous load's start-date id, renumbers the color question, and gains a consent question.
   */
  function renumberedPages(flag: { clicked: boolean }) {
    const [q1, q2, submit] = UNANSWERED as [RawControl, RawControl, RawControl];
    const consent: RawControl = { tag: "input", type: "checkbox", id: "ai-consent", label: "I have read the AI Employment Candidate Notice and Consent Form", required: true };
    const state = { loads: 0, changeAfter: Number.POSITIVE_INFINITY, lastQ1: "" };
    const factory: PageFactory = async () => {
      state.loads += 1;
      if (state.loads > state.changeAfter) {
        return fakePage({ submitted: flag, controls: [{ ...q1, id: state.lastQ1 }, { ...q2, id: `field-${state.loads}2` }, consent, submit] });
      }
      state.lastQ1 = `field-${state.loads}1`;
      return fakePage({ submitted: flag, controls: [{ ...q1, id: state.lastQ1 }, { ...q2, id: `field-${state.loads}2` }, submit] });
    };
    return { factory, state };
  }

  it("continues and submits a pipeline-started run whose site renumbered its controls on every load (Track 146)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const jobId = seededJob(database);
    const pages = renumberedPages(flag);
    const first = await pass(database, dataDir, pages.factory);
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    const open = run.pauses.filter((pause) => pause.status === "open");
    expect(open.map((pause) => pause.label)).toEqual(["Favorite color?"]);
    await answerRunPause(run.id, open[0]!.fieldId, "Blue", false, { database });

    const second = await pass(database, dataDir, pages.factory);
    expect(second.errors).toEqual([]);
    expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(second.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(flag.clicked).toBe(true);
    const submitted = getBrowserRun(database, run.id)!;
    expect(submitted.status).toBe("submitted");
    const last = `field-${pages.state.loads}`;
    expect(submitted.submittedAnswers?.[`${last}2`]).toBe("Blue");
    expect(Object.keys(submitted.submittedAnswers ?? {}).every((fieldId) => fieldId.startsWith(last))).toBe(true);
    expect(autoSubmitEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  it("holds the continued run at the submit click when the reloaded form gained a question (Track 146)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const jobId = seededJob(database);
    const pages = renumberedPages(flag);
    const first = await pass(database, dataDir, pages.factory);
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    const open = run.pauses.filter((pause) => pause.status === "open");
    await answerRunPause(run.id, open[0]!.fieldId, "Blue", false, { database });
    // The continue's load is renumbered as before; every load after it also gains the consent question.
    pages.state.changeAfter = pages.state.loads + 1;

    const second = await pass(database, dataDir, pages.factory);
    expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(second.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    const held = getBrowserRun(database, run.id)!;
    expect(held.status).toBe("paused-needs-input");
    expect(held.submissionApprovedAt).toBeNull();
    expect(held.pauses).toEqual(expect.arrayContaining([expect.objectContaining({ fieldId: FORM_CHANGED_FIELD, safeguard: true, status: "open" })]));
    database.close();
  });

  /** (Track 171) A run the pass started, answered, continued, and whose automatic submit was held by the form-changed check. */
  async function heldOnFormChange(database: DatabaseSync, dataDir: string, flag: { clicked: boolean }) {
    const jobId = seededJob(database);
    const pages = renumberedPages(flag);
    const first = await pass(database, dataDir, pages.factory);
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    const open = run.pauses.filter((pause) => pause.status === "open");
    await answerRunPause(run.id, open[0]!.fieldId, "Blue", false, { database });
    pages.state.changeAfter = pages.state.loads + 1;
    const second = await pass(database, dataDir, pages.factory);
    expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(second.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    const held = getBrowserRun(database, run.id)!;
    expect(held.status).toBe("paused-needs-input");
    expect(held.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId)).toEqual([FORM_CHANGED_FIELD]);
    expect(listApplicationEvents(database, jobId).filter((event) => FORM_CHANGED_FAILURE_NOTE.test(event.detail ?? ""))).toHaveLength(1);
    return { jobId, run: held, pages };
  }
  const notesOf = (database: DatabaseSync, jobId: string, note: string) =>
    listApplicationEvents(database, jobId).filter((event) => event.detail === note);

  it("re-checks a form-changed hold on the next pass, clears it, and approves and submits the run once more (Track 171)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run, pages } = await heldOnFormChange(database, dataDir, flag);
    expect(answeredContinueBlocker(database, dataDir, run)).toBeNull();
    // The site's form is back to the questions the approval covered (renumbered again).
    pages.state.changeAfter = Number.POSITIVE_INFINITY;

    const third = await pass(database, dataDir, pages.factory);
    expect(third.errors).toEqual([]);
    expect(third.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(notesOf(database, jobId, FORM_CHANGED_CLEARED_NOTE)).toHaveLength(1);
    expect(third.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(flag.clicked).toBe(true);
    expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
    expect(autoSubmitEvents(database, jobId)).toHaveLength(2);
    database.close();
  });

  it("keeps the hold once and does not continue it again while the answers stay off the form (Track 171)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run, pages } = await heldOnFormChange(database, dataDir, flag);
    // The form keeps the added consent question.
    const third = await pass(database, dataDir, pages.factory);
    expect(third.continued).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    expect(third.submitted).toEqual([]);
    expect(notesOf(database, jobId, FORM_CHANGED_KEPT_NOTE)).toHaveLength(1);
    expect(notesOf(database, jobId, FORM_CHANGED_CLEARED_NOTE)).toHaveLength(0);
    expect(flag.clicked).toBe(false);
    const kept = getBrowserRun(database, run.id)!;
    expect(kept.status).toBe("paused-needs-input");
    expect(kept.pauses).toEqual(expect.arrayContaining([expect.objectContaining({ fieldId: FORM_CHANGED_FIELD, safeguard: true, status: "open" })]));
    expect(answeredContinueBlocker(database, dataDir, kept)).toBe(
      "a continue already found its approved answers off the form, so it is not checked again; start it again with pnpm pipeline:retry --reopen-unsubmitted."
    );

    const loads = pages.state.loads;
    const fourth = await pass(database, dataDir, pages.factory);
    expect(fourth.continued).toEqual([]);
    expect(fourth.submitted).toEqual([]);
    expect(pages.state.loads).toBe(loads);
    expect(notesOf(database, jobId, FORM_CHANGED_KEPT_NOTE)).toHaveLength(1);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  describe("form-changed re-check rules (Track 171, pure)", () => {
    const CREATED = "2026-12-03T05:00:00.000Z";
    const ORACLE_URL = "https://example.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/ExampleCareers/job/1001/apply/section/1";
    const WORKDAY_URL = "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Intern_R1/apply";
    const FAILURE = "Automatic submission failed: 6 answer(s) the approval covered are no longer on the application form, so nothing was clicked. Check the application in your browser, or cancel this run and start it again.";
    const event = (detail: string, createdAt: string, toStatus = "APPLYING") => ({ detail, createdAt, toStatus });
    const heldRun = (overrides: Partial<BrowserRun> = {}) => ({
      applicationUrl: ORACLE_URL,
      decisions: [{ fieldId: "lastName-24", action: "fill" as const, value: "Lovelace", basis: null, reason: "fixture", pause: null }],
      pauses: [] as PauseRecord[],
      createdAt: CREATED,
      status: "awaiting-approval" as const,
      submissionApprovedAt: null,
      updatedAt: "2026-12-05T03:00:00.000Z",
      ...overrides
    });

    it("re-checks a one-page hold once and refuses Workday, several-page, unheld, twice-held, and already-kept runs", () => {
      const held = [event(FAILURE, "2026-12-05T02:13:52.000Z")];
      expect(formChangedRecheckBlocker(heldRun(), held)).toBeNull();
      expect(formChangedRecheckBlocker(heldRun({ applicationUrl: WORKDAY_URL }), held)).toMatch(/^a several-page or Workday run's/);
      const stepped = heldRun({ decisions: [{ fieldId: "step-2::lastName-24", action: "fill", value: "Lovelace", basis: null, reason: "fixture", pause: null }] });
      expect(formChangedRecheckBlocker(stepped, held)).toMatch(/^a several-page or Workday run's/);
      expect(formChangedRecheckBlocker(heldRun(), [])).toBe("no automatic submit was held by the form-changed check, so it stays as it is.");
      // A hold before the run began is another run's.
      expect(formChangedRecheckBlocker(heldRun(), [event(FAILURE, "2026-12-01T00:00:00.000Z")])).toBe("no automatic submit was held by the form-changed check, so it stays as it is.");
      expect(formChangedRecheckBlocker(heldRun(), [...held, event(FAILURE, "2026-12-05T04:00:00.000Z")])).toMatch(
        new RegExp(`^its approved answers were off the form at ${FORM_CHANGED_RECHECK_LIMIT} automatic submit clicks`)
      );
      expect(formChangedRecheckBlocker(heldRun(), [...held, event(FORM_CHANGED_KEPT_NOTE, "2026-12-05T03:00:00.000Z")])).toMatch(/^a continue already found/);
      // A kept note before the newest hold does not count.
      expect(formChangedRecheckBlocker(heldRun(), [event(FORM_CHANGED_KEPT_NOTE, "2026-12-05T01:00:00.000Z"), ...held])).toBeNull();
    });

    const APPROVAL = event(`${AUTO_SUBMIT_EVENT} under the fixture policy.`, "2026-12-05T02:12:00.000Z");
    const HOLD = event(FAILURE, "2026-12-05T02:13:52.000Z");
    const CLEARED = event(FORM_CHANGED_CLEARED_NOTE, "2026-12-05T02:50:00.000Z");

    it("lets the sweep approve again only after each policy approval ended only in a hold a later continue cleared", () => {
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [], [])).toBe(true);
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [APPROVAL, HOLD, CLEARED], [])).toBe(true);
      // No cleared note.
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [APPROVAL, HOLD], [])).toBe(false);
      // Another submit outcome in the window.
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [APPROVAL, HOLD, event(POSSIBLE_SUBMISSION_NOTE, "2026-12-05T02:14:00.000Z"), CLEARED], [])).toBe(false);
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [APPROVAL, HOLD, event("Post-submit evidence saved: fixture.", "2026-12-05T02:14:00.000Z"), CLEARED], [])).toBe(false);
      // A capture in the window.
      const capture = { outcome: "unknown" as const, url: ORACLE_URL, text: "", challenge: null, detail: null, capturedAt: "2026-12-05T02:13:00.000Z" } as Pick<StoredSubmitEvidence, "outcome" | "url" | "text" | "challenge" | "detail" | "capturedAt">;
      expect(formChangedApprovalsNeverSubmitted(heldRun(), [APPROVAL, HOLD, CLEARED], [capture])).toBe(false);
      // Three approvals.
      const later = (minutes: number, detail: string) => event(detail, new Date(Date.parse("2026-12-05T03:00:00.000Z") + minutes * 60_000).toISOString());
      expect(formChangedApprovalsNeverSubmitted(heldRun({ updatedAt: "2026-12-05T05:00:00.000Z" }), [
        APPROVAL, HOLD, CLEARED,
        later(0, APPROVAL.detail), later(1, FAILURE), later(2, FORM_CHANGED_CLEARED_NOTE),
        later(10, APPROVAL.detail), later(11, FAILURE), later(12, FORM_CHANGED_CLEARED_NOTE)
      ], [])).toBe(false);
      // Not back at the submit step, a standing approval, or a Workday run.
      expect(formChangedApprovalsNeverSubmitted(heldRun({ status: "paused-needs-input" }), [APPROVAL, HOLD, CLEARED], [])).toBe(false);
      expect(formChangedApprovalsNeverSubmitted(heldRun({ submissionApprovedAt: "2026-12-05T02:55:00.000Z" }), [APPROVAL, HOLD, CLEARED], [])).toBe(false);
      expect(formChangedApprovalsNeverSubmitted(heldRun({ applicationUrl: WORKDAY_URL }), [APPROVAL, HOLD, CLEARED], [])).toBe(false);
      // Not updated after the hold.
      expect(formChangedApprovalsNeverSubmitted(heldRun({ updatedAt: "2026-12-05T02:13:00.000Z" }), [APPROVAL, HOLD, CLEARED], [])).toBe(false);
    });
  });

  it("logs a failed continue once as the run's stop and does not retry it until the run changes", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);

    const second = await pass(database, dataDir, async () => fakePage({ controls: [] }));
    expect(second.continued).toEqual([]);
    expect(second.stopped).toHaveLength(1);
    expect(second.stopped[0]!.jobId).toBe(jobId);
    expect(second.stopped[0]!.reason.startsWith("The answered run could not be continued: ")).toBe(true);
    const failures = () => listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE));
    expect(failures()).toHaveLength(1);
    const held = getBrowserRun(database, run.id)!;
    expect(held.status).toBe("paused-needs-input");
    expect(answeredContinueBlocker(database, dataDir, held)).toBe("continuing it failed, and it has not changed since.");

    let opened = 0;
    const third = await pass(database, dataDir, async () => {
      opened += 1;
      return fakePage({ controls: [] });
    });
    expect(opened).toBe(0);
    expect(third.continued).toEqual([]);
    expect(failures()).toHaveLength(1);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("tries a continue whose page load ran into a redirect loop again at later passes, up to three failures since the run last changed (Track 186)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);
    let opened = 0;
    const redirectLoop: PageFactory = async () => {
      opened += 1;
      throw new Error("page.goto: net::ERR_TOO_MANY_REDIRECTS at https://boards.greenhouse.io/fixtureboard/jobs/4000001\nCall log:\n  - navigating to \"https://boards.greenhouse.io/fixtureboard/jobs/4000001\", waiting until \"load\"");
    };
    const failures = () => listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE));

    expect(PAGE_OPEN_CONTINUE_ATTEMPTS).toBe(3);
    for (let attempt = 1; attempt <= PAGE_OPEN_CONTINUE_ATTEMPTS; attempt += 1) {
      const report = await pass(database, dataDir, redirectLoop);
      expect(opened).toBe(attempt);
      expect(report.continued).toEqual([]);
      expect(failures()).toHaveLength(attempt);
      const held = getBrowserRun(database, run.id)!;
      expect(held.status).toBe("paused-needs-input");
      expect(answeredContinueBlocker(database, dataDir, held))
        .toBe(attempt < PAGE_OPEN_CONTINUE_ATTEMPTS ? null : "continuing it failed, and it has not changed since.");
    }

    await pass(database, dataDir, redirectLoop);
    expect(opened).toBe(PAGE_OPEN_CONTINUE_ATTEMPTS);
    expect(failures()).toHaveLength(PAGE_OPEN_CONTINUE_ATTEMPTS);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("closes the job when a retried continue finds Greenhouse's closed-job redirect, and never retries it (Track 186)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);
    // The continue that failed before the fix: its page never opened.
    await pass(database, dataDir, async () => {
      throw new Error("page.goto: net::ERR_TOO_MANY_REDIRECTS at https://boards.greenhouse.io/fixtureboard/jobs/4000001");
    });
    expect(answeredContinueBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toBeNull();

    const second = await pass(database, dataDir, async () => {
      throw new PostingClosed(closedJobRedirectReason("https://job-boards.greenhouse.io/fixtureboard?error=true"));
    });
    const mine = <T extends { jobId: string }>(entries: T[] | undefined) => (entries ?? []).filter((entry) => entry.jobId === jobId);
    expect(mine(second.continued)).toEqual([]);
    expect(mine(second.stopped)).toEqual([]);
    const skipped = mine(second.skipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.reasons[0]!.startsWith("Posting closed: The posting's address redirected to job-boards.greenhouse.io's job board with error=true")).toBe(true);
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(getJobPosting(database, jobId)?.status).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);

    let opened = 0;
    await pass(database, dataDir, async () => {
      opened += 1;
      return fakePage({ controls: [] });
    });
    expect(opened).toBe(0);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("a continue that finds Ashby's Job not found page throws PostingClosed and leaves the run as it was (Track 132)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { run } = await answeredWithoutContinue(database, dataDir, flag);

    const continuing = continueBrowserRun(run.id, { database, dataDir, openPage: async () => closedAshbyPage(), voiceDrafter: null, pauseReviewer: null });
    await expect(continuing).rejects.toBeInstanceOf(PostingClosed);
    await expect(continuing).rejects.toThrow(/^The posting page at jobs\.ashbyhq\.com says "The job you requested was not found": the posting looks closed/);
    const after = getBrowserRun(database, run.id)!;
    expect(after.status).toBe("paused-needs-input");
    expect(after.updatedAt).toBe(run.updatedAt);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("closes the job when the answered run's continue finds the posting closed, and never retries it (Track 132)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);

    const second = await pass(database, dataDir, async () => closedAshbyPage());
    const mine = <T extends { jobId: string }>(entries: T[] | undefined) => (entries ?? []).filter((entry) => entry.jobId === jobId);
    expect(mine(second.continued)).toEqual([]);
    expect(mine(second.stopped)).toEqual([]);
    expect(mine(second.started)).toEqual([]);
    const skipped = mine(second.skipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.reasons[0]!.startsWith('Posting closed: The posting page at jobs.ashbyhq.com says "The job you requested was not found"')).toBe(true);
    expect(listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE))).toHaveLength(0);
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(getJobPosting(database, jobId)?.status).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    const newest = listApplicationEvents(database, jobId)
      .slice().sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)).at(-1)!;
    expect(newest.detail!.startsWith('Automatic browser run found the posting closed: The posting page at jobs.ashbyhq.com says "The job you requested was not found"')).toBe(true);
    expect(newest.detail!.endsWith('It is skipped as "Posting closed" and not retried.')).toBe(true);
    expect(refreshApplicationHolds(database, dataDir).filter((hold) => hold.jobId === jobId)).toEqual([]);

    let opened = 0;
    const third = await pass(database, dataDir, async () => {
      opened += 1;
      return closedAshbyPage();
    });
    expect(opened).toBe(0);
    expect(mine(third.continued)).toEqual([]);
    expect(mine(third.started)).toEqual([]);
    const runs = listBrowserRuns(database, jobId);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("cancelled");
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("a continue that finds Lever's 404 page throws PostingClosed and leaves the run as it was (Track 172)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { run } = await answeredWithoutContinue(database, dataDir, flag);

    const continuing = continueBrowserRun(run.id, { database, dataDir, openPage: async () => closedLeverPage(), voiceDrafter: null, pauseReviewer: null });
    await expect(continuing).rejects.toBeInstanceOf(PostingClosed);
    await expect(continuing).rejects.toThrow(/^The posting page at jobs\.lever\.co says "The job posting you're looking for might have closed, or it has been removed": the posting looks closed/);
    const after = getBrowserRun(database, run.id)!;
    expect(after.status).toBe("paused-needs-input");
    expect(after.updatedAt).toBe(run.updatedAt);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("the pass closes the answered run whose continue finds Lever's 404 page as Posting closed, and never retries it (Track 172)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);

    const second = await pass(database, dataDir, async () => closedLeverPage());
    const mine = <T extends { jobId: string }>(entries: T[] | undefined) => (entries ?? []).filter((entry) => entry.jobId === jobId);
    expect(mine(second.continued)).toEqual([]);
    expect(mine(second.stopped)).toEqual([]);
    expect(mine(second.started)).toEqual([]);
    const skipped = mine(second.skipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.reasons[0]!.startsWith(
      'Posting closed: The posting page at jobs.lever.co says "The job posting you\'re looking for might have closed, or it has been removed"')).toBe(true);
    expect(listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE))).toHaveLength(0);
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(getJobPosting(database, jobId)?.status).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    expect(refreshApplicationHolds(database, dataDir).filter((hold) => hold.jobId === jobId)).toEqual([]);

    let opened = 0;
    const third = await pass(database, dataDir, async () => {
      opened += 1;
      return closedLeverPage();
    });
    expect(opened).toBe(0);
    expect(mine(third.continued)).toEqual([]);
    expect(mine(third.started)).toEqual([]);
    const runs = listBrowserRuns(database, jobId);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.status).toBe("cancelled");
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("the pass closes the answered run whose continue finds Eightfold's 'position is not valid' notice as Posting closed (Track 186)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);

    const second = await pass(database, dataDir, async () => closedEightfoldPage());
    const mine = <T extends { jobId: string }>(entries: T[] | undefined) => (entries ?? []).filter((entry) => entry.jobId === jobId);
    expect(mine(second.continued)).toEqual([]);
    expect(mine(second.stopped)).toEqual([]);
    const skipped = mine(second.skipped);
    expect(skipped).toHaveLength(1);
    expect(skipped[0]!.reasons[0]!.startsWith(
      'Posting closed: The posting page at fixture.eightfold.example says "The position Fixture Software Intern is not valid. Please select a different position"')).toBe(true);
    expect(listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE))).toHaveLength(0);
    expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
    expect(getJobPosting(database, jobId)?.status).toBe("READY_FOR_REVIEW");
    expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("leaves an answered run the candidate started for the candidate", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const jobId = seededJob(database, "approved");
    const { run: started } = await startBrowserRun(jobId, "https://boards.greenhouse.io/example/jobs/2", {
      database, dataDir, openPage: async () => fakePage({ controls: UNANSWERED }), voiceDrafter: null
    });
    expect(started.status).toBe("paused-needs-input");
    const open = started.pauses.find((pause) => pause.status === "open" && pause.label === "Favorite color?")!;
    await answerRunPause(started.id, open.fieldId, "Blue", false, { database });
    const answered = getBrowserRun(database, started.id)!;
    expect(answered.pauses.some((pause) => pause.status === "open")).toBe(false);
    expect(answeredContinueBlocker(database, dataDir, answered)).toContain("you started this run yourself");

    const flag = { clicked: false };
    const report = await pass(database, dataDir, formPage(flag));
    expect(report.continued).toEqual([]);
    expect(getBrowserRun(database, started.id)?.status).toBe("paused-needs-input");
    expect(flag.clicked).toBe(false);
    database.close();
  });

  it("lists an answered pipeline-started Workday run for the pass to continue (Track 93)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const { run } = await answeredWithoutContinue(database, dataDir, flag);
    database.prepare("UPDATE browser_runs SET application_url = ? WHERE id = ?")
      .run("https://acme.wd5.myworkdayjobs.com/en-US/External/job/Intern_R1/apply", run.id);
    expect(answeredContinueBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toBeNull();
    expect(answeredHeldRuns(database, dataDir).map((entry) => entry.id)).toEqual([run.id]);
    database.close();
  });

  describe("a passing network error on a Workday page load (Track 185)", () => {
    const WD_URL = "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Intern_R1/apply";
    const NETWORK_WAIT = "did not load in the agent's browser because of a network error (net::ERR_CERT_VERIFIER_CHANGED)";
    const WAIT_PREFIX = "Automatic browser run waiting: ";
    /** Playwright's page-load error as General Motors <run id> logged it on 2026-12-05 (the URL fictional). */
    const GOTO_ERROR = `page.goto: net::ERR_CERT_VERIFIER_CHANGED at ${WD_URL}\nCall log:\n  - navigating to "${WD_URL}", waiting until "load"`;
    const failingPage: PageFactory = async () => { throw new Error(GOTO_ERROR); };

    async function answeredWorkdayRun(database: DatabaseSync, dataDir: string) {
      const { jobId, run } = await answeredWithoutContinue(database, dataDir, { clicked: false });
      database.prepare("UPDATE browser_runs SET application_url = ? WHERE id = ?").run(WD_URL, run.id);
      saveBrowserSession(database, { site: "workday:acme.wd5.myworkdayjobs.com/External", status: "connected", detail: "Signed in.", checkedAt: new Date().toISOString() });
      return { jobId, run: getBrowserRun(database, run.id)! };
    }
    const failures = (database: DatabaseSync, jobId: string) =>
      listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE));
    const waits = (database: DatabaseSync, jobId: string) =>
      listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(WAIT_PREFIX));
    const logFailure = (database: DatabaseSync, jobId: string, reason: string) =>
      logApplicationEvent(database, { jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: ANSWERED_CONTINUE_FAILURE + reason });

    it("waits on the page-load error instead of failing the continue, and the run stays continuable", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await answeredWorkdayRun(database, dataDir);

      const report = await pass(database, dataDir, failingPage);
      const waiting = (report.waiting ?? []).filter((entry) => entry.jobId === jobId);
      expect(waiting).toEqual([expect.objectContaining({ jobId, reason: "site-unavailable", detail: expect.stringContaining(NETWORK_WAIT) })]);
      expect(waiting[0]!.detail).not.toMatch(/https?:|myworkdayjobs/);
      expect(failures(database, jobId)).toHaveLength(0);
      expect(waits(database, jobId)).toHaveLength(1);
      expect(report.stopped.filter((entry) => entry.jobId === jobId)).toEqual([]);
      expect(answeredContinueBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toBeNull();
      database.close();
    });

    it("stops retrying after three such waits in a day", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await answeredWorkdayRun(database, dataDir);
      for (let index = 0; index < 3; index += 1) {
        logApplicationEvent(database, {
          jobId, fromStatus: "APPLYING", toStatus: "APPLYING",
          detail: `${WAIT_PREFIX}Acme's Workday ${NETWORK_WAIT}; the agent waits, and the next pass tries again.`
        });
      }

      await pass(database, dataDir, failingPage);
      const logged = failures(database, jobId);
      expect(logged).toHaveLength(1);
      expect(logged[0]!.detail).toContain("on 4 tries in a day");
      expect(answeredContinueBlocker(database, dataDir, getBrowserRun(database, run.id)!)).toBe("continuing it failed, and it has not changed since.");
      database.close();
    });

    it("tries again a Workday continue that failed only on the page-load error before Track 185, at most three failures", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await answeredWorkdayRun(database, dataDir);
      const legacy = `page.goto: net::ERR_CERT_VERIFIER_CHANGED at ${WD_URL} Call log: - navigating to "${WD_URL}", waiting until "load"`;

      logFailure(database, jobId, legacy);
      expect(answeredContinueBlocker(database, dataDir, run)).toBeNull();
      logFailure(database, jobId, legacy);
      expect(answeredContinueBlocker(database, dataDir, run)).toBeNull();
      logFailure(database, jobId, legacy);
      expect(answeredContinueBlocker(database, dataDir, run)).toBe("continuing it failed, and it has not changed since.");
      database.close();
    });

    it("still refuses a continue that failed on a page-load timeout, or a non-Workday run with the network error", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await answeredWorkdayRun(database, dataDir);
      logFailure(database, jobId, "page.goto: Timeout 30000ms exceeded.");
      expect(answeredContinueBlocker(database, dataDir, run)).toBe("continuing it failed, and it has not changed since.");

      database.close();

      const plainDatabase = disposableDatabase();
      const plainDir = disposableDirectory("internship-agent-continued-data-");
      const plain = await answeredWithoutContinue(plainDatabase, plainDir, { clicked: false });
      logFailure(plainDatabase, plain.jobId, "page.goto: net::ERR_CERT_VERIFIER_CHANGED at https://example.test/apply Call log: - navigating");
      expect(answeredContinueBlocker(plainDatabase, plainDir, plain.run)).toBe("continuing it failed, and it has not changed since.");
      plainDatabase.close();
    });

    it("reads only the listed passing network errors (pure)", () => {
      for (const code of ["ERR_CERT_VERIFIER_CHANGED", "ERR_NETWORK_CHANGED", "ERR_INTERNET_DISCONNECTED", "ERR_NETWORK_IO_SUSPENDED", "ERR_CONNECTION_RESET",
        "ERR_CONNECTION_CLOSED", "ERR_CONNECTION_TIMED_OUT", "ERR_TIMED_OUT", "ERR_NAME_NOT_RESOLVED"]) {
        expect(transientNetworkErrorCode(`page.goto: net::${code} at https://acme.wd5.myworkdayjobs.com/x`)).toBe(`net::${code}`);
        expect(isTransientPageLoadFailure(`page.goto: net::${code} at https://acme.wd5.myworkdayjobs.com/x Call log: …`)).toBe(true);
      }
      for (const code of ["ERR_ABORTED", "ERR_BLOCKED_BY_CLIENT"]) {
        expect(transientNetworkErrorCode(`page.goto: net::${code} at https://acme.wd5.myworkdayjobs.com/x`)).toBeNull();
        expect(isTransientPageLoadFailure(`page.goto: net::${code} at https://acme.wd5.myworkdayjobs.com/x`)).toBe(false);
      }
      const stop = "Acme's Workday did not load in the agent's browser because of a network error (net::ERR_CERT_VERIFIER_CHANGED) on 4 tries in a day; the agent stops retrying.";
      expect(isTransientPageLoadFailure(stop)).toBe(false);
      expect(isTransientPageLoadFailure("page.goto: Timeout 30000ms exceeded.")).toBe(false);
    });

    it("shares one cap with the redirect-loop retry, and a redirect loop is retried off Workday too (Tracks 185 and 186)", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run } = await answeredWorkdayRun(database, dataDir);
      logFailure(database, jobId, `page.goto: net::ERR_CERT_VERIFIER_CHANGED at ${WD_URL} Call log: - navigating`);
      logFailure(database, jobId, `page.goto: net::ERR_TOO_MANY_REDIRECTS at ${WD_URL} Call log: - navigating`);
      expect(answeredContinueBlocker(database, dataDir, run)).toBeNull();
      logFailure(database, jobId, `page.goto: net::ERR_CERT_VERIFIER_CHANGED at ${WD_URL} Call log: - navigating`);
      expect(answeredContinueBlocker(database, dataDir, run)).toBe("continuing it failed, and it has not changed since.");
      database.close();

      const plainDatabase = disposableDatabase();
      const plainDir = disposableDirectory("internship-agent-continued-data-");
      const plain = await answeredWithoutContinue(plainDatabase, plainDir, { clicked: false });
      logFailure(plainDatabase, plain.jobId, "page.goto: net::ERR_TOO_MANY_REDIRECTS at https://example.test/apply Call log: - navigating");
      expect(answeredContinueBlocker(plainDatabase, plainDir, plain.run)).toBeNull();
      logFailure(plainDatabase, plain.jobId, "page.goto: net::ERR_CONNECTION_RESET at https://example.test/apply Call log: - navigating");
      expect(answeredContinueBlocker(plainDatabase, plainDir, plain.run)).toBe("continuing it failed, and it has not changed since.");
      plainDatabase.close();
    });
  });

  it("continues and submits a run whose last open question was a self-identification stop the re-check settled from the saved answer (Track 91, fictional answer)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const chosen = new Map<string, string>();
    const controls: RawControl[] = [
      { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
      { tag: "select", id: "gender", label: "Gender", required: true, options: ["Male", "Female", "Decline To Self Identify"] },
      { tag: "button", label: "Submit application" }
    ];
    const page: PageFactory = async () => ({
      ...fakePage({ controls, submitted: flag }),
      chooseOption: async (field, option) => { chosen.set(field.id, option); }
    });
    const jobId = seededJob(database);
    // The run paused on the self-identification question while the matcher could not settle it (no saved answer yet).
    const first = await pass(database, dataDir, page);
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    expect(run.pauses.filter((pause) => pause.status === "open").map((pause) => [pause.label, pause.sensitive])).toEqual([["Gender", true]]);
    expect(answeredContinueBlocker(database, dataDir, run)).toBe("it still has open questions.");

    saveCandidateFact(database, {
      candidateId: LOCAL_CANDIDATE_ID, key: "eeo_gender", scope: { kind: "global" }, value: "female", source: "user",
      sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-11-28T00:00:00.000Z"
    });
    const rechecked = await recheckPausedRuns(database, { apply: true });
    expect(rechecked.flatMap((result) => result.matches.map((match) => match.kind))).toEqual(["self_identification"]);
    const settled = getBrowserRun(database, run.id)!;
    expect(settled.pauses.some((pause) => pause.status === "open")).toBe(false);
    expect(answeredContinueBlocker(database, dataDir, settled)).toBeNull();

    const second = await pass(database, dataDir, page);
    expect(second.errors).toEqual([]);
    expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
    expect(second.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(chosen.get("gender")).toBe("Female");
    expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
    // The timeline and the approval name the settled question, never the saved answer.
    const details = listApplicationEvents(database, jobId).map((event) => event.detail ?? "");
    expect(details).toContain('Answer to "Gender" settled by your saved voluntary self-identification answer; it no longer waits for you.');
    expect(details.join("\n")).not.toMatch(/\bfemale\b/i);
    database.close();
  });

  describe("a continue whose reopened page shows none of the run's fields (Track 168, fictional answers)", () => {
    /** Greenhouse's page for a closed job (EQT <run id>'s and ParetoHealth <run id>'s run traces of 2026-12-05; board fictional). */
    const GREENHOUSE_CLOSED_TEXT = "The job you are looking for is no longer open.\n\nCurrent openings at Fixture Energy\n\nSearch\nOffice";
    const closedGreenhousePage = (): BrowserPage => ({
      ...fakePage({
        controls: [
          { tag: "input", type: "text", id: "keyword-filter", label: "Search" },
          { tag: "input", type: "text", id: "office-filter", label: "Office" }
        ]
      }),
      bodyText: async () => GREENHOUSE_CLOSED_TEXT
    });
    const MILITARY_SERVICE = "Are you a veteran or active member of the United States Armed Forces?";
    const SERVICE_ID = "4000000008";
    const serviceControls: RawControl[] = [
      { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
      { tag: "select", id: SERVICE_ID, label: MILITARY_SERVICE, required: true, options: ["Yes", "No", "I don't wish to answer"] },
      { tag: "button", label: "Submit application" }
    ];

    /** A pipeline-started run that paused on the military service question, which the re-check then settled from a fictional saved answer. */
    async function settledServiceRun(database: DatabaseSync, dataDir: string, flag: { clicked: boolean }, chosen: Map<string, string>) {
      const page: PageFactory = async () => ({
        ...fakePage({ controls: serviceControls, submitted: flag }),
        chooseOption: async (field, option) => { chosen.set(field.id, option); }
      });
      const jobId = seededJob(database);
      const first = await pass(database, dataDir, page);
      expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
      const run = listBrowserRuns(database, jobId)[0]!;
      expect(run.pauses.filter((pause) => pause.status === "open").map((pause) => [pause.label, pause.sensitive])).toEqual([[MILITARY_SERVICE, true]]);

      saveCandidateFact(database, {
        candidateId: LOCAL_CANDIDATE_ID, key: "eeo_military_service", scope: { kind: "global" }, value: "serving_now", source: "user",
        sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-11-28T00:00:00.000Z"
      });
      const rechecked = await recheckPausedRuns(database, { apply: true });
      expect(rechecked.flatMap((result) => result.matches.map((match) => match.kind))).toEqual(["self_identification"]);
      const settled = getBrowserRun(database, run.id)!;
      expect(settled.pauses.some((pause) => pause.status === "open")).toBe(false);
      expect(settled.pauses.find((pause) => pause.label === MILITARY_SERVICE)).toMatchObject({ status: "answered", answer: null, sensitive: true });
      expect(answeredContinueBlocker(database, dataDir, settled)).toBeNull();
      return { jobId, run: settled, page };
    }

    it("throws PostingClosed on Greenhouse's closed-job page even when a self-identification stop the re-check settled is the run's last question, and leaves the run as it was", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { run } = await settledServiceRun(database, dataDir, flag, new Map());

      const continuing = continueBrowserRun(run.id, { database, dataDir, openPage: async () => closedGreenhousePage(), voiceDrafter: null, pauseReviewer: null });
      await expect(continuing).rejects.toBeInstanceOf(PostingClosed);
      await expect(continuing).rejects.toThrow(/^The posting page at boards\.greenhouse\.io says "The job you are looking for is no longer open": the posting looks closed/);
      const after = getBrowserRun(database, run.id)!;
      expect(after.status).toBe("paused-needs-input");
      expect(after.updatedAt).toBe(run.updatedAt);
      expect(after.pauses.find((pause) => pause.label === MILITARY_SERVICE)).toMatchObject({ status: "answered", answer: null });
      expect(flag.clicked).toBe(false);
      database.close();
    });

    it("the pass closes the answered run as Posting closed instead of holding it again on the settled question", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const { jobId, run } = await settledServiceRun(database, dataDir, flag, new Map());

      const second = await pass(database, dataDir, async () => closedGreenhousePage());
      const mine = <T extends { jobId: string }>(entries: T[] | undefined) => (entries ?? []).filter((entry) => entry.jobId === jobId);
      expect(mine(second.continued)).toEqual([]);
      expect(mine(second.stopped)).toEqual([]);
      expect(mine(second.started)).toEqual([]);
      const skipped = mine(second.skipped);
      expect(skipped).toHaveLength(1);
      expect(skipped[0]!.reasons[0]!.startsWith('Posting closed: The posting page at boards.greenhouse.io says "The job you are looking for is no longer open"')).toBe(true);
      expect(listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(ANSWERED_CONTINUE_FAILURE))).toHaveLength(0);
      expect(getBrowserRun(database, run.id)?.status).toBe("cancelled");
      expect(getJobPosting(database, jobId)?.status).toBe("READY_FOR_REVIEW");
      expect(getDiscoverySkip(database, jobId)?.reason).toBe(QUICK_SKIP_REASONS.closed);
      const details = listApplicationEvents(database, jobId).map((event) => event.detail ?? "");
      expect(details.join("\n")).not.toMatch(/serving_now|serving now/i);
      expect(details).toContain(`Answer to "${MILITARY_SERVICE}" settled by your saved voluntary self-identification answer; it no longer waits for you.`);
      expect(flag.clicked).toBe(false);
      database.close();
    });

    it("continues the settled military service question on the open form with the saved option", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const chosen = new Map<string, string>();
      const { jobId, page } = await settledServiceRun(database, dataDir, flag, chosen);

      const second = await pass(database, dataDir, page);
      expect(second.errors).toEqual([]);
      expect(second.continued).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
      expect(chosen.get(SERVICE_ID)).toBe("Yes");
      const details = listApplicationEvents(database, jobId).map((event) => event.detail ?? "");
      expect(details.join("\n")).not.toMatch(/serving_now|serving now/i);
      database.close();
    });

    it("throws PostingClosed on the closed page for a run that still has an open question, and saves nothing", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const flag = { clicked: false };
      const jobId = seededJob(database);
      const first = await pass(database, dataDir, formPage(flag));
      expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
      const run = listBrowserRuns(database, jobId)[0]!;
      expect(run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.label)).toEqual(["Favorite color?"]);

      const continuing = continueBrowserRun(run.id, { database, dataDir, openPage: async () => closedGreenhousePage(), voiceDrafter: null, pauseReviewer: null });
      await expect(continuing).rejects.toBeInstanceOf(PostingClosed);
      const after = getBrowserRun(database, run.id)!;
      expect(after.status).toBe("paused-needs-input");
      expect(after.updatedAt).toBe(run.updatedAt);
      expect(after.pauses.find((pause) => pause.label === "Favorite color?")?.status).toBe("open");
      expect(flag.clicked).toBe(false);
      database.close();
    });
  });

  describe("a Workday error pause on the CC-305 signature date (Track 136)", () => {
    const WORKDAY_URL = "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Intern_R1/apply";
    const DATE_ERROR_ID = "Self Identify::workday-error::formField-dateSignedOn";
    const SETTLEMENT_REASON = "settled by your standing attestation setting";
    const settledLine = (runId: string) =>
      `Workday CC-305 signature date (formField-dateSignedOn) ${SETTLEMENT_REASON} on run ${runId} (date entry 2). A later continue can enter the current date again.`;

    /** Shaped like a Workday error pause on the CC-305 signature date (synthetic; no saved answer involved). */
    function dateErrorPause(overrides: Partial<PauseRecord> = {}): PauseRecord {
      return {
        fieldId: DATE_ERROR_ID, label: "Date",
        question: "Workday says this field needs an answer: The field Date is required and must have a value.",
        suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false, upload: false, status: "open", answer: null,
        draft: null, fieldKind: "date", ...overrides
      };
    }

    /** An answered pipeline-started run (Track 78 setup) whose Workday walk then stopped on `pause`. */
    async function heldOnPause(database: DatabaseSync, dataDir: string, pause: PauseRecord, workday = true) {
      const flag = { clicked: false };
      const { jobId, run } = await answeredWithoutContinue(database, dataDir, flag);
      if (workday) database.prepare("UPDATE browser_runs SET application_url = ? WHERE id = ?").run(WORKDAY_URL, run.id);
      updateBrowserRun(database, run.id, { pauses: [...run.pauses, pause] });
      return { jobId, run: getBrowserRun(database, run.id)!, index: run.pauses.length, flag };
    }

    const settledLines = (database: DatabaseSync, jobId: string) =>
      listApplicationEvents(database, jobId).flatMap((event) => event.detail?.includes(SETTLEMENT_REASON) ? [event.detail] : []);

    it("settles it under the attestation setting, once per run, so the pass lists the run to continue", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      // Stubbed only after the setup, so the setup pass plans the fake form exactly as in the other tests.
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");
      expect(index).toBe(1);
      expect(answeredContinueBlocker(database, dataDir, run)).toBe("it still has open questions.");
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);

      // The dry run (pnpm questions:recheck) names the question and writes nothing.
      const output: string[] = [];
      expect(await runQuestionsRecheckCommand(["--profile", "demo"], {
        openReadOnly: () => database, closeReadOnly: () => {}, open: () => database, close: () => {},
        dataDir: () => dataDir, acquireLock: (directory) => acquirePipelineLock(directory), log: (line) => output.push(line)
      })).toBe(0);
      expect(output.some((line) => line.endsWith(`: Q${index + 1} signature_date`))).toBe(true);
      expect(output.some((line) => line.startsWith("Signature dates that would be settled by your standing attestation setting: 1"))).toBe(true);
      expect(getBrowserRun(database, run.id)).toEqual(run);
      expect(settledLines(database, jobId)).toEqual([]);

      const applied = (await recheckPausedRuns(database, { apply: true })).find((result) => result.runId === run.id)!;
      expect(applied.signed).toEqual([{ index, fieldId: DATE_ERROR_ID, label: "Date" }]);
      expect(applied.matches).toEqual([]);
      const settled = getBrowserRun(database, run.id)!;
      expect(settled.pauses[index]).toMatchObject({ fieldId: DATE_ERROR_ID, status: "answered", answer: null });
      const lines = settledLines(database, jobId);
      expect(lines).toEqual([settledLine(run.id)]);
      expect(lines[0]).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}/);
      expect(answeredContinueBlocker(database, dataDir, settled)).toBeNull();
      expect(answeredHeldRuns(database, dataDir).map((entry) => entry.id)).toEqual([run.id]);
      database.close();
    });

    it("settles a run settled under Track 136's date entry once more, and only once (Track 143)", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");
      // Track 136's marker, which names no date entry (Samsung <run id>'s run carries it).
      const status = getJobPosting(database, jobId)!.status;
      const track136Line = `Workday CC-305 signature date (formField-dateSignedOn) ${SETTLEMENT_REASON} on run ${run.id}. A later continue can enter the current date again.`;
      logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail: track136Line });

      const applied = await recheckRunPauses(database, run.id, { apply: true });
      expect(applied.signed).toEqual([{ index, fieldId: DATE_ERROR_ID, label: "Date" }]);
      expect(getBrowserRun(database, run.id)!.pauses[index]).toMatchObject({ status: "answered", answer: null });
      expect(settledLines(database, jobId)).toHaveLength(2);
      expect(settledLines(database, jobId)).toEqual(expect.arrayContaining([track136Line, settledLine(run.id)]));

      // A renewed refusal under the same date entry stays open.
      const settled = getBrowserRun(database, run.id)!;
      updateBrowserRun(database, run.id, { pauses: settled.pauses.map((pause, at) => at === index ? dateErrorPause() : pause) });
      expect((await recheckRunPauses(database, run.id, { apply: true })).signed).toEqual([]);
      expect(getBrowserRun(database, run.id)!.pauses[index]?.status).toBe("open");
      expect(settledLines(database, jobId)).toHaveLength(2);
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("rolls back the pause if the date settlement event cannot be written", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");
      database.exec(`
        CREATE TEMP TRIGGER reject_date_settlement BEFORE INSERT ON application_events
        WHEN instr(NEW.detail, '${SETTLEMENT_REASON}') > 0
        BEGIN
          SELECT RAISE(ABORT, 'fixture rejected date settlement');
        END
      `);

      const failed = (await recheckPausedRuns(database, { apply: true })).find((result) => result.runId === run.id)!;
      expect(failed.error).toBeDefined();
      expect(getBrowserRun(database, run.id)).toEqual(run);
      expect(getBrowserRun(database, run.id)!.pauses[index]?.status).toBe("open");
      expect(settledLines(database, jobId)).toEqual([]);
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);

      database.exec("DROP TRIGGER reject_date_settlement");
      const applied = await recheckRunPauses(database, run.id, { apply: true });
      expect(applied.signed).toEqual([{ index, fieldId: DATE_ERROR_ID, label: "Date" }]);
      expect(settledLines(database, jobId)).toEqual([settledLine(run.id)]);
      database.close();
    });

    it("settles the same field independently for two runs on one posting", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");
      const newerCreatedAt = new Date(Date.parse(run.createdAt) + 1).toISOString();
      const newer = saveBrowserRun(database, { ...run, id: randomUUID(), createdAt: newerCreatedAt, updatedAt: newerCreatedAt });

      const expected = [{ index, fieldId: DATE_ERROR_ID, label: "Date" }];
      expect((await recheckRunPauses(database, newer.id, { apply: true })).signed).toEqual(expected);
      expect((await recheckRunPauses(database, run.id, { apply: true })).signed).toEqual(expected);
      expect(settledLines(database, jobId)).toHaveLength(2);
      expect(settledLines(database, jobId)).toEqual(expect.arrayContaining([settledLine(newer.id), settledLine(run.id)]));
      database.close();
    });

    it("leaves a renewed refusal open even when Workday changes the date label", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      const renamedPause = dateErrorPause({
        label: "Date Signed",
        question: "Workday says this field needs an answer: The field Date Signed is required and must have a value."
      });
      const otherDatabase = disposableDatabase();
      const otherDataDir = disposableDirectory("internship-agent-continued-data-");
      const other = await heldOnPause(otherDatabase, otherDataDir, renamedPause);
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");

      expect((await recheckRunPauses(otherDatabase, other.run.id, { apply: false })).signed)
        .toEqual([{ index: other.index, fieldId: DATE_ERROR_ID, label: "Date Signed" }]);
      otherDatabase.close();
      expect((await recheckRunPauses(database, run.id, { apply: true })).signed).toHaveLength(1);
      const settled = getBrowserRun(database, run.id)!;

      updateBrowserRun(database, run.id, { pauses: settled.pauses.map((pause, at) => at === index ? renamedPause : pause) });
      expect((await recheckRunPauses(database, run.id, { apply: true })).signed).toEqual([]);
      expect(getBrowserRun(database, run.id)!.pauses[index]?.status).toBe("open");
      expect(settledLines(database, jobId)).toEqual([settledLine(run.id)]);
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it("keeps a safeguard pause with the same field ID open", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      const safeguard = dateErrorPause({ safeguard: true });
      updateBrowserRun(database, run.id, { pauses: [...run.pauses, safeguard] });
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");

      const applied = await recheckRunPauses(database, run.id, { apply: true });
      expect(applied.signed).toEqual([{ index, fieldId: DATE_ERROR_ID, label: "Date" }]);
      const after = getBrowserRun(database, run.id)!;
      expect(after.pauses[index]).toMatchObject({ status: "answered", answer: null });
      expect(after.pauses[index + 1]).toEqual(safeguard);
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);
      expect(settledLines(database, jobId)).toEqual([settledLine(run.id)]);
      database.close();
    });

    it("leaves it open with the attestation setting off", async () => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause());
      const applied = (await recheckPausedRuns(database, { apply: true })).find((result) => result.runId === run.id)!;
      expect(applied.signed).toEqual([]);
      expect(applied.skipped).toBeGreaterThanOrEqual(1);
      expect(getBrowserRun(database, run.id)!.pauses[index]?.status).toBe("open");
      expect(settledLines(database, jobId)).toEqual([]);
      expect(answeredHeldRuns(database, dataDir)).toEqual([]);
      database.close();
    });

    it.each([
      ["another Workday error", { fieldId: "Self Identify::workday-error::formField-phoneType", label: "Phone Device Type: Select a value.", question: "Phone Device Type: Select a value.", fieldKind: "select" }, true],
      ["the date error with another Workday text", { label: "Date: Select a value.", question: "Date: Select a value." }, true],
      ["a sensitive date error", { sensitive: true }, true],
      ["a safeguard date error", { safeguard: true }, true],
      ["an upload date error", { upload: true }, true],
      ["the planner's own date pause", { fieldId: "Self Identify::formField-dateSignedOn", question: "Date" }, true],
      ["the date error on a non-Workday run", {}, false]
    ] as const)("never settles %s", async (_name, overrides, workday) => {
      stubPolicyEnv();
      const database = disposableDatabase();
      const dataDir = disposableDirectory("internship-agent-continued-data-");
      const { jobId, run, index } = await heldOnPause(database, dataDir, dateErrorPause(overrides as Partial<PauseRecord>), workday);
      vi.stubEnv("INTERNSHIP_AGENT_SIGN_ATTESTATIONS", "1");
      const applied = (await recheckPausedRuns(database, { apply: true })).find((result) => result.runId === run.id)!;
      expect(applied.signed).toEqual([]);
      expect(getBrowserRun(database, run.id)!.pauses[index]?.status).toBe("open");
      expect(settledLines(database, jobId)).toEqual([]);
      database.close();
    });
  });

  it("says who continues the run after a Workday sign-in stop (Track 136)", async () => {
    stubPolicyEnv();
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-continued-data-");
    const flag = { clicked: false };
    const jobId = seededJob(database);
    const first = await pass(database, dataDir, formPage(flag));
    expect(first.started).toEqual([{ jobId, runStatus: "paused-needs-input" }]);
    const run = listBrowserRuns(database, jobId)[0]!;
    const open = run.pauses.filter((pause) => pause.status === "open");
    expect(open.map((pause) => pause.label)).toEqual(["Favorite color?"]);
    const signInStop = async (): Promise<never> => {
      throw new WorkdaySignInRequired("Acme's Workday asks you to sign in. Use Open sign-in on the Workday accounts page.");
    };

    const output: string[] = [];
    expect(await runAnswerCommand(["--run", run.id, "--continue"], { ...answerDeps(database, dataDir, output), continueRun: signInStop })).toBe(1);
    expect(output).toContain("The run did not continue: Acme's Workday asks you to sign in. Use Open sign-in on the Workday accounts page.");
    expect(output).toContain(`The pipeline does not continue it by itself (it still has open questions); after you use Open sign-in on the Workday accounts page, continue it with pnpm run:answer --run ${run.id.slice(0, 8)} --continue.`);

    await answerRunPause(run.id, open[0]!.fieldId, "Blue", false, { database });
    const answered: string[] = [];
    expect(await runAnswerCommand(["--run", run.id, "--continue"], { ...answerDeps(database, dataDir, answered), continueRun: signInStop })).toBe(1);
    vi.stubEnv("INTERNSHIP_AGENT_AUTO_APPLY", undefined);
    const disabled: string[] = [];
    expect(await runAnswerCommand(["--run", run.id, "--continue"], { ...answerDeps(database, dataDir, disabled), continueRun: signInStop })).toBe(1);
    expect(disabled).toContain(`The pipeline does not continue it by itself (auto-apply is off); after you use Open sign-in on the Workday accounts page, continue it with pnpm run:answer --run ${run.id.slice(0, 8)} --continue.`);
    expect(answered).toContain("A later pipeline pass can continue it when the site is signed in or the configured Workday account can sign in.");
    expect([...output, ...answered, ...disabled]).not.toContainEqual(expect.stringMatching(/the next pipeline pass continues/i));
    expect(flag.clicked).toBe(false);
    database.close();
  });
});
