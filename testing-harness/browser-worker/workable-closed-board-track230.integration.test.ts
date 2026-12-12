// Track 230: Workable's job board drawn at a closed posting's address is never read as a form. An automatic run asks Workable's
// public job endpoint; a 404 ends the job as a closed posting, anything else stops with the no-form stop.
// fixture: modelled on Digital Control run <run id>'s stored decisions of 2026-12-11 (control ids `ia-control-1` "Search jobs…",
// `workplace-types-filter_input`, `locations-filter_input`, `departments-filter_input` unlabeled, `worktypes-filter_input`; no DOM
// captured, the run trace was pruned) and Workable's job endpoint answering 404 for that job on 2026-12-12; account, shortcode,
// options, and body text fictional. No request reaches the network.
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
import type { BrowserField } from "@internship-agent/domain";
import { workableJobBoardShown, type BrowserPage, type RawControl } from "@internship-agent/browser";
import {
  advancePipeline,
  approveApplication,
  AutomaticRunStopped,
  evaluateAndPersistMatch,
  findWorkableJobListing,
  getBrowserRuns,
  POSTING_USER_AGENT,
  PostingClosed,
  prepareApplication,
  startBrowserRun,
  type WorkableJobListing,
  type WorkableJobListingLookup
} from "@internship-agent/agent";

const POSTING = "https://apply.workable.com/fixture-robotics/j/FX12345678/apply/";
const ACCOUNT_ROOT = "https://apply.workable.com/fixture-robotics/";
const API = "https://apply.workable.com/api/v2/accounts/fixture-robotics/jobs/FX12345678";
const GONE = "Workable no longer has fixture-robotics's job FX12345678 (its public job endpoint answers 404), and the posting's address at apply.workable.com shows a job board instead of the application: the posting looks closed, so nothing was filled. Check the posting on the site.";
const BOARD_SHOWN = (pageUrl: string) => `No application form was reached at ${pageUrl}: Workable showed a job board (its job search and filters) in place of the posting, so nothing was filled; the posting may have closed. Check it on the site.`;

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


/** Workable's job board as run <run id>'s stored decisions show it: a search box and four filter lists, no application field. */
const BOARD_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", ref: "ia-control-1", placeholder: "Search jobs…", required: false },
  { tag: "input", type: "text", id: "workplace-types-filter_input", label: "Workplace type", widget: "combobox", options: ["On-site", "Hybrid", "Remote"], value: "Workplace type", required: false },
  { tag: "input", type: "text", id: "locations-filter_input", label: "Location", widget: "combobox", options: ["Fixtureland, North Province, Fixture City", "United States, Washington, Fixture Falls"], required: false },
  { tag: "input", type: "text", id: "departments-filter_input", required: false },
  { tag: "input", type: "text", id: "worktypes-filter_input", label: "Work type", widget: "combobox", options: ["Full time", "Temporary"], value: "Work type", required: false }
];
const BOARD_TEXT = "Fixture Robotics\nSearch jobs…\nWorkplace type\nLocation\nDepartment\nWork type\nPowered byWorkable";
const board = (url: string) => fakePage({ url, title: "Fixture Robotics", controls: BOARD_CONTROLS, body: BOARD_TEXT });

const field = (id: string, label: string, kind: BrowserField["kind"], options?: string[]): BrowserField =>
  ({ id, label, kind, required: false, ...(options ? { options } : {}) });
const BOARD_FIELDS: BrowserField[] = [
  field("ia-control-1", "search jobs…", "text"),
  field("workplace-types-filter_input", "workplace type", "select", ["On-site", "Hybrid", "Remote"]),
  field("locations-filter_input", "location", "select", ["Fixtureland, North Province, Fixture City"]),
  field("departments-filter_input", "unlabeled input control 4", "text"),
  field("worktypes-filter_input", "work type", "select", ["Full time", "Temporary"])
];
const FORM_FIELDS: BrowserField[] = [
  field("firstname", "First name", "text"),
  field("lastname", "Last name", "text"),
  field("email", "Email", "email"),
  field("workable-file-resume", "Resume", "file")
];

describe("workableJobBoardShown (Track 230)", () => {
  it("reads Workable's job board at a posting address and at the account root", () => {
    expect(workableJobBoardShown(POSTING, BOARD_FIELDS)).toBe(true);
    expect(workableJobBoardShown(ACCOUNT_ROOT, BOARD_FIELDS)).toBe(true);
  });

  it("reads it only on apply.workable.com", () => {
    expect(workableJobBoardShown("https://ats.rippling.com/fixture/jobs", BOARD_FIELDS)).toBe(false);
    expect(workableJobBoardShown("https://careers.fixturerobotics.example/jobs", BOARD_FIELDS)).toBe(false);
  });

  it("never reads a page with an application field, a Workable form, or a lone search box as the board", () => {
    expect(workableJobBoardShown(POSTING, [...BOARD_FIELDS, field("firstname", "First name", "text"), field("email", "Email", "email")])).toBe(false);
    expect(workableJobBoardShown(POSTING, FORM_FIELDS)).toBe(false);
    expect(workableJobBoardShown(POSTING, [field("ia-control-1", "search jobs…", "text")])).toBe(false);
  });
});

type Request = { url: string; init?: RequestInit };
const fakeWorkable = (answers: (url: string) => Response | Promise<Response>) => {
  const requests: Request[] = [];
  const fetcher = async (url: string, init?: RequestInit) => { requests.push({ url, init }); return answers(url); };
  return { requests, fetcher };
};
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

describe("findWorkableJobListing (Track 230)", () => {
  it("reports a job gone when the endpoint answers 404, sending only the account and shortcode", async () => {
    const { requests, fetcher } = fakeWorkable(() => new Response("Not Found", { status: 404 }));
    expect(await findWorkableJobListing({ applicationUrl: POSTING }, fetcher)).toEqual({ account: "fixture-robotics", shortcode: "FX12345678", listed: false });
    expect(requests.map((request) => request.url)).toEqual([API]);
    expect(requests[0]?.init?.redirect).toBe("error");
    expect(requests[0]?.init?.method ?? "GET").toBe("GET");
    expect(requests[0]?.init?.body).toBeUndefined();
    expect((requests[0]?.init?.headers as Record<string, string> | undefined)?.["user-agent"]).toBe(POSTING_USER_AGENT);
  });

  it("reports a job the endpoint still serves, whatever the shortcode's case", async () => {
    const listed = fakeWorkable(() => json({ shortcode: "FX12345678", title: "Robotics Intern" }));
    expect(await findWorkableJobListing({ applicationUrl: POSTING }, listed.fetcher)).toEqual({ account: "fixture-robotics", shortcode: "FX12345678", listed: true });
    const lower = fakeWorkable(() => json({ shortcode: "fx12345678", title: "Robotics Intern" }));
    expect(await findWorkableJobListing({ applicationUrl: POSTING }, lower.fetcher)).toEqual({ account: "fixture-robotics", shortcode: "FX12345678", listed: true });
  });

  it("gives no answer for another shortcode, a malformed body, another status, a redirect, or a failed request", async () => {
    const answers: Array<() => Response> = [
      () => json({ shortcode: "FX87654321", title: "Other" }),
      () => new Response("not json", { headers: { "content-type": "application/json" } }),
      () => json({}),
      () => new Response("oops", { status: 500 }),
      () => new Response(null, { status: 302, headers: { location: ACCOUNT_ROOT } }),
      () => { throw new TypeError("fetch failed"); }
    ];
    for (const answer of answers) {
      const { fetcher } = fakeWorkable(answer);
      expect(await findWorkableJobListing({ applicationUrl: POSTING }, fetcher)).toBeNull();
    }
  });

  it("asks nothing for an address that is not a Workable posting", async () => {
    for (const applicationUrl of ["https://careers.fixturerobotics.example/jobs/1", ACCOUNT_ROOT, "https://apply.workable.com/fixture-robotics/j/FX1/"]) {
      const { requests, fetcher } = fakeWorkable(() => new Response("Not Found", { status: 404 }));
      expect(await findWorkableJobListing({ applicationUrl }, fetcher)).toBeNull();
      expect(requests).toEqual([]);
    }
  });
});

type StartOptions = { listing: WorkableJobListingLookup | null; automatic?: boolean; pageUrl?: string };

function start(database: DatabaseSync, jobId: string, { listing, automatic = true, pageUrl = POSTING }: StartOptions) {
  const lookups: Array<{ applicationUrl: string }> = [];
  const page = board(pageUrl);
  const recorded: WorkableJobListingLookup | null = listing
    ? async (input) => { lookups.push(input); return listing(input); }
    : null;
  const run = startBrowserRun(jobId, POSTING, {
    database, dataDir: disposableDataDir(), automatic, voiceDrafter: null, pauseReviewer: null, renderPdf: async () => ({ pages: 1 }),
    openPage: async () => page, workableJobListings: recorded
  });
  return { run, page, lookups };
}

const answer = (value: WorkableJobListing | null): WorkableJobListingLookup => async () => value;

describe("Track 230: a Workable posting address showing Workable's job board", () => {
  it("ends an automatic run as a closed posting when Workable's job endpoint answers 404", async () => {
    for (const pageUrl of [POSTING, ACCOUNT_ROOT]) {
      const database = disposableDatabase();
      const jobId = qualifiedExternalJob(database);
      const { run, page, lookups } = start(database, jobId, { listing: answer({ account: "fixture-robotics", shortcode: "FX12345678", listed: false }), pageUrl });
      await expect(run).rejects.toBeInstanceOf(PostingClosed);
      await expect(run).rejects.toThrow(GONE);
      expect(lookups).toEqual([{ applicationUrl: POSTING }]);
      expect(page.filled.size).toBe(0);
      expect(getBrowserRuns(jobId, database)).toEqual([]);
      database.close();
    }
  });

  it("stops an automatic run with the no-form stop on a listed job, no answer, a failed lookup, or the lookup turned off", async () => {
    const listings: Array<WorkableJobListingLookup | null> = [
      answer({ account: "fixture-robotics", shortcode: "FX12345678", listed: true }),
      answer(null),
      async () => { throw new Error("fetch failed"); },
      null
    ];
    for (const listing of listings) {
      const database = disposableDatabase();
      const jobId = qualifiedExternalJob(database);
      const { run, page } = start(database, jobId, { listing });
      await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
      await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
      await expect(run).rejects.toThrow(BOARD_SHOWN(POSTING));
      expect(page.filled.size).toBe(0);
      expect(getBrowserRuns(jobId, database)).toEqual([]);
      database.close();
    }
  });

  it("stops a candidate-started run without asking Workable", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    // A candidate-started run starts only from an approved package; without it the run stops before opening any page.
    approveApplication(jobId, { database });
    const { run, page, lookups } = start(database, jobId, { listing: answer({ account: "fixture-robotics", shortcode: "FX12345678", listed: false }), automatic: false });
    await expect(run).rejects.toThrow(BOARD_SHOWN(POSTING));
    await expect(run).rejects.not.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
    expect(lookups).toEqual([]);
    expect(page.filled.size).toBe(0);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });

  it("records a stop in the pipeline instead of holding a paused run on the board's location filter", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const jobId = qualifiedExternalJob(database);
    const report = await advancePipeline({
      database, dataDir, settings: { minFit: 0, autoApply: true }, voiceDrafter: null, openPage: async () => board(POSTING)
    });
    expect(report.started).toEqual([]);
    expect(report.stopped).toEqual([{ jobId, reason: BOARD_SHOWN(POSTING) }]);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    database.close();
  });
});
