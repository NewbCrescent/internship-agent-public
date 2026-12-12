import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper, judgeSpanDerivation } from "@internship-agent/agent";
import type { BrowserField, PauseRecord, QuestionMapping } from "@internship-agent/domain";

import { planPauseMemory } from "../../packages/agent/src/question-answers";
import { EVAL_AVAILABILITY, EVAL_BASIS, EVAL_TODAY } from "./span-eval-cases";

/**
 * (Track 236) A high-school, secondary-school, or GED graduation or completion date question is never graduation_date (the
 * candidate's college graduation date): the mapper holds it as AMBIGUOUS, so planPauseMemory uses its answer for this run only
 * and span answering refuses it, while college graduation-date wordings still map to graduation_date.
 * fixture: captured 2026-12-12 for the label and stored question of run <run id>'s pause (read-only); modelled for the other wordings.
 * No candidate detail is used.
 */

const mapper = new DeterministicQuestionMapper();
const isGraduationDate = (mapping: QuestionMapping) => mapping.status === "MAPPED" && mapping.key === "graduation_date";

const CAPTURED_LABEL = "Please provide your high school graduation date.";
const CAPTURED_QUESTION = "Only your high school's end year is saved; enter the date yourself. AI review: The candidate must provide their high school graduation date.";
const REQUESTED = [
  CAPTURED_LABEL,
  "When did you graduate from high school?",
  "Secondary school completion date",
  "GED date",
  "Year of high school graduation"
];
const HIGH_SCHOOL_DATES = [
  ...REQUESTED,
  "High school graduation date",
  "High School Graduation Year",
  "Date of high school graduation",
  "Month and year of high school graduation",
  "When did you receive your GED?",
  "High-school completion date",
  `How should "${CAPTURED_LABEL}" be answered?`,
  CAPTURED_QUESTION
];
const CONTEXTS = [{}, { applicationChannel: "handshake_internal" as const }];

describe("high-school graduation dates are never graduation_date (Track 236)", () => {
  it.each(HIGH_SCHOOL_DATES)("holds %s", async (question) => {
    for (const context of CONTEXTS) {
      const mapping = await mapper.map(question, context);
      expect(mapping.status, JSON.stringify(context)).toBe("AMBIGUOUS");
      expect(isGraduationDate(mapping), JSON.stringify(context)).toBe(false);
    }
  });

  it.each([
    "What is your expected graduation date?",
    "Graduation Date",
    "Expected graduation date",
    "When do you expect to graduate?",
    "What is your anticipated graduation year?",
    "College graduation date",
    "University graduation date (MM/YYYY)",
    "Post-secondary school graduation date"
  ])("still maps the college question %s to graduation_date", async (question) => {
    expect(await mapper.map(question, {})).toMatchObject({ status: "MAPPED", key: "graduation_date", scope: { kind: "global" } });
  });

  it("keeps the Handshake channel scope on a college graduation date", async () => {
    expect(await mapper.map("What is your expected graduation date?", { applicationChannel: "handshake_internal" }))
      .toMatchObject({ status: "MAPPED", key: "graduation_date", scope: { kind: "application_channel", channel: "handshake_internal" } });
  });

  it("leaves the diploma-or-GED and highest-education questions on highest_education_completed", async () => {
    for (const question of [
      "Do you have a high school diploma or GED?",
      "Have you graduated from high school or obtained a GED?",
      "What is your highest level of education completed?"
    ]) {
      expect(await mapper.map(question, {}), question).toMatchObject({ status: "MAPPED", key: "highest_education_completed" });
    }
    expect(isGraduationDate(await mapper.map("Did you graduate from high school?", {}))).toBe(false);
  });
});

describe("a high-school graduation date pause is used for this run only (Track 236)", () => {
  const pause = (question: string): PauseRecord => ({
    fieldId: "question_fixture",
    label: CAPTURED_LABEL,
    question,
    suggestedKey: null,
    suggestedScope: null,
    safeguard: false,
    sensitive: false,
    upload: false,
    status: "open",
    answer: null,
    draft: null,
    fieldKind: "text"
  });

  it.each([CAPTURED_QUESTION, `How should "${CAPTURED_LABEL}" be answered?`])("never saves %s under graduation_date", async (question) => {
    expect(await planPauseMemory(pause(question), { companyName: "Fixture Labs", context: {} })).toEqual({ path: "once", reason: "ambiguous" });
  });
});

describe("span answering refuses a high-school graduation date (Track 236)", () => {
  it.each(REQUESTED)("refuses %s from the college graduation date", async (label) => {
    const field: BrowserField = { id: "hs", label, kind: "text", required: true };
    const judged = await judgeSpanDerivation({
      field, review: { answer: "2029-05-15", option: null, citations: ["b4"] }, sent: EVAL_BASIS,
      context: { companyName: "Fixture Labs", postingCountryCode: "US" },
      availability: EVAL_AVAILABILITY, today: EVAL_TODAY, mapper, revoked: false, spanEnabled: true
    });
    expect(judged.ok).toBe(false);
  });
});
