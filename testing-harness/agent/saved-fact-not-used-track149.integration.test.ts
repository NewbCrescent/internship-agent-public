import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { DeterministicQuestionMapper, recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 149 against disposable workspaces: the board's "saved fact not used" blockers. The authorization list a saved
 * U.S. citizenship settles is answered by the stop re-check; relocation, clearance, and on-site lists the saved answers
 * do not settle gain heldByRule; a which-location on-site question loses its saved-fact link; a question read cut off
 * at the 300-character label limit is the board's "question read cut off" blocker. Wordings and option lists modelled
 * on stored pause records (captured 2026-12-03); every name, place, and saved value is fictional. No browser, no
 * network, no model.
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

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-03T00:00:00.000Z", ...input
  });
}

/** A workspace whose posting is in Fixture City, U.S., with fictional saved answers; `citizen: false` leaves U.S. citizenship unsaved. */
function workspace(options: { citizen?: boolean } = {}): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "authorized_to_work", scope: us, value: true });
  if (options.citizen !== false) saveFact(database, { key: "us_citizen", scope: global, value: true });
  saveFact(database, { key: "willing_to_relocate", scope: us, value: true });
  saveFact(database, { key: "work_arrangement", scope: global, value: true });
  saveFact(database, { key: "holds_security_clearance", scope: global, value: false });
  saveFact(database, { key: "us_person_export_controls", scope: global, value: "U.S. lawful permanent resident" });
  return { database, dataDir, jobId };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

/** A label clipped at the pause record's 300-character limit. */
function clipped(label: string): string {
  const padded = `${label} Fixture Co reviews every application with care and will reach out about next steps after the review. ${"Fixture Co values every applicant. ".repeat(6)}`;
  return `${padded.slice(0, 299)}…`;
}

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000149/apply", {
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
const blockers = (ws: Workspace) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.map(({ label, kind, category }) => ({ label, kind, category }));
const blockerFor = (ws: Workspace, company: RegExp | string) => blockers(ws)
  .filter((blocker) => (typeof company === "string" ? blocker.label.includes(company) : company.test(blocker.label)));

const AUTHORIZATION = "Are you authorized to work in the United States?";
const AUTHORIZATION_OPTIONS = [
  "Yes, I am authorized to work in the U.S. without restriction.",
  "Yes, I am authorized to work in the U.S. with sponsorship (e.g., visa sponsorship).",
  "No, I am not authorized to work in the U.S."
];
const RELOCATE = "Are you willing to relocate?";
const RELOCATE_OPTIONS = ["Select One", "Yes, US or Non US", "Yes, US only", "Yes, Non US only", "Maybe, will consider", "No"];
const CLEARANCE = "Active Security Clearance(s)?";
const CLEARANCE_OPTIONS = [
  "Top Secret SCI with Polygraph", "Top Secret SCI/SAP", "Top Secret", "DOE Level Q", "Secret",
  "Expired Clearance", "Never held a clearance", "Do not wish to disclose"
];
const ONSITE = "Most positions require the intern to be onsite at one of our locations. Will you be available to work onsite for the duration of the internship?";
const ONSITE_OPTIONS = [
  "Yes- Fixture City, MA only", "Yes- Fictional Grove, MA only", "Yes- Either Fixture City or Fictional Grove works for me",
  "Yes- Sample Park, CA only", "No- I cannot work onsite"
];
const WHICH_SITE = "Which onsite location would you like to apply to?";
const WHICH_SITE_OPTIONS = ["Fixture City", "Fictional Grove", "No preference"];
// What it asks lies past the clip, as on the stored stops: the visible words name only export control.
const EXPORT = clipped("Fixture Co works with technology covered by U.S. export control regulations, and some positions require access to it. Please read the full statement below with care before you answer, and then tell us whether the statement that follows applies to you for this position at Fixture Co and its affiliated companies.");

describe("the stop re-check answers the authorization list a saved U.S. citizenship settles (Track 149)", () => {
  it("lists the match without writing on a dry run, answers it with apply, and the board then drops the blocker", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(AUTHORIZATION, "authorization", { options: AUTHORIZATION_OPTIONS, suggestedKey: "authorized_to_work", suggestedScope: "country:US" })]);
    expect(blockerFor(ws, "authorized_to_work")).toEqual([{ label: "saved fact not used: authorized_to_work", kind: "saved-fact-unused", category: "needs-fix" }]);

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ index, fieldId }) => [index, fieldId])).toEqual([[0, "authorization"]]);
    expect(runRows(ws)).toEqual(before);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "answered", answer: AUTHORIZATION_OPTIONS[0] });
    expect(blockerFor(ws, "authorized_to_work")).toEqual([]);
    ws.database.close();
  });

  it("leaves the stop open when U.S. citizenship is not saved", async () => {
    const ws = workspace({ citizen: false });
    const held = await heldRun(ws, [questionPause(AUTHORIZATION, "authorization", { options: AUTHORIZATION_OPTIONS, suggestedKey: "authorized_to_work", suggestedScope: "country:US" })]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });
});

describe("lists the saved answers do not settle are held by rule (Track 149)", () => {
  it("adds heldByRule to the relocation, clearance, and on-site stops, and the board files them as the candidate's questions", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause(RELOCATE, "relocate", { options: RELOCATE_OPTIONS, suggestedKey: "willing_to_relocate", suggestedScope: "country:US" }),
      questionPause(CLEARANCE, "clearance", { options: CLEARANCE_OPTIONS, suggestedKey: "holds_security_clearance", suggestedScope: "global" }),
      questionPause(ONSITE, "onsite", { fieldKind: "radio", options: ONSITE_OPTIONS, suggestedKey: "work_arrangement", suggestedScope: "global" })
    ]);
    for (const key of ["willing_to_relocate", "holds_security_clearance", "work_arrangement"]) {
      expect(blockerFor(ws, key)).toEqual([{ label: `saved fact not used: ${key}`, kind: "saved-fact-unused", category: "needs-fix" }]);
    }

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(applied.refreshed.map(({ index }) => index)).toEqual([0, 1, 2]);
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "open", answer: null, suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true });
    expect(pauses[1]).toMatchObject({ status: "open", answer: null, suggestedKey: "holds_security_clearance", suggestedScope: "global", heldByRule: true });
    expect(pauses[2]).toMatchObject({ status: "open", answer: null, suggestedKey: "work_arrangement", suggestedScope: "global", heldByRule: true });
    expect(blockers(ws).filter((blocker) => blocker.kind === "saved-fact-unused")).toEqual([]);
    for (const label of [/willing to relocate/i, /active security clearance/i, /onsite for the duration/i]) {
      expect(blockerFor(ws, label)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    }
    ws.database.close();
  });
});

describe("a which-location on-site question is unmapped (Track 149)", () => {
  it("clears the stored on-site link and the board files the candidate's question", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(WHICH_SITE, "site", { options: WHICH_SITE_OPTIONS, suggestedKey: "work_arrangement", suggestedScope: "global" })]);
    expect(blockerFor(ws, "work_arrangement")).toEqual([{ label: "saved fact not used: work_arrangement", kind: "saved-fact-unused", category: "needs-fix" }]);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(applied.refreshed).toEqual([{ index: 0, label: WHICH_SITE }]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null, suggestedKey: null, suggestedScope: null });
    expect(blockerFor(ws, "work_arrangement")).toEqual([]);
    expect(blockerFor(ws, /which onsite location/i)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    ws.database.close();
  });

  it("maps plain on-site questions to work_arrangement but not the which-location question", async () => {
    const mapper = new DeterministicQuestionMapper();
    expect(await mapper.map(WHICH_SITE)).not.toMatchObject({ status: "MAPPED", key: "work_arrangement" });
    expect(await mapper.map(ONSITE)).toMatchObject({ status: "MAPPED", key: "work_arrangement" });
    expect(await mapper.map("Would you be willing to work onsite in our office?")).toMatchObject({ status: "MAPPED", key: "work_arrangement" });
  });
});

describe("a question read cut off is its own needs-fix blocker (Track 149)", () => {
  it("files a clipped stop with an unused saved fact as 'question read cut off', and the re-check leaves it", async () => {
    const ws = workspace();
    expect(EXPORT.length).toBe(300);
    const held = await heldRun(ws, [questionPause(EXPORT, "export", { suggestedKey: "us_person_export_controls", suggestedScope: "global" })]);
    expect(blockerFor(ws, "us_person_export_controls")).toEqual([
      { label: "question read cut off: us_person_export_controls", kind: "clipped-question", category: "needs-fix" }
    ]);

    const before = runRows(ws);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(applied.refreshed).toEqual([]);
    expect(runRows(ws)).toEqual(before);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null, suggestedKey: "us_person_export_controls" });
    ws.database.close();
  });

  it("keeps a clipped stop held by rule as the candidate's question", async () => {
    const ws = workspace();
    await heldRun(ws, [questionPause(EXPORT, "export", { suggestedKey: "us_person_export_controls", suggestedScope: "global", heldByRule: true })]);
    const found = blockers(ws);
    expect(found.filter((blocker) => blocker.kind === "clipped-question" || blocker.kind === "saved-fact-unused")).toEqual([]);
    expect(found.filter((blocker) => blocker.kind === "question" && blocker.category === "needs-candidate")).toHaveLength(1);
    ws.database.close();
  });
});
