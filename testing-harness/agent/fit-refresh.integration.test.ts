import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getFitInputVersion,
  getJobPosting,
  getSemanticFit,
  getSemanticFitFailure,
  holdRequirementLabels,
  listJobSummaries,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  recordSemanticFitFailure,
  saveApplicationIntent,
  saveBrowserRun,
  saveDiscoverySkip,
  saveSemanticFit,
  seedDevelopmentData
} from "@internship-agent/db";
import { APPLICATION_INTENT_EXAMPLE, type BrowserRun, type PauseRecord } from "@internship-agent/domain";
import {
  acquirePipelineLock,
  advancePipeline,
  evaluateAndPersistMatch,
  fitAttemptTier,
  postingTargetDecision,
  runFitRefreshCommand,
  UnavailableModelProvider,
  type FitRefreshDeps,
  type PageFactory,
  type PipelineSettings
} from "@internship-agent/agent";
import type { ModelProvider, StructuredRequest } from "../../packages/agent/src/model/provider";

/**
 * Track 173: the order a pipeline pass asks for AI fits in (applications nearest to submission first) and the
 * one-shot `pnpm fit:refresh` command. Disposable SQLite and data directories, fake model providers; no network,
 * no browser.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function workspace(): { database: DatabaseSync; path: string; dataDir: string } {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-fit-refresh-"));
  temporaryDirectories.push(directory);
  const path = join(directory, "test.sqlite");
  const database = createDatabase(path);
  seedDevelopmentData(database);
  const dataDir = join(directory, "data");
  return { database, path, dataDir };
}

type CountingProvider = ModelProvider & { jobIds: string[] };

/** A valid WEAK/LOW judgment for every request (no citations to validate); records the job of each call. */
function counting(options: { fail?: boolean } = {}): CountingProvider {
  return {
    available: true,
    jobIds: [],
    async complete<T>(request: StructuredRequest<T>) {
      this.jobIds.push(request.jobId ?? "");
      if (options.fail) throw new Error("fixture provider failure");
      const input = JSON.parse(request.input) as { postingText: string };
      return {
        value: request.schema.parse({
          score: 23, rating: "WEAK", confidence: "LOW", summary: "Candidate alignment is limited in this synthetic fixture.",
          strengths: [], gaps: [{ text: "Depth is not demonstrated.", postingQuote: input.postingText.slice(0, 60), citations: [] }],
          unknowns: ["Applicant pool is unknown."]
        }),
        model: "fixture", inputTokens: 10, outputTokens: 10, reasoningTokens: 0, durationMs: 1
      };
    }
  };
}

/** A copy of the seeded posting with its own source, matched, at the given status and creation time. */
function clonePosting(database: DatabaseSync, fromJobId: string, input: {
  status: string; createdAt?: string; title?: string; text?: string;
}): string {
  const posting = getJobPosting(database, fromJobId)!;
  const sourceUrl = `https://example.test/fit-refresh/${randomUUID()}`;
  const title = input.title ?? posting.title;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: posting.companyName, title, employmentType: posting.employmentType,
    applicationType: posting.source.applicationType, sourceUrl, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `hash-${sourceUrl}`, normalizedText: input.text ?? posting.snapshot.normalizedText,
    locations: posting.locations.map(({ jobId: _jobId, ...location }) => location),
    compensation: posting.compensation,
    requirements: posting.requirements.map(({ id: _id, jobId: _jobId, ...requirement }) => requirement),
    technologies: posting.technologies.map(({ jobId: _jobId, ...technology }) => technology),
    constraints: posting.constraints,
    publication: posting.publication ?? null
  });
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL' WHERE job_id = ?").run(jobId);
  evaluateAndPersistMatch(jobId, { database, candidateId: LOCAL_CANDIDATE_ID });
  database.prepare("UPDATE jobs SET status = ? WHERE id = ?").run(input.status, jobId);
  if (input.createdAt) database.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").run(input.createdAt, jobId);
  return jobId;
}

function openPause(): PauseRecord {
  return {
    fieldId: randomUUID(), label: "What is your favorite color?", question: "What is your favorite color?", suggestedKey: null,
    suggestedScope: null, safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null
  };
}

function heldRun(database: DatabaseSync, jobId: string, status: BrowserRun["status"]): BrowserRun {
  const packageId = randomUUID();
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)")
    .run(packageId, jobId, "2026-11-20T00:00:00.000Z", "{}");
  return saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply", status, packageId, variantId: null, baseResumeId: null,
    atsKind: "greenhouse", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true, decisions: [],
    pauses: status === "paused-needs-input" ? [openPause()] : [], submittedAnswers: null, confirmationText: null,
    submissionApprovedAt: null, createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:00.000Z"
  });
}

function saveFit(database: DatabaseSync, jobId: string, score = 60) {
  saveSemanticFit(database, jobId, getFitInputVersion(database, jobId), {
    score, rating: "MODERATE", confidence: "MEDIUM", summary: "Fixture judgment.", strengths: [], gaps: [], unknowns: ["Applicant pool."],
    decisions: [], unknownCount: 1, model: "fixture", evaluatedAt: new Date().toISOString(), version: 2
  });
}

const OLD = "2026-11-01T00:00:00.000Z";

/**
 * The real workspace's shape on 2026-12-05, scaled down: an older application at the submit step whose AI fit a
 * profile change made stale, an older paused application and an older ready package with no fit, and 30 newer
 * qualified postings with no fit.
 */
function staleHeldWorkspace() {
  const { database, path, dataDir } = workspace();
  const seeded = listJobSummaries(database)[0]!.id;
  evaluateAndPersistMatch(seeded, { database, candidateId: LOCAL_CANDIDATE_ID });
  const submitStep = clonePosting(database, seeded, { status: "APPLYING", createdAt: OLD });
  heldRun(database, submitStep, "awaiting-approval");
  saveFit(database, submitStep);
  // A real profile change (the candidate's application intent) bumps the fit context, so the fit is out of date.
  saveApplicationIntent(database, LOCAL_CANDIDATE_ID, APPLICATION_INTENT_EXAMPLE);
  const paused = clonePosting(database, seeded, { status: "APPLYING", createdAt: "2026-11-01T00:00:01.000Z" });
  heldRun(database, paused, "paused-needs-input");
  const ready = clonePosting(database, seeded, { status: "READY_FOR_REVIEW", createdAt: "2026-11-01T00:00:02.000Z" });
  const newer: string[] = [];
  for (let index = 0; index < 30; index += 1) newer.push(clonePosting(database, seeded, { status: "QUALIFIED" }));
  return { database, path, dataDir, seeded, submitStep, paused, ready, newer };
}

const neverOpen: PageFactory = async () => { throw new Error("must not open a browser"); };

function pass(database: DatabaseSync, dataDir: string, fitProvider: ModelProvider, settings: Partial<PipelineSettings> = {}) {
  return advancePipeline({
    database, dataDir, openPage: neverOpen, voiceDrafter: null, renderPdf: async () => ({ pages: 1 }),
    fitProvider, labelProvider: new UnavailableModelProvider(),
    settings: { autoApply: false, minFit: 101, ...settings }
  });
}

describe("pipeline pass AI-fit order (Track 173)", () => {
  it("re-assesses an application at the submit step first after a profile change made every fit stale", async () => {
    const { database, dataDir, submitStep, paused, ready } = staleHeldWorkspace();
    expect(getSemanticFit(database, submitStep)?.stale).toBe(true);
    const model = counting();
    await pass(database, dataDir, model);
    expect(model.jobIds).toHaveLength(25);
    expect(model.jobIds.slice(0, 3)).toEqual([submitStep, paused, ready]);
    expect(getSemanticFit(database, submitStep)?.stale).toBe(false);
    database.close();
  });

  it("keeps the pass's rules at the top tier: a skip, a recent failure, a label hold, and a target skip get no model call", async () => {
    const { database, dataDir } = workspace();
    const seeded = listJobSummaries(database)[0]!.id;
    const atSubmit = (title?: string, text?: string) => {
      const jobId = clonePosting(database, seeded, { status: "APPLYING", createdAt: OLD, title, text });
      heldRun(database, jobId, "awaiting-approval");
      return jobId;
    };
    const skipped = atSubmit();
    saveDiscoverySkip(database, { jobId: skipped, reason: "Not interested", preferenceNote: null });
    const failed = atSubmit();
    recordSemanticFitFailure(database, failed);
    const labelHeld = atSubmit();
    const snapshotId = (database.prepare("SELECT id FROM job_snapshots WHERE job_id = ? AND superseded_at IS NULL").get(labelHeld) as { id: string }).id;
    holdRequirementLabels(database, { jobId: labelHeld, snapshotId, reason: "Fixture label hold." });
    const posting = getJobPosting(database, seeded)!;
    const otherTerm = atSubmit("Fall 2026 Software Engineering Intern",
      `Fall 2026 Software Engineering Intern\nThis internship runs during the Fall 2026 semester only.\n${posting.snapshot.normalizedText}`);
    const target = { season: "summer" as const, year: 2027 };
    expect(postingTargetDecision(database, otherTerm, target).outcome).toBe("skip");
    const control = atSubmit();
    expect(postingTargetDecision(database, control, target).outcome).not.toBe("skip");

    const model = counting();
    await pass(database, dataDir, model, { target });
    expect(model.jobIds).not.toContain(skipped);
    expect(model.jobIds).not.toContain(failed);
    expect(model.jobIds).not.toContain(labelHeld);
    expect(model.jobIds).not.toContain(otherTerm);
    expect(model.jobIds[0]).toBe(control);
    database.close();
  });

  it("maps each status to its tier", () => {
    expect(fitAttemptTier("APPLYING", true)).toBe(0);
    expect(fitAttemptTier("QUALIFIED", true)).toBe(0);
    expect(fitAttemptTier("APPLYING", false)).toBe(1);
    expect(fitAttemptTier("READY_FOR_REVIEW", false)).toBe(2);
    expect(fitAttemptTier("QUALIFIED", false)).toBe(3);
    expect(fitAttemptTier("ANALYZING", false)).toBe(3);
    expect(fitAttemptTier("DISCOVERED", false)).toBe(4);
    expect(fitAttemptTier("APPROVED", false)).toBe(4);
  });
});

function tableState(database: DatabaseSync) {
  return {
    context: database.prepare("SELECT version FROM semantic_fit_context WHERE id = 1").get(),
    cache: database.prepare("SELECT job_id, context_version, assessment_json FROM semantic_fit_cache ORDER BY job_id").all(),
    failures: database.prepare("SELECT * FROM semantic_fit_failures ORDER BY job_id").all(),
    invocations: database.prepare("SELECT COUNT(*) AS count FROM model_invocations").get()
  };
}

function cli(fixture: { database: DatabaseSync; path: string; dataDir: string }, provider: ModelProvider, overrides: Partial<FitRefreshDeps> = {}) {
  const lines: string[] = [];
  const locks: string[] = [];
  const deps: Partial<FitRefreshDeps> = {
    openReadOnly: () => new DatabaseSync(fixture.path, { readOnly: true }),
    open: () => fixture.database,
    close: () => {},
    dataDir: () => fixture.dataDir,
    acquireLock: (dataDir) => {
      locks.push(dataDir);
      return acquirePipelineLock(dataDir);
    },
    provider: () => provider,
    log: (line) => lines.push(line),
    env: {},
    ...overrides
  };
  return { lines, locks, run: (argv: string[]) => runFitRefreshCommand(argv, deps) };
}

describe("pnpm fit:refresh (Track 173)", () => {
  it("dry run lists the submit-step posting first and writes nothing, takes no lock, and calls no model", async () => {
    const fixture = staleHeldWorkspace();
    const model = counting();
    const before = tableState(fixture.database);
    for (const argv of [["--profile", "real"], ["--profile", "real", "--dry-run"]]) {
      const command = cli(fixture, model);
      expect(await command.run(argv)).toBe(0);
      expect(command.lines[0]).toBe(`would assess ${fixture.submitStep.slice(0, 8)} Northstar Systems — Software Engineering Intern (at the submit step; out of date)`);
      expect(command.lines[1]).toContain(`${fixture.paused.slice(0, 8)} `);
      expect(command.lines[1]).toContain("(application in progress; missing)");
      expect(command.lines[2]).toContain("(ready to start; missing)");
      expect(command.lines.filter((line) => line.startsWith("would assess"))).toHaveLength(25);
      expect(command.lines.at(-1)).toBe("Dry run on real: 25 would be assessed (1 at the submit step); nothing was written. Run again with --apply to assess them.");
      expect(command.locks).toEqual([]);
    }
    expect(model.jobIds).toEqual([]);
    expect(tableState(fixture.database)).toEqual(before);
    fixture.database.close();
  });

  it("--held lists only applications in progress, --limit caps the list, and an unconfigured provider is noted", async () => {
    const fixture = staleHeldWorkspace();
    const held = cli(fixture, counting());
    expect(await held.run(["--profile", "real", "--held"])).toBe(0);
    expect(held.lines.filter((line) => line.startsWith("would assess"))).toEqual([
      `would assess ${fixture.submitStep.slice(0, 8)} Northstar Systems — Software Engineering Intern (at the submit step; out of date)`,
      `would assess ${fixture.paused.slice(0, 8)} Northstar Systems — Software Engineering Intern (application in progress; missing)`
    ]);
    const limited = cli(fixture, new UnavailableModelProvider());
    expect(await limited.run(["--profile", "real", "--limit", "1"])).toBe(0);
    expect(limited.lines.filter((line) => line.startsWith("would assess"))).toHaveLength(1);
    expect(limited.lines.at(-1)).toBe("Note: the model provider is not configured, so --apply would assess nothing.");
    fixture.database.close();
  });

  it("--job selects a named posting despite a recent failure, reports one that needs nothing, and refuses unknown or ambiguous values", async () => {
    const fixture = staleHeldWorkspace();
    recordSemanticFitFailure(fixture.database, fixture.ready);
    const current = fixture.newer[0]!;
    saveFit(fixture.database, current);
    const model = counting();
    const named = cli(fixture, model);
    expect(await named.run(["--profile", "real", "--job", fixture.ready.slice(0, 8), "--job", current])).toBe(0);
    expect(named.lines).toContain(`would assess ${fixture.ready.slice(0, 8)} Northstar Systems — Software Engineering Intern (ready to start; missing)`);
    expect(named.lines).toContain(`not needed ${current.slice(0, 8)} Northstar Systems — Software Engineering Intern: has a current AI fit`);
    expect(named.lines.at(-1)).toContain("Dry run on real: 1 would be assessed (0 at the submit step)");

    const unknown = cli(fixture, model);
    expect(await unknown.run(["--profile", "real", "--apply", "--job", "ffffffff"])).toBe(2);
    expect(unknown.lines).toEqual(["unknown job ffffffff"]);
    // Two postings whose ids share a 9-character prefix (renamed with their current snapshots, the rows listing reads).
    const ids = listJobSummaries(fixture.database).map((job) => job.id).slice(5, 7);
    fixture.database.exec("PRAGMA foreign_keys = OFF;");
    for (const id of ids) {
      const renamed = `abcdef01-${id.slice(9)}`;
      fixture.database.prepare("UPDATE jobs SET id = ? WHERE id = ?").run(renamed, id);
      fixture.database.prepare("UPDATE job_snapshots SET job_id = ? WHERE job_id = ?").run(renamed, id);
    }
    fixture.database.exec("PRAGMA foreign_keys = ON;");
    const ambiguous = cli(fixture, model);
    expect(await ambiguous.run(["--profile", "real", "--apply", "--job", "abcdef01-"])).toBe(2);
    expect(ambiguous.lines).toEqual(["ambiguous job abcdef01-"]);
    expect(model.jobIds).toEqual([]);
    fixture.database.close();
  });

  it("--apply --held assesses exactly the listed postings under the lock; a failing model is recorded", async () => {
    const fixture = staleHeldWorkspace();
    const model = counting();
    const apply = cli(fixture, model);
    expect(await apply.run(["--profile", "real", "--apply", "--held"])).toBe(0);
    expect(model.jobIds.sort()).toEqual([fixture.submitStep, fixture.paused].sort());
    expect(apply.locks).toEqual([fixture.dataDir]);
    expect(getSemanticFit(fixture.database, fixture.submitStep)?.stale).toBe(false);
    expect(getSemanticFit(fixture.database, fixture.paused)?.stale).toBe(false);
    expect(apply.lines).toContain(`assessed ${fixture.submitStep.slice(0, 8)} Northstar Systems: AI fit 23 (weak, low confidence)`);
    expect(apply.lines.at(-1)).toBe("Assessed 2 of 2 on real (0 failed).");

    const failing = counting({ fail: true });
    const broken = cli(fixture, failing);
    expect(await broken.run(["--profile", "real", "--apply", "--job", fixture.ready])).toBe(1);
    expect(failing.jobIds).toEqual([fixture.ready]);
    expect(broken.lines).toContain(`failed ${fixture.ready.slice(0, 8)} Northstar Systems: the AI fit failed; the pipeline retries it after 24 hours`);
    expect(getSemanticFitFailure(fixture.database, fixture.ready)).not.toBeNull();
    expect(broken.lines.at(-1)).toBe("Assessed 0 of 1 on real (1 failed).");
    fixture.database.close();
  });

  it("--apply refuses while a pipeline pass holds the lock, and with an unconfigured provider, writing nothing", async () => {
    const fixture = staleHeldWorkspace();
    const before = tableState(fixture.database);
    const release = acquirePipelineLock(fixture.dataDir);
    const model = counting();
    try {
      const locked = cli(fixture, model);
      expect(await locked.run(["--profile", "real", "--apply"])).toBe(1);
      expect(locked.lines).toHaveLength(1);
      expect(locked.lines[0]).toMatch(/^Not changed: A pipeline run is already in progress/);
    } finally {
      release();
    }
    const unavailable = cli(fixture, new UnavailableModelProvider());
    expect(await unavailable.run(["--profile", "real", "--apply"])).toBe(1);
    expect(unavailable.lines).toEqual(["The model provider is not configured; nothing was assessed."]);
    expect(unavailable.locks).toEqual([]);
    expect(model.jobIds).toEqual([]);
    expect(tableState(fixture.database)).toEqual(before);
    fixture.database.close();
  });

  it("returns 2 with the usage for malformed arguments", async () => {
    const fixture = staleHeldWorkspace();
    for (const argv of [
      [], ["--profile", "real", "--apply", "--dry-run"], ["--profile", "real", "--held", "--job", "abcdef0123"],
      ["--profile", "real", "--limit", "0"], ["--profile", "real", "--limit", "501"], ["--profile", "real", "--bogus"],
      ["--profile", "real", "--job"], ["--profile", "real", "--job", "abc"], ["--profile", "staging"]
    ]) {
      const command = cli(fixture, counting());
      expect(await command.run(argv)).toBe(2);
      expect(command.lines).toEqual(["Usage: pnpm fit:refresh --profile real|demo [--dry-run | --apply] [--held | --job <id> ...] [--limit N]"]);
    }
    fixture.database.close();
  });
});
