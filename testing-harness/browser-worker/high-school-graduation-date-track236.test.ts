import { describe, expect, it } from "vitest";

import { planAutofill, type PlannerInputs } from "@internship-agent/browser";
import type { BrowserField, EducationRow, FillDecision } from "@internship-agent/domain";

/**
 * Track 236 invariants (2026-12-12): the planner never fills a high-school, secondary-school, or GED graduation or completion
 * date question from the college graduation date, whether the field's resolution is a stale graduation_date or held (what the
 * mapper now yields). Year questions take the saved high-school end year; date-only and GED questions pause when required.
 * fixture: modelled; every value here is fictional.
 */

const GRADUATION_BASIS = { kind: "fact", key: "graduation_date", scope: "global" } as const;
const college: EducationRow = {
  key: "college", school: "Example State University", level: "bachelor", degree: "B.A. Computer Science",
  fieldOfStudy: "Computer Science", gpa: null, startYear: 2025, endYear: 2028
};
const highSchool: EducationRow = {
  key: "high_school", school: "Northwind High School", level: "high_school", degree: null, fieldOfStudy: null, gpa: null, startYear: 2021, endYear: 2025
};
const STALE = { status: "RESOLVED", key: "graduation_date", scope: "global", display: "2028-05-15", value: "2028-05-15" } as const;
const HELD = { status: "UNAVAILABLE", held: true } as const;
const RESOLUTIONS = [["stale graduation_date", STALE], ["held", HELD]] as const;
const COLLEGE_VALUES = ["2028-05-15", "2028", "05/2028", "May 2028"];

const inputs = (fieldId: string, resolution: (typeof RESOLUTIONS)[number][1]): PlannerInputs => ({
  profile: {},
  resolutions: new Map([[fieldId, resolution]]),
  packageAnswers: [],
  variantId: null,
  education: { school: "Example State University", degree: "B.A. Computer Science", graduation: { date: "2028-05-15", basis: GRADUATION_BASIS } },
  schools: { rows: [college, highSchool], highSchoolPlace: {} },
  standing: { acceptDataConsent: false, signAttestations: false, today: "2026-12-12" }
});
const decide = (field: BrowserField, resolution: (typeof RESOLUTIONS)[number][1]): FillDecision =>
  planAutofill({ url: "https://jobs.example.test/apply", title: "Apply", fields: [field] }, inputs(field.id, resolution))
    .decisions.find((decision) => decision.fieldId === field.id)!;
const text = (label: string, required = true): BrowserField => ({ id: "hs", label, kind: "text", required });

const REQUESTED = [
  "high school graduation date",
  "When did you graduate from high school?",
  "secondary school completion date",
  "GED date",
  "Year of high school graduation"
];

describe("a high-school graduation date is never filled from the college graduation date (Track 236)", () => {
  for (const [name, resolution] of RESOLUTIONS) {
    it.each(REQUESTED)(`never fills %s from graduation_date (${name})`, (label) => {
      const decision = decide(text(label), resolution);
      expect(COLLEGE_VALUES).not.toContain(decision.value);
      expect(decision.basis).not.toMatchObject({ kind: "fact", key: "graduation_date" });
    });

    it(`answers year questions from the saved high-school end year (${name})`, () => {
      for (const label of ["When did you graduate from high school?", "Year of high school graduation"]) {
        expect(decide(text(label), resolution), label).toMatchObject({ action: "fill", value: "2025", basis: { kind: "profile", field: "highSchoolEndYear" } });
      }
      const select: BrowserField = { id: "hs", label: "When did you graduate from high school?", kind: "select", required: true, options: ["Select", "2024", "2025", "2028"] };
      expect(decide(select, resolution)).toMatchObject({ action: "choose", value: "2025", basis: { kind: "profile", field: "highSchoolEndYear" } });
    });

    it(`pauses date-only and GED questions when required and skips optional ones (${name})`, () => {
      for (const label of ["high school graduation date", "secondary school completion date", "GED date"]) {
        expect(decide(text(label), resolution), label).toMatchObject({ action: "pause", value: null });
      }
      for (const label of ["high school graduation date", "secondary school completion date"]) {
        expect(decide(text(label, false), resolution), label).toMatchObject({ action: "skip", value: null });
      }
    });
  }
});
