import { describe, expect, it } from "vitest";

import { educationCompletionOption, educationCompletionQuestion, factOption, HIGHEST_EDUCATION_LEVELS } from "@internship-agent/domain";

/**
 * (Track 216) Education-completion questions the saved highest level of education completed settles (fixture: captured
 * 2026-12-11, the stored pause labels and options of held runs, read read-only). Every level and date here is fictional.
 */

const YES_NO = ["Select One", "Yes", "No"];
const DEGREE_LIST = ["Select One", "Yes - Undergraduate", "Yes - Graduate", "No - Undergraduate in progress", "No - Graduate in progress"];
const AHEAD = { graduationAhead: true, degreeLevel: "bachelor" as const };

describe("(Track 216) education-completion questions: the question", () => {
  it.each([
    "Do you have a high school diploma or GED?",
    "Do you have a high school diploma or GED? *",
    "3. Do you have a high school diploma or equivalent?",
    "Do you hold a high school diploma/GED?",
    "Have you earned a high school diploma or its equivalent?",
    "Have you graduated from high school or obtained a GED?"
  ])("reads %s as a high-school question", (question) => {
    expect(educationCompletionQuestion(question)).toBe("high_school");
  });

  it.each([
    "Have you completed your undergraduate or graduate degree?",
    "Have you completed your bachelor's degree?",
    "Have you completed your undergraduate degree?"
  ])("reads %s as a degree-completed question", (question) => {
    expect(educationCompletionQuestion(question)).toBe("undergraduate_degree");
  });

  it.each([
    "Do you have a high school diploma?",
    "Have you graduated from high school?",
    "Do you have a high school diploma? If not, when will you complete it?",
    "What is your highest level of education completed?",
    "Are you currently pursuing an undergraduate degree?",
    "Have you completed your graduate degree?",
    "Does your parent have a high school diploma or GED?",
    `Do you have a high school diploma or GED? ${"Please answer carefully. ".repeat(10)}`
  ])("leaves %s alone", (question) => {
    expect(educationCompletionQuestion(question)).toBeNull();
  });
});

describe("(Track 216) education-completion questions: the option", () => {
  it("answers Yes to the high-school question from every saved level", () => {
    for (const level of HIGHEST_EDUCATION_LEVELS) {
      expect(educationCompletionOption("high_school", level, YES_NO, { graduationAhead: false, degreeLevel: null }), level).toBe("Yes");
    }
    expect(educationCompletionOption("high_school", "Some College", YES_NO, AHEAD)).toBeNull();
  });

  it("picks the undergraduate-in-progress option only with a high-school level, a bachelor's degree, and graduation ahead", () => {
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", DEGREE_LIST, AHEAD)).toBe("No - Undergraduate in progress");
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", DEGREE_LIST, { graduationAhead: false, degreeLevel: "bachelor" })).toBeNull();
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", DEGREE_LIST, { graduationAhead: true, degreeLevel: null })).toBeNull();
    expect(educationCompletionOption("undergraduate_degree", "Bachelor's Degree", DEGREE_LIST, AHEAD)).toBeNull();
    const twice = [...DEGREE_LIST, "No - Bachelor's currently enrolled"];
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", twice, AHEAD)).toBeNull();
  });

  it("answers No to a plain Yes/No degree question, and never picks a decline option", () => {
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", ["Yes", "No"], AHEAD)).toBe("No");
    expect(educationCompletionOption("undergraduate_degree", "High School Diploma", ["Yes", "No, decline to answer"], AHEAD)).toBeNull();
    expect(educationCompletionOption("high_school", "High School Diploma", ["Yes, prefer not to say", "No"], AHEAD)).toBeNull();
  });

  it("is read through factOption only for these questions", () => {
    expect(factOption("highest_education_completed", "High School Diploma", YES_NO, { nearPosting: false, question: "Do you have a high school diploma or GED?" }))
      .toMatchObject({ option: "Yes" });
    expect(factOption("highest_education_completed", "High School Diploma", DEGREE_LIST, {
      nearPosting: false, question: "Have you completed your undergraduate or graduate degree?", graduationAhead: true, degreeLevel: "bachelor"
    })).toMatchObject({ option: "No - Undergraduate in progress" });
    expect(factOption("highest_education_completed", "High School Diploma", DEGREE_LIST, {
      nearPosting: false, question: "Have you completed your undergraduate or graduate degree?", graduationAhead: false, degreeLevel: "bachelor"
    })).toBeNull();
    expect(factOption("highest_education_completed", "High School Diploma", YES_NO, { nearPosting: false, question: "Do you have a high school diploma?", graduationAhead: true })).toBeNull();
  });
});
