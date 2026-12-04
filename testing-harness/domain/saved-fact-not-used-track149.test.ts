import { describe, expect, it } from "vitest";

import { citizenAuthorizationOption, isClippedLabel, savedFactOptionHold } from "@internship-agent/domain";

/**
 * Track 149: the board's "saved fact not used" blockers. Option lists modelled on stored pause records (captured
 * 2026-12-03); every place name is fictional and no saved value appears here.
 */

const AUTHORIZATION = [
  "Yes, I am authorized to work in the U.S. without restriction.",
  "Yes, I am authorized to work in the U.S. with sponsorship (e.g., visa sponsorship).",
  "No, I am not authorized to work in the U.S."
];
const RELOCATION = ["Select One", "Yes, US or Non US", "Yes, US only", "Yes, Non US only", "Maybe, will consider", "No"];
const CLEARANCE = [
  "Top Secret SCI with Polygraph", "Top Secret SCI/SAP", "Top Secret", "DOE Level Q", "Secret",
  "Expired Clearance", "Never held a clearance", "Do not wish to disclose"
];
const ONSITE = [
  "Yes- Fixture City, MA only", "Yes- Fictional Grove, MA only", "Yes- Either Fixture City or Fictional Grove works for me",
  "Yes- Sample Park, CA only", "No- I cannot work onsite"
];

describe("U.S.-citizen authorization option (Track 149)", () => {
  it("picks the option authorizing work without restriction", () => {
    expect(citizenAuthorizationOption(AUTHORIZATION)).toBe(AUTHORIZATION[0]);
    expect(citizenAuthorizationOption(["Yes, I am authorized to work in the U.S. with no restrictions.", "No"]))
      .toBe("Yes, I am authorized to work in the U.S. with no restrictions.");
  });

  it("still refuses restricted, time-limited, and leading-No options", () => {
    expect(citizenAuthorizationOption(["Yes, I am authorized to work in the U.S. with restrictions.", "No, I am not authorized to work in the U.S."])).toBeNull();
    expect(citizenAuthorizationOption(["Yes, I am authorized to work without restriction until my permit expires.", "No, I am not authorized to work in the U.S."])).toBeNull();
    expect(citizenAuthorizationOption(["No restrictions, I am authorized to work in the U.S.", "No, I am not authorized to work in the U.S."])).toBeNull();
  });
});

describe("saved-fact option holds (Track 149)", () => {
  it("holds a relocation list whose Yes options differ on moving abroad or one place only", () => {
    expect(savedFactOptionHold({ key: "willing_to_relocate", value: true, question: "Are you willing to relocate?", options: RELOCATION })).not.toBeNull();
    expect(savedFactOptionHold({ key: "willing_to_relocate", value: true, question: "Are you willing to relocate?", options: ["Select One", "Yes", "No"] })).toBeNull();
  });

  it("holds a clearance list without a single plain none option for a saved No", () => {
    expect(savedFactOptionHold({ key: "holds_security_clearance", value: false, question: "Active Security Clearance(s)?", options: CLEARANCE })).not.toBeNull();
    expect(savedFactOptionHold({ key: "holds_security_clearance", value: false, question: "Active Security Clearance(s)?", options: ["Secret", "Top Secret", "None of the Above"] })).toBeNull();
    expect(savedFactOptionHold({ key: "holds_security_clearance", value: true, question: "Active Security Clearance(s)?", options: CLEARANCE })).toBeNull();
  });

  it("holds an on-site question with several Yes options for a saved on-site Yes", () => {
    const question = "Most positions require the intern to be onsite at one of our locations. Will you be available to work onsite for the duration of the internship?";
    expect(savedFactOptionHold({ key: "work_arrangement", value: true, question, options: ONSITE })).not.toBeNull();
    expect(savedFactOptionHold({ key: "work_arrangement", value: true, question, options: ["Yes", "No"] })).toBeNull();
    expect(savedFactOptionHold({ key: "work_arrangement", value: false, question, options: ONSITE })).toBeNull();
  });
});

describe("clipped labels (Track 149)", () => {
  it("reads a label at the 300-character limit or ending in an ellipsis as clipped", () => {
    expect(isClippedLabel("x".repeat(300))).toBe(true);
    expect(isClippedLabel(`${"y".repeat(119)}…`)).toBe(true);
    expect(isClippedLabel("Are you willing to relocate?")).toBe(false);
  });
});
