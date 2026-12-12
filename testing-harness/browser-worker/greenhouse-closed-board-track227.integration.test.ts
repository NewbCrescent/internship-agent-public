// Track 227: an automatic run at an employer gh_jid page that shows no application form is a closed posting when
// Greenhouse's board list for the site's own board no longer lists the job; any uncertainty keeps the no-form stop.
// fixture: modelled on Epic Games' stop capture of 2026-12-12 (the redirected error page with empty headings and no apply
// control) and Greenhouse's epicgames board list read the same day (every absolute_url https://<host>/careers/jobs/<id>?gh_jid=<id>,
// meta.total equal to the jobs); board and hosts fictional. No request reaches the network.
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
import {
  approveApplication,
  AutomaticRunStopped,
  evaluateAndPersistMatch,
  findGreenhouseBoardListing,
  getBrowserRuns,
  PostingClosed,
  prepareApplication,
  startBrowserRun,
  type GreenhouseBoardListing,
  type GreenhouseBoardListingLookup,
  type GreenhouseEmbedLookup
} from "@internship-agent/agent";

const EMPLOYER = "https://fixturegames.example/careers/jobs/4000001?gh_jid=4000001";
const ERROR_PAGE = "https://www.fixturegames.example/site/careers/jobs/4000001";
const EMBED = "https://job-boards.greenhouse.io/embed/job_app?for=fixturegames&token=4000001";
const LIST_URL = "https://boards-api.greenhouse.io/v1/boards/fixturegames/jobs";
const STUDIO_LIST_URL = "https://boards-api.greenhouse.io/v1/boards/fixturestudio/jobs";
const COMPANY = "Fixture Games";
const STUDIO = "Fixture Studio";
const NO_FORM = `No application form was found at ${EMPLOYER}. It may sit behind an Apply button; start the run yourself from the form's address.`;
const CLOSED = "Greenhouse's fixturegames job board, which lists fixturegames.example's other jobs, no longer lists job 4000001, and the posting page at www.fixturegames.example shows no application form: the posting looks closed, so nothing was filled. Check the posting on the site.";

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


/** Epic's redirected error page as the stop capture shows it: `#errorpage` with empty headings, no controls, no text. */
const errorStep: Step = { url: ERROR_PAGE, title: "", controls: [], body: "" };

type BoardJob = { id: number | string; absolute_url: string; title: string };
const other = (id: number): BoardJob => ({ id, absolute_url: `https://fixturegames.example/careers/jobs/${id}?gh_jid=${id}`, title: "Other" });
const board = (jobs: BoardJob[], total = jobs.length) => new Response(JSON.stringify({ jobs, meta: { total } }), { headers: { "content-type": "application/json" } });

type Request = { url: string; init?: RequestInit };
const fakeGreenhouse = (answers: (url: string) => Response | Promise<Response>) => {
  const requests: Request[] = [];
  const fetcher = async (url: string, init?: RequestInit) => { requests.push({ url, init }); return answers(url); };
  return { requests, fetcher };
};

describe("findGreenhouseBoardListing (Track 227)", () => {
  it("reports a job gone from a board confirmed as this site's, sending only the board slug", async () => {
    const { requests, fetcher } = fakeGreenhouse(() => board([other(4000002), other(4000003)]));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: COMPANY }, fetcher)).toEqual({ board: "fixturegames", listed: false });
    expect(requests.map((request) => request.url)).toEqual([LIST_URL]);
    expect(requests[0]?.init?.redirect).toBe("error");
    expect(requests[0]?.init?.method ?? "GET").toBe("GET");
    expect(requests[0]?.init?.body).toBeUndefined();
  });

  it("reports a job the board still lists", async () => {
    const { fetcher } = fakeGreenhouse(() => board([other(4000002), other(4000001)]));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: COMPANY }, fetcher)).toEqual({ board: "fixturegames", listed: true });
  });

  it("never guesses: a board not confirmed as this site's, or a short or malformed list, gives no answer", async () => {
    const cases: Array<() => Response> = [
      () => board([{ id: 4000002, absolute_url: "https://fixtureother.example/careers/jobs/4000002?gh_jid=4000002", title: "Other" }]),
      () => board([{ id: 4000002, absolute_url: "https://fixturegames.example/careers/jobs/4000002", title: "Other" }]),
      () => board([{ id: 4000002, absolute_url: "https://fixturegames.example/careers/jobs/4000002?gh_jid=4000003", title: "Other" }]),
      () => board([{ id: 4000002, absolute_url: "http://fixturegames.example/careers/jobs/4000002?gh_jid=4000002", title: "Other" }]),
      () => board([]),
      () => board([other(4000002), other(4000003)], 107),
      () => new Response("not json", { headers: { "content-type": "application/json" } }),
      () => board([other(4000002), { id: "4000003", absolute_url: "https://fixturegames.example/careers/jobs/4000003?gh_jid=4000003", title: "Other" }])
    ];
    for (const answer of cases) {
      const { fetcher } = fakeGreenhouse(answer);
      expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: COMPANY }, fetcher)).toBeNull();
    }
  });

  it("gives no answer when a request fails, a board errors or redirects, or no board exists", async () => {
    const thrown = fakeGreenhouse(() => { throw new TypeError("fetch failed"); });
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: COMPANY }, thrown.fetcher)).toBeNull();
    // A server error stops the lookup: the host's board is not tried after it.
    const broken = fakeGreenhouse(() => new Response("oops", { status: 500 }));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: STUDIO }, broken.fetcher)).toBeNull();
    expect(broken.requests.map((request) => request.url)).toEqual([STUDIO_LIST_URL]);
    const redirected = fakeGreenhouse(() => new Response(null, { status: 302, headers: { location: "https://boards.greenhouse.io/fixturegames" } }));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: COMPANY }, redirected.fetcher)).toBeNull();
    const missing = fakeGreenhouse(() => new Response('{"error":"Not found"}', { status: 404 }));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: STUDIO }, missing.fetcher)).toBeNull();
    expect(missing.requests.map((request) => request.url)).toEqual([STUDIO_LIST_URL, LIST_URL]);
  });

  it("reads both boards a company name and host name, and a board that lists the id wins", async () => {
    const studioMissing = fakeGreenhouse((url) => (url === STUDIO_LIST_URL ? new Response("{}", { status: 404 }) : board([other(4000002)])));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: STUDIO }, studioMissing.fetcher)).toEqual({ board: "fixturegames", listed: false });
    expect(studioMissing.requests.map((request) => request.url)).toEqual([STUDIO_LIST_URL, LIST_URL]);

    const listedOnSecond = fakeGreenhouse((url) => (url === STUDIO_LIST_URL ? board([other(4000002)]) : board([other(4000003), other(4000001)])));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: STUDIO }, listedOnSecond.fetcher)).toEqual({ board: "fixturegames", listed: true });

    const secondBroken = fakeGreenhouse((url) => (url === STUDIO_LIST_URL ? board([other(4000002)]) : new Response("oops", { status: 500 })));
    expect(await findGreenhouseBoardListing({ applicationUrl: EMPLOYER, companyName: STUDIO }, secondBroken.fetcher)).toBeNull();
  });

  it("asks nothing for a page without gh_jid or a greenhouse.io page, and ignores a leading www.", async () => {
    for (const applicationUrl of ["https://fixturegames.example/careers/jobs/4000001", "https://job-boards.greenhouse.io/fixturegames/jobs/4000001?gh_jid=4000001"]) {
      const { requests, fetcher } = fakeGreenhouse(() => board([other(4000002)]));
      expect(await findGreenhouseBoardListing({ applicationUrl, companyName: COMPANY }, fetcher)).toBeNull();
      expect(requests).toEqual([]);
    }
    const www = fakeGreenhouse(() => board([other(4000002)]));
    expect(await findGreenhouseBoardListing({ applicationUrl: "https://www.fixturegames.example/careers/jobs/4000001?gh_jid=4000001", companyName: COMPANY }, www.fetcher))
      .toEqual({ board: "fixturegames", listed: false });
  });
});

type StartOptions = {
  listing: GreenhouseBoardListingLookup | null;
  automatic?: boolean;
  embeds?: GreenhouseEmbedLookup;
  url?: string;
};

function start(database: DatabaseSync, jobId: string, { listing, automatic = true, embeds = async () => null, url = EMPLOYER }: StartOptions) {
  const opened: string[] = [];
  const lookups: Array<{ applicationUrl: string; companyName: string }> = [];
  const openPage = async (address: string) => {
    opened.push(address);
    return fakePage(address === EMBED ? { ...errorStep, url: EMBED } : errorStep);
  };
  const recorded: GreenhouseBoardListingLookup | null = listing
    ? async (input) => { lookups.push(input); return listing(input); }
    : null;
  const run = startBrowserRun(jobId, url, {
    database, dataDir: disposableDataDir(), automatic, voiceDrafter: null, pauseReviewer: null, renderPdf: async () => ({ pages: 1 }), openPage,
    greenhouseEmbeds: embeds, greenhouseBoardListings: recorded
  });
  return { run, opened, lookups };
}

const answer = (value: GreenhouseBoardListing | null): GreenhouseBoardListingLookup => async () => value;
const details = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId).map((event) => event.detail ?? "");

describe("Track 227: an automatic run at a closed Greenhouse job's employer page", () => {
  it("ends as a closed posting when the site's board no longer lists the job", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    const { run, opened, lookups } = start(database, jobId, { listing: answer({ board: "fixturegames", listed: false }) });
    await expect(run).rejects.toBeInstanceOf(PostingClosed);
    await expect(run).rejects.toThrow(CLOSED);
    expect(lookups).toHaveLength(1);
    expect(lookups[0]?.applicationUrl).toBe(EMPLOYER);
    expect(opened).toEqual([EMPLOYER]);
    expect(getBrowserRuns(jobId, database)).toEqual([]);
    expect(details(database, jobId).some((detail) => detail.startsWith("Stop evidence saved (no-form)"))).toBe(false);
    database.close();
  });

  it("keeps the no-form stop on a listed id, no answer, a failed lookup, or the lookup turned off", async () => {
    const listings: Array<GreenhouseBoardListingLookup | null> = [
      answer({ board: "fixturegames", listed: true }),
      answer(null),
      async () => { throw new Error("fetch failed"); },
      null
    ];
    for (const listing of listings) {
      const database = disposableDatabase();
      const jobId = qualifiedExternalJob(database);
      const { run } = start(database, jobId, { listing });
      await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
      await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
      await expect(run).rejects.toThrow(NO_FORM);
      database.close();
    }
  });

  it("never reads the board list when the embed lookup found the application", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    const { run, opened, lookups } = start(database, jobId, {
      listing: answer({ board: "fixturegames", listed: false }),
      embeds: async () => ({ board: "fixturegames", jobId: "4000001", embedUrl: EMBED })
    });
    await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
    expect(opened).toEqual([EMBED]);
    expect(lookups).toEqual([]);
    database.close();
  });

  it("never reads the board list for a page without gh_jid", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    const { run, lookups } = start(database, jobId, { listing: answer({ board: "fixturegames", listed: false }), url: "https://fixturegames.example/careers/jobs/4000001" });
    await expect(run).rejects.toBeInstanceOf(AutomaticRunStopped);
    await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
    expect(lookups).toEqual([]);
    database.close();
  });

  it("never reads the board list on a candidate-started run", async () => {
    const database = disposableDatabase();
    const jobId = qualifiedExternalJob(database);
    // A candidate-started run starts only from an approved package; without it the run stops before opening any page.
    approveApplication(jobId, { database });
    const { run, lookups } = start(database, jobId, { listing: answer({ board: "fixturegames", listed: false }), automatic: false });
    await expect(run).rejects.toThrow(/^No application form was reached at /);
    await expect(run).rejects.not.toBeInstanceOf(PostingClosed);
    expect(lookups).toEqual([]);
    database.close();
  });
});
