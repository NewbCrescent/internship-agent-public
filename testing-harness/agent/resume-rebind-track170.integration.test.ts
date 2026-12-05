/**
 * Track 170: a held run whose uploaded resume was replaced on the same channel sends the channel's current upload
 * instead of stopping. Disposable workspace, in-memory pages, fictional data only.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createDatabase,
  getBrowserRun,
  listApplicationEvents,
  listProjectEvidenceProfiles,
  LOCAL_CANDIDATE_ID,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveCandidateFact,
  seedDevelopmentData,
  updateBrowserRun
} from "@internship-agent/db";
import { AUTO_SUBMIT_EVENT, type BrowserField, type FillDecision } from "@internship-agent/domain";
import { baseResumeFilePath, baseResumeUploadPath, type BrowserPage, type RawControl } from "@internship-agent/browser";
import {
  ANSWERED_CONTINUE_FAILURE,
  answerRunPause,
  approveApplication,
  approveRunSubmission,
  approveRunSubmissionAutomatically,
  BASE_RESUME_REBOUND_EVENT,
  continueBrowserRun,
  evaluateAndPersistMatch,
  planBaseResumeRebind,
  prepareApplication,
  rebindSupersededBaseResume,
  startBrowserRun,
  storeBaseResume,
  submitBrowserRun
} from "@internship-agent/agent";
import { REBIND_RESUME_USAGE, runRebindResumeCommand } from "../../packages/agent/src/rebind-resume";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-rebind-"));
  temporaryDirectories.push(directory);
  return createDatabase(join(directory, "test.sqlite"));
}

function disposableDataDir(): string {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-rebind-data-"));
  temporaryDirectories.push(directory);
  return directory;
}

/** In-memory stand-in for a page: records fills, never touches a browser. */
function fakePage(overrides: {
  controls?: RawControl[];
  submitted?: { clicked: boolean };
  url?: string;
  title?: string;
} = {}): BrowserPage & { filled: Map<string, string>; uploads: Map<string, string> } {
  const filled = new Map<string, string>();
  const uploads = new Map<string, string>();
  if (overrides.submitted) overrides.submitted.clicked = false;
  let submitted = false;
  return {
    filled,
    uploads,
    url: () => overrides.url ?? "https://app.joinhandshake.com/apply/900001",
    title: async () => overrides.title ?? "Handshake application",
    collectControls: async () => overrides.controls ?? FILE_CONTROLS,
    bodyText: async () => (submitted ? "Thank you! Your application was received." : "Please fix the errors below."),
    fillField: async (field: BrowserField, value: string) => { filled.set(field.id, value); },
    chooseOption: async (field: BrowserField, option: string) => { filled.set(field.id, option); },
    setChecked: async (field: BrowserField, checked: boolean) => { filled.set(field.id, String(checked)); },
    uploadFile: async (field: BrowserField, path: string) => { uploads.set(field.id, path); },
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

function approvedJobId(database: DatabaseSync): string {
  seedDevelopmentData(database);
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
  prepareApplication(row.id, { database });
  approveApplication(row.id, { database });
  return row.id;
}

function setApplicationType(database: DatabaseSync, jobId: string, type: "HANDSHAKE_INTERNAL" | "EXTERNAL_ATS") {
  database.prepare("UPDATE jobs SET application_type = ? WHERE id = ?").run(type, jobId);
}

/** The default (2028) and alternate-profile (2029) graduation answers. */
function graduationFacts(database: DatabaseSync) {
  for (const [scope, value] of [
    [{ kind: "global" }, "2028-05-15"],
    [{ kind: "application_channel", channel: "handshake_internal" }, "2029-05-15"]
  ] as const) {
    saveCandidateFact(database, {
      candidateId: LOCAL_CANDIDATE_ID,
      key: "graduation_date",
      scope,
      value,
      source: "user",
      sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." },
      confidence: 1,
      rememberedAt: "2026-09-22T12:00:00.000Z"
    });
  }
}

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n% fixture base resume\n%%EOF\n");
const NEWER_BYTES = new TextEncoder().encode("%PDF-1.7\n% newer\n%%EOF\n");
const NAME_A = "Jordan Rivera Resume A.pdf";
const NAME_B = "Jordan Rivera Resume B.pdf";
const GREENHOUSE_URL = "https://boards.greenhouse.io/example/jobs/1";
const HANDSHAKE_URL = "https://app.joinhandshake.com/apply/900001";

const RESUME_CLUB_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
  { tag: "input", type: "radio", id: "club", label: "Which student club do you belong to?", required: true, options: ["Robotics", "Chess"] },
  { tag: "input", type: "file", id: "resume", label: "Resume", required: true },
  { tag: "button", label: "Submit application" }
];

const FILE_CONTROLS: RawControl[] = [
  { tag: "input", type: "text", id: "q1", label: "What is your available start date?", required: true },
  { tag: "input", type: "file", id: "resume", label: "Resume", required: true },
  { tag: "button", label: "Submit application" }
];

const renderPdf = async () => ({ pages: 1 });

function reboundEvents(database: DatabaseSync, jobId: string) {
  return listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(BASE_RESUME_REBOUND_EVENT));
}

/** A default-channel one-page run paused on the club question, answered once (not remembered), with Resume A recorded. */
async function pausedAnsweredRun(database: DatabaseSync, dataDir: string) {
  const jobId = approvedJobId(database);
  setApplicationType(database, jobId, "EXTERNAL_ATS");
  const first = storeBaseResume({ channel: "default", label: "Resume A", originalName: NAME_A, bytes: PDF_BYTES }, { database, dataDir });
  const started = await startBrowserRun(jobId, GREENHOUSE_URL, {
    database, dataDir, renderPdf, openPage: async () => fakePage({ controls: RESUME_CLUB_CONTROLS, url: GREENHOUSE_URL, title: "Example" })
  });
  expect(started.run.status).toBe("paused-needs-input");
  expect(started.run.baseResumeId).toBe(first.id);
  expect(started.run.pauses.map((pause) => pause.fieldId)).toContain("club");
  await answerRunPause(started.run.id, "club", "chess", false, { database });
  return { jobId, runId: started.run.id, first };
}

/** A Handshake 2029-profile run awaiting approval with Resume A recorded on handshake_internal. */
async function awaitingHandshakeRun(database: DatabaseSync, dataDir: string) {
  const jobId = approvedJobId(database);
  setApplicationType(database, jobId, "HANDSHAKE_INTERNAL");
  graduationFacts(database);
  const first = storeBaseResume({ channel: "handshake_internal", label: "Resume A", originalName: NAME_A, bytes: PDF_BYTES }, { database, dataDir });
  const started = await startBrowserRun(jobId, HANDSHAKE_URL, { database, dataDir, renderPdf, openPage: async () => fakePage({ controls: FILE_CONTROLS }) });
  expect(started.run.status).toBe("awaiting-approval");
  expect(started.run.baseResumeId).toBe(first.id);
  return { jobId, runId: started.run.id, first };
}

describe("Track 170: a replaced uploaded resume is swapped into held runs", () => {
  it("continues a held run with the channel's current upload, keeps the answer given once, and logs labels and short hashes only", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, runId, first } = await pausedAnsweredRun(database, dataDir);
    const second = storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
    const page = fakePage({ controls: RESUME_CLUB_CONTROLS, url: GREENHOUSE_URL, title: "Example" });

    const continued = await continueBrowserRun(runId, { database, dataDir, renderPdf, openPage: async () => page, pauseReviewer: null, voiceDrafter: null });

    expect(continued.run.status).toBe("awaiting-approval");
    const staged = baseResumeUploadPath(dataDir, jobId, second.id, NAME_B);
    expect(page.uploads.get("resume")).toBe(staged);
    expect(new Uint8Array(readFileSync(staged))).toEqual(NEWER_BYTES);
    expect(continued.run.baseResumeId).toBe(second.id);
    const resumeDecision = continued.run.decisions.find((decision) => decision.fieldId === "resume");
    expect(resumeDecision?.basis).toEqual({ kind: "base_resume", baseResumeId: second.id });
    expect(resumeDecision?.reason).toContain("Resume B");
    expect(continued.run.decisions.find((decision) => decision.fieldId === "club")).toMatchObject({ action: "choose", value: "Chess" });
    expect(continued.run.pauses.find((pause) => pause.fieldId === "club")?.status).toBe("answered");
    const events = reboundEvents(database, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toContain(`"Resume A" (sha256 ${first.sha256.slice(0, 8)})`);
    expect(events[0]!.detail).toContain(`"Resume B" (sha256 ${second.sha256.slice(0, 8)})`);
    expect(events[0]!.detail).not.toContain("Jordan Rivera");
    expect(events[0]!.detail).not.toContain(".pdf");
    database.close();
  });

  it("withdraws a candidate approval that covered the old file and submits the newer upload only after a new approval", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, runId } = await awaitingHandshakeRun(database, dataDir);
    approveRunSubmission(runId, undefined, { database });
    const second = storeBaseResume({ channel: "handshake_internal", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
    const flag = { clicked: false };
    const openPage = vi.fn(async () => fakePage({ controls: FILE_CONTROLS, submitted: flag }));

    await expect(submitBrowserRun(runId, { database, dataDir, renderPdf, openPage, applicationRecord: null })).rejects.toThrow(/approve it again/);
    expect(flag.clicked).toBe(false);
    expect(openPage).not.toHaveBeenCalled();
    expect(getBrowserRun(database, runId)).toMatchObject({ status: "awaiting-approval", submissionApprovedAt: null, baseResumeId: second.id });
    const events = reboundEvents(database, jobId);
    expect(events).toHaveLength(1);
    expect(events[0]!.detail).toContain("submit approval covered the old file");

    approveRunSubmission(runId, undefined, { database });
    const submitPage = fakePage({ controls: FILE_CONTROLS });
    const submitted = await submitBrowserRun(runId, { database, dataDir, renderPdf, openPage: async () => submitPage, applicationRecord: null });
    expect(submitted.status).toBe("submitted");
    expect(submitPage.uploads.get("resume")).toBe(baseResumeUploadPath(dataDir, jobId, second.id, NAME_B));
    expect(submitted.baseResumeId).toBe(second.id);
    database.close();
  });

  it("lets the auto-submit policy swap the file, re-check its blockers, and log its own approval after the swap", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, runId } = await awaitingHandshakeRun(database, dataDir);
    const second = storeBaseResume({ channel: "handshake_internal", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });

    const approved = approveRunSubmissionAutomatically(runId, ["Track 170 test basis."], { database, dataDir });
    expect(approved.baseResumeId).toBe(second.id);
    expect(approved.submissionApprovedAt).not.toBeNull();
    const events = listApplicationEvents(database, jobId);
    const swapIndex = events.findIndex((event) => event.detail?.startsWith(BASE_RESUME_REBOUND_EVENT));
    const policyIndex = events.findIndex((event) => event.detail?.startsWith(AUTO_SUBMIT_EVENT));
    expect(swapIndex).toBeGreaterThanOrEqual(0);
    expect(policyIndex).toBeGreaterThan(swapIndex);

    const page = fakePage({ controls: FILE_CONTROLS });
    const submitted = await submitBrowserRun(runId, { database, dataDir, renderPdf, openPage: async () => page, policyApproval: true, applicationRecord: null });
    expect(submitted.status).toBe("submitted");
    expect(page.uploads.get("resume")).toBe(baseResumeUploadPath(dataDir, jobId, second.id, NAME_B));
    database.close();
  });

  it("still holds a run with a kept attachment after the swap", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, runId } = await awaitingHandshakeRun(database, dataDir);
    const run = getBrowserRun(database, runId)!;
    const kept: FillDecision = {
      fieldId: "attached",
      action: "keep",
      value: null,
      basis: null,
      reason: "The site already holds an attached file.",
      pause: null
    };
    updateBrowserRun(database, runId, { decisions: [...run.decisions, kept] });
    const second = storeBaseResume({ channel: "handshake_internal", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });

    expect(() => approveRunSubmissionAutomatically(runId, ["Track 170 test basis."], { database, dataDir })).toThrow(/kept an attachment/);
    expect(getBrowserRun(database, runId)).toMatchObject({ submissionApprovedAt: null, baseResumeId: second.id });
    expect(reboundEvents(database, jobId)).toHaveLength(1);
    database.close();
  });

  describe("keeps the stop", () => {
    it("when INTERNSHIP_AGENT_RESUME_SOURCE=generated is set", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDataDir();
      const { jobId, runId, first } = await pausedAnsweredRun(database, dataDir);
      storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
      vi.stubEnv("INTERNSHIP_AGENT_RESUME_SOURCE", "generated");
      await expect(continueBrowserRun(runId, {
        database, dataDir, renderPdf, openPage: async () => fakePage({ controls: RESUME_CLUB_CONTROLS, url: GREENHOUSE_URL, title: "Example" }),
        pauseReviewer: null, voiceDrafter: null
      })).rejects.toThrow(/replaced by a newer upload/);
      expect(getBrowserRun(database, runId)?.baseResumeId).toBe(first.id);
      expect(reboundEvents(database, jobId)).toHaveLength(0);
      database.close();
    });

    it("when the current upload changed on disk", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDataDir();
      const { jobId, runId, first } = await pausedAnsweredRun(database, dataDir);
      const second = storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
      appendFileSync(baseResumeFilePath(dataDir, second.fileName), "tampered");
      const openPage = vi.fn(async () => fakePage({ controls: RESUME_CLUB_CONTROLS, url: GREENHOUSE_URL, title: "Example" }));
      await expect(continueBrowserRun(runId, { database, dataDir, renderPdf, openPage, pauseReviewer: null, voiceDrafter: null })).rejects.toThrow(/changed on disk/);
      expect(openPage).not.toHaveBeenCalled();
      expect(getBrowserRun(database, runId)?.baseResumeId).toBe(first.id);
      expect(reboundEvents(database, jobId)).toHaveLength(0);
      database.close();
    });

    it("when the run's graduation profile uses the other channel", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDataDir();
      const { jobId, runId, first } = await pausedAnsweredRun(database, dataDir);
      const run = updateBrowserRun(database, runId, { applicationProfile: "transcript" });
      storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
      const plan = planBaseResumeRebind(database, run, { dataDir });
      expect(plan).toMatchObject({ kind: "kept", fileProblem: false });
      expect(plan.kind === "kept" ? plan.reason : "").toMatch(/profile/);
      const result = rebindSupersededBaseResume(database, run, { dataDir });
      expect(result.run).toBe(run);
      expect(result.swaps).toEqual([]);
      expect(getBrowserRun(database, runId)?.baseResumeId).toBe(first.id);
      expect(reboundEvents(database, jobId)).toHaveLength(0);
      database.close();
    });

    it("when the run was submitted", async () => {
      const database = disposableDatabase();
      const dataDir = disposableDataDir();
      const { jobId, runId, first } = await pausedAnsweredRun(database, dataDir);
      const run = updateBrowserRun(database, runId, { status: "submitted" });
      storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
      const plan = planBaseResumeRebind(database, run, { dataDir });
      expect(plan.kind).toBe("kept");
      expect(plan.kind === "kept" ? plan.reason : "").toMatch(/submitted/);
      rebindSupersededBaseResume(database, run, { dataDir });
      expect(getBrowserRun(database, runId)?.baseResumeId).toBe(first.id);
      expect(reboundEvents(database, jobId)).toHaveLength(0);
      database.close();
    });
  });

  it("pnpm pipeline:rebind-resume: the dry run writes nothing, a held lock refuses --apply, --apply swaps past an earlier failed continue, bad arguments print the usage", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDataDir();
    const { jobId, runId } = await pausedAnsweredRun(database, dataDir);
    const second = storeBaseResume({ channel: "default", label: "Resume B", originalName: NAME_B, bytes: NEWER_BYTES }, { database, dataDir });
    const before = getBrowserRun(database, runId)!;
    // The pipeline's earlier continue failed on the replaced upload, at the run's current updated_at.
    const failureAt = before.updatedAt;
    database.prepare("INSERT INTO application_events (id, job_id, from_status, to_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      randomUUID(), jobId, "APPLYING", "APPLYING",
      ANSWERED_CONTINUE_FAILURE + '"Resume A" was replaced by a newer upload after this run was planned.', failureAt
    );
    const lines: string[] = [];
    const deps = {
      openReadOnly: () => database,
      closeReadOnly: () => {},
      open: () => database,
      close: () => {},
      dataDir: () => dataDir,
      acquireLock: () => () => {},
      log: (line: string) => { lines.push(line); },
      env: {}
    };
    const short = runId.slice(0, 8);

    expect(await runRebindResumeCommand(["--profile", "demo"], deps)).toBe(0);
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^would rebind ${short} \\(paused-needs-input\\): "Resume A" [0-9a-f]{8} -> "Resume B" [0-9a-f]{8}; 1 answered question\\(s\\) kept$`)));
    expect(lines).toContainEqual(expect.stringMatching(/^would rebind 1 run\(s\) \(1 paused, 0 awaiting approval, 0 with a submit approval withdrawn\); 0 kept the stop; /));
    expect(lines).toContain("Dry run: nothing changed. Run again with --apply to swap them in.");
    expect(lines.join("\n")).not.toContain("Jordan Rivera");
    expect(getBrowserRun(database, runId)).toMatchObject({ baseResumeId: before.baseResumeId, updatedAt: before.updatedAt });
    expect(reboundEvents(database, jobId)).toHaveLength(0);

    lines.length = 0;
    expect(await runRebindResumeCommand(["--profile", "demo", "--apply"], {
      ...deps, acquireLock: () => { throw new Error("A pipeline pass is already running."); }
    })).toBe(1);
    expect(lines[0]).toMatch(/^Not changed:/);
    expect(getBrowserRun(database, runId)?.baseResumeId).toBe(before.baseResumeId);
    expect(reboundEvents(database, jobId)).toHaveLength(0);

    lines.length = 0;
    expect(await runRebindResumeCommand(["--profile", "demo", "--apply"], deps)).toBe(0);
    const after = getBrowserRun(database, runId)!;
    expect(after.baseResumeId).toBe(second.id);
    expect(after.updatedAt > failureAt).toBe(true);
    expect(reboundEvents(database, jobId)).toHaveLength(1);
    expect(lines).toContainEqual(expect.stringMatching(new RegExp(`^rebound ${short} \\(paused-needs-input\\): `)));
    expect(lines).toContainEqual(expect.stringMatching(/^rebound 1 run\(s\) /));

    for (const argv of [["--profile"], ["--profile", "demo", "--apply", "--dry-run"], ["--bogus"]]) {
      lines.length = 0;
      expect(await runRebindResumeCommand(argv, deps)).toBe(2);
      expect(lines).toEqual([REBIND_RESUME_USAGE]);
    }
    database.close();
  });
});
