import { describe, expect, it } from "vitest";

import { noticeAgreementDecision, standingStatementDecision, type StandingGroup } from "@internship-agent/domain";

/**
 * Track 117 (2026-12-01): a bare agreement box ("I accept", "I agree") read with its whole block (iCIMS's
 * #gdpr_container) agrees to the notice that block holds. Statement shapes captured 2026-12-01 at three iCIMS
 * career sites; names and links fictional.
 */
const DATA_ONLY = { acceptDataConsent: true, signAttestations: false };
const ATTESTATIONS_ONLY = { acceptDataConsent: false, signAttestations: true };
const BOTH = { acceptDataConsent: true, signAttestations: true };
const whole = (statement: string, label: string) => ({ statement, label, wholeBlock: true });

const LINKED = "Fixture Finance’s Privacy Statement: https://www.example.test/legal/privacy-statement/ Fixture Finance’s Privacy Rights Notice for California Job Applicants and Former and Current Employees (for applicants specifically): https://www.example.test/legal/privacy-statement/#8 iCIMS privacy notice: https://www.example.test/legal/privacy-notice-services/ By clicking the \"I accept\" box, you acknowledge that you have received, reviewed, and agree to the above-linked disclosures and consents. I accept";
const PROCESSING = "When you apply for a position at Fixture Mission Systems, we will collect and process personal information about you which is necessary for the recruiting and hiring process. Your personal information may be retained and used by Fixture Mission Systems for the purpose of considering your qualifications for employment, as required by law. To read our Privacy Policy and/or GDPR Policy, click HERE. You must provide your acknowledgment and agree to these terms before you can continue to submit your profile. I agree";
const POLICY = "Fixture Homecare Privacy Policy Our Privacy Policy governs your access to, and use of, all Fixture Homecare operated websites, software, apps, and any other Fixture Homecare internet connected products; it also applies to in-person, over-the-phone, and online services provided by Fixture Homecare (collectively, the “Services”). Click here for more information. If you have any questions about our privacy practices, please contact privacy@example.test. I accept";

describe("a bare agreement box read with its whole block (Track 117)", () => {
  it.each<[string, string, string, StandingGroup[]]>([
    ["linked privacy notices", LINKED, "I accept", ["privacy-policy"]],
    ["a personal-data notice", PROCESSING, "I agree", ["privacy-policy", "data-processing"]],
    ["a privacy policy", POLICY, "I accept", ["privacy-policy"]]
  ])("agrees to %s under the data-consent setting only", (_name, statement, label, groups) => {
    expect(standingStatementDecision(statement, BOTH)).toEqual({ verdict: "none" });
    expect(noticeAgreementDecision(whole(statement, label), DATA_ONLY)).toEqual({ verdict: "accept", setting: "accept_data_consent", groups });
    expect(noticeAgreementDecision(whole(statement, label), ATTESTATIONS_ONLY)).toEqual({ verdict: "needs-setting", groups });
  });

  it("keeps a statement not read as the box's whole block refused", () => {
    expect(noticeAgreementDecision({ statement: POLICY, label: "I accept", wholeBlock: false }, BOTH)).toEqual({ verdict: "none" });
  });

  it.each([
    ["an empty notice", "I accept", "I accept"],
    ["a notice naming no privacy, data, or terms", "Please read the instructions below before you begin your application. I accept", "I accept"],
    ["a label that is not a bare agreement", "Fixture Privacy Policy applies. I do not accept", "I do not accept"],
    ["text after the label", "Fixture Privacy Policy applies. I accept Read more below", "I accept"],
    ["a clipped statement", "Fixture Privacy Policy applies to…", "I accept"]
  ])("never accepts %s", (_name, statement, label) => {
    expect(noticeAgreementDecision(whole(statement, label), BOTH)).toEqual({ verdict: "none" });
  });

  it("keeps the fact and marketing vetoes", () => {
    expect(noticeAgreementDecision(whole("Fixture Finance Privacy Statement. By checking the box you certify that you are a U.S. citizen. I accept", "I accept"), BOTH)).toEqual({ verdict: "fact" });
    expect(noticeAgreementDecision(whole("We use your personal information to send you job alerts. I agree", "I agree"), BOTH)).toEqual({ verdict: "marketing" });
    expect(noticeAgreementDecision(whole("We process personal information and you agree to receive text messages. I agree", "I agree"), BOTH)).toEqual({ verdict: "marketing" });
  });

  it("reads a site's terms of use as terms-of-use consent, never employment terms", () => {
    expect(noticeAgreementDecision(whole("Fixture Careers Terms of Use govern this site. I accept", "I accept"), DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["terms-of-use"] });
    expect(noticeAgreementDecision(whole("The terms and conditions of employment are described in your offer letter. I accept", "I accept"), BOTH))
      .toEqual({ verdict: "none" });
  });

  it("reads \"I have read and accept\" as a bare agreement", () => {
    expect(noticeAgreementDecision(whole(POLICY.replace(/I accept$/, "I have read and accept"), "I have read and accept"), DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["privacy-policy"] });
  });

  it("keeps every verdict the shared whitelist already gives", () => {
    const ACK = "Please review the Fixture Robotics Applicant Privacy Notice, which can be found here. Acknowledgement of Privacy Notice I acknowledge I have reviewed and understand the Fixture Robotics Applicant Privacy Notice. Acknowledgement Received";
    const ack = noticeAgreementDecision(whole(ACK, "Acknowledgement Received"), ATTESTATIONS_ONLY);
    expect(ack).toEqual(standingStatementDecision(ACK, ATTESTATIONS_ONLY));
    expect(ack).toMatchObject({ verdict: "accept", setting: "sign_attestations", groups: ["acknowledgment"] });
    const GDPR = "I consent to Fixture Robotics collecting, processing and storing my personal data for recruitment purposes as described in its privacy policy. I agree";
    const gdpr = noticeAgreementDecision({ statement: GDPR, label: "I agree", wholeBlock: false }, DATA_ONLY);
    expect(gdpr).toEqual(standingStatementDecision(GDPR, DATA_ONLY));
    expect(gdpr.verdict).toBe("accept");
  });
});
