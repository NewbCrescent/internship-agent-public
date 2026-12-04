import { describe, expect, it } from "vitest";

import {
  BROWSER_FIELD_FULL_LABEL_MAX,
  browserFieldSchema,
  isQuestionCutOff,
  pauseRecordSchema,
  questionTextOf,
  savedFactOptionHold,
  statementOptionHold,
  usPersonYesNoOption
} from "@internship-agent/domain";

/**
 * (Track 152) Recognition keeps a question's whole text (fullLabel) beside its 300-character label, and three
 * statement-of-fact holds name questions a saved export-control status or conflict-of-interest answer does not settle.
 * Shapes captured 2026-12-04 from stored run traces and a public Lever form; every name and value here is fictional.
 */
const STATUS = "U.S. lawful permanent resident";
const CLIPPED = `${"Fixture Co export notice. ".repeat(12).slice(0, 299)}…`;
const WILLINGNESS =
  "This role may involve access to technology subject to U.S. export control regulations. If hired, you may be asked to provide information to determine whether an export control authorization is required. Are you willing to provide information necessary to comply with U.S. export control regulations as part of the hiring process?";
const WILLINGNESS_DEFINED =
  "A U.S. person is defined as a U.S. citizen, a lawful permanent resident, or a person granted asylum or refugee status. Are you willing to provide information necessary to confirm your status as part of the hiring process?";
const FAMILY_NO_CONFLICT =
  "To the best of my knowledge, I have no conflict of interest. Neither I, nor a member of my extended family, is in a position to award or influence contracts with Fixture Co or its customers.";
const POSSIBLE_CONFLICT = "I have a possible conflict of interest. I understand I may be contacted to provide further information.";

const pause = (extra: Record<string, unknown>) => ({
  fieldId: "fixture-question",
  label: CLIPPED,
  question: "How should it be answered?",
  suggestedKey: null,
  suggestedScope: null,
  safeguard: false,
  sensitive: false,
  status: "open",
  answer: null,
  ...extra
});

describe("(Track 152) fullLabel schema", () => {
  it("keeps a whole question text up to its limit on fields and pause records", () => {
    const whole = "w".repeat(1_000);
    expect(browserFieldSchema.parse({ id: "q", label: CLIPPED, kind: "select", required: true, fullLabel: whole }).fullLabel).toBe(whole);
    expect(browserFieldSchema.safeParse({ id: "q", label: CLIPPED, kind: "select", required: true, fullLabel: "w".repeat(BROWSER_FIELD_FULL_LABEL_MAX + 1) }).success).toBe(false);
    expect(pauseRecordSchema.parse(pause({ fullLabel: whole })).fullLabel).toBe(whole);
    expect(pauseRecordSchema.parse(pause({})).fullLabel).toBeUndefined();
  });
});

describe("(Track 152) questionTextOf and isQuestionCutOff", () => {
  it("reads the whole text when kept, else the label", () => {
    expect(questionTextOf({ label: CLIPPED, fullLabel: WILLINGNESS })).toBe(WILLINGNESS);
    expect(questionTextOf({ label: "Short question?" })).toBe("Short question?");
  });

  it("calls a kept whole text cut off only at its limit or when it ends in an ellipsis", () => {
    expect(isQuestionCutOff({ label: CLIPPED, fullLabel: WILLINGNESS })).toBe(false);
    expect(isQuestionCutOff({ label: CLIPPED, fullLabel: `${"w".repeat(BROWSER_FIELD_FULL_LABEL_MAX - 1)}…` })).toBe(true);
    expect(isQuestionCutOff({ label: CLIPPED, fullLabel: "w".repeat(BROWSER_FIELD_FULL_LABEL_MAX) })).toBe(true);
    expect(isQuestionCutOff({ label: CLIPPED, fullLabel: `${WILLINGNESS} more…` })).toBe(true);
    expect(isQuestionCutOff({ label: CLIPPED })).toBe(true);
    expect(isQuestionCutOff({ label: "x".repeat(300) })).toBe(true);
    expect(isQuestionCutOff({ label: "Short question?" })).toBe(false);
  });
});

describe("(Track 152) export-control statement holds", () => {
  const hold = (question: string, options: string[]) =>
    savedFactOptionHold({ key: "us_person_export_controls", value: STATUS, question, options });

  it("holds a question asking willingness to provide export screening information", () => {
    expect(hold(WILLINGNESS, ["Yes", "No"])).toMatch(/willing to provide information/);
    expect(statementOptionHold({ key: "us_person_export_controls", value: STATUS, question: WILLINGNESS, options: ["Yes", "No"] })).not.toBeNull();
  });

  it("holds options that only acknowledge a notice", () => {
    expect(hold("Fixture Robotics export notice.", ["I have read and understand the fixture criteria."])).toMatch(/acknowledge an export-control notice/);
    expect(hold("Fixture Robotics export notice.", ["Select One", "I have read and understand the fixture criteria."])).not.toBeNull();
  });

  it("leaves a plain U.S.-person question and a mixed Yes/No pair to the existing rules", () => {
    expect(hold("Are you a U.S. person?", ["Yes", "No"])).toBeNull();
    expect(hold("Fixture Robotics export notice.", ["Yes, I have read the notice", "No"])).toBeNull();
  });
});

describe("(Track 152) conflict-of-interest family wording hold", () => {
  const hold = (value: boolean, options: string[]) => savedFactOptionHold({ key: "conflict_of_interest", value, question: "Conflict of interest disclosure", options });

  it("holds when every no-conflict option also speaks for family members", () => {
    expect(hold(false, [FAMILY_NO_CONFLICT, POSSIBLE_CONFLICT])).toMatch(/family members or others/);
    const shortFamily = ["No, I have no conflict of interest; neither I nor any member of my family holds such a position.", "Yes, I may have a conflict of interest."];
    expect(hold(false, shortFamily)).not.toBeNull();
    expect(statementOptionHold({ key: "conflict_of_interest", value: false, question: "Conflict of interest disclosure", options: shortFamily })).not.toBeNull();
  });

  it("does not hold a saved Yes, a plain Yes/No, or a no-conflict option about the candidate alone", () => {
    expect(hold(true, [FAMILY_NO_CONFLICT, POSSIBLE_CONFLICT])).toBeNull();
    expect(hold(false, ["Yes", "No"])).toBeNull();
    expect(hold(false, ["I have no conflict of interest.", "I have a conflict of interest."])).toBeNull();
  });
});

describe("(Track 152) usPersonYesNoOption willingness guard", () => {
  it("never answers a willingness question from the saved status", () => {
    expect(usPersonYesNoOption(WILLINGNESS_DEFINED, "us_person_export_controls", STATUS, ["Yes", "No"])).toBeNull();
    // The same definition asking the status itself still takes Yes (existing rule, unchanged).
    expect(usPersonYesNoOption("A U.S. person is defined as a U.S. citizen, a lawful permanent resident, or a person granted asylum or refugee status. Are you a U.S. person?", "us_person_export_controls", STATUS, ["Yes", "No"])).toBe("Yes");
  });

  it("leaves an above-groups option pair unanswered (no rule added without captured wording)", () => {
    expect(usPersonYesNoOption(
      "A U.S. person is defined as a U.S. citizen, a lawful permanent resident, or a person granted asylum or refugee status.",
      "us_person_export_controls",
      STATUS,
      ["Select One", "Yes, I belong to one of the above groups.", "No, I do not belong to any of the above groups."]
    )).toBeNull();
  });

  it("never repeats the saved value in a hold reason", () => {
    const reasons = [
      savedFactOptionHold({ key: "us_person_export_controls", value: STATUS, question: WILLINGNESS, options: ["Yes", "No"] }),
      savedFactOptionHold({ key: "us_person_export_controls", value: STATUS, question: "Notice", options: ["I have read and understand the fixture criteria."] }),
      savedFactOptionHold({ key: "conflict_of_interest", value: false, question: "Disclosure", options: [FAMILY_NO_CONFLICT, POSSIBLE_CONFLICT] })
    ];
    for (const reason of reasons) {
      expect(reason).not.toBeNull();
      expect(reason).not.toContain(STATUS);
      expect(reason).not.toContain("permanent resident");
    }
  });
});
