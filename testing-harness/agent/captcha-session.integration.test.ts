import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createDatabase,
  getFitInputVersion,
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
  saveSemanticFit,
  seedDevelopmentData,
  updateBrowserRun
} from "@internship-agent/db";
import { AUTO_SUBMIT_EVENT, type BrowserRun, type PauseRecord } from "@internship-agent/domain";
import {
  isChallengeFrameSource,
  withChallengeHandoff,
  type BrowserPage,
  type CandidateSurface,
  type RawControl,
  type SurfaceInput,
  type VisibleChallenge
} from "@internship-agent/browser";
import {
  advancePipeline,
  CANDIDATE_SOLVED_PREFIX,
  CAPTCHA_ICIMS_BLOCKER,
  CAPTCHA_NO_MAILBOX_BLOCKER,
  CAPTCHA_OTHER_STEP_BLOCKER,
  CAPTCHA_SESSION_ENDED_PREFIX,
  CAPTCHA_SESSION_STARTED,
  CAPTCHA_SMARTRECRUITERS_BLOCKER,
  CAPTCHA_WORKDAY_BLOCKER,
  CaptchaSessionRefused,
  cancelCaptchaSession,
  captchaHoldFor,
  createHandoffController,
  currentCaptchaSession,
  evaluateAndPersistMatch,
  listCaptchaHolds,
  prepareApplication,
  readPipelineLock,
  relayCaptchaInput,
  resetCaptchaSessionForTests,
  savePostSubmitEvidence,
  startCaptchaSession,
  UnavailableModelProvider,
  waitForCaptchaSession,
  type CaptchaSessionOptions,
  type CaptchaSessionView,
  type PageFactory,
  type PipelineSettings
} from "@internship-agent/agent";

import { refreshApplicationHolds } from "../../packages/agent/src/application-holds";
import { dashboardSystemdService } from "../../packages/agent/src/dashboard-schedule";
import type { MailHeader, } from "../../packages/agent/src/mail-outcomes";
import type { MailSession, MailSessionFactory } from "../../packages/agent/src/mail-watch";

/**
 * Track 113: the dashboard's CAPTCHA sessions against disposable SQLite and
 * data directories, with fake pages whose fictional hCaptcha clears only on
 * a relayed press and release inside its box. Lists every held kind with
 * why it can or cannot be solved; a session waits for the pipeline lock,
 * reopens or cancels the held run, hands the CAPTCHA to the candidate,
 * relays only their input (never anything of its own), continues the run,
 * submits under the auto-submit policy, never clicks Submit again, times out
 * or is cancelled leaving the hold as it was, and releases the lock. No
 * browser, no network, no model.
 */

const temporaryDirectories: string[] = [];
const savedManual = process.env.INTERNSHIP_AGENT_MANUAL_ONLY;

beforeEach(() => {
  delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("No network in this suite.");
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetCaptchaSessionForTests();
  if (savedManual === undefined) delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  else process.env.INTERNSHIP_AGENT_MANUAL_ONLY = savedManual;
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function workspace(): { database: DatabaseSync; dataDir: string } {
  return {
    database: createDatabase(join(disposableDirectory("internship-agent-captcha-db-"), "test.sqlite")),
    dataDir: disposableDirectory("internship-agent-captcha-data-")
  };
}

const target = { season: "summer", year: 2027 } as const;
const autoOn: PipelineSettings = { minFit: 0, autoApply: true, target, autoSubmit: { minFit: 80, dailyCap: null } };
const applyOnly: PipelineSettings = { minFit: 0, autoApply: true };

const HCAPTCHA: VisibleChallenge = { kind: "hcaptcha", detail: "an hCaptcha challenge" };
const LEVER_RUN_URL = "https://jobs.lever.co/fixture-robotics/3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c/apply";
/** Lever's apply page after the submit click, shaped like the Track 100 captures (scrubbed, fictional). */
const LEVER_FORM = [
  "Software Engineering Intern", "SUBMIT YOUR APPLICATION", "Resume/CV ✱", "resume-fixture.pdf", "Full name ✱", "Email ✱",
  "SUBMIT APPLICATION", "We may use artificial intelligence (AI) tools to support parts of the hiring process."
].join("\n");
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
/** The fictional CAPTCHA's box on a 1000 x 800 page, and points inside and outside it as fractions of the picture. */
const REGION = { x: 100, y: 100, width: 300, height: 80 };
const INSIDE = { x: 0.25, y: 0.175 };
const OUTSIDE = { x: 0.8, y: 0.9 };

function saveFact(database: DatabaseSync, key: "authorized_to_work" | "requires_sponsorship" | "available_start_date",
  scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded "Northstar Systems" posting, qualified on AI labels with a strong current AI fit (as automatic-retry's suite seeds it). */
function northstar(database: DatabaseSync): string {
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
  saveSemanticFit(database, row.id, getFitInputVersion(database, row.id), {
    score: 86, rating: "STRONG", confidence: "MEDIUM", summary: "Fixture judgment.", strengths: [], gaps: [], unknowns: ["Applicant pool."],
    decisions: [], unknownCount: 1, model: "fixture", evaluatedAt: new Date().toISOString(), version: 2
  });
  return row.id;
}

/** In-memory stand-in for a page: records fills, never touches a browser. */
function fakePage(url = "https://boards.greenhouse.io/example/jobs/2", controls?: RawControl[]): BrowserPage {
  return {
    url: () => url,
    title: async () => "Example",
    collectControls: async () => controls ?? [
      { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
      { tag: "button", label: "Submit application" }
    ],
    bodyText: async () => "Please fix the errors below.",
    fillField: async () => {},
    chooseOption: async () => {},
    setChecked: async () => {},
    uploadFile: async () => {},
    clickSubmit: async () => {},
    screenshot: async () => {},
    close: async () => {}
  };
}

function pass(database: DatabaseSync, dataDir: string, settings: PipelineSettings, openPage: PageFactory) {
  return advancePipeline({
    database, dataDir, settings, openPage, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }),
    fitProvider: new UnavailableModelProvider(), labelProvider: new UnavailableModelProvider(), submitWait: { timeoutMs: 50, pollMs: 5 },
    securityCodeMailbox: null
  });
}

const details = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId).map((event) => event.detail ?? "");
const statusOf = (database: DatabaseSync, jobId: string) =>
  (database.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as { status: string }).status;
const storedActiveHolds = (database: DatabaseSync, jobId: string) =>
  database.prepare("SELECT run_id AS runId, reason FROM application_holds WHERE job_id = ? AND active = 1").all(jobId);

/** K2: the pipeline's automatic run met the fictional hCaptcha before the fill and paused on it (on the form). */
async function onFormHold(database: DatabaseSync, dataDir: string): Promise<{ jobId: string; run: BrowserRun }> {
  const jobId = northstar(database);
  const report = await pass(database, dataDir, autoOn, async () => ({ ...fakePage(), visibleChallenge: async () => HCAPTCHA }));
  expect(report.started).toHaveLength(1);
  const run = listBrowserRuns(database, jobId)[0]!;
  expect(run.status).toBe("paused-needs-input");
  expect(run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId)).toEqual(["site-challenge"]);
  refreshApplicationHolds(database, dataDir);
  return { jobId, run };
}

/** K1: the pipeline's run on a Lever posting, approved and failed with Lever's hCaptcha after the click (Track 100's shape). */
async function afterSubmitHold(database: DatabaseSync, dataDir: string): Promise<{ jobId: string; run: BrowserRun }> {
  const jobId = northstar(database);
  database.prepare("UPDATE jobs SET external_application_url = ? WHERE id = ?").run(LEVER_RUN_URL, jobId);
  const report = await pass(database, dataDir, applyOnly, async () => fakePage(LEVER_RUN_URL));
  expect(report.started).toEqual([{ jobId, runStatus: "awaiting-approval" }]);
  const started = listBrowserRuns(database, jobId)[0]!;
  expect(started.applicationUrl).toBe(LEVER_RUN_URL);
  const run = updateBrowserRun(database, started.id, { status: "failed", submissionApprovedAt: new Date(Date.now() - 60_000).toISOString() });
  await savePostSubmitEvidence({
    database, dataDir, run, page: fakePage(LEVER_RUN_URL),
    evidence: { outcome: "challenged", url: LEVER_RUN_URL, bodyText: LEVER_FORM, detail: null, challenge: HCAPTCHA.detail, alertText: "", invalidFields: [] }
  });
  refreshApplicationHolds(database, dataDir);
  expect(storedActiveHolds(database, jobId)).toEqual([{ runId: run.id, reason: "manual-challenge" }]);
  return { jobId, run };
}

type FakeMessage = Omit<MailHeader, "uid" | "messageId" | "bulk"> & { body: string };

/** An in-memory read-only mailbox (no IMAP, no Gmail). */
function fakeMailbox(messages: FakeMessage[]): { connect: MailSessionFactory; connects: () => number } {
  let connects = 0;
  const stored = messages.map(({ body, ...header }, index) => ({
    header: { ...header, uid: index + 1, messageId: `<receipt-${index + 1}@example.test>`, bulk: false } satisfies MailHeader, body
  }));
  const connect: MailSessionFactory = async () => {
    connects += 1;
    let close: () => void = () => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    const session: MailSession = {
      uidValidity: "1",
      uidNext: stored.length + 1,
      uidsAfter: async (after, filter) => stored
        .filter(({ header }) => header.uid > after && (!filter?.since || header.receivedAt.getTime() >= filter.since.getTime()))
        .map(({ header }) => header.uid),
      headers: async (uids) => stored.filter(({ header }) => uids.includes(header.uid)).map(({ header }) => header),
      bodyText: async (uid, maxBytes) => (stored.find(({ header }) => header.uid === uid)?.body ?? "").slice(0, maxBytes),
      onNewMail: () => {},
      closed,
      close: async () => { close(); }
    };
    return session;
  };
  return { connect, connects: () => connects };
}

/**
 * The pages a session opens: a fictional hCaptcha shown before the fill or after the agent's submit click, which
 * clears only when a relayed press and release both land in its box; with confirmOnSolve, a solve after the click
 * sends the form (as Lever's own script does once hCaptcha returns a token).
 */
type Scene = {
  challenge: "before" | "after-click" | "none";
  confirmOnSolve: boolean;
  solved: boolean;
  clicks: number;
  submitted: boolean;
  pages: number;
  dispatched: SurfaceInput[];
};

function scene(challenge: Scene["challenge"], confirmOnSolve = true): Scene {
  return { challenge, confirmOnSolve, solved: false, clicks: 0, submitted: false, pages: 0, dispatched: [] };
}

function scenePages(state: Scene, url = "https://boards.greenhouse.io/example/jobs/2"): PageFactory {
  return async () => {
    state.pages += 1;
    let shown = state.challenge === "before" && !state.solved;
    let pressedInside = false;
    const surface: CandidateSurface = {
      startFrames: async (onFrame) => { onFrame({ jpeg: JPEG, width: 1000, height: 800 }); },
      stopFrames: async () => {},
      dispatch: async (input) => {
        state.dispatched.push(input);
        if (input.kind !== "mouse") return;
        const inside = input.x >= REGION.x && input.x <= REGION.x + REGION.width && input.y >= REGION.y && input.y <= REGION.y + REGION.height;
        if (input.type === "mousePressed") pressedInside = inside;
        if (input.type === "mouseReleased" && inside && pressedInside && shown) {
          state.solved = true;
          shown = false;
          if (state.clicks > 0 && state.confirmOnSolve) state.submitted = true;
        }
      },
      challengeRegions: async () => (shown ? [REGION] : []),
      close: async () => {}
    };
    return {
      ...fakePage(url),
      bodyText: async () => (state.submitted ? "Thank you! Your application was received." : "Please fix the errors below."),
      clickSubmit: async () => {
        state.clicks += 1;
        if (state.challenge === "after-click" && !state.solved) shown = true;
        else state.submitted = true;
      },
      visibleChallenge: async () => (shown ? HCAPTCHA : null),
      candidateSurface: async () => surface
    };
  };
}

function sessionOptions(database: DatabaseSync, dataDir: string, openPage: PageFactory, extra: Partial<CaptchaSessionOptions> = {}): CaptchaSessionOptions {
  return {
    database, dataDir, settings: autoOn, receiptMailbox: fakeMailbox([]).connect, openPage, renderPdf: async () => ({ pages: 1 }),
    voiceDrafter: null, pauseReviewer: null, greenhouseEmbeds: null, securityCodeMailbox: null, applicationRecord: null,
    submitWait: { timeoutMs: 100, pollMs: 5, afterCandidateTurnMs: 300 }, env: { HEADLESS: "1" },
    timing: { pollMs: 5, clearedReads: 2, lockPollMs: 10, idleMs: 10_000 },
    ...extra
  };
}

async function until<T>(read: () => T | null | undefined | false, label: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const inPhase = (phase: CaptchaSessionView["phase"]) => () => {
  const view = currentCaptchaSession();
  return view?.phase === phase ? view : null;
};

const press = (point: { x: number; y: number }) => ({ type: "pointer" as const, action: "down" as const, ...point });
const release = (point: { x: number; y: number }) => ({ type: "pointer" as const, action: "up" as const, ...point });

/** A synthetic posting (no verified package); an applying one was started by the pipeline. */
function syntheticJob(database: DatabaseSync, company: string, url: string, status = "APPLYING"): string {
  const applying = status === "APPLYING";
  const { jobId } = persistNormalizedPosting(database, {
    companyName: company, title: "Software Engineering Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: url, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `captcha-${randomUUID()}`,
    normalizedText: "Software Engineering Intern\nFixture posting for the CAPTCHAs tab.", locations: [], compensation: null,
    requirements: [], technologies: [], constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  if (applying) logApplicationEvent(database, { jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "APPLYING", detail: "Browser run started automatically from the verified package; your approval is required before submission." });
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(status, jobId);
  return jobId;
}

function syntheticRun(database: DatabaseSync, jobId: string, url: string, input: { status: BrowserRun["status"]; pauses?: PauseRecord[]; approvedAt?: string | null; updatedAt: string }): BrowserRun {
  const packageId = randomUUID();
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)").run(packageId, jobId, input.updatedAt, "{}");
  const run = saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: url, status: input.status, packageId, variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "lever", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true, decisions: [], pauses: input.pauses ?? [],
    submittedAnswers: null, confirmationText: null, submissionApprovedAt: input.approvedAt ?? null, createdAt: input.updatedAt, updatedAt: input.updatedAt
  });
  database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(input.updatedAt, run.id);
  return { ...run, updatedAt: input.updatedAt };
}

function challengeQuestionPause(): PauseRecord {
  return {
    fieldId: "site-challenge", label: "Visible CAPTCHA challenge",
    question: "The application shows an hCaptcha challenge. The agent never solves CAPTCHAs or site checks, so this is the only step left for you: finish this application yourself in your browser.",
    suggestedKey: null, suggestedScope: null, safeguard: true, sensitive: false, upload: false, status: "open", answer: null, draft: null
  };
}

/** A READY_FOR_REVIEW posting with Northstar's verified package and one automatic stop event at `at`. */
function stoppedJob(database: DatabaseSync, northstarId: string, company: string, url: string, detail: string, at: string): string {
  const jobId = syntheticJob(database, company, url, "READY_FOR_REVIEW");
  database.prepare(`INSERT INTO application_packages (id, job_id, created_at, package_json, verification_json, blocked)
    SELECT ?, ?, created_at, package_json, verification_json, blocked FROM application_packages WHERE job_id = ? AND superseded_at IS NULL`)
    .run(randomUUID(), jobId, northstarId);
  logApplicationEvent(database, { jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail });
  database.prepare("UPDATE application_events SET created_at = ? WHERE job_id = ? AND detail = ?").run(at, jobId, detail);
  return jobId;
}

describe("listCaptchaHolds", () => {
  it("lists every held kind newest first with its detail, and says why each one cannot be solved here", async () => {
    const { database, dataDir } = workspace();
    const northstarId = northstar(database);
    prepareApplication(northstarId, { database });

    // K1 on Lever (Track 100's evidence), oldest.
    const k1Job = syntheticJob(database, "Fixture Robotics", LEVER_RUN_URL);
    const k1 = syntheticRun(database, k1Job, LEVER_RUN_URL, { status: "failed", approvedAt: "2026-11-30T09:59:00.000Z", updatedAt: "2026-11-30T10:00:00.000Z" });
    await savePostSubmitEvidence({
      database, dataDir, run: k1, page: fakePage(LEVER_RUN_URL), now: new Date("2026-11-30T10:00:00.000Z"),
      evidence: { outcome: "challenged", url: LEVER_RUN_URL, bodyText: LEVER_FORM, detail: null, challenge: HCAPTCHA.detail, alertText: "", invalidFields: [] }
    });
    // K2 with only the CAPTCHA open, and K2 with a question besides it.
    const k2Job = syntheticJob(database, "Fixture Optics", "https://boards.greenhouse.io/fixtureoptics/jobs/1");
    syntheticRun(database, k2Job, "https://boards.greenhouse.io/fixtureoptics/jobs/1", { status: "paused-needs-input", pauses: [challengeQuestionPause()], updatedAt: "2026-11-30T11:00:00.000Z" });
    const k2QuestionJob = syntheticJob(database, "Fixture Optics Two", "https://boards.greenhouse.io/fixtureoptics/jobs/2");
    syntheticRun(database, k2QuestionJob, "https://boards.greenhouse.io/fixtureoptics/jobs/2", {
      status: "paused-needs-input", updatedAt: "2026-11-30T12:00:00.000Z",
      pauses: [challengeQuestionPause(), { ...challengeQuestionPause(), fieldId: "q7", label: "Fixture favourite color?", question: "Fixture favourite color?", safeguard: false }]
    });
    // A possible submission (failed after an approved click, nothing showing it was not sent) is not a CAPTCHA hold.
    const possibleJob = syntheticJob(database, "Fixture Maybe", "https://boards.greenhouse.io/fixturemaybe/jobs/1");
    syntheticRun(database, possibleJob, "https://boards.greenhouse.io/fixturemaybe/jobs/1", { status: "failed", approvedAt: "2026-11-30T12:30:00.000Z", updatedAt: "2026-11-30T12:31:00.000Z" });
    // K3 (a DataDome page instead of the application) on SmartRecruiters, an Oracle email-step CAPTCHA, and K4 accounts.
    const srJob = stoppedJob(database, northstarId, "Fixture Grid", "https://jobs.smartrecruiters.com/FixtureGrid/744000000000001-intern",
      "Automatic browser run needs you: The application page at jobs.smartrecruiters.com showed a DataDome CAPTCHA page; the agent never solves CAPTCHAs, so start this application yourself.",
      "2026-11-30T13:00:00.000Z");
    const oracleJob = stoppedJob(database, northstarId, "Fixture Oracle", "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001",
      "Automatic browser run needs you: Oracle Cloud HCM at fixture.fa.ocs.oraclecloud.com shows a CAPTCHA on its email step; the agent never solves CAPTCHAs, so nothing was typed. Apply in your own browser.",
      "2026-11-30T14:00:00.000Z");
    const icimsJob = stoppedJob(database, northstarId, "Fixture Careers", "https://careers-fixture.icims.com/jobs/9001/job",
      "Automatic browser run waiting: iCIMS careers-fixture.icims.com: iCIMS shows a CAPTCHA on its account step; the agent never solves CAPTCHAs.",
      "2026-11-30T15:00:00.000Z");
    const workdayJob = stoppedJob(database, northstarId, "Fixture Tools", "https://fixture.wd5.myworkdayjobs.com/en-US/External/job/Fixture-City/Intern_R-1",
      "Automatic browser run waiting: Workday fixture.wd5.myworkdayjobs.com: Workday shows a CAPTCHA on its sign-in step; the agent never solves CAPTCHAs.",
      "2026-11-30T16:00:00.000Z");

    const holds = listCaptchaHolds(database, dataDir, { settings: autoOn, receiptMailbox: false });
    expect(holds.map((hold) => hold.jobId)).toEqual([workdayJob, icimsJob, oracleJob, srJob, k2QuestionJob, k2Job, k1Job]);
    const byJob = new Map(holds.map((hold) => [hold.jobId, hold]));
    expect(byJob.get(k1Job)).toMatchObject({ kind: "after-submit", runId: k1.id, challenge: "an hCaptcha challenge", site: "jobs.lever.co", solvable: false, blocker: CAPTCHA_NO_MAILBOX_BLOCKER });
    expect(byJob.get(k2Job)).toMatchObject({ kind: "on-form", challenge: "an hCaptcha challenge", company: "Fixture Optics", site: "boards.greenhouse.io" });
    expect(byJob.get(k2QuestionJob)).toMatchObject({
      kind: "on-form", solvable: false, blocker: "It also waits for your answers to 1 question(s); answer them in the Answer inbox first."
    });
    expect(byJob.get(srJob)).toMatchObject({ kind: "page", challenge: "a DataDome CAPTCHA page", solvable: false, blocker: CAPTCHA_SMARTRECRUITERS_BLOCKER });
    expect(byJob.get(oracleJob)).toMatchObject({ kind: "page", solvable: false, blocker: CAPTCHA_OTHER_STEP_BLOCKER });
    expect(byJob.get(icimsJob)).toMatchObject({ kind: "account", challenge: "iCIMS's CAPTCHA on its account step", solvable: false, blocker: CAPTCHA_ICIMS_BLOCKER });
    expect(byJob.get(workdayJob)).toMatchObject({ kind: "account", challenge: "Workday's CAPTCHA on its account step", solvable: false, blocker: CAPTCHA_WORKDAY_BLOCKER });
    expect(byJob.has(possibleJob)).toBe(false);
    // With the receipt mailbox the K1 hold's next blocker is its unverified synthetic package, not the mailbox.
    expect(captchaHoldFor(database, dataDir, k1Job, { settings: autoOn, receiptMailbox: true })?.blocker).toBe("Its application package is not verified.");
    expect(captchaHoldFor(database, dataDir, possibleJob, { settings: autoOn, receiptMailbox: true })).toBeNull();
    database.close();
  });

  it("lists a CAPTCHA page in place of the application as solvable, and the global switches block it", async () => {
    const { database, dataDir } = workspace();
    const jobId = northstar(database);
    const report = await pass(database, dataDir, applyOnly, async () => ({
      ...fakePage("https://boards.greenhouse.io/example/jobs/2", []), visibleChallenge: async () => ({ kind: "challenge-page" as const, detail: "a DataDome CAPTCHA page" })
    }));
    expect(report.stopped).toHaveLength(1);
    expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");
    const hold = captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: false });
    expect(hold).toMatchObject({ kind: "page", challenge: "a DataDome CAPTCHA page", solvable: true, blocker: null, runId: null });
    expect(captchaHoldFor(database, dataDir, jobId, { settings: { ...autoOn, autoApply: false } })?.blocker)
      .toBe("Auto-apply is off (INTERNSHIP_AGENT_AUTO_APPLY), so the agent does not start runs.");
    process.env.INTERNSHIP_AGENT_MANUAL_ONLY = "1";
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn })?.blocker).toBe("Manual checklist mode is on; nothing runs automatically.");
    database.close();
  });
});

describe("a CAPTCHA session", () => {
  it("on the form: waits for the candidate, relays only their input, continues, and submits under the policy", async () => {
    const { database, dataDir } = workspace();
    const { jobId, run: held } = await onFormHold(database, dataDir);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: false })).toMatchObject({ kind: "on-form", solvable: true });
    const state = scene("before");
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state)));
    expect(() => startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state)))).toThrow("A CAPTCHA session is already open; finish or cancel it first.");

    const challenge = await until(inPhase("challenge"), "the challenge");
    expect(challenge).toMatchObject({ challenge: "an hCaptcha challenge", afterSubmitClick: false, keyboard: false });
    expect(challenge.message).toBe("Solve the CAPTCHA below. Only your clicks reach the page; the agent waits. Clicks outside the CAPTCHA are not sent.");
    expect(readPipelineLock(dataDir)?.pid).toBe(process.pid);
    // The held run was cancelled (never clicked) so a fresh run could start.
    expect(listBrowserRuns(database, jobId).find((entry) => entry.id === held.id)?.status).toBe("cancelled");
    // Nothing reaches the page on its own while the candidate has it.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(state.dispatched).toEqual([]);

    expect(await relayCaptchaInput(randomUUID(), [press(INSIDE)])).toBeNull();
    expect(await relayCaptchaInput(started.id, [press(OUTSIDE)])).toEqual({ accepted: 0, refused: [{ index: 0, reason: "outside the CAPTCHA" }] });
    expect(await relayCaptchaInput(started.id, [{ type: "key", action: "down", key: "Enter" }]))
      .toEqual({ accepted: 0, refused: [{ index: 0, reason: "typing is not relayed for this CAPTCHA" }] });
    expect(await relayCaptchaInput(started.id, [release(INSIDE)])).toEqual({ accepted: 0, refused: [{ index: 0, reason: "no press to release" }] });
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });

    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome).toEqual({ result: "submitted", text: "Submitted; the site confirmed it." });
    expect(done.phase).toBe("finished");
    expect(state.dispatched).toEqual([
      { kind: "mouse", type: "mousePressed", x: 250, y: 140, buttons: 1 },
      { kind: "mouse", type: "mouseReleased", x: 250, y: 140, buttons: 0 }
    ]);
    expect(state.clicks).toBe(1);
    expect(statusOf(database, jobId)).toBe("SUBMITTED");
    const timeline = details(database, jobId);
    expect(timeline).toContain(CAPTCHA_SESSION_STARTED);
    expect(timeline).toContain(`${CANDIDATE_SOLVED_PREFIX} (an hCaptcha challenge).`);
    expect(timeline.some((detail) => detail.startsWith(AUTO_SUBMIT_EVENT))).toBe(true);
    expect(timeline.at(-1)).toBe(`${CAPTCHA_SESSION_ENDED_PREFIX}Submitted; the site confirmed it.`);
    expect(readPipelineLock(dataDir)).toBeNull();
    expect(await relayCaptchaInput(started.id, [press(INSIDE)])).toBeNull();
    database.close();
  });

  it("after the submit click: reopens with a fresh receipt check, never clicks Submit again, and reads the site's answer", async () => {
    const { database, dataDir } = workspace();
    const { jobId, run: held } = await afterSubmitHold(database, dataDir);
    const mailbox = fakeMailbox([]);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: true })).toMatchObject({ kind: "after-submit", solvable: true });
    const state = scene("after-click");
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state, LEVER_RUN_URL), { receiptMailbox: mailbox.connect }));

    const challenge = await until(inPhase("challenge"), "the challenge after the click");
    expect(challenge.afterSubmitClick).toBe(true);
    expect(state.clicks).toBe(1);
    expect(mailbox.connects()).toBe(1);
    expect(listBrowserRuns(database, jobId).find((entry) => entry.id === held.id)?.status).toBe("cancelled");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });

    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("submitted");
    expect(state.clicks).toBe(1);
    expect(statusOf(database, jobId)).toBe("SUBMITTED");
    expect(details(database, jobId)).toContain(`${CANDIDATE_SOLVED_PREFIX} (an hCaptcha challenge).`);
    database.close();
  });

  it("after the submit click: a receipt found by the fresh check records the application as submitted and opens no browser", async () => {
    const { database, dataDir } = workspace();
    const { jobId, run } = await afterSubmitHold(database, dataDir);
    const { title } = database.prepare("SELECT title FROM jobs WHERE id = ?").get(jobId) as { title: string };
    const mailbox = fakeMailbox([{
      fromAddress: "no-reply@hire.lever.co", fromName: "Northstar Systems", subject: "Thank you for applying to Northstar Systems",
      receivedAt: new Date(Date.parse(run.submissionApprovedAt!) + 1_000),
      body: `We have received your application for the ${title} role at Northstar Systems and will review it right away.`
    }]);
    const neverOpen: PageFactory = async () => { throw new Error("must not open a browser"); };
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, neverOpen, { receiptMailbox: mailbox.connect }));
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome).toEqual({ result: "refused", text: "A receipt shows this application was already submitted; it is recorded as submitted." });
    expect(statusOf(database, jobId)).toBe("SUBMITTED");
    expect(readPipelineLock(dataDir)).toBeNull();
    database.close();
  });

  it("never submits twice: a cleared CAPTCHA with no answer from the site ends unconfirmed, held as a possible submission", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await onFormHold(database, dataDir);
    const state = scene("after-click", false);
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state)));
    await until(inPhase("challenge"), "the challenge after the click");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    const watching = await until(inPhase("watching"), "the watching phase");
    expect(watching.message).toMatch(/will not click Submit again/);
    const done = await waitForCaptchaSession(started.id);
    expect(["failed", "possible-submission"]).toContain(done.outcome?.result);
    expect(state.clicks).toBe(1);
    const runs = listBrowserRuns(database, jobId);
    expect(runs[0]!.status).toBe("failed");
    expect(statusOf(database, jobId)).not.toBe("SUBMITTED");
    expect(storedActiveHolds(database, jobId)).toEqual([{ runId: runs[0]!.id, reason: "possible-submission" }]);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: true })).toBeNull();
    database.close();
  });

  it("in the watching phase relays the candidate's own click on the form, which restarts the wait, while the agent clicks once", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await onFormHold(database, dataDir);
    const state = scene("after-click", false);
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state), {
      submitWait: { timeoutMs: 100, pollMs: 5, afterCandidateTurnMs: 2_000 }
    }));
    await until(inPhase("challenge"), "the challenge after the click");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    await until(inPhase("watching"), "the watching phase");
    // Outside the CAPTCHA's old box: in the watching phase the whole page is the candidate's.
    expect(await relayCaptchaInput(started.id, [press(OUTSIDE), release(OUTSIDE)])).toEqual({ accepted: 2, refused: [] });
    state.submitted = true;
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("submitted");
    expect(state.clicks).toBe(1);
    expect(state.dispatched.map((input) => (input.kind === "mouse" ? input.type : input.kind))).toEqual(["mousePressed", "mouseReleased", "mousePressed", "mouseReleased"]);
    database.close();
  });

  it("times out without input and leaves the hold as it was", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await onFormHold(database, dataDir);
    const state = scene("before");
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state), {
      timing: { pollMs: 5, clearedReads: 2, lockPollMs: 10, idleMs: 150 }
    }));
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("timed-out");
    expect(done.outcome?.text).toMatch(/the application is held as before\.$/);
    expect(state.dispatched).toEqual([]);
    expect(state.clicks).toBe(0);
    const fresh = listBrowserRuns(database, jobId)[0]!;
    expect(fresh.status).toBe("paused-needs-input");
    expect(fresh.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId)).toEqual(["site-challenge"]);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: false })).toMatchObject({ kind: "on-form", runId: fresh.id, solvable: true });
    expect(details(database, jobId).some((detail) => detail.startsWith(CANDIDATE_SOLVED_PREFIX))).toBe(false);
    expect(readPipelineLock(dataDir)).toBeNull();
    database.close();
  });

  it("is cancelled during the turn and leaves the hold as it was", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await onFormHold(database, dataDir);
    const state = scene("before");
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state)));
    await until(inPhase("challenge"), "the challenge");
    expect(cancelCaptchaSession(randomUUID())).toBe(false);
    expect(cancelCaptchaSession(started.id)).toBe(true);
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("cancelled");
    expect(state.dispatched).toEqual([]);
    const fresh = listBrowserRuns(database, jobId)[0]!;
    expect(fresh.status).toBe("paused-needs-input");
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: false })).toMatchObject({ kind: "on-form", runId: fresh.id });
    expect(readPipelineLock(dataDir)).toBeNull();
    database.close();
  });

  it("waits for the pipeline lock, changes nothing when cancelled there, and proceeds once the lock is free", async () => {
    const { database, dataDir } = workspace();
    const { jobId, run } = await onFormHold(database, dataDir);
    const lockFile = join(dataDir, "pipeline.lock");
    writeFileSync(lockFile, JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }));
    const events = listApplicationEvents(database, jobId).length;

    const first = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(scene("before"))));
    expect(first.phase).toBe("waiting-for-lock");
    expect(first.message).toBe("A pipeline pass is using the agent's browser; the session starts when it finishes.");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(currentCaptchaSession()?.phase).toBe("waiting-for-lock");
    expect(cancelCaptchaSession(first.id)).toBe(true);
    expect((await waitForCaptchaSession(first.id)).outcome?.result).toBe("cancelled");
    expect(listApplicationEvents(database, jobId)).toHaveLength(events);
    expect(listBrowserRuns(database, jobId).map((entry) => [entry.id, entry.status])).toEqual([[run.id, "paused-needs-input"]]);
    expect(readPipelineLock(dataDir)?.pid).toBe(process.ppid);

    const state = scene("before");
    const second = startCaptchaSession(jobId, sessionOptions(database, dataDir, scenePages(state)));
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(currentCaptchaSession()?.phase).toBe("waiting-for-lock");
    rmSync(lockFile);
    await until(inPhase("challenge"), "the challenge once the lock is free");
    expect(readPipelineLock(dataDir)?.pid).toBe(process.pid);
    expect(cancelCaptchaSession(second.id)).toBe(true);
    await waitForCaptchaSession(second.id);
    expect(readPipelineLock(dataDir)).toBeNull();
    database.close();
  });

  it("refuses without a display for the browser, and for an application no CAPTCHA holds", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await onFormHold(database, dataDir);
    if (process.platform === "linux") {
      expect(() => startCaptchaSession(jobId, { database, dataDir, settings: autoOn, receiptMailbox: null, env: {} }))
        .toThrow("The dashboard service has no display for the agent's browser. Reinstall it with pnpm dashboard:schedule install --origin <tailnet host> (it then runs on an Xvfb virtual screen) and restart it.");
    }
    expect(() => startCaptchaSession(randomUUID(), sessionOptions(database, dataDir, scenePages(scene("none")))))
      .toThrow(CaptchaSessionRefused);
    expect(currentCaptchaSession()).toBeNull();
    database.close();
  });
});

describe("the handoff controller and page wrapper", () => {
  it("refuses input while the agent has the page and before a picture exists", async () => {
    const controller = createHandoffController({ pollMs: 5 });
    expect(await controller.relay([press(INSIDE)])).toEqual({ accepted: 0, refused: [{ index: 0, reason: "the agent has the page now" }] });
    expect(controller.phase()).toBe("running");
  });

  it("counts a widget whose token control holds a value as solved, while the unwrapped page still reports it", async () => {
    const dispatched: SurfaceInput[] = [];
    let token = false;
    let pressed = false;
    const turnstile: VisibleChallenge = { kind: "turnstile", detail: "a Cloudflare Turnstile challenge" };
    const surface: CandidateSurface = {
      startFrames: async (onFrame) => { onFrame({ jpeg: JPEG, width: 1000, height: 800 }); },
      stopFrames: async () => {},
      dispatch: async (input) => {
        dispatched.push(input);
        if (input.kind === "mouse" && input.type === "mousePressed") pressed = true;
        if (input.kind === "mouse" && input.type === "mouseReleased" && pressed) token = true;
      },
      challengeRegions: async () => [REGION],
      close: async () => {}
    };
    const widgetPage = (): BrowserPage => ({
      ...fakePage(), visibleChallenge: async () => turnstile, captchaTokenPresent: async () => token, candidateSurface: async () => surface
    });
    const controller = createHandoffController({ pollMs: 5 });
    const page = withChallengeHandoff(widgetPage(), controller);
    const read = page.visibleChallenge!();
    await until(() => controller.phase() === "challenge", "the widget's turn");
    expect(await controller.relay([press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    expect(await read).toBeNull();
    expect(controller.turns()).toBe(1);
    expect(dispatched).toHaveLength(2);
    // No session: the same page with its token filled still reports the widget (unchanged behaviour).
    expect(await widgetPage().visibleChallenge!()).toEqual(turnstile);
    // A page without a candidate surface is left as it is.
    const plain = { ...fakePage(), visibleChallenge: async () => turnstile };
    const wrapped = withChallengeHandoff(plain, controller);
    expect(wrapped.candidateTurns).toBeUndefined();
    expect(await wrapped.visibleChallenge!()).toEqual(turnstile);
  });

  it("names the same challenge frames findVisibleChallengeIn reads", () => {
    expect(isChallengeFrameSource("https://www.google.com/recaptcha/api2/anchor?ar=1&k=fixture&size=normal")).toBe(true);
    expect(isChallengeFrameSource("https://www.google.com/recaptcha/enterprise/anchor?k=fixture&size=invisible")).toBe(false);
    expect(isChallengeFrameSource("https://www.google.com/recaptcha/api2/bframe?hl=en")).toBe(true);
    expect(isChallengeFrameSource("https://newassets.hcaptcha.com/captcha/v1/fixture/static/hcaptcha.html#frame=checkbox")).toBe(true);
    expect(isChallengeFrameSource("https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/fixture")).toBe(true);
    expect(isChallengeFrameSource("https://geo.captcha-delivery.com/captcha/?initialCid=FIXTURE")).toBe(true);
    expect(isChallengeFrameSource("https://www.youtube.com/embed/fixture")).toBe(false);
  });
});

describe("the dashboard service on a virtual screen", () => {
  it("runs pnpm dashboard:serve under xvfb-run when it is installed, and is unchanged otherwise", () => {
    const repository = "/home/fixture/internship-agent";
    const withScreen = dashboardSystemdService({ repository, virtualDisplay: "/usr/bin/xvfb-run" });
    expect(withScreen).toContain(`ExecStart=/usr/bin/xvfb-run -a /bin/bash -lc "cd '/home/fixture/internship-agent' && exec pnpm dashboard:serve"`);
    const plain = dashboardSystemdService({ repository });
    expect(plain).toContain(`ExecStart=/bin/bash -lc "cd '/home/fixture/internship-agent' && exec pnpm dashboard:serve"`);
    expect(dashboardSystemdService({ repository, virtualDisplay: null })).toBe(plain);
    expect(dashboardSystemdService({ repository, virtualDisplay: "xvfb-run; rm -rf /" })).toBe(plain);
  });
});
