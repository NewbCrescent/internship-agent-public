import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import type { QuestionContext, QuestionMapping } from "@internship-agent/domain";

/**
 * (Track 226) A held government-service question about the candidate alone (no relative, spouse, household, employer, open,
 * or negated wording) stays AMBIGUOUS but is flagged answeredByWording, so the candidate's saved answer to that exact
 * wording may answer it; every other held or ambiguous reading carries no flag.
 * fixture: captured 2026-12-12 (the Coinbase wording from a stored pause label); every company name is fictional.
 */

const mapper = new DeterministicQuestionMapper();
const SELECT: QuestionContext = { companyName: "Fixture Exchange", fieldKind: "select" };

const OFFICIAL = "Are you a current government official or were you a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?";
const PAST_EMPLOYEE = "Are you a current or past employee of a International, Federal, State or Local Government entity or agency?";

const flagOf = (mapping: QuestionMapping): boolean | undefined =>
  mapping.status === "AMBIGUOUS" ? mapping.answeredByWording : undefined;

describe("a held government question about the candidate alone is flagged answeredByWording (Track 226)", () => {
  it("flags the Coinbase government-official wording", async () => {
    expect(await mapper.map(OFFICIAL, SELECT)).toMatchObject({ status: "AMBIGUOUS", answeredByWording: true });
  });

  it("flags a current-or-past international, federal, state, or local government employee wording", async () => {
    expect(await mapper.map(PAST_EMPLOYEE, SELECT)).toMatchObject({ status: "AMBIGUOUS", answeredByWording: true });
  });

  it("never flags an open question, a contractor wording naming parents, or a non-government ambiguity", async () => {
    const cases = [
      "Have you or your parents ever worked for a government contractor?",
      "Which government-controlled companies have you worked for?",
      "Are you willing to relocate?"
    ];
    for (const question of cases) {
      const mapping = await mapper.map(question, SELECT);
      expect(mapping.status, question).not.toBe("MAPPED");
      expect(flagOf(mapping), question).toBeUndefined();
    }
  });

  it("leaves spouse and family wordings to Track 169's relatives rules, never flagged", async () => {
    const cases = [
      "Have you or your spouse ever been employed by a government-controlled company?",
      "Are you or any immediate family member a current or former government official, including employees of government-controlled companies?",
      "Have you or your spouse been a government official in the last five years (e.g., employee of a government-controlled company)?"
    ];
    for (const question of cases) {
      const mapping = await mapper.map(question, SELECT);
      expect(mapping, question).toMatchObject({ status: "MAPPED", key: "relative_government_employee" });
      expect(flagOf(mapping), question).toBeUndefined();
    }
  });
});
