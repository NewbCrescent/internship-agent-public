import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, getJobPosting, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { acquirePipelineLock } from "../../packages/agent/src/pipeline-lock";
import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { runQuestionsRecheckCommand } from "../../packages/agent/src/run-answer";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 124 against disposable workspaces: the stop re-check refreshes the saved-fact link of open stops today's
 * rules tie to a different saved fact (or none) or hold by rule, so the board files them as the candidate's
 * questions instead of "saved fact not used". Wordings modelled on stored pause labels (captured 2026-12-02); every
 * name, place, and date is fictional. No browser, no network, no model.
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

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-02T00:00:00.000Z", ...input
  });
}

/** A workspace whose posting is in Fixture City, U.S., with a fictional graduation date and a U.S.-wide relocation Yes. */
function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "graduation_date", scope: { kind: "global" }, value: "2032-05-15" });
  saveFact(database, { key: "willing_to_relocate", scope: { kind: "country", code: "US" }, value: true });
  return { database, dataDir, jobId };
}

const FULL_TIME = "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment (not internship employment) at Fixture Co?";
const FULL_TIME_OPTIONS = ["Before July 2032", "July 2032 - December 2032", "2033 or later"];
const PERMANENT = "If offered a full-time role upon completion of your degree, would you be willing to relocate permanently to the role's primary site location?";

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
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000124/apply", {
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
const blockerFor = (ws: Workspace, company: RegExp | string) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.map(({ label, kind, category }) => ({ label, kind, category }))
  .filter((blocker) => (typeof company === "string" ? blocker.label.includes(company) : company.test(blocker.label)));

describe("the stop re-check refreshes stale saved-fact links (Track 124)", () => {
  it("clears a key today's rules no longer tie to the stop, writing only with apply, and the board then files the question", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    expect(blockerFor(ws, "graduation_date")).toEqual([{ label: "saved fact not used: graduation_date", kind: "saved-fact-unused", category: "needs-fix" }]);

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    expect(dry.refreshed).toEqual([{ index: 0, label: FULL_TIME }]);
    expect(runRows(ws)).toEqual(before);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 0, label: FULL_TIME }]);
    const pause = getBrowserRun(ws.database, held.id)!.pauses[0]!;
    expect(pause).toMatchObject({ status: "open", answer: null, suggestedKey: null, suggestedScope: null });
    expect(blockerFor(ws, "graduation_date")).toEqual([]);
    expect(blockerFor(ws, /earliest you are eligible/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);

    // A second re-check finds nothing left to refresh.
    expect((await recheckRunPauses(ws.database, held.id, { apply: false })).refreshed).toEqual([]);
    ws.database.close();
  });

  it("adds heldByRule to a stop the resolver holds, keeping its key and scope", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(PERMANENT, "permanent", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US" })]);
    expect(blockerFor(ws, "willing_to_relocate")).toEqual([{ label: "saved fact not used: willing_to_relocate", kind: "saved-fact-unused", category: "needs-fix" }]);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 0, label: PERMANENT }]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({
      status: "open", suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true
    });
    expect(blockerFor(ws, "willing_to_relocate")).toEqual([]);
    expect(blockerFor(ws, /relocate permanently/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    ws.database.close();
  });

  it("leaves a clipped label whose key changed untouched, and only adds the flag to one whose key and scope match", async () => {
    const ws = workspace();
    const stale = clipped(FULL_TIME);
    const holding = clipped(PERMANENT);
    expect(stale.length).toBe(300);
    const held = await heldRun(ws, [
      questionPause(stale, "stale", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" }),
      questionPause(holding, "holding", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US" })
    ]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 1, label: holding }]);
    const [first, second] = getBrowserRun(ws.database, held.id)!.pauses;
    expect(first).toMatchObject({ suggestedKey: "graduation_date", suggestedScope: "global" });
    expect(first!.heldByRule).toBeUndefined();
    expect(second).toMatchObject({ suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true });
    ws.database.close();
  });

  it("does not list a stop whose link is already current", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS }),
      questionPause(PERMANENT, "permanent", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true })
    ]);
    const before = runRows(ws);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([]);
    expect(runRows(ws)).toEqual(before);
    ws.database.close();
  });

  it("writes nothing when the run moves while it is re-checked", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    const pending = recheckRunPauses(ws.database, held.id, { apply: true });
    // The run was read before the first await; it moves before the write.
    ws.database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(new Date(Date.now() + 60_000).toISOString(), held.id);
    const result = await pending;
    expect(result.refreshed).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ suggestedKey: "graduation_date", suggestedScope: "global" });
    ws.database.close();
  });

  it("prints the refreshed count only when there is one, never a saved value", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    const output: string[] = [];
    const deps = {
      openReadOnly: () => ws.database, closeReadOnly: () => {}, open: () => ws.database, close: () => {},
      dataDir: () => ws.dataDir, acquireLock: (dataDir: string) => acquirePipelineLock(dataDir), log: (line: string) => output.push(line)
    };
    expect(await runQuestionsRecheckCommand(["--profile", "demo"], deps)).toBe(0);
    const posting = getJobPosting(ws.database, ws.jobId)!;
    expect(output[0]).toBe(`Run ${held.id.slice(0, 8)}: ${posting.companyName} — ${posting.title}: Q1 reclassified`);
    expect(output[output.length - 1]).toBe("Stale question classifications that would be refreshed: 1 (today's rules tie them to a different saved fact, or none, or say the saved fact does not settle them).");
    expect(output.join("\n")).not.toContain("2032-05-15");

    output.length = 0;
    expect(await runQuestionsRecheckCommand(["--profile", "demo", "--apply"], deps)).toBe(0);
    expect(output[output.length - 1]).toMatch(/^Stale question classifications refreshed: 1 \(/);

    output.length = 0;
    expect(await runQuestionsRecheckCommand(["--profile", "demo"], deps)).toBe(0);
    expect(output.some((line) => line.startsWith("Stale question classifications"))).toBe(false);
    expect(output.some((line) => line.includes("reclassified"))).toBe(false);
    ws.database.close();
  });
});
