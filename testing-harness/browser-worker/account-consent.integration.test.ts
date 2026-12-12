import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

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
import {
  CONSENT_QUESTION,
  SIGNATURE_QUESTION,
  submitEvidenceRoot,
  type BrowserPage,
  type IcimsAccountScreen,
  type IcimsBoxContext,
  type IcimsAccountSteps,
  type IcimsProfileInput,
  type JobviteConsentOutcome,
  type RawControl
} from "@internship-agent/browser";
import {
  advancePipeline,
  approveApplication,
  AutomaticRunStopped,
  evaluateAndPersistMatch,
  getBrowserRuns,
  getIcimsAccount,
  IcimsAccountHeld,
  prepareApplication,
  putIcimsAccount,
  readJobEvidence,
  startBrowserRun,
  type IcimsAccountRuntime,
  type PipelineSettings
} from "@internship-agent/agent";

/**
 * Standing consent and attestations, Jobvite's Data Consent step, and iCIMS's
 * account step through browser runs with in-memory pages. Every name, host,
 * and email is fictional; nothing reads the real .env, mailbox, or accounts
 * file.
 */
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-account-consent-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-account-consent-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

type PageState = { url: string; controls: RawControl[]; body: string; title: string };

/** In-memory stand-in for a page: records fills, never touches a browser. */
function fakePage(initial: PageState): BrowserPage & { filled: Map<string, string>; uploads: Map<string, string>; state: PageState } {
  const filled = new Map<string, string>();
  const uploads = new Map<string, string>();
  const state = { ...initial };
  return {
    filled,
    uploads,
    state,
    url: () => state.url,
    title: async () => state.title,
    collectControls: async () => state.controls,
    bodyText: async () => state.body,
    fillField: async (field: BrowserField, value: string) => { filled.set(field.id, value); },
    chooseOption: async (field: BrowserField, option: string) => { filled.set(field.id, option); },
    setChecked: async (field: BrowserField, checked: boolean) => { filled.set(field.id, String(checked)); },
    uploadFile: async (field: BrowserField, path: string) => { uploads.set(field.id, path); },
    clickSubmit: async () => { throw new Error("no submit in these tests"); },
    screenshot: async () => {},
    close: async () => {}
  };
}

function saveFact(database: DatabaseSync, key: "authorized_to_work" | "requires_sponsorship" | "available_start_date", scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting, analyzed and (by default) approved, with fictional evidence. */
function approvedJobId(database: DatabaseSync, stopAt: "approved" | "qualified" = "approved"): string {
  seedDevelopmentData(database);
  // The automatic pipeline runs only on AI labels; the seed's rule labels stand in for them here.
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
  if (stopAt === "qualified") return row.id;
  prepareApplication(row.id, { database });
  approveApplication(row.id, { database });
  return row.id;
}

/** Fictional legal names; the account email is the seed's. */
const EMAIL = "jordan@example.test";
function saveProfile(database: DatabaseSync) {
  saveCandidate(database, LOCAL_CANDIDATE_ID, {
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", addressCountry: "United States"
  });
}

const eventDetails = (database: DatabaseSync, jobId: string) =>
  (database.prepare("SELECT detail FROM application_events WHERE job_id = ? ORDER BY rowid").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");

const OFF: StandingConsentSettings = { acceptDataConsent: false, signAttestations: false };
const DATA: StandingConsentSettings = { acceptDataConsent: true, signAttestations: false };
const ATTEST: StandingConsentSettings = { acceptDataConsent: false, signAttestations: true };
const BOTH: StandingConsentSettings = { acceptDataConsent: true, signAttestations: true };

const FORM_URL = "https://careers.fixturerobotics.example/jobs/1003/apply";
const CLO = "Fixture Robotics has my consent to retain my data for the purpose of considering me for employment and for up to 3 years thereafter.";
const CERTIFY = "I certify that the information in this application is true and complete, and I understand that false statements may result in disqualification.";
const SIGNATURE = "Electronic Signature (type your full legal name)";
const SIGNED_ON = "Date (MM/DD/YYYY)";
const US_PERSON = "I certify that I am a U.S. person under U.S. export-control regulations.";

function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()}`;
}

const start = (database: DatabaseSync, jobId: string, page: BrowserPage, standingConsent: StandingConsentSettings, extra: Partial<Parameters<typeof startBrowserRun>[2]> = {}) =>
  startBrowserRun(jobId, page.url(), {
    database, dataDir: disposableDataDir(), voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page, standingConsent, ...extra
  });

describe("standing data consent through a run", () => {
  const controls: RawControl[] = [
    { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
    { tag: "input", type: "checkbox", id: "retain", label: CLO, required: true },
    { tag: "button", label: "Submit application" }
  ];

  it("ticks a CLO-style data-retention box under the setting and logs the exact text", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    const page = fakePage({ url: FORM_URL, controls, body: "Apply", title: "Apply" });
    const { run } = await start(database, jobId, page, DATA);
    expect(page.filled.get("retain")).toBe("true");
    expect(run.decisions.find((decision) => decision.fieldId === "retain")).toMatchObject({
      action: "check", basis: { kind: "standing_consent", setting: "accept_data_consent", group: "data-retention", statement: CLO }
    });
    expect(run.pauses).toEqual([]);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${CLO}'`);
    database.close();
  });

  it("pauses the same box without the setting, leaves it untouched, and logs nothing", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    const page = fakePage({ url: FORM_URL, controls, body: "Apply", title: "Apply" });
    const { run } = await start(database, jobId, page, OFF);
    expect(page.filled.has("retain")).toBe(false);
    expect(run.pauses.map((pause) => [pause.fieldId, pause.question])).toEqual([["retain", CONSENT_QUESTION]]);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });
});

describe("standing attestations through a run", () => {
  const controls: RawControl[] = [
    { tag: "input", type: "checkbox", id: "certify", label: CERTIFY, required: true },
    { tag: "input", type: "text", id: "signature", label: SIGNATURE, required: true },
    { tag: "input", type: "text", id: "signed-on", label: SIGNED_ON, required: true },
    { tag: "input", type: "checkbox", id: "us-person", label: US_PERSON, required: true },
    { tag: "button", label: "Submit application" }
  ];

  it("signs with the saved legal name and today's date, logs each, and still pauses the U.S.-person statement", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const page = fakePage({ url: FORM_URL, controls, body: "Apply", title: "Apply" });
    const { run } = await start(database, jobId, page, BOTH);
    expect(page.filled.get("certify")).toBe("true");
    expect(page.filled.get("signature")).toBe("Jordan Rivera");
    expect(page.filled.get("signed-on")).toBe(today());
    expect(page.filled.has("us-person")).toBe(false);
    expect(run.pauses.map((pause) => pause.fieldId)).toEqual(["us-person"]);
    const events = eventDetails(database, jobId);
    expect(events).toContain(`Accepted attestation: '${CERTIFY}'`);
    expect(events).toContain(`Signed attestation: '${SIGNATURE}' — signed as Jordan Rivera`);
    expect(events).toContain(`Dated the signature: '${SIGNED_ON}' as ${today()}`);
    expect(events.some((detail) => detail.includes(US_PERSON))).toBe(false);
    database.close();
  });

  it("waits for the candidate on the signature without the attestation setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const page = fakePage({ url: FORM_URL, controls, body: "Apply", title: "Apply" });
    const { run } = await start(database, jobId, page, DATA);
    expect(page.filled.has("signature")).toBe(false);
    expect(page.filled.has("certify")).toBe(false);
    expect(run.pauses.find((pause) => pause.fieldId === "signature")?.question).toBe(SIGNATURE_QUESTION);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Signed attestation") || detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });
});

describe("Jobvite's Data Consent step", () => {
  const APPLY = "https://jobs.jobvite.com/fixturerobotics/job/oFixture2/apply";
  const POLICY = "Fixture Robotics processes and stores your application data to consider you for employment.";
  function jobvitePage() {
    const page = fakePage({
      url: APPLY,
      title: "Fixture Robotics Careers",
      body: "Data Consent\nLocation of Residence and Language:\nAccept\nPowered by Jobvite",
      controls: [
        { tag: "select", id: "jv-country-select", label: "Location of Residence and Language:", required: true, options: ["US Based Applicants (English)", "Other (English)"] },
        { tag: "button", label: "Accept" }
      ]
    });
    const calls: string[][] = [];
    const jobviteConsent = async (choose: (options: string[]) => string | null): Promise<JobviteConsentOutcome> => {
      const options = ["US Based Applicants (English)", "Other (English)"];
      calls.push(options);
      const residence = choose(options);
      if (!residence) return { result: "no-residence", options };
      Object.assign(page.state, {
        url: `${APPLY}/consent`,
        body: "Software Intern\nFirst Name\nLast Name\nEmail\nResume\nSend Application",
        controls: [
          { tag: "input", type: "text", id: "firstName", label: "First Name", required: true },
          { tag: "input", type: "text", id: "lastName", label: "Last Name", required: true },
          { tag: "input", type: "email", id: "email", label: "Email", required: true },
          { tag: "input", type: "file", id: "resume", label: "Resume", required: true },
          { tag: "button", label: "Send Application" }
        ]
      });
      return { result: "accepted", residence, policyText: POLICY, acceptText: "Accept" };
    };
    return Object.assign(page, { jobviteConsent, calls });
  }

  it("chooses the residence from the profile country, accepts, logs the policy text, and fills the form behind it", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const page = jobvitePage();
    const { run } = await start(database, jobId, page, DATA, { automatic: true });
    expect(page.calls).toHaveLength(1);
    expect(page.filled.get("firstName")).toBe("Jordan");
    expect(page.filled.get("email")).toBe(EMAIL);
    expect(run.applicationUrl).toBe(APPLY);
    expect(getBrowserRuns(jobId, database)).toHaveLength(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${POLICY}' (Jobvite Data Consent at jobs.jobvite.com; residence "US Based Applicants (English)")`);
    database.close();
  });

  it("keeps today's stop without the setting: the step is never taken and no run is saved", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const page = jobvitePage();
    const stopped = start(database, jobId, page, ATTEST, { automatic: true });
    await expect(stopped).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(stopped).rejects.toThrow(/Jobvite asks you to accept its data-consent policy at jobs\.jobvite\.com/);
    expect(page.calls).toEqual([]);
    expect(page.filled.size).toBe(0);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });
});

describe("iCIMS's account step on an automatic run", () => {
  const HOST = "careers-fixture.icims.com";
  const LOGIN = `https://${HOST}/jobs/9001/intern/login?in_iframe=1`;
  const GDPR = "I consent to Fixture Robotics collecting, processing and storing my personal data for recruitment purposes as described in its privacy policy. I agree";
  const loginControls: RawControl[] = [
    { tag: "input", type: "email", id: "email", label: "Email", required: true },
    { tag: "input", type: "checkbox", id: "accept_gdpr", label: "I agree", required: true },
    { tag: "input", type: "submit", label: "Next" }
  ];

  // Track 133: `declined` is the option the step chose in iCIMS's data-retention preference list.
  function icimsPage(file: string, mode: "new" | "existing", statement = GDPR, box?: IcimsBoxContext, declined?: string[]) {
    const page = fakePage({ url: LOGIN, title: "Fixture Robotics Careers", controls: loginControls, body: `Enter Your Information\nEmail\nI agree\nSoftware Powered by iCIMS` });
    const state = { screen: "email" as IcimsAccountScreen, creates: 0, signIns: 0, savedFirst: false, typed: [] as string[] };
    const icims: IcimsAccountSteps = {
      screen: async () => state.screen,
      submitEmail: async (email, accept) => {
        state.typed.push(email);
        if (!accept(statement, box)) return { accepted: [], result: "consent-needed", statement };
        state.screen = mode === "existing" ? "sign-in" : "create";
        return declined ? { accepted: [statement], declined, result: "next", screen: state.screen } : { accepted: [statement], result: "next", screen: state.screen };
      },
      createProfile: async (input: IcimsProfileInput, _accept, beforeSubmit) => {
        const before = getIcimsAccount(file, HOST);
        beforeSubmit();
        const atSubmit = getIcimsAccount(file, HOST);
        state.savedFirst = before?.password === input.password && atSubmit?.account === "pending" && atSubmit.password === input.password;
        state.typed.push(input.firstName, input.lastName);
        state.creates += 1;
        state.screen = "application";
        page.state.body = `Candidate Profile\nSigned in as ${EMAIL}\nAddress\nResume\nNext`;
        return { accepted: [], result: "next", screen: "application" };
      },
      signIn: async () => {
        state.signIns += 1;
        return { accepted: [], result: "error", kind: "wrong-password", message: "The password you entered is incorrect." };
      },
      openInNewTab: async () => {},
      goto: async () => {}
    };
    return Object.assign(page, { icims, icimsState: state });
  }

  const accountsFile = () => join(disposableDataDir(), "config", "icims-accounts.json");
  const runtimeFor = (file: string): IcimsAccountRuntime => ({ email: EMAIL, file, mailbox: null });

  it("creates the account with the password saved first, then stops at iCIMS's application with evidence and no run", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new");
    const logs: string[] = [];
    for (const level of ["log", "warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(" ")); });
    const stopped = startBrowserRun(jobId, LOGIN, {
      database, dataDir, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page,
      automatic: true, icimsAccounts: runtimeFor(file), standingConsent: DATA
    });
    await expect(stopped).rejects.toBeInstanceOf(AutomaticRunStopped);
    const message = await stopped.catch((error: Error) => error.message);
    expect(message).toContain(HOST);
    expect(message).toContain(`pnpm icims:account --site ${HOST}`);
    expect(page.icimsState.savedFirst).toBe(true);
    expect(page.icimsState.creates).toBe(1);
    expect(page.icimsState.typed).toEqual([EMAIL, "Jordan", "Rivera"]);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = getIcimsAccount(file, HOST)!;
    expect(saved).toMatchObject({ host: HOST, email: EMAIL, account: "created", hold: null });
    expect(saved.password).toMatch(/^.{16}$/);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    const events = eventDetails(database, jobId);
    expect(events).toContain(`Accepted data consent: '${GDPR}' (iCIMS email step at ${HOST})`);
    expect(events).toContain(`iCIMS ${HOST}: account created with your email; the password is saved locally.`);
    expect(events.some((detail) => detail.startsWith("iCIMS evidence saved (icims-application)"))).toBe(true);
    const evidence = readJobEvidence(dataDir, jobId);
    expect(evidence.map((entry) => [entry.outcome, entry.runId])).toEqual([["icims-application", null]]);
    // Neither the password nor the account email reaches errors, events, evidence, or the console; nor the legal name the console or errors.
    const evidenceFiles = readdirSync(submitEvidenceRoot(dataDir, jobId), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8")).join("\n");
    const rows = JSON.stringify(["application_events", "browser_runs"].map((table) => database.prepare(`SELECT * FROM ${table}`).all()));
    for (const secret of [saved.password!, EMAIL]) {
      expect(message).not.toContain(secret);
      expect(rows).not.toContain(secret);
      expect(evidenceFiles).not.toContain(secret);
      expect(logs.join("\n")).not.toContain(secret);
    }
    expect(message).not.toContain("Rivera");
    expect(logs.join("\n")).not.toContain("Rivera");
    database.close();
  });

  const NOTICE = "I confirm I have read the Candidate Data Privacy Notice linked below.";
  const automaticIcims = (database: DatabaseSync, jobId: string, page: BrowserPage, file: string, standingConsent: StandingConsentSettings) => startBrowserRun(jobId, LOGIN, {
    database, dataDir: disposableDataDir(), voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page,
    automatic: true, icimsAccounts: runtimeFor(file), standingConsent
  });

  it("ticks a privacy-notice acknowledgment under the attestation setting and logs it as an attestation", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", NOTICE);
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted attestation: '${NOTICE}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("holds the same acknowledgment as attestation-setting with the data-consent setting alone", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", NOTICE);
    const stopped = automaticIcims(database, jobId, page, file, DATA);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing attestation setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("attestation-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("keeps a bare \"I accept\" held as unknown consent with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept");
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 117 (wording shape captured 2026-12-01 at an iCIMS career site's #gdpr_container; names fictional).
  const PROCESSING = "When you apply for a position at Fixture Mission Systems, we will collect and process personal information about you which is necessary for the recruiting and hiring process. Your personal information may be retained and used by Fixture Mission Systems for the purpose of considering your qualifications for employment, as required by law. To read our Privacy Policy and/or GDPR Policy, click HERE. You must provide your acknowledgment and agree to these terms before you can continue to submit your profile. I agree";
  const WHOLE: IcimsBoxContext = { label: "I agree", wholeBlock: true };

  it("ticks a bare \"I agree\" under a personal-data notice read as the box's whole block under the data-consent setting, logging the whole text", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", PROCESSING, WHOLE);
    await expect(automaticIcims(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${PROCESSING}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("holds the same notice as consent-setting without the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", PROCESSING, WHOLE);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("keeps the same notice held as unknown consent when it was not read as the box's whole block", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", PROCESSING, { label: "I agree", wholeBlock: false });
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 119 (iCIMS's own description, captured 2026-12-01 at hq-lifeway.icims.com's #gdpr_container; no names).
  const SR = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
  const DESCRIBED: IcimsBoxContext = { label: "I accept", wholeBlock: false, described: { blockText: "I accept", description: SR } };

  it("ticks a bare \"I accept\" described only by iCIMS's consent-to-processing text under the data-consent setting, logging the description", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", DESCRIBED);
    await expect(automaticIcims(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${SR}' (iCIMS email step at ${HOST}; box "I accept", described only by iCIMS's screen-reader text)`);
    database.close();
  });

  it("holds the same box as consent-setting without the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", DESCRIBED);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("keeps the box held as unknown consent when its description is any other wording", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const other: IcimsBoxContext = {
      label: "I accept",
      wholeBlock: false,
      described: { blockText: "I accept", description: "You must indicate that you have read and accept the Privacy/GDPR Policy before you can continue." }
    };
    const page = icimsPage(file, "new", "I accept", other);
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 228 (captured 2026-12-12 at an iCIMS career site's #gdpr_container and the run's own inspection; names fictional):
  // a bare "I accept" whose whole block is only an employer's applicant notice title and iCIMS's acceptance prompt.
  const APPLICANT = "Fixture Foods Applicant Notice Please indicate your acceptance below: I accept";
  const APPLICANT_BOX: IcimsBoxContext = { label: "I accept", wholeBlock: true, described: { blockText: APPLICANT, description: SR } };

  it("ticks a bare \"I accept\" under an employer's applicant notice described by iCIMS's consent-to-processing text under both settings, logging the block and the description", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", APPLICANT, APPLICANT_BOX);
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent and attestation: '${APPLICANT}' (iCIMS email step at ${HOST}; the box is described by iCIMS's screen-reader text '${SR}')`);
    database.close();
  });

  it("holds the applicant-notice box as attestation-setting without the attestation setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", APPLICANT, APPLICANT_BOX);
    const stopped = automaticIcims(database, jobId, page, file, DATA);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing attestation setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("attestation-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("holds the described applicant-notice box as consent-setting without the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", APPLICANT, APPLICANT_BOX);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("ticks the applicant-notice box with no description under the attestation setting alone, logging the block", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", APPLICANT, { label: "I accept", wholeBlock: true });
    await expect(automaticIcims(database, jobId, page, file, ATTEST)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted attestation: '${APPLICANT}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("keeps a heading-only block held as unknown consent with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const heading = "Please indicate your acceptance below: I accept";
    const page = icimsPage(file, "new", heading, { label: "I accept", wholeBlock: true, described: { blockText: heading, description: SR } });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/which is not a data-processing consent the agent may accept/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  it("keeps an applicant notice bundling a marketing opt-in held with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const bundled = "Fixture Foods Applicant Notice Sign me up for job alerts and marketing emails. I accept";
    const page = icimsPage(file, "new", bundled, { label: "I accept", wholeBlock: true, described: { blockText: bundled, description: SR } });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/which bundles a marketing opt-in the agent never accepts/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  it("keeps an applicant notice holding a statement of fact held with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const fact = "Fixture Foods Applicant Notice I am a U.S. citizen. I accept";
    const page = icimsPage(file, "new", fact, { label: "I accept", wholeBlock: true, described: { blockText: fact, description: SR } });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/which is not a data-processing consent the agent may accept/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  it("keeps the applicant-notice box held as unknown consent when its description is any other wording", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const other = "You must indicate that you have read and accept the Privacy/GDPR Policy before you can continue.";
    const page = icimsPage(file, "new", APPLICANT, { label: "I accept", wholeBlock: true, described: { blockText: APPLICANT, description: other } });
    await expect(automaticIcims(database, jobId, page, file, BOTH)).rejects.toBeInstanceOf(IcimsAccountHeld);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 128 (modelled Dec-02 TRC shape; names fictional): the statement the div/span fallback reads from the
  // acknowledgement container, ticked under the data-consent setting alone with the whole text logged.
  const TRC_ACK = "Acknowledgement \u2014 I have reviewed and agree with the terms and coniditions of the Privacy Notice above. I accept";
  const TRC_BOX: IcimsBoxContext = { label: "I accept", wholeBlock: false };

  it("ticks a TRC-shaped acknowledgement read from a preceding div/span under the data-consent setting alone, logging the whole text", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", TRC_ACK, TRC_BOX);
    await expect(automaticIcims(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${TRC_ACK}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("holds the same acknowledgement as consent-setting without the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", TRC_ACK, TRC_BOX);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  // Track 128 (modelled Dec-02 Keysight shape; names fictional): a notice bundling a promo-email sentence stays
  // held as unknown consent with both settings on, nothing created.
  const KEY_LONG = "With your consent, we will use your contact information to send you promotional emails about job opportunities; you may withdraw at any time via Manage Email Subscriptions. After reading, please Accept. I accept";

  it("keeps a notice bundling a promo-email sentence held as unknown consent with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", KEY_LONG, { label: "I accept", wholeBlock: false });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    // Track 133: a bundled marketing opt-in is the candidate's choice, not an unknown consent the agent should learn.
    await expect(stopped).rejects.toThrow(/which bundles a marketing opt-in the agent never accepts, so applying is your choice/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 133 (captured 2026-12-02 at epsilon-publicisgroupe.icims.com's #gdpr_container; names fictional): a box whose own
  // block shows only "I accept", described by iCIMS's consent-to-processing sentence, beside a notice and iCIMS's
  // data-retention preference list.
  const PUB_NOTICE =
    "Please review our privacy notice here: Fixture Groupe Global Privacy Notice *Should you wish to be contacted for further positions, your personal data will be kept for a period of 2 years from the end of the recruitment process. You can withdraw your consent any time from the Data Subject Requests page on your candidate dashboard. Please indicate your preference regarding your application.";
  const ONLY = "I’m applying for this job opportunity only.";
  const PUB_BOX = (notice: string): IcimsBoxContext => ({ label: "I accept", wholeBlock: false, described: { blockText: "I accept", description: SR, notice } });

  it("ticks a described box beside a notice and logs the notice and the this-job-only preference under the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", PUB_BOX(PUB_NOTICE), [ONLY]);
    await expect(automaticIcims(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    const events = eventDetails(database, jobId);
    expect(events).toContain(`Accepted data consent: '${SR}' (iCIMS email step at ${HOST}; box "I accept", described by iCIMS's screen-reader text under the notice '${PUB_NOTICE}')`);
    expect(events).toContain(`Chose '${ONLY}' in iCIMS's data-retention preference (iCIMS email step at ${HOST}); the agent never agrees to be contacted for further positions.`);
    expect(events.filter((detail) => detail.startsWith("Chose "))).toHaveLength(1);
    database.close();
  });

  it("holds the same box as consent-setting without the data-consent setting, logging nothing", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", PUB_BOX(PUB_NOTICE), [ONLY]);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted") || detail.startsWith("Chose "))).toBe(false);
    database.close();
  });

  it("keeps the box held as unknown consent when its notice adds a newsletter", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", PUB_BOX(`${PUB_NOTICE} We will also send you our newsletter.`), [ONLY]);
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/which is not a data-processing consent the agent may accept/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  // Track 133 (captured 2026-12-02 at careers-keysight.icims.com; names fictional): the box's own block is a privacy
  // statement over 600 characters whose middle bundles a promotional-email consent.
  const LONG_INTRO =
    "Fixture Instruments Job Candidate Privacy Statement. This statement explains how Fixture Instruments collects, uses, and shares the personal information of job candidates. We collect the information you give us in your application, such as your name, contact details, resume, and answers to application questions. We use this information to assess your application, to communicate with you about the recruiting process, and to comply with legal obligations. We share it with our affiliates and service providers who help us run the recruiting process, under contracts that protect it.";
  const PROMO =
    "In addition, with your consent, we will use your contact information to send you promotional emails about job opportunities or other recruiting initiatives that Fixture Instruments may offer. You may withdraw this consent at any time by navigating to “Manage Email Subscriptions” from your Dashboard.";
  const LONG_OUTRO = "We keep your information for as long as needed for the recruiting process and as required by law. After reading, please Accept I accept";
  const KEYSIGHT_LONG = `${LONG_INTRO} ${PROMO} ${LONG_OUTRO}`;
  const MARKETING_HOLD = /which bundles a marketing opt-in the agent never accepts, so applying is your choice/;

  it("holds a box whose long block bundles a promotional-email consent as the candidate's choice with both settings on", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept", { label: "I accept", wholeBlock: false, longBlock: KEYSIGHT_LONG });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(MARKETING_HOLD);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("vetoes an excerpt the agent would accept when the long block bundles a promotional-email consent", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", TRC_ACK, { label: "I accept", wholeBlock: false, longBlock: KEYSIGHT_LONG });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(MARKETING_HOLD);
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("keeps today's hold for a long block with a statement of fact, and for one with neither marketing nor fact", async () => {
    for (const longBlock of [`${LONG_INTRO} By checking the box you certify that you are a U.S. citizen. ${LONG_OUTRO}`, `${LONG_INTRO} ${LONG_OUTRO}`]) {
      const database = disposableDatabase();
      const jobId = approvedJobId(database);
      saveProfile(database);
      const file = accountsFile();
      const page = icimsPage(file, "new", "I accept", { label: "I accept", wholeBlock: false, longBlock });
      const stopped = automaticIcims(database, jobId, page, file, BOTH);
      await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
      await expect(stopped).rejects.toThrow(/which is not a data-processing consent the agent may accept/);
      expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
      expect(page.icimsState.creates).toBe(0);
      database.close();
    }
  });

  it("keeps iCIMS's content-frame text in a hold's evidence", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", "I accept");
    const FRAME_TEXT = "Enter Your Information Email Please review our privacy notice here: Fixture Groupe Global Privacy Notice I accept";
    page.icims.contentText = async () => FRAME_TEXT;
    const stopped = startBrowserRun(jobId, LOGIN, {
      database, dataDir, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page,
      automatic: true, icimsAccounts: runtimeFor(file), standingConsent: BOTH
    });
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    const evidence = readJobEvidence(dataDir, jobId);
    expect(evidence.map((entry) => entry.outcome)).toEqual(["icims-account"]);
    expect(evidence[0]!.text).toContain(FRAME_TEXT);
    database.close();
  });

  // Track 138: privacy-policy label naming company initials ("W. R.") must not stop at the period.
  const INITIALS_POLICY = "Yes, I agree to W. R. Fixture Corporation Candidate Data Privacy Policy";
  const INITIALS_BOX: IcimsBoxContext = { label: INITIALS_POLICY, wholeBlock: false, longBlock: null };

  it("ticks a privacy-policy box naming company initials under data consent and logs the exact label", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", INITIALS_POLICY, INITIALS_BOX);
    await expect(automaticIcims(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    expect(eventDetails(database, jobId)).toContain(`Accepted data consent: '${INITIALS_POLICY}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("holds the same initials privacy-policy box as consent-setting without data consent", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const page = icimsPage(file, "new", INITIALS_POLICY, INITIALS_BOX);
    const stopped = automaticIcims(database, jobId, page, file, ATTEST);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/only under your standing data-consent setting/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-setting");
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("keeps the initials privacy-policy box held as unknown consent when bundled with a marketing opt-in", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const file = accountsFile();
    const statement = `${INITIALS_POLICY} and to receive marketing emails`;
    const page = icimsPage(file, "new", statement, { label: statement, wholeBlock: false, longBlock: null });
    const stopped = automaticIcims(database, jobId, page, file, BOTH);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(MARKETING_HOLD);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("consent-unknown");
    expect(page.icimsState.creates).toBe(0);
    database.close();
  });

  it("keeps today's stop without the iCIMS opt-in, never taking the account step", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveProfile(database);
    const page = icimsPage(accountsFile(), "new");
    const stopped = start(database, jobId, page, BOTH, { automatic: true });
    await expect(stopped).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(stopped).rejects.toThrow(/iCIMS needs an account at careers-fixture\.icims\.com/);
    expect(page.icimsState.typed).toEqual([]);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });

  it("waits on an existing account with no saved password, and the next pass opens no browser", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = approvedJobId(database, "qualified");
    prepareApplication(jobId, { database });
    database.prepare("UPDATE jobs SET source_url = ?, external_application_url = ? WHERE id = ?").run(LOGIN, LOGIN, jobId);
    const file = accountsFile();
    const page = icimsPage(file, "existing");
    const settings: PipelineSettings = { minFit: 0, autoApply: true, icimsAccounts: { email: EMAIL, file, mailbox: null } };
    // The pipeline reads the candidate's standing data-consent setting from the environment.
    vi.stubEnv("INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT", "1");
    const first = await advancePipeline({ database, dataDir, settings, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page });
    const held = `iCIMS ${HOST}: an iCIMS account exists for your email at ${HOST} but no password is saved. Sign in at ${HOST} yourself, then start the run yourself.`;
    expect(first.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: held }]);
    expect(first.started).toEqual([]);
    expect(page.icimsState.signIns).toBe(0);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("exists-no-password");
    expect(eventDetails(database, jobId)).toContain(`Automatic browser run waiting: ${held}`);
    const opened = vi.fn(async (): Promise<BrowserPage> => { throw new Error("must not open a browser while the host is held"); });
    const second = await advancePipeline({ database, dataDir, settings, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: opened });
    expect(opened).not.toHaveBeenCalled();
    expect(second.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: held }]);
    expect(readJobEvidence(dataDir, jobId).map((entry) => entry.outcome)).toEqual(["icims-account"]);
    database.close();
  });

  it("keeps a posting on the employer's careers site waiting on its held iCIMS host without opening a browser", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = approvedJobId(database, "qualified");
    prepareApplication(jobId, { database });
    // The posting sits on the employer's own careers site; its Apply leads to the iCIMS host (the page fake reports LOGIN).
    const CAREERS = "https://careers.fixturerobotics.example/jobs/1004?icims=1";
    database.prepare("UPDATE jobs SET source_url = ?, external_application_url = ? WHERE id = ?").run(CAREERS, CAREERS, jobId);
    const file = accountsFile();
    const page = icimsPage(file, "existing");
    const settings: PipelineSettings = { minFit: 0, autoApply: true, icimsAccounts: { email: EMAIL, file, mailbox: null } };
    vi.stubEnv("INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT", "1");
    const first = await advancePipeline({ database, dataDir, settings, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page });
    const held = `iCIMS ${HOST}: an iCIMS account exists for your email at ${HOST} but no password is saved. Sign in at ${HOST} yourself, then start the run yourself.`;
    expect(first.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: held }]);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("exists-no-password");
    const opened = vi.fn(async (): Promise<BrowserPage> => { throw new Error("must not open a browser while the host is held"); });
    const second = await advancePipeline({ database, dataDir, settings, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: opened });
    expect(opened).not.toHaveBeenCalled();
    expect(second.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: held }]);
    expect(readJobEvidence(dataDir, jobId).map((entry) => entry.outcome)).toEqual(["icims-account"]);
    database.close();
  });

  it("Track 164: keeps a CAPTCHA hold another run left on the iCIMS host after the pass checked it, typing nothing", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = approvedJobId(database, "qualified");
    prepareApplication(jobId, { database });
    // The posting sits on the employer's own careers site, so the pass's gate cannot know its iCIMS host; another run holds that
    // host for a CAPTCHA while this run opens (careers-reyescocacola.icims.com, 2026-12-04: 13 s apart).
    const CAREERS = "https://careers.fixturerobotics.example/jobs/1005?icims=1";
    database.prepare("UPDATE jobs SET source_url = ?, external_application_url = ? WHERE id = ?").run(CAREERS, CAREERS, jobId);
    const file = accountsFile();
    const page = icimsPage(file, "new");
    const held = `iCIMS ${HOST}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${HOST} yourself.`;
    const at = "2026-12-04T22:48:34.000Z";
    const openPage = async (): Promise<BrowserPage> => {
      putIcimsAccount(file, { host: HOST, email: EMAIL, password: null, account: null, hold: { kind: "captcha", reason: held, at, attempts: 1 }, createdAt: at, updatedAt: at });
      return page;
    };
    const settings: PipelineSettings = { minFit: 0, autoApply: true, icimsAccounts: { email: EMAIL, file, mailbox: null } };
    vi.stubEnv("INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT", "1");
    const first = await advancePipeline({ database, dataDir, settings, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage });
    expect(first.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: held }]);
    expect(getIcimsAccount(file, HOST)?.hold).toEqual({ kind: "captcha", reason: held, at, attempts: 1 });
    expect(page.icimsState.typed).toEqual([]);
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId)).toContain(`Automatic browser run waiting: ${held}`);
    database.close();
  });
});

describe("iCIMS's residency box on the email step (Track 213)", () => {
  // Track 213 (markup captured 2026-12-11 at two iCIMS career sites; the state, the law's name, and the host fictional):
  // iCIMS's residency box (#eu_resident) is answered from the saved address; checking it reveals a CCPA notice above a bare "I accept".
  const HOST = "careers-fixture-residency.icims.com";
  const LOGIN = `https://${HOST}/jobs/9002/intern/login?in_iframe=1`;
  const RESIDENCY_LABEL = "If you are a Colorado resident, please check this box";
  const RESIDENCY_DESC = "Indicate whether or not you are a Colorado resident.";
  const CCPA_STATEMENT = "Colorado residents please click on this link to receive an important Notice regarding the Fixture State Consumer Privacy Act. I accept";
  const loginControls: RawControl[] = [
    { tag: "input", type: "email", id: "email", label: "Email", required: true },
    { tag: "input", type: "checkbox", id: "eu_resident", label: RESIDENCY_LABEL, required: true },
    { tag: "input", type: "submit", label: "Next" }
  ];

  /** A fake email step that asks the residency decision first, then (when checked) the revealed CCPA box, the way iCIMS's page does. */
  function residencyPage() {
    const page = fakePage({ url: LOGIN, title: "Fixture Robotics Careers", controls: loginControls, body: `Enter Your Information\nEmail\n${RESIDENCY_LABEL}\nSoftware Powered by iCIMS` });
    const state = { screen: "email" as IcimsAccountScreen, creates: 0, typed: [] as string[] };
    const icims: IcimsAccountSteps = {
      screen: async () => state.screen,
      submitEmail: async (email, accept, _wait, residency) => {
        const decision = residency ? residency({ label: RESIDENCY_LABEL, description: RESIDENCY_DESC }) : null;
        if (decision === null) return { accepted: [], result: "residency-unknown", label: RESIDENCY_LABEL };
        const answered = [{ label: RESIDENCY_LABEL, checked: decision === "check" }];
        if (decision === "check" && !accept(CCPA_STATEMENT, { label: "I accept", wholeBlock: true })) {
          return { accepted: [], result: "consent-needed", statement: CCPA_STATEMENT };
        }
        state.typed.push(email);
        state.screen = "create";
        return { accepted: decision === "check" ? [CCPA_STATEMENT] : [], residency: answered, result: "next", screen: "create" };
      },
      createProfile: async (input: IcimsProfileInput, _accept, beforeSubmit) => {
        beforeSubmit();
        state.typed.push(input.firstName, input.lastName);
        state.creates += 1;
        state.screen = "application";
        page.state.body = `Candidate Profile\nAddress\nResume\nNext`;
        return { accepted: [], result: "next", screen: "application" };
      },
      signIn: async () => ({ accepted: [], result: "no-answer" }),
      openInNewTab: async () => {},
      goto: async () => {}
    };
    return Object.assign(page, { icims, icimsState: state });
  }

  /** Fictional legal names and a fictional saved address. */
  function saveResidentProfile(database: DatabaseSync, addressRegion: string | undefined, addressCountry: string | undefined) {
    saveCandidate(database, LOCAL_CANDIDATE_ID, {
      fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera",
      ...(addressRegion !== undefined ? { addressRegion } : {}), ...(addressCountry !== undefined ? { addressCountry } : {})
    });
  }

  const run = (database: DatabaseSync, jobId: string, page: BrowserPage, file: string, standingConsent: StandingConsentSettings) => startBrowserRun(jobId, LOGIN, {
    database, dataDir: disposableDataDir(), voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage: async () => page,
    automatic: true, icimsAccounts: { email: EMAIL, file, mailbox: null }, standingConsent
  });
  const accountsFile = () => join(disposableDataDir(), "config", "icims-accounts.json");

  it("checks the box for a saved address in the state it names, logs it, and accepts the revealed CCPA notice under the data-consent setting", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveResidentProfile(database, "Colorado", "United States");
    const file = accountsFile();
    const page = residencyPage();
    await expect(run(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    expect(page.icimsState.creates).toBe(1);
    const events = eventDetails(database, jobId);
    expect(events).toContain(`Answered iCIMS's residency box "${RESIDENCY_LABEL}" from your saved address: checked (iCIMS email step at ${HOST}).`);
    expect(events).toContain(`Accepted data consent: '${CCPA_STATEMENT}' (iCIMS email step at ${HOST})`);
    database.close();
  });

  it("leaves the box unchecked for a saved address in another state and accepts nothing", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveResidentProfile(database, "Texas", "United States");
    const file = accountsFile();
    const page = residencyPage();
    await expect(run(database, jobId, page, file, DATA)).rejects.toBeInstanceOf(AutomaticRunStopped);
    expect(getIcimsAccount(file, HOST)).toMatchObject({ account: "created", hold: null });
    const events = eventDetails(database, jobId);
    expect(events).toContain(`Answered iCIMS's residency box "${RESIDENCY_LABEL}" from your saved address: left unchecked (iCIMS email step at ${HOST}).`);
    expect(events.some((detail) => detail.startsWith("Accepted"))).toBe(false);
    database.close();
  });

  it("holds the host as a profile gap when the saved address does not settle the box, typing nothing", async () => {
    const database = disposableDatabase();
    const jobId = approvedJobId(database);
    saveResidentProfile(database, undefined, "United States");
    const file = accountsFile();
    const page = residencyPage();
    const stopped = run(database, jobId, page, file, DATA);
    await expect(stopped).rejects.toBeInstanceOf(IcimsAccountHeld);
    await expect(stopped).rejects.toThrow(/your saved address does not answer it/);
    expect(getIcimsAccount(file, HOST)?.hold?.kind).toBe("profile");
    expect(page.icimsState.typed).toEqual([]);
    expect(page.icimsState.creates).toBe(0);
    expect(eventDetails(database, jobId).some((detail) => detail.startsWith("Answered iCIMS's residency box"))).toBe(false);
    database.close();
  });
});
