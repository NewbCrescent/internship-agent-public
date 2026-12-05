import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  closeProfileDatabase,
  createResumeEntry,
  getBrowserRun,
  listApplicationEvents,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  saveApplicationPackage,
  saveBrowserRun,
  saveQuestionAnswer,
  updateBrowserRun
} from "@internship-agent/db";
import { factDefinitions, type BrowserRun, type PauseRecord, type SpanDecision } from "@internship-agent/domain";
import {
  buildSpanBasis,
  listAnswerInbox,
  listMissingInfo,
  passSpanRecheck,
  rankMissingBasisItems,
  runQuestionContext,
  runQuestionsSpanCommand,
  staleSpanRuns,
  type ModelProvider,
  type StructuredRequest,
  type StructuredResult
} from "@internship-agent/agent";

import { runPipelinePass } from "../../packages/agent/scripts/pipeline-pass";
import type { PipelineReport } from "../../packages/agent/src/pipeline-orchestrator";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace } from "./application-record-fixture";

/**
 * (Track 161) Missing basis items against disposable workspaces with fictional held runs: the ranking the Missing info
 * tab and `pnpm questions:span --report` share, the rows the tab renders, the held runs whose saved information changed
 * (from their span records' basis version), and the pipeline pass's bounded re-check of them with a fake model provider.
 * The global fetch throws, so nothing reaches the network.
 */

const STALE_VERSION = "0123456789abcdef";
const KIT_ITEM = "Which fixture kit does the candidate's club use?";
const KIT_ONE = "Which fixture kit does your club use?";
const KIT_TWO = "What fixture kit does the club use?";
const SHIFT = "Which fixture shift pattern suits you?";
const LAB_ONE = "Which fixture lab do you use?";
const LAB_TWO = "At which fixture lab do you work?";
const LAB_ITEM = "Which fixture lab does the candidate use?";
const GENDER = "Gender";
const VETERAN = "Are you a protected veteran?";
const TUTOR = "Have you tutored or TA'd for any classes?";
const KIT_OPTIONS = ["Alpha kit", "Beta kit"];

// A real protected catalog key (voluntary self-identification), looked up rather than assumed.
const PROTECTED_KEY = "eeo_disability_status";

type Workspace = { database: DatabaseSync; dataDir: string };

const savedManual = process.env.INTERNSHIP_AGENT_MANUAL_ONLY;

beforeEach(() => {
  delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("No network in this suite.");
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (savedManual === undefined) delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  else process.env.INTERNSHIP_AGENT_MANUAL_ONLY = savedManual;
  cleanupTemporaryDirectories();
});

function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  approvedJobId(database);
  return { database, dataDir };
}

function fixtureJob(ws: Workspace, company: string): string {
  const unique = randomUUID().slice(0, 8);
  const { jobId } = persistNormalizedPosting(ws.database, {
    companyName: company, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://example.test/jobs/${unique}`, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `missing-${unique}`,
    normalizedText: "Fixture posting for the Missing info tab.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  return jobId;
}

function asked(missingItemKey: string | null, missingItem: string | null, overrides: Partial<SpanDecision> = {}): SpanDecision {
  return {
    tier: "B", outcome: "asked", check: "model: new information", verifier: "not_run", citations: [],
    basisVersion: STALE_VERSION, at: "2026-12-05T00:00:00.000Z", missingItem, missingItemKey, ...overrides
  };
}

function pause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "radio", options: KIT_OPTIONS, ...overrides
  };
}

function heldRun(ws: Workspace, jobId: string, pauses: PauseRecord[], options: { updatedAt?: string; status?: BrowserRun["status"] } = {}): BrowserRun {
  const at = options.updatedAt ?? new Date().toISOString();
  const packageId = randomUUID();
  saveApplicationPackage(ws.database, { id: packageId, jobId, createdAt: at, summary: "Fixture", answers: [], bullets: [], claims: [] });
  return saveBrowserRun(ws.database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply/missing-info", status: options.status ?? "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((entry) => ({
      fieldId: entry.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: entry.question, key: entry.suggestedKey, scope: entry.suggestedScope, safeguard: entry.safeguard }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: at, updatedAt: at
  });
}

const draft = { text: "Fixture AI suggestion text", gate: null, reason: "AI review suggestion; not sent.", source: "pause_review" as const };

/** The ranking fixture: runs A–E, a cancelled run, and an answered pause, each on its own fictional posting. */
function seedRanking(ws: Workspace) {
  const alpha = "Fixture Missing Alpha";
  const beta = "Fixture Missing Beta";
  const gamma = "Fixture Missing Gamma";
  const delta = "Fixture Missing Delta";
  const epsilon = "Fixture Missing Epsilon";
  const a = heldRun(ws, fixtureJob(ws, alpha), [
    pause(KIT_ONE, "kit-1", { span: asked("fixture_kit", KIT_ITEM), draft }),
    pause(KIT_TWO, "kit-2", { span: asked("fixture_kit", KIT_ITEM), draft }),
    // Answered: ignored even though it carries an asked record.
    pause(KIT_ONE, "kit-done", { status: "answered", answer: "Alpha kit", span: asked("fixture_kit", KIT_ITEM) })
  ], { updatedAt: "2026-12-01T00:00:00.000Z" });
  const b = heldRun(ws, fixtureJob(ws, beta), [
    // No AI draft here, so its inbox question can be saved for reuse; run A's drafted questions are this run only.
    pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM) }),
    pause(SHIFT, "shift", { fieldKind: "text", options: undefined, span: asked("fixture_shift", null) })
  ], { updatedAt: "2026-12-02T00:00:00.000Z" });
  const c = heldRun(ws, fixtureJob(ws, gamma), [
    pause(LAB_ONE, "lab-1", { fieldKind: "text", options: undefined, span: asked(null, LAB_ITEM) }),
    pause(LAB_TWO, "lab-2", { fieldKind: "text", options: undefined, span: asked(null, "which fixture lab does the candidate use") })
  ], { updatedAt: "2026-12-03T00:00:00.000Z" });
  const d = heldRun(ws, fixtureJob(ws, delta), [
    pause(GENDER, "gender", { sensitive: true, options: ["Woman", "Man", "Decline to answer"] }),
    pause(VETERAN, "veteran", { fieldKind: "select", options: ["Yes", "No"], span: asked("fixture_vet", "Is the candidate a protected veteran?") }),
    // Unflagged and worded without a protected topic, but its record names a protected catalog key.
    pause("Do you need a fixture workplace accommodation?", "accommodation", { fieldKind: "select", options: ["Yes", "No"], span: asked(PROTECTED_KEY, null) }),
    pause(SHIFT, "shift", { fieldKind: "text", options: undefined, span: asked("fixture_shift", null) })
  ], { updatedAt: "2026-12-04T00:00:00.000Z" });
  const e = heldRun(ws, fixtureJob(ws, epsilon), [
    pause("Which fixture soldering station do you like at the lab?", "station", { fieldKind: "text", options: undefined }),
    pause("Which fixture bench do you book?", "bench", { fieldKind: "text", options: undefined, span: asked(null, null) })
  ], { updatedAt: "2026-12-04T12:00:00.000Z" });
  heldRun(ws, fixtureJob(ws, "Fixture Missing Cancelled"), [pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM) })], { status: "cancelled" });
  return { a, b, c, d, e, alpha, beta, gamma, delta };
}

describe("missing basis items (Track 161)", () => {
  it("ranks by applications fully unblocked, then questions, groups unkeyed items by text, and never lists protected questions", () => {
    expect(factDefinitions[PROTECTED_KEY].sensitivity).toBe("protected");
    const ws = workspace();
    const seeded = seedRanking(ws);
    const ranking = rankMissingBasisItems(ws.database);

    expect(ranking.items.map((item) => item.id)).toEqual(["key:fixture_kit", expect.stringMatching(/^text:/), "key:fixture_shift"]);
    const [kit, lab, shift] = ranking.items;
    expect(kit).toMatchObject({
      key: "fixture_kit", catalogLabel: null, title: KIT_ITEM, missingItem: KIT_ITEM,
      questions: 3, applications: 2, fullyUnblocked: 1, partlyUnblocked: 1,
      companies: [seeded.alpha, seeded.beta], examples: [KIT_ONE, KIT_TWO]
    });
    expect(kit!.members.map((member) => `${member.runId}:${member.fieldId}:${member.number}`))
      .toEqual([`${seeded.a.id}:kit-1:1`, `${seeded.a.id}:kit-2:2`, `${seeded.b.id}:kit:1`]);
    expect(lab).toMatchObject({
      key: null, title: LAB_ITEM, missingItem: LAB_ITEM, questions: 2, applications: 1, fullyUnblocked: 1, partlyUnblocked: 0,
      companies: [seeded.gamma], examples: [LAB_ONE, LAB_TWO]
    });
    expect(shift).toMatchObject({
      key: "fixture_shift", title: "fixture shift", missingItem: null, questions: 2, applications: 2, fullyUnblocked: 0, partlyUnblocked: 2,
      companies: [seeded.beta, seeded.delta]
    });

    expect(ranking.selfIdentification).toEqual({ questions: 3, applications: 1 });
    expect(ranking.unmeasuredQuestions).toBe(1);
    expect(ranking.unattributedQuestions).toBe(1);
    expect(ranking.heldApplications).toBe(5);
    const text = JSON.stringify(ranking);
    expect(text).not.toContain(GENDER);
    expect(text).not.toContain("protected veteran");
    expect(text).not.toContain("fixture_vet");
    expect(text).not.toContain(PROTECTED_KEY);
    expect(text).not.toContain(factDefinitions[PROTECTED_KEY].label);
    ws.database.close();
  });

  it("prints the questions:span --report section from the same ranking", async () => {
    const ws = workspace();
    seedRanking(ws);
    const output: string[] = [];
    expect(await runQuestionsSpanCommand(["--report", "--profile", "demo"], {
      openReadOnly: () => ws.database, closeReadOnly: () => {}, log: (line) => output.push(line), env: {}
    })).toBe(0);
    const kitLine = `  fixture_kit: 3 held question(s), 2 application(s), e.g. "${KIT_ITEM}"`;
    expect(output).toContain("Missing basis items (key: held questions, applications, example):");
    expect(output).toContain(kitLine);
    expect(output[output.indexOf(kitLine) + 1]).toBe("    fully unblocks 1 application(s), partly 1");
    expect(output).toContain(`  (no key): 2 held question(s), 1 application(s), e.g. "${LAB_ITEM}"`);
    const shiftLine = "  fixture_shift: 2 held question(s), 2 application(s)";
    expect(output).toContain(shiftLine);
    expect(output.indexOf(kitLine)).toBeLessThan(output.indexOf(shiftLine));
    expect(output.join("\n")).not.toContain(GENDER);
    expect(output.join("\n")).not.toContain("protected veteran");
    expect(output.join("\n")).not.toContain(PROTECTED_KEY);
    ws.database.close();
  });

  it("gives each Missing info row one inbox question with no AI suggestion, and only plain data", async () => {
    const ws = workspace();
    const seeded = seedRanking(ws);
    const page = await listMissingInfo(ws.database);
    expect(page.rows.map((row) => row.id)[0]).toBe("key:fixture_kit");
    for (const row of page.rows) expect(row).not.toHaveProperty("members");

    const kit = page.rows[0]!;
    expect(kit.answer).not.toBeNull();
    expect(kit.answer!.question.suggestion).toBeNull();
    expect(kit.answer!.question.sensitive).toBe(false);
    // A reusable question is chosen over earlier members whose inbox question is this run only.
    const inbox = await listAnswerInbox(ws.database);
    const memberQuestions = inbox.applications
      .filter((application) => application.runId === seeded.a.id || application.runId === seeded.b.id)
      .flatMap((application) => application.questions
        .filter((question) => question.fieldId.startsWith("kit-") || question.fieldId === "kit")
        .map((question) => ({ runId: application.runId, question })));
    expect(memberQuestions.some((entry) => entry.question.suggestion === "Fixture AI suggestion text")).toBe(true);
    expect(memberQuestions.map((entry) => `${entry.runId === seeded.a.id ? "A" : "B"}:${entry.question.fieldId}:${entry.question.memory}`).sort())
      .toEqual(["A:kit-1:once", "A:kit-2:once", "B:kit:question"]);
    expect(kit.answer).toMatchObject({ runId: seeded.b.id, jobId: seeded.b.jobId, companyName: seeded.beta });
    expect(kit.answer!.question).toMatchObject({ fieldId: "kit", memory: "question" });

    expect(page.selfIdentification).toEqual({ questions: 3, applications: 1 });
    expect(page.unmeasuredQuestions).toBe(1);
    const text = JSON.stringify(page);
    expect(text).not.toContain(GENDER);
    expect(text).not.toContain("protected veteran");
    expect(text).not.toContain("Fixture AI suggestion text");
    expect(JSON.parse(text)).toEqual(page);
    ws.database.close();
  });

  it("finds the held runs whose saved information changed from their span records' basis version", () => {
    const ws = workspace();
    const current = heldRun(ws, fixtureJob(ws, "Fixture Stale Current"), [pause(KIT_ONE, "kit")]);
    const version = buildSpanBasis(ws.database, LOCAL_CANDIDATE_ID, runQuestionContext(ws.database, current)).version;
    updateBrowserRun(ws.database, current.id, { pauses: [pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM, { basisVersion: version }) })] });
    const tierA = heldRun(ws, fixtureJob(ws, "Fixture Stale Tier A"), [pause(KIT_ONE, "kit", { span: asked("fixture_kit", null, { tier: "A", check: "statement of fact" }) })]);
    const openEnded = heldRun(ws, fixtureJob(ws, "Fixture Stale Open Ended"), [pause(KIT_ONE, "kit", { span: asked(null, null, { tier: "open-ended", check: "open-ended" }) })]);
    const mapped = heldRun(ws, fixtureJob(ws, "Fixture Stale Mapped"), [pause(KIT_ONE, "kit", { span: asked(null, null, { check: "mapped question" }) })]);
    const timeRelative = heldRun(ws, fixtureJob(ws, "Fixture Stale Time Relative"), [pause(KIT_ONE, "kit", { span: asked(null, null, { check: "time-relative standing" }) })]);
    const unmeasured = heldRun(ws, fixtureJob(ws, "Fixture Stale Unmeasured"), [pause(KIT_ONE, "kit")]);
    const noVersion = heldRun(ws, fixtureJob(ws, "Fixture Stale No Version"), [pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM, { basisVersion: null }) })]);

    expect(staleSpanRuns(ws.database)).toEqual([]);
    // A new saved answer changes the basis, so the run asked against the old one is looked at again; the others never are.
    saveQuestionAnswer(ws.database, { candidateId: LOCAL_CANDIDATE_ID, question: "Which fixture robot do you build with?", answerKind: "text", answer: "Fixture Rover", sourceRunId: null });
    const stale = staleSpanRuns(ws.database).map((entry) => entry.run.id);
    expect(stale).toEqual([current.id]);
    for (const run of [tierA, openEnded, mapped, timeRelative, unmeasured, noVersion]) expect(stale).not.toContain(run.id);
    expect(rankMissingBasisItems(ws.database).staleRuns).toBe(1);
    ws.database.close();
  });

  it("never lists or ranks a missing item whose text or key names a protected topic; it is counted as self-identification (Track 166)", async () => {
    const ws = workspace();
    heldRun(ws, fixtureJob(ws, "Fixture Protected Item"), [
      pause("Which fixture club do you lead?", "club", { fieldKind: "text", options: undefined, span: asked(null, "Does the candidate lead a veterans' club?") }),
      pause("Which fixture society do you chair?", "society", { fieldKind: "text", options: undefined, span: asked("fixture_society", "Is the candidate in a disability advocacy society?") }),
      pause("Which fixture team do you coach?", "team", { fieldKind: "text", options: undefined, span: asked("veteran_team", null) }),
      pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM) })
    ]);
    const ranking = rankMissingBasisItems(ws.database);
    expect(ranking.items.map((item) => item.id)).toEqual(["key:fixture_kit"]);
    expect(ranking.items[0]).toMatchObject({ fullyUnblocked: 0, partlyUnblocked: 1 });
    expect(ranking.selfIdentification).toEqual({ questions: 3, applications: 1 });
    const output: string[] = [];
    expect(await runQuestionsSpanCommand(["--report", "--profile", "demo"], {
      openReadOnly: () => ws.database, closeReadOnly: () => {}, log: (line) => output.push(line), env: {}
    })).toBe(0);
    for (const text of [JSON.stringify(ranking), JSON.stringify(await listMissingInfo(ws.database)), output.join("\n")]) {
      expect(text).not.toMatch(/veteran|disabilit|fixture_society/i);
    }
    ws.database.close();
  });
});

type Review = {
  id: string; verdict: "saved_answer" | "needs_candidate" | "draft" | "derived"; key: string | null; option: string | null; reason: string; draft: string | null;
  answer?: string | null; citations?: string[] | null; missingItem?: string | null; missingItemKey?: string | null;
};
type ReviewInput = { questions: Array<{ id: string; label: string }>; basis?: Array<{ id: string; kind: string; text: string }> };
type VerifyInput = { items: Array<{ id: string }> };

/** A model stand-in answering the review and the verifier by task, recording every request. */
function fakeModel(review: (input: ReviewInput) => Review[]) {
  const requests: Array<StructuredRequest<unknown>> = [];
  const provider: ModelProvider = {
    available: true,
    async complete<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      requests.push(request as StructuredRequest<unknown>);
      const parsed = JSON.parse(request.input) as unknown;
      const value = request.task === "application.span_verify"
        ? { verdicts: (parsed as VerifyInput).items.map((item) => ({ id: item.id, verdict: "agree" })) }
        : { reviews: review(parsed as ReviewInput) };
      return { value: request.schema.parse(value), model: "fake-model", inputTokens: 100, outputTokens: 30, reasoningTokens: 0, durationMs: 5 };
    }
  };
  return { provider, requests, reviews: () => requests.filter((request) => request.task === "application.pause_review") };
}

const reviewOf = (input: ReviewInput) => input.questions.flatMap((question): Review[] => {
  if (question.label === TUTOR) {
    const cited = input.basis?.find((item) => item.text.includes("Programming Tutor"))?.id ?? "b0";
    return [{ id: question.id, verdict: "derived", key: null, option: "Yes", answer: "Yes", citations: [cited], reason: "Follows from the saved entry.", draft: null }];
  }
  return [{ id: question.id, verdict: "needs_candidate", key: null, option: null, reason: "Nothing saved settles it.", draft: null, missingItemKey: "fixture_kit", missingItem: KIT_ITEM }];
});

describe("the pipeline pass's span re-check (Track 161)", () => {
  it("looks again at a bounded number of changed held runs, and calls no model when it is off or nothing changed", async () => {
    const ws = workspace();
    createResumeEntry(ws.database, {
      candidateId: LOCAL_CANDIDATE_ID, section: "experience", source: { kind: "user" }, reviewStatus: "APPROVED",
      content: {
        title: "Fixture Code Academy", role: "Programming Tutor", linkLabel: null, linkUrl: null, location: "Example City, CA", dateText: "2024 - 2025",
        bullets: ["Taught weekly Python lessons to middle school students."], startMonth: "2024-06", endMonth: "2025-08", isCurrent: false
      }
    });
    const tutorRun = heldRun(ws, fixtureJob(ws, "Fixture Recheck Tutor"), [
      pause(TUTOR, "tutor", { fieldKind: "select", options: ["Yes", "No"], span: asked(null, "Has the candidate tutored?") })
    ]);
    const kitRun = heldRun(ws, fixtureJob(ws, "Fixture Recheck Kit"), [
      pause(KIT_ONE, "kit", { span: asked("fixture_kit", KIT_ITEM) }),
      pause(SHIFT, "shift", { fieldKind: "text", options: undefined, span: asked("fixture_shift", null) })
    ]);

    const idle = fakeModel(reviewOf);
    expect(await passSpanRecheck(ws.database, { env: { INTERNSHIP_AGENT_MANUAL_ONLY: "1" }, provider: () => idle.provider })).toBeNull();
    expect(await passSpanRecheck(ws.database, { env: { INTERNSHIP_AGENT_SPAN_ANSWERS: "0" }, provider: () => idle.provider })).toBeNull();
    expect(await passSpanRecheck(ws.database, { env: { INTERNSHIP_AGENT_PAUSE_REVIEW: "0" }, provider: () => idle.provider })).toBeNull();
    expect(idle.requests).toHaveLength(0);
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => null }))
      .toBe("Span answering: 2 held application(s) wait to be looked at again (your saved information changed), but no model is configured.");

    // Fewest open questions first: the tutor run is looked at, the kit run waits for the next pass.
    const model = fakeModel(reviewOf);
    const first = await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider, limit: 1 });
    expect(model.reviews()).toHaveLength(1);
    expect(first).toMatch(/^Span answering: looked again at 1 held application\(s\) whose saved information changed: /);
    expect(first).toMatch(/; 1 more wait for the next pass\.$/);
    expect(getBrowserRun(ws.database, kitRun.id)!.pauses.map((entry) => entry.span?.basisVersion)).toEqual([STALE_VERSION, STALE_VERSION]);
    // The tutor question follows from the approved resume entry, so the re-check derives it.
    const tutor = getBrowserRun(ws.database, tutorRun.id)!.pauses[0]!;
    expect(first).toBe("Span answering: looked again at 1 held application(s) whose saved information changed: 1 question(s) derived from your saved information, 0 left to you; 1 more wait for the next pass.");
    expect(tutor.status).toBe("answered");
    expect(tutor.span).toMatchObject({ outcome: "derived", tier: "B", verifier: "agree" });
    expect(tutor.span?.basisVersion).not.toBe(STALE_VERSION);
    expect(listApplicationEvents(ws.database, tutorRun.jobId).some((event) => event.detail?.startsWith("AI review looked at 1 open question(s)"))).toBe(true);

    // The next pass looks at the kit run: its asked records now carry the current basis version.
    const second = await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider });
    expect(second).toBe("Span answering: looked again at 1 held application(s) whose saved information changed: 0 question(s) derived from your saved information, 2 left to you.");
    const version = buildSpanBasis(ws.database, LOCAL_CANDIDATE_ID, runQuestionContext(ws.database, kitRun)).version;
    expect(getBrowserRun(ws.database, kitRun.id)!.pauses.map((entry) => entry.span?.basisVersion)).toEqual([version, version]);
    expect(listApplicationEvents(ws.database, kitRun.jobId).some((event) => event.detail?.startsWith("AI review looked at 2 open question(s)"))).toBe(true);

    // Nothing changed since: no model call.
    const calls = model.requests.length;
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider })).toBeNull();
    expect(model.requests).toHaveLength(calls);
    ws.database.close();
  });

  it("counts a run that changed while it was checked only as changed (Track 166)", async () => {
    const ws = workspace();
    createResumeEntry(ws.database, {
      candidateId: LOCAL_CANDIDATE_ID, section: "experience", source: { kind: "user" }, reviewStatus: "APPROVED",
      content: {
        title: "Fixture Code Academy", role: "Programming Tutor", linkLabel: null, linkUrl: null, location: "Example City, CA", dateText: "2024 - 2025",
        bullets: ["Taught weekly Python lessons to middle school students."], startMonth: "2024-06", endMonth: "2025-08", isCurrent: false
      }
    });
    const tutorRun = heldRun(ws, fixtureJob(ws, "Fixture Changing Tutor"), [
      pause(TUTOR, "tutor", { fieldKind: "select", options: ["Yes", "No"], span: asked(null, "Has the candidate tutored?") })
    ], { updatedAt: "2026-12-01T00:00:00.000Z" });
    const changing = fakeModel((input) => {
      updateBrowserRun(ws.database, tutorRun.id, {});
      return reviewOf(input);
    });
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => changing.provider }))
      .toBe("Span answering: looked again at 1 held application(s) whose saved information changed: 0 question(s) derived from your saved information, 0 left to you, 1 changed while checking.");
    expect(getBrowserRun(ws.database, tutorRun.id)!.pauses[0]!.status).toBe("open");
    ws.database.close();
  });
});

const pipelineEnv = ["INTERNSHIP_AGENT_AUTO_APPLY", "INTERNSHIP_AGENT_AUTO_SUBMIT", "INTERNSHIP_AGENT_TARGET_TERM", "GITHUB_TOKEN",
  "INTERNSHIP_AGENT_DISCORD_BOT_TOKEN", "INTERNSHIP_AGENT_DISCORD_USER_ID", "MODEL_API_KEY", "INTERNSHIP_AGENT_DISCOVERY_BUDGET_MS"];

describe("the pipeline pass calls the span re-check before its advance step (Track 161)", () => {
  let directory = "";
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "internship-agent-missing-pass-"));
    saved = Object.fromEntries(["INTERNSHIP_AGENT_DATA_DIR", ...pipelineEnv].map((name) => [name, process.env[name]]));
    process.env.INTERNSHIP_AGENT_DATA_DIR = directory;
    for (const name of pipelineEnv) delete process.env[name];
  });

  afterEach(() => {
    closeProfileDatabase("real");
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(directory, { recursive: true, force: true });
  });

  it("logs the re-check's line before advancing, and a failing re-check never fails the pass", async () => {
    const order: string[] = [];
    const report: PipelineReport = { analyzed: [], prepared: [], started: [], stopped: [], waiting: [], held: [], skipped: [], submitted: [], errors: [] };
    const advance = async (): Promise<PipelineReport> => { order.push("advance"); return report; };
    const receipts = async () => ({ pending: 0, mailbox: "none-pending" as const, confirmed: [] });
    const lines: string[] = [];
    const result = await runPipelinePass({
      profile: "real", sourceIds: [], log: (line) => lines.push(line), advance, receipts,
      spanRecheck: async () => { order.push("span"); return "Span answering: fixture line."; }
    });
    expect(result).toBe(report);
    expect(order).toEqual(["span", "advance"]);
    expect(lines).toContain("Span answering: fixture line.");

    const failing: string[] = [];
    const again = await runPipelinePass({
      profile: "real", sourceIds: [], log: (line) => failing.push(line), advance, receipts,
      spanRecheck: async () => { throw new Error("fixture failure"); }
    });
    expect(again).toBe(report);
    expect(failing).toContain("Span answering: held runs not looked at again (Error); the pass is unaffected.");
    expect(failing).toContainEqual(expect.stringMatching(/^Analyzed 0 left over;/));
  });
});
