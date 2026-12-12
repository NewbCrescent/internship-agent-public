import { describe, expect, it } from "vitest";

import { RELOCATION_STATEMENT_HELD, relocationStatementOption, savedFactOptionHold, startOnDateOutsideWindow } from "@internship-agent/domain";

/**
 * (Track 211, 2026-12-11) Lists with no Yes or No option whose one relocation statement a saved relocation Yes makes true
 * (IDT- and Axon-shaped, from stored pause options), and a start-on-a-date question whose every stated date lies outside
 * the saved availability (Mercury-shaped). Every name and date here is fictional (Fixture Defense, 2031).
 */
const IDT = [
  "Select...",
  "I currently live within commuting distance of the Fixture Defense office for this position.",
  "I am willing to relocate.",
  "I am not willing to relocate."
];
const AXON = ["I am located near an office hub", "I am open to relocation with assistance", "I am looking for remote only"];
const WINDOW = { start: "2031-05-15", end: "2031-08-15" };
const MAY_10 = "Are you available to start the internship on May 10th, 2031 and commit to full-time work (40 hours per week) for 12-16 weeks?";
const MAY_20 = "Are you available to start the internship on May 20th, 2031 and commit to full-time work (40 hours per week) for 12-16 weeks?";

describe("(Track 211) relocation statement lists", () => {
  it("picks the one relocation statement when the candidate does not live near the posting", () => {
    expect(relocationStatementOption(IDT, { mayLiveNear: false })).toEqual({ option: "I am willing to relocate." });
    expect(relocationStatementOption(AXON, { mayLiveNear: false })).toEqual({ option: "I am open to relocation with assistance" });
  });

  it("holds when a living-nearby option is offered and the candidate may live near", () => {
    expect(relocationStatementOption(IDT, { mayLiveNear: true })).toEqual({ held: RELOCATION_STATEMENT_HELD });
    expect(RELOCATION_STATEMENT_HELD).not.toMatch(/Fixture/);
  });

  it("answers nothing for Yes/No lists, several or no statements, or an unclassified option", () => {
    for (const options of [
      ["Yes, I am willing to relocate.", "No", "I am willing to relocate."],
      ["I am willing to relocate.", "I am open to relocation with assistance", "I am not willing to relocate."],
      ["I am willing to relocate.", "I would relocate to Boston only"],
      ["I will need relocation assistance", "I live locally"],
      ["I am open to relocation without assistance", "I live locally"]
    ]) {
      expect(relocationStatementOption(options, { mayLiveNear: false })).toBeNull();
      expect(relocationStatementOption(options, { mayLiveNear: true })).toBeNull();
    }
  });
});

describe("(Track 211) start on a date outside the saved availability", () => {
  it("reads a start date before the saved start as outside the window", () => {
    expect(startOnDateOutsideWindow(MAY_10, WINDOW)).toBe(true);
  });

  it("is false for a date inside the window, one date inside of several, no year, or no window", () => {
    expect(startOnDateOutsideWindow(MAY_20, WINDOW)).toBe(false);
    expect(startOnDateOutsideWindow("Are you available to start on either May 10th, 2031 or June 8th, 2031?", WINDOW)).toBe(false);
    expect(startOnDateOutsideWindow("Are you available to start on May 10th?", WINDOW)).toBe(false);
    expect(startOnDateOutsideWindow(MAY_10, undefined)).toBe(false);
  });

  it("holds the question by rule with a fixed sentence that does not repeat the saved date", () => {
    const held = savedFactOptionHold({ key: "available_start_date", value: "2031-05-15", question: MAY_10, options: ["Yes", "No"], window: WINDOW });
    expect(typeof held).toBe("string");
    expect(held).not.toContain("2031");
    expect(savedFactOptionHold({ key: "available_start_date", value: "2031-05-15", question: MAY_20, options: ["Yes", "No"], window: WINDOW })).toBeNull();
  });
});
