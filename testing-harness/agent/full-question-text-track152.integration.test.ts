import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord, QuestionResolution } from "@internship-agent/domain";
import type { RawControl } from "@internship-agent/browser";
import { listAnswerInbox, reconcileFullQuestion, recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { planPauseMemory } from "../../packages/agent/src/question-answers";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 152 against disposable workspaces: questions recognition clipped at 300 characters. Old stops whose clipped
 * words already show what they ask (export-screening willingness, an acknowledgment-only option, a no-conflict option
 * speaking for extended family) are held by rule by the stop re-check; a stop that kept its whole text (fullLabel) is
 * judged by it; a fresh run keeps the whole text, reconciles it with the label, and shows it in the answer inbox.
 * Wordings modelled on stored run traces and TRI's public Lever form (captured 2026-12-04); every name, place, and
 * saved value is fictional. No browser, no network, no model.
 */

type Workspace = { database: DatabaseSync; dataDir: string; jobId: string };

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

const global = { kind: "global" } as const;
const us = { kind: "country", code: "US" } as const;
const STATUS = "U.S. lawful permanent resident";

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-04T00:00:00.000Z", ...input
  });
}

/** A workspace whose posting is in Fixture City, U.S., with fictional saved answers. */
function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "authorized_to_work", scope: us, value: true });
  saveFact(database, { key: "us_citizen", scope: global, value: true });
  saveFact(database, { key: "us_person_export_controls", scope: global, value: STATUS });
  saveFact(database, { key: "conflict_of_interest", scope: global, value: false });
  return { database, dataDir, jobId };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

/** A label clipped at the pause record's 300-character limit by recognizeFields (ending in "…"). */
function clipped(label: string): string {
  const padded = `${label} Fixture Co reviews every application with care and will reach out about next steps after the review. ${"Fixture Co values every applicant. ".repeat(6)}`;
  return `${padded.slice(0, 299)}…`;
}

const URL = "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000152/apply";

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, URL, {
    database: ws.database,
    dataDir: ws.dataDir,
    openPage: async () => fakePage({ controls: [{ tag: "select", id: "python", label: "Do you use Python? *", required: true, options: ["Yes", "No"] }, { tag: "button", label: "Submit application" }] }),
    voiceDrafter: null,
    pauseReviewer: null
  });
  const now = new Date().toISOString();
  return saveBrowserRun(ws.database, {
    ...report.run,
    id: randomUUID(),
    status: "paused-needs-input",
    decisions: pauses.map((pause) => ({
      fieldId: pause.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: pause.question, key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: false }
    })),
    pauses,
    submissionApprovedAt: null,
    createdAt: now,
    updatedAt: now
  });
}

async function freshRun(ws: Workspace, controls: RawControl[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, URL, {
    database: ws.database,
    dataDir: ws.dataDir,
    openPage: async () => fakePage({ controls: [...controls, { tag: "button", label: "Submit application" }] }),
    voiceDrafter: null,
    pauseReviewer: null
  });
  return getBrowserRun(ws.database, report.run.id)!;
}

const runRows = (ws: Workspace) => ws.database.prepare("SELECT id, updated_at, pauses_json FROM browser_runs ORDER BY id").all();
const blockers = (ws: Workspace) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.map(({ label, kind, category }) => ({ label, kind, category }));
const blockerFor = (ws: Workspace, company: RegExp | string) => blockers(ws)
  .filter((blocker) => (typeof company === "string" ? blocker.label.includes(company) : company.test(blocker.label)));

// CARIAD's shape: the willingness words lie inside the clipped label.
const WILLINGNESS = clipped("This role may involve access to technology subject to U.S. export control regulations. If hired, you may be asked to provide information to determine whether an export control authorization is required. Are you willing to provide information necessary to comply with U.S. export control regulations as part of the hiring process?");
// TRI's shape: Lever's question block cut in the page at exactly 300 characters, no ellipsis, one acknowledgment option.
const ACKNOWLEDGE = "Fixture Robotics is subject to U.S. export control regulations. The release of controlled technology to a foreign national is a deemed export. Please read the selection criteria below with care before you continue, and confirm that you have read them before you submit your application to Fixture Robotics and its affiliated companies for review.".slice(0, 300);
const ACKNOWLEDGE_OPTIONS = ["I have read and understand the fixture criteria."];
// Oceaneering's shape: a clipped disclosure paragraph; the deciding words are in the options.
const CONFLICT = clipped("Conflict of interest disclosure: Fixture Co requires each applicant to disclose any actual or potential conflict of interest. A conflict of interest exists when an applicant or a member of the applicant's extended family receives a benefit from a position with a governmental entity.");
const CONFLICT_OPTIONS = [
  "To the best of my knowledge, I have no conflict of interest. Neither I, nor a member of my extended family, is in a position to award or influence contracts with Fixture Co or its customers.",
  "I have a possible conflict of interest. I understand I may be contacted to provide further information."
];
// Oceaneering's export shape: a long export policy, then a sanctioned-residence question far past the clip.
const NOTICE = "Fixture Co products and technology are subject to U.S. export control regulations, and Fixture Co screens every hire for compliance with those rules before employment begins. ";
const RESIDENCE = `${NOTICE}${"Fixture Co keeps records of each screening step for its compliance office and reviews them every year. ".repeat(9)}Are you currently located in or residing in Cuba, Iran, North Korea, or Syria?`;
// Trimble's shape: the first 300 characters name only export control; the question names dual citizenship.
const DUAL = `${NOTICE}${"Fixture Co keeps records of each screening step for its compliance office. ".repeat(3)}Are you: a United States citizen without dual citizenship, or a lawful permanent resident, or a refugee?`;
// A negated statement naming conflicts of interest, whose whole text asks about past government employment.
const PREAMBLE = `Fixture Co does not ask about conflicts of interest here and this statement is not a question about conflicts of interest of any kind. ${"Fixture Co reviews every answer with its compliance office before any offer is made. ".repeat(3)}Within the past two years, have you been employed by a fixture government agency?`;

describe("the stop re-check holds old clipped statement-of-fact stops by rule (Track 152)", () => {
  it("lists the willingness, acknowledgment, and family no-conflict stops on a dry run, adds heldByRule with apply, and the board files the candidate's questions", async () => {
    const ws = workspace();
    expect(ACKNOWLEDGE).toHaveLength(300);
    const held = await heldRun(ws, [
      questionPause(WILLINGNESS, "willing", { suggestedKey: "us_person_export_controls", suggestedScope: "global" }),
      questionPause(ACKNOWLEDGE, "acknowledge", { fieldKind: "radio", options: ACKNOWLEDGE_OPTIONS, suggestedKey: "us_person_export_controls", suggestedScope: "global" }),
      questionPause(CONFLICT, "conflict", { fieldKind: "radio", options: CONFLICT_OPTIONS, suggestedKey: "conflict_of_interest", suggestedScope: "global" })
    ]);
    // Board blockers group stops by cause, so the two export-control stops share one blocker.
    expect(blockerFor(ws, "question read cut off")).toEqual([
      { label: "question read cut off: conflict_of_interest", kind: "clipped-question", category: "needs-fix" },
      { label: "question read cut off: us_person_export_controls", kind: "clipped-question", category: "needs-fix" }
    ]);

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    expect(dry.refreshed.map(({ index }) => index)).toEqual([0, 1, 2]);
    expect(runRows(ws)).toEqual(before);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(applied.refreshed.map(({ index }) => index)).toEqual([0, 1, 2]);
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "open", answer: null, suggestedKey: "us_person_export_controls", suggestedScope: "global", heldByRule: true });
    expect(pauses[1]).toMatchObject({ status: "open", answer: null, suggestedKey: "us_person_export_controls", suggestedScope: "global", heldByRule: true });
    expect(pauses[2]).toMatchObject({ status: "open", answer: null, suggestedKey: "conflict_of_interest", suggestedScope: "global", heldByRule: true });
    const found = blockers(ws);
    expect(found.filter((blocker) => blocker.kind === "clipped-question" || blocker.kind === "saved-fact-unused")).toEqual([]);
    for (const label of [/this role may involve access/i, /fixture robotics is subject/i, /conflict of interest disclosure/i]) {
      expect(blockerFor(ws, label)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    }
    expect(JSON.stringify(pauses)).not.toContain(STATUS);
    ws.database.close();
  });
});

describe("a stop that kept its whole question text is judged by it (Track 152)", () => {
  it("files 'saved fact not used' instead of 'question read cut off', and the re-check holds it by rule", async () => {
    const ws = workspace();
    const label = `${RESIDENCE.slice(0, 299)}…`;
    const held = await heldRun(ws, [questionPause(label, "residence", { fullLabel: RESIDENCE, suggestedKey: "us_person_export_controls", suggestedScope: "global" })]);
    expect(blockerFor(ws, "us_person_export_controls")).toEqual([
      { label: "saved fact not used: us_person_export_controls", kind: "saved-fact-unused", category: "needs-fix" }
    ]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(applied.refreshed.map(({ index }) => index)).toEqual([0]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({
      status: "open", answer: null, suggestedKey: "us_person_export_controls", suggestedScope: "global", heldByRule: true, fullLabel: RESIDENCE
    });
    expect(blockerFor(ws, "us_person_export_controls")).toEqual([]);
    ws.database.close();
  });

  it("files a whole text that reached its 4,000-character limit as 'question read cut off'", async () => {
    const ws = workspace();
    const label = `${RESIDENCE.slice(0, 299)}…`;
    const whole = `${RESIDENCE.repeat(4).slice(0, 3_999)}…`;
    await heldRun(ws, [questionPause(label, "residence", { fullLabel: whole, suggestedKey: "us_person_export_controls", suggestedScope: "global" })]);
    expect(blockerFor(ws, "us_person_export_controls")).toEqual([
      { label: "question read cut off: us_person_export_controls", kind: "clipped-question", category: "needs-fix" }
    ]);
    ws.database.close();
  });
});

describe("a fresh run keeps and reconciles the whole question text (Track 152)", () => {
  it("holds the sanctioned-residence question by rule and keeps its whole text on the pause and in the answer inbox", async () => {
    const ws = workspace();
    const run = await freshRun(ws, [
      { tag: "select", id: "residence", label: `${RESIDENCE} *`, required: true, options: ["Yes", "No"] },
      { tag: "select", id: "python", label: "Do you use a fixture language? *", required: true, options: ["Yes", "No"] }
    ]);
    const pause = run.pauses.find((entry) => entry.fieldId === "residence")!;
    expect(pause.label.length).toBeLessThanOrEqual(300);
    expect(pause.label.endsWith("…")).toBe(true);
    expect(pause.fullLabel).toBe(RESIDENCE);
    expect(pause).toMatchObject({ suggestedKey: "us_person_export_controls", suggestedScope: "global", heldByRule: true });
    expect(run.decisions.find((decision) => decision.fieldId === "residence")?.action).toBe("pause");

    const inbox = await listAnswerInbox(ws.database);
    const questions = inbox.applications.flatMap((application) => application.questions);
    expect(questions.find((question) => question.fieldId === "residence")?.fullQuestion).toBe(RESIDENCE);
    const short = questions.find((question) => question.fieldId === "python");
    expect(short).toBeDefined();
    expect(short?.fullQuestion).toBeUndefined();
    ws.database.close();
  });

  it("leaves a dual-citizenship export question unlinked (the two readings disagree) as the candidate's question", async () => {
    const ws = workspace();
    const run = await freshRun(ws, [{ tag: "select", id: "dual", label: DUAL, required: true, options: ["Select One", "Yes", "No"] }]);
    const pause = run.pauses.find((entry) => entry.fieldId === "dual")!;
    expect(pause.fullLabel).toBe(DUAL);
    expect(pause.suggestedKey).toBeNull();
    expect(run.decisions.find((decision) => decision.fieldId === "dual")?.action).toBe("pause");
    expect(blockers(ws).filter((blocker) => blocker.kind === "clipped-question" || blocker.kind === "saved-fact-unused")).toEqual([]);
    expect(blockerFor(ws, /dual citizenship|export control/i)).toEqual([expect.objectContaining({ category: "needs-candidate" })]);
    ws.database.close();
  });

  it("never answers a question whose whole text asks something other than the preamble's saved fact", async () => {
    const ws = workspace();
    const run = await freshRun(ws, [{ tag: "select", id: "employed", label: PREAMBLE, required: true, options: ["Yes", "No"] }]);
    const decision = run.decisions.find((entry) => entry.fieldId === "employed");
    expect(decision?.action).toBe("pause");
    ws.database.close();
  });
});

describe("planPauseMemory never saves a fact the whole question does not ask (Track 152)", () => {
  it("uses the answer once when the whole text names dual citizenship", async () => {
    const label = `${DUAL.slice(0, 299)}…`;
    const pause = questionPause(label, "dual", { fullLabel: DUAL });
    expect(await planPauseMemory({ ...pause, fullLabel: undefined } as PauseRecord, { companyName: null, context: { fieldKind: "select" } }))
      .toEqual({ path: "fact", key: "us_person_export_controls" });
    expect(await planPauseMemory(pause, { companyName: null, context: { fieldKind: "select" } })).toEqual({ path: "once", reason: "ambiguous" });
  });
});

describe("reconcileFullQuestion (Track 152)", () => {
  const mapping = (key: string, scope: { kind: "global" } | { kind: "country"; code: string } = { kind: "global" }) =>
    ({ status: "MAPPED" as const, key, scope, confidence: 0.9, method: "deterministic" as const, explanation: "fixture" });
  const needs = (key: string, scope?: { kind: "country"; code: string }): QuestionResolution =>
    ({ status: "NEEDS_INPUT", question: "fixture", mapping: mapping(key, scope) as never, reason: "fixture" });
  const unmapped: QuestionResolution = { status: "UNMAPPED", question: "label", reason: "fixture" };
  const ambiguous: QuestionResolution = { status: "AMBIGUOUS", question: "whole", reason: "fixture" };
  const confirm: QuestionResolution = { status: "REQUIRES_CONFIRMATION", question: "whole", reason: "fixture", policy: "attestation" };

  it("settles only when both readings map the same fact and scope", () => {
    const full = needs("conflict_of_interest");
    expect(reconcileFullQuestion(needs("conflict_of_interest"), full)).toBe(full);
    expect(reconcileFullQuestion(needs("conflict_of_interest"), needs("previously_worked_here")).status).toBe("AMBIGUOUS");
    expect(reconcileFullQuestion(needs("authorized_to_work", { kind: "country", code: "US" }), needs("authorized_to_work", { kind: "country", code: "CA" })).status).toBe("AMBIGUOUS");
  });

  it("keeps the label when both are unmapped, lets a blocked whole text win, and never settles a mapped label against an ambiguous whole text", () => {
    expect(reconcileFullQuestion(unmapped, { ...unmapped, question: "whole" })).toBe(unmapped);
    expect(reconcileFullQuestion(needs("conflict_of_interest"), confirm)).toBe(confirm);
    expect(reconcileFullQuestion(needs("conflict_of_interest"), ambiguous).status).toBe("AMBIGUOUS");
    expect(reconcileFullQuestion(unmapped, needs("conflict_of_interest")).status).toBe("AMBIGUOUS");
  });
});
