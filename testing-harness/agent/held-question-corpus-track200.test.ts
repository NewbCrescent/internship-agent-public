import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";

/**
 * Track 200 regression corpus (2026-12-07): clearance requirements, alone or beside U.S. citizenship, worded without a
 * security, level, or government word. The wordings are modelled (fixture: modelled), not captured from a page; the company
 * name is fictional and no saved value appears.
 */

const mapper = new DeterministicQuestionMapper();
const SELECT = { postingCountryCode: "US", companyName: "Fixture Robotics", fieldKind: "select" } as const;
const keyOf = async (question: string): Promise<string> => {
  const mapped = await mapper.map(question, SELECT);
  return mapped.status === "MAPPED" ? mapped.key : mapped.status;
};

describe("mapper: citizenship beside a clearance never maps to a citizenship fact (Track 200)", () => {
  it("holds a combined citizenship and clearance requirement", async () => {
    for (const question of [
      "This position requires U.S. citizenship and an active clearance. Do you meet these requirements?",
      "This position requires U.S. citizenship and an active Secret clearance. Do you meet these requirements?",
      "This role requires U.S. citizenship and a current clearance. Do you meet these requirements?",
      "Are you a U.S. citizen with an active clearance?",
      "Are you a U.S. citizen with a current clearance?",
      "Are you a U.S. citizen who can hold or obtain an interim clearance?",
      "Must be a U.S. citizen able to obtain a clearance. Do you meet this requirement?",
      "Candidates must be U.S. citizens and must hold, possess, or maintain a clearance. Do you meet this requirement?",
      "U.S. citizenship and the ability to obtain a clearance are required. Do you meet these requirements?",
      "U.S. citizenship and clearance eligibility are required. Do you meet these requirements?",
      "Do you possess a valid clearance and U.S. citizenship?",
      "Are you a U.S. citizen with an active Confidential clearance?",
      "U.S. Citizen with active clearance"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds citizenship beside a bare clearance, a clearance level, or a polygraph", async () => {
    for (const question of [
      "Are you a U.S. citizen with a clearance?",
      "Are you a U.S. citizen holding an active TS/SCI with polygraph?",
      "Are you a U.S. citizen with an active Top Secret?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds the other citizenship-family wordings beside a clearance", async () => {
    for (const question of [
      "Are you a U.S. person with an active clearance?",
      "Are you a U.S. citizen or permanent resident with an active clearance?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });
});

describe("mapper: a clearance requirement goes to the one clearance fact that settles it (Track 200)", () => {
  it("maps a clearance requirement with no security word to the clearance fact", async () => {
    expect(await keyOf("Do you hold an active clearance (Requires U.S. Citizenship)?")).toBe("holds_security_clearance");
    expect(await keyOf("Are you able to obtain and maintain a clearance (Requires U.S. Citizenship)?")).toBe("security_clearance_eligible");
    expect(await keyOf("Do you have an active clearance?")).toBe("holds_security_clearance");
    expect(await keyOf("Are you eligible for a clearance?")).toBe("security_clearance_eligible");
    expect(
      await keyOf("This position requires U.S. citizenship and an active clearance. Do you currently hold an active clearance?")
    ).toBe("holds_security_clearance");
    expect(await mapper.map("Do you have an active clearance?", SELECT)).toMatchObject({
      status: "MAPPED",
      key: "holds_security_clearance",
      scope: { kind: "global" },
      method: "deterministic"
    });
  });

  it("keeps a citizenship-only question after a citizenship and clearance requirement on us_citizen", async () => {
    // Boundary (Track 199's rule): the question after the requirement sentence asks citizenship alone.
    expect(await keyOf("This position requires U.S. citizenship and an active clearance. Are you a U.S. citizen?")).toBe("us_citizen");
  });
});

describe("mapper: a clearance that is not a security clearance stays out of the clearance facts (Track 200)", () => {
  it("does not map a medical or work clearance to a security clearance fact", async () => {
    for (const question of ["Do you have an active medical clearance?", "Do you have current clearance to work in the United States?"]) {
      expect(["holds_security_clearance", "security_clearance_eligible"], question).not.toContain(await keyOf(question));
    }
  });
});
