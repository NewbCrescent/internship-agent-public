import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getBrowserRun,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  saveApplicationPackage,
  saveBrowserRun,
  saveCandidateFact,
  saveQuestionAnswer
} from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { recheckRunPauses } from "@internship-agent/agent";

import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace } from "./application-record-fixture";

/**
 * Track 226 against disposable workspaces (2026-12-12), with fictional held runs, companies, and values only. The global
 * fetch throws, so nothing reaches the network, and no model is configured.
 * - A held government-official question about the candidate alone (Coinbase <run id>'s wording) takes the candidate's saved
 *   answer to that exact wording when it is one offered option; an unoffered answer, a spouse wording, and a clipped label
 *   never do.
 * - An office-location choice worded "select the best option below" after "work in our office" (Tinder <run id>) and a
 *   graduation question naming a degree whose field the site left blank (PatientPoint <run id>) are refreshed as held by rule.
 * fixture: captured 2026-12-12 (stored pause labels and options read read-only; the values here are fictional).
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

function fixtureJob(ws: Workspace, company: string, countryCode: string | null = null): string {
  const unique = randomUUID().slice(0, 8);
  const raw = "Fixture City, United States";
  const { jobId } = persistNormalizedPosting(ws.database, {
    companyName: company, title: "Fixture Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://example.test/jobs/${unique}`, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `track226-${unique}`,
    normalizedText: "Fixture posting for Track 226.",
    locations: countryCode
      ? [{ raw, city: null, region: null, countryCode, workMode: "ONSITE", span: { start: 0, end: raw.length, excerpt: raw } }]
      : [],
    compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  return jobId;
}

function pause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

function heldRun(ws: Workspace, jobId: string, pauses: PauseRecord[], site: { atsKind: "greenhouse" | "lever"; url: string } = {
  atsKind: "greenhouse", url: "https://job-boards.greenhouse.io/fixture/jobs/2260001"
}): BrowserRun {
  const packageId = randomUUID();
  const updatedAt = new Date().toISOString();
  saveApplicationPackage(ws.database, { id: packageId, jobId, createdAt: updatedAt, summary: "Fixture", answers: [], bullets: [], claims: [] });
  return saveBrowserRun(ws.database, {
    id: randomUUID(), jobId, applicationUrl: site.url, status: "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: site.atsKind, atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((entry) => ({
      fieldId: entry.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: entry.question, key: entry.suggestedKey, scope: entry.suggestedScope, safeguard: entry.safeguard }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: updatedAt, updatedAt
  });
}

const saveAnswer = (ws: Workspace, question: string, answer: string) =>
  saveQuestionAnswer(ws.database, { candidateId: LOCAL_CANDIDATE_ID, question, answerKind: "option", answer, sourceRunId: null });

const OFFICIAL = "Are you a current government official or were you a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?";
const OFFICIAL_OPTIONS = ["No, I am not a current or former Government Official", "Yes, I am a current Government Official", "Yes, I am a former Government Official"];
const OFFICIAL_NO = OFFICIAL_OPTIONS[0]!;

describe("a held government question about the candidate alone takes the saved answer to its exact wording (Track 226)", () => {
  it("answers the Coinbase-like stop with the one offered option the saved answer names", async () => {
    const ws = workspace();
    saveAnswer(ws, OFFICIAL, OFFICIAL_NO);
    const run = heldRun(ws, fixtureJob(ws, "Fixture Exchange"), [pause(OFFICIAL, "question_2260001", { options: OFFICIAL_OPTIONS })]);

    const dry = await recheckRunPauses(ws.database, run.id, { apply: false });
    expect(dry.matches.map((match) => match.fieldId)).toEqual(["question_2260001"]);
    expect(dry.left).toEqual([]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");

    const applied = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(applied.matches.map((match) => match.fieldId)).toEqual(["question_2260001"]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({ status: "answered", answer: OFFICIAL_NO });
    ws.database.close();
  });

  it("never answers it when the saved answer is not one offered option", async () => {
    const ws = workspace();
    saveAnswer(ws, OFFICIAL, OFFICIAL_NO);
    const run = heldRun(ws, fixtureJob(ws, "Fixture Exchange"), [pause(OFFICIAL, "question_2260002")]);
    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches).toEqual([]);
    expect(result.left.map((entry) => entry.label)).toEqual([OFFICIAL]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    ws.database.close();
  });

  it("never answers a spouse wording from its own saved answer", async () => {
    const ws = workspace();
    const spouse = "Have you or your spouse been a government official in the last five years (e.g., employee of a government-controlled company)?";
    saveAnswer(ws, spouse, "No");
    const run = heldRun(ws, fixtureJob(ws, "Fixture Exchange"), [pause(spouse, "question_2260003")]);
    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches).toEqual([]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    ws.database.close();
  });

  it("never answers a clipped label from a saved answer under the clipped label", async () => {
    const ws = workspace();
    const whole = `${OFFICIAL} For this question, a government official also includes any officer or employee of a public international organization, any person acting in an official capacity for or on behalf of a government agency, and any official of a political party, as the fixture company's anti-corruption policy defines those terms.`;
    const clipped = `${whole.slice(0, 299)}…`;
    saveAnswer(ws, clipped, OFFICIAL_NO);
    const run = heldRun(ws, fixtureJob(ws, "Fixture Exchange"), [
      pause(clipped, "question_2260004", { options: OFFICIAL_OPTIONS, fullLabel: whole })
    ]);
    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches).toEqual([]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    ws.database.close();
  });
});

describe("two choices a saved fact does not settle are refreshed as held by rule (Track 226)", () => {
  it("refreshes an office-location choice worded \"select the best option below\"", async () => {
    const ws = workspace();
    // Fictional on-site and U.S.-wide relocation Yes answers, so the saved fact resolves (as on run <run id>) rather than waiting for input.
    for (const [key, scope] of [
      ["work_arrangement", { kind: "global" }],
      ["willing_to_relocate", { kind: "country", code: "US" }],
      ["willing_to_relocate_at_own_expense", { kind: "country", code: "US" }]
    ] as const) {
      saveCandidateFact(ws.database, {
        candidateId: LOCAL_CANDIDATE_ID, key, scope, value: true,
        source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-12T00:00:00.000Z"
      });
    }
    const office = "This internship is based in Fixture City or Fixture Harbor. Are you able to work in our office 3 days/week throughout the internship? Please select the best option below. (Please note that we will not provide relocation support or housing assistance, and ask that our interns reside in the office location for which they are applying.)";
    // The stored label is cut at 300 characters; the run kept the whole text (fullLabel), as on run <run id>.
    const label = `${office.slice(0, 299)}…`;
    const run = heldRun(ws, fixtureJob(ws, "Fixture Match Co", "US"), [
      pause(label, "cards[fixture][field0]", {
        fullLabel: office, fieldKind: "radio", options: ["Fixture City", "Prefer Fixture Town, Fixture State", "None of these"],
        suggestedKey: "willing_to_relocate_at_own_expense", suggestedScope: "country:US"
      })
    ], { atsKind: "lever", url: "https://jobs.lever.co/fixture/2260005/apply" });

    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches).toEqual([]);
    expect(result.refreshed.map((entry) => entry.label)).toEqual([label]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({
      status: "open", heldByRule: true, suggestedKey: "willing_to_relocate_at_own_expense", suggestedScope: "country:US"
    });
    ws.database.close();
  });

  it("refreshes a graduation question naming a degree whose field is blank", async () => {
    const ws = workspace();
    saveCandidateFact(ws.database, {
      candidateId: LOCAL_CANDIDATE_ID, key: "graduation_date", scope: { kind: "global" }, value: "2030-05-15",
      source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-12T00:00:00.000Z"
    });
    const blank = "Are you currently pursuing a bachelor’s or master’s degree in with an anticipated graduation date of June 2030 or earlier?";
    const run = heldRun(ws, fixtureJob(ws, "Fixture Health Co"), [
      pause(blank, "question_2260006", { suggestedKey: "graduation_date", suggestedScope: "global" })
    ]);

    const result = await recheckRunPauses(ws.database, run.id, { apply: true });
    expect(result.matches).toEqual([]);
    expect(result.refreshed.map((entry) => entry.label)).toEqual([blank]);
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({ status: "open", heldByRule: true, suggestedKey: "graduation_date" });
    ws.database.close();
  });
});
