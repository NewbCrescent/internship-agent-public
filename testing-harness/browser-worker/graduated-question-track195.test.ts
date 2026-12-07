import { describe, expect, it } from "vitest";

import { planAutofill, type PlannerInputs } from "@internship-agent/browser";
import type { BrowserField, EducationRow, FillDecision } from "@internship-agent/domain";

/**
 * Track 195 regressions (2026-12-06): Paylocity's education entry asks "Did you Graduate?" (a Yes/No list,
 * `educationHistory.didYouGraduate.0`), and no rule answered it from the saved graduation date, so it paused (or
 * kept the Yes the site's resume parse had set). The first education entry is the profile's university, so its
 * graduated question follows the graduation date against today: ahead picks No, passed picks Yes. A "Did you graduate
 * from high school?" takes the saved high school's graduation year the same way. Every value here is fictional.
 */

const GRADUATION_BASIS = { kind: "fact", key: "graduation_date", scope: "global" } as const;

const inputs = (extra: Partial<PlannerInputs> = {}, date = "2031-05-15"): PlannerInputs => ({
  profile: {},
  resolutions: new Map(),
  packageAnswers: [],
  variantId: null,
  education: { school: "University of Example, Springfield", degree: "B.S. Example Engineering", graduation: { date, basis: GRADUATION_BASIS } },
  standing: { acceptDataConsent: false, signAttestations: false, today: "2026-12-06" },
  ...extra
});
const planFields = (fields: BrowserField[], planned: PlannerInputs = inputs()) =>
  planAutofill({ url: "https://jobs.example.test/apply", title: "Apply", fields }, planned);
const decisionOf = (plan: ReturnType<typeof planAutofill>, id: string): FillDecision => plan.decisions.find((decision) => decision.fieldId === id)!;

const PAYLOCITY_ID = "educationHistory.didYouGraduate.0";
const paylocity = (extra: Partial<BrowserField> = {}): BrowserField => ({
  id: PAYLOCITY_ID, label: "Did you Graduate?", kind: "select", required: true, options: ["--", "Yes", "No"], ...extra
});

describe("an education entry's graduated question (Track 195)", () => {
  it("picks No on Paylocity's Did you Graduate? when the graduation date is still ahead", () => {
    const plan = planFields([paylocity()]);
    expect(decisionOf(plan, PAYLOCITY_ID)).toMatchObject({ action: "choose", value: "No", basis: GRADUATION_BASIS });
    expect(plan.pauses).toEqual([]);
  });

  it("never keeps a shown Yes (the resume parse's) when the graduation date is still ahead", () => {
    const plan = planFields([paylocity({ currentValue: "Yes" })]);
    expect(decisionOf(plan, PAYLOCITY_ID)).toMatchObject({ action: "choose", value: "No", basis: GRADUATION_BASIS });
    expect(plan.pauses).toEqual([]);
  });

  it("picks Yes when the graduation date has passed", () => {
    const plan = planFields([paylocity()], inputs({}, "2025-05-15"));
    expect(decisionOf(plan, PAYLOCITY_ID)).toMatchObject({ action: "choose", value: "Yes", basis: GRADUATION_BASIS });
  });

  it.each(["Graduated?", "Degree Completed?", "Did you graduate?", "Have you graduated?"])("reads %s on a radio pair", (label) => {
    const field: BrowserField = { id: "education--0--graduated", label, kind: "radio", required: true, options: ["Yes", "No"] };
    const plan = planFields([field]);
    expect(decisionOf(plan, field.id)).toMatchObject({ action: "choose", value: "No", basis: GRADUATION_BASIS });
  });

  it("leaves other cases to the usual rules", () => {
    const notChosen = (field: BrowserField, planned: PlannerInputs = inputs()) =>
      expect(decisionOf(planFields([field], planned), field.id).action).not.toBe("choose");
    notChosen(paylocity({ id: "educationHistory.didYouGraduate.1" }));
    notChosen(paylocity({ id: "question_123" }));
    notChosen(paylocity({ options: ["Yes", "No", "In progress"] }));
    notChosen(paylocity(), inputs({ standing: undefined }));
    notChosen(paylocity(), inputs({ education: { school: "University of Example, Springfield", degree: "B.S. Example Engineering" } }));
    notChosen(paylocity(), inputs({}, "2026-12-06"));
  });
});

describe("a high school's graduated question (Track 195)", () => {
  const highSchool = (endYear: number | null): EducationRow => ({
    key: "high_school", school: "Example High School", level: "high_school", degree: null, fieldOfStudy: null, gpa: null, startYear: 2019, endYear
  });
  const field: BrowserField = { id: "question_9", label: "Did you graduate from high school?", kind: "select", required: true, options: ["Yes", "No"] };

  it("picks Yes from a past high-school graduation year, even with the college graduation date ahead", () => {
    const plan = planFields([field], inputs({ schools: { rows: [highSchool(2023)] } }));
    expect(decisionOf(plan, field.id)).toMatchObject({ action: "choose", value: "Yes", basis: { kind: "profile", field: "highSchoolEndYear" } });
  });

  it("picks No from a high-school graduation year still ahead", () => {
    const plan = planFields([field], inputs({ schools: { rows: [highSchool(2027)] } }));
    expect(decisionOf(plan, field.id)).toMatchObject({ action: "choose", value: "No", basis: { kind: "profile", field: "highSchoolEndYear" } });
  });

  it("leaves this year's graduation and a missing high school to the usual rules", () => {
    expect(decisionOf(planFields([field], inputs({ schools: { rows: [highSchool(2026)] } })), field.id).action).not.toBe("choose");
    expect(decisionOf(planFields([field], inputs({ schools: { rows: [] } })), field.id).action).not.toBe("choose");
  });
});
