import { describe, expect, it } from "vitest";

import {
  savedFactOptionHold,
  usPersonQuestionUnsettled,
  usPersonYesNoOption
} from "@internship-agent/domain";

/**
 * (Track 238) GDIT-shaped Export Control Compliance Information ("As of this date, are you one of the following? ...
 * 1) ... ii) ... iii) ... iv) ...") with options "Yes, I belong to one of the above groups." / "No, I do not belong
 * to any of the above groups." and a contrast preamble stating U.S. Persons are not considered Foreign Persons.
 * Uses fictional employer "Fixture Information Technology" and fictional saved values only.
 */

const OPTIONS = [
  "Select One",
  "Yes, I belong to one of the above groups.",
  "No, I do not belong to any of the above groups."
];

const GDIT_SHAPED =
  'Export Control Compliance Information.As part of the employment application process, you must complete this section to determine your export control status under U.S. law. U.S. regulations prohibit the unauthorized export of restricted technology to "Foreign Persons." To comply with these regulations, Fixture Information Technology must determine if you are a "Foreign Person" subject to these restrictions, which may require an export control license before accessing restricted technology."U.S. Persons" (including U.S. citizens) are not considered "Foreign Persons" and do not need an export license for access.The information you provide will help determine your status.As of this date, are you one of the following? (For Export Control purposes, you do not belong to a category if you have only applied and are waiting for approval to be classified under one of these categories):1) A citizen or national of the United Statesii) An alien lawfully admitted for permanent residence in the United States (i.e., a ""green card"" holder; permanent resident alien)iii) An alien admitted to the United States as a refugeeiv) An alien granted asylum in the United States (this does not include applicants with currently pending asylum applications)';

describe("GDIT-shaped above-groups export control question (Track 238)", () => {
  it.each<[string, string | null]>([
    ["U.S. citizen", "Yes, I belong to one of the above groups."],
    ["U.S. national", "Yes, I belong to one of the above groups."],
    ["U.S. lawful permanent resident", "Yes, I belong to one of the above groups."],
    ["Refugee", "Yes, I belong to one of the above groups."],
    ["Asylee", "Yes, I belong to one of the above groups."],
    ["Protected individual", null],
    ["None of the above", null]
  ])("saved %s -> %s", (saved, expected) => {
    expect(usPersonYesNoOption(GDIT_SHAPED, "us_person_export_controls", saved, OPTIONS)).toBe(expected);
  });

  it("does not split parenthesized words ending in ii like (Hawaii) or (Hawaii) Is", () => {
    const withHawaii =
      'Export Control Compliance Information. "U.S. Persons" (including U.S. citizens) are not considered "Foreign Persons" and do not need an export license. ' +
      'As of this date, are you one of the following? 1) A citizen of the United States (Hawaii) Is includedii) A lawful permanent resident of the United States';
    expect(usPersonYesNoOption(withHawaii, "us_person_export_controls", "U.S. citizen", OPTIONS)).toBe(
      "Yes, I belong to one of the above groups."
    );
    expect(usPersonYesNoOption(withHawaii, "us_person_export_controls", "U.S. lawful permanent resident", OPTIONS)).toBe(
      "Yes, I belong to one of the above groups."
    );
    expect(usPersonYesNoOption(withHawaii, "us_person_export_controls", "Refugee", OPTIONS)).toBeNull();
  });
});

describe("above-groups strict safety negatives (Track 238)", () => {
  it("keeps Track 152 declarative-only text without a question mark returning null", () => {
    expect(
      usPersonYesNoOption(
        "A U.S. person is defined as a U.S. citizen, a lawful permanent resident, or a person granted asylum or refugee status.",
        "us_person_export_controls",
        "U.S. lawful permanent resident",
        OPTIONS
      )
    ).toBeNull();
  });

  it("rejects listed categories containing foreign person or none", () => {
    const withForeign =
      "As of this date, are you one of the following? 1) A citizen of the United States ii) A foreign person";
    const withNone =
      "As of this date, are you one of the following? 1) A citizen of the United States ii) None of the above";
    expect(usPersonYesNoOption(withForeign, "us_person_export_controls", "U.S. citizen", OPTIONS)).toBeNull();
    expect(usPersonYesNoOption(withNone, "us_person_export_controls", "U.S. citizen", OPTIONS)).toBeNull();
  });

  it("never weakens US_PERSON_NOT_SETTLED for non-contrast foreign person, foreign national, license, sanctioned country, or dual citizenship", () => {
    const cases = [
      `${GDIT_SHAPED} A foreign person needs an export license.`,
      'Export Control Compliance Information. To comply with regulations, Fixture Information Technology checks export status. A foreign person needs an export license. As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. A foreign national must obtain authorization. As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. Are you a citizen of Cuba, Iran, North Korea, Syria, or Sudan? As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. Sanctioned countries are restricted. As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. Applicants with dual citizenship require review. As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. Do you need an export license? As of this date, are you one of the following? 1) A citizen or national of the United States',
      'Export Control Compliance Information. An export license is required for this role. As of this date, are you one of the following? 1) A citizen or national of the United States'
    ];
    for (const question of cases) {
      expect(usPersonYesNoOption(question, "us_person_export_controls", "U.S. citizen", OPTIONS), question).toBeNull();
    }
    expect(usPersonQuestionUnsettled("A foreign person needs an export license.")).toBe(true);
    expect(usPersonQuestionUnsettled("Applicants with dual citizenship require review.")).toBe(true);
    expect(usPersonQuestionUnsettled("Have you lived in Iran?")).toBe(true);
  });

  it("never answers screening willingness", () => {
    const willingness =
      "Export Control Compliance. Are you willing to provide information for export-control screening? As of this date, are you one of the following? 1) A citizen of the United States";
    expect(usPersonYesNoOption(willingness, "us_person_export_controls", "U.S. citizen", OPTIONS)).toBeNull();
  });

  it("rejects category exclusions in preamble or listed text", () => {
    const excludedInList =
      "As of this date, are you one of the following? 1) A citizen of the United States ii) A lawful permanent resident of the United States (permanent residents are not eligible)";
    const excludedInPreamble =
      "Permanent residents are excluded from this role. As of this date, are you one of the following? 1) A citizen of the United States ii) A lawful permanent resident of the United States";
    expect(usPersonYesNoOption(excludedInList, "us_person_export_controls", "U.S. lawful permanent resident", OPTIONS)).toBeNull();
    expect(usPersonYesNoOption(excludedInPreamble, "us_person_export_controls", "U.S. lawful permanent resident", OPTIONS)).toBeNull();
  });

  it("rejects extra ambiguous options", () => {
    expect(
      usPersonYesNoOption(GDIT_SHAPED, "us_person_export_controls", "U.S. citizen", [
        ...OPTIONS,
        "Prefer not to answer"
      ])
    ).toBeNull();
    expect(
      usPersonYesNoOption(GDIT_SHAPED, "us_person_export_controls", "U.S. citizen", [
        ...OPTIONS,
        "Other"
      ])
    ).toBeNull();
  });

  it("rejects refugee or national on a citizen-only list", () => {
    const citizenOnly = "As of this date, are you one of the following? 1) A U.S. citizen";
    expect(usPersonYesNoOption(citizenOnly, "us_person_export_controls", "U.S. citizen", OPTIONS)).toBe(
      "Yes, I belong to one of the above groups."
    );
    expect(usPersonYesNoOption(citizenOnly, "us_person_export_controls", "Refugee", OPTIONS)).toBeNull();
    expect(usPersonYesNoOption(citizenOnly, "us_person_export_controls", "U.S. national", OPTIONS)).toBeNull();
  });

  it("still holds by rule when protected individual or none is saved on GDIT-shaped wording", () => {
    expect(
      savedFactOptionHold({
        key: "us_person_export_controls",
        value: "Protected individual",
        question: GDIT_SHAPED,
        options: OPTIONS
      })
    ).not.toBeNull();
    expect(
      savedFactOptionHold({
        key: "us_person_export_controls",
        value: "None of the above",
        question: GDIT_SHAPED,
        options: OPTIONS
      })
    ).not.toBeNull();
  });
});
