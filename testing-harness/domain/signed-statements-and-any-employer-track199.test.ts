import { describe, expect, it } from "vitest";

import { anyEmployerAuthorizationQuestion, classifyStandingStatement, factGroupsOf, isSignedStatement } from "@internship-agent/domain";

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
