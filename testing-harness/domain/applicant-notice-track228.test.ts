import { describe, expect, it } from "vitest";

import { applicantNoticeDecision, noticeAgreementDecision, type ApplicantNoticeBox } from "@internship-agent/domain";

/**
 * Track 228 (2026-12-12): a bare agreement box read with its whole block (iCIMS's #gdpr_container) whose notice is only an
 * employer's applicant notice title and iCIMS's "Please indicate your acceptance below:" prompt acknowledges that notice; with
 * iCIMS's consent-to-processing description it also gives data-processing consent. Statement shape captured 2026-12-12 at an
 * iCIMS career site's email step; names fictional.
 */
const SR = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
const CAPTURED = "Fixture Foods Applicant Notice Please indicate your acceptance below: I accept";
const BOTH = { acceptDataConsent: true, signAttestations: true };
const DATA = { acceptDataConsent: true, signAttestations: false };
const ATTEST = { acceptDataConsent: false, signAttestations: true };
const NONE = { acceptDataConsent: false, signAttestations: false };
const whole = (statement: string, label: string): ApplicantNoticeBox => ({ statement, label, wholeBlock: true });
const described = (statement: string, label: string, description: string = SR): ApplicantNoticeBox => ({ statement, label, wholeBlock: true, description });

describe("a bare agreement box under an employer's applicant notice (Track 228)", () => {
  it("acknowledges the captured notice and gives data-processing consent under both settings", () => {
    expect(applicantNoticeDecision(described(CAPTURED, "I accept"), BOTH)).toEqual({ verdict: "accept", setting: "both", groups: ["acknowledgment", "data-processing"] });
    // Track 117's rule (unchanged) finds no privacy, data, or terms noun in the notice: the gap this rule fills.
    expect(noticeAgreementDecision(whole(CAPTURED, "I accept"), BOTH)).toEqual({ verdict: "none" });
  });

  it.each([
    ["the data-consent setting alone", DATA],
    ["the attestation setting alone", ATTEST],
    ["neither setting", NONE]
  ])("needs both settings when described, so %s is not enough", (_name, settings) => {
    expect(applicantNoticeDecision(described(CAPTURED, "I accept"), settings)).toEqual({ verdict: "needs-setting", groups: ["acknowledgment", "data-processing"] });
  });

  it("acknowledges the notice under the attestation setting alone when the box has no description", () => {
    expect(applicantNoticeDecision(whole(CAPTURED, "I accept"), ATTEST)).toEqual({ verdict: "accept", setting: "sign_attestations", groups: ["acknowledgment"] });
    expect(applicantNoticeDecision(whole(CAPTURED, "I accept"), DATA)).toEqual({ verdict: "needs-setting", groups: ["acknowledgment"] });
  });

  it.each([
    ["a review prompt and a candidate notice", "Please review the Fixture Foods Candidate Notice. I agree", "I agree"],
    ["a notice to applicants", "Fixture Foods Notice to Applicants Please indicate your acceptance below: I accept", "I accept"],
    ["a bare applicant notice", "Applicant Notice I accept", "I accept"]
  ])("acknowledges %s", (_name, statement, label) => {
    expect(applicantNoticeDecision(whole(statement, label), ATTEST)).toEqual({ verdict: "accept", setting: "sign_attestations", groups: ["acknowledgment"] });
  });

  it.each<[string, ApplicantNoticeBox]>([
    ["a heading-only block", described("Please indicate your acceptance below: I accept", "I accept")],
    ["a statement not read as its whole block", { statement: CAPTURED, label: "I accept", wholeBlock: false, description: SR }],
    ["a bundled marketing opt-in", described("Fixture Foods Applicant Notice Sign me up for job alerts and marketing emails. I accept", "I accept")],
    ["a title bundling employment terms", described("Fixture Foods Applicant Notice and Terms of Employment Please indicate your acceptance below: I accept", "I accept")],
    ["a background-check notice", described("Fixture Foods Background Check Applicant Notice Please indicate your acceptance below: I accept", "I accept")],
    ["a statement of fact", described("Fixture Foods Applicant Notice I am a U.S. citizen. I accept", "I accept")],
    ["a citizenship notice", described("Fixture Citizenship Applicant Notice I accept", "I accept")],
    ["a promotional notice", described("Fixture Promotional Applicant Notice I accept", "I accept")],
    ["a label that is not a bare agreement", described("Fixture Foods Applicant Notice I accept the arbitration agreement", "I accept the arbitration agreement")],
    ["text after the label", described("Fixture Foods Applicant Notice I accept and want job alerts", "I accept")],
    ["a clipped statement", described("Fixture Foods Applicant Notice …", "I accept")],
    ["another description", described(CAPTURED, "I accept", "You must indicate that you have read and accept the Privacy/GDPR Policy before you can continue.")],
    ["an applicant privacy notice (Track 117's)", described("Fixture Foods Applicant Privacy Notice I accept", "I accept")]
  ])("never accepts %s", (_name, box) => {
    expect(applicantNoticeDecision(box, BOTH)).toEqual({ verdict: "none" });
  });

  it("leaves an applicant privacy notice to Track 117's rule under the data-consent setting", () => {
    expect(noticeAgreementDecision(whole("Fixture Foods Applicant Privacy Notice I accept", "I accept"), BOTH)).toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["privacy-policy"] });
  });
});
