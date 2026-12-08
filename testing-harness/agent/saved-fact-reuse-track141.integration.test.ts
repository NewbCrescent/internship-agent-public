import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, getCurrentFact, listApplicationEvents, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, updateBrowserRun, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { answerRunPause, DeterministicQuestionMapper, recheckRunPauses, startBrowserRun } from "@internship-agent/agent";

import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 141 against disposable workspaces: board blockers a saved fact or the profile already settles. Wordings and
 * option lists modelled on stored pause labels and options (captured 2026-12-03, read-only); every name, place, phone
 * number, and date is fictional. No browser, no network, no model.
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

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value"> & Partial<SaveCandidateFactInput>) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-03T00:00:00.000Z", ...input
  });
}

/** A workspace whose posting is in Fixture City, U.S. (approvedJobId saves authorized_to_work US Yes and requires_sponsorship US No). */
function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  return { database, dataDir, jobId };
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Select One", "Yes", "No"], ...overrides
  };
}

async function heldRun(ws: Workspace, pauses: PauseRecord[], extra: Partial<BrowserRun> = {}): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000141/apply", {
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
    updatedAt: now,
    ...extra
  });
}

const runRows = (ws: Workspace) => ws.database.prepare("SELECT id, updated_at, pauses_json FROM browser_runs ORDER BY id").all();
const blockerFor = (ws: Workspace, label: RegExp) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.map(({ label: text, kind, category }) => ({ label: text, kind, category }))
  .filter((blocker) => label.test(blocker.label));

const EMPLOYER_SUPPORT = "Will you require employer support to obtain or maintain authorization to work in that country? e.g. (work permit)";
const ENTITLED = "Are you legally entitled to work in the country the job is located in ?";
const CURRENT_AUTHORIZATION = "Do you have current authorization to work in the United States?";
const HIGHEST_COMPLETED = "What is your highest level of education completed?";
const HIGHEST_SHARE = "Please share your highest level of education completed";
const HIGHEST_RECEIVED = "4. If hired by Fixture Corp, we will verify your most recent graduation date and the highest degree or diploma received. What is the highest level of education you've received?";
const LAB = ["No formal education completed", "High School Diploma / GED", "Technical Certificate and/or Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral Degree"];
const MEALS = ["Select...", "Some High School", "High School Diploma/GED", "Some College", "Associate Degree", "Bachelor Degree", "Post Graduate Degree"];
const TERMS = ["Sept - Dec 2029", "Jan - April 2030", "May - Aug 2030", "Sept - Dec 2030", "Other"];
const TIMEOUT = (label: string) => `The agent could not fill "${label}": the field did not respond in time. Answer it here, or fill it in the browser.`;
const PHONE = "+1 555 010 0141";

describe("(Track 141) the mapper reads these wordings", () => {
  const mapper = new DeterministicQuestionMapper();
  const us = { postingCountryCode: "US" };

  it("maps employer support for work authorization to sponsorship, and entitlement or current authorization to work authorization", async () => {
    expect(await mapper.map(EMPLOYER_SUPPORT, us)).toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
    expect(await mapper.map(ENTITLED, us)).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" } });
    expect(await mapper.map("Are you legally entitled to work in the UK?", us)).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "GB" } });
    expect(await mapper.map(CURRENT_AUTHORIZATION, us)).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" } });
  });

  it("leaves government authorization and clearance support alone", async () => {
    expect(await mapper.map("Do you have authorization to work on government contracts?", us)).not.toMatchObject({ key: "authorized_to_work" });
    expect(await mapper.map("Will you require employer support to obtain a security clearance?", us)).not.toMatchObject({ key: "requires_sponsorship" });
  });

  it("maps the highest level of education completed or received, never the degree pursued", async () => {
    for (const question of [HIGHEST_COMPLETED, HIGHEST_SHARE, HIGHEST_RECEIVED]) {
      expect(await mapper.map(question, us)).toMatchObject({ status: "MAPPED", key: "highest_education_completed", scope: { kind: "global" } });
    }
    expect(await mapper.map("What is the highest degree you are pursuing?", us)).not.toMatchObject({ key: "highest_education_completed" });
  });
});

// (Track 145) Oracle Candidate Experience's label, captured from a live pause on 2026-12-03 (read-only), and the label as clipped by the form's aria-label.
const USCIS_PETITION = "Will you now or at any time in the future be filing a petition or application for employment authorizations with USCIS that could require employer support? (This is sometimes called \"sponsorship\" for an employment-based visa status).";
const USCIS_PETITION_CLIPPED = "Will you now or at any time in the future be filing a petition or application for employment authorizations with USCIS that could require employer support? (Thi";

describe("(Track 145) a USCIS petition that could require employer support is a sponsorship question", () => {
  const mapper = new DeterministicQuestionMapper();

  it("maps the petition wording to United States sponsorship, with or without the posting's country", async () => {
    for (const context of [{}, { postingCountryCode: "US" }, { postingCountryCode: "CA" }]) {
      expect(await mapper.map(USCIS_PETITION, context)).toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
      expect(await mapper.map(USCIS_PETITION_CLIPPED, context)).toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
    }
    expect(await mapper.map(`How should "${USCIS_PETITION}" be answered?`)).toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
  });

  it("leaves a petition without employer support and clearance support alone", async () => {
    const us = { postingCountryCode: "US" };
    expect(await mapper.map("Have you ever filed a petition or application for employment authorization with USCIS?", us)).not.toMatchObject({ key: "requires_sponsorship" });
    expect(await mapper.map("Will you require employer support to obtain a security clearance?", us)).not.toMatchObject({ key: "requires_sponsorship" });
  });

  it("answers the stop from the saved United States sponsorship answer", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(USCIS_PETITION, "uscis", { fieldKind: "radio", options: ["Yes", "No"] })]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["uscis", "saved_fact"]]);
    await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "No", suggestedKey: "requires_sponsorship", suggestedScope: "country:US" });
    ws.database.close();
  });
});

describe("(Track 141) the stop re-check settles these stops from saved facts", () => {
  it("answers employer-support, entitlement, and current-authorization stops", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause(EMPLOYER_SUPPORT, "support"),
      questionPause(ENTITLED, "entitled"),
      questionPause(CURRENT_AUTHORIZATION, "current")
    ]);
    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["support", "saved_fact"], ["entitled", "saved_fact"], ["current", "saved_fact"]]);
    expect(runRows(ws)).toEqual(before);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: "No", suggestedKey: "requires_sponsorship", suggestedScope: "country:US" });
    expect(pauses[1]).toMatchObject({ status: "answered", answer: "Yes", suggestedKey: "authorized_to_work", suggestedScope: "country:US" });
    expect(pauses[2]).toMatchObject({ status: "answered", answer: "Yes", suggestedKey: "authorized_to_work", suggestedScope: "country:US" });
    ws.database.close();
  });

  it("answers Other on a graduation list whose every term leaves out the transcript graduation date", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "graduation_date", scope: { kind: "application_channel", channel: "handshake_internal" }, value: "2031-05-15" });
    const held = await heldRun(ws, [
      questionPause("When do you graduate?", "graduate", { options: TERMS, suggestedKey: "graduation_date", suggestedScope: "channel:handshake_internal", heldByRule: true })
    ], { applicationProfile: "transcript" });
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["graduate", "saved_fact"]]);
    await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "Other", suggestedKey: "graduation_date" });
    ws.database.close();
  });

  it("answers the one high-school diploma option from a saved highest education level and holds a list with Some College", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "graduation_date", scope: { kind: "global" }, value: "2032-05-15" });
    saveFact(ws.database, {
      key: "highest_education_completed", scope: { kind: "global" }, value: "High School Diploma",
      sourceDetail: { kind: "remembered_answer", question: HIGHEST_RECEIVED }
    });
    const held = await heldRun(ws, [
      questionPause(HIGHEST_COMPLETED, "lab", { fieldKind: "radio", options: LAB }),
      questionPause(HIGHEST_COMPLETED, "meals", { options: MEALS })
    ]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["lab", "saved_fact"]]);
    expect(dry.refreshed).toEqual([{ index: 1, label: HIGHEST_COMPLETED }]);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: "High School Diploma / GED", suggestedKey: "highest_education_completed", suggestedScope: "global" });
    expect(pauses[1]).toMatchObject({ status: "open", answer: null, suggestedKey: "highest_education_completed", suggestedScope: "global", heldByRule: true });
    expect(blockerFor(ws, /highest_education_completed/)).toEqual([]);
    expect(blockerFor(ws, /highest level of education completed/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    ws.database.close();
  });

  it("uses a typed highest-education answer that is not a saved level for this run only", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause(HIGHEST_COMPLETED, "typed", { fieldKind: "text", options: undefined, suggestedKey: "highest_education_completed", suggestedScope: "global" })
    ]);
    const result = await answerRunPause(held.id, "typed", "Some college coursework", true, { database: ws.database });
    expect(result.outcome).toMatchObject({ saved: false, reason: "not_a_fact_value" });
    expect(result.run.pauses[0]).toMatchObject({ status: "answered", answer: "Some college coursework" });
    expect(getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "highest_education_completed", { kind: "global" })).toBeNull();
    ws.database.close();
  });
});

describe("(Track 141) the stop re-check settles a timed-out fill from the profile", () => {
  it("answers a timed-out phone fill from the profile once, and skips other page failures and unanswered timeouts", async () => {
    const ws = workspace();
    ws.database.prepare("UPDATE candidates SET phone = ?").run(PHONE);
    const held = await heldRun(ws, [
      questionPause("Phone number", "phone", { fieldKind: "text", options: undefined, question: TIMEOUT("Phone number") }),
      questionPause("Phone number", "phone-refused", {
        fieldKind: "text", options: undefined,
        question: "The agent could not fill \"Phone number\": the page did not accept the value. Answer it here, or fill it in the browser."
      }),
      questionPause("Favorite color?", "color", { fieldKind: "text", options: undefined, question: TIMEOUT("Favorite color?") })
    ]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["phone", "profile_field"]]);
    expect(dry.skipped).toBe(2);
    expect(dry.left).toEqual([]);
    expect(dry.refreshed).toEqual([]);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: PHONE });
    expect(pauses[1]).toMatchObject({ status: "open" });
    expect(pauses[2]).toMatchObject({ status: "open", suggestedKey: null });
    const events = listApplicationEvents(ws.database, ws.jobId).map((event) => event.detail ?? "");
    const line = events.find((detail) => detail.startsWith("Answer to \"Phone number\""));
    expect(line).toContain("your profile's phone number");
    expect(events.join("\n")).not.toContain(PHONE);

    // The field timed out again after the re-check settled it once: it stays with the candidate.
    updateBrowserRun(ws.database, held.id, { pauses: [questionPause("Phone number", "phone", { fieldKind: "text", options: undefined, question: TIMEOUT("Phone number") })] });
    const again = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(again.matches).toEqual([]);
    expect(again.skipped).toBe(1);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open" });
    ws.database.close();
  });
});

// (Track 205) A label telling a current student to select the highest degree received, modelled on a stored pause captured
// 2026-12-08 (read-only); every name and date is fictional.
const COOPER_LABEL = "What is the highest degree or level of education you have completed? If currently enrolled, please select the highest degree received.";
const CENSUS_LABEL = "What is the highest degree or level of school you have completed? If currently enrolled, mark the previous grade or highest degree received.";
const COOPER_OPTIONS = [
  "Select One", "None completed", "Primary to 8th grade", "Some high school, no diploma", "High school graduate, diploma, or equivalent (GED)",
  "Some college credit, no degree", "Trade/technical/vocational training", "Associate degree", "Bachelor's degree", "Master's degree",
  "Professional degree", "Doctorate degree"
];
const OBTAINED_LABEL = "What is the highest level of education you have obtained?";
const OBTAINED_OPTIONS = ["Select One", "Less than High School", "High School diploma or equivalent", "Some College, no degree", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral (JD, MD, PhD)"];

function saveEducationFacts(database: DatabaseSync, enrolledFullTime: boolean) {
  saveFact(database, { key: "graduation_date", scope: { kind: "global" }, value: "2032-05-15" });
  saveFact(database, {
    key: "highest_education_completed", scope: { kind: "global" }, value: "High School Diploma",
    sourceDetail: { kind: "remembered_answer", question: HIGHEST_RECEIVED }
  });
  saveFact(database, { key: "enrolled_full_time", scope: { kind: "global" }, value: enrolledFullTime, reusePolicy: "auto" });
}

describe("(Track 205) a highest-education label telling a current student to select the highest degree received", () => {
  const mapper = new DeterministicQuestionMapper();
  const us = { postingCountryCode: "US" };

  it("maps the instruction wordings to highest_education_completed, never a degree pursued", async () => {
    for (const question of [COOPER_LABEL, CENSUS_LABEL]) {
      expect(await mapper.map(question, us)).toMatchObject({ status: "MAPPED", key: "highest_education_completed", scope: { kind: "global" } });
    }
    expect(await mapper.map("What is the highest degree you are pursuing? If currently enrolled, select the highest degree received.", us)).not.toMatchObject({ key: "highest_education_completed" });
  });

  it("answers the high-school diploma option when the candidate saved full-time enrollment, and holds a label that states no rule", async () => {
    const ws = workspace();
    saveEducationFacts(ws.database, true);
    const held = await heldRun(ws, [
      questionPause(COOPER_LABEL, "cooper", { options: COOPER_OPTIONS }),
      questionPause(OBTAINED_LABEL, "obtained", { options: OBTAINED_OPTIONS })
    ]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["cooper", "saved_fact"]]);
    expect(dry.refreshed).toEqual([{ index: 1, label: OBTAINED_LABEL }]);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: "High school graduate, diploma, or equivalent (GED)", suggestedKey: "highest_education_completed", suggestedScope: "global" });
    expect(pauses[1]).toMatchObject({ status: "open", answer: null, suggestedKey: "highest_education_completed", heldByRule: true });
    ws.database.close();
  });

  it("holds the instruction label by rule when the candidate saved No to full-time enrollment", async () => {
    const ws = workspace();
    saveEducationFacts(ws.database, false);
    const held = await heldRun(ws, [questionPause(COOPER_LABEL, "cooper", { options: COOPER_OPTIONS })]);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    expect(dry.refreshed).toEqual([{ index: 0, label: COOPER_LABEL }]);

    await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null, suggestedKey: "highest_education_completed", heldByRule: true });
    ws.database.close();
  });
});
