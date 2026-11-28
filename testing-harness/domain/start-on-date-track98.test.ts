import { describe, expect, it } from "vitest";

import { internshipTermAnswer, type BrowserField } from "@internship-agent/domain";

/**
 * Track 98 (2026-11-28): a Yes/No "are you available to start on <date> (or <date>)?" question answered from the
 * saved availability window. The shapes follow held questions; the dates are fictional.
 */
const WINDOW = { start: "2031-05-20", end: "2031-08-20" };
const YES_NO = ["Yes", "No"];
const field = (label: string, kind: BrowserField["kind"], options?: string[]): Pick<BrowserField, "label" | "kind" | "options" | "widget"> =>
  ({ label, kind, ...(options ? { options } : {}) });
const yes = { action: "choose", value: "Yes", reason: "Your saved availability window includes a start date this question offers." };

describe("start on a stated date (Track 98)", () => {
  it("chooses Yes when one stated start date lies inside the saved window", () => {
    expect(internshipTermAnswer(
      field("Are you available to start on either Tuesday, May 25th, 2030 or Tuesday, June 8th, 2031?", "radio", YES_NO), WINDOW
    )).toEqual(yes);
    expect(internshipTermAnswer(field("Are you available to start on June 2, 2031?", "select", ["Select...", "Yes", "No"]), WINDOW)).toEqual(yes);
  });

  it("answers nothing for dates outside the window, other words, a date without a year, or another question", () => {
    for (const label of [
      "Are you available to start on May 2, 2031?",
      "Are you available to start on either Tuesday, May 25th, 2030 or Tuesday, September 9th, 2031?",
      "Are you available to start on June 2, 2031 and work through August 31, 2031?",
      "Are you available to start on June 2?",
      "Are you available to start full-time on June 2, 2031?"
    ]) {
      expect(internshipTermAnswer(field(label, "radio", YES_NO), WINDOW), label).toBeNull();
    }
    expect(internshipTermAnswer(field("Are you available to start on June 2, 2031?", "text"), WINDOW)).toBeNull();
    expect(internshipTermAnswer(field("Are you available to start on June 2, 2031?", "radio", YES_NO), { start: null, end: null })).toBeNull();
    expect(internshipTermAnswer(field(
      "What would be your preferred start date? Please select one of the two options below (or both, if you're available for either).",
      "radio", ["May 26, 2031", "June 2, 2031"]
    ), WINDOW)).toBeNull();
  });
});
