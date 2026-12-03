import { describe, expect, it } from "vitest";

import { describedAgreementDecision, icimsConsentTypeChoice, longNoticeVeto } from "@internship-agent/domain";

/**
 * Track 133 (2026-12-02): iCIMS's email step at three career sites, markup captured by read-only GETs of each host's
 * /login?in_iframe=1 (names fictionalized, wording shape kept).
 * - A box labelled "I accept", described by iCIMS's consent-to-processing sentence, beside a notice (#gdpr_legal_text) and
 *   iCIMS's data-retention preference list (#gdpr_consent_type): the notice must pass the fact, marketing, and clipped vetoes.
 * - The list is answered with its one "this job only" option, never the one agreeing to be contacted for further positions.
 * - A box's own block over 600 characters vetoes the box when it holds a statement of fact or a marketing consent.
 */
const DATA_ONLY = { acceptDataConsent: true, signAttestations: false };
const ATTESTATIONS_ONLY = { acceptDataConsent: false, signAttestations: true };

const SR = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
const NOTICE =
  "Please review our privacy notice here: Fixture Groupe Global Privacy Notice *Should you wish to be contacted for further positions, your personal data will be kept for a period of 2 years from the end of the recruitment process. You can withdraw your consent any time from the Data Subject Requests page on your candidate dashboard. Please indicate your preference regarding your application.";
const box = (notice: string) => ({ statement: "I accept", label: "I accept", blockText: "I accept", description: SR, notice });

describe("a described box beside iCIMS's notice and data-retention preference list (Track 133)", () => {
  it("accepts it under the data-consent setting when the notice passes the vetoes", () => {
    expect(describedAgreementDecision(box(NOTICE), DATA_ONLY)).toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["data-processing"] });
  });

  it("needs the data-consent setting", () => {
    expect(describedAgreementDecision(box(NOTICE), ATTESTATIONS_ONLY)).toEqual({ verdict: "needs-setting", groups: ["data-processing"] });
  });

  it("refuses it when the notice adds a newsletter, a statement of fact, or was clipped", () => {
    expect(describedAgreementDecision(box(`${NOTICE} We will also send you our newsletter.`), DATA_ONLY)).toEqual({ verdict: "none" });
    expect(describedAgreementDecision(box(`${NOTICE} By continuing you confirm that you are a U.S. citizen.`), DATA_ONLY)).toEqual({ verdict: "none" });
    expect(describedAgreementDecision(box(`${NOTICE.slice(0, 120)}…`), DATA_ONLY)).toEqual({ verdict: "none" });
  });
});

const PLACEHOLDER = { value: "", text: "— Make a Selection —" };
const FURTHER = { value: "37002057001", text: "I’m applying for this job opportunity and agree to be contacted for further positions.*" };
const ONLY = { value: "37002057002", text: "I’m applying for this job opportunity only." };

describe("iCIMS's data-retention preference list (icimsConsentTypeChoice, Track 133)", () => {
  it("chooses the one this-job-only option of the captured list", () => {
    expect(icimsConsentTypeChoice([PLACEHOLDER, FURTHER, ONLY])).toEqual(ONLY);
  });

  it("chooses nothing when no option, or more than one, reads as this job only", () => {
    expect(icimsConsentTypeChoice([PLACEHOLDER, FURTHER])).toBeNull();
    expect(icimsConsentTypeChoice([PLACEHOLDER, ONLY, { value: "3", text: "I am applying for this position only." }])).toBeNull();
  });

  it("chooses nothing when another option is not an opt-in the agent recognizes", () => {
    expect(icimsConsentTypeChoice([PLACEHOLDER, ONLY, { value: "3", text: "Yes" }])).toBeNull();
  });

  it("never chooses a this-job-only option that also agrees to future openings", () => {
    expect(icimsConsentTypeChoice([PLACEHOLDER, FURTHER, { value: "3", text: "I’m applying for this job opportunity only and future openings." }])).toBeNull();
  });

  it("chooses nothing when a non-empty placeholder has unknown text", () => {
    expect(icimsConsentTypeChoice([{ value: "0", text: "— Make a Selection —" }, FURTHER, ONLY])).toBeNull();
  });
});

const LONG_INTRO =
  "Fixture Instruments Job Candidate Privacy Statement. This statement explains how Fixture Instruments collects, uses, and shares the personal information of job candidates. We collect the information you give us in your application, such as your name, contact details, resume, and answers to application questions. We use this information to assess your application, to communicate with you about the recruiting process, and to comply with legal obligations. We share it with our affiliates and service providers who help us run the recruiting process, under contracts that protect it.";
const PROMO =
  "In addition, with your consent, we will use your contact information to send you promotional emails about job opportunities or other recruiting initiatives that Fixture Instruments may offer. You may withdraw this consent at any time by navigating to “Manage Email Subscriptions” from your Dashboard.";
const LONG_OUTRO =
  "We keep your information for as long as needed for the recruiting process and as required by law. You may ask to access, correct, or delete your information by contacting our privacy office. After reading, please Accept";

describe("a box's own block over 600 characters (longNoticeVeto, Track 133)", () => {
  it("vetoes a notice bundling a promotional-email consent as marketing", () => {
    const text = `${LONG_INTRO} ${PROMO} ${LONG_OUTRO} I accept`;
    expect(text.length).toBeGreaterThan(600);
    expect(longNoticeVeto(text)).toBe("marketing");
  });

  it("leaves the same notice without that sentence alone", () => {
    expect(longNoticeVeto(`${LONG_INTRO} ${LONG_OUTRO} I accept`)).toBeNull();
  });

  it("does not veto a sentence that names marketing without a consent word", () => {
    expect(longNoticeVeto(`${LONG_INTRO} We never use your personal data for marketing. ${LONG_OUTRO}`)).toBeNull();
  });

  it("vetoes a statement of fact anywhere in it", () => {
    expect(longNoticeVeto(`${LONG_INTRO} By checking the box you certify that you are a U.S. citizen. ${LONG_OUTRO}`)).toBe("fact");
  });

  it("leaves a TRC-shaped privacy notice and acknowledgement alone", () => {
    const trc =
      "Fixture Companies Prospective Employee Privacy Notice. Fixture Companies collects personal information from prospective employees for recruiting, hiring, and onboarding purposes, including identifiers, contact information, professional and employment-related information, and education information. We use this information to evaluate your application, communicate with you, and meet legal requirements. We do not sell your personal information. We retain it only as long as needed for these purposes or as required by law. Acknowledgement I have reviewed and agree with the terms and coniditions of the Privacy Notice above. I accept";
    expect(trc.length).toBeGreaterThan(600);
    expect(longNoticeVeto(trc)).toBeNull();
  });

  it("is null for empty text", () => {
    expect(longNoticeVeto("   ")).toBeNull();
  });
});
