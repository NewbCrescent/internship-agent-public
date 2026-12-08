import { describe, expect, it } from "vitest";

import {
  factOption,
  highestEducationEnrolledInstruction,
  highestEducationOption,
  isHighestEducationCompletedQuestion
} from "@internship-agent/domain";

/**
 * (Track 205) A highest-education label that tells a current student to select the highest degree received, and the option
 * rule it decides. Shapes modelled on stored pause labels and options captured 2026-12-08; every name here is fictional and no
 * saved value of a real profile appears.
 */

const COOPER_LABEL = "What is the highest degree or level of education you have completed? If currently enrolled, please select the highest degree received.";
const CENSUS_LABEL = "What is the highest degree or level of school you have completed? If currently enrolled, mark the previous grade or highest degree received.";
const COOPER_OPTIONS = [
  "Select One",
  "None completed",
  "Primary to 8th grade",
  "Some high school, no diploma",
  "High school graduate, diploma, or equivalent (GED)",
  "Some college credit, no degree",
  "Trade/technical/vocational training",
  "Associate degree",
  "Bachelor's degree",
  "Master's degree",
  "Professional degree",
  "Doctorate degree"
];
const OBTAINED_LABEL = "What is the highest level of education you have obtained?";
const OBTAINED_OPTIONS = ["Select One", "Less than High School", "High School diploma or equivalent", "Some College, no degree", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral (JD, MD, PhD)"];
const MEALS_LABEL = "What is your highest level of education completed?";
const MEALS = ["Select...", "Some High School", "High School Diploma/GED", "Some College", "Associate Degree", "Bachelor Degree", "Post Graduate Degree"];
const LAB = ["No formal education completed", "High School Diploma / GED", "Technical Certificate and/or Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral Degree"];
const GED_OPTION = "High school graduate, diploma, or equivalent (GED)";

describe("(Track 205) a highest-education question with a current-student instruction", () => {
  it("maps wordings whose instruction tells a current student to select the highest degree received", () => {
    expect(isHighestEducationCompletedQuestion(COOPER_LABEL)).toBe(true);
    expect(isHighestEducationCompletedQuestion(CENSUS_LABEL)).toBe(true);
    expect(isHighestEducationCompletedQuestion("What is your highest level of education? If you are currently enrolled, please select the highest degree you have received.")).toBe(true);
    expect(isHighestEducationCompletedQuestion(OBTAINED_LABEL)).toBe(true);
  });

  it("still refuses a degree pursued, in progress, or held later", () => {
    expect(isHighestEducationCompletedQuestion("What is the highest degree you are pursuing? If currently enrolled, select the highest degree received.")).toBe(false);
    expect(isHighestEducationCompletedQuestion("What is your highest level of education? If currently enrolled, select the degree you are pursuing.")).toBe(false);
    expect(isHighestEducationCompletedQuestion("What is the highest level of education you are currently enrolled in?")).toBe(false);
    expect(isHighestEducationCompletedQuestion("What is the highest level of education you will have completed by the start of the internship? If currently enrolled, select the highest degree received.")).toBe(false);
    expect(isHighestEducationCompletedQuestion("What is your highest level of education?")).toBe(false);
  });

  it("reads the instruction itself only where the label gives it", () => {
    expect(highestEducationEnrolledInstruction(COOPER_LABEL)).toBe(true);
    expect(highestEducationEnrolledInstruction(CENSUS_LABEL)).toBe(true);
    expect(highestEducationEnrolledInstruction(OBTAINED_LABEL)).toBe(false);
    expect(highestEducationEnrolledInstruction(MEALS_LABEL)).toBe(false);
    expect(highestEducationEnrolledInstruction("If currently enrolled, select the degree you are pursuing.")).toBe(false);
  });
});

describe("(Track 205) the option rule a current-student instruction decides", () => {
  it("chooses the one high-school diploma option when the label instructs and the candidate saved full-time enrollment", () => {
    expect(highestEducationOption("High School Diploma", COOPER_OPTIONS, true, { question: COOPER_LABEL, enrolled: true })).toBe(GED_OPTION);
  });

  it("holds without enrollment, without graduation ahead, for another level, or without the label's rule", () => {
    expect(highestEducationOption("High School Diploma", COOPER_OPTIONS, true, { question: COOPER_LABEL, enrolled: false })).toBeNull();
    expect(highestEducationOption("High School Diploma", COOPER_OPTIONS, true, { question: COOPER_LABEL })).toBeNull();
    expect(highestEducationOption("High School Diploma", COOPER_OPTIONS, false, { question: COOPER_LABEL, enrolled: true })).toBeNull();
    expect(highestEducationOption("Bachelor's Degree", COOPER_OPTIONS, true, { question: COOPER_LABEL, enrolled: true })).toBeNull();
    expect(highestEducationOption("High School Diploma", COOPER_OPTIONS, true)).toBeNull();
    expect(highestEducationOption("High School Diploma", OBTAINED_OPTIONS, true, { question: OBTAINED_LABEL, enrolled: true })).toBeNull();
    expect(highestEducationOption("High School Diploma", MEALS, true, { question: MEALS_LABEL, enrolled: true })).toBeNull();
  });

  it("holds when two high-school diploma options both fit", () => {
    const options = ["High school diploma", "High school equivalency (GED)", "Some college credit, no degree", "Bachelor's degree"];
    expect(highestEducationOption("High School Diploma", options, true, { question: COOPER_LABEL, enrolled: true })).toBeNull();
  });

  it("returns the option through factOption with a reason that never names the level", () => {
    const picked = factOption("highest_education_completed", "High School Diploma", COOPER_OPTIONS, { nearPosting: false, graduationAhead: true, question: COOPER_LABEL, enrolled: true });
    expect(picked?.option).toBe(GED_OPTION);
    expect(picked?.reason.toLocaleLowerCase("en-US")).not.toContain("high school diploma");
    expect(factOption("highest_education_completed", "High School Diploma", COOPER_OPTIONS, { nearPosting: false, graduationAhead: true, question: COOPER_LABEL })).toBeNull();
  });

  it("keeps the Track 141 rule for a list with no partial-college option", () => {
    expect(highestEducationOption("High School Diploma", LAB, true)).toBe("High School Diploma / GED");
    expect(highestEducationOption("High School Diploma", LAB, true, { question: MEALS_LABEL, enrolled: true })).toBe("High School Diploma / GED");
  });
});
