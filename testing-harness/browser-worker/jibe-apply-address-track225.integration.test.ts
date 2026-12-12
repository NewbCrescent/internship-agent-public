// Track 225: a run at a career-site wrapper page whose discovery recorded one iCIMS application opens that address.
// fixture: modelled on the Post Holdings stop capture of 2026-12-11 (the wrapper page drew only its careers-home template,
// no Apply control); the iCIMS step is modelled like the existing iCIMS fixtures; hosts fictional.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  LOCAL_CANDIDATE_ID,
  listApplicationEvents,
  listProjectEvidenceProfiles,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";
import type { BrowserField } from "@internship-agent/domain";
import type { BrowserPage, RawControl } from "@internship-agent/browser";
import { AutomaticRunStopped, evaluateAndPersistMatch, getBrowserRuns, prepareApplication, startBrowserRun } from "@internship-agent/agent";
import { notePostingPageApplyUrl, postingPageStartUrl } from "../../packages/agent/src/application-identity";
import { identifyPageSource } from "../../packages/agent/src/posting-page-sources";

const WRAPPER = "https://jobs.fixturefoods.example.com/jobs/39071";
const WRAPPER_LANDED = "https://jobs.fixturefoods.example.com/careers-home/jobs/39071";
const ICIMS_LOGIN = "https://careers-fixture.icims.com/jobs/9001/login";
const NOTE = `The posting page at jobs.fixturefoods.example.com names its iCIMS application at ${ICIMS_LOGIN} (read at discovery); the run opens it there.`;
const NO_FORM = `No application form was found at ${WRAPPER}. It may sit behind an Apply button; start the run yourself from the form's address.`;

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

/** The wrapper page as the stop capture shows it: the careers-home template only, no job and no Apply control. */
const wrapperStep: Step = {
  url: WRAPPER_LANDED,
  title: "Careers Home",
  controls: [],
  body: "CAREERS HOME\nSEARCH JOBS\nBENEFITS\nOUR CULTURE\nWe are an Equal Opportunity Employer/Protected Veterans/Individuals with Disabilities\nTERMS OF USE\nPRIVACY NOTICE"
};
const icimsStep: Step = {
  url: ICIMS_LOGIN,
  title: "Software Engineering Intern - Careers",
  controls: [
    { tag: "input", type: "email", id: "email", label: "Email", required: true },
    { tag: "input", type: "checkbox", id: "accept_gdpr", label: "I agree", required: true },
    { tag: "input", type: "submit", label: "Next" }
  ],
  body: "Enter Your Information\nEmail\nI agree\nSoftware Powered by iCIMS"
};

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

function automaticStart(database: DatabaseSync, jobId: string) {
  const opened: string[] = [];
  const pages: Array<ReturnType<typeof fakePage>> = [];
  const openPage = async (url: string) => {
    opened.push(url);
    const page = fakePage(url === ICIMS_LOGIN ? icimsStep : wrapperStep);
    pages.push(page);
    return page;
  };
  const run = startBrowserRun(jobId, WRAPPER, {
    database, dataDir: disposableDataDir(), automatic: true, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }), openPage
  });
  return { run, opened, pages };
}

const details = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId).map((event) => event.detail);
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("Track 225: wrapper-page runs open the noted iCIMS application", () => {
  it("reads the fixture hosts as the plan expects", () => {
    expect(identifyPageSource(new URL(WRAPPER))?.kind).toBe("page");
  });

  it("opens the noted iCIMS address of a wrapper page and stops at its account step", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_LOGIN)).toBe(true);
    const { run, opened, pages } = automaticStart(database, jobId);
    await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.toThrow(/iCIMS needs an account at careers-fixture\.icims\.com/);
    expect(opened).toEqual([ICIMS_LOGIN]);
    expect(pages.every((page) => page.filled.size === 0 && page.uploads.size === 0)).toBe(true);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    expect(details(database, jobId)).toContain(NOTE);
    database.close();
  });

  it("keeps the wrapper address and its no-form stop when no application was noted", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    const { run, opened } = automaticStart(database, jobId);
    await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.toThrow(NO_FORM);
    expect(opened).toEqual([WRAPPER]);
    expect(details(database, jobId).some((detail) => detail?.includes("(read at discovery); the run opens it there."))).toBe(false);
    database.close();
  });
});

describe("Track 225: postingPageStartUrl", () => {
  it("returns the noted iCIMS address for a wrapper page, the later of two notes of the same job", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    expect(postingPageStartUrl(database, jobId, WRAPPER)).toBeNull();
    expect(notePostingPageApplyUrl(database, jobId, "https://careers-fixture.icims.com/jobs/9001/job")).toBe(true);
    await tick();
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_LOGIN)).toBe(true);
    expect(postingPageStartUrl(database, jobId, WRAPPER)).toBe(ICIMS_LOGIN);
    // A reserved host is not an employer page, and an ATS address names its own application.
    expect(postingPageStartUrl(database, jobId, "https://careers.fixturefoods.example/jobs/39071")).toBeNull();
    expect(postingPageStartUrl(database, jobId, ICIMS_LOGIN)).toBeNull();
    expect(postingPageStartUrl(database, jobId, "not a url")).toBeNull();
    database.close();
  });

  it("returns null when the notes name two different iCIMS jobs or a non-iCIMS application", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    expect(notePostingPageApplyUrl(database, jobId, ICIMS_LOGIN)).toBe(true);
    await tick();
    expect(notePostingPageApplyUrl(database, jobId, "https://careers-fixture.icims.com/jobs/9002/login")).toBe(true);
    expect(postingPageStartUrl(database, jobId, WRAPPER)).toBeNull();

    const other = disposableDatabase();
    const otherJob = qualifiedExternalJob(other);
    expect(notePostingPageApplyUrl(other, otherJob, "https://boards.greenhouse.io/fixturefoods/jobs/4000001")).toBe(true);
    expect(postingPageStartUrl(other, otherJob, WRAPPER)).toBeNull();
    database.close();
    other.close();
  });
});
