import { describe, expect, it } from "vitest";
import type { Page } from "playwright-core";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, type EducationInputs, type FieldResolution } from "@internship-agent/browser";

import { settleWorkdayOptions } from "../../packages/browser/src/ats/workday-lists";

/**
 * (Track 141) A Workday list read before its options load shows only its prompt row, and the planner's rules for a saved
 * highest level of education completed and for a graduation list whose only fitting option is a bare "Other". Shapes
 * modelled on stored pause options captured 2026-12-03; every name, place, and date here is fictional.
 */

const fakePage = { waitForTimeout: async () => {} } as unknown as Page;

function scripted(reads: string[][]): () => Promise<string[]> {
  let index = 0;
  return async () => reads[Math.min(index++, reads.length - 1)]!;
}

describe("(Track 141) Workday lists whose options load after the click", () => {
  it("reads again past a prompt-only list until a real option appears", async () => {
    const reads = scripted([["Select One"], ["Select One"], ["Select One", "Bachelor of Arts"], ["Select One", "Bachelor of Arts"]]);
    expect(await settleWorkdayOptions(fakePage, reads)).toEqual(["Select One", "Bachelor of Arts"]);
  });

  it("returns the prompt-only list when the time runs out", async () => {
    expect(await settleWorkdayOptions(fakePage, async () => ["Select One"], 30)).toEqual(["Select One"]);
  });

  it("still settles an ordinary list on the second read", async () => {
    let calls = 0;
    const read = async () => {
      calls += 1;
      return ["Yes", "No"];
    };
    expect(await settleWorkdayOptions(fakePage, read)).toEqual(["Yes", "No"]);
    expect(calls).toBe(2);
  });
});

const TODAY = "2031-01-15";
const AHEAD: EducationInputs = {
  school: "Fixture State University", degree: "Bachelor of Arts",
  graduation: { date: "2032-05-15", basis: { kind: "fact", key: "graduation_date", scope: "global" } }
};
const PASSED: EducationInputs = { ...AHEAD, graduation: { date: "2030-05-15", basis: { kind: "fact", key: "graduation_date", scope: "global" } } };
const LAB = ["No formal education completed", "High School Diploma / GED", "Technical Certificate and/or Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral Degree"];
const MEALS = ["Select...", "Some High School", "High School Diploma/GED", "Some College", "Associate Degree", "Bachelor Degree", "Post Graduate Degree"];
const QUESTION = "What is your highest level of education completed?";

const form = (field: BrowserField): RecognizedForm => ({ url: "https://job-boards.greenhouse.io/fixture/jobs/141", title: "Apply", fields: [field] });
const resolved = (key: string, value: string, scope = "global"): FieldResolution => ({ status: "RESOLVED", key, scope, display: value, value });
const highest = resolved("highest_education_completed", "High School Diploma");

function decide(field: BrowserField, resolution: FieldResolution, education: EducationInputs) {
  const result = planAutofill(form(field), {
    profile: {},
    resolutions: new Map([[field.id, resolution]]),
    packageAnswers: [],
    variantId: null,
    education,
    standing: { acceptDataConsent: false, signAttestations: false, today: TODAY }
  });
  return result.decisions[0]!;
}

describe("(Track 141) a saved highest level of education completed", () => {
  it("chooses the one high-school diploma option while graduation is ahead", () => {
    const decision = decide({ id: "q", label: QUESTION, kind: "radio", required: true, options: LAB }, highest, AHEAD);
    expect(decision).toMatchObject({ action: "choose", value: "High School Diploma / GED", basis: { kind: "fact", key: "highest_education_completed" } });
  });

  it("holds by rule once graduation has passed, never echoing the level", () => {
    const decision = decide({ id: "q", label: QUESTION, kind: "radio", required: true, options: LAB }, highest, PASSED);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(decision.pause?.question).not.toContain("High School Diploma");
  });

  it("holds by rule on a list with a partial-college option, even one naming the level exactly", () => {
    const meals = decide({ id: "q", label: QUESTION, kind: "select", required: true, options: MEALS }, highest, AHEAD);
    expect(meals.action).toBe("pause");
    expect(meals.pause?.heldByRule).toBe(true);
    const exact = decide({ id: "q", label: QUESTION, kind: "select", required: true, options: ["High School Diploma", "Some College", "Bachelor's Degree"] }, highest, AHEAD);
    expect(exact.action).toBe("pause");
    expect(exact.pause?.heldByRule).toBe(true);
  });

  it("holds by rule on a checkbox group naming the level exactly and on a type-ahead", () => {
    const group = decide({ id: "q", label: QUESTION, kind: "checkbox", required: true, options: ["High School Diploma", "Some College", "Bachelor's Degree"] }, highest, AHEAD);
    expect(group.action).toBe("pause");
    expect(group.pause?.heldByRule).toBe(true);
    const typeAhead = decide({ id: "q", label: QUESTION, kind: "text", widget: "autocomplete", required: true }, highest, AHEAD);
    expect(typeAhead.action).toBe("pause");
    expect(typeAhead.pause?.heldByRule).toBe(true);
  });

  it("types the level into a text box while graduation is ahead", () => {
    const decision = decide({ id: "q", label: QUESTION, kind: "text", required: true }, highest, AHEAD);
    expect(decision).toMatchObject({ action: "fill", value: "High School Diploma" });
  });
});

describe("(Track 141) a graduation list whose only fitting option is a bare Other", () => {
  it("chooses Other when every term leaves out the saved date", () => {
    const options = ["Sept - Dec 2029", "Jan - April 2030", "May - Aug 2030", "Sept - Dec 2030", "Other"];
    const decision = decide({ id: "q", label: "When do you graduate?", kind: "select", required: true, options }, resolved("graduation_date", "2031-05-15"), AHEAD);
    expect(decision).toMatchObject({ action: "choose", value: "Other", basis: { kind: "fact", key: "graduation_date" } });
  });
});

describe("(Track 205) a highest-education label telling a current student to select the highest degree received", () => {
  const COOPER_LABEL = "What is the highest degree or level of education you have completed? If currently enrolled, please select the highest degree received.";
  const COOPER_OPTIONS = [
    "Select One", "None completed", "Primary to 8th grade", "Some high school, no diploma", "High school graduate, diploma, or equivalent (GED)",
    "Some college credit, no degree", "Trade/technical/vocational training", "Associate degree", "Bachelor's degree", "Master's degree",
    "Professional degree", "Doctorate degree"
  ];
  const OBTAINED_LABEL = "What is the highest level of education you have obtained?";
  const OBTAINED_OPTIONS = ["Select One", "Less than High School", "High School diploma or equivalent", "Some College, no degree", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral (JD, MD, PhD)"];
  const enrolled: FieldResolution = { status: "RESOLVED", key: "highest_education_completed", scope: "global", display: "High School Diploma", value: "High School Diploma", currentlyEnrolled: true };

  it("chooses the one high-school diploma option when the candidate saved full-time enrollment and graduation is ahead", () => {
    const decision = decide({ id: "q", label: COOPER_LABEL, kind: "select", required: true, options: COOPER_OPTIONS }, enrolled, AHEAD);
    expect(decision).toMatchObject({ action: "choose", value: "High school graduate, diploma, or equivalent (GED)", basis: { kind: "fact", key: "highest_education_completed" } });
  });

  it("holds by rule without a saved full-time enrollment, never echoing the level", () => {
    const decision = decide({ id: "q", label: COOPER_LABEL, kind: "select", required: true, options: COOPER_OPTIONS }, highest, AHEAD);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(decision.pause?.question).not.toContain("High School Diploma");
  });

  it("holds by rule once graduation has passed", () => {
    const decision = decide({ id: "q", label: COOPER_LABEL, kind: "select", required: true, options: COOPER_OPTIONS }, enrolled, PASSED);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
  });

  it("holds by rule on labels that state no rule for a current student", () => {
    const obtained = decide({ id: "q", label: OBTAINED_LABEL, kind: "select", required: true, options: OBTAINED_OPTIONS }, enrolled, AHEAD);
    expect(obtained.action).toBe("pause");
    expect(obtained.pause?.heldByRule).toBe(true);
    const meals = decide({ id: "q", label: QUESTION, kind: "select", required: true, options: MEALS }, enrolled, AHEAD);
    expect(meals.action).toBe("pause");
    expect(meals.pause?.heldByRule).toBe(true);
  });
});
