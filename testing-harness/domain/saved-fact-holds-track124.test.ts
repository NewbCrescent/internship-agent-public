import { describe, expect, it } from "vitest";

import {
  factOption,
  graduationOptionsMiss,
  graduationTermMonths,
  graduationTermOption,
  otherDegreeGraduationQuestion,
  savedFactOptionHold,
  startDateSessionFits,
  startDateSessionOption,
  usPersonQuestionUnsettled
} from "@internship-agent/domain";

/**
 * (Track 124) Saved facts the deterministic rules leave to the candidate, and the two reuse gaps fixed with them.
 * Shapes captured 2026-12-02 from stored pause options (month/year graduation list, dated session list, graduation
 * years and month spans, a commuting-distance relocation list, an export-control wording with dual citizenship);
 * every name, place, and date here is fictional (2031–2033).
 */
const WINDOW = { start: "2031-05-15", end: "2031-08-15" };
const MONTH_YEAR = [
  ...Array.from({ length: 24 }, (_, index) => `${String((index % 12) + 1).padStart(2, "0")}/${2031 + Math.floor(index / 12)}`),
  "Not Listed"
];
const SESSIONS = [
  "Monday, May 10, 2031- July 30, 2031",
  "Monday, May 17, 2031- August 6, 2031",
  "Monday, May 31, 2031- August 20, 2031",
  "Monday, June 14, 2031- September 3, 2031"
];
const TWO_DATES = ["Monday May 31st, 2031", "Monday, June 7th, 2031"];
const YEARS = ["2031", "2032", "Already graduated"];
const SPANS = ["Sept - Dec 2031", "Jan - April 2032", "May - Aug 2032", "Sept - Dec 2032", "Other"];
const COMMUTING = [
  "Yes — I live within commuting distance of Fixture City and can work on site",
  "Yes — I do not currently live within commuting distance of Fixture City but will relocate",
  "No — I cannot work on site in Fixture City"
];
const EXPORT_QUESTION = "Fixture Co products are subject to export controls. Are you: a United States citizen without dual citizenship, or an alien who is lawfully admitted for permanent residence, or a refugee?";

describe("(Track 124) month/year graduation options", () => {
  it("reads MM/YYYY options and picks the one holding the saved date", () => {
    expect(graduationTermOption(MONTH_YEAR, "2031-05-20")).toBe("05/2031");
    expect(graduationTermMonths("5/2031")).toEqual({ from: 2031 * 12 + 4, to: 2031 * 12 + 4 });
    expect(graduationTermMonths("13/2031")).toBeNull();
  });
});

describe("(Track 124) graduation options that all leave out the saved date", () => {
  it("is true only when two or more readable options all miss the date", () => {
    expect(graduationOptionsMiss(YEARS, "2033-05-15")).toBe(true);
    expect(graduationOptionsMiss(YEARS, "2032-05-15")).toBe(false);
    expect(graduationOptionsMiss(SPANS, "2033-05-15")).toBe(true);
    expect(graduationOptionsMiss(SPANS, "2032-05-15")).toBe(false);
    expect(graduationOptionsMiss(["2031", "Other"], "2033-05-15")).toBe(false);
    expect(graduationOptionsMiss(YEARS, "not a date")).toBe(false);
  });
});

describe("(Track 124) a graduation question about another degree", () => {
  it("is another degree only for a bachelor's student asked about a master's or doctorate", () => {
    expect(otherDegreeGraduationQuestion("Select your anticipated master's degree graduation date", "bachelor")).toBe(true);
    expect(otherDegreeGraduationQuestion("Expected PhD graduation date", "bachelor")).toBe(true);
    expect(otherDegreeGraduationQuestion("Select your anticipated bachelor's degree graduation date", "bachelor")).toBe(false);
    expect(otherDegreeGraduationQuestion("Select your anticipated master's degree graduation date", null)).toBe(false);
    expect(otherDegreeGraduationQuestion("Expected undergraduate degree graduation date", "bachelor")).toBe(false);
    expect(otherDegreeGraduationQuestion("Expected graduation date", "bachelor")).toBe(false);
  });
});

describe("(Track 124) dated session start lists", () => {
  it("finds the sessions inside the saved window", () => {
    expect(startDateSessionFits(SESSIONS, WINDOW)).toEqual(["Monday, May 17, 2031- August 6, 2031"]);
    expect(startDateSessionOption(SESSIONS, WINDOW)).toBe("Monday, May 17, 2031- August 6, 2031");
    expect(startDateSessionFits(TWO_DATES, WINDOW)).toEqual(TWO_DATES);
    expect(startDateSessionOption(TWO_DATES, WINDOW)).toBeNull();
    expect(startDateSessionFits(["Select one", ...SESSIONS], WINDOW)).toEqual(["Monday, May 17, 2031- August 6, 2031"]);
    expect(startDateSessionFits([...SESSIONS, "Flexible"], WINDOW)).toBeNull();
    expect(startDateSessionFits(SESSIONS, { start: null, end: "2031-08-15" })).toBeNull();
    expect(startDateSessionFits(SESSIONS, { start: "2031-06-20", end: "2031-09-30" })).toEqual([]);
  });

  it("lets a saved start date pick the one session only with the saved window", () => {
    expect(factOption("available_start_date", "2031-05-15", SESSIONS, { nearPosting: false, window: WINDOW })).toEqual({
      option: "Monday, May 17, 2031- August 6, 2031",
      reason: "The one offered session that lies inside your saved availability (start and end dates)."
    });
    expect(factOption("available_start_date", "2031-05-15", SESSIONS, { nearPosting: false })).toBeNull();
    expect(factOption("available_start_date", "2031-05-15", TWO_DATES, { nearPosting: false, window: WINDOW })).toBeNull();
  });
});

describe("(Track 124) U.S.-person questions a saved status does not settle", () => {
  it("names dual citizenship and similar parts", () => {
    expect(usPersonQuestionUnsettled(EXPORT_QUESTION)).toBe(true);
    expect(usPersonQuestionUnsettled("Are you a U.S. person?")).toBe(false);
  });
});

describe("(Track 124) why a resolved saved fact picks none of the options", () => {
  it("gives each rule's fixed reason, never the saved value", () => {
    expect(savedFactOptionHold({ key: "us_person_export_controls", value: "U.S. citizen", question: EXPORT_QUESTION, options: ["Select One", "Yes", "No"] }))
      .toMatch(/does not settle \(dual citizenship/);
    expect(savedFactOptionHold({ key: "graduation_date", value: "2033-05-15", question: "When do you graduate?", options: YEARS }))
      .toBe("None of the offered options holds your saved graduation date.");
    expect(savedFactOptionHold({ key: "graduation_date", value: "2033-05-15", question: "Expected graduation term", options: SPANS }))
      .toBe("None of the offered options holds your saved graduation date.");
    expect(savedFactOptionHold({ key: "available_start_date", value: "2031-05-15", question: "Preferred start date", options: TWO_DATES, window: WINDOW }))
      .toBe("More than one offered session lies inside your saved availability; which you prefer is your choice.");
    expect(savedFactOptionHold({ key: "available_start_date", value: "2031-06-20", question: "Preferred start date", options: SESSIONS, window: { start: "2031-06-20", end: "2031-09-30" } }))
      .toBe("No offered session lies inside your saved availability.");
    expect(savedFactOptionHold({ key: "willing_to_relocate", value: true, question: "Do you live within commuting distance of Fixture City?", options: COMMUTING }))
      .toMatch(/^Each Yes option also states/);
  });

  it("returns null where the miss may be a reuse gap", () => {
    expect(savedFactOptionHold({ key: "graduation_date", value: "2033-05-15", question: "Graduating class", options: ["Class A", "Class B"] })).toBeNull();
    expect(savedFactOptionHold({ key: "willing_to_relocate", value: true, question: "Relocation", options: ["Open to it", "Not open to it"] })).toBeNull();
    expect(savedFactOptionHold({ key: "willing_to_relocate", value: true, question: "Are you willing to relocate?", options: ["Yes, gladly", "Yes, absolutely", "No"] })).toBeNull();
    expect(savedFactOptionHold({ key: "willing_to_relocate_at_own_expense", value: true, question: "Do you live within commuting distance of Fixture City?", options: COMMUTING })).toBeNull();
    expect(savedFactOptionHold({ key: "us_person_export_controls", value: "U.S. citizen", question: "Are you a U.S. person?", options: ["Yes", "No"] })).toBeNull();
    expect(savedFactOptionHold({ key: "available_start_date", value: "2031-05-15", question: "Preferred start date", options: SESSIONS, window: WINDOW })).toBeNull();
  });
});

describe("(Track 140) sponsorship-denial and month-only graduation holds (modelled shapes)", () => {
  it("holds when no offered option denies sponsorship", () => {
    expect(savedFactOptionHold({ key: "requires_sponsorship", value: false, question: "Will you require sponsorship?", options: ["Yes, I will require sponsorship.", "Yes, I require sponsorship now."] }))
      .toBe("None of the offered options denies sponsorship.");
    expect(savedFactOptionHold({ key: "requires_sponsorship", value: false, question: "Will you require sponsorship?", options: ["Yes", "No"] }))
      .toBe("None of the offered options denies sponsorship.");
  });

  it("leaves a present-but-unpicked denial visible as a reuse gap", () => {
    expect(savedFactOptionHold({ key: "requires_sponsorship", value: false, question: "Will you require sponsorship?", options: ["Yes, I will require sponsorship.", "No, I will not require sponsorship."] })).toBeNull();
    expect(savedFactOptionHold({ key: "requires_sponsorship", value: false, question: "Which visa will you need sponsorship for?", options: ["OPT", "H1B", "None", "Other"] })).toBeNull();
    expect(savedFactOptionHold({ key: "requires_sponsorship", value: true, question: "Will you require sponsorship?", options: ["Yes", "Yes, I require it."] })).toBeNull();
  });

  it("holds when no bare-month option holds the saved graduation month", () => {
    const months = ["January", "February", "March", "April", "June", "July"];
    expect(savedFactOptionHold({ key: "graduation_date", value: "2031-05-15", question: "What month will you graduate?", options: months }))
      .toBe("None of the offered options holds your saved graduation month.");
  });

  it("leaves a month tie or a non-month label visible as a reuse gap", () => {
    expect(savedFactOptionHold({ key: "graduation_date", value: "2031-05-15", question: "What month will you graduate?", options: ["May", "May."] })).toBeNull();
    expect(savedFactOptionHold({ key: "graduation_date", value: "2031-05-15", question: "Expected graduation date", options: ["January", "February"] })).toBeNull();
    expect(savedFactOptionHold({ key: "graduation_date", value: "2031-05-15", question: "What month will you graduate?", options: ["May", "2031"] })).toBeNull();
  });
});
