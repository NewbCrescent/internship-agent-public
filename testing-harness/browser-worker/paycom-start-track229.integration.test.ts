import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  LOCAL_CANDIDATE_ID,
  listProjectEvidenceProfiles,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveCandidate,
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";
import type { BrowserField, StandingConsentSettings } from "@internship-agent/domain";
import { recognizeForm, type BrowserPage, type PaycomContinueResult, type PaycomStartScreen, type PaycomStartSteps, type RawControl } from "@internship-agent/browser";
import {
  approveApplication,
  approveRunSubmission,
  AutomaticRunStopped,
  confirmRunAts,
  evaluateAndPersistMatch,
  getBrowserRuns,
  paycomStartPassedEvent,
  paycomStopReasons,
  prepareApplication,
  startBrowserRun,
  submitBrowserRun
} from "@internship-agent/agent";

/**
 * Track 229: Paycom's "Getting You Started" step through start and submit,
 * with in-memory pages whose `paycom` steps are scripted. The step's labels
 * and field ids were captured 2026-11-28 (Roto's run <run id>); the form
 * behind Continue To Application is modelled. Every name, host, and email is
 * fictional; nothing reads the real .env or database.
 */
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-paycom-step-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-paycom-step-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

function saveFact(database: DatabaseSync, key: "authorized_to_work" | "requires_sponsorship" | "available_start_date", scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

const EMAIL = "jordan@example.test";

/** The seeded posting as an external application, analyzed and prepared; approved unless `qualified`. */
function externalJob(database: DatabaseSync, stopAt: "approved" | "qualified", profile: { legalLastName?: string } = {}): string {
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
  if (stopAt === "approved") approveApplication(row.id, { database });
  saveCandidate(database, LOCAL_CANDIDATE_ID, {
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: "+1 555 0100", addressCountry: "United States",
    ...profile
  });
  return row.id;
}

const HOST = "paycomonline.net";
const PAYCOM = `https://${HOST}/v4/ats/web.php/portal/0123456789abcdef0123456789abcdef/jobs/1000001`;
// Labels and field ids captured 2026-11-28 from Paycom's "Getting You Started" step (Track 120's controls); the portal address is fictional.
const PAYCOM_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", id: "firstName", label: "Legal First Name", required: true },
  { tag: "input", type: "text", id: "lastName", label: "Legal Last Name", required: true },
  { tag: "input", type: "email", id: "email", label: "Email Address", required: true },
  { tag: "input", type: "email", id: "confirmEmail", label: "Confirm Email", required: true },
  { tag: "button", label: "Continue To Application" }
];
const PAYCOM_BODY = "Getting You Started\nLegal First Name\nLegal Last Name\nEmail Address\nConfirm Email\nContinue To Application";
// The application behind the step (modelled).
const FORM_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", id: "app-first", label: "First Name", required: true },
  { tag: "input", type: "text", id: "app-last", label: "Last Name", required: true },
  { tag: "input", type: "email", id: "app-email", label: "Email Address", required: true },
  { tag: "input", type: "tel", id: "app-phone", label: "Phone Number", required: true },
  { tag: "button", label: "Submit" }
];
const OLD_WALL = `Paycom asks for your name and email at ${HOST} ("Getting You Started") before its application, and the agent has no Paycom adapter yet. Apply in your own browser.`;
const DATA: StandingConsentSettings = { acceptDataConsent: true, signAttestations: false };

type Script = {
  /** What `paycom.screen()` reads (default "getting-started"). */
  screen?: PaycomStartScreen;
  /** What Continue To Application leads to (default "moved", which switches the page to the form). */
  next?: PaycomContinueResult;
  /** What the page shows when read back: the typed values (default), no values (the real page's text boxes), another Confirm Email, or no Confirm Email box. */
  readBack?: "values" | "none" | "other-confirm" | "missing-confirm";
  /** Without `paycom` steps (any other page adapter). */
  withoutSteps?: boolean;
};

/** An in-memory page at Paycom's Getting You Started step whose `paycom` steps follow the script. */
function paycomPage(script: Script = {}) {
  const typed: Array<[string, string]> = [];
  const filled = new Map<string, string>();
  const state = { url: PAYCOM, controls: PAYCOM_CONTROLS, body: PAYCOM_BODY, submitted: false };
  const calls = { screen: 0, continue: 0 };
  const title = "Robotics Software Intern - Fixture Robotics Careers";
  const paycom: PaycomStartSteps = {
    screen: async () => {
      calls.screen += 1;
      return script.screen ?? "getting-started";
    },
    continueToApplication: async () => {
      calls.continue += 1;
      const next = script.next ?? { result: "moved" };
      if (next.result === "moved") Object.assign(state, { controls: FORM_CONTROLS, body: "Contact Information\nFirst Name\nSubmit" });
      return next;
    }
  };
  const base: BrowserPage = {
    url: () => state.url,
    title: async () => title,
    collectControls: async () => state.controls,
    bodyText: async () => (state.submitted ? "Thank you! Your application was received." : state.body),
    fillField: async (field: BrowserField, value: string) => {
      typed.push([field.id, value]);
      filled.set(field.id, value);
    },
    chooseOption: async (field: BrowserField, option: string) => { filled.set(field.id, option); },
    setChecked: async (field: BrowserField, checked: boolean) => { filled.set(field.id, String(checked)); },
    uploadFile: async () => undefined,
    clickSubmit: async () => { state.submitted = true; },
    screenshot: async () => {},
    close: async () => {},
    readFields: async () => {
      const readBack = script.readBack ?? "values";
      return recognizeForm(state.url, title, state.controls).fields
        .filter((field) => !(readBack === "missing-confirm" && field.id === "confirmEmail"))
        .map((field): BrowserField => {
          if (readBack === "none") return field;
          if (readBack === "other-confirm" && field.id === "confirmEmail") return { ...field, currentValue: "someone@example.test" };
          const value = filled.get(field.id);
          return value ? { ...field, currentValue: value } : field;
        });
    }
  };
  const page: BrowserPage = script.withoutSteps ? base : Object.assign(base, { paycom });
  return { page, typed, filled, calls, state };
}

const start = (database: DatabaseSync, jobId: string, page: BrowserPage, automatic = true) =>
  startBrowserRun(jobId, PAYCOM, {
    database, dataDir: disposableDataDir(), automatic, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page,
    standingConsent: DATA, oracleEmailStep: null
  });

const eventDetails = (database: DatabaseSync, jobId: string) =>
  (database.prepare("SELECT detail FROM application_events WHERE job_id = ? ORDER BY rowid").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");

async function stoppedWith(run: Promise<unknown>): Promise<Error> {
  const caught = await run.then(() => null, (error: unknown) => error as Error);
  expect(caught).not.toBeNull();
  return caught!;
}

describe("Track 229: Paycom's Getting You Started step in a start run", () => {
  it("types the saved legal name and email, clicks Continue To Application once, and fills the form behind it", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified");
    const { page, typed, filled, calls } = paycomPage();
    const { run } = await start(database, jobId, page);
    expect(typed.slice(0, 4)).toEqual([["firstName", "Jordan"], ["lastName", "Rivera"], ["email", EMAIL], ["confirmEmail", EMAIL]]);
    expect(calls.continue).toBe(1);
    expect(filled.get("app-first")).toBe("Jordan");
    expect(filled.get("app-last")).toBe("Rivera");
    expect(filled.get("app-email")).toBe(EMAIL);
    expect(run.applicationUrl).toBe(PAYCOM);
    expect(getBrowserRuns(jobId, database)).toHaveLength(1);
    const events = eventDetails(database, jobId);
    expect(events.filter((detail) => detail === paycomStartPassedEvent(HOST))).toHaveLength(1);
    expect(events.some((detail) => detail.includes(EMAIL) || detail.includes("Rivera"))).toBe(false);
    database.close();
  });

  it("passes when the page reads its text boxes back without values (as the real page does)", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified");
    const { page, calls } = paycomPage({ readBack: "none" });
    await start(database, jobId, page);
    expect(calls.continue).toBe(1);
    expect(getBrowserRuns(jobId, database)).toHaveLength(1);
    database.close();
  });

  it.each([
    ["a password box", { result: "password" } as PaycomContinueResult, paycomStopReasons.account(HOST)],
    ["a verification-code box", { result: "code" } as PaycomContinueResult, paycomStopReasons.code(HOST)],
    ["a CAPTCHA", { result: "captcha", clicked: true } as PaycomContinueResult, paycomStopReasons.captchaAfter(HOST)],
    ["the step again", { result: "still-shown" } as PaycomContinueResult, paycomStopReasons.stuck(HOST)],
    ["no Continue To Application button", { result: "no-continue" } as PaycomContinueResult, paycomStopReasons.noContinue(HOST)]
  ])("stops on %s after Continue To Application, saving no run", async (_name, next, reason) => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified");
    const { page, calls } = paycomPage({ next });
    const error = await stoppedWith(start(database, jobId, page));
    expect(error).toBeInstanceOf(AutomaticRunStopped);
    expect(error.message).toBe(reason);
    expect(calls.continue).toBe(1);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });

  it("stops on a CAPTCHA shown on the step before anything is typed", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified");
    const { page, typed, calls } = paycomPage({ screen: "captcha" });
    const error = await stoppedWith(start(database, jobId, page));
    expect(error).toBeInstanceOf(AutomaticRunStopped);
    expect(error.message).toBe(paycomStopReasons.captchaBefore(HOST));
    expect(typed).toEqual([]);
    expect(calls.continue).toBe(0);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });

  it.each([["another Confirm Email value", "other-confirm"], ["no Confirm Email box", "missing-confirm"]] as const)(
    "stops before Continue To Application when the read-back shows %s",
    async (_name, readBack) => {
      const database = disposableDatabase();
      const jobId = externalJob(database, "qualified");
      const { page, calls } = paycomPage({ readBack });
      const error = await stoppedWith(start(database, jobId, page));
      expect(error.message).toBe(paycomStopReasons.notTyped(HOST));
      expect(calls.continue).toBe(0);
      expect(getBrowserRuns(jobId, database)).toEqual([]);
      database.close();
    }
  );

  it("stops before typing when the profile has no legal last name", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified", { legalLastName: "" });
    const { page, typed, calls } = paycomPage();
    const error = await stoppedWith(start(database, jobId, page));
    expect(error.message).toBe(paycomStopReasons.profile(HOST, ["legal last name"]));
    expect(error.message).toContain("legal last name");
    expect(typed).toEqual([]);
    expect(calls.screen).toBe(0);
    expect(calls.continue).toBe(0);
    database.close();
  });

  it("stops a candidate-started run with a plain error", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "approved");
    const { page } = paycomPage({ next: { result: "password" } });
    const error = await stoppedWith(start(database, jobId, page, false));
    expect(error).not.toBeInstanceOf(AutomaticRunStopped);
    expect(error.message).toBe(paycomStopReasons.account(HOST));
    database.close();
  });

  it("keeps the Track 77 wall on a page without the Paycom steps", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "qualified");
    const { page, typed } = paycomPage({ withoutSteps: true });
    const error = await stoppedWith(start(database, jobId, page));
    expect(error).toBeInstanceOf(AutomaticRunStopped);
    expect(error.message).toBe(OLD_WALL);
    expect(typed).toEqual([]);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });
});

describe("Track 229: Paycom's Getting You Started step on submit", () => {
  it("takes the step again on submit and submits; a stop there keeps the run waiting for approval", async () => {
    const database = disposableDatabase();
    const jobId = externalJob(database, "approved");
    const first = paycomPage();
    const { run } = await start(database, jobId, first.page, false);
    expect(run.status).toBe("awaiting-approval");
    confirmRunAts(run.id, "unknown", { database });
    approveRunSubmission(run.id, undefined, { database });

    const refused = paycomPage({ next: { result: "password" } });
    const failure = submitBrowserRun(run.id, {
      database, dataDir: disposableDataDir(), openPage: async () => refused.page, renderPdf: async () => ({ pages: 1 }),
      applicationRecord: null, securityCodeMailbox: null, standingConsent: DATA, oracleEmailStep: null,
      submitWait: { timeoutMs: 200, pollMs: 10 }
    });
    await expect(failure).rejects.toThrow(`${paycomStopReasons.account(HOST)} Nothing was submitted, and the run still waits for approval.`);
    const waiting = getBrowserRuns(jobId, database)[0]!;
    expect(waiting.status).toBe("awaiting-approval");
    expect(waiting.submissionApprovedAt).not.toBeNull();
    expect(refused.state.submitted).toBe(false);
    expect(refused.calls.continue).toBe(1);

    const moved = paycomPage();
    const submitted = await submitBrowserRun(run.id, {
      database, dataDir: disposableDataDir(), openPage: async () => moved.page, renderPdf: async () => ({ pages: 1 }),
      applicationRecord: null, securityCodeMailbox: null, standingConsent: DATA, oracleEmailStep: null,
      submitWait: { timeoutMs: 2_000, pollMs: 10 }
    });
    expect(moved.typed.slice(0, 4)).toEqual([["firstName", "Jordan"], ["lastName", "Rivera"], ["email", EMAIL], ["confirmEmail", EMAIL]]);
    expect(moved.calls.continue).toBe(1);
    expect(moved.filled.get("app-first")).toBe("Jordan");
    expect(moved.state.submitted).toBe(true);
    expect(submitted.status).toBe("submitted");
    database.close();
  });
});
