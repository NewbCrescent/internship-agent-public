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
import { AUTO_SUBMIT_EVENT, standingConsentSettings, type BrowserRun, type PauseRecord } from "@internship-agent/domain";
import { setFixtureJobStatus } from "../db/job-status-fixture";
import {
  isChallengeFrameSource,
  recognizeFields,
  SubmissionUnconfirmed,
  submitAndConfirm,
  withChallengeHandoff,
  type AshbySubmitNetwork,
  type BrowserPage,
  type CandidateSurface,
  type IcimsAccountScreen,
  type IcimsAccountSteps,
  type IcimsStepResult,
  type JobviteConsentOutcome,
  type OracleApplyScreen,
  type OracleApplySteps,
  type OracleEmailResult,
  type RawControl,
  type SurfaceInput,
  type VisibleChallenge
} from "@internship-agent/browser";
import {
  acceptJobviteConsentStep,
  advancePipeline,
  CANDIDATE_SOLVED_PREFIX,
  CAPTCHA_ICIMS_ACCOUNTS_OFF_BLOCKER,
  CAPTCHA_NO_MAILBOX_BLOCKER,
  CAPTCHA_OTHER_STEP_BLOCKER,
  CAPTCHA_SESSION_ENDED_PREFIX,
  CAPTCHA_SESSION_STARTED,
  CAPTCHA_SMARTRECRUITERS_BLOCKER,
  CAPTCHA_WORKDAY_BLOCKER,
  CAPTCHA_WORKDAY_SECURITY_BLOCKER,
  CaptchaSessionRefused,
  cancelCaptchaSession,
  captchaHoldFor,
  createHandoffController,
  currentCaptchaSession,
  ensureIcimsAccount,
  evaluateAndPersistMatch,
  getIcimsAccount,
  IcimsAccountHeld,
  listCaptchaHolds,
  passOracleEmailStep,
  prepareApplication,
  putIcimsAccount,
  readJobEvidence,
  readPipelineLock,
  relayCaptchaInput,
  resetCaptchaSessionForTests,
  savePostSubmitEvidence,
  startCaptchaSession,
  UnavailableModelProvider,
  waitForCaptchaSession,
  type CaptchaSessionOptions,
  type CaptchaSessionView,
  type HandoffController,
  type PageFactory,
  type PipelineSettings,
  type VerificationMailboxFactory
} from "@internship-agent/agent";

import { refreshApplicationHolds } from "../../packages/agent/src/application-holds";
import { CANDIDATE_SOLVED_NOTE, challengeNotSent, judgeSubmitCapture } from "../../packages/agent/src/unsubmitted-evidence";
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
 * Track 114: iCIMS account-step sessions (the account created after the candidate's solve, the run stopping at iCIMS's
 * application with its capture), the "step" kind, Workday's security page reason, ensureIcimsAccount's handoff rules
 * (never a second create-profile submit), and Oracle's email step and Jobvite's data-consent step continuing after a solve.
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
    submitWait: { timeoutMs: 100, pollMs: 5, afterCandidateTurnMs: 300, resubmitSettleMs: 20 }, env: { HEADLESS: "1" },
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


/** Track 114: iCIMS's account step on the fictional careers-fixture.icims.com career site. */
const ICIMS_HOST = "careers-fixture.icims.com";
const ICIMS_LOGIN = `https://${ICIMS_HOST}/jobs/9001/intern/login`;
const ICIMS_HOLD_TEXT = `iCIMS ${ICIMS_HOST}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${ICIMS_HOST} yourself.`;
/** Track 115: this fake page has no iCIMS application steps, so the run stops once the account step is done. */
const ICIMS_STOP_START = `The run stopped: iCIMS ${ICIMS_HOST}: the agent created your iCIMS account and signed in, but this browser page cannot read iCIMS's application.`;
const ICIMS_LOGIN_CONTROLS: RawControl[] = [
  { tag: "input", type: "email", id: "email", label: "Email", required: true },
  { tag: "input", type: "checkbox", id: "accept_gdpr", label: "I agree", required: true },
  { tag: "input", type: "submit", label: "Next" }
];

function icimsSettings(file: string, email = "jordan@example.test"): PipelineSettings {
  return { ...autoOn, icimsAccounts: { email, file, mailbox: null } };
}

/** The legal name iCIMS's create-profile form needs; the fit is saved again for the changed candidate (fit inputs include the profile). */
function giveLegalName(database: DatabaseSync, jobId: string): void {
  database.prepare("UPDATE candidates SET legal_first_name = 'Jordan', legal_last_name = 'Rivera' WHERE id = ?").run(LOCAL_CANDIDATE_ID);
  saveSemanticFit(database, jobId, getFitInputVersion(database, jobId), {
    score: 86, rating: "STRONG", confidence: "MEDIUM", summary: "Fixture judgment.", strengths: [], gaps: [], unknowns: ["Applicant pool."],
    decisions: [], unknownCount: 1, model: "fixture", evaluatedAt: new Date().toISOString(), version: 2
  });
}

/**
 * iCIMS's account step as a fake: the email step's Next shows a fictional invisible hCaptcha (in the content frame, so the
 * page's own read sees nothing); a relayed press and release inside its box solves it; iCIMS then moves on to create.
 */
type IcimsScene = { phase: "email" | "challenge" | "create" | "application"; solved: boolean; emailSubmits: number; creates: number; afterCalls: string[]; dispatched: SurfaceInput[] };

function icimsScene(): IcimsScene {
  return { phase: "email", solved: false, emailSubmits: 0, creates: 0, afterCalls: [], dispatched: [] };
}

function icimsScenePages(state: IcimsScene): PageFactory {
  return async () => {
    let pressedInside = false;
    const shown = () => state.phase === "challenge" && !state.solved;
    const surface: CandidateSurface = {
      startFrames: async (onFrame) => { onFrame({ jpeg: JPEG, width: 1000, height: 800 }); },
      stopFrames: async () => {},
      dispatch: async (input) => {
        state.dispatched.push(input);
        if (input.kind !== "mouse") return;
        const inside = input.x >= REGION.x && input.x <= REGION.x + REGION.width && input.y >= REGION.y && input.y <= REGION.y + REGION.height;
        if (input.type === "mousePressed") pressedInside = inside;
        if (input.type === "mouseReleased" && inside && pressedInside && shown()) state.solved = true;
      },
      challengeRegions: async () => (shown() ? [REGION] : []),
      close: async () => {}
    };
    const icims: IcimsAccountSteps = {
      screen: async () => (shown() ? "captcha" : state.phase === "challenge" ? "email" : state.phase),
      submitEmail: async () => {
        state.emailSubmits += 1;
        state.phase = "challenge";
        return { accepted: [], result: "next", screen: "captcha" };
      },
      createProfile: async (_input, _accept, beforeSubmit) => {
        state.creates += 1;
        beforeSubmit();
        state.phase = "application";
        return { accepted: [], result: "next", screen: "application" };
      },
      signIn: async () => ({ accepted: [], result: "other", detail: "the fake has no sign-in" }),
      openInNewTab: async () => {},
      goto: async () => {},
      challenge: async () => (shown() ? HCAPTCHA : null),
      afterChallenge: async (from, after) => {
        state.afterCalls.push(`${from}/${after}`);
        if (!state.solved) return { accepted: [], result: "no-answer" };
        state.phase = "create";
        return { accepted: [], result: "next", screen: "create" };
      },
      contentText: async () => (state.phase === "application" ? "Candidate Profile\nResume\nNext" : "")
    };
    const page: BrowserPage = {
      ...fakePage(ICIMS_LOGIN, ICIMS_LOGIN_CONTROLS),
      bodyText: async () => "Fixture Robotics Careers\nSoftware Powered by iCIMS",
      visibleChallenge: async () => null,
      candidateSurface: async () => surface
    };
    return Object.assign(page, { icims });
  };
}

/** The pipeline's automatic run met iCIMS's CAPTCHA after the email step's Next and held the host (no session). */
async function icimsAccountHold(database: DatabaseSync, dataDir: string, file: string): Promise<string> {
  const jobId = northstar(database);
  database.prepare("UPDATE jobs SET external_application_url = ? WHERE id = ?").run(ICIMS_LOGIN, jobId);
  const report = await pass(database, dataDir, icimsSettings(file), icimsScenePages(icimsScene()));
  expect(report.started).toEqual([]);
  expect(details(database, jobId)).toContain(`Automatic browser run waiting: ${ICIMS_HOLD_TEXT}`);
  expect(getIcimsAccount(file, ICIMS_HOST)?.hold).toMatchObject({ kind: "captcha", attempts: 1 });
  refreshApplicationHolds(database, dataDir);
  return jobId;
}

describe("listCaptchaHolds", () => {
  it("lists every held kind newest first with its detail, and says why each one cannot be solved here when it cannot", async () => {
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
    // Track 114: Jobvite's data-consent step, a pre-form CAPTCHA stop the dashboard does not recognize, and Workday's security check page (CMU's shape).
    const jobviteJob = stoppedJob(database, northstarId, "Fixture Jobvite", "https://jobs.jobvite.com/fixturerobotics/job/oFixture3",
      "Automatic browser run needs you: Jobvite at jobs.jobvite.com shows a CAPTCHA on its data-consent step; the agent never solves CAPTCHAs.",
      "2026-11-30T14:10:00.000Z");
    const portalJob = stoppedJob(database, northstarId, "Fixture Portal", "https://portal.fixture.test/jobs/1",
      "Automatic browser run needs you: Fixture Portal at portal.fixture.test shows a CAPTCHA on its sign-up step; the agent never solves CAPTCHAs.",
      "2026-11-30T14:20:00.000Z");
    const securityJob = stoppedJob(database, northstarId, "Fixture University", "https://fixture.wd5.myworkdayjobs.com/en-US/External/job/X_R-2",
      "Automatic browser run needs you: Fixture University's Workday showed a security check instead of the application at https://fixture.wd5.myworkdayjobs.com/en-US/External/job/X_R-2; the agent never solves or bypasses CAPTCHAs or bot checks. Open the posting in your own browser to apply.",
      "2026-11-30T14:30:00.000Z");

    const holds = listCaptchaHolds(database, dataDir, { settings: autoOn, receiptMailbox: false });
    expect(holds.map((hold) => hold.jobId)).toEqual([workdayJob, icimsJob, securityJob, portalJob, jobviteJob, oracleJob, srJob, k2QuestionJob, k2Job, k1Job]);
    const byJob = new Map(holds.map((hold) => [hold.jobId, hold]));
    expect(byJob.get(k1Job)).toMatchObject({ kind: "after-submit", runId: k1.id, challenge: "an hCaptcha challenge", site: "jobs.lever.co", solvable: false, blocker: CAPTCHA_NO_MAILBOX_BLOCKER });
    expect(byJob.get(k2Job)).toMatchObject({ kind: "on-form", challenge: "an hCaptcha challenge", company: "Fixture Optics", site: "boards.greenhouse.io" });
    expect(byJob.get(k2QuestionJob)).toMatchObject({
      kind: "on-form", solvable: false, blocker: "It also waits for your answers to 1 question(s); answer them in the Answer inbox first."
    });
    expect(byJob.get(srJob)).toMatchObject({ kind: "page", challenge: "a DataDome CAPTCHA page", solvable: false, blocker: CAPTCHA_SMARTRECRUITERS_BLOCKER });
    // Track 114: step CAPTCHAs are solvable under the generic checks (these synthetic rows carry Northstar's verified package).
    expect(byJob.get(oracleJob)).toMatchObject({ kind: "step", challenge: "Oracle's CAPTCHA on its email step", solvable: true, blocker: null });
    expect(byJob.get(jobviteJob)).toMatchObject({ kind: "step", challenge: "Jobvite's CAPTCHA on its data-consent step", solvable: true, blocker: null });
    expect(byJob.get(portalJob)).toMatchObject({ kind: "page", challenge: "a CAPTCHA on a step the dashboard does not hand over", solvable: false, blocker: CAPTCHA_OTHER_STEP_BLOCKER });
    expect(byJob.get(securityJob)).toMatchObject({ kind: "page", challenge: "Workday's security check page", solvable: false, blocker: CAPTCHA_WORKDAY_SECURITY_BLOCKER });
    // Without the iCIMS account setting no session can take iCIMS's account step.
    expect(byJob.get(icimsJob)).toMatchObject({ kind: "account", challenge: "iCIMS's CAPTCHA on its account step", solvable: false, blocker: CAPTCHA_ICIMS_ACCOUNTS_OFF_BLOCKER });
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

  it("lists an iCIMS account-step CAPTCHA as solvable while the host's account step may run, its account existing or not (Track 115)", async () => {
    const { database, dataDir } = workspace();
    const file = join(dataDir, "config", "icims-accounts.json");
    const jobId = await icimsAccountHold(database, dataDir, file);
    const settings = icimsSettings(file);
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false }))
      .toMatchObject({ kind: "account", challenge: "iCIMS's CAPTCHA on its account step", site: ICIMS_HOST, solvable: true, blocker: null });
    const entry = getIcimsAccount(file, ICIMS_HOST)!;
    const noPassword = `iCIMS ${ICIMS_HOST}: an iCIMS account exists for your email at ${ICIMS_HOST} but no password is saved. Sign in at ${ICIMS_HOST} yourself, then start the run yourself.`;
    putIcimsAccount(file, { ...entry, hold: { kind: "exists-no-password", reason: noPassword, at: new Date().toISOString(), attempts: 1 } });
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false })).toMatchObject({ solvable: false, blocker: noPassword });
    // Track 115: an existing account no longer blocks; the session signs in and walks the application.
    putIcimsAccount(file, { ...entry, account: "created", hold: null });
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false })).toMatchObject({ solvable: true, blocker: null });
    putIcimsAccount(file, entry);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: icimsSettings(file, "someone-else@example.test"), receiptMailbox: false })).toMatchObject({
      solvable: false,
      blocker: "iCIMS accounts: your profile email does not match the account email (INTERNSHIP_AGENT_ACCOUNT_EMAIL, else INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL), so no iCIMS account step ran."
    });
    database.close();
  });

  it("lists an on-form CAPTCHA on an iCIMS application as solvable with iCIMS accounts on, and blocked with them off (Track 115)", async () => {
    const { database, dataDir } = workspace();
    const file = join(dataDir, "config", "icims-accounts.json");
    const { jobId, run } = await onFormHold(database, dataDir);
    const icimsForm = `https://${ICIMS_HOST}/jobs/9001/intern/candidate?in_iframe=1`;
    database.prepare("UPDATE browser_runs SET application_url = ? WHERE id = ?").run(icimsForm, run.id);
    database.prepare("UPDATE jobs SET external_application_url = ? WHERE id = ?").run(ICIMS_LOGIN, jobId);
    refreshApplicationHolds(database, dataDir);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: false }))
      .toMatchObject({ kind: "on-form", site: ICIMS_HOST, solvable: false, blocker: CAPTCHA_ICIMS_ACCOUNTS_OFF_BLOCKER });
    expect(captchaHoldFor(database, dataDir, jobId, { settings: icimsSettings(file), receiptMailbox: false }))
      .toMatchObject({ kind: "on-form", site: ICIMS_HOST, solvable: true, blocker: null });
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

  it("on the form after a concurrent status change: the session does not throw, cancels the held run, and logs the kept status (Track 220)", async () => {
    const { database, dataDir } = workspace();
    const { jobId, run: held } = await onFormHold(database, dataDir);
    // A hold is listed only while the job is APPLYING, so another writer moves the job after the session's hold checks,
    // just as the session cancels the held run: its APPLYING → READY_FOR_REVIEW write is then stale.
    let moved = false;
    const racing = new Proxy(database, {
      get(target, property) {
        if (property === "prepare") {
          return (sql: string) => {
            if (!moved && /UPDATE\s+browser_runs/i.test(sql)) {
              moved = true;
              setFixtureJobStatus(target, jobId, "APPROVED", "Fixture: concurrent change.");
            }
            return target.prepare(sql);
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
    });
    const state = scene("before");
    const started = startCaptchaSession(jobId, sessionOptions(racing, dataDir, scenePages(state)));

    // A throw from the status write would end the session as failed before the challenge.
    const reached = await until(() => {
      const view = currentCaptchaSession();
      return view?.phase === "challenge" || view?.phase === "finished" ? view : null;
    }, "the challenge");
    expect(reached.outcome).toBeNull();
    expect(reached.phase).toBe("challenge");
    expect(moved).toBe(true);
    expect(listBrowserRuns(database, jobId).find((entry) => entry.id === held.id)?.status).toBe("cancelled");
    const kept = listApplicationEvents(database, jobId)
      .filter((event) => event.fromStatus === "APPROVED" && event.toStatus === "APPROVED" && event.detail?.startsWith("CAPTCHA session: the run held"));
    expect(kept).toHaveLength(1);
    expect(kept[0]!.detail!.startsWith("CAPTCHA session: the run held by a CAPTCHA was cancelled")).toBe(true);
    expect(kept[0]!.detail).toContain("Status left at APPROVED");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });

    const done = await waitForCaptchaSession(started.id);
    expect(done.phase).toBe("finished");
    expect(done.outcome).toEqual({ result: "submitted", text: "Submitted; the site confirmed it." });
    expect(statusOf(database, jobId)).toBe("SUBMITTED");
    expect(details(database, jobId).some((detail) => /StaleJobStatusError|IllegalJobStatusTransitionError|status changed: expected|cannot move from/.test(detail))).toBe(false);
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
    await until(inPhase("watching"), "the watching phase");
    // Track 116: no CAPTCHA token in the form, so the agent does not click again and the tab asks the candidate to.
    const asked = await until(() => {
      const view = currentCaptchaSession();
      return view?.phase === "watching" && view.step?.startsWith("Click the site's Submit button now") ? view : null;
    }, "the candidate's step");
    expect(asked.step).toBe("Click the site's Submit button now: click 'Submit application' in the page below.");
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
      submitWait: { timeoutMs: 100, pollMs: 5, afterCandidateTurnMs: 2_000, resubmitSettleMs: 20 }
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

  it("iCIMS account step: hands the CAPTCHA to the candidate, creates the account, and stops at the application with its capture", async () => {
    const { database, dataDir } = workspace();
    const file = join(dataDir, "config", "icims-accounts.json");
    const jobId = await icimsAccountHold(database, dataDir, file);
    giveLegalName(database, jobId);
    const settings = icimsSettings(file);
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false })).toMatchObject({ kind: "account", solvable: true });
    const state = icimsScene();
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, icimsScenePages(state), { settings }));
    expect(started.kind).toBe("account");

    const challenge = await until(inPhase("challenge"), "iCIMS's CAPTCHA");
    expect(challenge.challenge).toBe("an hCaptcha challenge");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(state.dispatched).toEqual([]);
    expect(state.creates).toBe(0);
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });

    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("stopped");
    expect(done.outcome?.text.startsWith(ICIMS_STOP_START)).toBe(true);
    expect(state.emailSubmits).toBe(1);
    expect(state.creates).toBe(1);
    expect(state.afterCalls).toEqual(["email/sign-in"]);
    expect(state.dispatched).toHaveLength(2);
    expect(getIcimsAccount(file, ICIMS_HOST)).toMatchObject({ account: "created", hold: null });
    const timeline = details(database, jobId);
    expect(timeline).toContain(CAPTCHA_SESSION_STARTED);
    expect(timeline).toContain(`${CANDIDATE_SOLVED_PREFIX} (an hCaptcha challenge).`);
    expect(timeline).toContain(`iCIMS ${ICIMS_HOST}: account created with your email; the password is saved locally.`);
    expect(timeline.at(-1)?.startsWith(`${CAPTCHA_SESSION_ENDED_PREFIX}${ICIMS_STOP_START}`)).toBe(true);
    const capture = readJobEvidence(dataDir, jobId).find((entry) => entry.outcome === "icims-application");
    expect(capture?.text).toContain("Candidate Profile");
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    expect(readPipelineLock(dataDir)).toBeNull();
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false })).toBeNull();
    database.close();
  });

  it("iCIMS account step: an idle turn leaves the host held", async () => {
    const { database, dataDir } = workspace();
    const file = join(dataDir, "config", "icims-accounts.json");
    const jobId = await icimsAccountHold(database, dataDir, file);
    giveLegalName(database, jobId);
    const settings = icimsSettings(file);
    const state = icimsScene();
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, icimsScenePages(state), {
      settings, timing: { pollMs: 5, clearedReads: 2, lockPollMs: 10, idleMs: 150 }
    }));
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome?.result).toBe("timed-out");
    expect(state.creates).toBe(0);
    expect(state.dispatched).toEqual([]);
    expect(getIcimsAccount(file, ICIMS_HOST)?.hold).toMatchObject({ kind: "captcha", reason: ICIMS_HOLD_TEXT, attempts: 2 });
    expect(details(database, jobId)).toContain(`Automatic browser run waiting: ${ICIMS_HOLD_TEXT}`);
    expect(readPipelineLock(dataDir)).toBeNull();
    expect(captchaHoldFor(database, dataDir, jobId, { settings, receiptMailbox: false })).toMatchObject({ kind: "account", solvable: true });
    database.close();
  });
});

describe("the handoff controller and page wrapper", () => {
  it("Track 114: switches the page to candidate reads, and hands over a challenge an adapter's own read sees", async () => {
    let shown = true;
    let pressed = false;
    const surface: CandidateSurface = {
      startFrames: async (onFrame) => { onFrame({ jpeg: JPEG, width: 1000, height: 800 }); },
      stopFrames: async () => {},
      dispatch: async (input) => {
        if (input.kind === "mouse" && input.type === "mousePressed") pressed = true;
        if (input.kind === "mouse" && input.type === "mouseReleased" && pressed) shown = false;
      },
      challengeRegions: async () => (shown ? [REGION] : []),
      close: async () => {}
    };
    const useCandidateReads = vi.fn();
    const controller = createHandoffController({ pollMs: 5 });
    const page = withChallengeHandoff({ ...fakePage(), visibleChallenge: async () => null, candidateSurface: async () => surface, useCandidateReads }, controller);
    expect(useCandidateReads).toHaveBeenCalledTimes(1);
    expect(await page.handOffChallenge!(async () => null)).toBe("none");
    expect(await page.handOffChallenge!()).toBe("none");
    expect(controller.phase()).toBe("running");
    const handed = page.handOffChallenge!(async () => (shown ? HCAPTCHA : null));
    await until(() => controller.phase() === "challenge", "the adapter's challenge");
    expect(controller.challenge()).toEqual(HCAPTCHA);
    expect(await controller.relay([press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    expect(await handed).toBe("cleared");
    expect(controller.turns()).toBe(1);
  });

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

/**
 * Track 116: Lever-shaped pages (fictional) whose hCaptcha after the submit click clears only on a relayed press and
 * release inside its box. Like the Zoox run <run id>, a solve fills the token box but sends nothing: the form is posted
 * only by a fresh Submit click after the token arrived. Each field changes one thing the agent's guard reads.
 */
type LeverState = {
  url: string;
  clicks: number;
  shown: boolean;
  solved: boolean;
  sent: boolean;
  solves: number;
  tokenOnSolve: boolean;
  token: boolean;
  confirmOnSolve: boolean;
  challengeAgain: boolean;
  urlAfterSolve: string | null;
  fieldsShown: boolean;
  invalidAfterSolve: boolean;
  alertAfterSolve: string;
  submitShown: boolean;
  network: AshbySubmitNetwork | null;
  dispatched: SurfaceInput[];
};

function leverState(change: Partial<LeverState> = {}): LeverState {
  return {
    url: LEVER_RUN_URL, clicks: 0, shown: false, solved: false, sent: false, solves: 0, tokenOnSolve: true, token: false, confirmOnSolve: false,
    challengeAgain: false, urlAfterSolve: null, fieldsShown: true, invalidAfterSolve: false, alertAfterSolve: "", submitShown: true, network: null,
    dispatched: [], ...change
  };
}

const LEVER_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
  { tag: "button", label: "Submit application" }
];
const LEVER_FIELD_IDS = recognizeFields(LEVER_CONTROLS).map((field) => field.id);

function leverPage(state: LeverState): BrowserPage {
  // Each page opens with no challenge shown (the fill and the submit open their own pages).
  state.shown = false;
  let pressedInside = false;
  const surface: CandidateSurface = {
    startFrames: async (onFrame) => { onFrame({ jpeg: JPEG, width: 1000, height: 800 }); },
    stopFrames: async () => {},
    dispatch: async (input) => {
      state.dispatched.push(input);
      if (input.kind !== "mouse") return;
      const inside = input.x >= REGION.x && input.x <= REGION.x + REGION.width && input.y >= REGION.y && input.y <= REGION.y + REGION.height;
      if (input.type === "mousePressed") pressedInside = inside;
      if (input.type === "mouseReleased" && inside && pressedInside && state.shown) {
        state.shown = false;
        state.solved = true;
        state.solves += 1;
        if (state.tokenOnSolve) state.token = true;
        if (state.confirmOnSolve) state.sent = true;
        if (state.urlAfterSolve) state.url = state.urlAfterSolve;
      }
    },
    challengeRegions: async () => (state.shown ? [REGION] : []),
    close: async () => {}
  };
  return {
    ...fakePage(state.url, LEVER_CONTROLS),
    url: () => state.url,
    bodyText: async () => (state.sent ? "Thank you! Your application was received." : LEVER_FORM),
    clickSubmit: async () => {
      state.clicks += 1;
      // The first click asks hCaptcha for a token; with challengeAgain the agent's second click shows it again.
      if (!state.solved || (state.challengeAgain && state.clicks === 2)) {
        // A challenge shown again starts with an empty token box, as hCaptcha's reset does.
        state.solved = false;
        state.token = false;
        state.shown = true;
        return;
      }
      if (state.token) state.sent = true;
    },
    visibleChallenge: async () => (state.shown ? HCAPTCHA : null),
    captchaTokenPresent: async () => state.token,
    candidateSurface: async () => surface,
    readFields: async () => (state.fieldsShown ? recognizeFields(LEVER_CONTROLS) : []),
    invalidFields: async () => (state.invalidAfterSolve && state.solved ? [{ ref: "q1", label: "What is your available start date?", error: "This field is required." }] : []),
    alertText: async () => (state.solved ? state.alertAfterSolve : ""),
    submitControlShown: async () => state.submitShown && !state.sent,
    submitControlLabel: async () => "Submit application",
    ashbySubmitNetwork: async () => state.network
  };
}

/** submitAndConfirm on a wrapped Lever page: the candidate solves the challenge after the agent's click (and again when it comes back). */
async function submitWithSolve(
  state: LeverState,
  options: { resubmit?: boolean; atsKind?: "ashby" | "lever"; afterSolve?: (controller: HandoffController) => Promise<void> } = {}
): Promise<{ result: string | Error; controller: HandoffController }> {
  const controller = createHandoffController({ pollMs: 5, clearedReads: 2, idleMs: 10_000 });
  const page = withChallengeHandoff(leverPage(state), controller);
  const submitting = submitAndConfirm(page, {
    timeoutMs: 150, pollMs: 5, afterCandidateTurnMs: 600, atsKind: options.atsKind ?? "lever",
    resubmitAfterSolve: options.resubmit === false ? null : { fieldIds: LEVER_FIELD_IDS, settleMs: 150 }
  }).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
  let handled = 0;
  const solveWhenShown = async (): Promise<void> => {
    await until(() => controller.phase() === "challenge" || state.sent, "the challenge after the click");
    if (state.sent) return;
    expect(await controller.relay([press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    handled += 1;
    await until(() => controller.phase() === "watching", "the watching phase");
    if (handled === 1 && options.afterSolve) await options.afterSolve(controller);
  };
  await solveWhenShown();
  if (state.challengeAgain) await solveWhenShown();
  const result = await submitting;
  await controller.endWatching();
  return { result, controller };
}

// Each case waits on real timers (the settle and the restarted wait), so a loaded machine gets more than the default 5 s.
describe("Track 116: the agent's one Submit click after the candidate's solve", { timeout: 20_000 }, () => {
  it("clicks Submit exactly once more when the solved form is still unsent, and reads the site's confirmation", async () => {
    const state = leverState();
    const { result, controller } = await submitWithSolve(state);
    expect(result).toBe("Thank you! Your application was received.");
    expect(state.clicks).toBe(2);
    expect(controller.resubmit()).toEqual({ by: "agent" });
    // Only the candidate's press and release ever reached the challenge.
    expect(state.dispatched.map((input) => (input.kind === "mouse" ? input.type : input.kind))).toEqual(["mousePressed", "mouseReleased"]);
  });

  it("never clicks a second time: a challenge after its one click that the candidate solves again goes back to the candidate", async () => {
    const state = leverState({ challengeAgain: true });
    const { result, controller } = await submitWithSolve(state);
    expect(result).toBeInstanceOf(SubmissionUnconfirmed);
    expect(state.solves).toBe(2);
    expect(state.clicks).toBe(2);
    expect(controller.resubmit()).toMatchObject({ by: "candidate", label: "Submit application", reason: expect.stringMatching(/never does it twice/) });
  });

  it("reads the site's own send after the solve as the confirmation and does not click", async () => {
    const state = leverState({ confirmOnSolve: true });
    const { result, controller } = await submitWithSolve(state);
    expect(result).toBe("Thank you! Your application was received.");
    expect(state.clicks).toBe(1);
    expect(controller.resubmit()).toBe("deciding");
  });

  const guards: Array<[string, Partial<LeverState>, { resubmit?: boolean; atsKind?: "ashby" | "lever"; candidateClicks?: boolean }, RegExp]> = [
    ["without the auto-submit policy's approval", {}, { resubmit: false }, /auto-submit policy's approval/],
    ["with no CAPTCHA token in the form", { tokenOnSolve: false }, {}, /no CAPTCHA token/],
    ["when the page moved on", { urlAfterSolve: `${LEVER_RUN_URL}/step-2` }, {}, /page moved on/],
    ["when the run's filled fields are gone", { fieldsShown: false }, {}, /filled fields are not all on the page/],
    ["when the site marks a field invalid", { invalidAfterSolve: true }, {}, /marks fields invalid/],
    ["when the site shows an error", { alertAfterSolve: "Something went wrong." }, {}, /shows an error/],
    ["when the form's submit button is gone", { submitShown: false }, {}, /submit button is not shown/],
    ["when the candidate clicked in the page after the solve", {}, { candidateClicks: true }, /you clicked in the page/],
    ["when Ashby's record shows a submit request after the click", {
      network: {
        calls: [], recaptchaTokenRequests: 0, recaptchaTokenStatuses: [],
        submits: [{
          operation: "ApiSubmitSingleApplicationFormAction", status: null, failed: false, clicks: 1, recaptchaToken: "present", resultType: null,
          success: false, errorCodes: [], errorMessages: [], formErrorMessages: [], fieldErrors: [], blockMessage: false
        }]
      }
    }, { atsKind: "ashby" }, /submit request after the click/]
  ];
  for (const [name, change, options, reason] of guards) {
    it(`does not click again ${name}, and asks the candidate to click Submit`, async () => {
      const state = leverState(change);
      const { result, controller } = await submitWithSolve(state, {
        resubmit: options.resubmit, atsKind: options.atsKind,
        afterSolve: options.candidateClicks
          ? async (handoff) => { expect(await handoff.relay([press(OUTSIDE), release(OUTSIDE)])).toEqual({ accepted: 2, refused: [] }); }
          : undefined
      });
      // Unconfirmed, or the site's own refusal or field errors: never a confirmation.
      expect(result).toBeInstanceOf(Error);
      expect(state.clicks).toBe(1);
      expect(controller.resubmit()).toMatchObject({ by: "candidate", label: "Submit application", reason: expect.stringMatching(reason) });
    });
  }

  it("reads Lever's unchanged form after the candidate's solve as not sent, only with the solve on the timeline", () => {
    expect(CANDIDATE_SOLVED_NOTE).toBe(`${CANDIDATE_SOLVED_PREFIX} (`);
    const run = { applicationUrl: LEVER_RUN_URL, submissionApprovedAt: "2026-11-30T22:40:37.916Z" };
    const capture = {
      outcome: "unknown" as const, url: LEVER_RUN_URL, invalidFields: [], alertText: "", challenge: null, text: LEVER_FORM, detail: null,
      capturedAt: "2026-11-30T22:43:35.964Z"
    };
    const solvedAt = [{ detail: `${CANDIDATE_SOLVED_PREFIX} (an hCaptcha challenge).`, createdAt: "2026-11-30T22:41:35.411Z" }];
    expect(judgeSubmitCapture(run, capture)).toEqual({ refusal: "is read as never taken on Lever only with its hCaptcha challenge after the click" });
    expect(judgeSubmitCapture(run, capture, { solvedInDashboard: true })).toMatchObject({ kind: "lever-solved-unsent-evidence" });
    expect(challengeNotSent(run, [capture])).toBeNull();
    expect(challengeNotSent(run, [capture], solvedAt)).toMatchObject({ kind: "lever-solved-unsent-evidence" });
    // A solve before the approval, a confirmation, or another page proves nothing.
    expect(challengeNotSent(run, [capture], [{ ...solvedAt[0]!, createdAt: "2026-11-30T22:40:00.000Z" }])).toBeNull();
    expect(challengeNotSent(run, [{ ...capture, text: `${LEVER_FORM}\nThank you for applying!` }], solvedAt)).toBeNull();
    expect(challengeNotSent(run, [{ ...capture, url: "https://jobs.lever.co/fixture-robotics/3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c" }], solvedAt)).toBeNull();
    expect(challengeNotSent({ ...run, applicationUrl: "https://boards.greenhouse.io/example/jobs/2" }, [{ ...capture, url: "https://boards.greenhouse.io/example/jobs/2" }], solvedAt)).toBeNull();
  });

  it("in a session on Lever: the agent clicks Submit once more after the candidate's solve and the site confirms", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await afterSubmitHold(database, dataDir);
    const state = leverState();
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, async () => leverPage(state), {
      submitWait: { timeoutMs: 100, pollMs: 5, afterCandidateTurnMs: 2_000, resubmitSettleMs: 150 }
    }));
    await until(inPhase("challenge"), "the challenge after the click");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    const deciding = await until(() => {
      const view = currentCaptchaSession();
      return view?.phase === "watching" && view.step ? view : null;
    }, "the status line after the solve");
    expect(deciding.step).toBe("CAPTCHA done — checking whether the site sent the form…");
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome).toEqual({ result: "submitted", text: "Submitted; the site confirmed it." });
    expect(state.clicks).toBe(2);
    expect(statusOf(database, jobId)).toBe("SUBMITTED");
    database.close();
  });

  it("in a session on Lever: an unchanged form after the solve with no token ends as not sent and is listed in the tab again", async () => {
    const { database, dataDir } = workspace();
    const { jobId } = await afterSubmitHold(database, dataDir);
    const state = leverState({ tokenOnSolve: false });
    const started = startCaptchaSession(jobId, sessionOptions(database, dataDir, async () => leverPage(state)));
    await until(inPhase("challenge"), "the challenge after the click");
    expect(await relayCaptchaInput(started.id, [press(INSIDE), release(INSIDE)])).toEqual({ accepted: 2, refused: [] });
    const done = await waitForCaptchaSession(started.id);
    expect(done.outcome).toEqual({
      result: "held", text: "The site did not take the form after the CAPTCHA, so nothing was sent; the application is listed here again so you can try once more."
    });
    expect(state.clicks).toBe(1);
    const run = listBrowserRuns(database, jobId)[0]!;
    expect(run.status).toBe("failed");
    expect(readJobEvidence(dataDir, jobId).find((entry) => entry.runId === run.id)).toMatchObject({ outcome: "unknown", challenge: null });
    expect(storedActiveHolds(database, jobId)).toEqual([{ runId: run.id, reason: "manual-challenge" }]);
    expect(captchaHoldFor(database, dataDir, jobId, { settings: autoOn, receiptMailbox: true }))
      .toMatchObject({ kind: "after-submit", runId: run.id, solvable: true, blocker: null });
    database.close();
  });
});

// Each test builds a migrated, seeded SQLite database, which can take several seconds on a loaded machine.
describe("ensureIcimsAccount with a candidate handoff", { timeout: 30_000 }, () => {
  const CANDIDATE = { email: "jordan@example.test", legalFirstName: "Jordan", legalLastName: "Rivera" };
  const NO_ANSWER_CREATE = `iCIMS ${ICIMS_HOST}: iCIMS did not answer the create-profile submit, so the account may not exist; the agent does not submit it again. Finish the step at ${ICIMS_HOST} yourself.`;

  /** Scripted iCIMS steps: each call takes the next scripted answer, and a "next" answer moves the screen. A cleared turn returns the screen to the one the CAPTCHA covered. */
  function scripted(script: { email: IcimsStepResult[]; create?: IcimsStepResult[]; signIn?: IcimsStepResult[]; after?: IcimsStepResult[] }) {
    let screen: IcimsAccountScreen = "email";
    let covered: IcimsAccountScreen = "email";
    const calls = { email: 0, create: 0, signIn: 0, after: [] as string[] };
    const move = (from: IcimsAccountScreen, result: IcimsStepResult) => {
      if (result.result !== "next") return result;
      if (result.screen === "captcha") covered = from;
      screen = result.screen;
      return result;
    };
    const steps: IcimsAccountSteps = {
      screen: async () => screen,
      submitEmail: async () => { calls.email += 1; return move("email", script.email.shift()!); },
      createProfile: async (_input, _accept, beforeSubmit) => { calls.create += 1; beforeSubmit(); return move("create", script.create!.shift()!); },
      signIn: async () => {
        if (!script.signIn) return { accepted: [], result: "other", detail: "the fake has no sign-in" };
        calls.signIn += 1;
        const next = script.signIn.shift()!;
        return next.result === "next" ? move("sign-in", next) : next;
      },
      openInNewTab: async () => {},
      goto: async () => {},
      challenge: async () => (screen === "captcha" ? HCAPTCHA : null),
      afterChallenge: async (from, after) => {
        calls.after.push(`${from}/${after}`);
        const result = script.after!.shift()!;
        return result.result === "next" ? move(from, result) : result;
      }
    };
    const clear = () => { screen = covered; };
    return { steps, calls, clear };
  }

  function handOffWith(outcomes: Array<"cleared" | "timed-out">, clear: () => void) {
    const calls = { count: 0 };
    const handOff = async () => {
      calls.count += 1;
      const outcome = outcomes.shift() ?? "cleared";
      if (outcome === "cleared") clear();
      return outcome;
    };
    return { handOff, calls };
  }

  function setup() {
    const { database, dataDir } = workspace();
    seedDevelopmentData(database);
    const jobId = (database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string }).id;
    const file = join(dataDir, "config", "icims-accounts.json");
    return { database, jobId, file };
  }

  const next = (screen: IcimsAccountScreen): IcimsStepResult => ({ accepted: [], result: "next", screen });

  async function run(setupValues: ReturnType<typeof setup>, steps: IcimsAccountSteps, handOff: (() => Promise<"cleared" | "timed-out" | "cancelled" | "none">) | null) {
    const { database, jobId, file } = setupValues;
    return ensureIcimsAccount({ url: () => ICIMS_LOGIN, icims: steps }, {
      database, jobId, applicationUrl: ICIMS_LOGIN, company: "Fixture Robotics", candidate: CANDIDATE,
      runtime: { email: "jordan@example.test", file, mailbox: null }, acceptDataConsent: true, handOff
    });
  }

  it("continues the create after a cleared CAPTCHA without submitting it again", async () => {
    const values = setup();
    const fake = scripted({ email: [next("create")], create: [next("captcha")], after: [next("application")] });
    const turn = handOffWith(["cleared"], fake.clear);
    expect(await run(values, fake.steps, turn.handOff)).toBe("created");
    expect(fake.calls).toEqual({ email: 1, create: 1, signIn: 0, after: ["create/create"] });
    expect(turn.calls.count).toBe(1);
    expect(getIcimsAccount(values.file, ICIMS_HOST)).toMatchObject({ account: "created", hold: null });
    values.database.close();
  });

  it("holds as today when iCIMS does not answer the create after the candidate's turn, never submitting it again", async () => {
    const values = setup();
    const fake = scripted({ email: [next("create")], create: [next("captcha")], after: [{ accepted: [], result: "no-answer" }] });
    const turn = handOffWith(["cleared"], fake.clear);
    const held = run(values, fake.steps, turn.handOff);
    await expect(held).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(held).rejects.toThrow(NO_ANSWER_CREATE);
    expect(fake.calls.create).toBe(1);
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold?.kind).toBe("interrupted");
    values.database.close();
  });

  it("takes the email step again when iCIMS does not answer it after the candidate's turn", async () => {
    const values = setup();
    const fake = scripted({ email: [next("captcha"), next("create")], create: [next("application")], after: [{ accepted: [], result: "no-answer" }] });
    const turn = handOffWith(["cleared"], fake.clear);
    expect(await run(values, fake.steps, turn.handOff)).toBe("created");
    expect(fake.calls).toEqual({ email: 2, create: 1, signIn: 0, after: ["email/sign-in"] });
    values.database.close();
  });

  it("holds the host exactly as today when the candidate's turn times out", async () => {
    const values = setup();
    const fake = scripted({ email: [next("captcha")] });
    const turn = handOffWith(["timed-out"], fake.clear);
    const held = run(values, fake.steps, turn.handOff);
    await expect(held).rejects.toThrow(ICIMS_HOLD_TEXT);
    expect(turn.calls.count).toBe(1);
    expect(fake.calls.after).toEqual([]);
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold).toMatchObject({ kind: "captcha", reason: ICIMS_HOLD_TEXT, attempts: 1 });
    values.database.close();
  });

  it("gives the candidate at most three turns, then holds as today", async () => {
    const values = setup();
    const fake = scripted({ email: [next("captcha")], after: [next("captcha"), next("captcha"), next("captcha")] });
    const turn = handOffWith(["cleared", "cleared", "cleared", "cleared"], fake.clear);
    await expect(run(values, fake.steps, turn.handOff)).rejects.toThrow(ICIMS_HOLD_TEXT);
    expect(turn.calls.count).toBe(3);
    expect(fake.calls.after).toEqual(["email/sign-in", "email/sign-in", "email/sign-in"]);
    values.database.close();
  });

  it("without a handoff keeps today's behaviour: the CAPTCHA after the email step holds the host", async () => {
    const values = setup();
    const fake = scripted({ email: [next("captcha")] });
    await expect(run(values, fake.steps, null)).rejects.toThrow(ICIMS_HOLD_TEXT);
    expect(fake.calls).toEqual({ email: 1, create: 0, signIn: 0, after: [] });
    values.database.close();
  });

  it("holds as captcha (not unexpected) when the email step's submit control stays disabled after a candidate handoff returns no-answer", async () => {
    const values = setup();
    const fake = scripted({ email: [next("captcha"), { accepted: [], result: "submit-disabled" }], after: [{ accepted: [], result: "no-answer" }] });
    const turn = handOffWith(["cleared"], fake.clear);
    const held = run(values, fake.steps, turn.handOff);
    await expect(held).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(held).rejects.toThrow(ICIMS_HOLD_TEXT);
    expect(fake.calls).toEqual({ email: 2, create: 0, signIn: 0, after: ["email/sign-in"] });
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold?.kind).toBe("captcha");
    values.database.close();
  });

  it("holds as unexpected when the email step's submit control is disabled before any CAPTCHA", async () => {
    const values = setup();
    const fake = scripted({ email: [{ accepted: [], result: "submit-disabled" }] });
    const held = run(values, fake.steps, null);
    await expect(held).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold?.kind).toBe("unexpected");
    values.database.close();
  });

  it("holds as captcha (not unexpected) when the sign-in step's submit control stays disabled after a sign-in captcha error and a retried sign-in", async () => {
    const values = setup();
    const stamp = new Date().toISOString();
    putIcimsAccount(values.file, { host: ICIMS_HOST, email: "jordan@example.test", password: "Saved-Pass-1234!", account: "created", hold: null, createdAt: stamp, updatedAt: stamp });
    // The error-captcha sets signInCaptcha without setting signedIn, so the retried signIn() reaches the new submit-disabled line. The scripted fake reports "captcha" only via next(), so no captcha-screen turn occurs here (the handoff is passed but unconsumed); in production the challenge frame is independently visible.
    const fake = scripted({ email: [next("sign-in")], signIn: [{ accepted: [], result: "error", kind: "captcha", message: "iCIMS shows a robot check" }, { accepted: [], result: "submit-disabled" }], after: [] });
    const turn = handOffWith(["cleared"], fake.clear);
    const held = run(values, fake.steps, turn.handOff);
    await expect(held).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(held).rejects.toThrow(ICIMS_HOLD_TEXT);
    expect(fake.calls).toEqual({ email: 1, create: 0, signIn: 2, after: [] });
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold?.kind).toBe("captcha");
    values.database.close();
  });

  it("holds as unexpected when the sign-in step's submit control is disabled before any CAPTCHA", async () => {
    const values = setup();
    const stamp = new Date().toISOString();
    putIcimsAccount(values.file, { host: ICIMS_HOST, email: "jordan@example.test", password: "Saved-Pass-1234!", account: "created", hold: null, createdAt: stamp, updatedAt: stamp });
    const fake = scripted({ email: [next("sign-in")], signIn: [{ accepted: [], result: "submit-disabled" }] });
    const held = run(values, fake.steps, null);
    await expect(held).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(values.file, ICIMS_HOST)?.hold?.kind).toBe("unexpected");
    values.database.close();
  });
});

// Each test builds a migrated, seeded SQLite database, which can take several seconds on a loaded machine.
describe("steps before the form in a session", { timeout: 30_000 }, () => {
  const ORACLE_URL = "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001/apply/email";
  const ORACLE_HOST = "fixture.fa.ocs.oraclecloud.com";
  const mailbox: VerificationMailboxFactory = async () => ({ messagesSince: async () => [], close: async () => undefined });
  const nextTo = (screen: OracleApplyScreen): OracleEmailResult => ({ result: "next", screen, clickedAt: new Date(), accepted: null });

  function oracle(emailResults: OracleEmailResult[], screens: OracleApplyScreen[] = []) {
    const calls = { submitEmail: 0, formReady: 0 };
    const steps: OracleApplySteps = {
      screen: async () => screens.shift() ?? "form",
      submitEmail: async () => { calls.submitEmail += 1; return emailResults.shift()!; },
      enterCode: async () => ({ result: "not-entered" }),
      formReady: async () => { calls.formReady += 1; return true; },
      easyApplyReady: async () => false,
      openStandardApplication: async () => ({ result: "no-link" })
    };
    return { steps, calls };
  }

  function handOffStub(outcome: "cleared" | "timed-out") {
    const calls = { count: 0 };
    return { calls, handOffChallenge: async () => { calls.count += 1; return outcome; } };
  }

  async function oracleStep(page: BrowserPage) {
    const { database } = workspace();
    seedDevelopmentData(database);
    const jobId = (database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string }).id;
    const outcome = await passOracleEmailStep(database, page, { url: ORACLE_URL, title: "Apply", fields: [] }, {
      jobId, company: "Fixture Oracle", candidateEmail: "jordan@example.test", standing: standingConsentSettings({}),
      settings: { mailbox, mailboxAddress: "jordan@example.test", stepWait: { timeoutMs: 200, pollMs: 5 } }
    });
    database.close();
    return outcome;
  }

  it("Oracle: a CAPTCHA on the email step before anything was typed is solved by the candidate, and the step is taken", async () => {
    const fake = oracle([{ result: "captcha" }, nextTo("form")]);
    const stub = handOffStub("cleared");
    const outcome = await oracleStep(Object.assign({ ...fakePage(ORACLE_URL, []), handOffChallenge: stub.handOffChallenge }, { oracle: fake.steps }));
    expect(outcome.kind).toBe("passed");
    expect(fake.calls).toEqual({ submitEmail: 2, formReady: 1 });
    expect(stub.calls.count).toBe(1);
  });

  it("Oracle: a CAPTCHA after Next is solved by the candidate, and Next is never clicked again", async () => {
    const fake = oracle([nextTo("captcha")], ["loading", "form"]);
    const stub = handOffStub("cleared");
    const outcome = await oracleStep(Object.assign({ ...fakePage(ORACLE_URL, []), handOffChallenge: stub.handOffChallenge }, { oracle: fake.steps }));
    expect(outcome.kind).toBe("passed");
    expect(fake.calls).toEqual({ submitEmail: 1, formReady: 1 });
  });

  it("Oracle: a turn that times out stops as today, and a page outside a session never hands anything over", async () => {
    const timedOut = oracle([{ result: "captcha" }]);
    const stub = handOffStub("timed-out");
    const today = `Oracle Cloud HCM at ${ORACLE_HOST} shows a CAPTCHA on its email step; the agent never solves CAPTCHAs, so nothing was typed. Apply in your own browser.`;
    expect(await oracleStep(Object.assign({ ...fakePage(ORACLE_URL, []), handOffChallenge: stub.handOffChallenge }, { oracle: timedOut.steps })))
      .toEqual({ kind: "stopped", reason: today });
    expect(timedOut.calls.submitEmail).toBe(1);
    const plain = oracle([{ result: "captcha" }]);
    expect(await oracleStep(Object.assign(fakePage(ORACLE_URL, []), { oracle: plain.steps }))).toEqual({ kind: "stopped", reason: today });
    expect(plain.calls.submitEmail).toBe(1);
  });

  it("Jobvite: a CAPTCHA on the data-consent step is solved by the candidate, and the step is accepted", async () => {
    const { database } = workspace();
    seedDevelopmentData(database);
    const jobId = (database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string }).id;
    const url = "https://jobs.jobvite.com/fixturerobotics/job/oFixture2/apply";
    const accepted: JobviteConsentOutcome = { result: "accepted", residence: "US Based Applicants (English)", policyText: "Fixture Robotics processes your data to consider your application.", acceptText: "Accept" };
    const answers: JobviteConsentOutcome[] = [{ result: "captcha" }, accepted];
    const consent = vi.fn(async () => answers.shift()!);
    const stub = handOffStub("cleared");
    const page = Object.assign({ ...fakePage(url, []), handOffChallenge: stub.handOffChallenge }, { jobviteConsent: consent });
    expect(await acceptJobviteConsentStep(database, page, { jobId, country: "United States" })).toBeNull();
    expect(consent).toHaveBeenCalledTimes(2);
    expect(details(database, jobId)).toContain(
      `Accepted data consent: 'Fixture Robotics processes your data to consider your application.' (Jobvite Data Consent at jobs.jobvite.com; residence "US Based Applicants (English)")`
    );
    const timedOut = handOffStub("timed-out");
    const again = Object.assign({ ...fakePage(url, []), handOffChallenge: timedOut.handOffChallenge }, { jobviteConsent: async (): Promise<JobviteConsentOutcome> => ({ result: "captcha" }) });
    expect(await acceptJobviteConsentStep(database, again, { jobId, country: "United States" }))
      .toBe("Jobvite at jobs.jobvite.com shows a CAPTCHA on its data-consent step; the agent never solves CAPTCHAs.");
    expect(timedOut.calls.count).toBe(1);
    database.close();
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
