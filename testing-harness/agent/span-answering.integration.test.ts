import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createResumeEntry,
  getBrowserRun,
  getCandidate,
  getJobPosting,
  listApplicationEvents,
  LOCAL_CANDIDATE_ID,
  replaceCoursework,
  reviseResumeEntry,
  saveCandidateFact,
  saveQuestionAnswer,
  updateBrowserRun,
  type SaveCandidateFactInput
} from "@internship-agent/db";
import type { RawControl } from "@internship-agent/browser";
import { autoSubmitBlockers, derivedAnswerReason, type BrowserRun, type ResumeEntryContentInput } from "@internship-agent/domain";
import {
  answerRunPause,
  approveRunSubmissionAutomatically,
  automaticRetryBlocker,
  buildSpanBasis,
  continueBrowserRun,
  createPauseReviewer,
  createSpanVerifier,
  runQuestionsSpanCommand,
  startBrowserRun,
  type ModelProvider,
  type PauseReviewer,
  type QuestionsSpanDeps,
  type StructuredRequest,
  type StructuredResult
} from "@internship-agent/agent";

import { acquirePipelineLock } from "../../packages/agent/src/pipeline-lock";
import { runAnswerCommand, runQuestionsCommand, type RunCommandDeps } from "../../packages/agent/src/run-answer";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage, POLICY_BASIS } from "./application-record-fixture";

/**
 * (Track 160) Span answering inside the AI review of a pause batch, against disposable workspaces with fictional data
 * and a fake model provider that answers the review (application.pause_review) and the independent verifier
 * (application.span_verify) by task. The global fetch throws, so nothing reaches the network.
 */

const HANDSHAKE_URL = "https://app.joinhandshake.com/apply/900001";
const TUTOR = "Have you tutored or TA'd for any classes?";
const COMPANY = "Current company";
const OTHER = "Which robot kit does your club use?";
const submitButton: RawControl = { tag: "button", label: "Submit application" };

type Workspace = { database: DatabaseSync; dataDir: string; jobId: string; company: string };
type Review = {
  id: string; verdict: "saved_answer" | "needs_candidate" | "draft" | "derived"; key: string | null; option: string | null; reason: string; draft: string | null;
  answer?: string | null; citations?: string[] | null; missingItem?: string | null; missingItemKey?: string | null;
};
type ReviewInput = { questions: Array<{ id: string; label: string; text?: string }>; basis?: Array<{ id: string; kind: string; text: string }>; savedAnswers: unknown[] };
type VerifyInput = { items: Array<{ id: string; question: string; answer: string; cited: Array<{ id: string; text: string }> }> };
type Verdict = { id: string; verdict: "agree" | "disagree" | "unsure" };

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
  const jobId = approvedJobId(database);
  const company = getJobPosting(database, jobId)!.companyName;
  return { database, dataDir, jobId, company };
}

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-11-25T00:00:00.000Z", ...input
  });
}

function experience(database: DatabaseSync, content: Partial<ResumeEntryContentInput> & { title: string }) {
  return createResumeEntry(database, {
    candidateId: LOCAL_CANDIDATE_ID, section: "experience", source: { kind: "user" }, reviewStatus: "APPROVED",
    content: { role: null, linkLabel: null, linkUrl: null, location: "Example City, CA", dateText: null, bullets: [], startMonth: null, endMonth: null, isCurrent: false, ...content }
  });
}

function tutorEntry(database: DatabaseSync) {
  return experience(database, {
    title: "Fixture Code Academy", role: "Programming Tutor", dateText: "2024 - 2025", startMonth: "2024-06", endMonth: "2025-08",
    bullets: ["Taught weekly Python lessons to middle school students."]
  });
}

function founderEntry(database: DatabaseSync) {
  return experience(database, { title: "Fixture Robotics Co", role: "Co-founder", startMonth: "2025-09", isCurrent: true });
}

const agreeAll = (input: VerifyInput): Verdict[] => input.items.map((item) => ({ id: item.id, verdict: "agree" }));

/** A model stand-in answering the review and the verifier by task, recording every request. */
function fakeModel(handlers: { review?: (input: ReviewInput) => Review[] | Error; verify?: (input: VerifyInput) => Verdict[] | Error }) {
  const requests: Array<StructuredRequest<unknown>> = [];
  const provider: ModelProvider = {
    available: true,
    async complete<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
      requests.push(request as StructuredRequest<unknown>);
      const parsed = JSON.parse(request.input) as unknown;
      const answer = request.task === "application.span_verify"
        ? (handlers.verify ?? agreeAll)(parsed as VerifyInput)
        : (handlers.review ?? (() => []))(parsed as ReviewInput);
      if (answer instanceof Error) throw answer;
      const value = request.task === "application.span_verify" ? { verdicts: answer } : { reviews: answer };
      return { value: request.schema.parse(value), model: "fake-model", inputTokens: 100, outputTokens: 30, reasoningTokens: 0, durationMs: 5 };
    }
  };
  return { provider, requests, verifyCalls: () => requests.filter((request) => request.task === "application.span_verify") };
}

const qid = (input: ReviewInput, label: string) => input.questions.find((question) => question.label === label)?.id;
const bid = (input: ReviewInput, includes: string) => input.basis?.find((item) => item.text.includes(includes))?.id ?? "b0";

function derived(input: ReviewInput, label: string, claim: { answer: string; option: string | null; citations: string[] }): Review[] {
  const id = qid(input, label);
  return id ? [{ id, verdict: "derived", key: null, reason: "Follows from the saved entry.", draft: null, ...claim }] : [];
}

function waits(input: ReviewInput, label: string, extra: Partial<Review> = {}): Review[] {
  const id = qid(input, label);
  return id ? [{ id, verdict: "needs_candidate", key: null, option: null, reason: "Nothing saved settles it.", draft: null, ...extra }] : [];
}

function select(id: string, label: string, options = ["Yes", "No"]): RawControl {
  return { tag: "select", id, label, required: true, options };
}

function text(id: string, label: string): RawControl {
  return { tag: "input", type: "text", id, label, required: true };
}

async function start(ws: Workspace, controls: RawControl[], pauseReviewer: PauseReviewer | null) {
  const page = fakePage({ controls });
  const report = await startBrowserRun(ws.jobId, HANDSHAKE_URL, {
    database: ws.database, dataDir: ws.dataDir, openPage: async () => page, voiceDrafter: null, pauseReviewer
  });
  return { run: report.run, page };
}

const details = (ws: Workspace) => listApplicationEvents(ws.database, ws.jobId).map((event) => event.detail ?? "");
const count = (database: DatabaseSync, table: string) => (database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const pauseOf = (run: BrowserRun, fieldId: string) => run.pauses.find((pause) => pause.fieldId === fieldId);
const decisionOf = (run: BrowserRun, fieldId: string) => run.decisions.find((decision) => decision.fieldId === fieldId);

describe("span answering (Track 160)", () => {
  it("derives the tutoring question from a saved tutor entry, marks it as not the candidate's words, and lets it auto-submit", async () => {
    const ws = workspace();
    const entry = tutorEntry(ws.database);
    const facts = count(ws.database, "candidate_facts");
    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor at Fixture Code Academy")] }) });
    const { run, page } = await start(ws, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));

    expect(model.requests.map((request) => request.task)).toEqual(["application.pause_review", "application.span_verify"]);
    expect(model.verifyCalls()[0]).toMatchObject({ tier: "cheap", reasoningEffort: "low", maxOutputTokens: 3000 });
    // The verifier sees only the question, its options, the answer, and the cited item.
    const verifyInput = JSON.parse(model.verifyCalls()[0]!.input) as VerifyInput;
    expect(verifyInput.items).toHaveLength(1);
    expect(verifyInput.items[0]!.cited.map((item) => item.text)).toEqual([expect.stringContaining("Programming Tutor at Fixture Code Academy")]);
    expect(model.verifyCalls()[0]!.input).not.toContain("Example Robotics Lab");

    expect(run.status).toBe("awaiting-approval");
    expect(page.filled.get("tutor")).toBe("Yes");
    const decision = decisionOf(run, "tutor")!;
    expect(decision).toMatchObject({ action: "choose", value: "Yes", reason: derivedAnswerReason(TUTOR) });
    expect(decision.basis).toMatchObject({ kind: "derived", citations: [expect.stringMatching(new RegExp(`^entry:${entry.id}#[0-9a-f]{16}$`))] });
    expect(pauseOf(run, "tutor")).toMatchObject({ status: "answered", answer: "Yes", span: { tier: "B", outcome: "derived", verifier: "agree", check: null } });
    expect(autoSubmitBlockers(run)).toEqual([]);

    const lines = details(ws);
    const line = lines.find((detail) => detail.startsWith(`AI review of "${TUTOR}"`))!;
    expect(line).toBe(`AI review of "${TUTOR}" (q1): verdict derived, tier B; derived from your saved information (resume entry ${entry.id.slice(0, 8)}), verifier agreed.`);
    expect(lines).toContain("Span answering: 1 derived from your saved information, 0 left to you (verifier: 1 agreed, 0 disagreed or unsure).");
    expect(lines).toContain("AI review looked at 1 open question(s): 0 matched saved answers, 0 wait for you, 0 suggested drafts (5 ms, 100 input and 30 output tokens).");
    expect(lines.join("\n")).not.toContain("Fixture Code Academy");

    // Never saved as a fact, question memory, or recorded wording.
    expect(count(ws.database, "candidate_question_answers")).toBe(0);
    expect(count(ws.database, "candidate_question_aliases")).toBe(0);
    expect(count(ws.database, "candidate_facts")).toBe(facts);
    expect(ws.database.prepare("SELECT task, outcome FROM model_invocations WHERE task = 'application.span_verify'").all()).toEqual([{ task: "application.span_verify", outcome: "succeeded" }]);

    approveRunSubmissionAutomatically(run.id, POLICY_BASIS, { database: ws.database });
    const approval = details(ws).find((detail) => detail.startsWith("Submission approved automatically by your auto-submit policy"))!;
    expect(approval).toContain(`Answers derived from your saved information (not your own words) for: "${TUTOR}".`);
    expect(approval).not.toMatch(/\bYes\b/);
    ws.database.close();
  });

  it("derives the current company by copying the current entry's name, and refuses an invented one", async () => {
    const ws = workspace();
    founderEntry(ws.database);
    const model = fakeModel({ review: (input) => derived(input, COMPANY, { answer: "Fixture Robotics Co", option: null, citations: [bid(input, "Co-founder at Fixture Robotics Co")] }) });
    const { run, page } = await start(ws, [text("company", COMPANY), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(page.filled.get("company")).toBe("Fixture Robotics Co");
    expect(decisionOf(run, "company")).toMatchObject({ action: "fill", basis: { kind: "derived" }, reason: derivedAnswerReason(COMPANY) });
    ws.database.close();

    const other = workspace();
    founderEntry(other.database);
    const invented = fakeModel({ review: (input) => derived(input, COMPANY, { answer: "Fictional Corp Holdings", option: null, citations: [bid(input, "Co-founder at Fixture Robotics Co")] }) });
    const second = await start(other, [text("company", COMPANY), submitButton], createPauseReviewer({ provider: invented.provider, database: other.database }));
    expect(second.run.status).toBe("paused-needs-input");
    expect(second.page.filled.has("company")).toBe(false);
    expect(pauseOf(second.run, "company")).toMatchObject({ status: "open", span: { outcome: "asked", check: "not a basis value", verifier: "not_run" } });
    expect(pauseOf(second.run, "company")?.question).toContain("AI review: span answering could not derive it (not a basis value); answer it yourself.");
    expect(invented.verifyCalls()).toHaveLength(0);
    other.database.close();
  });

  it("never lets the model author text: a sentence and an essay are refused, nothing is filled", async () => {
    const ws = workspace();
    founderEntry(ws.database);
    const essay = "Tell us about a project you are proud of";
    const model = fakeModel({
      review: (input) => [
        ...derived(input, COMPANY, { answer: "I co-founded Fixture Robotics Co. We build robots.", option: null, citations: [bid(input, "Fixture Robotics Co")] }),
        ...derived(input, essay, { answer: "Co-founded Fixture Robotics Co", option: null, citations: [bid(input, "Fixture Robotics Co")] })
      ]
    });
    const { run, page } = await start(ws, [text("company", COMPANY), { tag: "textarea", id: "essay", label: essay, required: true }, submitButton],
      createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(run.status).toBe("paused-needs-input");
    expect(page.filled.size).toBe(0);
    expect(pauseOf(run, "company")?.span).toMatchObject({ outcome: "asked", check: "prose" });
    expect(pauseOf(run, "essay")?.span).toMatchObject({ outcome: "asked", check: "open-ended", tier: "open-ended" });
    expect(run.decisions.some((decision) => decision.basis?.kind === "derived")).toBe(false);
    expect(model.verifyCalls()).toHaveLength(0);
    ws.database.close();
  });

  it("refuses a scoped-location question whose dates the saved availability does not cover, without calling the verifier", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "available_start_date", scope: { kind: "global" }, value: "2027-05-24" });
    saveFact(ws.database, { key: "available_end_date", scope: { kind: "global" }, value: "2027-08-14" });
    saveFact(ws.database, { key: "willing_to_relocate", scope: { kind: "country", code: "US" }, value: true });
    const label = "Can you work in Austin, TX from May 17, 2027 to August 31, 2027?";
    const model = fakeModel({ review: (input) => derived(input, label, { answer: "Yes", option: "Yes", citations: [bid(input, "Willing to relocate"), bid(input, "Available start date")] }) });
    const { run, page } = await start(ws, [select("austin", label), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(model.requests.filter((request) => request.task === "application.pause_review")).toHaveLength(1);
    expect(page.filled.has("austin")).toBe(false);
    expect(pauseOf(run, "austin")).toMatchObject({ status: "open", span: { outcome: "asked", check: "date boundary" } });
    expect(model.verifyCalls()).toHaveLength(0);
    ws.database.close();
  });

  it("never sends a protected question, a protected value, an ID, or the candidate's identity to any model call", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    saveFact(ws.database, { key: "eeo_gender", scope: { kind: "global" }, value: "female" });
    saveQuestionAnswer(ws.database, { candidateId: LOCAL_CANDIDATE_ID, question: "Student ID number", answerKind: "text", answer: "SID-FIXTURE-7788", sourceRunId: null });
    saveQuestionAnswer(ws.database, { candidateId: LOCAL_CANDIDATE_ID, question: "Do you identify as LGBTQ+?", answerKind: "option", answer: "Prefer not to say", sourceRunId: null });
    const military = "Have you ever served in the U.S. military?";
    const gender = "Gender";
    const model = fakeModel({
      review: (input) => [
        ...derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }),
        ...derived(input, military, { answer: "No", option: "No", citations: [bid(input, "Programming Tutor")] })
      ]
    });
    const { run } = await start(ws, [select("military", military), select("gender", gender, ["Male", "Female", "Decline to self-identify"]), select("tutor", TUTOR), submitButton],
      createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(model.requests.length).toBeGreaterThanOrEqual(1);
    const candidate = getCandidate(ws.database, LOCAL_CANDIDATE_ID)!;
    for (const request of model.requests) {
      expect(request.input).not.toContain(military);
      expect(request.input).not.toMatch(/military|gender|lgbt/i);
      expect(request.input).not.toMatch(/female/i);
      expect(request.input).not.toContain("eeo_");
      expect(request.input).not.toContain("SID-FIXTURE-7788");
      expect(request.input).not.toContain("Student ID");
      for (const value of [candidate.email, candidate.phone, candidate.fullName].filter((entry): entry is string => Boolean(entry))) {
        expect(request.input).not.toContain(value);
      }
    }
    const reviewInput = JSON.parse(model.requests[0]!.input) as ReviewInput;
    expect(reviewInput.questions.map((question) => question.label)).toEqual([TUTOR]);
    expect(pauseOf(run, "military")).toMatchObject({ status: "open" });
    expect(pauseOf(run, "military")?.span).toBeUndefined();
    ws.database.close();
  });

  it("answers U.S. person from a saved U.S. citizen Yes through the hand-written rule, and never derives other citizenship", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "us_citizen", scope: { kind: "global" }, value: true });
    const usPerson = "Are you a U.S. person under export control rules?";
    const other = "Do you hold any other citizenship?";
    const model = fakeModel({ review: (input) => derived(input, other, { answer: "No", option: "No", citations: [bid(input, "School")] }) });
    const { run, page } = await start(ws, [select("usperson", usPerson), select("other", other), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(decisionOf(run, "usperson")).toMatchObject({ action: "choose", value: "Yes", basis: { kind: "fact", key: "us_person" } });
    expect(page.filled.get("usperson")).toBe("Yes");
    expect(page.filled.has("other")).toBe(false);
    const otherPause = pauseOf(run, "other")!;
    expect(otherPause.status).toBe("open");
    expect(otherPause.span).toMatchObject({ outcome: "asked", tier: "A", check: "statement of fact", verifier: "not_run", citations: [] });
    expect(model.verifyCalls()).toHaveLength(0);
    ws.database.close();
  });

  it("(Track 165) never puts the saved complete work history or the government-owned company answer in the basis", () => {
    const ws = workspace();
    saveFact(ws.database, { key: "work_history_complete", scope: { kind: "global" }, value: true });
    saveFact(ws.database, { key: "government_owned_company_employment_ever", scope: { kind: "global" }, value: false });
    saveFact(ws.database, { key: "available_end_date", scope: { kind: "global" }, value: "2027-08-15" });
    const ids = buildSpanBasis(ws.database, LOCAL_CANDIDATE_ID, { companyName: ws.company, postingCountryCode: "US" }).items.map((item) => item.stableId);
    expect(ids).toContain("fact:available_end_date:global");
    expect(ids.some((id) => id.startsWith("fact:work_history_complete") || id.startsWith("fact:government_owned_company_employment_ever")), ids.join(", ")).toBe(false);
    ws.database.close();
  });

  it("rejects a fabricated citation, and a derivation the verifier is unsure of or cannot check", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const fabricated = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: ["b99"] }) });
    const first = await start(ws, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: fabricated.provider, database: ws.database }));
    expect(pauseOf(first.run, "tutor")?.span).toMatchObject({ outcome: "asked", check: "citation", citations: [] });
    expect(fabricated.verifyCalls()).toHaveLength(0);
    ws.database.close();

    const unsure = workspace();
    tutorEntry(unsure.database);
    const doubt = fakeModel({
      review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }),
      verify: (input) => input.items.map((item) => ({ id: item.id, verdict: "unsure" as const }))
    });
    const second = await start(unsure, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: doubt.provider, database: unsure.database }));
    expect(second.page.filled.has("tutor")).toBe(false);
    expect(pauseOf(second.run, "tutor")?.span).toMatchObject({ outcome: "asked", check: "verifier unsure", verifier: "unsure", citations: [expect.stringMatching(/^entry:/)] });
    expect(details(unsure).find((detail) => detail.startsWith(`AI review of "${TUTOR}"`))).toBe(`AI review of "${TUTOR}" (q1): verdict derived, tier B; refused by the "verifier unsure" check, verifier unsure.`);
    unsure.database.close();

    const broken = workspace();
    tutorEntry(broken.database);
    const failing = fakeModel({
      review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }),
      verify: () => new Error("verifier down")
    });
    const third = await start(broken, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: failing.provider, database: broken.database }));
    expect(pauseOf(third.run, "tutor")).toMatchObject({ status: "open", span: { check: "verifier unsure" } });
    expect(broken.database.prepare("SELECT model, outcome FROM model_invocations WHERE task = 'application.span_verify'").all()).toEqual([{ model: "unavailable", outcome: "failed" }]);
    broken.database.close();
  });

  it("keeps a derived answer on continue, and reopens it when the cited saved entry changes", async () => {
    const ws = workspace();
    const entry = tutorEntry(ws.database);
    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }) });
    const controls = [select("tutor", TUTOR), select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton];
    const { run } = await start(ws, controls, createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(run.status).toBe("paused-needs-input");
    expect(pauseOf(run, "tutor")?.span?.outcome).toBe("derived");

    const page = fakePage({ controls });
    const continued = await continueBrowserRun(run.id, { database: ws.database, dataDir: ws.dataDir, openPage: async () => page, pauseReviewer: null });
    expect(page.filled.get("tutor")).toBe("Yes");
    expect(decisionOf(continued.run, "tutor")).toMatchObject({ basis: { kind: "derived" }, reason: derivedAnswerReason(TUTOR) });

    reviseResumeEntry(ws.database, {
      entryId: entry.id, candidateId: LOCAL_CANDIDATE_ID, source: { kind: "user" }, reviewStatus: "APPROVED",
      content: { title: "Fixture Code Academy", role: "Lab Assistant", linkLabel: null, linkUrl: null, location: "Example City, CA", dateText: null, bullets: [], startMonth: null, endMonth: null, isCurrent: false }
    });
    const again = fakePage({ controls });
    const reopened = await continueBrowserRun(run.id, { database: ws.database, dataDir: ws.dataDir, openPage: async () => again, pauseReviewer: null });
    expect(again.filled.has("tutor")).toBe(false);
    expect(pauseOf(reopened.run, "tutor")).toMatchObject({ status: "open", answer: null, span: { outcome: "asked", check: "basis changed" } });
    expect(decisionOf(reopened.run, "tutor")?.action).toBe("pause");
    expect(details(ws)).toContain(`The saved information behind the derived answer to "${TUTOR}" changed; it waits for you.`);
    ws.database.close();
  });

  it("lists, revokes, and never re-derives a revoked answer for the application", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }) });
    const controls = [select("tutor", TUTOR), submitButton];
    const { run } = await start(ws, controls, createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(run.status).toBe("awaiting-approval");
    const output: string[] = [];
    const deps: Partial<RunCommandDeps> = {
      open: () => ws.database, close: () => {}, dataDir: () => ws.dataDir, log: (line) => output.push(line),
      acquireLock: (dataDir) => acquirePipelineLock(dataDir)
    };
    expect(await runQuestionsCommand(["--run", run.id.slice(0, 8), "--profile", "demo"], deps)).toBe(0);
    expect(output.some((line) => line.startsWith(`Q1 derived from your saved information (not your words): "${TUTOR}" — cites resume entry `)
      && line.endsWith(`Revoke: pnpm run:answer --run ${run.id.slice(0, 8)} --q 1 --revoke-derived`))).toBe(true);
    expect(output.join("\n")).not.toMatch(/\bYes\b/);
    expect(await runAnswerCommand(["--run", run.id.slice(0, 8), "--q", "1", "--revoke-derived", "--answer", "No", "--profile", "demo"], deps)).toBe(2);
    output.length = 0;
    expect(await runAnswerCommand(["--run", run.id.slice(0, 8), "--q", "1", "--revoke-derived", "--profile", "demo"], deps)).toBe(0);
    expect(output).toContain(`Q1 derived answer revoked: "${TUTOR}"`);
    const revoked = getBrowserRun(ws.database, run.id)!;
    expect(revoked.status).toBe("paused-needs-input");
    expect(pauseOf(revoked, "tutor")).toMatchObject({ status: "open", answer: null, span: { outcome: "asked", check: "revoked" } });
    expect(decisionOf(revoked, "tutor")?.action).toBe("pause");
    expect(details(ws)).toContain(`Derived answer to "${TUTOR}" revoked by you; it waits for your answer and is not derived again for this application.`);

    const page = fakePage({ controls });
    const continued = await continueBrowserRun(run.id, {
      database: ws.database, dataDir: ws.dataDir, openPage: async () => page, pauseReviewer: createPauseReviewer({ provider: model.provider, database: ws.database })
    });
    expect(page.filled.has("tutor")).toBe(false);
    expect(pauseOf(continued.run, "tutor")).toMatchObject({ status: "open" });
    expect(details(ws).filter((detail) => detail.startsWith(`AI review of "${TUTOR}"`)).at(-1)).toContain('refused by the "revoked" check');
    ws.database.close();
  });

  it("flags a possible false negative when the candidate answers a question span answering left to them", async () => {
    const ws = workspace();
    const model = fakeModel({ review: (input) => waits(input, OTHER, { missingItem: "Which robot kit does the candidate's club use?", missingItemKey: "club robot kit" }) });
    const { run } = await start(ws, [select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(pauseOf(run, "kit")?.span).toMatchObject({ outcome: "asked", check: "model: new information", missingItemKey: "club_robot_kit" });
    await answerRunPause(run.id, "kit", "Beta kit", false, { database: ws.database });
    const after = getBrowserRun(ws.database, run.id)!;
    expect(pauseOf(after, "kit")?.span).toMatchObject({ candidateAnswered: true });
    const line = details(ws).find((detail) => detail.startsWith("Possible span-answering false negative"))!;
    expect(line).toBe(`Possible span-answering false negative: you answered "${OTHER}", which span answering left to you (tier B, model: new information).`);
    expect(line).not.toContain("Beta kit");
    ws.database.close();
  });

  it("sends no basis and derives nothing with span answering off", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: ["b1"] }) });
    const { run } = await start(ws, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database, span: false }));
    const input = JSON.parse(model.requests[0]!.input) as ReviewInput;
    expect(input.basis).toBeUndefined();
    expect(model.requests[0]!.instructions).not.toContain("basis lists the candidate's saved information");
    expect(pauseOf(run, "tutor")).toMatchObject({ status: "open" });
    expect(details(ws).find((detail) => detail.startsWith(`AI review of "${TUTOR}"`))).toContain('refused by the "span off" check');
    ws.database.close();
  });

  it("does not count a derived answer as the candidate's when deciding an automatic retry", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }) });
    const { run } = await start(ws, [select("tutor", TUTOR), select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(run.pauses.filter((pause) => pause.status === "answered").map((pause) => pause.span?.outcome)).toEqual(["derived"]);
    expect(automaticRetryBlocker(ws.database, run)).not.toBe("you already answered one of its questions; continue it with pnpm run:answer instead.");
    ws.database.close();
  });

  it("gives questions needing the same missing information the same key, never storing a candidate value, and the report ranks it", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const first = "Do you hold any other citizenship?";
    const second = "Are you a citizen of any country besides the United States?";
    const model = fakeModel({
      review: (input) => [
        ...waits(input, first, { missingItem: "Does the candidate hold a citizenship other than U.S.?", missingItemKey: "Other Citizenship!" }),
        ...waits(input, second, { missingItem: "Does the candidate hold a citizenship other than U.S.?", missingItemKey: "other-citizenship" }),
        // A missing item that echoes a saved resume entry's title is a candidate value: stored as null (the catalog key stays).
        ...waits(input, OTHER, { missingItem: "Did the candidate teach at Fixture Code Academy?", missingItemKey: "us_citizen" })
      ]
    });
    const { run } = await start(ws, [select("first", first), select("second", second), select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton],
      createPauseReviewer({ provider: model.provider, database: ws.database }));
    const a = pauseOf(run, "first")!;
    const b = pauseOf(run, "second")!;
    const echo = pauseOf(run, "kit")!;
    expect(a.span).toMatchObject({ outcome: "asked", missingItemKey: "other_citizenship", missingItem: "Does the candidate hold a citizenship other than U.S.?" });
    expect(b.span?.missingItemKey).toBe("other_citizenship");
    expect(echo.span).toMatchObject({ missingItem: null, missingItemKey: "us_citizen" });
    expect(JSON.stringify(run.pauses)).not.toContain("Fixture Code Academy");
    expect(details(ws).join("\n")).not.toContain("Does the candidate hold a citizenship other than U.S.?");
    const output: string[] = [];
    const deps: Partial<QuestionsSpanDeps> = { openReadOnly: () => ws.database, closeReadOnly: () => {}, log: (line) => output.push(line), env: {} };
    expect(await runQuestionsSpanCommand(["--report", "--profile", "demo"], deps)).toBe(0);
    expect(output).toContain('  other_citizenship: 2 held question(s), 1 application(s), e.g. "Does the candidate hold a citizenship other than U.S.?"');
    expect(output).toContain("  us_citizen: 1 held question(s), 1 application(s)");
    expect(output.join("\n")).not.toContain("Fixture Code Academy");
    ws.database.close();
  });

  it("re-runs span answering over held runs: a dry run writes only cost rows, --apply writes under the pipeline lock, and --report counts", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const controls = [select("tutor", TUTOR), select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton];
    const { run } = await start(ws, controls, null);
    expect(run.status).toBe("paused-needs-input");
    const model = fakeModel({
      review: (input) => [
        ...derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }),
        ...waits(input, OTHER, { missingItemKey: "club_robot_kit", missingItem: "Which robot kit does the candidate's club use?" })
      ]
    });
    const output: string[] = [];
    const deps: Partial<QuestionsSpanDeps> = {
      open: () => ws.database, close: () => {}, openReadOnly: () => ws.database, closeReadOnly: () => {}, dataDir: () => ws.dataDir,
      acquireLock: (dataDir) => acquirePipelineLock(dataDir), log: (line) => output.push(line), provider: () => model.provider, env: {}
    };
    const before = getBrowserRun(ws.database, run.id)!;
    const events = details(ws).length;
    expect(await runQuestionsSpanCommand(["--profile", "demo", "--bogus"], deps)).toBe(2);
    expect(await runQuestionsSpanCommand(["--profile", "demo"], { ...deps, env: { INTERNSHIP_AGENT_MANUAL_ONLY: "1" } })).toBe(1);
    expect(await runQuestionsSpanCommand(["--profile", "demo"], { ...deps, env: { INTERNSHIP_AGENT_SPAN_ANSWERS: "0" } })).toBe(1);

    expect(await runQuestionsSpanCommand(["--profile", "demo"], deps)).toBe(0);
    expect(getBrowserRun(ws.database, run.id)).toEqual(before);
    expect(details(ws)).toHaveLength(events);
    expect(count(ws.database, "model_invocations")).toBeGreaterThanOrEqual(2);
    expect(output.some((line) => line.startsWith(`Run ${run.id.slice(0, 8)}: `) && line.includes("Q1 derived (tier B, cites resume entry ") && line.includes("Q2 left to you (model: new information)"))).toBe(true);
    expect(output.join("\n")).not.toMatch(/\bYes\b|Beta kit|Alpha kit/);

    // --apply waits for the pipeline lock: held elsewhere, nothing is written.
    const release = acquirePipelineLock(ws.dataDir);
    output.length = 0;
    expect(await runQuestionsSpanCommand(["--profile", "demo", "--apply"], deps)).toBe(1);
    expect(output[0]).toMatch(/^Not run: /);
    release();

    // A run changed while it was checked is left alone.
    const changing = fakeModel({
      review: (input) => {
        updateBrowserRun(ws.database, run.id, {});
        return derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] });
      }
    });
    output.length = 0;
    expect(await runQuestionsSpanCommand(["--profile", "demo", "--apply"], { ...deps, provider: () => changing.provider })).toBe(0);
    expect(output).toContain(`Run ${run.id.slice(0, 8)}: changed while checking; left as it is.`);
    // (Track 166) A run left alone because it changed is counted only as changed, never as derived, matched, or left.
    expect(output.some((line) => line.includes("changed while checking: 1; derived from your saved information: 0; matched saved answers: 0; left to you: 0"))).toBe(true);
    expect(pauseOf(getBrowserRun(ws.database, run.id)!, "tutor")?.status).toBe("open");

    output.length = 0;
    expect(await runQuestionsSpanCommand(["--profile", "demo", "--apply", "--run", run.id.slice(0, 8)], deps)).toBe(0);
    const applied = getBrowserRun(ws.database, run.id)!;
    expect(applied.status).toBe("paused-needs-input");
    expect(pauseOf(applied, "tutor")).toMatchObject({ status: "answered", answer: "Yes", span: { outcome: "derived" } });
    expect(pauseOf(applied, "kit")).toMatchObject({ status: "open", span: { outcome: "asked", missingItemKey: "club_robot_kit" } });
    expect(details(ws).some((detail) => detail.startsWith(`AI review of "${TUTOR}"`) && detail.includes("verdict derived"))).toBe(true);

    output.length = 0;
    expect(await runQuestionsSpanCommand(["--profile", "demo", "--report"], deps)).toBe(0);
    expect(output).toContain("Span answering decision records: 2 on 1 run(s).");
    expect(output).toContain("By tier and outcome: B asked 1, B derived 1");
    expect(output).toContain("  club_robot_kit: 1 held question(s), 1 application(s), e.g. \"Which robot kit does the candidate's club use?\"");

    // The next continue fills the derived answer with its derived basis.
    const page = fakePage({ controls });
    const continued = await continueBrowserRun(run.id, { database: ws.database, dataDir: ws.dataDir, openPage: async () => page, pauseReviewer: null });
    expect(page.filled.get("tutor")).toBe("Yes");
    expect(decisionOf(continued.run, "tutor")).toMatchObject({ basis: { kind: "derived" }, reason: derivedAnswerReason(TUTOR) });
    ws.database.close();
  });

  it("leaves every resume entry, bullet, and course naming a protected topic out of the basis and every model call (Track 166)", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    experience(ws.database, {
      title: "Fixture Outreach Club", role: "Volunteer",
      bullets: ["Organized monthly meetups for the Fixture Veterans Alliance chapter.", "Ran the club's fixture newsletter."]
    });
    experience(ws.database, { title: "Fixture Disability Resource Center", role: "Peer Mentor", bullets: ["Guided new students through fixture campus tools."] });
    replaceCoursework(ws.database, LOCAL_CANDIDATE_ID, {
      school: "Fixture University",
      courses: [
        { code: "CS 101", title: "Introduction to Fixture Programming", term: "Fall 2025", status: "completed" },
        { code: "SOC 150", title: "Gender and Fixture Society", term: "Spring 2026", status: "in_progress" }
      ]
    });
    const basis = buildSpanBasis(ws.database, LOCAL_CANDIDATE_ID, { companyName: ws.company, postingCountryCode: "US" });
    const texts = basis.items.map((item) => item.text).join("\n");
    expect(texts).toContain("Programming Tutor at Fixture Code Academy");
    expect(texts).toContain("Ran the club's fixture newsletter.");
    expect(texts).toContain("CS 101 Introduction to Fixture Programming");
    for (const item of basis.items) {
      expect(item.text).not.toMatch(/veteran|disabilit|gender/i);
      for (const value of item.values) expect(value).not.toMatch(/veteran|disabilit|gender/i);
    }

    const model = fakeModel({ review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor at Fixture Code Academy")] }) });
    const { page } = await start(ws, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(page.filled.get("tutor")).toBe("Yes");
    expect(model.requests.length).toBeGreaterThanOrEqual(1);
    for (const request of model.requests) expect(request.input).not.toMatch(/veteran|disabilit|gender/i);
    ws.database.close();
  });

  it("still keeps a left-out item's other values out of missing-item text (Track 166)", async () => {
    const ws = workspace();
    experience(ws.database, { title: "Fixture Harbor Works", role: "Veterans Liaison" });
    const model = fakeModel({ review: (input) => waits(input, OTHER, { missingItem: "Did the candidate work at Fixture Harbor Works?", missingItemKey: "harbor works" }) });
    const { run } = await start(ws, [select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(pauseOf(run, "kit")?.span).toMatchObject({ outcome: "asked", missingItem: null, missingItemKey: null });
    for (const request of model.requests) expect(request.input).not.toMatch(/veteran/i);
    ws.database.close();
  });

  it("counts conflicting duplicate verdicts for one item as unsure, and an identical duplicate once (Track 166)", async () => {
    const ws = workspace();
    const provider: ModelProvider = {
      available: true,
      async complete<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
        const value = {
          verdicts: [
            { id: "q1", verdict: "agree" }, { id: "q1", verdict: "disagree" },
            { id: "q2", verdict: "agree" }, { id: "q2", verdict: "agree" },
            { id: "q3", verdict: "disagree" }
          ]
        };
        return { value: request.schema.parse(value), model: "fake-model", inputTokens: 10, outputTokens: 5, reasoningTokens: 0, durationMs: 1 };
      }
    };
    const verifier = createSpanVerifier({ provider, database: ws.database, record: () => {} });
    const item = (id: string) => ({
      id, question: `Fixture question ${id}?`, kind: "select", options: ["Yes", "No"], answer: "Yes", cited: [{ id: "b1", text: "Fixture saved item." }]
    });
    const result = await verifier(ws.jobId, ["q1", "q2", "q3", "q4"].map(item));
    expect(Object.fromEntries(result)).toEqual({ q1: "unsure", q2: "agree", q3: "disagree", q4: "unsure" });
    ws.database.close();
  });

  it("refuses a derivation whose verifier gave the same item both agree and disagree (Track 166)", async () => {
    const ws = workspace();
    tutorEntry(ws.database);
    const model = fakeModel({
      review: (input) => derived(input, TUTOR, { answer: "Yes", option: "Yes", citations: [bid(input, "Programming Tutor")] }),
      verify: (input) => input.items.flatMap((item): Verdict[] => [{ id: item.id, verdict: "agree" }, { id: item.id, verdict: "disagree" }])
    });
    const { run, page } = await start(ws, [select("tutor", TUTOR), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(page.filled.has("tutor")).toBe(false);
    expect(pauseOf(run, "tutor")?.span).toMatchObject({ outcome: "asked", check: "verifier unsure", verifier: "unsure" });
    ws.database.close();
  });

  it("screens the whole model-written missing item for a protected topic before clipping it (Track 166)", async () => {
    const ws = workspace();
    const long = "Which fixture kit does the candidate's club use for its weekly build sessions and its outreach demonstrations at the fixture community center during the fall term, and is that the veterans group kit?";
    // Longer than the 160-character clip, within the review schema's 200, with the topic past the clip.
    expect(long.length).toBeGreaterThan(170);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.indexOf("veterans")).toBeGreaterThan(160);
    const model = fakeModel({ review: (input) => waits(input, OTHER, { missingItem: long, missingItemKey: "club robot kit" }) });
    const { run } = await start(ws, [select("kit", OTHER, ["Alpha kit", "Beta kit"]), submitButton], createPauseReviewer({ provider: model.provider, database: ws.database }));
    expect(pauseOf(run, "kit")?.span).toMatchObject({ outcome: "asked", missingItem: null, missingItemKey: null });
    ws.database.close();
  });
});
