import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 214 against disposable workspaces: held work-authorization and citizenship questions the saved U.S. citizenship,
 * U.S. work authorization, U.S. sponsorship, and export-control answers strictly entail are answered by the stop re-check
 * (resolveFields, the path a new run and a continue share): permanent legal authority, a clipped IRCA preamble whose whole
 * text asks for unrestricted authorization, the any-employer wording with "currently", a work-status list, an eligibility
 * question before an E-Verify notice, a five-status list, a respond-yes-if-citizen instruction, working without requiring
 * sponsorship, and an export-control status list. Without a saved citizenship Yes the status lists and the citizenship
 * instruction stay open; proof and documentation questions, a permit-qualified Yes, a clipped option, and an immigration-status
 * text box stay open. fixture: modelled (copied from stored pause records, not a DOM capture); every name and saved value
 * is fictional. No browser, no network, no model.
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

/** A workspace on a U.S. posting with fictional saved answers; `citizen: false` leaves U.S. citizenship unsaved. */
function workspace(options: { citizen?: boolean } = {}): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  if (options.citizen !== false) saveFact(database, { key: "us_citizen", scope: global, value: true });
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

/** A label clipped at the pause record's 300-character limit. */
const clipped = (label: string) => `${label.slice(0, 299)}…`;

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000214/apply", {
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

const PERMANENT = "Do you have legal authority to work permanently in the United States?";
const IRCA = "As required by the Immigration Reform and Control Act of 1986 (IRCA), Fixture Motors has a legal obligation to employ only persons who can establish identity and authorization to work in the United States. The responsibility to comply with the IRCA is very important to Fixture Motors. Do you currently have unrestricted employment authorization that will allow you to work with any employer in the United States for an unlimited duration?";
const ANY_EMPLOYER = "Are you currently authorized to work for any employer in the United States?";
const WORK_STATUS_OPTIONS = ["Select One", "None", "US Citizen", "Permanent Resident", "H1 Visa", "TN Visa", "F1 Visa", "Decline to Self Identify"];
const ELIGIBLE_NOTICE = "Are you legally eligible for employment in the United States? In compliance with federal law, all persons hired will be required to verify identity and eligibility to work in the United States and to complete the required employment eligibility verification document upon hire. Fixture Probe Inc. dba Fixture Probe Systems® participates in E-Verify and will provide the federal government with your Form I-9 information to confirm that you are authorized to work in the U.S..";
const FIVE_STATUS = "Until such time as current restrictions are adjusted, Fixture Power may be unable to hire applicants whose status is other than one of the five status options listed. Please advise your current status.";
const FIVE_STATUS_OPTIONS = ["US Citizen", "US National", "Asylee", "Refugee", "Lawful Permanent Resident", "None of the Above"];
const YES_IF_CITIZEN = "Due to the nature of our work, it is required that all employees/candidates be US citizens. Please respond \"yes\" if you are a U.S. citizen and \"no\" if you are not. Thank you!";
const WITHOUT_SPONSORSHIP = "Are you able to work without requiring sponsorship for visa status (either now or in the future)?";
const EXPORT_PREAMBLE = "As the position you are applying for requires access to export controlled technology, we must ask the following questions for the sole purpose of ensuring compliance with U.S. rules concerning the export of controlled or protected technologies or information, including but not limited to U.S. State Department regulations at 22 C.F.R. Part 120 et seq., the U.S. Department of Commerce’s Export Administration Regulations found in 15 C.F.R. Part 730 et seq., and the Office of Foreign Assets Control, Department of the Treasury Regulations at 31 C.F.R. Part 500 et seq., as may be amended (collectively, “Export Control Laws”). If you do wish to be considered for this position whose activities are subject to the Export Control Laws, then you must answer the following question:";
const EXPORT_OPTIONS = [
  "(a) a citizen of the United States;",
  "(b) a U.S. national (*);",
  "(c) a lawful permanent resident of the United States (green card holder); or",
  "(d) a person admitted into the United States as an asylee or refugee:"
];

function ninePauses(): PauseRecord[] {
  return [
    questionPause(PERMANENT, "permanent", { options: ["Select One", "Yes", "No"] }),
    questionPause(clipped(IRCA), "irca", { fullLabel: IRCA, options: ["Select One", "Yes", "No"] }),
    questionPause(ANY_EMPLOYER, "any-employer"),
    questionPause("Work Status", "work-status", { options: WORK_STATUS_OPTIONS }),
    questionPause(clipped(ELIGIBLE_NOTICE), "eligible", { fullLabel: ELIGIBLE_NOTICE, fieldKind: "radio", options: ["YES", "NO"] }),
    questionPause(FIVE_STATUS, "five-status", { options: FIVE_STATUS_OPTIONS }),
    questionPause(YES_IF_CITIZEN, "yes-if-citizen", { fieldKind: "radio", options: ["YES", "NO"] }),
    questionPause(WITHOUT_SPONSORSHIP, "sponsorship", { fieldKind: "radio", options: ["YES", "NO"] }),
    questionPause(clipped(EXPORT_PREAMBLE), "export", { fullLabel: EXPORT_PREAMBLE, options: EXPORT_OPTIONS })
  ];
}

describe("the stop re-check answers work-authorization and citizenship stops the saved answers entail (Track 214)", () => {
  it("lists the nine matches without writing on a dry run and answers them with apply", async () => {
    const ws = workspace();
    const held = await heldRun(ws, ninePauses());
    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId }) => fieldId).sort()).toEqual(
      ["any-employer", "eligible", "export", "five-status", "irca", "permanent", "sponsorship", "work-status", "yes-if-citizen"]
    );
    expect(runRows(ws)).toEqual(before);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(getBrowserRun(ws.database, held.id)!.pauses.map(({ fieldId, status, answer }) => [fieldId, status, answer])).toEqual([
      ["permanent", "answered", "Yes"],
      ["irca", "answered", "Yes"],
      ["any-employer", "answered", "Yes"],
      ["work-status", "answered", "US Citizen"],
      ["eligible", "answered", "YES"],
      ["five-status", "answered", "US Citizen"],
      ["yes-if-citizen", "answered", "YES"],
      ["sponsorship", "answered", "YES"],
      ["export", "answered", "(a) a citizen of the United States;"]
    ]);
    ws.database.close();
  });

  it("leaves the status lists and the citizenship instruction open without a saved citizenship Yes", async () => {
    const ws = workspace({ citizen: false });
    const held = await heldRun(ws, ninePauses().filter(({ fieldId }) => ["work-status", "five-status", "yes-if-citizen", "export"].includes(fieldId)));
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    ws.database.close();
  });
});

describe("stops no saved answer settles stay open (Track 214)", () => {
  it("leaves proof, documentation, permit-qualified, clipped-option, and status text-box stops open", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause("Are you legally authorized to work in the United States?", "permit", {
        fieldKind: "radio",
        options: ["YES: If you currently hold a valid work permit (such as OPT, CPT, or an existing H-1B transfer).", "NO: If you do not have any active, legal authorization to work in the country right now."]
      }),
      questionPause(clipped("Will you now or in the future require work authorization or sponsorship for employment with Fixture Jewelers? (For example, your current status is: OPT, CPT, H1B, and you will need Fixture Jewelers to sponsor for a different work authorization in the future or amend your current status to authorize you for employment with Fixture Jewelers)"), "clipped-option", {
        fullLabel: "Will you now or in the future require work authorization or sponsorship for employment with Fixture Jewelers? (For example, your current status is: OPT, CPT, H1B, and you will need Fixture Jewelers to sponsor for a different work authorization in the future or amend your current status to authorize you for employment with Fixture Jewelers)",
        options: [
          "Select One",
          "No, I am a citizen of the United States, a Non-citizen national of the United States, a U.S. Worker (asylee or refugee) or a lawful permanent resident of the United States OR in a non-immigrant statu…",
          "Yes, either now, or in the future, I will require company sponsorship for employment."
        ]
      }),
      questionPause("Some positions with Fixture Health require government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?", "proof-citizenship"),
      questionPause("Can you, after employment, offer proof of your legal right to work in the U.S.?", "proof-right", { options: ["Select One", "Yes", "No"] }),
      questionPause("What is your current immigration status?", "immigration-text", { fieldKind: "textarea", options: undefined })
    ]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    ws.database.close();
  });
});
