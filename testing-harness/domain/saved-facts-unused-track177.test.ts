import { describe, expect, it } from "vitest";

import {
  exportLicenseOption,
  factOption,
  graduationTermOption,
  neverHeldClearanceOption,
  savedFactOptionHold,
  savedYesNoOption,
  standardAnswerOption,
  usPersonYesNoOption
} from "@internship-agent/domain";

/**
 * (Track 177) Saved facts the option matchers missed: a "Will you need an export license?" question, a question listing
 * the U.S.-person categories it accepts, year-first graduation terms, a never-held clearance option, and a "Neither"
 * option for a saved No to current or previous employment. Fictional names and saved values only.
 */

const GRADUATION = ["Select One", "2031 Fall", "2031 Spring", "2030 Fall", "2030 Spring", "2029 Fall", "Before 2024"];

describe("year-first graduation terms (Activision-shaped)", () => {
  it("reads \"2030 Spring\" as Spring 2030", () => {
    expect(graduationTermOption(GRADUATION, "2030-05-15")).toBe("2030 Spring");
    expect(graduationTermOption(GRADUATION, "2030-12-10")).toBe("2030 Fall");
  });

  it("picks nothing when the saved season is not offered", () => {
    expect(graduationTermOption(GRADUATION, "2030-07-20")).toBeNull();
  });

  it("factOption picks the year-first term for a graduation-year question", () => {
    expect(factOption("graduation_date", "2030-05-15", GRADUATION, { nearPosting: false, question: "Graduation Year" })?.option).toBe("2030 Spring");
  });
});

const LISTED = "ITAR Eligibility Requirements: Fixture Orbital must comply with U.S. Government space technology export regulations, including the International Traffic in Arms Regulations (ITAR). Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual as defined by 8 U.S.C. 1324b(a)(3), or eligible to obtain the required authorizations from the U.S. Department of State?";

describe("a question listing the U.S.-person categories it accepts (Starfish-shaped)", () => {
  it.each<[string, string | null]>([
    ["U.S. citizen", "Yes"],
    ["U.S. lawful permanent resident", "Yes"],
    ["Refugee", null],
    ["U.S. national", null],
    ["None of the above", null]
  ])("saved %s picks %s", (saved, expected) => {
    expect(usPersonYesNoOption(LISTED, "us_person_export_controls", saved, ["Yes", "No"])).toBe(expected);
  });

  it("never answers a listed question that also names a foreign national", () => {
    expect(usPersonYesNoOption(`${LISTED} A foreign national needs a license.`, "us_person_export_controls", "U.S. citizen", ["Yes", "No"])).toBeNull();
  });
});

const LICENSE_EXEMPT_SENTENCE = "If you fall into one of the below listed categories, you can access or be exposed to export-controlled data without an export license. ";
const LICENSE_LIST = "1. U.S. Citizen2. Naturalized U.S. Citizen3. Granted permanent resident4. Granted or Admitted as Asylee5. Granted or Admitted as Refugee within 90 days of issuanceWill you need an export license to access or be exposed to export-controlled data?";
const LICENSE = `This position may require access to ITAR or EAR export-controlled data. ${LICENSE_EXEMPT_SENTENCE}If you do not fall into one of the below categories, you will need an export license. ${LICENSE_LIST}`;
const LICENSE_OPTIONS = ["Select One", "Yes", "No"];

describe("a \"Will you need an export license?\" question (Crane-shaped)", () => {
  it.each<[string, string | null]>([
    ["U.S. citizen", "No"],
    ["U.S. lawful permanent resident", "No"],
    ["Protected individual", null],
    ["None of the above", null]
  ])("saved %s picks %s", (saved, expected) => {
    expect(exportLicenseOption(LICENSE, "us_person_export_controls", saved, LICENSE_OPTIONS)).toBe(expected);
  });

  it("picks nothing without the question's own no-license statement", () => {
    const without = LICENSE.replace(LICENSE_EXEMPT_SENTENCE, "");
    expect(exportLicenseOption(without, "us_person_export_controls", "U.S. citizen", LICENSE_OPTIONS)).toBeNull();
  });

  it("picks nothing when the question also names dual citizenship", () => {
    const dual = LICENSE.replace("This position", "Applicants with dual citizenship may need review. This position");
    expect(exportLicenseOption(dual, "us_person_export_controls", "U.S. citizen", LICENSE_OPTIONS)).toBeNull();
  });

  it("picks nothing when no option is exactly No", () => {
    expect(exportLicenseOption(LICENSE, "us_person_export_controls", "U.S. citizen", ["Yes", "No, but I may need one later"])).toBeNull();
  });

  it("is never answered Yes by the U.S.-person rule", () => {
    expect(usPersonYesNoOption(LICENSE, "us_person_export_controls", "U.S. citizen", LICENSE_OPTIONS)).toBeNull();
  });

  it("holds by rule when the saved status picks nothing", () => {
    expect(savedFactOptionHold({ key: "us_person_export_controls", value: "None of the above", question: LICENSE, options: LICENSE_OPTIONS })).not.toBeNull();
  });
});

const CLEARANCE = [
  "Select One",
  "Yes, Currently Active",
  "No, Currently Inactive (less than 24 months)",
  "No, Currently Inactive (greater than 24 months)",
  "No, Never have held a Security Clearance"
];

describe("a never-held clearance option (Parsons-shaped)", () => {
  it("a saved No to ever holding a clearance picks the never-held option", () => {
    expect(standardAnswerOption("security_clearance_ever_held", false, CLEARANCE)).toBe("No, Never have held a Security Clearance");
    expect(neverHeldClearanceOption(CLEARANCE)).toBe("No, Never have held a Security Clearance");
  });

  it("a saved No to holding a clearance alone picks nothing and holds by rule", () => {
    expect(standardAnswerOption("holds_security_clearance", false, CLEARANCE)).toBeNull();
    expect(savedFactOptionHold({ key: "holds_security_clearance", value: false, question: "Do you currently hold a US Security Clearance?", options: CLEARANCE })).not.toBeNull();
  });
});

describe("a \"Neither\" option for a saved No to current or previous employment (Tactile-shaped)", () => {
  it("picks the one Neither or None of the above option of an employment-relation list", () => {
    expect(savedYesNoOption("previously_worked_here", false, ["Current Employee", "Current Contractor", "Neither"])).toBe("Neither");
    expect(savedYesNoOption("previously_worked_here", false, ["Select One", "Former Employee", "Current Employee", "None of the above"])).toBe("None of the above");
  });

  it("picks nothing when another option is not an employment relation or several none options remain", () => {
    expect(savedYesNoOption("previously_worked_here", false, ["Current Employee", "Neither", "Other"])).toBeNull();
    expect(savedYesNoOption("previously_worked_here", false, ["Current Employee", "Neither", "None of the above"])).toBeNull();
  });

  it("a saved Yes, or relatives at the company, never picks Neither", () => {
    expect(savedYesNoOption("previously_worked_here", true, ["Current Employee", "Current Contractor", "Neither"])).toBeNull();
    expect(savedYesNoOption("relatives_at_company", false, ["Current Employee", "Current Contractor", "Neither"])).toBeNull();
  });
});
