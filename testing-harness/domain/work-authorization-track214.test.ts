import { describe, expect, it } from "vitest";

import { anyEmployerAuthorizationQuestion, usCitizenStatusList } from "@internship-agent/domain";

/**
 * (Track 214) The any-employer wording with "currently" or "presently", and citizenship status lists the saved U.S. citizenship
 * Yes settles. fixture: modelled (copied from stored pause records, not a DOM capture); company names are fictional.
 */

const WORK_STATUS = ["Select One", "None", "US Citizen", "Permanent Resident", "H1 Visa", "TN Visa", "F1 Visa", "Decline to Self Identify"];
const FIVE_STATUS_QUESTION = "Until such time as current restrictions are adjusted, Fixture Power may be unable to hire applicants whose status is other than one of the five status options listed. Please advise your current status.";
const FIVE_STATUS = ["US Citizen", "US National", "Asylee", "Refugee", "Lawful Permanent Resident", "None of the Above"];
const EXPORT_PREAMBLE = "As the position you are applying for requires access to export controlled technology, we must ask the following questions for the sole purpose of ensuring compliance with U.S. rules concerning the export of controlled or protected technologies or information, including but not limited to U.S. State Department regulations at 22 C.F.R. Part 120 et seq., the U.S. Department of Commerce’s Export Administration Regulations found in 15 C.F.R. Part 730 et seq., and the Office of Foreign Assets Control, Department of the Treasury Regulations at 31 C.F.R. Part 500 et seq., as may be amended (collectively, “Export Control Laws”). If you do wish to be considered for this position whose activities are subject to the Export Control Laws, then you must answer the following question:";
const EXPORT_OPTIONS = [
  "(a) a citizen of the United States;",
  "(b) a U.S. national (*);",
  "(c) a lawful permanent resident of the United States (green card holder); or",
  "(d) a person admitted into the United States as an asylee or refugee:"
];

describe("any-employer wording with currently or presently (Track 214)", () => {
  it("reads currently and presently as the exact wording", () => {
    expect(anyEmployerAuthorizationQuestion("Are you currently authorized to work for any employer in the United States?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you presently authorized to work for any employer in the United States?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you currently legally authorized to work in the United States for any employer?")).toBe("exact");
  });

  it("keeps another country and the existing exact wordings as they were", () => {
    expect(anyEmployerAuthorizationQuestion("Are you currently authorized to work for any employer in Canada?")).not.toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States for any employer?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work for any employer in the United States?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you currently authorized to work for any employer in the United States with a Secret clearance?")).not.toBe("exact");
  });
});

describe("citizenship status lists (Track 214)", () => {
  it("returns the one U.S. citizen option of the three stored status lists", () => {
    expect(usCitizenStatusList("Work Status", WORK_STATUS)).toBe("US Citizen");
    expect(usCitizenStatusList(FIVE_STATUS_QUESTION, FIVE_STATUS)).toBe("US Citizen");
    expect(usCitizenStatusList(EXPORT_PREAMBLE, EXPORT_OPTIONS)).toBe("(a) a citizen of the United States;");
  });

  it("never answers someone else's status, sponsorship, a clearance, or a list it cannot read wholly as statuses", () => {
    expect(usCitizenStatusList("What is your spouse's work status?", WORK_STATUS)).toBeNull();
    expect(usCitizenStatusList("Will you need sponsorship for your work status?", WORK_STATUS)).toBeNull();
    expect(usCitizenStatusList("Citizenship status", ["US Citizen", "Dual US citizen", "Permanent Resident"])).toBeNull();
    expect(usCitizenStatusList("Work Status", ["Full-time", "Part-time", "US Citizen"])).toBeNull();
    expect(usCitizenStatusList("Which status describes you for a Secret security clearance?", WORK_STATUS)).toBeNull();
    expect(usCitizenStatusList("Work Status", ["Select One", "Permanent Resident", "H1 Visa", "None"])).toBeNull();
  });
});
