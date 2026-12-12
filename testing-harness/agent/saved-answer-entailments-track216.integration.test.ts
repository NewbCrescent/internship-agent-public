import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveCandidateQuestion } from "@internship-agent/agent";
import { createDatabase, LOCAL_CANDIDATE_ID, saveCandidateFact, seedDevelopmentData } from "@internship-agent/db";

/**
 * (Track 216) Held questions the saved non-solicitation, government employment, military service, and highest education
 * answers settle, resolved against a disposable SQLite database (fixture: captured 2026-12-11, the stored pause labels of
 * held runs, read read-only; company names, dates, and answers here are fictional). No browser, no network, no model.
 */

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

type Database = ReturnType<typeof createDatabase>;
type Key = Parameters<typeof saveCandidateFact>[1]["key"];

const save = (database: Database, key: Key, value: boolean | string) =>
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    key,
    scope: { kind: "global" },
    value,
    source: "user",
    sourceDetail: { kind: "profile", question: "Fixture standard answers." },
    confidence: 1,
    rememberedAt: new Date().toISOString()
  });

function workspace(overrides: Partial<Record<Key, boolean | string>> = {}): Database {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-track216-"));
  temporaryDirectories.push(directory);
  const database = createDatabase(join(directory, "test.sqlite"));
  seedDevelopmentData(database);
  const facts: Partial<Record<Key, boolean | string>> = {
    non_solicitation: true,
    non_solicitation_ends: "2099-08-31",
    non_compete: false,
    non_compete_or_non_solicitation: true,
    non_solicitation_restricts_this_job: false,
    government_employment_ever: false,
    military_service_ever: false,
    highest_education_completed: "High School Diploma",
    ...overrides
  };
  for (const [key, value] of Object.entries(facts)) save(database, key as Key, value!);
  return database;
}

const AGREEMENT_LISTS = [
  "Have you signed an agreement with a current/previous employer containing a provision relating to assignment of rights to inventions, confidentiality of information, non-competition or non-solicitation?",
  "Are you bound by a continuing confidentiality or patent agreement or any agreements that contain a restrictive covenant including a non Compete, Non-Solicitation or Non-Disclosure?",
  "Have you signed a confidentiality, non-competition, non-solicitation, invention or other restrictive agreement in favor of any other employer?",
  "Have you signed or accepted any agreement with a current or prior employer that includes restrictions on competition or solicitation, including, but not limited to, non-competition agreement, non-disclosure agreement, non-solicitation agreement, or are you otherwise subject to restrictions that may affect your ability to fulfill responsibilities of this Fixture role?",
  "Have you signed a Non-compete, Non-solicitation, Confidentiality or other agreement with a current or prior employer that has restrictive covenants? If yes, a copy will be requested during the interview process."
];
const COVERED_DOD = "Are you, or have you been in the last 2 years, a “Covered DoD official”?";
const EDUCATION_AGENCY = "Do you currently work or have you in the past 24 months worked for a local educational agency/school district or a state education agency?";
const CONTEXT = { companyName: "Fixture Co", fieldKind: "select" as const };

describe("(Track 216) saved answers settle these held questions", () => {
  it("answers each agreement list Yes from the saved, still-active non-solicitation agreement", async () => {
    const database = workspace();
    for (const question of AGREEMENT_LISTS) {
      expect(await resolveCandidateQuestion(question, CONTEXT, { database, today: "2031-01-15" }), question).toMatchObject({
        status: "RESOLVED", displayAnswer: "Yes", fact: { key: "non_solicitation" }
      });
    }
    database.close();
  });

  it("asks the candidate once the agreement has ended, or when no agreement is saved", async () => {
    const ended = workspace({ non_solicitation_ends: "2030-08-31" });
    const none = workspace({ non_solicitation: false });
    for (const question of AGREEMENT_LISTS) {
      expect(await resolveCandidateQuestion(question, CONTEXT, { database: ended, today: "2031-01-15" }), question).toMatchObject({ status: "NEEDS_INPUT" });
      expect(await resolveCandidateQuestion(question, CONTEXT, { database: none, today: "2031-01-15" }), question).toMatchObject({ status: "NEEDS_INPUT" });
    }
    ended.close();
    none.close();
  });

  it("answers a covered DoD official and education-agency employment No from both saved Nos", async () => {
    const database = workspace();
    for (const question of [COVERED_DOD, EDUCATION_AGENCY]) {
      expect(await resolveCandidateQuestion(question, CONTEXT, { database }), question).toMatchObject({
        status: "RESOLVED", displayAnswer: "No", fact: { key: "government_or_military_service_ever" }
      });
    }
    database.close();
  });

  it("asks the candidate when a saved Yes to military service covers more than the question", async () => {
    const database = workspace({ military_service_ever: true });
    for (const question of [COVERED_DOD, EDUCATION_AGENCY]) {
      expect(await resolveCandidateQuestion(question, CONTEXT, { database }), question).toMatchObject({ status: "NEEDS_INPUT" });
    }
    database.close();
  });

  it("resolves the high-school-diploma-or-GED question to the saved highest level", async () => {
    const database = workspace();
    expect(await resolveCandidateQuestion("Do you have a high school diploma or GED?", CONTEXT, { database })).toMatchObject({
      status: "RESOLVED", fact: { key: "highest_education_completed", value: "High School Diploma" }
    });
    database.close();
  });
});
