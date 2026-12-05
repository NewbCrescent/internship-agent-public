import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord, QuestionResolution } from "@internship-agent/domain";
import { reconcileFullQuestion, recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 177 against disposable workspaces: the board's "saved fact not used" blockers where the candidate already saved
 * the fact. A "Will you need an export license?" question, a question listing the U.S.-person categories it accepts, a
 * year-first graduation list, a clearance list whose No options differ on history (with a saved No to ever holding
 * one), a "Neither" employment-relation list, and a clipped export question whose whole text maps the derived U.S.-person
 * Yes/No are all answered by the stop re-check. Wordings and option lists modelled on stored pause records (captured
 * 2026-12-05); every name, place, and saved value is fictional. No browser, no network, no model.
 */

type Workspace = { database: DatabaseSync; dataDir: string; jobId: string; company: string };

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

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-05T00:00:00.000Z", ...input
  });
}

type Options = { exportStatus?: string; everHeld?: boolean | null; workedHereYes?: boolean };

/** A workspace with fictional saved answers; `everHeld: null` leaves the never-held clearance answer unsaved. */
function workspace(options: Options = {}): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  const company = (database.prepare("SELECT company_name FROM jobs WHERE id = ?").get(jobId) as { company_name: string }).company_name;
  saveFact(database, { key: "us_person_export_controls", scope: global, value: options.exportStatus ?? "U.S. citizen" });
  saveFact(database, { key: "graduation_date", scope: global, value: "2030-05-15" });
  saveFact(database, { key: "holds_security_clearance", scope: global, value: false });
  if (options.everHeld !== null) saveFact(database, { key: "security_clearance_ever_held", scope: global, value: options.everHeld ?? false });
  saveFact(database, { key: "previously_worked_here", scope: global, value: false });
  if (options.workedHereYes) saveFact(database, { key: "previously_worked_here", scope: { kind: "company", name: company }, value: true });
  return { database, dataDir, jobId, company };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

/** A label clipped at the pause record's 300-character limit. */
const clipped = (label: string) => `${label.slice(0, 299)}…`;

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000177/apply", {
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

const runRows = (ws: Workspace) => ws.database.prepare("SELECT id, updated_at, pauses_json FROM browser_runs ORDER BY id").all();
const unusedBlockers = (ws: Workspace) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.filter((blocker) => blocker.kind === "saved-fact-unused" || blocker.kind === "clipped-question")
  .map(({ label }) => label).sort();

// Crane-shaped: the list items glued as Workday reads them ("Citizen2.", "issuanceWill"); like the stored label, its first
// 300 characters hold no negated sentence (a clipped label with one maps nothing).
const LICENSE = "This position may require access to ITAR or EAR export-controlled data. If you fall into one of the below listed categories, you can access or be exposed to export-controlled data without an export license. 1. U.S. Citizen2. Naturalized U.S. Citizen3. Granted permanent resident4. Granted or Admitted as Asylee5. Granted or Admitted as Refugee within 90 days of issuanceWill you need an export license to access or be exposed to export-controlled data?";
// Starfish-shaped.
const LISTED = "ITAR Eligibility Requirements: Fixture Orbital must comply with U.S. Government space technology export regulations, including the International Traffic in Arms Regulations (ITAR). Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual as defined by 8 U.S.C. 1324b(a)(3), or eligible to obtain the required authorizations from the U.S. Department of State?";
const GRADUATION_OPTIONS = ["Select One", "2031 Fall", "2031 Spring", "2030 Fall", "2030 Spring", "2029 Fall", "2029 Spring", "Before 2024"];
const CLEARANCE = "Do you currently hold a US Security Clearance?";
const CLEARANCE_OPTIONS = [
  "Select One",
  "Yes, Currently Active",
  "No, Currently Inactive (less than 24 months)",
  "No, Currently Inactive (greater than 24 months)",
  "No, Never have held a Security Clearance"
];
const RELATION_OPTIONS = ["Current Employee", "Current Contractor", "Neither"];
const relation = (company: string) => `Are you currently an employee or contractor at ${company}?`;
// Halcyon Orbital-shaped: the clipped label stops before the question.
const US_PERSON = "Fixture Astro designs spacecraft hardware covered by U.S. export control regulations (ITAR and EAR). To conform to these regulations, all eligible candidates must be a U.S. Person or able to obtain an export license. U.S. Persons include U.S. Citizens, Permanent Residents, conditional residents, asylees, and refugees. Are you a U.S. Person or eligible to obtain the required authorizations from the U.S. Department of State?";
// Trimble-shaped: dual citizenship, which no saved fact settles.
const DUAL = "Fixture Survey works with export-controlled technology and must confirm each applicant's status before an offer is made. Please read each of the categories below with care before you answer. Are you: a United States citizen without dual citizenship, or an alien who is lawfully admitted for permanent residence in the United States, or a refugee admitted to the United States, or a person granted asylum in the United States?";

function sixPauses(ws: Workspace): PauseRecord[] {
  return [
    questionPause(clipped(LICENSE), "license", { fullLabel: LICENSE, options: ["Select One", "Yes", "No"], suggestedKey: "us_person_export_controls", suggestedScope: "global" }),
    questionPause(clipped(LISTED), "listed", { fullLabel: LISTED, fieldKind: "radio", suggestedKey: "us_person_export_controls", suggestedScope: "global" }),
    questionPause("Graduation Year", "graduation", { options: GRADUATION_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" }),
    questionPause(CLEARANCE, "clearance", { options: CLEARANCE_OPTIONS, suggestedKey: "holds_security_clearance", suggestedScope: "global" }),
    questionPause(relation(ws.company), "relation", { options: RELATION_OPTIONS, suggestedKey: "previously_worked_here", suggestedScope: "global" }),
    questionPause(clipped(US_PERSON), "us-person", { fullLabel: US_PERSON, fieldKind: "radio" })
  ];
}

describe("the stop re-check answers stops whose saved facts the matchers missed (Track 177)", () => {
  it("lists the six matches without writing on a dry run, answers them with apply, and the board then drops the blockers", async () => {
    const ws = workspace();
    expect(clipped(US_PERSON)).not.toContain("?");
    const held = await heldRun(ws, sixPauses(ws));
    expect(unusedBlockers(ws)).toEqual([
      "saved fact not used: graduation_date",
      "saved fact not used: holds_security_clearance",
      "saved fact not used: previously_worked_here",
      "saved fact not used: us_person_export_controls"
    ]);

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId }) => fieldId).sort()).toEqual(["clearance", "graduation", "license", "listed", "relation", "us-person"]);
    expect(runRows(ws)).toEqual(before);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses.map(({ fieldId, status, answer }) => [fieldId, status, answer])).toEqual([
      ["license", "answered", "No"],
      ["listed", "answered", "Yes"],
      ["graduation", "answered", "2030 Spring"],
      ["clearance", "answered", "No, Never have held a Security Clearance"],
      ["relation", "answered", "Neither"],
      ["us-person", "answered", "Yes"]
    ]);
    expect(unusedBlockers(ws)).toEqual([]);
    ws.database.close();
  });
});

describe("stops a saved fact does not settle stay open (Track 177)", () => {
  it("leaves the clearance list open when the never-held answer is not saved", async () => {
    const ws = workspace({ everHeld: null });
    const held = await heldRun(ws, [questionPause(CLEARANCE, "clearance", { options: CLEARANCE_OPTIONS, suggestedKey: "holds_security_clearance", suggestedScope: "global" })]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("leaves the employment-relation list open when a saved Yes names this company", async () => {
    const ws = workspace({ workedHereYes: true });
    const held = await heldRun(ws, [questionPause(relation(ws.company), "relation", { options: RELATION_OPTIONS, suggestedKey: "previously_worked_here", suggestedScope: "global" })]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("leaves a dual-citizenship question open", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(clipped(DUAL), "dual", { fullLabel: DUAL, suggestedKey: "us_person_export_controls", suggestedScope: "global" })]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("leaves the export-license question open for a saved status naming no listed category", async () => {
    const ws = workspace({ exportStatus: "None of the above" });
    const held = await heldRun(ws, [questionPause(clipped(LICENSE), "license", { fullLabel: LICENSE, options: ["Select One", "Yes", "No"], suggestedKey: "us_person_export_controls", suggestedScope: "global" })]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });
});

describe("reconcileFullQuestion pairs the two export-status readings (Track 177)", () => {
  const mapping = (key: string, scope: { kind: "global" } | { kind: "country"; code: string } = { kind: "global" }) =>
    ({ status: "MAPPED" as const, key, scope, confidence: 0.9, method: "deterministic" as const, explanation: "fixture" });
  const needs = (key: string, scope?: { kind: "country"; code: string }): QuestionResolution =>
    ({ status: "NEEDS_INPUT", question: "fixture", mapping: mapping(key, scope) as never, reason: "fixture" });

  it("uses the whole text when the label reads the status choice and the whole text the U.S.-person Yes/No", () => {
    const full = needs("us_person");
    expect(reconcileFullQuestion(needs("us_person_export_controls"), full)).toBe(full);
  });

  it("still waits when the keys are not the export-status pair or the scopes differ", () => {
    expect(reconcileFullQuestion(needs("us_person"), needs("conflict_of_interest")).status).toBe("AMBIGUOUS");
    expect(reconcileFullQuestion(needs("us_person_export_controls"), needs("us_person", { kind: "country", code: "US" })).status).toBe("AMBIGUOUS");
  });
});
