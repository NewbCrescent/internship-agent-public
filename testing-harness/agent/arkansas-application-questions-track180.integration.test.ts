import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 180 against disposable workspaces: an "Application Questions" page modelled on the stored pause records of two
 * arkbluecross.wd1 runs (read 2026-12-05). A work-authorization notice whose options are only sponsorship answers, two
 * previous-employment questions naming the employer whose Workday tenant shortens its name (the posting's company is the
 * tenant word itself), and a relatives checkbox list ending in "None of the above applies to me." are answered by the stop
 * re-check from saved answers; a confidentiality acknowledgment and a salary-band list stay open. Every name and saved
 * value is fictional. No browser, no network, no model.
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
const unitedStates = { kind: "country", code: "US" } as const;
const WORKDAY_URL = "https://fixbluecross.wd1.myworkdayjobs.com/Fixture_External_Careers/job/Fixture-City/Developer-Intern_R0000180";
const LEVER_URL = "https://jobs.lever.co/fixbluecross/00000000-0000-4000-8000-000000000180/apply";

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-05T00:00:00.000Z", ...input
  });
}

type Options = { sponsorship?: boolean; relativesHereYes?: boolean };

/** A workspace whose posting's company is the tenant word, with fictional saved answers. */
function workspace(options: Options = {}): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  database.prepare("UPDATE jobs SET company_name = 'Fixbluecross' WHERE id = ?").run(jobId);
  saveFact(database, { key: "authorized_to_work", scope: unitedStates, value: true });
  // The fixture already saves a U.S. sponsorship No; `sponsorship: false` removes it so no sponsorship answer is saved.
  if (options.sponsorship === false) database.prepare("DELETE FROM candidate_facts WHERE key = 'requires_sponsorship'").run();
  else saveFact(database, { key: "requires_sponsorship", scope: unitedStates, value: false });
  saveFact(database, { key: "us_citizen", scope: global, value: true });
  saveFact(database, { key: "previously_worked_here", scope: global, value: false });
  saveFact(database, { key: "relatives_at_company", scope: global, value: false });
  // The company scope the mapper produces for "Fixbluecross" (normalizeCompanyName).
  if (options.relativesHereYes) saveFact(database, { key: "relatives_at_company", scope: { kind: "company", name: "fixbluecross" }, value: true });
  return { database, dataDir, jobId };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Select One", "Yes", "No"], ...overrides
  };
}

async function heldRun(ws: Workspace, pauses: PauseRecord[], applicationUrl = WORKDAY_URL): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000180/apply", {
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
    applicationUrl,
    atsKind: applicationUrl === WORKDAY_URL ? "workday" : "lever",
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

const NOTICE = "Applicants must be currently authorized to work in the United States on a full-time basis. FXBC will not sponsor applicants for work visas in this position now or in the future.";
const SPONSORSHIP_ONLY = ["Select One", "I do not need any sponsorship", "I do need sponsorship"];
const CONFIDENTIALITY = "This position requires confidentiality. Do you acknowledge that you would be able to maintain confidentiality if offered this position?";
const SUBSIDIARIES = "Have you ever been employed by Fixtureland Blue Cross and Blue Shield or one of its subsidiary companies: Fixture Mutual Insurance Company, Example Business Solutions or Sample Advantage?";
const TEMPORARY = "Are you currently or have you ever been employed by Fixtureland Blue Cross as a temporary or contract worker?";
const RELATIVES_FULL = "If you have a relative employed by Fixtureland Blue Cross Blue Shield, please identify their relationship to you by checking the appropriate box(es).Sister in law (refers to Husband's Sister, Wife's Sister, or Brother's Wife) Brother-in-Law (refers to Wife's Brother, Husband's Brother, or Sister's Husband)";
const RELATIVES_LABEL = `${RELATIVES_FULL.slice(0, 260)}…`;
const RELATIVES = [
  "Spouse", "Child(en)", "Father/Mother", "Brother/Sister", "Grandparent/Step grandparent/ Great grandparent", "Grandchild(en)/Step grandchild(en)",
  "Father in law/Mother in law", "Brother/Sister in law", "Son in law/Daughter in law", "Step father/Step mother", "Step brother/Step sister",
  "Step child/Half brother/Half sister", "Legal guardian", "None of the above applies to me."
];
const SALARY = ["Select One", "less than $25,000/year", "$25,000-$34,999", "$35,000-$44,999", "$45,000-$54,999"];

const authorization = () => questionPause(NOTICE, "q1-authorization", {
  question: `The remembered answer is "Yes", which is not among the options for "${NOTICE}". How should it be answered?`,
  options: SPONSORSHIP_ONLY, suggestedKey: "authorized_to_work", suggestedScope: "country:US"
});
const confidentiality = () => questionPause(CONFIDENTIALITY, "q2-confidentiality");
const subsidiaries = () => questionPause(SUBSIDIARIES, "q3-subsidiaries");
const temporary = () => questionPause(TEMPORARY, "q4-temporary");
const relatives = () => questionPause(RELATIVES_LABEL, "q5-relatives", { fieldKind: "checkbox", multiple: true, fullLabel: RELATIVES_FULL, options: RELATIVES });
const salary = () => questionPause("What are your salary requirements for this position?", "q6-salary", {
  options: SALARY, suggestedKey: "salary_expectation", suggestedScope: "global", heldByRule: true
});
const page = () => [authorization(), confidentiality(), subsidiaries(), temporary(), relatives(), salary()];

describe("the stop re-check answers the arkbluecross-shaped application questions from saved answers (Track 180)", () => {
  it("lists the four matches without writing on a dry run and answers them with apply; confidentiality and salary stay open", async () => {
    const ws = workspace();
    const held = await heldRun(ws, page());

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId }) => fieldId).sort()).toEqual(["q1-authorization", "q3-subsidiaries", "q4-temporary", "q5-relatives"]);
    expect(runRows(ws)).toEqual(before);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses.map(({ fieldId, status, answer }) => [fieldId, status, answer])).toEqual([
      ["q1-authorization", "answered", "I do not need any sponsorship"],
      ["q2-confidentiality", "open", null],
      ["q3-subsidiaries", "answered", "No"],
      ["q4-temporary", "answered", "No"],
      ["q5-relatives", "answered", "None of the above applies to me."],
      ["q6-salary", "open", null]
    ]);
    ws.database.close();
  });
});

describe("stops a saved answer does not settle stay open (Track 180)", () => {
  it("leaves the sponsorship-only authorization list open without a saved sponsorship answer", async () => {
    const ws = workspace({ sponsorship: false });
    const held = await heldRun(ws, [authorization()]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("leaves the relatives list open when a saved Yes names this company", async () => {
    const ws = workspace({ relativesHereYes: true });
    const held = await heldRun(ws, [relatives()]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("leaves the previous-employment questions open off a Workday site (no tenant names the employer)", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [subsidiaries(), temporary()], LEVER_URL);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses.map(({ status, answer }) => [status, answer])).toEqual([["open", null], ["open", null]]);
    ws.database.close();
  });
});
