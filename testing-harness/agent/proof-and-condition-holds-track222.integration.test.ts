import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 222 against a disposable workspace: with saved U.S. citizenship, U.S. work authorization, U.S. sponsorship, and
 * export-control answers, the stop re-check (resolveFields, the path a new run and a continue share) leaves proof,
 * documentation, verification, conjoined-citizenship, Yes-condition, and proof-asking status-list stops open, and still
 * answers a plain citizenship question and an eligibility question with a proof notice. fixture: modelled (wordings from the
 * Track 214 rechecker's probes and stored pause labels, not a DOM capture); every name and saved value is fictional. No
 * browser, no network, no model.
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
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-11T00:00:00.000Z", ...input
  });
}

/** A workspace on a U.S. posting with fictional saved answers. */
function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "us_citizen", scope: global, value: true });
  saveFact(database, { key: "authorized_to_work", scope: us, value: true });
  saveFact(database, { key: "requires_sponsorship", scope: us, value: false });
  saveFact(database, { key: "us_person_export_controls", scope: global, value: "U.S. citizen" });
  return { database, dataDir, jobId };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000222/apply", {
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

describe("proof, conjoined-citizenship, and Yes-condition stops (Track 222)", () => {
  it("leaves the held stops open and answers only the plain citizenship and eligibility questions on a dry run", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause("Are you able to provide proof of U.S. citizenship?", "proof-citizenship"),
      questionPause("This position requires government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?", "proof-after-requirement"),
      questionPause("Can you provide documentation for the ITAR and EAR requirement above?", "itar-documentation"),
      questionPause("Can you provide verification of both your identity and authorization to work in the United States, to the extent required by law?", "verification"),
      questionPause("Please respond \"yes\" if you are a U.S. citizen and live in Texas.", "texas", { fieldKind: "radio", options: ["YES", "NO"] }),
      questionPause("Are you legally eligible for employment in the United States? Select yes only if you can provide proof of eligibility upon hire.", "conditioned", { fieldKind: "radio", options: ["YES", "NO"] }),
      questionPause("Can you provide proof of one of the following statuses?", "proof-status-list", {
        options: ["Select One", "None", "US Citizen", "Permanent Resident", "H1 Visa", "TN Visa", "F1 Visa", "Decline to Self Identify"]
      }),
      questionPause("Are you a U.S. citizen?", "kept-citizen"),
      questionPause("3. Are you legally eligible for employment in the United States? (Proof of identity and employment eligibility will be required within 3 days of hire).", "kept-eligible")
    ]);
    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId }) => fieldId).sort()).toEqual(["kept-citizen", "kept-eligible"]);
    expect(runRows(ws)).toEqual(before);
  });
});
