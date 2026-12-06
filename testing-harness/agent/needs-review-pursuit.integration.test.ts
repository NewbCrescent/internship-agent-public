import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getCandidate,
  getFitInputVersion,
  getJobMatch,
  getJobPosting,
  getSemanticFit,
  holdRequirementLabels,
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
  saveBrowserSession,
  saveCandidateFact,
  saveCandidatePreferences,
  saveDiscoverySkip,
  saveSemanticFit,
  seedDevelopmentData
} from "@internship-agent/db";
import type { BrowserField, BrowserRun, JobCompensation, JobRequirement, SemanticFitAssessment } from "@internship-agent/domain";
import { companyCapReason } from "@internship-agent/domain";
import type { BrowserPage, RawControl } from "@internship-agent/browser";
import { DEGREE_WORDING_REVIEW_REASON, DOCTORAL_STUDY_REVIEW_REASON, MASTER_STUDY_REVIEW_REASON } from "@internship-agent/matching";
import {
  advancePipeline,
  AUTOMATIC_RETRY_PREFIX,
  evaluateAndPersistMatch,
  explainReadyPackages,
  listSignInHolds,
  NOT_PURSUED_ON_FIT_PREFIX,
  NOT_STARTED_PREFIX,
  postingTargetDecision,
  prepareApplication,
  putIcimsAccount,
  readyReportLines,
  requeueSignInHolds,
  SIGNED_IN_REQUEUE_PREFIX,
  signInChoicesReason,
  signInStopHost,
  signInStopOf,
  signInWaitHosts,
  signInWaitNote,
  UnavailableModelProvider,
  unverifiedRequirements,
  type PageFactory,
  type PipelineSettings
} from "@internship-agent/agent";
import { observeApplicationHolds } from "../../packages/agent/src/application-holds";

/**
 * Needs-review postings pursued on their AI fit (candidate approval,
 * 2026-11-24): an eligible needs-review posting whose only open items are
 * unverified skill, experience, or degree-wording requirements is prepared
 * once its current AI fit meets the auto-submit bar and the target does not
 * skip it (a target review is prepared, run, and held at the submit step,
 * Track 190). Disposable SQLite and data directories; no browser, no network.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-pursuit-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-pursuit-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

/** In-memory stand-in for a page: records nothing, never touches a browser. */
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
    fillField: async (_field: BrowserField, _value: string) => {},
    chooseOption: async (_field: BrowserField, _option: string) => {},
    setChecked: async (_field: BrowserField, _checked: boolean) => {},
    uploadFile: async (_field: BrowserField, _path: string) => {},
    clickSubmit: async () => {
      submitted = true;
      if (overrides.submitted) overrides.submitted.clicked = true;
    },
    screenshot: async () => {},
    close: async () => {}
  };
}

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

/** The seeded "Northstar Systems" posting, qualified on AI labels. */
function seededJob(database: DatabaseSync): string {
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
  return row.id;
}

function fit(database: DatabaseSync, jobId: string, score = 86, overrides: Partial<SemanticFitAssessment> = {}) {
  saveSemanticFit(database, jobId, getFitInputVersion(database, jobId), {
    score, rating: "STRONG", confidence: "MEDIUM", summary: "Fixture judgment.", strengths: [], gaps: [], unknowns: ["Applicant pool."],
    decisions: [], unknownCount: 1, model: "fixture", evaluatedAt: new Date().toISOString(), version: 2, ...overrides
  });
}

type Extra = { text: string; subject: JobRequirement["subject"]; category?: JobRequirement["category"] };

let cloneCount = 0;

/**
 * A copy of the seeded posting with one more requirement line, at another
 * company and address, on AI labels and evaluated. The seeded posting is
 * withdrawn first so only the copy moves through the pipeline.
 */
function postingWith(database: DatabaseSync, seededId: string, input: {
  extra?: Extra; title?: string; companyName?: string; sourceUrl?: string; locations?: []; compensation?: JobCompensation | null;
}): string {
  const posting = getJobPosting(database, seededId)!;
  database.prepare("UPDATE jobs SET status = 'WITHDRAWN' WHERE id = ?").run(seededId);
  cloneCount += 1;
  const extra = input.extra;
  const normalizedText = extra ? `${posting.snapshot.normalizedText}\n- ${extra.text}` : posting.snapshot.normalizedText;
  const start = extra ? normalizedText.indexOf(extra.text) : 0;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: input.companyName ?? "Southwind Labs", title: input.title ?? posting.title, employmentType: posting.employmentType,
    applicationType: posting.source.applicationType, sourceUrl: input.sourceUrl ?? `https://example.test/internships/southwind-${cloneCount}`,
    externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `${posting.snapshot.contentHash}-pursuit-${cloneCount}`, normalizedText,
    locations: input.locations ?? posting.locations.map(({ jobId: _jobId, ...location }) => location),
    compensation: input.compensation === undefined ? posting.compensation : input.compensation,
    requirements: [
      ...posting.requirements.map(({ id: _id, jobId: _jobId, ...requirement }) => requirement),
      ...(extra ? [{
        text: extra.text, category: extra.category ?? "HARD", subject: extra.subject, extraction: "MODEL" as const, assertion: "STATED" as const,
        confidence: 0.9, span: { start, end: start + extra.text.length, excerpt: extra.text }
      }] : [])
    ],
    technologies: posting.technologies.map(({ jobId: _jobId, ...technology }) => technology),
    constraints: posting.constraints,
    publication: posting.publication ?? null
  });
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL' WHERE job_id = ?").run(jobId);
  evaluateAndPersistMatch(jobId, { database, candidateId: LOCAL_CANDIDATE_ID });
  return jobId;
}

const ELIXIR: Extra = { text: "Experience with Elixir", subject: "SKILL" };

/** A needs-review copy with one extra line; asserts the starting point every case relies on. */
function needsReviewJob(database: DatabaseSync, input: Parameters<typeof postingWith>[2] & { extra: Extra }): string {
  const seededId = seededJob(database);
  const jobId = postingWith(database, seededId, input);
  expect(getJobMatch(database, jobId)?.verdict).toBe("NEEDS_REVIEW");
  expect(statusOf(database, jobId)).toBe("ANALYZING");
  return jobId;
}

function historyJob(database: DatabaseSync, input: { companyName: string; status: string; sourceUrl: string }): string {
  const title = "Software Engineering Intern";
  const { jobId } = persistNormalizedPosting(database, {
    companyName: input.companyName, title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl: input.sourceUrl, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `hash-${input.sourceUrl}`, normalizedText: `${title}\nFixture posting for company history.`,
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(input.status, jobId);
  return jobId;
}

function historyRun(database: DatabaseSync, jobId: string, input: { status: BrowserRun["status"]; applicationUrl?: string; createdAt?: string }): BrowserRun {
  // One package per posting: a restarted run reuses it.
  const existing = database.prepare("SELECT id FROM application_packages WHERE job_id = ?").get(jobId) as { id: string } | undefined;
  const packageId = existing?.id ?? randomUUID();
  if (!existing) {
    database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)")
      .run(packageId, jobId, new Date().toISOString(), "{}");
  }
  const at = input.createdAt ?? "2026-11-01T00:00:00.000Z";
  return saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: input.applicationUrl ?? "https://example.test/apply", status: input.status,
    packageId, variantId: null, baseResumeId: null, atsKind: "greenhouse",
    atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true, decisions: [], pauses: [],
    submittedAnswers: null, confirmationText: null, submissionApprovedAt: null, createdAt: at, updatedAt: at
  });
}

const AUTO_START = "Browser run started automatically from the verified package; your approval is required before submission.";

/** An earlier application the agent made at a company: a submitted pipeline-started run. */
function automaticApplication(database: DatabaseSync, input: { companyName: string; sourceUrl: string }) {
  const jobId = historyJob(database, { companyName: input.companyName, status: "SUBMITTED", sourceUrl: input.sourceUrl });
  logApplicationEvent(database, { jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "APPLYING", detail: AUTO_START });
  historyRun(database, jobId, { status: "submitted", applicationUrl: input.sourceUrl, createdAt: new Date().toISOString() });
}

const target = { season: "summer", year: 2027 } as const;
const policy: PipelineSettings = { minFit: 0, autoApply: false, target, autoSubmit: { minFit: 50, dailyCap: 10 } };
const neverOpen: PageFactory = async () => { throw new Error("must not open a browser"); };
const submitWait = { timeoutMs: 50, pollMs: 5 };

function pass(database: DatabaseSync, dataDir: string, settings: PipelineSettings, openPage: PageFactory = neverOpen) {
  return advancePipeline({
    database, dataDir, settings, openPage, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }),
    fitProvider: new UnavailableModelProvider(), labelProvider: new UnavailableModelProvider(), submitWait,
    securityCodeMailbox: null, securityCodeWait: { pollMs: 1, timeoutMs: 20, sleep: async () => undefined }
  });
}

const statusOf = (database: DatabaseSync, jobId: string) =>
  (database.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as { status: string }).status;
const pursuedEvents = (database: DatabaseSync, jobId: string) =>
  listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith("Pursued on AI fit "));
const notPursuedNotes = (database: DatabaseSync, jobId: string) =>
  listApplicationEvents(database, jobId).flatMap((event) => (event.detail?.startsWith(NOT_PURSUED_ON_FIT_PREFIX) ? [event.detail] : []));

/** Not prepared: still waiting in analysis, no pursuit event, nothing reported for it. */
function expectNotPursued(database: DatabaseSync, jobId: string, report: Awaited<ReturnType<typeof pass>>) {
  expect(report.prepared.find((entry) => entry.jobId === jobId)).toBeUndefined();
  expect(statusOf(database, jobId)).toBe("ANALYZING");
  expect(pursuedEvents(database, jobId)).toEqual([]);
  expect(report.skipped.find((entry) => entry.jobId === jobId)).toBeUndefined();
}

describe("needs-review postings pursued on AI fit", () => {
  it("prepares an eligible needs-review posting with a current AI fit at the bar and logs the unverified requirements", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);

    const report = await pass(database, disposableDataDir(), policy);
    expect(report.prepared).toEqual([
      { jobId, status: "READY_FOR_REVIEW", pursuedOnFit: { score: 86, unverified: ["Experience with Elixir"] } }
    ]);
    const events = pursuedEvents(database, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      fromStatus: "ANALYZING", toStatus: "PREPARING",
      detail: "Pursued on AI fit 86 despite unverified requirements: Experience with Elixir"
    });
    expect(unverifiedRequirements(database, jobId)).toEqual(["Experience with Elixir"]);

    // A re-prepare (a resume refresh, for example) of a posting already pursued is allowed.
    expect(() => prepareApplication(jobId, { database })).not.toThrow();
    database.close();
  });

  it("prepares at exactly the bar and not one point below it", async () => {
    const atBar = disposableDatabase();
    const atBarJob = needsReviewJob(atBar, { extra: ELIXIR });
    fit(atBar, atBarJob, 50);
    const prepared = await pass(atBar, disposableDataDir(), policy);
    expect(prepared.prepared.map((entry) => entry.jobId)).toEqual([atBarJob]);
    atBar.close();

    const below = disposableDatabase();
    const belowJob = needsReviewJob(below, { extra: ELIXIR });
    fit(below, belowJob, 49);
    expectNotPursued(below, belowJob, await pass(below, disposableDataDir(), policy));
    below.close();
  });

  it("waits without a current AI fit: none yet or stale", async () => {
    const none = disposableDatabase();
    const noneJob = needsReviewJob(none, { extra: ELIXIR });
    expectNotPursued(none, noneJob, await pass(none, disposableDataDir(), policy));
    none.close();

    const stale = disposableDatabase();
    const staleJob = needsReviewJob(stale, { extra: ELIXIR });
    fit(stale, staleJob, 86);
    stale.prepare("UPDATE semantic_fit_cache SET context_version = context_version + 100 WHERE job_id = ?").run(staleJob);
    expect(getSemanticFit(stale, staleJob)?.stale).toBe(true);
    expectNotPursued(stale, staleJob, await pass(stale, disposableDataDir(), policy));
    stale.close();
  });

  it("prepares a posting the target only reviews, like a qualified one, and does not pursue one the target skips or with no target set (Track 190)", async () => {
    const skipped = disposableDatabase();
    const skippedJob = needsReviewJob(skipped, { extra: ELIXIR, title: "Software Engineering Intern (Fall 2027)" });
    fit(skipped, skippedJob, 86);
    expect(postingTargetDecision(skipped, skippedJob, target).outcome).toBe("skip");
    const skippedReport = await pass(skipped, disposableDataDir(), policy);
    expectNotPursued(skipped, skippedJob, skippedReport);
    expect(notPursuedNotes(skipped, skippedJob)).toEqual([expect.stringMatching(/^Not pursued on AI fit: the target rules it out: \S/)]);
    skipped.close();

    const review = disposableDatabase();
    const seededId = seededJob(review);
    const reviewJob = postingWith(review, seededId, { extra: ELIXIR, locations: [] });
    expect(getJobMatch(review, reviewJob)?.verdict).toBe("NEEDS_REVIEW");
    fit(review, reviewJob, 86);
    expect(postingTargetDecision(review, reviewJob, target).outcome).toBe("review");
    const reviewed = await pass(review, disposableDataDir(), policy);
    expect(reviewed.prepared.map((entry) => entry.jobId)).toEqual([reviewJob]);
    expect(reviewed.prepared[0]!.pursuedOnFit).toEqual({ score: 86, unverified: ["Experience with Elixir"] });
    expect(notPursuedNotes(review, reviewJob)).toEqual([]);
    // A qualified posting the target only reviews is prepared too, as before.
    const qualifiedJob = postingWith(review, seededId, { locations: [], companyName: "Eastgate Works" });
    expect(getJobMatch(review, qualifiedJob)?.verdict).toBe("QUALIFIED");
    fit(review, qualifiedJob, 86);
    const contrast = await pass(review, disposableDataDir(), policy);
    expect(contrast.prepared.map((entry) => entry.jobId)).toEqual([qualifiedJob]);
    expect(contrast.prepared[0]!.pursuedOnFit).toBeUndefined();
    review.close();

    const untargeted = disposableDatabase();
    const untargetedJob = needsReviewJob(untargeted, { extra: ELIXIR });
    fit(untargeted, untargetedJob, 86);
    expectNotPursued(untargeted, untargetedJob, await pass(untargeted, disposableDataDir(), { minFit: 0, autoApply: false }));
    expect(notPursuedNotes(untargeted, untargetedJob)).toEqual([]);
    untargeted.close();
  });

  it("prepares and runs a needs-review posting the target only reviews and holds it at the submit step, never auto-submitted (Track 190)", async () => {
    // Regression: 20 eligible needs-review postings with a current AI fit at the bar (real database, read-only, 2026-12-06)
    // whose target said review (an unclear term, or no stated country) were never prepared and had no event.
    const database = disposableDatabase();
    const seededId = seededJob(database);
    const jobId = postingWith(database, seededId, { extra: ELIXIR, locations: [] });
    expect(getJobMatch(database, jobId)?.verdict).toBe("NEEDS_REVIEW");
    fit(database, jobId, 86);
    const review = postingTargetDecision(database, jobId, target);
    expect(review.outcome).toBe("review");
    const flag = { clicked: false };

    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage({ submitted: flag }));
    expect(report.prepared).toEqual([
      { jobId, status: "READY_FOR_REVIEW", pursuedOnFit: { score: 86, unverified: ["Experience with Elixir"] } }
    ]);
    expect(pursuedEvents(database, jobId)).toHaveLength(1);
    expect(report.started.map((entry) => entry.jobId)).toEqual([jobId]);
    expect(listBrowserRuns(database, jobId)).toHaveLength(1);
    expect(report.submitted).toEqual([]);
    expect(flag.clicked).toBe(false);
    expect(report.held).toHaveLength(1);
    expect(report.held[0]!.jobId).toBe(jobId);
    expect(report.held[0]!.reasons).toEqual(expect.arrayContaining(review.reasons));
    expect(listApplicationEvents(database, jobId).some((event) => event.detail?.startsWith("Submission approved automatically"))).toBe(false);
    expect(notPursuedNotes(database, jobId)).toEqual([]);
    database.close();
  });

  it("notes once per reason why an eligible needs-review posting stays in analysis, and prepares it once it meets the bar (Track 190)", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    const first = await pass(database, disposableDataDir(), policy);
    expectNotPursued(database, jobId, first);
    expect(first.notPursued).toEqual([{ jobId, reason: expect.stringMatching(/^it has no current AI fit yet/) }]);

    fit(database, jobId, 49);
    const second = await pass(database, disposableDataDir(), policy);
    const third = await pass(database, disposableDataDir(), policy);
    expectNotPursued(database, jobId, third);
    expect(second.notPursued).toEqual([{ jobId, reason: expect.stringMatching(/^its AI fit does not meet your auto-submit bar of 50: /) }]);
    expect(third.notPursued).toEqual([]);
    expect(notPursuedNotes(database, jobId)).toEqual([
      expect.stringMatching(/^Not pursued on AI fit: it has no current AI fit yet/),
      expect.stringMatching(/^Not pursued on AI fit: its AI fit does not meet your auto-submit bar of 50: /)
    ]);
    expect(listApplicationEvents(database, jobId)
      .filter((event) => event.detail?.startsWith(NOT_PURSUED_ON_FIT_PREFIX))
      .every((event) => event.fromStatus === "ANALYZING" && event.toStatus === "ANALYZING")).toBe(true);

    fit(database, jobId, 86);
    const fourth = await pass(database, disposableDataDir(), policy);
    expect(fourth.prepared.map((entry) => entry.jobId)).toEqual([jobId]);
    database.close();
  });

  it.each([
    ["doctoral", "Currently pursuing a PhD in Computer Science", DOCTORAL_STUDY_REVIEW_REASON],
    ["master's", "Currently pursuing a Master's degree in Computer Science", MASTER_STUDY_REVIEW_REASON]
  ])("is not pursued past a %s requirement", async (_level, text, reason) => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: { text, subject: "DEGREE" } });
    const open = getJobMatch(database, jobId)!.findings.filter((finding) => finding.outcome === "UNKNOWN");
    expect(open.map((finding) => finding.reason)).toEqual([reason]);
    fit(database, jobId, 86);
    expectNotPursued(database, jobId, await pass(database, disposableDataDir(), policy));
    database.close();
  });

  it.each([
    ["You are a rising junior, rising senior, or master's student at the start of the internship"],
    ["A junior, senior, or MS-level student, preferably having taken Computer Systems classes."]
  ])("pursues past a degree line that lists a bachelor's alternative (Track 109): %s", async (text) => {
    // Regression: Lutron and Skydio needs-review postings (real database, read-only, 2026-11-30) were held as graduate study.
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: { text, subject: "DEGREE" } });
    const open = getJobMatch(database, jobId)!.findings.filter((finding) => finding.outcome === "UNKNOWN");
    expect(open.map((finding) => finding.reason)).toEqual([DEGREE_WORDING_REVIEW_REASON]);
    fit(database, jobId, 86);
    const report = await pass(database, disposableDataDir(), policy);
    expect(report.prepared.map((entry) => entry.jobId)).toEqual([jobId]);
    expect(report.prepared[0]!.pursuedOnFit).toEqual({ score: 86, unverified: [text] });
    expect(pursuedEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  it("never pursues a posting that is not qualified", async () => {
    const database = disposableDatabase();
    const seededId = seededJob(database);
    saveCandidatePreferences(database, LOCAL_CANDIDATE_ID, {
      roleTypes: [], locations: [], workModes: [], industries: [], excludeGraduateOnlyInternships: true
    });
    const jobId = postingWith(database, seededId, { extra: { text: "Currently pursuing a PhD in Computer Science", subject: "DEGREE" } });
    expect(getJobMatch(database, jobId)?.verdict).toBe("NOT_QUALIFIED");
    expect(statusOf(database, jobId)).toBe("NOT_QUALIFIED");
    fit(database, jobId, 86);
    const report = await pass(database, disposableDataDir(), policy);
    expect(report.prepared).toEqual([]);
    expect(statusOf(database, jobId)).toBe("NOT_QUALIFIED");
    expect(pursuedEvents(database, jobId)).toEqual([]);
    database.close();
  });

  it("keeps the minimum fit, discovery skips, and label holds", async () => {
    const minFit = disposableDatabase();
    const minFitJob = needsReviewJob(minFit, { extra: ELIXIR });
    fit(minFit, minFitJob, 86);
    const minFitReport = await pass(minFit, disposableDataDir(), { ...policy, minFit: 90 });
    expectNotPursued(minFit, minFitJob, minFitReport);
    expect(notPursuedNotes(minFit, minFitJob)).toEqual(["Not pursued on AI fit: its AI fit 86 is below your minimum fit of 90."]);
    minFit.close();

    const skipped = disposableDatabase();
    const skippedJob = needsReviewJob(skipped, { extra: ELIXIR });
    fit(skipped, skippedJob, 86);
    saveDiscoverySkip(skipped, { jobId: skippedJob, reason: "Not interested.", preferenceNote: null });
    expectNotPursued(skipped, skippedJob, await pass(skipped, disposableDataDir(), policy));
    expect(notPursuedNotes(skipped, skippedJob)).toEqual([]);
    skipped.close();

    const held = disposableDatabase();
    const heldJob = needsReviewJob(held, { extra: ELIXIR });
    fit(held, heldJob, 86);
    holdRequirementLabels(held, { jobId: heldJob, snapshotId: getJobPosting(held, heldJob)!.snapshot.id, reason: "Labels pending." });
    expectNotPursued(held, heldJob, await pass(held, disposableDataDir(), policy));
    expect(notPursuedNotes(held, heldJob)).toEqual([]);
    held.close();
  });

  it("never moves a terminal posting or one that was prepared or run before", async () => {
    const database = disposableDatabase();
    const submitted = needsReviewJob(database, { extra: ELIXIR });
    fit(database, submitted, 86);
    database.prepare("UPDATE jobs SET status = 'SUBMITTED' WHERE id = ?").run(submitted);

    // A pursued posting that was prepared and run, then put back into analysis (a re-match).
    const ran = postingWith(database, submitted, { companyName: "Eastgate Works" });
    expect(getJobMatch(database, ran)?.verdict).toBe("NEEDS_REVIEW");
    database.prepare("UPDATE jobs SET status = 'SUBMITTED' WHERE id = ?").run(submitted);
    fit(database, ran, 86);
    const first = await pass(database, disposableDataDir(), policy);
    expect(first.prepared.map((entry) => entry.jobId)).toEqual([ran]);
    historyRun(database, ran, { status: "awaiting-approval", createdAt: new Date().toISOString() });
    database.prepare("UPDATE jobs SET status = 'ANALYZING' WHERE id = ?").run(ran);
    expect(listBrowserRuns(database, ran)).toHaveLength(1);

    const before = { submitted: listApplicationEvents(database, submitted).length, ran: listApplicationEvents(database, ran).length };
    const report = await pass(database, disposableDataDir(), policy);
    expect(report.prepared).toEqual([]);
    expect(statusOf(database, submitted)).toBe("SUBMITTED");
    expect(statusOf(database, ran)).toBe("ANALYZING");
    expect(listApplicationEvents(database, submitted)).toHaveLength(before.submitted);
    expect(listApplicationEvents(database, ran)).toHaveLength(before.ran);
    database.close();
  });

  it("keeps the company cap for a pursued posting", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);
    for (const index of [1, 2]) automaticApplication(database, { companyName: "Southwind Labs", sourceUrl: `https://example.test/history/${index}` });

    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, neverOpen);
    expect(report.prepared.map((entry) => entry.jobId)).toEqual([jobId]);
    expect(report.started).toEqual([]);
    expect(report.skipped).toEqual([{ jobId, reasons: [companyCapReason("Southwind Labs", 2)] }]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    database.close();
  });

  it("runs a pursued posting only while its AI fit still says apply", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);
    const prepared = await pass(database, disposableDataDir(), policy);
    expect(prepared.prepared.map((entry) => entry.jobId)).toEqual([jobId]);
    expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");

    // The AI fit now asks for review (low confidence), so no automatic run starts.
    fit(database, jobId, 86, { confidence: "LOW" });
    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage());
    expect(report.started).toEqual([]);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    database.close();
  });

  it("auto-submits a pursued posting under the unchanged blockers and names the unverified requirements in the approval", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);
    const flag = { clicked: false };

    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage({ submitted: flag }));
    expect(report.held).toEqual([]);
    expect(report.submitted).toEqual([{ jobId, confirmation: expect.stringContaining("application was received") }]);
    expect(flag.clicked).toBe(true);
    const approval = listApplicationEvents(database, jobId)
      .find((event) => event.detail?.startsWith("Submission approved automatically by your auto-submit policy"));
    expect(approval?.detail).toContain("Experience with Elixir");
    expect(approval?.detail).toContain("2026-11-24");
    database.close();
  });
});

describe("unpaid postings under a target", () => {
  // The candidate's rule (2026-11-24): "unpaid inter ships should be ruled out". Fictional postings.
  it("rules out an unpaid title and a zero pay once, before preparing them, and still prepares a paid posting", async () => {
    const database = disposableDatabase();
    const seededId = seededJob(database);
    const seededPay = getJobPosting(database, seededId)!.compensation!;
    const unpaidJob = postingWith(database, seededId, { title: "Software Engineering Intern (UNPAID)", companyName: "Lakeshore Rides" });
    const zeroJob = postingWith(database, seededId, { companyName: "Harbor Point", compensation: { ...seededPay, minimum: 0, maximum: 0 } });
    const paidJob = postingWith(database, seededId, { companyName: "Eastgate Works" });
    for (const jobId of [unpaidJob, zeroJob, paidJob]) {
      expect(getJobMatch(database, jobId)?.verdict).toBe("QUALIFIED");
      fit(database, jobId, 86);
    }
    expect(postingTargetDecision(database, unpaidJob, target))
      .toEqual({ outcome: "skip", reasons: ["Pay: the posting says the internship is unpaid."] });
    expect(postingTargetDecision(database, zeroJob, target)).toEqual({ outcome: "skip", reasons: ["Pay: the posting states zero pay."] });
    expect(postingTargetDecision(database, paidJob, target)).toEqual({ outcome: "apply", reasons: [] });

    const first = await pass(database, disposableDataDir(), policy);
    expect(first.prepared.map((entry) => entry.jobId)).toEqual([paidJob]);
    expect(first.skipped).toEqual(expect.arrayContaining([
      { jobId: unpaidJob, reasons: ["Pay: the posting says the internship is unpaid."] },
      { jobId: zeroJob, reasons: ["Pay: the posting states zero pay."] }
    ]));
    await pass(database, disposableDataDir(), policy);
    const skips = (jobId: string) => listApplicationEvents(database, jobId)
      .map((event) => event.detail).filter((detail) => detail?.startsWith("Not pursued for your target: "));
    expect(skips(unpaidJob)).toEqual(["Not pursued for your target: Pay: the posting says the internship is unpaid."]);
    expect(skips(zeroJob)).toEqual(["Not pursued for your target: Pay: the posting states zero pay."]);
    expect(skips(paidJob)).toEqual([]);
    expect(statusOf(database, unpaidJob)).toBe("QUALIFIED");
    database.close();
  });
});

describe("ready packages the start step passes over (Track 112)", () => {
  const notes = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId)
    .filter((event) => event.detail?.startsWith(NOT_STARTED_PREFIX)).map((event) => event.detail);
  const newest = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId).at(-1)?.detail;
  const capEvents = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId)
    .filter((event) => event.detail?.startsWith("Company cap: "));

  const HOST = "careers-fixture.icims.com";
  const EMAIL = "jordan@example.test";
  const CAPTCHA = `iCIMS ${HOST}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${HOST} yourself.`;
  const CONSENT = `iCIMS ${HOST}: the account step asks you to accept a statement the agent does not recognize ("I accept"). Finish the step at ${HOST} yourself.`;

  function holdHost(file: string, hold: { kind: "captcha" | "consent-unknown"; reason: string } | null) {
    const now = new Date().toISOString();
    putIcimsAccount(file, {
      host: HOST, email: EMAIL, password: null, account: null,
      hold: hold ? { ...hold, at: now, attempts: 1 } : null, createdAt: now, updatedAt: now
    });
  }

  /** A pursued needs-review posting on a fixture iCIMS host whose account step is held by a CAPTCHA. */
  function icimsHeldJob(database: DatabaseSync, dataDir: string) {
    const jobId = needsReviewJob(database, { extra: ELIXIR, sourceUrl: `https://${HOST}/jobs/5388/job` });
    fit(database, jobId, 86);
    expect(getCandidate(database, LOCAL_CANDIDATE_ID)?.email).toBe(EMAIL);
    const file = join(dataDir, "icims-accounts.json");
    holdHost(file, { kind: "captcha", reason: CAPTCHA });
    const settings: PipelineSettings = { ...policy, autoApply: true, icimsAccounts: { email: EMAIL, file, mailbox: null } };
    return { jobId, file, settings };
  }

  it("notes an iCIMS host held for you once per reason and opens no browser", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, file, settings } = icimsHeldJob(database, dataDir);

    const first = await pass(database, dataDir, settings, neverOpen);
    expect(first.prepared.map((entry) => entry.jobId)).toEqual([jobId]);
    expect(first.started).toEqual([]);
    expect(first.waiting).toEqual([{ jobId, siteKey: `icims:${HOST}`, reason: "icims-account", detail: CAPTCHA }]);
    expect(first.notStarted).toEqual([{ jobId, reason: CAPTCHA }]);
    expect(notes(database, jobId)).toEqual([NOT_STARTED_PREFIX + CAPTCHA]);
    expect(newest(database, jobId)).toBe(NOT_STARTED_PREFIX + CAPTCHA);
    expect(listBrowserRuns(database, jobId)).toEqual([]);

    const second = await pass(database, dataDir, settings, neverOpen);
    expect(second.notStarted).toEqual([]);
    expect(notes(database, jobId)).toHaveLength(1);

    holdHost(file, { kind: "consent-unknown", reason: CONSENT });
    const third = await pass(database, dataDir, settings, neverOpen);
    expect(third.notStarted).toEqual([{ jobId, reason: CONSENT }]);
    expect(notes(database, jobId)).toEqual([NOT_STARTED_PREFIX + CAPTCHA, NOT_STARTED_PREFIX + CONSENT]);
    database.close();
  });

  it("notes the company cap again once its package was prepared again", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);
    for (const index of [1, 2]) automaticApplication(database, { companyName: "Southwind Labs", sourceUrl: `https://example.test/history/${index}` });
    const settings: PipelineSettings = { ...policy, autoApply: true };
    const dataDir = disposableDataDir();

    await pass(database, dataDir, settings, neverOpen);
    expect(capEvents(database, jobId)).toHaveLength(1);

    logApplicationEvent(database, { jobId, fromStatus: "PREPARING", toStatus: "READY_FOR_REVIEW", detail: "Verified package ready to apply." });
    const second = await pass(database, dataDir, settings, neverOpen);
    expect(capEvents(database, jobId)).toHaveLength(2);
    expect(second.notStarted).toEqual([{ jobId, reason: companyCapReason("Southwind Labs", 2) }]);
    expect(second.skipped).toEqual([]);
    expect(newest(database, jobId)).toBe(companyCapReason("Southwind Labs", 2));

    const third = await pass(database, dataDir, settings, neverOpen);
    expect(third.notStarted).toEqual([]);
    expect(capEvents(database, jobId)).toHaveLength(2);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    database.close();
  });

  it("notes a pursued posting whose AI fit no longer says apply, once", async () => {
    const database = disposableDatabase();
    const jobId = needsReviewJob(database, { extra: ELIXIR });
    fit(database, jobId, 86);
    const prepared = await pass(database, disposableDataDir(), policy);
    expect(prepared.prepared.map((entry) => entry.jobId)).toEqual([jobId]);

    fit(database, jobId, 86, { confidence: "LOW" });
    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage());
    expect(report.started).toEqual([]);
    const noted = notes(database, jobId);
    expect(noted).toHaveLength(1);
    expect(noted[0]).toContain("a needs-review posting starts only while its current AI fit meets your auto-submit bar");
    expect(noted[0]).toContain("Fit: the AI's confidence is low.");

    const again = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage());
    expect(again.notStarted).toEqual([]);
    expect(notes(database, jobId)).toHaveLength(1);
    expect(listBrowserRuns(database, jobId)).toEqual([]);
    database.close();
  });

  it("starts every ready package prepared on an earlier pass, with no per-pass limit", async () => {
    const database = disposableDatabase();
    const seededId = seededJob(database);
    const jobIds = ["Southwind Labs", "Eastgate Works", "Northgate Labs"].map((companyName, index) => {
      const jobId = postingWith(database, seededId, { extra: ELIXIR, companyName, sourceUrl: `https://example.test/internships/limit-${index}` });
      expect(getJobMatch(database, jobId)?.verdict).toBe("NEEDS_REVIEW");
      fit(database, jobId, 86);
      return jobId;
    });
    const prepared = await pass(database, disposableDataDir(), policy);
    expect(prepared.prepared.map((entry) => entry.jobId).sort()).toEqual([...jobIds].sort());
    expect(prepared.started).toEqual([]);

    const report = await pass(database, disposableDataDir(), { ...policy, autoApply: true }, async () => fakePage());
    expect(report.started.map((entry) => entry.jobId).sort()).toEqual([...jobIds].sort());
    for (const jobId of jobIds) expect(listBrowserRuns(database, jobId)).toHaveLength(1);
    database.close();
  });

  it("explains ready packages read-only for pnpm pipeline:ready", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, file, settings } = icimsHeldJob(database, dataDir);
    await pass(database, dataDir, settings, neverOpen);
    const eventCount = () => (database.prepare("SELECT COUNT(*) AS count FROM application_events").get() as { count: number }).count;
    const events = eventCount();

    const held = explainReadyPackages(database, { settings, dataDir });
    expect(held.off).toBeNull();
    expect(held.entries.find((entry) => entry.jobId === jobId)).toMatchObject({ kind: "wait", reason: CAPTCHA });
    const lines = readyReportLines(held);
    expect(lines.some((line) => line.startsWith(`  ${jobId.slice(0, 8)} Southwind Labs — `) && line.endsWith(CAPTCHA))).toBe(true);
    expect(lines).toContain("Ready to apply: 1 package(s); 0 would start on the next pass.");
    expect(lines).toContain("By outcome: would start 0, target 0, company cap 0, waiting 1, held 0, other 0.");
    expect(eventCount()).toBe(events);

    holdHost(file, null);
    expect(explainReadyPackages(database, { settings, dataDir }).entries.find((entry) => entry.jobId === jobId))
      .toMatchObject({ kind: "start", reason: "would start" });
    expect(explainReadyPackages(database, { settings: { ...settings, autoApply: false }, dataDir }).off)
      .toBe("Auto-apply is off (INTERNSHIP_AGENT_AUTO_APPLY=1 turns it on), so no browser run starts.");
    expect(eventCount()).toBe(events);
    database.close();
  });
});

describe("sign-in-choices hosts (Track 155)", () => {
  const HOST = "careers.fixturesoft.example";
  const SITE = `signin:${HOST}`;
  const SIGN_IN_URL = `https://${HOST}/careers/apply?pid=0000000000001`;
  const WAIT_NOTE = NOT_STARTED_PREFIX + signInWaitNote(HOST);
  const notes = (database: DatabaseSync, jobId: string) => listApplicationEvents(database, jobId)
    .filter((event) => event.detail?.startsWith(NOT_STARTED_PREFIX)).map((event) => event.detail);
  const stopOf = (database: DatabaseSync, jobId: string) => signInStopOf(listApplicationEvents(database, jobId));

  /** Shaped like Microsoft Careers' apply page for a signed-out browser (captured 2026-11-27): named sign-in choices and no form. */
  function signInChoicesPages(opened: string[]): PageFactory {
    return async (url) => {
      opened.push(url);
      return {
        ...fakePage(),
        url: () => SIGN_IN_URL,
        title: async () => "Careers at Fixture Soft",
        collectControls: async () => [{ tag: "button", label: "Sign in using Microsoft" }, { tag: "button", label: "Sign in using Google" }],
        bodyText: async () => "Sign in\nSelect a method below to Sign in.\nSign in using Microsoft\nSign in using Google\nFirst time here? Create an account"
      };
    };
  }

  function formPages(opened: string[]): PageFactory {
    return async (url) => {
      opened.push(url);
      return fakePage();
    };
  }

  /** A qualified "Fixture Soft" posting at the host with a current AI fit at the bar. */
  function fixtureSoftJob(database: DatabaseSync, seededId: string, index: number): string {
    const jobId = postingWith(database, seededId, { companyName: "Fixture Soft", sourceUrl: `https://${HOST}/careers/job/${index}` });
    fit(database, jobId, 86);
    return jobId;
  }

  it("spends one run per host, holds later postings there on the same sign-in, and starts them all once you signed in", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const seededId = seededJob(database);
    const first = fixtureSoftJob(database, seededId, 1);
    const second = fixtureSoftJob(database, seededId, 2);
    const prepared = await pass(database, dataDir, policy);
    expect(prepared.prepared.map((entry) => entry.jobId).sort()).toEqual([first, second].sort());
    for (const jobId of [first, second]) expect(statusOf(database, jobId)).toBe("READY_FOR_REVIEW");

    // (a) One page opens; the other posting at the host waits on the same sign-in.
    const opened: string[] = [];
    const settings: PipelineSettings = { ...policy, autoApply: true };
    const report = await pass(database, dataDir, settings, signInChoicesPages(opened));
    expect(opened).toHaveLength(1);
    const stopped = [first, second].find((jobId) => stopOf(database, jobId) !== null)!;
    const waiting = stopped === first ? second : first;
    expect(stopOf(database, stopped)).toMatchObject({ url: SIGN_IN_URL, host: HOST });
    expect(stopOf(database, waiting)).toBeNull();
    expect(notes(database, waiting)).toEqual([WAIT_NOTE]);
    expect(report.waiting).toEqual([{ jobId: waiting, siteKey: SITE, reason: "sign-in" }]);
    expect(report.started).toEqual([]);
    for (const jobId of [first, second]) expect(listBrowserRuns(database, jobId)).toEqual([]);

    // (b) A posting at the host prepared later opens no page either; pnpm pipeline:ready says so and writes nothing.
    const third = fixtureSoftJob(database, seededId, 3);
    await pass(database, dataDir, policy);
    expect(statusOf(database, third)).toBe("READY_FOR_REVIEW");
    const later: string[] = [];
    const next = await pass(database, dataDir, settings, signInChoicesPages(later));
    expect(later).toEqual([]);
    expect(notes(database, third)).toEqual([WAIT_NOTE]);
    expect(next.waiting).toEqual(expect.arrayContaining([{ jobId: third, siteKey: SITE, reason: "sign-in" }]));
    const eventCount = () => (database.prepare("SELECT COUNT(*) AS count FROM application_events").get() as { count: number }).count;
    const events = eventCount();
    expect(explainReadyPackages(database, { settings, dataDir }).entries.find((entry) => entry.jobId === third))
      .toMatchObject({ kind: "wait", reason: signInWaitNote(HOST) });
    expect(eventCount()).toBe(events);

    // (c) The Sign-ins tab lists the host with the stopped job and the stop's address; the start step waits on it.
    const holds = listSignInHolds(database);
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ host: HOST, siteKey: SITE, url: SIGN_IN_URL, session: null });
    expect(holds[0]!.jobs.map((job) => job.jobId)).toEqual([stopped]);
    expect(signInWaitHosts(database).get(HOST)).toEqual({ host: HOST, siteKey: SITE, jobs: 1 });
    expect(observeApplicationHolds(database, dataDir).observations.filter((entry) => entry.jobId === stopped))
      .toEqual([expect.objectContaining({ reason: "account-stop", owner: "candidate" })]);

    // (d) After your sign-in the stopped job is requeued and every ready posting at the host starts.
    saveBrowserSession(database, { site: SITE, status: "connected", detail: "Signed in at the fixture host.", checkedAt: new Date().toISOString() });
    expect(requeueSignInHolds(database, HOST)).toEqual([stopped]);
    expect(listApplicationEvents(database, stopped).at(-1)?.detail?.startsWith(SIGNED_IN_REQUEUE_PREFIX)).toBe(true);
    expect(listSignInHolds(database)).toEqual([]);
    expect(signInWaitHosts(database).size).toBe(0);
    expect(observeApplicationHolds(database, dataDir).observations.filter((entry) => entry.jobId === stopped)).toEqual([]);
    const started: string[] = [];
    const after = await pass(database, dataDir, { ...settings, companyCap: 10 }, formPages(started));
    // Each posting's page opens (the policy's submit opens it again).
    expect(new Set(started).size).toBe(3);
    expect(after.started.map((entry) => entry.jobId).sort()).toEqual([first, second, third].sort());
    expect(after.waiting.filter((entry) => entry.reason === "sign-in")).toEqual([]);
    for (const jobId of [first, second, third]) expect(notes(database, jobId).filter((note) => note === WAIT_NOTE).length).toBeLessThanOrEqual(1);
    database.close();
  });

  it("waits on the host again after a sign-in-choices stop newer than the confirmed session", () => {
    const database = disposableDatabase();
    const jobId = historyJob(database, { companyName: "Fixture Soft", status: "READY_FOR_REVIEW", sourceUrl: `https://${HOST}/careers/job/9` });
    logApplicationEvent(database, {
      jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
      detail: "Automatic browser run needs you: " + signInChoicesReason(SIGN_IN_URL, ["Sign in using Microsoft", "Sign in using Google"])
    });
    saveBrowserSession(database, { site: SITE, status: "connected", detail: "Signed in earlier.", checkedAt: "2026-01-01T00:00:00.000Z" });
    expect(signInWaitHosts(database).get(HOST)).toEqual({ host: HOST, siteKey: SITE, jobs: 1 });
    saveBrowserSession(database, { site: SITE, status: "connected", detail: "Signed in since.", checkedAt: "2999-01-01T00:00:00.000Z" });
    expect(signInWaitHosts(database).has(HOST)).toBe(false);
    saveBrowserSession(database, { site: SITE, status: "signed_out", detail: "Still the choices.", checkedAt: "2999-01-01T00:00:00.000Z" });
    expect(signInWaitHosts(database).has(HOST)).toBe(true);
    database.close();
  });

  it("requeues with a retry event, and reads a stop only while nothing newer decides", () => {
    expect(SIGNED_IN_REQUEUE_PREFIX.startsWith(AUTOMATIC_RETRY_PREFIX)).toBe(true);
    const stop = {
      detail: "Automatic browser run needs you: " + signInChoicesReason(SIGN_IN_URL, ["Sign in using Microsoft", "Sign in using Google"]),
      createdAt: "2026-12-04T10:00:00.000Z"
    };
    expect(signInStopOf([stop])).toEqual({ url: SIGN_IN_URL, host: HOST, at: stop.createdAt });
    expect(signInStopHost(stop.detail)).toEqual({ url: SIGN_IN_URL, host: HOST });
    const later = (detail: string) => [stop, { detail, createdAt: "2026-12-04T11:00:00.000Z" }];
    expect(signInStopOf(later("Not pursued for your target: Fixture reason."))).toBeNull();
    expect(signInStopOf(later(AUTOMATIC_RETRY_PREFIX + "fixture fix."))).toBeNull();
    expect(signInStopOf(later("Automatic browser run failed: fixture failure."))).toBeNull();
    // Not-started notes and status changes do not decide.
    expect(signInStopOf(later(WAIT_NOTE))).toEqual({ url: SIGN_IN_URL, host: HOST, at: stop.createdAt });
    expect(signInStopOf(later("Verified package ready to apply."))).toEqual({ url: SIGN_IN_URL, host: HOST, at: stop.createdAt });
    expect(signInStopOf([{ detail: "Automatic browser run needs you: No application form was found at https://example.test/.", createdAt: stop.createdAt }]))
      .toBeNull();
  });
});
