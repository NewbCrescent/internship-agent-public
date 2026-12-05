import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { answerCandidateQuestion, editResumeEntry, resolveCandidateQuestion } from "@internship-agent/agent";
import { planAutofill, type FieldResolution } from "@internship-agent/browser";
import {
  createDatabase,
  createResumeEntry,
  listResumeEntries,
  LOCAL_CANDIDATE_ID,
  saveCandidateFact,
  seedDevelopmentData,
  setResumeEntryInWorkHistory
} from "@internship-agent/db";
import {
  planApplicationHistory,
  scopeKey,
  type BrowserField,
  type FactScope,
  type QuestionContext,
  type QuestionResolution
} from "@internship-agent/domain";

/**
 * (Track 169) The candidate's 2026-12-05 decisions against a disposable workspace (fictional data only): a saved
 * current employer answers current employment, employer, and title from its one approved current experience entry
 * (which stays out of the work history); summer class standing from the application's graduation date and the
 * posting's stated term; relationships with the company and outside activities while employed; and relatives in
 * government under the broad and narrow readings.
 */

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

type Database = ReturnType<typeof createDatabase>;
const GLOBAL: FactScope = { kind: "global" };
const CHANNEL: FactScope = { kind: "application_channel", channel: "handshake_internal" };
const SUMMER_2027 = { postingTerm: { season: "summer" as const, year: 2027 } };

function workspace(): Database {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-track169-"));
  temporaryDirectories.push(directory);
  const database = createDatabase(join(directory, "test.sqlite"));
  seedDevelopmentData(database);
  return database;
}

const save = (database: Database, key: Parameters<typeof saveCandidateFact>[1]["key"], value: boolean | string, scope: FactScope = GLOBAL) =>
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "profile", question: "Fixture candidate statement." }, confidence: 1, rememberedAt: new Date().toISOString()
  });

const factCount = (database: Database) => (database.prepare("SELECT COUNT(*) AS count FROM candidate_facts").get() as { count: number }).count;

function job(database: Database, company: string, role: string, options: { current?: boolean; inWorkHistory?: boolean; reviewStatus?: "APPROVED" | "PENDING" } = {}) {
  const created = createResumeEntry(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    section: "experience",
    content: {
      title: company, role, linkLabel: null, linkUrl: null, location: null, dateText: null, bullets: [],
      startMonth: options.current ? "2026-05" : "2025-06", endMonth: options.current ? null : "2025-08", isCurrent: options.current ?? false
    },
    source: { kind: "user" },
    reviewStatus: options.reviewStatus ?? "APPROVED"
  });
  if (options.inWorkHistory) setResumeEntryInWorkHistory(database, created.id, LOCAL_CANDIDATE_ID, true);
  return created;
}

function employedWorkspace(): { database: Database; currentId: string } {
  const database = workspace();
  const current = job(database, "Fixture Labs", "Founding Software Engineer", { current: true });
  job(database, "Fixture Analytics", "Fixture Intern", { inWorkHistory: true });
  save(database, "work_history_complete", true);
  return { database, currentId: current.id };
}

function asFieldResolution(resolution: QuestionResolution): FieldResolution {
  if (resolution.status !== "RESOLVED") throw new Error(`Expected RESOLVED, got ${resolution.status}`);
  return { status: "RESOLVED", key: resolution.fact.key, scope: scopeKey(resolution.fact.scope), display: resolution.displayAnswer, value: resolution.fact.value };
}

function plan(fields: BrowserField[], resolutions: Map<string, FieldResolution>) {
  const planned = planAutofill({ url: "https://boards.greenhouse.io/example/jobs/1", title: "Apply", fields }, {
    profile: {}, resolutions, packageAnswers: [], variantId: null
  });
  return (id: string) => planned.decisions.find((entry) => entry.fieldId === id);
}

describe("current employment from a saved current employer (Track 169)", () => {
  const EMPLOYED = "Are you currently employed?";

  it("holds or stays unmapped without a saved current employer", async () => {
    const { database } = employedWorkspace();
    expect(await resolveCandidateQuestion(EMPLOYED, {}, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    expect(await resolveCandidateQuestion("Current company", {}, { database })).toMatchObject({ status: "UNMAPPED" });
    database.close();
  });

  it("answers employed, employer, and title from the one approved current entry", async () => {
    const { database, currentId } = employedWorkspace();
    save(database, "current_employer", "Fixture Labs");
    expect(await resolveCandidateQuestion(EMPLOYED, {}, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    for (const question of ["Current company", "Current or previous employer"]) {
      expect(await resolveCandidateQuestion(question, { fieldKind: "text" }, { database }), question).toMatchObject({ status: "RESOLVED", displayAnswer: "Fixture Labs" });
    }
    expect(await resolveCandidateQuestion("What is your current or previous job title?", { fieldKind: "text" }, { database }))
      .toMatchObject({ status: "RESOLVED", displayAnswer: "Founding Software Engineer", mapping: { key: "current_job_title" } });
    // The title follows the entry's role.
    const entry = listResumeEntries(database, LOCAL_CANDIDATE_ID).find((item) => item.id === currentId)!;
    editResumeEntry(currentId, { ...entry.current, role: "Fixture Staff Engineer" }, { database });
    expect(await resolveCandidateQuestion("Current job title", { fieldKind: "text" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Fixture Staff Engineer" });
    expect(() => save(database, "current_job_title", "Fixture Title")).toThrow();
    database.close();
  });

  it("holds all three when the entry ended or waits for approval", async () => {
    for (const options of [{ current: false }, { current: true, reviewStatus: "PENDING" as const }]) {
      const database = workspace();
      job(database, "Fixture Labs", "Founding Software Engineer", options);
      save(database, "work_history_complete", true);
      save(database, "current_employer", "Fixture Labs");
      for (const question of [EMPLOYED, "Current company", "Current job title"]) {
        expect(await resolveCandidateQuestion(question, { fieldKind: "text" }, { database }), question).toMatchObject({ status: "NEEDS_INPUT" });
      }
      database.close();
    }
  });

  it("keeps past-employment rules and the work history unchanged", async () => {
    const { database } = employedWorkspace();
    save(database, "current_employer", "Fixture Labs");
    expect(await resolveCandidateQuestion("Have you ever worked for Fixture Labs?", { companyName: "Fixture Labs", postingCountryCode: "US" }, { database }))
      .toMatchObject({ status: "NEEDS_INPUT" });
    expect(await resolveCandidateQuestion("Have you ever worked for Northwind Rockets?", { companyName: "Northwind Rockets", postingCountryCode: "US" }, { database }))
      .toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    const work = planApplicationHistory({ entries: listResumeEntries(database, LOCAL_CANDIDATE_ID), candidate: null, graduationDate: null }).work;
    expect(work.map((row) => row.company)).not.toContain("Fixture Labs");
    database.close();
  });
});

describe("summer class standing (Track 169)", () => {
  const COMPLETED = "Will you have completed your junior year by the start of the internship?";
  const STANDING = "What will your class standing be at the start of the internship?";

  it("answers from the global and channel graduation dates", async () => {
    const database = workspace();
    save(database, "graduation_date", "2028-05-15");
    save(database, "graduation_date", "2029-05-15", CHANNEL);
    const channel = { ...SUMMER_2027, applicationChannel: "handshake_internal" as const };
    expect(await resolveCandidateQuestion(COMPLETED, SUMMER_2027, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    expect(await resolveCandidateQuestion(COMPLETED, channel, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    expect(await resolveCandidateQuestion(STANDING, { ...SUMMER_2027, fieldKind: "select" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Senior" });
    expect(await resolveCandidateQuestion(STANDING, { ...channel, fieldKind: "select" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Junior" });
    expect(await resolveCandidateQuestion(COMPLETED, {}, { database })).toMatchObject({ status: "UNMAPPED" });
    const before = factCount(database);
    expect(await answerCandidateQuestion({ question: COMPLETED, answer: "Yes", remember: true, context: SUMMER_2027 }, { database })).toMatchObject({ status: "ANSWERED_ONCE" });
    expect(factCount(database)).toBe(before);
    database.close();
  });

  it("falls back to the profile's graduation date and holds a channel run without its own date", async () => {
    const database = workspace();
    // The seeded profile graduates 2027-05-15: graduated by summer 2027, so the rule does not place the candidate.
    expect(await resolveCandidateQuestion(COMPLETED, SUMMER_2027, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    expect(await resolveCandidateQuestion(COMPLETED, { postingTerm: { season: "summer", year: 2026 } }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    expect(await resolveCandidateQuestion(COMPLETED, { ...SUMMER_2027, applicationChannel: "handshake_internal" }, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    database.close();
  });

  it("chooses the offered standing", async () => {
    const database = workspace();
    save(database, "graduation_date", "2028-05-15");
    const fields: BrowserField[] = [
      { id: "plain", label: STANDING, kind: "select", required: true, options: ["Freshman", "Sophomore", "Junior", "Senior"] },
      { id: "rising", label: STANDING, kind: "select", required: true, options: ["Rising Junior", "Rising Senior"] }
    ];
    const resolutions = new Map<string, FieldResolution>();
    for (const field of fields) resolutions.set(field.id, asFieldResolution(await resolveCandidateQuestion(field.label, { ...SUMMER_2027, fieldKind: field.kind }, { database })));
    const decision = plan(fields, resolutions);
    expect(decision("plain")).toMatchObject({ action: "choose", value: "Senior" });
    expect(decision("rising")).toMatchObject({ action: "choose", value: "Rising Senior" });
    database.close();
  });
});

describe("relationships and outside activities (Track 169)", () => {
  const RELATIONSHIP = "Are you involved in any active or potential relationships with Fixture Capital?";
  const LIST = "Please list any business relationships you have with this company";
  const OUTSIDE = "Are you currently or do you expect to be engaged in any other outside business activities or employment once employed by Fixture Capital?";
  const capital: QuestionContext = { companyName: "Fixture Capital" };

  it("answers the saved No, and None for a list wording", async () => {
    const database = workspace();
    expect(await resolveCandidateQuestion(RELATIONSHIP, capital, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    save(database, "relationships_with_employer", false);
    save(database, "outside_activities_during_employment", false);
    expect(await resolveCandidateQuestion(RELATIONSHIP, capital, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    expect(await resolveCandidateQuestion(LIST, { ...capital, fieldKind: "textarea" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "None" });
    expect(await resolveCandidateQuestion(OUTSIDE, capital, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    expect(await resolveCandidateQuestion("Please describe outside activities you will continue once employed", { ...capital, fieldKind: "textarea" }, { database }))
      .toMatchObject({ status: "RESOLVED", displayAnswer: "None" });
    const present = await resolveCandidateQuestion("Are you currently engaged in any outside business activities?", capital, { database });
    expect(present.status === "RESOLVED" && present.fact.key === "outside_activities_during_employment").toBe(false);
    database.close();
  });

  it("lets a company-scoped Yes win at that company only", async () => {
    const database = workspace();
    save(database, "relationships_with_employer", false);
    save(database, "relationships_with_employer", true, { kind: "company", name: "Fixture Bank" });
    const bank = { companyName: "Fixture Bank" };
    expect(await resolveCandidateQuestion("Are you involved in any active or potential relationships with Fixture Bank?", bank, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    expect(await resolveCandidateQuestion(LIST, { ...bank, fieldKind: "textarea" }, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    expect(await resolveCandidateQuestion(RELATIONSHIP, capital, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    const relatives = await resolveCandidateQuestion("Do you have any relatives who work at Fixture Capital?", capital, { database });
    expect(relatives).toMatchObject({ mapping: { key: "relatives_at_company" } });
    database.close();
  });

  it("fills a text box with the No or None answer", async () => {
    const database = workspace();
    save(database, "relationships_with_employer", false);
    const fields: BrowserField[] = [
      { id: "rel", label: RELATIONSHIP, kind: "textarea", required: true },
      { id: "list", label: LIST, kind: "textarea", required: true }
    ];
    const resolutions = new Map<string, FieldResolution>();
    for (const field of fields) resolutions.set(field.id, asFieldResolution(await resolveCandidateQuestion(field.label, { ...capital, fieldKind: field.kind }, { database })));
    const decision = plan(fields, resolutions);
    expect(decision("rel")).toMatchObject({ action: "fill", value: "No" });
    expect(decision("list")).toMatchObject({ action: "fill", value: "None" });
    database.close();
  });
});

describe("relatives in government (Track 169)", () => {
  // fixture: modelled from captured 2026-12-05 text (Coinbase's option text and definition; Tallgrass's non-US official question).
  const COINBASE = "Are you a relative of a current government official or of someone who was a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?";
  const COINBASE_OPTIONS = ["No, I am not a relative of a government official.", "Yes, I am a relative of a current Government Official", "Yes, I am a relative of a former Government Official"];
  const TALLGRASS = "8. Are you a relative of a \"non-US government official\"? See Disclosure of Non-U.S. Government Official Status and Relationships for definitions.";

  it("answers the broad and narrow readings from their own facts", async () => {
    const database = workspace();
    save(database, "relative_government_employee", true);
    save(database, "relative_government_official", false);
    expect(await resolveCandidateQuestion(COINBASE, { fieldKind: "radio" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    expect(await resolveCandidateQuestion(TALLGRASS, { fieldKind: "select" }, { database })).toMatchObject({ status: "RESOLVED", displayAnswer: "No" });
    expect(await resolveCandidateQuestion("Is your spouse a government employee?", { fieldKind: "radio" }, { database })).toMatchObject({ status: "NEEDS_INPUT" });
    expect(await resolveCandidateQuestion("Is any member of your immediate family a government official?", { fieldKind: "radio" }, { database })).toMatchObject({ status: "UNMAPPED" });

    const fields: BrowserField[] = [
      { id: "coinbase", label: COINBASE, kind: "radio", required: true, options: COINBASE_OPTIONS },
      { id: "tallgrass", label: TALLGRASS, kind: "select", required: true, options: ["Select One", "No", "Yes"] }
    ];
    const resolutions = new Map<string, FieldResolution>();
    for (const field of fields) resolutions.set(field.id, asFieldResolution(await resolveCandidateQuestion(field.label, { fieldKind: field.kind }, { database })));
    const decision = plan(fields, resolutions);
    expect(decision("coinbase")).toMatchObject({ action: "choose", value: "Yes, I am a relative of a current Government Official" });
    expect(decision("tallgrass")).toMatchObject({ action: "choose", value: "No" });
    database.close();
  });
});
