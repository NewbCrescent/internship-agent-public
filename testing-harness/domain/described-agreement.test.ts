import { describe, expect, it } from "vitest";

import { describedAgreementDecision, noticeAgreementDecision, standingStatementDecision } from "@internship-agent/domain";

/**
 * Track 119 (2026-12-01): iCIMS's email-step box labelled only "I accept" or "I agree", with no visible statement,
 * whose accessible description is exactly iCIMS's consent-to-processing sentence, is data-processing consent under
 * the data-consent setting. The sentence is iCIMS's own text, captured 2026-12-01 at hq-lifeway.icims.com (read-only);
 * no names.
 */
const DATA_ONLY = { acceptDataConsent: true, signAttestations: false };
const ATTESTATIONS_ONLY = { acceptDataConsent: false, signAttestations: true };
const BOTH = { acceptDataConsent: true, signAttestations: true };

const SR = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
const box = (over: Partial<{ statement: string; label: string; blockText: string; description: string }> = {}) => ({
  statement: "I accept",
  label: "I accept",
  blockText: "I accept",
  description: SR,
  ...over
});

describe("a bare agreement box described only by iCIMS's consent-to-processing sentence (Track 119)", () => {
  it("accepts it under the data-consent setting, labelled \"I accept\" or \"I agree\"", () => {
    expect(describedAgreementDecision(box(), DATA_ONLY)).toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["data-processing"] });
    expect(describedAgreementDecision(box({ statement: "I agree", label: "I agree", blockText: "I agree" }), DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["data-processing"] });
  });

  it("needs the data-consent setting", () => {
    expect(describedAgreementDecision(box(), ATTESTATIONS_ONLY)).toEqual({ verdict: "needs-setting", groups: ["data-processing"] });
  });

  it("accepts the same sentence naming a privacy policy and personal information", () => {
    const variant = "You must indicate that you have read the privacy policy and consent to the processing of your personal information before you can continue.";
    expect(describedAgreementDecision(box({ description: variant }), DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["data-processing"] });
  });

  it.each<[string, Partial<{ statement: string; label: string; blockText: string; description: string }>]>([
    ["a missing description", { description: "" }],
    ["another description (careers-gdms.icims.com, captured 2026-12-01)", { description: "You must indicate that you have read and accept the Privacy/GDPR Policy before you can continue." }],
    ["an extra marketing sentence", { description: `${SR} We may also send you job alerts.` }],
    ["an inserted fact statement", { description: "You must indicate that you have read the privacy notice and consent to the processing of your personal data and that you are a U.S. citizen before you can continue." }],
    ["a clipped description", { description: "You must indicate that you have read the privacy notice and consent to the processing of your personal data…" }],
    ["the label \"Yes\"", { statement: "Yes", label: "Yes", blockText: "Yes" }],
    ["the label \"I accept the terms\"", { statement: "I accept the terms", label: "I accept the terms", blockText: "I accept the terms" }],
    ["the label \"I do not accept\"", { statement: "I do not accept", label: "I do not accept", blockText: "I do not accept" }],
    ["the label \"Acknowledgement Received\"", { statement: "Acknowledgement Received", label: "Acknowledgement Received", blockText: "Acknowledgement Received" }],
    ["a visible statement in the block", { blockText: "Fixture Privacy Policy applies. I accept" }],
    ["a statement other than the label", { statement: "Please read. I accept" }]
  ])("never accepts %s", (_name, over) => {
    expect(describedAgreementDecision(box(over), BOTH)).toEqual({ verdict: "none" });
  });

  it("leaves Track 117's rules unchanged for a bare \"I accept\"", () => {
    expect(standingStatementDecision("I accept", BOTH)).toEqual({ verdict: "none" });
    expect(noticeAgreementDecision({ statement: "I accept", label: "I accept", wholeBlock: false }, BOTH)).toEqual({ verdict: "none" });
  });
});
