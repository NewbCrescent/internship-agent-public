import { describe, expect, it } from "vitest";

import { mentionsSiteTenantAbbreviation, savedYesNoOption, sponsorshipListOption } from "@internship-agent/domain";

/**
 * Track 180 (2026-12-05): application questions modelled on the stored pause records of two arkbluecross.wd1 runs.
 * Every name is fictional ("Fixtureland Blue Cross", tenant fixbluecross); the option lists copy the stored shapes.
 */
const SUBSIDIARIES = "Have you ever been employed by Fixtureland Blue Cross and Blue Shield or one of its subsidiary companies?";
const RELATIVES = [
  "Spouse",
  "Child(en)",
  "Father/Mother",
  "Brother/Sister",
  "Grandparent/Step grandparent/ Great grandparent",
  "Grandchild(en)/Step grandchild(en)",
  "Father in law/Mother in law",
  "Brother/Sister in law",
  "Son in law/Daughter in law",
  "Step father/Step mother",
  "Step brother/Step sister",
  "Step child/Half brother/Half sister",
  "Legal guardian",
  "None of the above applies to me."
];

describe("(Track 180) a Workday tenant that shortens the employer's name", () => {
  it("is spelled by capitalized words' leading letters with at least one word shortened", () => {
    expect(mentionsSiteTenantAbbreviation(SUBSIDIARIES, "fixbluecross")).toBe(true);
    expect(mentionsSiteTenantAbbreviation(SUBSIDIARIES.toLocaleLowerCase("en-US"), "fixbluecross")).toBe(false);
    expect(mentionsSiteTenantAbbreviation(SUBSIDIARIES, "fxbc")).toBe(false);
    expect(mentionsSiteTenantAbbreviation("Have you ever been employed by Fixtureland Blue Crossing?", "fixbluecross")).toBe(false);
    expect(mentionsSiteTenantAbbreviation(SUBSIDIARIES, "fibluecross")).toBe(false);
    expect(mentionsSiteTenantAbbreviation("Have you ever been employed by Fixture Health?", "fixturehealth")).toBe(false);
    expect(mentionsSiteTenantAbbreviation("Have you ever been employed by Fixturelandia?", "fixtureland")).toBe(false);
  });
});

describe("(Track 180) a sponsorship-only work-authorization list", () => {
  it("picks the one sponsorship denial when every option is a sponsorship answer", () => {
    expect(sponsorshipListOption(["Select One", "I do not need any sponsorship", "I do need sponsorship"], false)).toBe("I do not need any sponsorship");
    expect(sponsorshipListOption(["Yes", "No"], false)).toBeNull();
    expect(sponsorshipListOption(["I am authorized to work in the U.S.", "I do not need any sponsorship"], false)).toBeNull();
    // A qualified or changing claim is never picked.
    expect(sponsorshipListOption(["I will not need sponsorship but may later", "I do need sponsorship"], false)).toBeNull();
  });
});

describe("(Track 180) a relatives checkbox list with a None of the above option", () => {
  it("a saved relatives No picks the one none option of a family-only list", () => {
    expect(savedYesNoOption("relatives_at_company", false, RELATIVES)).toBe("None of the above applies to me.");
    expect(savedYesNoOption("relatives_at_company", false, [...RELATIVES.slice(0, -1), "Business partner", RELATIVES.at(-1)!])).toBeNull();
    expect(savedYesNoOption("relatives_at_company", false, [...RELATIVES, "None of these"])).toBeNull();
    expect(savedYesNoOption("relatives_at_company", true, RELATIVES)).toBeNull();
    // Track 177's previous-employment rule is unchanged.
    expect(savedYesNoOption("previously_worked_here", false, RELATIVES)).toBeNull();
  });
});
