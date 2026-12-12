import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getBrowserRun,
  LOCAL_CANDIDATE_ID,
  saveApplicationPackage,
  saveBrowserRun,
  saveCandidateFact,
  type SaveCandidateFactInput
} from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * (Track 238) Disposable SQLite integration tests for:
 * 1. "What is your year of graduation?" with ['2027'..'2031'] (Genius Sports Greenhouse <run id> shape).
 * 2. GDIT Workday Export Control Compliance Information ("Yes, I belong to one of the above groups." /
 *    "No, I do not belong to any of the above groups.") and negative holds for Protected individual / None of the above.
 * 3. GDIT Workday clipped IRCA preamble before "Are you legally authorized to work in the United States?" (run <run id>)
 *    and negative hold for an unrelated clipped preamble.
 * Fictional saved values and fictional employer name "Fixture Information Technology" in GDIT export control text;
 * no network, no model, no real PII.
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

const globalScope = { kind: "global" } as const;
const usScope = { kind: "country", code: "US" } as const;

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    source: "user",
    sourceDetail: { kind: "profile" },
    confidence: 1,
    rememberedAt: "2026-12-12T00:00:00.000Z",
    ...input
  });
}

function workspace(exportStatus = "U.S. citizen"): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "graduation_date", scope: globalScope, value: "2029-05-15" });
  saveFact(database, { key: "us_person_export_controls", scope: globalScope, value: exportStatus });
  saveFact(database, { key: "authorized_to_work", scope: usScope, value: true });
  return { database, dataDir, jobId };
}

const GRAD_OPTIONS = ["2027", "2028", "2029", "2030", "2031"];
const GDIT_OPTIONS = [
  "Select One",
  "Yes, I belong to one of the above groups.",
  "No, I do not belong to any of the above groups."
];

const GDIT_EXPORT_CONTROL =
  'Export Control Compliance Information.As part of the employment application process, you must complete this section to determine your export control status under U.S. law. U.S. regulations prohibit the unauthorized export of restricted technology to "Foreign Persons." To comply with these regulations, Fixture Information Technology must determine if you are a "Foreign Person" subject to these restrictions, which may require an export control license before accessing restricted technology."U.S. Persons" (including U.S. citizens) are not considered "Foreign Persons" and do not need an export license for access.The information you provide will help determine your status.As of this date, are you one of the following? (For Export Control purposes, you do not belong to a category if you have only applied and are waiting for approval to be classified under one of these categories):1) A citizen or national of the United Statesii) An alien lawfully admitted for permanent residence in the United States (i.e., a ""green card"" holder; permanent resident alien)iii) An alien admitted to the United States as a refugeeiv) An alien granted asylum in the United States (this does not include applicants with currently pending asylum applications)';

const GDIT_IRCA_LABEL =
  'Under the Immigration Reform and Control Act, the Company employs only individuals who are authorized and eligible to work in the United States. Proof of employment eligibility to work in the United States will be required after hire. As a participant in the Department of Homeland Security ""E-Veri…';

const GDIT_IRCA_FULL_LABEL =
  'Under the Immigration Reform and Control Act, the Company employs only individuals who are authorized and eligible to work in the United States. Proof of employment eligibility to work in the United States will be required after hire. As a participant in the Department of Homeland Security ""E-Verify"" program, the Company confirms the eligibility to work of all new hires by directly accessing DHS and/or Social Security Administration databases. If an individual is unable to demonstrate eligibility to work in the United States, employment will be terminated.Are you legally authorized to work in the United States?';

const UNRELATED_CLIPPED_FULL =
  'This role requires a valid commercial driver\'s license (CDL) and clean driving record throughout the summer term. '.repeat(3) +
  "Are you legally authorized to work in the United States?";

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId,
    label,
    question: `How should "${label}" be answered?`,
    suggestedKey: null,
    suggestedScope: null,
    safeguard: false,
    sensitive: false,
    upload: false,
    status: "open",
    answer: null,
    draft: null,
    fieldKind: "select",
    options: ["Yes", "No"],
    ...overrides
  };
}

const LEVER_URL = "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000238/apply";
const WORKDAY_URL = "https://fixture.wd5.myworkdayjobs.com/en-US/Careers/job/900001/apply";

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const now = new Date().toISOString();
  const packageId = randomUUID();
  saveApplicationPackage(ws.database, {
    id: packageId,
    jobId: ws.jobId,
    createdAt: now,
    summary: "Fixture",
    answers: [],
    bullets: [],
    claims: []
  });
  return saveBrowserRun(ws.database, {
    id: randomUUID(),
    jobId: ws.jobId,
    applicationUrl: WORKDAY_URL,
    status: "paused-needs-input",
    packageId,
    variantId: null,
    baseResumeId: null,
    applicationProfile: "default",
    atsKind: "workday",
    atsConfidence: 1,
    atsConfirmed: true,
    suggestedAtsKind: null,
    decisions: pauses.map((pause) => ({
      fieldId: pause.fieldId,
      action: "pause" as const,
      value: null,
      basis: null,
      reason: "Needs the candidate.",
      pause: { question: pause.question, key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: false }
    })),
    pauses,
    submittedAnswers: null,
    confirmationText: null,
    submissionApprovedAt: null,
    createdAt: now,
    updatedAt: now
  });
}

describe("Track 238 startBrowserRun & recheckRunPauses", () => {
  it("answers all three items in startBrowserRun and keeps unrelated clipped preamble paused", async () => {
    const ws = workspace();
    const report = await startBrowserRun(ws.jobId, LEVER_URL, {
      database: ws.database,
      dataDir: ws.dataDir,
      openPage: async () =>
        fakePage({
          url: LEVER_URL,
          controls: [
            { tag: "select", id: "grad", label: "What is your year of graduation?", required: true, options: GRAD_OPTIONS },
            { tag: "select", id: "export", label: GDIT_EXPORT_CONTROL, required: true, options: GDIT_OPTIONS },
            { tag: "select", id: "irca", label: GDIT_IRCA_FULL_LABEL, required: true, options: ["Select One", "Yes", "No"] },
            { tag: "select", id: "cdl", label: UNRELATED_CLIPPED_FULL, required: true, options: ["Yes", "No"] },
            { tag: "button", label: "Submit application" }
          ]
        }),
      voiceDrafter: null,
      pauseReviewer: null
    });

    const run = getBrowserRun(ws.database, report.run.id)!;
    expect(run.decisions.find((d) => d.fieldId === "grad")).toMatchObject({ action: "choose", value: "2029" });
    expect(run.decisions.find((d) => d.fieldId === "export")).toMatchObject({
      action: "choose",
      value: "Yes, I belong to one of the above groups."
    });
    expect(run.decisions.find((d) => d.fieldId === "irca")).toMatchObject({ action: "choose", value: "Yes" });
    expect(run.decisions.find((d) => d.fieldId === "cdl")).toMatchObject({ action: "pause" });
    expect(run.pauses.map((p) => p.fieldId)).toEqual(["cdl"]);
    ws.database.close();
  });

  it("recheckRunPauses settles all three items on dry run and --apply", async () => {
    const ws = workspace("U.S. lawful permanent resident");
    const held = await heldRun(ws, [
      questionPause("What is your year of graduation?", "grad", { options: GRAD_OPTIONS }),
      questionPause(GDIT_EXPORT_CONTROL.slice(0, 299) + "…", "export", {
        fullLabel: GDIT_EXPORT_CONTROL,
        options: GDIT_OPTIONS,
        suggestedKey: "us_person_export_controls",
        suggestedScope: "global"
      }),
      questionPause(GDIT_IRCA_LABEL, "irca", {
        fullLabel: GDIT_IRCA_FULL_LABEL,
        options: ["Select One", "Yes", "No"]
      })
    ]);

    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([
      { index: 0, fieldId: "grad", label: "What is your year of graduation?", kind: "saved_fact" },
      { index: 1, fieldId: "export", label: GDIT_EXPORT_CONTROL.slice(0, 299) + "…", kind: "standard_answer" },
      { index: 2, fieldId: "irca", label: GDIT_IRCA_LABEL, kind: "saved_fact" }
    ]);
    expect(getBrowserRun(ws.database, held.id)!.pauses.every((p) => p.status === "open")).toBe(true);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toHaveLength(3);
    const updated = getBrowserRun(ws.database, held.id)!;
    expect(updated.pauses[0]).toMatchObject({ status: "answered", answer: "2029" });
    expect(updated.pauses[1]).toMatchObject({ status: "answered", answer: "Yes, I belong to one of the above groups." });
    expect(updated.pauses[2]).toMatchObject({ status: "answered", answer: "Yes" });
    ws.database.close();
  });

  it.each(["Protected individual", "None of the above"])(
    "holds GDIT export control by rule when saved status is %s",
    async (savedStatus) => {
      const ws = workspace(savedStatus);
      const report = await startBrowserRun(ws.jobId, LEVER_URL, {
        database: ws.database,
        dataDir: ws.dataDir,
        openPage: async () =>
          fakePage({
            url: LEVER_URL,
            controls: [
              { tag: "select", id: "export", label: GDIT_EXPORT_CONTROL, required: true, options: GDIT_OPTIONS },
              { tag: "button", label: "Submit application" }
            ]
          }),
        voiceDrafter: null,
        pauseReviewer: null
      });
      const run = getBrowserRun(ws.database, report.run.id)!;
      expect(run.decisions.find((d) => d.fieldId === "export")).toMatchObject({ action: "pause" });
      expect(run.pauses.find((p) => p.fieldId === "export")).toMatchObject({
        status: "open",
        heldByRule: true,
        suggestedKey: "us_person_export_controls"
      });
      ws.database.close();
    }
  );
});
