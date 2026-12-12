import { describe, expect, it } from "vitest";

import { noticeAgreementDecision, standingStatementDecision } from "@internship-agent/domain";

/**
 * Track 213 (2026-12-11): once iCIMS's residency box is checked, the email step shows its consent block: a notice at
 * collection under a state consumer-privacy law (CCPA) above a bare "I accept" (markup captured by read-only GETs of two
 * iCIMS career sites; the state and the law's name fictionalized here). Such a notice is a privacy notice, so its bare
 * "I accept" is privacy-policy consent under the data-consent setting; the marketing veto still applies.
 */
const DATA_ONLY = { acceptDataConsent: true, signAttestations: false };
const OFF = { acceptDataConsent: false, signAttestations: false };

const CCPA_NOTICE = "Colorado residents please click on this link to receive an important Notice regarding the Fixture State Consumer Privacy Act. I accept";
const ACRONYM_NOTICE = "Colorado residents please click on this link to receive an important Notice regarding the CCPA. I accept";

describe("a bare agreement under a state consumer-privacy law's notice (Track 213)", () => {
  it("is privacy-policy consent under the data-consent setting when read with its whole block", () => {
    expect(noticeAgreementDecision({ statement: CCPA_NOTICE, label: "I accept", wholeBlock: true }, DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["privacy-policy"] });
    expect(noticeAgreementDecision({ statement: ACRONYM_NOTICE, label: "I accept", wholeBlock: true }, DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["privacy-policy"] });
  });

  it("needs the data-consent setting", () => {
    expect(noticeAgreementDecision({ statement: CCPA_NOTICE, label: "I accept", wholeBlock: true }, OFF))
      .toEqual({ verdict: "needs-setting", groups: ["privacy-policy"] });
  });

  it("is not read as the notice's agreement when the statement is not the box's whole block", () => {
    expect(noticeAgreementDecision({ statement: CCPA_NOTICE, label: "I accept", wholeBlock: false }, DATA_ONLY)).toEqual({ verdict: "none" });
  });

  it("keeps the marketing veto", () => {
    const marketing = "Colorado residents please click on this link to receive an important Notice regarding the CCPA and send me job alerts. I accept";
    expect(noticeAgreementDecision({ statement: marketing, label: "I accept", wholeBlock: true }, DATA_ONLY)).toEqual({ verdict: "marketing" });
  });

  it("reads a headed agreement under such a notice as privacy-policy consent", () => {
    expect(standingStatementDecision("Fixture State Consumer Privacy Act Notice: I agree", DATA_ONLY))
      .toEqual({ verdict: "accept", setting: "accept_data_consent", groups: ["privacy-policy"] });
  });
});
