import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, type EducationInputs, type FieldResolution } from "@internship-agent/browser";

/**
 * (Track 216) The planner answers education-completion questions from a saved highest level of education completed only
 * through educationCompletionOption (fixture: captured 2026-12-11, the stored pause labels and options of held runs, read
 * read-only). Every name and date here is fictional.
 */

const TODAY = "2031-01-15";
const AHEAD: EducationInputs = {
  school: "Fixture State University", degree: "Bachelor of Arts",
  graduation: { date: "2032-05-15", basis: { kind: "fact", key: "graduation_date", scope: "global" } }
};
const PASSED: EducationInputs = { ...AHEAD, graduation: { date: "2030-05-15", basis: { kind: "fact", key: "graduation_date", scope: "global" } } };
const HIGH_SCHOOL = "Do you have a high school diploma or GED?";
const DEGREE = "Have you completed your undergraduate or graduate degree?";
const DEGREE_LIST = ["Select One", "Yes - Undergraduate", "Yes - Graduate", "No - Undergraduate in progress", "No - Graduate in progress"];

const form = (field: BrowserField): RecognizedForm => ({ url: "https://job-boards.greenhouse.io/fixture/jobs/216", title: "Apply", fields: [field] });
const highest: FieldResolution = { status: "RESOLVED", key: "highest_education_completed", scope: "global", display: "High School Diploma", value: "High School Diploma" };

function decide(field: BrowserField, education: EducationInputs) {
  const result = planAutofill(form(field), {
    profile: {},
    resolutions: new Map([[field.id, highest]]),
    packageAnswers: [],
    variantId: null,
    education,
    standing: { acceptDataConsent: false, signAttestations: false, today: TODAY }
  });
  return result.decisions[0]!;
}

describe("(Track 216) education-completion questions in the planner", () => {
  it("chooses Yes for a high-school-diploma-or-GED select", () => {
    const decision = decide({ id: "q", label: HIGH_SCHOOL, kind: "select", required: true, options: ["Select One", "Yes", "No"] }, AHEAD);
    expect(decision).toMatchObject({ action: "choose", value: "Yes", basis: { kind: "fact", key: "highest_education_completed" } });
  });

  it("chooses the undergraduate-in-progress option while a bachelor's graduation is ahead", () => {
    const decision = decide({ id: "q", label: DEGREE, kind: "select", required: true, options: DEGREE_LIST }, AHEAD);
    expect(decision).toMatchObject({ action: "choose", value: "No - Undergraduate in progress" });
  });

  it("holds by rule once graduation has passed", () => {
    const decision = decide({ id: "q", label: DEGREE, kind: "select", required: true, options: DEGREE_LIST }, PASSED);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
  });

  it("never types the level into a text box asking the high-school question", () => {
    const decision = decide({ id: "q", label: HIGH_SCHOOL, kind: "text", required: true }, AHEAD);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(decision.pause?.question).not.toContain("High School Diploma");
  });
});
