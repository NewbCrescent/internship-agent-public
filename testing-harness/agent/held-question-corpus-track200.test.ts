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

// Track 201 (2026-12-07), fixture: modelled. Work authorization, unrestricted or any-employer authorization, or sponsorship beside a
// clearance, a clearance level, or a polygraph; synthetic wordings, fictional company, no saved value.
describe("mapper: work authorization or sponsorship beside a clearance never maps to a work-authorization fact (Track 201)", () => {
  it("holds a combined work-authorization and clearance question", async () => {
    for (const question of [
      "Are you authorized to work in the U.S. and do you hold an active security clearance?",
      "Are you legally authorized to work in the United States and able to obtain a Secret clearance?",
      "Do you have U.S. work authorization and an active TS/SCI with polygraph?",
      "Are you eligible to work in the U.S. and do you hold an active TS/SCI?",
      "Do you have current authorization to work in the United States and an active Top Secret?",
      "Are you authorized to work in the United States? (Public Trust required)",
      "Are you a U.S. person under ITAR, authorized to work in the United States, with an active clearance?",
      "This position requires an active Secret clearance. Are you authorized to work in the United States?",
      "This position requires U.S. work authorization and an active clearance. Do you meet these requirements?",
      "Are you legally eligible to work in the United States and eligible for a security clearance?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds a combined sponsorship and clearance question", async () => {
    for (const question of [
      "Will you require sponsorship now or in the future, and do you hold an active clearance?",
      "Will you require visa sponsorship? This position requires an active Secret clearance.",
      "Do you require sponsorship for a security clearance?",
      "Do you currently hold an active security clearance, or would you need sponsorship?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds an unrestricted or any-employer authorization question that names a clearance level or polygraph", async () => {
    for (const question of [
      "Do you have the unrestricted right to work in the United States and an active TS/SCI with polygraph?",
      "Security Clearance: Are you authorized to work in the United States for any employer?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("sends the question asked after a work-authorization and clearance requirement to the one clearance fact it names", async () => {
    expect(await keyOf("This position requires U.S. work authorization and an active clearance. Do you hold an active clearance?")).toBe("holds_security_clearance");
    expect(await keyOf("This role requires authorization to work in the United States and the ability to obtain a Secret clearance. Are you eligible for a security clearance?")).toBe("security_clearance_eligible");
    expect(await keyOf("This position requires an active clearance. Are you authorized to work in the U.S. and do you hold an active clearance?")).toBe("AMBIGUOUS");
  });

  it("keeps work-authorization questions with no clearance word, and clearance-only questions, as before", async () => {
    expect(await keyOf("Are you authorized to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Will you require sponsorship now or in the future?")).toBe("requires_sponsorship");
    expect(await keyOf("Employment Eligibility Information: Are you authorized to work in the United States for any employer?")).toBe("unrestricted_us_work_authorization");
    for (const question of ["Are you eligible to work on projects requiring a security clearance?", "Do you have current clearance to work in the United States?"]) {
      expect(["authorized_to_work", "unrestricted_us_work_authorization", "requires_sponsorship"], question).not.toContain(await keyOf(question));
    }
  });
});

// Track 202 (2026-12-07), fixture: modelled. U.S. citizenship or residence status beside work authorization or sponsorship;
// synthetic wordings, no saved value.
describe("mapper: citizenship beside work authorization or sponsorship is never answered from one saved fact (Track 202)", () => {
  it("holds a Yes/No question asking citizenship or residence status and work authorization together", async () => {
    for (const question of [
      "Are you a U.S. citizen and authorized to work in the United States?",
      "Are you authorized to work in the U.S. and a U.S. citizen?",
      "Are you a U.S. citizen and legally eligible to work in the United States?",
      "Are you a U.S. citizen and eligible to work?",
      "Are you a U.S. citizen or permanent resident and authorized to work in the United States?",
      "Are you a lawful permanent resident and authorized to work in the U.S.?",
      "Are you a U.S. citizen with authorization to work in the United States?",
      "Are you a U.S. person under ITAR and authorized to work in the United States?",
      "Are you a U.S. person or otherwise authorized to work in the United States?",
      "Are you a U.S. citizen and authorized to work in the U.S.: Yes/No"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds citizenship or residence status beside sponsorship, whichever way it is phrased", async () => {
    for (const question of [
      "Are you a U.S. citizen, or will you require sponsorship?",
      "Are you a U.S. citizen and will you not require sponsorship now or in the future?",
      "Will you require sponsorship? This position requires U.S. citizenship.",
      "Do you require visa sponsorship, or are you a U.S. citizen or permanent resident?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("holds a question that refers back to a heading or requirement naming both", async () => {
    for (const question of [
      "This position requires U.S. citizenship and work authorization. Do you meet these requirements?",
      "U.S. Citizenship and Work Authorization: Do you meet these requirements?"
    ]) {
      expect(await keyOf(question), question).toBe("AMBIGUOUS");
    }
  });

  it("reads the question actually asked after a citizenship or work-authorization heading or requirement sentence", async () => {
    expect(await keyOf("U.S. Citizenship: Are you authorized to work in the United States for any employer?")).toBe("unrestricted_us_work_authorization");
    expect(await keyOf("U.S. Citizenship: Are you legally authorized to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Citizenship: Are you legally eligible to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("U.S. Citizenship: Are you eligible to work?")).toBe("authorized_to_work");
    expect(await keyOf("This position requires U.S. citizenship. Are you legally eligible to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("This position requires U.S. citizenship. Will you now or in the future require sponsorship?")).toBe("requires_sponsorship");
    expect(await keyOf("This position requires U.S. work authorization. Are you a U.S. citizen?")).toBe("us_citizen");
  });

  it("keeps the reviewed disjunction and single-condition questions", async () => {
    expect(await keyOf("Are you a U.S. citizen or otherwise authorized to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Are you a U.S. citizen?")).toBe("us_citizen");
    expect(await keyOf("Are you authorized to work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Will you require sponsorship now or in the future?")).toBe("requires_sponsorship");
    expect(await keyOf("This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?")).toBe("us_citizen");
  });
});
