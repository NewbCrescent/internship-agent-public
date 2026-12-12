import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";

/**
 * (Track 216) Held-question wordings the saved non-solicitation, government employment, military service, and highest
 * education answers settle (fixture: captured 2026-12-11, the stored pause labels of held runs, read read-only; company
 * names here are fictional). Near misses keep their present handling.
 */

const mapper = new DeterministicQuestionMapper();
const GOVERNMENT_KEYS = ["government_employment_ever", "government_or_military_service_ever", "military_service_ever"];

const AGREEMENT_LISTS = [
  "Have you signed an agreement with a current/previous employer containing a provision relating to assignment of rights to inventions, confidentiality of information, non-competition or non-solicitation?",
  "Are you bound by a continuing confidentiality or patent agreement or any agreements that contain a restrictive covenant including a non Compete, Non-Solicitation or Non-Disclosure?",
  "Have you signed a confidentiality, non-competition, non-solicitation, invention or other restrictive agreement in favor of any other employer?",
  "Have you signed or accepted any agreement with a current or prior employer that includes restrictions on competition or solicitation, including, but not limited to, non-competition agreement, non-disclosure agreement, non-solicitation agreement, or are you otherwise subject to restrictions that may affect your ability to fulfill responsibilities of this Fixture role?",
  "Have you signed a Non-compete, Non-solicitation, Confidentiality or other agreement with a current or prior employer that has restrictive covenants? If yes, a copy will be requested during the interview process."
];

const STILL_AMBIGUOUS: [string, string][] = [
  ["Do you have an agreement in place or any other type of prohibition or restriction which may prevent you from working at Fixture Library? This includes any agreement (including an employment agreement) which contains a provision on non-competition, non-solicitation, confidentiality, trade secrets or any other restrictions.", "Fixture Library"],
  ["Have you signed any agreements with your current or former employer(s) that could restrict your ability to work for Fixture Systems, compete with these employers, or solicit their customers or business? This includes agreements such as:Non-competition agreements: Contracts that prevent you from working in the same industry.Non-solicitation agreements: Contracts that restrict you from soliciting your former employer's clients.Non-disclosure agreements: Contracts that prevent you from disclosing confidential information.", "Fixture Systems"],
  ["Have you signed or are you subject to any non-competition, employee non-solicitation, customer non-solicitation or any agreement that could restrict or prevent you from working at Fixture Telecom?", "Fixture Telecom"],
  ["Are you prohibited or limited in your performance of any job duties by any restrictive covenants not to compete, confidentiality agreements or any other contractual obligations?", "Fixture Cruises"],
  ["Do you have any confidentiality, restrictive covenants or patent obligations that would in any way restrict your efforts for our company? Please note that a \"yes\" answer does not automatically disqualify you from employment with Fixture Power.", "Fixture Power"],
  ["Have you signed a non-compete and non-solicitation agreement that also covers confidentiality?", "Fixture Co"],
  ["Have you signed a confidentiality or non-solicitation agreement with your current employer?", "Fixture Co"],
  ["When does your confidentiality or non-solicitation agreement end?", "Fixture Co"],
  ["Have you signed a confidentiality or non-solicitation agreement? If yes, when does it end?", "Fixture Co"]
];

const COVERED_DOD = "Are you, or have you been in the last 2 years, a “Covered DoD official”?";
const EDUCATION_AGENCY = "Do you currently work or have you in the past 24 months worked for a local educational agency/school district or a state education agency?";

describe("(Track 216) agreement lists naming non-solicitation", () => {
  it("maps each list to non_solicitation as broader (only a saved Yes answers it)", async () => {
    for (const question of AGREEMENT_LISTS) {
      expect(await mapper.map(question, { companyName: "Fixture Co", fieldKind: "select" }), question).toMatchObject({
        status: "MAPPED", key: "non_solicitation", broader: true
      });
    }
  });

  it("keeps restrict-or-prevent-this-job, joined, current-employer-only, and dated wordings ambiguous", async () => {
    for (const [question, companyName] of STILL_AMBIGUOUS) {
      expect(await mapper.map(question, { companyName, fieldKind: "select" }), question).toMatchObject({ status: "AMBIGUOUS" });
    }
  });

  it("leaves today's covenant mappings as they were", async () => {
    expect(await mapper.map("Are you subject to a non-disclosure or non-compete agreement?")).toMatchObject({ status: "AMBIGUOUS" });
    const plain = await mapper.map("Are you subject to a non-solicitation agreement?");
    expect(plain).toMatchObject({ status: "MAPPED", key: "non_solicitation" });
    expect(plain).not.toHaveProperty("broader");
  });
});

describe("(Track 216) a covered DoD official and education-agency employment", () => {
  it("maps a covered DoD official to government_or_military_service_ever as narrower", async () => {
    expect(await mapper.map(COVERED_DOD)).toMatchObject({ status: "MAPPED", key: "government_or_military_service_ever", narrower: true });
    const parent = await mapper.map("Is your parent, or has your parent been, a “Covered DoD official”?");
    expect(parent.status === "MAPPED" && GOVERNMENT_KEYS.includes(parent.key)).toBe(false);
  });

  it("maps school-district or state-education-agency employment to government_or_military_service_ever as narrower", async () => {
    expect(await mapper.map(EDUCATION_AGENCY)).toMatchObject({ status: "MAPPED", key: "government_or_military_service_ever", narrower: true });
  });

  it("never reads a relative's education-agency work from the candidate's government answers", async () => {
    for (const question of ["Does your mother work for a local school district?", "Have any of your relatives worked for a state education agency?"]) {
      const mapping = await mapper.map(question);
      expect(mapping.status === "MAPPED" && GOVERNMENT_KEYS.includes(mapping.key), question).toBe(false);
    }
  });

  it("holds a school district asked together with a university", async () => {
    expect(await mapper.map("Have you worked for a school district or a university?")).toMatchObject({ status: "AMBIGUOUS" });
  });
});

describe("(Track 216) education-completion questions", () => {
  it("maps high-school-diploma-or-GED and degree-completed questions to highest_education_completed", async () => {
    for (const question of [
      "Do you have a high school diploma or GED?",
      "Have you graduated from high school or obtained a GED?",
      "Have you completed your undergraduate or graduate degree?"
    ]) {
      expect(await mapper.map(question), question).toMatchObject({ status: "MAPPED", key: "highest_education_completed", scope: { kind: "global" } });
    }
  });

  it("leaves a plain diploma question, a dated follow-up, and a degree pursued alone", async () => {
    for (const question of [
      "Do you have a high school diploma?",
      "Do you have a high school diploma? If not, when will you complete it?",
      "Are you currently pursuing an undergraduate degree?"
    ]) {
      expect(await mapper.map(question), question).not.toMatchObject({ key: "highest_education_completed" });
    }
  });
});
