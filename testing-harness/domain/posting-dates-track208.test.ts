import { describe, expect, it } from "vitest";

import {
  availabilityCoversProgram,
  degreeLevelOf,
  fullDurationQuestion,
  graduationInWindow,
  postingGraduationWindowQuestion,
  statedGraduationWindow,
  statedProgramDates
} from "@internship-agent/domain";

/**
 * (Track 208) The graduation window and internship dates a posting states, and the Yes/No questions that refer to
 * them. Fictional company ("Fixture Bank") and synthetic text modelled on a captured posting's lines; no saved value.
 */

const POSTING_TEXT = [
  "Interning within Technology at Fixture Bank means joining a team. Throughout the duration of the 11-week program, you'll build software.",
  " Eligibility Window:",
  "- Must be graduating between December 2027 and May 2029",
  "- Internship Program Timing: May 25 - July 30, 2027 (tentative)",
  " Required qualifications.",
  "- Rising Junior or Senior (during the time of internship) in a full-time undergraduate program or actively pursuing a Master's program.",
  "- Available for the full duration of the internship program.",
  " Time Away: Program starts at 20 paid time off days in addition to 11 paid holidays (time off days are prorated based on start date)."
].join("\n");

const Q1 = "Are you available to work for the full duration of the internship (listed in the job posting)?";
const Q2 = "Are you expected to graduate with a Bachelor's or Master's degree within the eligibility dates specified in the job posting?";

describe("statedGraduationWindow (Track 208)", () => {
  it("reads the one window a posting states, by month", () => {
    expect(statedGraduationWindow(POSTING_TEXT)).toEqual({ earliest: "2027-12", latest: "2029-05" });
    expect(statedGraduationWindow("Candidates graduating Dec. 2027 - May 2029 are eligible.")).toEqual({ earliest: "2027-12", latest: "2029-05" });
    expect(statedGraduationWindow("Expected graduation: 12/2027 - 05/2029")).toEqual({ earliest: "2027-12", latest: "2029-05" });
    expect(statedGraduationWindow("Must be graduating between December 2027 and May 2029.\nAgain: graduating between December 2027 and May 2029.")).toEqual({ earliest: "2027-12", latest: "2029-05" });
  });

  it("gives null for seasons, several windows, another year, a reversed window, or none", () => {
    expect(statedGraduationWindow("Must be graduating between Fall 2027 and Spring 2029.")).toBeNull();
    expect(statedGraduationWindow("Bachelor's students graduating between December 2027 and May 2029.\nMaster's students graduating between December 2027 and December 2028.")).toBeNull();
    expect(statedGraduationWindow("Must be graduating between December 2027 and May 2029.\nClass of 2028 preferred.")).toBeNull();
    expect(statedGraduationWindow("Must be graduating between May 2029 and December 2027.")).toBeNull();
    expect(statedGraduationWindow("Fixture Bank builds software for its customers.")).toBeNull();
    expect(statedGraduationWindow("Recent graduates welcome.")).toBeNull();
  });
});

describe("statedProgramDates (Track 208)", () => {
  it("reads the one set of internship dates with the largest stated length", () => {
    expect(statedProgramDates(POSTING_TEXT)).toEqual({ start: "2027-05-25", end: "2027-07-30", weeks: 11 });
    expect(statedProgramDates("Internship dates: June - August 2027")).toEqual({ start: "2027-06-01", end: "2027-08-31" });
  });

  it("gives null for a second range, no year, other dates, or no internship sentence", () => {
    expect(statedProgramDates(`${POSTING_TEXT}\nThe internship runs June 1 - August 14, 2027.`)).toBeNull();
    expect(statedProgramDates("- Internship Program Timing: May 25 - July 30")).toBeNull();
    expect(statedProgramDates("Applications are accepted September 1 - October 31, 2026 for the internship.")).toBeNull();
    expect(statedProgramDates("- Internship Program Timing: May 25 - July 30, 2027 (tentative)\nInterns start June 7, 2027.")).toBeNull();
    expect(statedProgramDates(" Time Away: Program starts at 20 paid time off days in addition to 11 paid holidays (time off days are prorated based on start date).")).toBeNull();
  });
});

describe("postingGraduationWindowQuestion (Track 208)", () => {
  it("reads the degree levels a window question names", () => {
    expect(postingGraduationWindowQuestion(Q2)?.levels.sort()).toEqual(["bachelor", "master"]);
    expect(postingGraduationWindowQuestion("Will you graduate within the graduation window listed in the job description?")).toEqual({ levels: [] });
    expect(postingGraduationWindowQuestion("Will you graduate with a graduate degree within the eligibility dates specified in the job posting?")?.levels.sort()).toEqual(["doctorate", "master"]);
  });

  it("refuses questions that are not about the posting's window", () => {
    for (const question of [
      "When do you expect to graduate?",
      "Are you graduating between December 2027 and May 2029?",
      "Have you graduated from high school?",
      "Are you not expected to graduate within the eligibility dates specified in the job posting?",
      "What is your expected graduation date?"
    ]) expect(postingGraduationWindowQuestion(question), question).toBeNull();
  });
});

describe("fullDurationQuestion (Track 208)", () => {
  it("reads whole-internship availability wordings", () => {
    for (const question of [
      Q1,
      "Are you available for the entire duration of the internship program?",
      "Can you commit to the full length of the internship?"
    ]) expect(fullDurationQuestion(question), question).toBe(true);
  });

  it("refuses dated, length-stating, relocation, full-time, and negated wordings", () => {
    for (const question of [
      "Are you available for the entire duration of the internship? (June 1st to August 31st)",
      "Are you available for the full duration of a 12-week internship?",
      "Are you available and willing to relocate to the site location for the full duration of the internship?",
      "Are you available to work full-time for the full duration of the internship?",
      "Are you not available for the full duration of the internship?"
    ]) expect(fullDurationQuestion(question), question).toBe(false);
  });
});

describe("comparisons (Track 208)", () => {
  it("compares a graduation date with the window by month, inclusive", () => {
    const window = { earliest: "2027-12", latest: "2029-05" };
    expect(graduationInWindow("2027-12-15", window)).toBe(true);
    expect(graduationInWindow("2029-05-20", window)).toBe(true);
    expect(graduationInWindow("2027-11-30", window)).toBe(false);
    expect(graduationInWindow("2029-06-01", window)).toBe(false);
  });

  it("needs saved availability to cover the dates and the stated length", () => {
    const program = { start: "2027-05-25", end: "2027-07-30" };
    expect(availabilityCoversProgram({ start: "2027-05-17", end: "2027-08-13" }, program)).toBe(true);
    expect(availabilityCoversProgram({ start: "2027-05-26", end: "2027-08-13" }, program)).toBe(false);
    expect(availabilityCoversProgram({ start: "2027-05-17", end: "2027-07-29" }, program)).toBe(false);
    expect(availabilityCoversProgram({ start: "2027-05-17", end: "2027-08-08" }, { ...program, weeks: 11 })).toBe(false);
    expect(availabilityCoversProgram({ start: "2027-05-17", end: "2027-08-09" }, { ...program, weeks: 11 })).toBe(true);
  });

  it("reads the saved degree's level", () => {
    expect(degreeLevelOf("B.S. Computer Science")).toBe("bachelor");
    expect(degreeLevelOf("Master of Science in Data Science")).toBe("master");
    expect(degreeLevelOf("")).toBeNull();
  });
});
