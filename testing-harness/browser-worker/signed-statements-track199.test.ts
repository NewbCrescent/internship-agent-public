import { describe, expect, it } from "vitest";

import { fillDecisionSchema, type BrowserField, type RecognizedForm } from "@internship-agent/domain";
import {
  planAutofill,
  SIGNATURE_QUESTION,
  SIGNED_STATEMENT_QUESTION,
  standingFieldDecision,
  type FieldResolution,
  type StandingInputs
} from "@internship-agent/browser";

/**
 * Track 199 (2026-12-07): typed-name signed statements under the standing settings, a clearance type list, the
 * any-employer eligibility question, and a citizenship question after a requirement note. Every statement and name is
 * synthetic (Fixture Robotics is not a real employer; Jordan Rivera is a fictional candidate); the texts are modelled
 * on a public Greenhouse posting's question texts, not a DOM capture.
 */

const VARIANT_ID = "11111111-1111-4111-8111-111111111111";
const BOTH_ON: StandingInputs = { acceptDataConsent: true, signAttestations: true, signatureName: "Jordan Rivera", today: "2026-12-07" };
const ATTEST_ONLY: StandingInputs = { acceptDataConsent: false, signAttestations: true, signatureName: "Jordan Rivera", today: "2026-12-07" };

const AFFIRMATION = [
  "Affirmation: I understand that Fixture Robotics is an \"at-will\" employer and that nothing in this application creates a contract of employment.",
  "By signing above, I certify that all the information on this application is accurate and complete to the best of my knowledge, and I understand that false or misleading information may result in my disqualification.",
  "Fixture Robotics reserves the right to verify the information I provide.",
  "By typing my name above, I give my consent and authorization for Fixture Robotics to collect and use the information I submit in considering me for job opportunities at Fixture Robotics."
].join(" ");
const AUTHORIZATION = [
  "Authorization and Acknowledgement: By typing my name above, I certify and affirm that the information provided by me on this application is true and complete to the best of my knowledge, and I understand that any misrepresentation or omission will be grounds for immediate termination.",
  "If I am hired, I understand that either Fixture Robotics or I can terminate my employment at any time, with or without cause or notice.",
  "I agree that any claim arising out of my application or employment will be resolved exclusively by final and binding arbitration."
].join(" ");

const clipped = (whole: string): string => `${whole.slice(0, 299)}…`;
const signed = (id: string, whole: string): BrowserField => ({
  id,
  label: whole.length > 300 ? clipped(whole) : whole,
  ...(whole.length > 300 ? { fullLabel: whole } : {}),
  kind: "text",
  required: true
});
const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://boards.greenhouse.io/fixturerobotics/jobs/1003", title: "Apply", fields });
const decide = (field: BrowserField, standing: StandingInputs | undefined) => standingFieldDecision(field, form(field), standing);
const plan = (shape: RecognizedForm, resolutions: Map<string, FieldResolution> = new Map(), standing?: StandingInputs) =>
  planAutofill(shape, { profile: { fullName: "Jordan Rivera" }, resolutions, packageAnswers: [], variantId: VARIANT_ID, standing });
const decisionOf = (shape: RecognizedForm, id: string, resolutions?: Map<string, FieldResolution>, standing?: StandingInputs) =>
  plan(shape, resolutions, standing).decisions.find((decision) => decision.fieldId === id)!;

describe("typed-name signed statements (Track 199)", () => {
  it("signs an Affirmation-style statement under both settings, recording the whole statement", () => {
    expect(AFFIRMATION.length).toBeGreaterThan(300);
    const field = signed("affirmation", AFFIRMATION);
    const decision = decide(field, BOTH_ON);
    expect(decision).toMatchObject({
      action: "fill",
      value: "Jordan Rivera",
      basis: { kind: "standing_consent", setting: "both", group: "e-signature", statement: AFFIRMATION }
    });
    expect(fillDecisionSchema.parse(decision)).toBeTruthy();
    expect(decisionOf(form(field), "affirmation", new Map(), BOTH_ON)).toMatchObject({ action: "fill", value: "Jordan Rivera" });
  });

  it("signs an Authorization-style statement (conditional hiring clause, arbitration) under the attestation setting alone", () => {
    expect(AUTHORIZATION.length).toBeGreaterThan(300);
    expect(decide(signed("authorization", AUTHORIZATION), ATTEST_ONLY)).toMatchObject({
      action: "fill",
      value: "Jordan Rivera",
      basis: { kind: "standing_consent", setting: "sign_attestations", group: "e-signature", statement: AUTHORIZATION }
    });
  });

  it("holds a statement that also needs a setting that is off", () => {
    expect(decide(signed("affirmation", AFFIRMATION), ATTEST_ONLY)).toMatchObject({ action: "pause", pause: { question: SIGNED_STATEMENT_QUESTION } });
  });

  it("waits for the candidate without the attestation setting, and asks for a name when none is saved", () => {
    for (const standing of [undefined, { acceptDataConsent: true, signAttestations: false }]) {
      expect(decide(signed("affirmation", AFFIRMATION), standing)).toMatchObject({ action: "pause", pause: { question: SIGNATURE_QUESTION } });
    }
    const unnamed = decide(signed("affirmation", AFFIRMATION), { acceptDataConsent: true, signAttestations: true, today: "2026-12-07" });
    expect(unnamed?.action).toBe("pause");
    expect(unnamed?.pause?.question).toMatch(/legal first and last name/);
  });

  it("never signs a statement of fact", () => {
    const fact = signed("statement", "Statement: By typing my name above, I certify that I am a U.S. citizen.");
    expect(decide(fact, BOTH_ON)).toMatchObject({ action: "pause", pause: { question: SIGNED_STATEMENT_QUESTION } });
    expect(decisionOf(form(fact), "statement", new Map(), BOTH_ON).action).toBe("pause");
  });

  it("never signs a statement whose whole text was clipped", () => {
    const field: BrowserField = { id: "affirmation", label: clipped(AFFIRMATION), fullLabel: `${AFFIRMATION.slice(0, 600)}…`, kind: "text", required: true };
    expect(decide(field, BOTH_ON)).toMatchObject({ action: "pause", pause: { question: SIGNED_STATEMENT_QUESTION } });
  });

  it("does not fill a list with a signed statement in its label", () => {
    const list: BrowserField = { id: "list", label: "By typing my name above, I certify the information is accurate.", kind: "select", required: true, options: ["Yes", "No"] };
    expect(decide(list, BOTH_ON)?.action).not.toBe("fill");
  });

  it("keeps signing a plain electronic signature box with its label as before", () => {
    const field: BrowserField = { id: "signature", label: "Electronic Signature", kind: "text", required: true };
    expect(decide(field, BOTH_ON)).toMatchObject({
      action: "fill",
      value: "Jordan Rivera",
      basis: { kind: "standing_consent", setting: "sign_attestations", group: "e-signature", statement: "Electronic Signature" }
    });
  });
});

describe("clearance type list, any-employer eligibility, and citizenship after a requirement note in the planner (Track 199)", () => {
  const clearance: BrowserField = {
    id: "clearance",
    label: "Security Clearance Type",
    kind: "select",
    required: true,
    options: ["No Clearance", "Public Trust", "Secret", "Top Secret", "TS/SCI", "TS/SCI with CI Poly", "TS/SCI with FS Poly"]
  };

  it("chooses the one none option for a saved No to holding a clearance, and never guesses a level for a saved Yes", () => {
    const no = new Map<string, FieldResolution>([["clearance", { status: "RESOLVED", key: "holds_security_clearance", scope: "global", display: "No", value: false }]]);
    expect(decisionOf(form(clearance), "clearance", no)).toMatchObject({ action: "choose", value: "No Clearance" });
    const yes = new Map<string, FieldResolution>([["clearance", { status: "RESOLVED", key: "holds_security_clearance", scope: "global", display: "Yes", value: true }]]);
    expect(decisionOf(form(clearance), "clearance", yes).action).toBe("pause");
  });

  it("answers the any-employer eligibility question from the unrestricted authorization answer", () => {
    const eligibility: BrowserField = {
      id: "eligibility",
      label: "Employment Eligibility Information: Are you authorized to work in the United States for any employer?",
      kind: "select",
      required: true,
      options: ["Yes", "No"]
    };
    for (const [value, display, option] of [[true, "Yes", "Yes"], [false, "No", "No"]] as const) {
      const resolutions = new Map<string, FieldResolution>([["eligibility", { status: "RESOLVED", key: "unrestricted_us_work_authorization", scope: "global", display, value }]]);
      expect(decisionOf(form(eligibility), "eligibility", resolutions)).toMatchObject({ action: "choose", value: option });
    }
  });

  it("answers a citizenship question after a requirement note from the saved citizenship answer", () => {
    const citizen: BrowserField = {
      id: "citizen",
      label: "This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?",
      kind: "select",
      required: true,
      options: ["Yes", "No"]
    };
    const resolutions = new Map<string, FieldResolution>([["citizen", { status: "RESOLVED", key: "us_citizen", scope: "global", display: "Yes", value: true }]]);
    expect(decisionOf(form(citizen), "citizen", resolutions)).toMatchObject({ action: "choose", value: "Yes" });
  });
});
