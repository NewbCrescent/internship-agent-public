import { describe, expect, it } from "vitest";

import type { JobPosting } from "@internship-agent/domain";
import { DeterministicQuestionMapper } from "@internship-agent/agent";

import { postingQuestionContext } from "../../packages/agent/src/saved-answers";

/**
 * (Track 208) Held-question wordings about the posting's own graduation window and internship dates (fixture: captured
 * 2026-12-08, the stored pause labels of a held Workday run; the posting text is synthetic, modelled on its stored
 * snapshot lines, for a fictional company). Near misses keep their present handling.
 */

const mapper = new DeterministicQuestionMapper();
const Q1 = "Are you available to work for the full duration of the internship (listed in the job posting)?";
const Q2 = "Are you expected to graduate with a Bachelor's or Master's degree within the eligibility dates specified in the job posting?";
const wrap = (label: string) => `How should "${label}" be answered? AI review: The candidate must confirm this.`;

const POSTING_TEXT = [
  "Interning within Technology at Fixture Bank means joining a team. Throughout the duration of the 11-week program, you'll build software.",
  " Eligibility Window:",
  "- Must be graduating between December 2027 and May 2029",
  "- Internship Program Timing: May 25 - July 30, 2027 (tentative)",
  " Required qualifications.",
  "- Available for the full duration of the internship program.",
  " Time Away: Program starts at 20 paid time off days in addition to 11 paid holidays (time off days are prorated based on start date)."
].join("\n");

const NEAR_MISSES = [
  "Are you available and willing to relocate to the site location for the full duration of a 12-consecutive-week, in-person internship starting between May and July?",
  "Are you available for the entire duration of the internship? (June 1st to August 31st)",
  "Will you be physically located in the United States and available for the full internship, June 7–August 13, 2027?",
  "Are you available to work full-time for the full duration of the internship?",
  "Are you (or have you been) actively involved in a student organization while in college?",
  "Have you actively or previously volunteered on campus or within your community?",
  "Have you previously completed an internship with Fixture Bank?"
];

describe("posting graduation window and full duration (Track 208)", () => {
  it("maps the graduation-window wording to its built key, in the application's channel scope", async () => {
    expect(await mapper.map(Q2)).toMatchObject({ status: "MAPPED", key: "graduation_in_posting_window", scope: { kind: "global" }, method: "deterministic" });
    expect(await mapper.map(Q2, { applicationChannel: "handshake_internal" }))
      .toMatchObject({ status: "MAPPED", key: "graduation_in_posting_window", scope: { kind: "application_channel", channel: "handshake_internal" } });
  });

  it("maps the full-duration wording to its built key, with or without stated posting dates", async () => {
    expect(await mapper.map(Q1)).toMatchObject({ status: "MAPPED", key: "available_for_posting_dates", scope: { kind: "global" }, method: "deterministic" });
    const context = postingQuestionContext({ companyName: "Fixture Bank", locations: [], title: "Summer 2027 Internship – Technology – Software Engineering", snapshot: { normalizedText: POSTING_TEXT } as JobPosting["snapshot"] });
    expect(await mapper.map(Q1, context)).toMatchObject({ status: "MAPPED", key: "available_for_posting_dates" });
    expect(await mapper.map(Q2, context)).toMatchObject({ status: "MAPPED", key: "graduation_in_posting_window" });
  });

  it("maps the question inside the planner's pause wrapper to the same key", async () => {
    expect(await mapper.map(wrap(Q1))).toMatchObject({ status: "MAPPED", key: "available_for_posting_dates" });
    expect(await mapper.map(wrap(Q2))).toMatchObject({ status: "MAPPED", key: "graduation_in_posting_window" });
  });

  it("never maps near misses to the two built keys", async () => {
    for (const question of NEAR_MISSES) {
      const mapping = await mapper.map(question, { companyName: "Fixture Bank" });
      expect(mapping.status === "MAPPED" ? mapping.key : null, question).not.toBe("graduation_in_posting_window");
      expect(mapping.status === "MAPPED" ? mapping.key : null, question).not.toBe("available_for_posting_dates");
    }
    expect(await mapper.map("Are you available to work full-time for the full duration of the internship?"))
      .toMatchObject({ status: "MAPPED", key: "available_full_time" });
  });

  it("puts the posting's stated window and internship dates in the question context", () => {
    const posting = { companyName: "Fixture Bank", compensation: null, locations: [], title: "Summer 2027 Internship – Technology – Software Engineering" };
    const context = postingQuestionContext({ ...posting, snapshot: { normalizedText: POSTING_TEXT } as JobPosting["snapshot"] });
    expect(context.postingGraduationWindow).toEqual({ earliest: "2027-12", latest: "2029-05" });
    expect(context.postingProgramDates).toEqual({ start: "2027-05-25", end: "2027-07-30", weeks: 11 });
    const bare = postingQuestionContext(posting);
    expect(bare.postingGraduationWindow).toBeUndefined();
    expect(bare.postingProgramDates).toBeUndefined();
  });
});
