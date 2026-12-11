import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { answerCandidateQuestion, resolveCandidateQuestion } from "@internship-agent/agent";
import { planAutofill, type FieldResolution } from "@internship-agent/browser";
import { createDatabase, LOCAL_CANDIDATE_ID, saveCandidateFact, seedDevelopmentData } from "@internship-agent/db";
import { scopeKey, type BrowserField, type FactScope, type QuestionContext, type QuestionResolution } from "@internship-agent/domain";

/**
 * (Track 208) Graduation within the posting's stated window and availability for its stated internship dates, against
 * a disposable workspace (fictional data only; the seeded profile is a B.S. graduating 2027-05-15). Only a Yes is ever
 * answered: a No comparison, a missing fact, or missing posting dates hold, and an answer is used once.
 */

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

type Database = ReturnType<typeof createDatabase>;
const GLOBAL: FactScope = { kind: "global" };
const CHANNEL: FactScope = { kind: "application_channel", channel: "handshake_internal" };
const TODAY = "2026-12-08";
const Q1 = "Are you available to work for the full duration of the internship (listed in the job posting)?";
const Q2 = "Are you expected to graduate with a Bachelor's or Master's degree within the eligibility dates specified in the job posting?";
const CONTEXT: QuestionContext = {
  postingGraduationWindow: { earliest: "2027-12", latest: "2029-05" },
  postingProgramDates: { start: "2027-05-25", end: "2027-07-30", weeks: 11 }
};

function workspace(): Database {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-track208-"));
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

const resolve = (database: Database, question: string, context: QuestionContext = CONTEXT) =>
  resolveCandidateQuestion(question, context, { database, today: TODAY });

function asFieldResolution(resolution: QuestionResolution): FieldResolution {
  if (resolution.status !== "RESOLVED") throw new Error(`Expected RESOLVED, got ${resolution.status}`);
  return { status: "RESOLVED", key: resolution.fact.key, scope: scopeKey(resolution.fact.scope), display: resolution.displayAnswer, value: resolution.fact.value };
}

function plan(fields: BrowserField[], resolutions: Map<string, FieldResolution>) {
  const planned = planAutofill({ url: "https://fixturebank.wd1.myworkdayjobs.com/en-US/Careers/job/1", title: "Apply", fields }, {
    profile: {}, resolutions, packageAnswers: [], variantId: null
  });
  return (id: string) => planned.decisions.find((entry) => entry.fieldId === id);
}

function expectHeld(resolution: QuestionResolution) {
  expect(resolution.status).toBe("NEEDS_INPUT");
  if (resolution.status === "NEEDS_INPUT") expect(resolution.reason).not.toMatch(/20\d\d/);
}

describe("graduation within the posting's stated window (Track 208)", () => {
  it("answers Yes from a global or channel graduation date inside the window", async () => {
    const database = workspace();
    save(database, "graduation_date", "2028-05-15");
    expect(await resolve(database, Q2)).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes", mapping: { key: "graduation_in_posting_window" } });
    const channel = { ...CONTEXT, applicationChannel: "handshake_internal" as const };
    expectHeld(await resolve(database, Q2, channel));
    save(database, "graduation_date", "2029-05-10", CHANNEL);
    expect(await resolve(database, Q2, channel)).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes" });
    database.close();
  });

  it("holds a date outside the window, no stated window, a degree level the profile lacks, or the profile's past date", async () => {
    const database = workspace();
    // The seeded profile graduates 2027-05-15, before the window.
    expectHeld(await resolve(database, Q2));
    save(database, "graduation_date", "2029-12-15");
    expectHeld(await resolve(database, Q2));
    save(database, "graduation_date", "2028-05-15");
    expectHeld(await resolve(database, Q2, { postingProgramDates: CONTEXT.postingProgramDates! }));
    expectHeld(await resolve(database, "Are you expected to graduate with a Master's degree within the eligibility dates specified in the job posting?"));
    database.close();
  });
});

describe("availability for the posting's stated internship dates (Track 208)", () => {
  it("answers Yes only when the saved window covers the dates and the stated length", async () => {
    const database = workspace();
    expectHeld(await resolve(database, Q1));
    save(database, "available_start_date", "2027-05-17");
    save(database, "available_end_date", "2027-08-13");
    expect(await resolve(database, Q1)).toMatchObject({ status: "RESOLVED", displayAnswer: "Yes", mapping: { key: "available_for_posting_dates" } });
    expectHeld(await resolve(database, Q1, { postingGraduationWindow: CONTEXT.postingGraduationWindow! }));
    save(database, "available_end_date", "2027-08-06");
    expectHeld(await resolve(database, Q1));
    save(database, "available_end_date", "2027-08-13");
    save(database, "available_start_date", "2027-06-01");
    expectHeld(await resolve(database, Q1));
    database.close();
  });
});

describe("answers and planning (Track 208)", () => {
  it("uses an answer once and never saves the built keys", async () => {
    const database = workspace();
    const before = factCount(database);
    for (const question of [Q1, Q2]) {
      expect(await answerCandidateQuestion({ question, answer: "Yes", remember: true, context: CONTEXT }, { database }), question).toMatchObject({ status: "ANSWERED_ONCE" });
    }
    expect(factCount(database)).toBe(before);
    expect(() => save(database, "graduation_in_posting_window", true)).toThrow();
    expect(() => save(database, "available_for_posting_dates", true)).toThrow();
    database.close();
  });

  it("chooses Yes in a select with the built fact as its basis", async () => {
    const database = workspace();
    save(database, "graduation_date", "2028-05-15");
    save(database, "available_start_date", "2027-05-17");
    save(database, "available_end_date", "2027-08-13");
    const fields: BrowserField[] = [
      { id: "q1", label: Q1, kind: "select", required: true, options: ["Select One", "Yes", "No"] },
      { id: "q2", label: Q2, kind: "select", required: true, options: ["Select One", "Yes", "No"] }
    ];
    const resolutions = new Map<string, FieldResolution>();
    for (const field of fields) resolutions.set(field.id, asFieldResolution(await resolve(database, field.label, { ...CONTEXT, fieldKind: field.kind })));
    const decision = plan(fields, resolutions);
    expect(decision("q1")).toMatchObject({ action: "choose", value: "Yes", basis: { kind: "fact", key: "available_for_posting_dates" } });
    expect(decision("q2")).toMatchObject({ action: "choose", value: "Yes", basis: { kind: "fact", key: "graduation_in_posting_window" } });
    database.close();
  });
});
