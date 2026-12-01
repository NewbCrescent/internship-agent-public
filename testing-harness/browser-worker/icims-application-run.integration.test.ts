/**
 * Track 115: iCIMS's application after the account step, through the
 * orchestrator (start, answer, continue, approve, submit) on an in-memory
 * page and a disposable SQLite database. The page stands in for iCIMS's
 * account screens (as account-consent.integration.test.ts's) and its
 * application in the content frame (as icims-application.test.ts's). Every
 * host, name, and value is fictional; the application is modelled, not
 * captured (fixture: modelled). The helpers are copied from
 * stepped-form-run.integration.test.ts and account-consent.integration.test.ts
 * rather than imported from them.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getJobPosting,
  LOCAL_CANDIDATE_ID,
  listProjectEvidenceProfiles,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveCandidate,
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";
import { autoSubmitBlockers, type BrowserField } from "@internship-agent/domain";
import {
  CHALLENGE_FIELD_ID,
  SubmissionChallenged,
  SubmissionHeld,
  SubmissionUnverified,
  type BrowserPage,
  type IcimsAccountScreen,
  type IcimsAccountSteps,
  type IcimsApplicationSteps,
  type IcimsStepButtons,
  type RawControl,
  type StepButtons
} from "@internship-agent/browser";
import {
  answerRunPause,
  approveApplication,
  approveRunSubmission,
  approveRunSubmissionAutomatically,
  confirmRunAts,
  continueBrowserRun,
  evaluateAndPersistMatch,
  getBrowserRuns,
  getIcimsAccount,
  IcimsAccountHeld,
  prepareApplication,
  readJobEvidence,
  startBrowserRun,
  submitBrowserRun,
  type IcimsAccountRuntime
} from "@internship-agent/agent";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-icims-run-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-icims-run-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

function saveFact(database: DatabaseSync, key: "authorized_to_work" | "requires_sponsorship" | "available_start_date", scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting, analyzed and approved, with fictional evidence. */
function approvedJobId(database: DatabaseSync): string {
  seedDevelopmentData(database);
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL'").run();
  saveFact(database, "authorized_to_work", { kind: "country", code: "US" }, true);
  saveFact(database, "requires_sponsorship", { kind: "country", code: "US" }, false);
  saveFact(database, "available_start_date", { kind: "global" }, "2027-06-01");
  const repository = registerGitHubRepository(database, {
    candidateId: LOCAL_CANDIDATE_ID, owner: "example", name: "evidence-demo", url: "https://github.com/example/evidence-demo",
    defaultBranch: "main", description: "Fixture evidence.", observedHeadSha: "sha-fixture"
  });
  const sha = "sha-fixture";
  reconcileProjectEvidence(database, {
    candidateId: LOCAL_CANDIDATE_ID, repositoryId: repository.id, name: "evidence-demo", summary: "Fixture project.", fullSnapshot: true,
    affectedPaths: ["README.md"],
    claims: [{
      kind: "technology", normalizedKey: "python", text: "Shipped Python services in production.", evidenceFingerprint: "tech-v1",
      evidence: [{
        kind: "readme", commitSha: sha, path: "README.md", startLine: 2, endLine: 2,
        sourceUrl: `https://github.com/example/evidence-demo/blob/${sha}/README.md#L2`, excerpt: "Python services in production.", excerptHash: "tech-excerpt-v1"
      }]
    }]
  });
  const tech = listProjectEvidenceProfiles(database, LOCAL_CANDIDATE_ID)[0]!.claims[0]!;
  expect(reviewEvidenceClaim(database, { claimId: tech.id, decision: "ALLOWED" })).toBe(true);
  const row = database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string };
  database.prepare("UPDATE jobs SET application_type = 'EXTERNAL_ATS' WHERE id = ?").run(row.id);
  evaluateAndPersistMatch(row.id, { database, candidateId: LOCAL_CANDIDATE_ID });
  prepareApplication(row.id, { database });
  approveApplication(row.id, { database });
  saveCandidate(database, LOCAL_CANDIDATE_ID, {
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", addressCountry: "United States"
  });
  return row.id;
}

const EMAIL = "jordan@example.test";
const HOST = "careers-fixture.icims.com";
const LOGIN = `https://${HOST}/jobs/9101/intern/login?in_iframe=1`;
const NEXT: IcimsStepButtons = { next: "Next", submit: null, otherSubmit: null };
const LAST: IcimsStepButtons = { next: null, submit: "Submit", otherSubmit: null };
const CONFIRMATION = "Thank you for applying! Your application has been submitted successfully.";

const START_DATE: RawControl = { tag: "input", type: "text", id: "q_start", label: "What is your available start date?", required: true };
const BADGE: RawControl = { tag: "input", type: "text", id: "q_team", label: "Which fixture team would you most like to join?", required: true };
const RESUME: RawControl = { tag: "input", type: "file", id: "PortalProfileFields.Resume_File", label: "Resume", required: true };

type AppPage = { path: string; controls: RawControl[]; buttons: IcimsStepButtons; body: string };

/** iCIMS's application as modelled: Candidate Profile (resume), Questions, Review and Submit. */
function applicationPages(options: { unknown?: boolean } = {}): AppPage[] {
  return [
    { path: "candidate", controls: [RESUME], buttons: NEXT, body: "Candidate Profile\nResume\nFinish Later\nNext" },
    { path: "questions", controls: [START_DATE, ...(options.unknown ? [BADGE] : [])], buttons: NEXT, body: "Questions\nFinish Later\nNext" },
    { path: "submit", controls: [], buttons: LAST, body: "Review and Submit\nFinish Later\nSubmit" }
  ];
}

/** Shared by every page the run opens: whether the account exists on iCIMS's side, and what each account screen did. */
type World = { accountExists: boolean; emails: number; creates: number; signIns: number; signInCaptcha: boolean; showCreate: boolean };

const world = (): World => ({ accountExists: false, emails: 0, creates: 0, signIns: 0, signInCaptcha: false, showCreate: false });

type PageState = { screen: IcimsAccountScreen; index: number; nextClicks: number[]; submitClicks: number[]; stepNextClicks: number; submitted: boolean; filled: Map<string, string>; uploads: Map<string, string> };

/** An in-memory iCIMS career page: the account screens first, then the application in its content frame; nothing touches a browser. */
function icimsRunPage(shared: World, pages: AppPage[]) {
  const state: PageState = { screen: "email", index: 0, nextClicks: [], submitClicks: [], stepNextClicks: 0, submitted: false, filled: new Map(), uploads: new Map() };
  const current = () => pages[Math.min(state.index, pages.length - 1)]!;
  const inApplication = () => state.screen === "application";
  const icims: IcimsAccountSteps = {
    screen: async () => state.screen,
    submitEmail: async () => {
      shared.emails += 1;
      state.screen = shared.accountExists && !shared.showCreate ? "sign-in" : "create";
      return { accepted: [], result: "next", screen: state.screen };
    },
    createProfile: async (_input, _accept, beforeSubmit) => {
      beforeSubmit();
      shared.creates += 1;
      shared.accountExists = true;
      state.screen = "application";
      return { accepted: [], result: "next", screen: "application" };
    },
    signIn: async () => {
      shared.signIns += 1;
      if (shared.signInCaptcha) return { accepted: [], result: "error", kind: "captcha", message: "Please complete the CAPTCHA." };
      state.screen = "application";
      return { accepted: [], result: "next", screen: "application" };
    },
    openInNewTab: async () => {},
    goto: async () => {},
    contentText: async () => (inApplication() ? current().body : "")
  };
  const icimsApplication: IcimsApplicationSteps = {
    enter: async () => "frame",
    buttons: async () => current().buttons,
    clickNext: async (text) => {
      if (text !== current().buttons.next) return false;
      state.nextClicks.push(state.index + 1);
      state.index += 1;
      return true;
    },
    documentUrl: () => `https://${HOST}/jobs/9101/intern/${inApplication() ? current().path : "login"}?in_iframe=1`,
    nestedForms: async () => []
  };
  const page: BrowserPage & { icims: IcimsAccountSteps; icimsApplication: IcimsApplicationSteps; stepButtons(): Promise<StepButtons>; clickStepNext(text: string): Promise<boolean> } = {
    url: () => LOGIN,
    title: async () => "Fixture Robotics Careers",
    collectControls: async () => (inApplication()
      ? current().controls
      : [{ tag: "input", type: "email", id: "email", label: "Email", required: true }, { tag: "input", type: "submit", label: "Next" }]),
    bodyText: async () => (state.submitted ? CONFIRMATION : inApplication() ? current().body : "Enter Your Information\nEmail\nSoftware Powered by iCIMS"),
    visibleChallenge: async () => null,
    submitControlLabel: async () => (inApplication() && current().buttons.submit) || null,
    fillField: async (field: BrowserField, value: string) => { state.filled.set(`${state.index + 1}:${field.id}`, value); },
    chooseOption: async (field: BrowserField, option: string) => { state.filled.set(`${state.index + 1}:${field.id}`, option); },
    setChecked: async (field: BrowserField, checked: boolean) => { state.filled.set(`${state.index + 1}:${field.id}`, String(checked)); },
    uploadFile: async (field: BrowserField, path: string) => { state.uploads.set(`${state.index + 1}:${field.id}`, path); },
    clickSubmit: async () => {
      state.submitClicks.push(state.index + 1);
      state.submitted = true;
    },
    screenshot: async () => {},
    close: async () => {},
    // The generic several-page controls: the iCIMS walk never uses them.
    stepButtons: async () => ({ submit: false, next: "Next" }),
    clickStepNext: async () => {
      state.stepNextClicks += 1;
      return true;
    },
    icims,
    icimsApplication
  };
  return { page, state };
}

/** A factory that opens a fresh copy of the iCIMS page each time, sharing the account world. */
function opener(shared: World, pages: () => AppPage[]) {
  const opened: Array<ReturnType<typeof icimsRunPage>> = [];
  return {
    opened,
    openPage: async () => {
      const made = icimsRunPage(shared, pages());
      opened.push(made);
      return made.page;
    }
  };
}

const renderPdf = async () => ({ pages: 1 });
const QUICK = { timeoutMs: 2_000, pollMs: 10 };
const STANDING = { acceptDataConsent: true, signAttestations: true };

function setup(pages: () => AppPage[] = () => applicationPages()) {
  const database = disposableDatabase();
  const dataDir = disposableDataDir();
  const jobId = approvedJobId(database);
  const shared = world();
  const factory = opener(shared, pages);
  const accounts: IcimsAccountRuntime = { email: EMAIL, file: join(dataDir, "config", "icims-accounts.json"), mailbox: null };
  return { database, dataDir, jobId, shared, factory, accounts };
}

async function startAutomatic(context: ReturnType<typeof setup>) {
  const { database, dataDir, jobId, factory, accounts } = context;
  return startBrowserRun(jobId, LOGIN, {
    database, dataDir, automatic: true, voiceDrafter: null, pauseReviewer: null, renderPdf, openPage: factory.openPage,
    icimsAccounts: accounts, standingConsent: STANDING
  });
}

describe("iCIMS's application after the account step (Track 115)", () => {
  it("creates the account, walks the application to its submit page, and saves a run awaiting the submit (fails on the old code, which stopped)", async () => {
    const context = setup();
    const { database, dataDir, jobId, shared, factory, accounts } = context;
    const started = await startAutomatic(context);
    const { state } = factory.opened[0]!;
    expect(started.run.status).toBe("awaiting-approval");
    expect(started.run.decisions.map((decision) => decision.fieldId)).toEqual(["step-1::PortalProfileFields.Resume_File", "step-2::q_start"]);
    expect(started.run.suggestedAtsKind).toBe("icims");
    expect(started.run.atsConfirmed).toBe(false);
    expect(started.run.applicationUrl).toBe(LOGIN);
    expect(autoSubmitBlockers(started.run)).toEqual([]);
    expect(shared.creates).toBe(1);
    expect(getIcimsAccount(accounts.file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(state.uploads.has("1:PortalProfileFields.Resume_File")).toBe(true);
    expect(state.filled.get("2:q_start")).toBe("06/01/2027");
    expect(state.nextClicks).toEqual([1, 2]);
    expect(state.submitClicks).toEqual([]);
    expect(state.stepNextClicks).toBe(0);
    expect(readJobEvidence(dataDir, jobId).some((entry) => entry.outcome === "icims-application" && entry.runId === null)).toBe(true);
    expect(getBrowserRuns(jobId, database)[0]!.submissionApprovedAt).toBeNull();
    database.close();
  });

  it("pauses on an unknown question, then continues by signing in with the saved account (never creating one) to the submit page", async () => {
    const context = setup(() => applicationPages({ unknown: true }));
    const { database, dataDir, shared, factory, accounts } = context;
    const started = await startAutomatic(context);
    expect(started.run.status).toBe("paused-needs-input");
    expect(started.run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId)).toEqual(["step-2::q_team"]);
    expect(factory.opened[0]!.state.nextClicks).toEqual([1]);
    await answerRunPause(started.run.id, "step-2::q_team", "Fixture Robotics", false, { database });
    const continued = await continueBrowserRun(started.run.id, {
      database, dataDir, voiceDrafter: null, pauseReviewer: null, renderPdf, openPage: factory.openPage, icimsAccounts: accounts, standingConsent: STANDING
    });
    const { state } = factory.opened[1]!;
    expect(continued.run.status).toBe("awaiting-approval");
    expect(state.filled.get("2:q_team")).toBe("Fixture Robotics");
    expect(state.nextClicks).toEqual([1, 2]);
    expect(state.submitClicks).toEqual([]);
    expect(shared.creates).toBe(1);
    expect(shared.signIns).toBe(1);
    database.close();
  });

  it("submits under the auto-submit policy once, on the final Submit, and holds it as a possible submission", async () => {
    const context = setup();
    const { database, dataDir, jobId, shared, factory, accounts } = context;
    const started = await startAutomatic(context);
    const approved = approveRunSubmissionAutomatically(started.run.id, ["fixture"], { database });
    expect(approved.atsKind).toBe("icims");
    const submit = submitBrowserRun(started.run.id, {
      database, dataDir, renderPdf, openPage: factory.openPage, applicationRecord: null, policyApproval: true, submitWait: QUICK, icimsAccounts: accounts, standingConsent: STANDING
    });
    await expect(submit).rejects.toBeInstanceOf(SubmissionUnverified);
    const { state } = factory.opened[1]!;
    expect(state.submitClicks).toEqual([3]);
    expect(state.nextClicks).toEqual([1, 2]);
    expect(shared.creates).toBe(1);
    expect(shared.signIns).toBe(1);
    const after = getBrowserRuns(jobId, database)[0]!;
    expect(after.status).toBe("failed");
    expect(after.submissionApprovedAt).not.toBeNull();
    expect(getJobPosting(database, jobId)?.status).not.toBe("SUBMITTED");
    expect(readJobEvidence(dataDir, jobId).some((entry) => entry.runId === started.run.id)).toBe(true);
    database.close();
  });

  it("holds a policy submit, clicking nothing, when the submit page shows the final Submit beside Submit Profile (round 2; fails on the round-1 walk)", async () => {
    let opens = 0;
    const context = setup(() => {
      opens += 1;
      const pages = applicationPages();
      // The submit's reopened page draws Submit Profile beside the final Submit.
      if (opens > 1) pages[2] = { ...pages[2]!, buttons: { next: null, submit: "Submit Application", otherSubmit: "Submit Profile" }, body: "Review and Submit\nSubmit Profile\nSubmit Application" };
      return pages;
    });
    const { database, dataDir, jobId, factory, accounts } = context;
    const started = await startAutomatic(context);
    expect(started.run.status).toBe("awaiting-approval");
    approveRunSubmissionAutomatically(started.run.id, ["fixture"], { database });
    const submit = submitBrowserRun(started.run.id, {
      database, dataDir, renderPdf, openPage: factory.openPage, applicationRecord: null, policyApproval: true, submitWait: QUICK, icimsAccounts: accounts, standingConsent: STANDING
    });
    await expect(submit).rejects.toBeInstanceOf(SubmissionHeld);
    await expect(submit).rejects.toThrow('iCIMS shows both "Submit Application" and "Submit Profile"; the agent does not choose between submit controls');
    expect(factory.opened[1]!.state.submitClicks).toEqual([]);
    expect(factory.opened[1]!.state.nextClicks).toEqual([1, 2]);
    const after = getBrowserRuns(jobId, database)[0]!;
    expect(after.status).toBe("paused-needs-input");
    expect(after.submissionApprovedAt).toBeNull();
    expect(getJobPosting(database, jobId)?.status).not.toBe("SUBMITTED");
    database.close();
  });

  it("submits with the candidate's approval and records iCIMS's confirmation read in the content frame", async () => {
    const context = setup();
    const { database, dataDir, jobId, factory, accounts } = context;
    const started = await startAutomatic(context);
    confirmRunAts(started.run.id, "icims", { database });
    approveRunSubmission(started.run.id, undefined, { database });
    const submitted = await submitBrowserRun(started.run.id, {
      database, dataDir, renderPdf, openPage: factory.openPage, applicationRecord: null, submitWait: QUICK, icimsAccounts: accounts, standingConsent: STANDING
    });
    expect(submitted.status).toBe("submitted");
    expect(submitted.confirmationText).toContain("Thank you for applying");
    expect(factory.opened[1]!.state.submitClicks).toEqual([3]);
    expect(getJobPosting(database, jobId)?.status).toBe("SUBMITTED");
    database.close();
  });

  it("holds the submit with a CAPTCHA pause and the approval withdrawn when iCIMS shows a CAPTCHA on the sign-in, clicking nothing", async () => {
    const context = setup();
    const { database, dataDir, jobId, shared, factory, accounts } = context;
    const started = await startAutomatic(context);
    approveRunSubmissionAutomatically(started.run.id, ["fixture"], { database });
    shared.signInCaptcha = true;
    const submit = submitBrowserRun(started.run.id, {
      database, dataDir, renderPdf, openPage: factory.openPage, applicationRecord: null, policyApproval: true, submitWait: QUICK, icimsAccounts: accounts, standingConsent: STANDING
    });
    await expect(submit).rejects.toBeInstanceOf(SubmissionChallenged);
    await expect(submit).rejects.toThrow(/CAPTCHAs tab/);
    const after = getBrowserRuns(jobId, database)[0]!;
    expect(after.status).toBe("paused-needs-input");
    expect(after.submissionApprovedAt).toBeNull();
    expect(after.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId)).toEqual([CHALLENGE_FIELD_ID]);
    expect(factory.opened[1]!.state.submitClicks).toEqual([]);
    expect(factory.opened[1]!.state.nextClicks).toEqual([]);
    database.close();
  });

  it("leaves the run as it is when a submit without iCIMS account settings meets the sign-in", async () => {
    const context = setup();
    const { database, dataDir, jobId, factory } = context;
    const started = await startAutomatic(context);
    confirmRunAts(started.run.id, "icims", { database });
    approveRunSubmission(started.run.id, undefined, { database });
    const submit = submitBrowserRun(started.run.id, { database, dataDir, renderPdf, openPage: factory.openPage, applicationRecord: null, submitWait: QUICK, standingConsent: STANDING });
    await expect(submit).rejects.toThrow(`pnpm icims:account --site ${HOST}`);
    const after = getBrowserRuns(jobId, database)[0]!;
    expect(after.status).toBe("awaiting-approval");
    expect(after.submissionApprovedAt).not.toBeNull();
    expect(factory.opened[1]!.state.submitClicks).toEqual([]);
    database.close();
  });

  it("never creates an account on a continue or submit that meets iCIMS's create-profile form", async () => {
    const context = setup(() => applicationPages({ unknown: true }));
    const { database, dataDir, jobId, shared, factory, accounts } = context;
    const started = await startAutomatic(context);
    await answerRunPause(started.run.id, "step-2::q_team", "Fixture Robotics", false, { database });
    shared.showCreate = true;
    const continued = continueBrowserRun(started.run.id, {
      database, dataDir, voiceDrafter: null, pauseReviewer: null, renderPdf, openPage: factory.openPage, icimsAccounts: accounts, standingConsent: STANDING
    });
    await expect(continued).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(continued).rejects.toThrow(/only signs in with the saved account/);
    expect(shared.creates).toBe(1);
    expect(getBrowserRuns(jobId, database)[0]!.status).toBe("paused-needs-input");
    expect(factory.opened[1]!.state.nextClicks).toEqual([]);
    database.close();

    const fresh = setup();
    const ready = await startAutomatic(fresh);
    confirmRunAts(ready.run.id, "icims", { database: fresh.database });
    approveRunSubmission(ready.run.id, undefined, { database: fresh.database });
    fresh.shared.showCreate = true;
    const submit = submitBrowserRun(ready.run.id, {
      database: fresh.database, dataDir: fresh.dataDir, renderPdf, openPage: fresh.factory.openPage, applicationRecord: null, submitWait: QUICK,
      icimsAccounts: fresh.accounts, standingConsent: STANDING
    });
    await expect(submit).rejects.toThrow(/only signs in with the saved account/);
    expect(fresh.shared.creates).toBe(1);
    expect(fresh.factory.opened[1]!.state.submitClicks).toEqual([]);
    const held = getBrowserRuns(fresh.jobId, fresh.database)[0]!;
    expect(held.status).toBe("paused-needs-input");
    expect(held.submissionApprovedAt).toBeNull();
    expect(held.pauses.some((pause) => pause.fieldId === "icims-sign-in" && pause.status === "open")).toBe(true);
    fresh.database.close();
  });
});
