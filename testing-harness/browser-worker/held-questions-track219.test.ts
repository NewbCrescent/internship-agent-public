import { describe, expect, it } from "vitest";

import { planAutofill, type PlannerInputs, type StandingInputs } from "@internship-agent/browser";
import type { BrowserField, FillDecision, RecognizedForm } from "@internship-agent/domain";

/**
 * Track 219 regressions (2026-12-11), from questions held runs paused on (labels, field kinds and option lists as the
 * stored pauses recorded them; every value here is fictional):
 * - a Workday date box "Candidate Signature Date" with no signature box beside it (only a "Policy Statements … sign where
 *   indicated" text area) was held, and a text box with that label would have been typed the candidate's name;
 * - Greenhouse's "What is your permanent residence home city? / home state? / zip code?" and "Please list the state that
 *   you permanently reside in" (a text area) missed the address recognizers, though the profile address is the permanent one;
 * - a graduate or doctorate GPA list with one "Not Applicable" option was held for a bachelor's student whose saved highest
 *   level of education completed is below a bachelor's degree.
 */

const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://jobs.example.test/apply", title: "Apply", fields });
const decisionOf = (plan: ReturnType<typeof planAutofill>, id: string): FillDecision => plan.decisions.find((decision) => decision.fieldId === id)!;

describe("a date box naming the candidate's signature date (Track 219)", () => {
  const ATTEST: StandingInputs = { acceptDataConsent: false, signAttestations: true, today: "2026-12-11", signatureName: "Jordan Rivera" };
  const DATE_ID = "Application Questions::formField-example0001";
  const POLICY_ID = "Application Questions::formField-example0002";
  const signatureDate: BrowserField = { id: DATE_ID, label: "Candidate Signature Date", kind: "date", required: true };
  const policy: BrowserField = {
    id: POLICY_ID, kind: "textarea", required: true,
    label: "Policy Statements Please read the following statements, and sign where indicated at the end of the statements."
  };
  const plan = (fields: BrowserField[], standing?: StandingInputs) =>
    planAutofill(form(...fields), { profile: { fullName: "Jordan Rivera" }, resolutions: new Map(), packageAnswers: [], variantId: null, standing });

  it("dates it with today's date under the attestation setting, with no signature box beside it", () => {
    expect(decisionOf(plan([signatureDate, policy], ATTEST), DATE_ID)).toMatchObject({
      action: "fill", value: "2026-12-11", basis: { kind: "standing_consent", setting: "sign_attestations", group: "signature-date" }
    });
  });

  it("holds it with the attestation setting off or no standing settings", () => {
    expect(decisionOf(plan([signatureDate, policy], { ...ATTEST, signAttestations: false }), DATE_ID).action).toBe("pause");
    expect(decisionOf(plan([signatureDate, policy]), DATE_ID).action).toBe("pause");
  });

  it("types today's date into a text box with that label, never the candidate's name", () => {
    const typed: BrowserField = { ...signatureDate, kind: "text" };
    const decision = decisionOf(plan([typed, policy], ATTEST), DATE_ID);
    expect(decision).toMatchObject({ action: "fill", value: "12/11/2026" });
    expect(decision.value).not.toBe("Jordan Rivera");
  });

  it("still holds a lone Signature Date text box with no signature box beside it", () => {
    const lone: BrowserField = { id: "when", label: "Signature Date", kind: "text", required: true };
    expect(decisionOf(plan([lone], ATTEST), "when").action).toBe("pause");
  });
});

describe("permanent residence parts (Track 219)", () => {
  const PROFILE = { addressLine1: "100 Example Street", addressCity: "Example City", addressRegion: "CA", addressPostalCode: "95999", addressCountry: "United States" };
  const inputs = (profile: PlannerInputs["profile"] = PROFILE): PlannerInputs => ({ profile, resolutions: new Map(), packageAnswers: [], variantId: null });
  const STATES = ["N/A", "Alabama", "Alaska", "Arizona", "California", "Colorado", "Texas", "Washington", "Ontario", "Quebec"];
  const city: BrowserField = { id: "question_city", label: "What is your permanent residence home city?", kind: "text", required: true };
  const state: BrowserField = { id: "question_state", label: "What is your permanent residence home state?", kind: "select", required: true, options: STATES };
  const zip: BrowserField = { id: "question_zip", label: "What is your permanent residence zip code?", kind: "text", required: true };
  const stateArea: BrowserField = { id: "question_area", label: "Please list the state that you permanently reside in", kind: "textarea", required: true };

  it("takes the profile city, state, and ZIP for the questions asked one at a time", () => {
    const plan = planAutofill(form(city, state, zip), inputs());
    expect(decisionOf(plan, city.id)).toMatchObject({ action: "fill", value: "Example City", basis: { kind: "profile", field: "addressCity" } });
    expect(decisionOf(plan, state.id)).toMatchObject({ action: "choose", value: "California", basis: { kind: "profile", field: "addressRegion" } });
    expect(decisionOf(plan, zip.id)).toMatchObject({ action: "fill", value: "95999", basis: { kind: "profile", field: "addressPostalCode" } });
    expect(plan.pauses).toEqual([]);
  });

  it("chooses the state by its saved name as well as its USPS code", () => {
    const plan = planAutofill(form(state), inputs({ ...PROFILE, addressRegion: "California" }));
    expect(decisionOf(plan, state.id)).toMatchObject({ action: "choose", value: "California", basis: { kind: "profile", field: "addressRegion" } });
  });

  it("types the saved state into a text area", () => {
    const plan = planAutofill(form(stateArea), inputs());
    expect(decisionOf(plan, stateArea.id)).toMatchObject({ action: "fill", value: "CA", basis: { kind: "profile", field: "addressRegion" } });
  });

  it("never answers a permanent-resident status question from the address", () => {
    const resident: BrowserField = { id: "question_resident", label: "Are you a permanent resident of the United States?", kind: "select", required: true, options: ["Yes", "No"] };
    const decision = decisionOf(planAutofill(form(resident), inputs()), resident.id);
    expect(decision.basis).not.toMatchObject({ kind: "profile" });
  });

  it("holds the state question when no state is saved", () => {
    const decision = decisionOf(planAutofill(form(state), inputs({ ...PROFILE, addressRegion: undefined })), state.id);
    expect(decision.action).toBe("pause");
  });

  it("gives a Permanent Address box only the street line when the ZIP is asked separately", () => {
    const address: BrowserField = { id: "question_address", label: "Permanent Address", kind: "text", required: true };
    const plan = planAutofill(form(address, zip), inputs());
    expect(decisionOf(plan, address.id)).toMatchObject({ action: "fill", value: "100 Example Street", basis: { kind: "profile", field: "addressLine1" } });
    expect(decisionOf(plan, zip.id)).toMatchObject({ action: "fill", value: "95999" });
  });
});

describe("a graduate GPA list's not-applicable option (Track 219)", () => {
  const GRADUATION_BASIS = { kind: "fact", key: "graduation_date", scope: "global" } as const;
  const FACT_BASIS = { kind: "fact", key: "highest_education_completed", scope: "global" } as const;
  const inputs = (extra: Partial<PlannerInputs> = {}, date = "2030-05-15", degree = "B.S. Example Science"): PlannerInputs => ({
    profile: {},
    resolutions: new Map(),
    packageAnswers: [],
    variantId: null,
    education: { school: "University of Example", degree, graduation: { date, basis: GRADUATION_BASIS } },
    standing: { acceptDataConsent: false, signAttestations: false, today: "2026-12-11" },
    highestEducation: "High School Diploma",
    ...extra
  });
  const GPA_OPTIONS = ["Not Applicable", "4.0 out of 4.0", "3.9 out of 4.0", "3.8 out of 4.0", "3.7 out of 4.0"];
  const doctorate: BrowserField = {
    id: "question_grad_gpa", kind: "select", required: true, options: GPA_OPTIONS,
    label: "Graduate GPA: Please convert your GPA to a 4.0 scale. Select \"Not Applicable\" if you do not have a doctorate GPA"
  };
  const graduate: BrowserField = { id: "gpa_graduate", label: "GPA (Graduate)", kind: "select", required: true, options: ["3.5-4.0", "3.0-3.49", "Other/Not Applicable"] };
  const notThisRule = (field: BrowserField, planned: PlannerInputs = inputs()) => {
    const decision = decisionOf(planAutofill(form(field), planned), field.id);
    expect(decision.basis).not.toEqual(FACT_BASIS);
  };

  it("chooses Not Applicable for a bachelor's student with a saved highest level below a bachelor's degree", () => {
    const plan = planAutofill(form(doctorate), inputs());
    expect(decisionOf(plan, doctorate.id)).toMatchObject({ action: "choose", value: "Not Applicable", basis: FACT_BASIS });
    expect(plan.pauses).toEqual([]);
  });

  it("still chooses Not Applicable with a GPA on the profile", () => {
    const plan = planAutofill(form(doctorate), inputs({ profile: { gpa: "3.8" } }));
    expect(decisionOf(plan, doctorate.id)).toMatchObject({ action: "choose", value: "Not Applicable", basis: FACT_BASIS });
  });

  it("chooses Other/Not Applicable on a GPA (Graduate) list", () => {
    const plan = planAutofill(form(graduate), inputs());
    expect(decisionOf(plan, graduate.id)).toMatchObject({ action: "choose", value: "Other/Not Applicable", basis: FACT_BASIS });
  });

  it("leaves other cases to the usual rules", () => {
    notThisRule(doctorate, inputs({ highestEducation: undefined }));
    notThisRule(doctorate, inputs({ highestEducation: "Bachelor's Degree" }));
    notThisRule(doctorate, inputs({}, "2026-05-15"));
    notThisRule(doctorate, inputs({}, "2030-05-15", "M.S. Example Science"));
    notThisRule({ ...doctorate, options: ["N/A", "Not Applicable", "4.0 out of 4.0"] });
    notThisRule({
      ...doctorate, id: "question_undergrad_gpa",
      label: "Undergraduate GPA: Please convert your GPA to a 4.0 scale. Select \"Not Applicable\" if you do not have a graduate GPA"
    });
    notThisRule({ id: "question_grad_text", label: "Graduate GPA", kind: "text", required: true });
  });
});
