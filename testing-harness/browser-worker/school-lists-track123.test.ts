import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import { planAutofill, recognizeFields, recognizeForm, type PlannerInputs, type RawControl } from "@internship-agent/browser";
import { BROWSER_FIELD_OPTIONS_MAX, PAUSE_OPTIONS_MAX, pauseRecordSchema, type BrowserField, type EducationRow, type FillDecision, type QuestionContext } from "@internship-agent/domain";

/**
 * Track 123 regressions (2026-12-01): school lists longer than 500 options (3,379 on one Greenhouse list, 3,302 on a
 * Lever list) were cut at 500 before planning, so a profile school listed late in the alphabet was never offered; the
 * "school you will be enrolled in during the internship" wording was not read; and no rule wrote the profile school
 * into an "If you selected other, please specify" box. Sizes and spellings follow the captured lists; every school
 * name here is fictional.
 */

const SCHOOL = "University of Example, Springfield";
const fillers = (count: number, suffix = "") => Array.from({ length: count }, (_, index) => `Sample School ${String(index + 1).padStart(4, "0")}${suffix}`);
const withAt = (list: string[], index: number, option: string) => [...list.slice(0, index), option, ...list.slice(index)];

const inputs = (extra: Partial<PlannerInputs> = {}): PlannerInputs => ({
  profile: {},
  resolutions: new Map(),
  packageAnswers: [],
  variantId: null,
  education: { school: SCHOOL, degree: "B.S. Example Engineering", graduation: { date: "2032-05-15", basis: { kind: "fact", key: "graduation_date", scope: "global" } } },
  standing: { acceptDataConsent: false, signAttestations: false, today: "2026-12-01" },
  availability: { start: "2031-05-20", end: "2031-08-20" },
  ...extra
});
const planFields = (fields: BrowserField[], planned: PlannerInputs = inputs()) =>
  planAutofill({ url: "https://jobs.example.test/apply", title: "Apply", fields }, planned);
const planControls = (controls: RawControl[], planned: PlannerInputs = inputs()) =>
  planAutofill(recognizeForm("https://jobs.example.test/apply", "Apply", controls), planned);
const decisionOf = (plan: ReturnType<typeof planAutofill>, id: string): FillDecision => plan.decisions.find((decision) => decision.fieldId === id)!;
const list = (id: string, label: string, options: string[], kind: BrowserField["kind"] = "select", required = true): BrowserField => ({ id, label, kind, required, options });
const box = (id: string, label: string, kind: BrowserField["kind"] = "text", required = true): BrowserField => ({ id, label, kind, required });
const SCHOOL_BASIS = { kind: "profile", field: "school" };

describe("whole school lists (Track 123)", () => {
  it("keeps a 3,002-option native list and chooses the profile school past the first 500 options", () => {
    const label = 'Which university are you currently attending or did you last attend? Please select "Other (School Not Listed)" if your school is not listed.';
    const options = [...withAt(fillers(3_000), 2_500, "University of Example - Springfield"), "Other - School Not Listed"];
    const control: RawControl = { tag: "select", id: "cards[x][field0]", label, required: true, options };
    const [field] = recognizeFields([control]);
    expect(field!.options).toHaveLength(3_002);
    const plan = planControls([control]);
    expect(decisionOf(plan, "cards[x][field0]")).toMatchObject({ action: "choose", value: "University of Example - Springfield", basis: SCHOOL_BASIS });
    expect(plan.pauses).toEqual([]);
  });

  it("chooses the profile school on a long react-select list and on a list with state suffixes", () => {
    const options = [...withAt(fillers(3_000), 2_000, "University of Example-Springfield"), "Other"];
    const reactSelect: RawControl = { tag: "select", widget: "combobox", id: "question_1", label: "School Name", required: true, options };
    const plan = planControls([reactSelect]);
    expect(decisionOf(plan, "question_1")).toMatchObject({ action: "choose", value: "University of Example-Springfield", basis: SCHOOL_BASIS });
    expect(plan.pauses).toEqual([]);

    const states = ["AL", "AK", "AZ", "CA", "CO", "IL", "NY", "TX"];
    const suffixed = [
      ...withAt(Array.from({ length: 1_790 }, (_, index) => `Sample School ${String(index + 1).padStart(4, "0")} (${states[index % states.length]})`), 1_500, "University of Example--Springfield (IL)"),
      "Other"
    ];
    for (const required of [false, true]) {
      const result = planFields([
        list("college", "Which college did you attend?", suffixed),
        box("college_other", "If you selected other, please specify which one", "text", required)
      ]);
      expect(decisionOf(result, "college")).toMatchObject({ action: "choose", value: "University of Example--Springfield (IL)", basis: SCHOOL_BASIS });
      expect(decisionOf(result, "college_other")).toMatchObject(required ? { action: "fill", value: "N/A" } : { action: "skip", value: null });
      expect(result.pauses).toEqual([]);
    }
  });

  it("trims a list beyond BROWSER_FIELD_OPTIONS_MAX and keeps 500 options on a long-list pause record", () => {
    const [field] = recognizeFields([{ tag: "select", id: "huge", label: "Country", options: fillers(BROWSER_FIELD_OPTIONS_MAX + 100) }]);
    expect(field!.options).toHaveLength(BROWSER_FIELD_OPTIONS_MAX);

    const plan = planFields([list("school", "School Name", fillers(3_001))]);
    expect(decisionOf(plan, "school").action).toBe("pause");
    expect(plan.pauses).toHaveLength(1);
    const record = plan.pauses[0]!;
    expect(record.options).toHaveLength(PAUSE_OPTIONS_MAX);
    expect(() => pauseRecordSchema.parse(record)).not.toThrow();
  });

  it("keeps both heldByRule and 500 truncated options on a rule-held >500-option pause", () => {
    const field = list("master_grad", "Select your anticipated master's degree graduation date", fillers(600));
    const plan = planFields(
      [field],
      inputs({
        resolutions: new Map([[field.id, { status: "RESOLVED", key: "graduation_date", scope: "global", display: "2032-05-15", value: "2032-05-15" }]])
      })
    );
    expect(decisionOf(plan, "master_grad")).toMatchObject({ action: "pause", pause: { key: "graduation_date", heldByRule: true } });
    expect(plan.pauses).toHaveLength(1);
    const record = plan.pauses[0]!;
    expect(record.heldByRule).toBe(true);
    expect(record.options).toHaveLength(PAUSE_OPTIONS_MAX);
    expect(() => pauseRecordSchema.parse(record)).not.toThrow();
  });
});

describe("the school during the internship (Track 123)", () => {
  const LABEL = "Please list the school or university you will be enrolled in during the internship or co-op?";
  const graduating = (date: string | undefined): PlannerInputs => inputs({
    education: { school: SCHOOL, ...(date ? { graduation: { date, basis: { kind: "fact", key: "graduation_date", scope: "global" } } } : {}) }
  });

  it("fills the profile school while the graduation date is after today and after the internship", () => {
    for (const kind of ["textarea", "text"] as const) {
      expect(decisionOf(planFields([box("q", LABEL, kind)]), "q"), kind).toMatchObject({ action: "fill", value: SCHOOL, basis: SCHOOL_BASIS });
    }
    expect(decisionOf(planFields([box("q", "Which school will you be attending during the internship?")]), "q"))
      .toMatchObject({ action: "fill", value: SCHOOL, basis: SCHOOL_BASIS });
  });

  it("does not take the profile school when the graduation date falls before the internship ends, is missing, or has passed", () => {
    for (const date of ["2031-06-01", undefined, "2026-06-01"]) {
      for (const kind of ["textarea", "text"] as const) {
        const decision = decisionOf(planFields([box("q", LABEL, kind)], graduating(date)), "q");
        expect(decision.value, `${date} ${kind}`).not.toBe(SCHOOL);
        expect(decision.basis, `${date} ${kind}`).not.toEqual(SCHOOL_BASIS);
      }
    }
  });
});

describe("Other plus a write-in (Track 123)", () => {
  const SHORT = ["Sample Tech", "Placeholder University", "North Campus", "Model Institute", "Test Polytechnic", "Mock University", "Demo College",
    "Sample State", "Trial University", "Pilot College", "Proto Institute", "Draft University", "Beta College", "Gamma University", "Other"];
  const WRITE_IN = "If you selected other, please specify which one";

  it("chooses Other on a complete list without the school and writes the profile school in the next box", () => {
    const plan = planFields([list("college", "Which college did you attend?", SHORT), box("college_other", WRITE_IN)]);
    expect(decisionOf(plan, "college")).toMatchObject({ action: "choose", value: "Other", basis: SCHOOL_BASIS });
    expect(decisionOf(plan, "college_other")).toMatchObject({ action: "fill", value: SCHOOL, basis: SCHOOL_BASIS });
    expect(plan.pauses).toEqual([]);
  });

  it("pauses without the write-in, with two Other options, on a 500-option list, or when an option shares a distinctive word", () => {
    expect(decisionOf(planFields([list("college", "Which college did you attend?", SHORT)]), "college").action).toBe("pause");
    const variants: string[][] = [
      [...SHORT.slice(0, -1), "Other (US)", "Other (International)"],
      [...fillers(499), "Other"],
      SHORT.map((option) => (option === "Mock University" ? "Springfield Polytechnic" : option))
    ];
    for (const options of variants) {
      const plan = planFields([list("college", "Which college did you attend?", options), box("college_other", WRITE_IN)]);
      expect(decisionOf(plan, "college").action, String(options.length)).toBe("pause");
      expect(decisionOf(plan, "college_other").value).not.toBe(SCHOOL);
    }
  });

  it("keeps Track 89's Other on a list that asks for it, without a write-in", () => {
    const plan = planFields([list("college", 'Which university are you currently attending? Select "Other" if not listed', SHORT)]);
    expect(decisionOf(plan, "college")).toMatchObject({ action: "choose", value: "Other", basis: SCHOOL_BASIS });
  });
});

describe("questions about other or past schools never take the profile school (Track 123)", () => {
  it("leaves past-school, applied-school, and community-college questions alone", () => {
    const fields = [
      list("abroad", "Have you ever attended a non-U.S. university?", ["Yes", "No"], "radio"),
      box("others", "Which other universities have you attended?"),
      box("applied", "List every college you have applied to."),
      list("community", "Did you attend a community college?", ["Yes", "No"], "radio")
    ];
    const plan = planFields(fields);
    for (const field of fields) {
      const decision = decisionOf(plan, field.id);
      expect(decision.value, field.label).not.toBe(SCHOOL);
      expect(decision.basis, field.label).not.toEqual(SCHOOL_BASIS);
    }
  });

  it("fills a high-school name only from the saved high school", () => {
    const college: EducationRow = { key: "college", school: SCHOOL, level: "bachelor", degree: "B.S. Example Engineering", fieldOfStudy: null, gpa: null, startYear: 2028, endYear: 2032 };
    const highSchool: EducationRow = { key: "high_school", school: "Northwind High School", level: "high_school", degree: null, fieldOfStudy: null, gpa: null, startYear: 2024, endYear: 2028 };
    const withHigh = planFields([box("hs", "High School Name")], inputs({ schools: { rows: [college, highSchool] } }));
    expect(decisionOf(withHigh, "hs")).toMatchObject({ action: "fill", value: "Northwind High School", basis: { kind: "profile", field: "highSchoolName" } });
    const without = decisionOf(planFields([box("hs", "High School Name")], inputs({ schools: { rows: [college] } })), "hs");
    expect(without.value).not.toBe(SCHOOL);
    expect(without.basis).not.toEqual(SCHOOL_BASIS);
  });
});

describe("question mapper guard (Track 123)", () => {
  const mapper = new DeterministicQuestionMapper();
  const US: QuestionContext = { postingCountryCode: "US", companyName: "Fixture Co" };

  it("does not map the school wordings to a saved fact (the planner answers them from the profile)", async () => {
    for (const question of ["School Name", "Please list the school or university you will be enrolled in during the internship or co-op?"]) {
      expect((await mapper.map(question, US)).status, question).not.toBe("MAPPED");
    }
  });
});
