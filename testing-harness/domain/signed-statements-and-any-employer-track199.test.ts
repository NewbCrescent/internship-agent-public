import { describe, expect, it } from "vitest";

import { anyEmployerAuthorizationQuestion, anyEmployerPostingCountryQuestion, classifyStandingStatement, factGroupsOf, isSignedStatement } from "@internship-agent/domain";

/**
 * Track 199 (2026-12-07): typed-name signed statements, the conditional-hire exemption from the first-person-fact veto,
 * and "authorized to work … for any employer" as the unrestricted proposition. Statements are synthetic (Fixture
 * Robotics is not a real employer), modelled on a public Greenhouse posting's question texts.
 */

const AUTHORIZATION = [
  "By typing my name above, I certify and affirm that the information provided by me on this application is true and complete to the best of my knowledge, and I understand that any misrepresentation or omission will be grounds for immediate termination.",
  "If I am hired, I understand that either Fixture Robotics or I can terminate my employment at any time, with or without cause or notice.",
  "I agree that any claim arising out of my application or employment will be resolved exclusively by final and binding arbitration."
].join(" ");

describe("isSignedStatement (Track 199)", () => {
  it("reads a statement the typed name or a signature signs", () => {
    expect(isSignedStatement("By typing my name above, I certify that the information I provided is accurate.")).toBe(true);
    expect(isSignedStatement("By signing below, I acknowledge the at-will notice.")).toBe(true);
  });

  it("does not read a plain name box", () => {
    expect(isSignedStatement("Type your full name")).toBe(false);
    expect(isSignedStatement("Legal First Name")).toBe(false);
  });
});

describe("conditional hiring is not a first-person fact (Track 199)", () => {
  it("classifies an accuracy certification with an 'If I am hired' at-will clause and arbitration without a fact veto", () => {
    const classified = classifyStandingStatement(AUTHORIZATION);
    expect(classified.fact).toBe(false);
    expect(classified.groups).toEqual(expect.arrayContaining(["accuracy-certification", "authorization"]));
  });

  it("still vetoes other first-person facts and citizenship", () => {
    expect(factGroupsOf("I am able to work onsite five days a week.")).toContain("first-person-fact");
    expect(factGroupsOf("If I am a U.S. citizen, I will provide proof on my first day.")).toContain("citizenship-export");
  });
});

describe("anyEmployerAuthorizationQuestion (Track 199)", () => {
  it("reads 'authorized to work in the United States for any employer' as the exact unrestricted wording", () => {
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States for any employer?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States for any employer? *")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Employment Eligibility Information: Are you authorized to work in the United States for any employer?")).toBe("exact");
  });

  it("holds other 'for any employer' wordings", () => {
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States for any employer without sponsorship?")).toBe("ambiguous");
  });

  it("keeps the Track 125 wordings and leaves ordinary authorization alone", () => {
    expect(anyEmployerAuthorizationQuestion("Are you legally authorized to work in the United States without restrictions for any employer?")).toBe("exact");
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States?")).toBeNull();
  });
});

describe("anyEmployerAuthorizationQuestion beside a clearance (Track 201)", () => {
  it("reads the any-employer wording after a heading naming a clearance, a level, or a polygraph as a near miss", () => {
    for (const question of [
      "Security Clearance: Are you authorized to work in the United States for any employer?",
      "TS/SCI Eligibility: Are you authorized to work in the United States for any employer?",
      "Polygraph: Are you authorized to work in the United States for any employer?"
    ]) {
      expect(anyEmployerAuthorizationQuestion(question), question).toBe("ambiguous");
    }
    expect(anyEmployerAuthorizationQuestion("Employment Eligibility Information: Are you authorized to work in the United States for any employer?")).toBe("exact");
  });
});

describe("anyEmployerAuthorizationQuestion in the posting's country (Track 204)", () => {
  // Wordings modelled on Underwriters Laboratories' Workday question (2026-12-07); synthetic variants of it.
  const POSTING_COUNTRY = [
    "Are you legally authorized to work for any employer in the country to which you are applying?",
    "Are you legally authorized to work for any employer in the country to which you are applying? *",
    "Are you authorized to work for any employer in the country where this job is located?",
    "Are you authorized to work in the country of this position for any employer?",
    "Are you legally authorized to work for any employer in the country you are applying to?",
    "Are you authorized to work for any employer in the country the job is located in?",
    "Work Authorization: Are you legally authorized to work for any employer in the country to which you are applying?",
    "Are you authorized to legally work for any employer in the country to which you are applying?"
  ];

  it("reads the posting-country wording as the exact any-employer wording", () => {
    for (const question of POSTING_COUNTRY) {
      expect(anyEmployerAuthorizationQuestion(question), question).toBe("exact");
      expect(anyEmployerPostingCountryQuestion(question), question).toBe(true);
    }
  });

  it("reads the U.S.-named wording with \"for any employer\" first as exact, and not as the posting's country", () => {
    const reversed = "Are you legally authorized to work for any employer in the United States?";
    expect(anyEmployerAuthorizationQuestion(reversed)).toBe("exact");
    expect(anyEmployerPostingCountryQuestion(reversed)).toBe(false);
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the United States for any employer?")).toBe("exact");
    expect(anyEmployerPostingCountryQuestion("Are you authorized to work in the United States for any employer?")).toBe(false);
  });

  it("keeps near misses and clearance headings ambiguous", () => {
    for (const question of [
      "Are you legally authorized to work for any employer in the country to which you are applying without sponsorship?",
      "Are you legally authorized to work for any employer in the country where you live?",
      "Are you legally authorized to work for any employer in this country?",
      "Security Clearance: Are you legally authorized to work for any employer in the country to which you are applying?"
    ]) {
      expect(anyEmployerAuthorizationQuestion(question), question).toBe("ambiguous");
    }
    expect(anyEmployerPostingCountryQuestion("Are you legally authorized to work for any employer in the country where you live?")).toBe(false);
  });

  it("leaves ordinary posting-country authorization alone", () => {
    expect(anyEmployerAuthorizationQuestion("Are you authorized to work in the country for which you applied?")).toBeNull();
    expect(anyEmployerPostingCountryQuestion("Are you authorized to work in the country for which you applied?")).toBe(false);
  });
});
