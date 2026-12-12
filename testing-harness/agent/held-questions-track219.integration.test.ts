import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getBrowserRun,
  listApplicationEvents,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  persistNormalizedPosting,
  saveApplicationPackage,
  saveBrowserRun,
  saveCandidate,
  saveCandidateFact,
  saveQuestionAnswer
} from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { passSpanRecheck, recheckRunPauses, type ModelProvider, type StructuredRequest, type StructuredResult } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace } from "./application-record-fixture";

/**
 * Track 219 against disposable workspaces (2026-12-11), with fictional held runs and values only. The global fetch throws,
 * so nothing reaches the network; the model is a stand-in answering by task.
 * - A question first found by a continue (which runs without the AI review) carries no span record and no AI review note,
 *   and the pipeline pass's span re-check only looked at runs whose saved information changed, so it was never looked at.
 *   The pass now also looks at such runs, once: not after a review line newer than the run.
 * - The stop re-check answers a graduate GPA list's one not-applicable option from the saved highest level of education
 *   completed, and a permanent-residence ZIP question from the profile address.
 */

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
    sourceUrl: `https://example.test/jobs/${unique}`, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `track219-${unique}`,
    normalizedText: "Fixture posting for Track 219.",
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  return jobId;
}

function pause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Select One", "Yes", "No"], ...overrides
  };
}

function heldRun(ws: Workspace, jobId: string, pauses: PauseRecord[], updatedAt = new Date().toISOString()): BrowserRun {
  const packageId = randomUUID();
  saveApplicationPackage(ws.database, { id: packageId, jobId, createdAt: updatedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  return saveBrowserRun(ws.database, {
    id: randomUUID(), jobId, applicationUrl: "https://job-boards.greenhouse.io/fixture/jobs/2190001", status: "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((entry) => ({
      fieldId: entry.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: entry.question, key: entry.suggestedKey, scope: entry.suggestedScope, safeguard: entry.safeguard }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: updatedAt, updatedAt
  });
}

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
  const reviews = () => requests.filter((request) => request.task === "application.pause_review");
  const reviewedLabels = () => reviews().flatMap((request) => (JSON.parse(request.input) as ReviewInput).questions.map((question) => question.label));
  return { provider, requests, reviews, reviewedLabels };
}

const RETURNING = "Are you returning to school after this program?";
const SAVED_RETURNING = "Will you be returning to school at the end of the internship to continue academic studies for at least one quarter/semester";

const reviewOf = (input: ReviewInput) => input.questions.map((question): Review => {
  const cited = input.basis?.find((item) => item.text.includes("returning to school"))?.id;
  return question.label === RETURNING && cited
    ? { id: question.id, verdict: "derived", key: null, option: "Yes", answer: "Yes", citations: [cited], reason: "Follows from the saved answer about returning to school.", draft: null }
    : { id: question.id, verdict: "needs_candidate", key: null, option: null, reason: "Nothing saved settles it.", draft: null, missingItem: "Fixture missing item" };
});

describe("the pipeline pass's span re-check looks at questions the AI review never looked at (Track 219)", () => {
  it("derives a never-reviewed question from a saved answer once, then calls no model", async () => {
    const ws = workspace();
    saveQuestionAnswer(ws.database, { candidateId: LOCAL_CANDIDATE_ID, question: SAVED_RETURNING, answerKind: "option", answer: "Yes", sourceRunId: null });
    const run = heldRun(ws, fixtureJob(ws, "Fixture Returning Co"), [pause(RETURNING, "returning")]);

    const model = fakeModel(reviewOf);
    const first = await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider });
    expect(first).toMatch(/^Span answering: looked again at 1 held application\(s\) with questions span answering never looked at: /);
    expect(first).toBe("Span answering: looked again at 1 held application(s) with questions span answering never looked at: 1 question(s) derived from your saved information, 0 left to you.");
    const answered = getBrowserRun(ws.database, run.id)!.pauses[0]!;
    expect(answered.status).toBe("answered");
    expect(answered.span).toMatchObject({ outcome: "derived" });
    expect(listApplicationEvents(ws.database, run.jobId).some((event) => event.detail?.startsWith("AI review looked at 1 open question(s)"))).toBe(true);

    const calls = model.requests.length;
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider })).toBeNull();
    expect(model.requests).toHaveLength(calls);
    ws.database.close();
  });

  it("names a never-reviewed run in the no-model line", async () => {
    const ws = workspace();
    heldRun(ws, fixtureJob(ws, "Fixture No Model Co"), [pause(RETURNING, "returning")]);
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => null }))
      .toBe("Span answering: 1 held application(s) wait to be looked at again (questions span answering never looked at), but no model is configured.");
    ws.database.close();
  });

  it("leaves out a run reviewed since its last update, and a question that already carries an AI review note", async () => {
    const ws = workspace();
    const reviewed = heldRun(ws, fixtureJob(ws, "Fixture Reviewed Co"), [pause("Which fixture lab do you use?", "lab")], "2026-12-01T00:00:00.000Z");
    logApplicationEvent(ws.database, {
      jobId: reviewed.jobId, fromStatus: "APPLYING", toStatus: "APPLYING",
      detail: "AI review looked at 1 open question(s): 0 matched saved answers, 1 wait for you, 0 suggested drafts (5 ms, 100 input and 30 output tokens)."
    });
    const label = "Which fixture shift do you prefer?";
    heldRun(ws, fixtureJob(ws, "Fixture Noted Co"), [
      pause(label, "shift", { question: `How should "${label}" be answered? AI review: Nothing saved settles it.` })
    ]);

    const model = fakeModel(reviewOf);
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider })).toBeNull();
    expect(model.reviewedLabels()).toEqual([]);

    // A run with no review line since its last update is looked at; the other two still are not.
    const fresh = heldRun(ws, fixtureJob(ws, "Fixture Updated Co"), [pause("Which fixture team do you prefer?", "team")]);
    expect(await passSpanRecheck(ws.database, { env: {}, provider: () => model.provider })).toMatch(/with questions span answering never looked at: 0 question\(s\) derived/);
    expect(model.reviewedLabels()).toEqual(["Which fixture team do you prefer?"]);
    expect(getBrowserRun(ws.database, fresh.id)!.pauses[0]!.span).toMatchObject({ outcome: "asked" });
    ws.database.close();
  });
});

describe("the stop re-check answers a graduate GPA list and a permanent-residence ZIP (Track 219)", () => {
  it("answers both from the saved highest level of education and the profile address", async () => {
    const ws = workspace();
    saveCandidate(ws.database, LOCAL_CANDIDATE_ID, {
      fullName: "Jordan Rivera", email: "jordan@example.test", school: "University of Example", degree: "B.S. Example Science",
      graduationDate: "2030-05-15", addressLine1: "100 Example Street", addressCity: "Example City", addressRegion: "CA",
      addressPostalCode: "95999", addressCountry: "United States"
    });
    saveCandidateFact(ws.database, {
      candidateId: LOCAL_CANDIDATE_ID, key: "highest_education_completed", scope: { kind: "global" }, value: "High School Diploma",
      source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-11T00:00:00.000Z"
    });
    const gpaLabel = "Graduate GPA: Please convert your GPA to a 4.0 scale. Select \"Not Applicable\" if you do not have a doctorate GPA";
    const zipLabel = "What is your permanent residence zip code?";
    const run = heldRun(ws, fixtureJob(ws, "Fixture Rockets Co"), [
      pause(gpaLabel, "question_grad_gpa", { options: ["Not Applicable", "4.0 out of 4.0", "3.9 out of 4.0", "3.8 out of 4.0"] }),
      pause(zipLabel, "question_zip", { fieldKind: "text", options: undefined })
    ]);

    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches.map((match) => [match.fieldId, match.kind])).toEqual([["question_grad_gpa", "saved_fact"], ["question_zip", "profile_field"]]);
    const pauses = getBrowserRun(ws.database, run.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: "Not Applicable", suggestedKey: "highest_education_completed", suggestedScope: "global" });
    expect(pauses[1]).toMatchObject({ status: "answered", answer: "95999" });
    ws.database.close();
  });
});
