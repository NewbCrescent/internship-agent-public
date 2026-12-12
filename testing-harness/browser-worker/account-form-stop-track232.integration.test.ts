// Track 232: an automatic run on a sign-in or create-account form (a visible password box) on a site whose accounts the
// agent does not handle stops with accountFormStopReason, typing and saving nothing; the same form on a Workday or iCIMS host
// stops with its own wording, which stays a fault for the manager.
// fixture: modelled (TQL's ApplicationMethods page was not captured; the login controls are modelled on an Avature login
// page); names and hosts fictional. No request reaches the network.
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
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";
import { accountFormStopReason, isAccountFormStop, parseWorkdayUrl, type BrowserField } from "@internship-agent/domain";
import type { BrowserPage, RawControl } from "@internship-agent/browser";
import {
  AutomaticRunStopped,
  evaluateAndPersistMatch,
  getBrowserRuns,
  PostingClosed,
  prepareApplication,
  startBrowserRun
} from "@internship-agent/agent";

const PAGE = "https://careers.fixturefreight.example/en_US/FixtureCareers/ApplicationMethods?jobId=10001&source=External+Career+Site";
const POSTING = "https://fixturefreight.avature.net/en_US/FixtureCareers/JobDetail/10001";
const EMPLOYER_POSTING = "https://careers.fixturefreight.example/jobs/10001";
const WORKDAY_PAGE = "https://fixturefreight.wd5.myworkdayjobs.com/en-US/External/login";
const ICIMS_PAGE = "https://careers-fixturefreight.icims.com/jobs/10001/candidate";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-browser-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-run-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

type Step = { url: string; controls: RawControl[]; body: string; title: string };

/** In-memory stand-in for a page: records fills and Apply-entry follows, never touches a browser. */
function fakePage(step: Step): BrowserPage & { filled: Map<string, string>; uploads: Map<string, string>; follows: string[] } {
  const filled = new Map<string, string>();
  const uploads = new Map<string, string>();
  const follows: string[] = [];
  return {
    filled,
    uploads,
    follows,
    url: () => step.url,
    title: async () => step.title,
    collectControls: async () => step.controls,
    bodyText: async () => step.body,
    fillField: async (field: BrowserField, value: string) => {
      filled.set(field.id, value);
    },
    chooseOption: async (field: BrowserField, option: string) => {
      filled.set(field.id, option);
    },
    setChecked: async (field: BrowserField, checked: boolean) => {
      filled.set(field.id, String(checked));
    },
    uploadFile: async (field: BrowserField, path: string) => {
      uploads.set(field.id, path);
    },
    clickSubmit: async () => {},
    screenshot: async () => {},
    close: async () => {},
    followApplyEntry: async () => {
      follows.push(step.url);
      return null;
    }
  };
}

function saveFact(
  database: DatabaseSync,
  key: "authorized_to_work" | "requires_sponsorship" | "available_start_date",
  scope: { kind: "country"; code: string } | { kind: "global" },
  value: boolean | string
) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    key,
    scope,
    value,
    source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." },
    confidence: 1,
    rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** A qualified external-ATS job with a prepared package, as run-lifecycle's qualifiedExternalJob builds it. */
function qualifiedExternalJob(database: DatabaseSync): string {
  seedDevelopmentData(database);
  // The automatic pipeline runs only on AI labels; the seed's rule labels stand in for them here.
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL'").run();
  saveFact(database, "authorized_to_work", { kind: "country", code: "US" }, true);
  saveFact(database, "requires_sponsorship", { kind: "country", code: "US" }, false);
  saveFact(database, "available_start_date", { kind: "global" }, "2027-06-01");
  const repository = registerGitHubRepository(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    owner: "example",
    name: "evidence-demo",
    url: "https://github.com/example/evidence-demo",
    defaultBranch: "main",
    description: "Fixture evidence.",
    observedHeadSha: "sha-fixture"
  });
  const sha = "sha-fixture";
  reconcileProjectEvidence(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    repositoryId: repository.id,
    name: "evidence-demo",
    summary: "Fixture project.",
    fullSnapshot: true,
    affectedPaths: ["README.md"],
    claims: [{
      kind: "technology",
      normalizedKey: "python",
      text: "Shipped Python services in production.",
      evidenceFingerprint: "tech-v1",
      evidence: [{
        kind: "readme",
        commitSha: sha,
        path: "README.md",
        startLine: 2,
        endLine: 2,
        sourceUrl: `https://github.com/example/evidence-demo/blob/${sha}/README.md#L2`,
        excerpt: "Python services in production.",
        excerptHash: "tech-excerpt-v1"
      }]
    }]
  });
  const tech = listProjectEvidenceProfiles(database, LOCAL_CANDIDATE_ID)[0].claims[0];
  expect(reviewEvidenceClaim(database, { claimId: tech.id, decision: "ALLOWED" })).toBe(true);
  const row = database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string };
  evaluateAndPersistMatch(row.id, { database, candidateId: LOCAL_CANDIDATE_ID });
  database.prepare("UPDATE jobs SET application_type = ? WHERE id = ?").run("EXTERNAL_ATS", row.id);
  prepareApplication(row.id, { database });
  return row.id;
}

/** A sign-in or create-account form, shaped like an Avature login page (modelled). */
const loginControls: RawControl[] = [
  { tag: "input", type: "email", id: "email", label: "Email address", required: true },
  { tag: "input", type: "password", id: "password", label: "Password", required: true },
  { tag: "button", label: "Log in" }
];
const loginBody = "Log in\nEmail address\nPassword\nLog in\nDon't have an account? Create an account";
const loginStep = (url: string): Step => ({ url, title: "Log in", controls: loginControls, body: loginBody });

function start(database: DatabaseSync, jobId: string, postingUrl: string, step: Step) {
  const page = fakePage(step);
  const run = startBrowserRun(jobId, postingUrl, {
    database, dataDir: disposableDataDir(), automatic: true, voiceDrafter: null, pauseReviewer: null, renderPdf: async () => ({ pages: 1 }),
    openPage: async () => page, greenhouseEmbeds: null, greenhouseBoardListings: null
  });
  return { run, page };
}

describe("Track 232: an automatic run on a sign-in or create-account form", () => {
  it("on a site whose accounts the agent does not handle (Avature) stops with the candidate's account stop, typing and saving nothing", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    const { run, page } = start(database, jobId, POSTING, loginStep(PAGE));
    await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
    await expect(run).rejects.toThrow(accountFormStopReason(PAGE, POSTING));
    expect(page.filled.size).toBe(0);
    expect(page.uploads.size).toBe(0);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });

  it("on a Workday or iCIMS host keeps its own wording, which is not read as the candidate's account stop", async () => {
    expect(parseWorkdayUrl(WORKDAY_PAGE)).not.toBeNull();
    const cases = [
      { url: WORKDAY_PAGE, message: "The application page at fixturefreight.wd5.myworkdayjobs.com shows Workday's sign-in or create-account form, which the agent's Workday account step did not take; nothing was typed there." },
      { url: ICIMS_PAGE, message: "The application page at careers-fixturefreight.icims.com shows iCIMS's sign-in or create-account form, which the agent's iCIMS account step did not take; nothing was typed there." }
    ];
    for (const { url, message } of cases) {
      const database = disposableDatabase();
      const jobId = qualifiedExternalJob(database);
      const { run, page } = start(database, jobId, EMPLOYER_POSTING, loginStep(url));
      const error = await run.then(() => null, (caught: unknown) => caught);
      expect(error).toBeInstanceOf(AutomaticRunStopped);
      expect((error as Error).message).toBe(message);
      expect(isAccountFormStop((error as Error).message)).toBe(false);
      expect(page.filled.size).toBe(0);
      expect(getBrowserRuns(jobId, database)).toEqual([]);
      database.close();
    }
  });
});
