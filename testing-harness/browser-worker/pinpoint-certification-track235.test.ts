import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, recognizeFields, type StandingInputs } from "@internship-agent/browser";

/**
 * (Track 235) A one-option list whose question is longer than the 300-character label (Pinpoint's accuracy
 * certification, "I certify that my answers on this application are true and complete …", 383 characters, whose only
 * option is "I certify") is decided on its whole text (fullLabel) and that option, so the attestation setting signs it and
 * logs the whole statement; a clipped whole text, a statement that also asserts a fact, and the setting turned off still
 * leave it to the candidate. The certification text is Pinpoint's generic one (no employer named); every other value is
 * fictional.
 */
const VARIANT_ID = "11111111-1111-4111-8111-111111111111";
const CERTIFICATION = "I certify that my answers on this application are true and complete to the best of my knowledge. I also certify that the information on the resume and other documents I have submitted is true and accurate. If the application process leads to employment, I understand that providing false or misleading information on application documents or in an interview may result in my release.";
const FACT_CERTIFICATION = `I certify that I am a U.S. citizen and that ${CERTIFICATION.charAt(0).toLowerCase()}${CERTIFICATION.slice(1)}`;
const SIGN: StandingInputs = { acceptDataConsent: true, signAttestations: true, signatureName: "Jordan Rivera", today: "2026-12-12" };
const NO_SIGN: StandingInputs = { acceptDataConsent: true, signAttestations: false, signatureName: "Jordan Rivera", today: "2026-12-12" };

const form = (...fields: BrowserField[]): RecognizedForm => ({
  url: "https://fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d2/applications/new",
  title: "Apply",
  fields
});
/** A required one-option list as recognizeFields gives it: a label over 300 characters is clipped and kept whole as fullLabel. */
const certification = (whole: string, options: string[] = ["I certify"]): BrowserField =>
  recognizeFields([{ tag: "select", widget: "combobox", id: "application_form_application_answers_attributes_22_text_answer", label: whole, required: true, options }])[0]!;

function decide(field: BrowserField, standing: StandingInputs) {
  const plan = planAutofill(form(field), { profile: {}, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID, standing });
  return { decision: plan.decisions.find((entry) => entry.fieldId === field.id)!, pauses: plan.pauses };
}

describe("(Track 235) a one-option certification longer than the 300-character label", () => {
  it("is read with a clipped label and its whole text", () => {
    const field = certification(CERTIFICATION);
    expect(CERTIFICATION.length).toBeGreaterThan(300);
    expect(field.label.endsWith("…")).toBe(true);
    expect(field.fullLabel).toBe(CERTIFICATION);
    expect(field.required).toBe(true);
  });

  it("is signed under the attestation setting, logged with its whole text and the option", () => {
    const { decision, pauses } = decide(certification(CERTIFICATION), SIGN);
    expect(decision).toMatchObject({
      action: "choose",
      value: "I certify",
      basis: { kind: "standing_consent", setting: "sign_attestations", group: "accuracy-certification", statement: `${CERTIFICATION} — I certify` }
    });
    expect(pauses).toHaveLength(0);
  });

  it("waits for the candidate with the attestation setting off", () => {
    const { decision, pauses } = decide(certification(CERTIFICATION), NO_SIGN);
    expect(decision.action).toBe("pause");
    expect(decision.basis).toBeNull();
    expect(pauses.map((pause) => pause.fieldId)).toEqual([decision.fieldId]);
  });

  it("is never signed when the whole text also states a fact about the candidate", () => {
    expect(FACT_CERTIFICATION.length).toBeGreaterThan(300);
    const { decision } = decide(certification(FACT_CERTIFICATION), SIGN);
    expect(decision.action).not.toBe("choose");
    expect(decision.basis?.kind).not.toBe("standing_consent");
  });

  it("is never signed when its whole text was itself cut off", () => {
    const field: BrowserField = { ...certification(CERTIFICATION), fullLabel: `${CERTIFICATION.slice(0, 340)}…` };
    const { decision } = decide(field, SIGN);
    expect(decision.action).toBe("pause");
  });

  it("keeps the earlier rule for a certification of at most 300 characters with no fullLabel", () => {
    const short = "I certify that my answers on this application are true and complete to the best of my knowledge.";
    const field = certification(short);
    expect(field.fullLabel).toBeUndefined();
    const { decision } = decide(field, SIGN);
    expect(decision).toMatchObject({ action: "choose", value: "I certify", basis: { setting: "sign_attestations", statement: `${short} — I certify` } });
  });
});
