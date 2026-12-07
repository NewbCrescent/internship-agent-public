import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";

/**
 * Track 199 regression corpus (2026-12-07): a Greenhouse application's held legal questions (modelled on a public
 * posting's question texts, not a DOM capture). Company names are fictional (Fixture Robotics); no saved value appears.
 */

const mapper = new DeterministicQuestionMapper();
const SELECT = { postingCountryCode: "US", companyName: "Fixture Robotics", fieldKind: "select" } as const;
const TEXT = { postingCountryCode: "US", companyName: "Fixture Robotics", fieldKind: "text" } as const;

describe("mapper: a citizenship question after a requirement note (Track 199)", () => {
  it("maps the question after a government-contract requirement note to us_citizen", async () => {
    const question = "This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?";
    expect(await mapper.map(question, SELECT)).toMatchObject({ status: "MAPPED", key: "us_citizen", scope: { kind: "global" }, method: "deterministic" });
  });

  it("keeps a question after a requirement note that names several groups or none on hold", async () => {
    for (const question of [
      "This position requires U.S. citizenship pursuant to a government contract. Do you meet this requirement?",
      "This position requires U.S. citizenship and an active security clearance. Do you meet these requirements?",
      "This position does not require U.S. citizenship under a government contract. Are you a U.S. citizen?"
    ]) {
      expect((await mapper.map(question, SELECT)).status, question).toBe("AMBIGUOUS");
    }
  });
});

describe("mapper: a clearance type list titled only by its type (Track 199)", () => {
  it("maps a 'Security Clearance Type' list to holds_security_clearance", async () => {
    expect(await mapper.map("Security Clearance Type", SELECT)).toMatchObject({ status: "MAPPED", key: "holds_security_clearance", scope: { kind: "global" } });
  });

  it("holds the same title as a text box", async () => {
    expect((await mapper.map("Security Clearance Type", TEXT)).status).toBe("AMBIGUOUS");
  });

  it("keeps a most-recent clearance level list off holds_security_clearance", async () => {
    const mapped = await mapper.map("Most Recent Security Clearance Level", SELECT);
    expect(mapped.status === "MAPPED" ? mapped.key : mapped.status).not.toBe("holds_security_clearance");
  });
});

describe("mapper: work authorization for any employer (Track 199)", () => {
  it("maps the any-employer question after its short heading to unrestricted_us_work_authorization", async () => {
    const question = "Employment Eligibility Information: Are you authorized to work in the United States for any employer?";
    expect(await mapper.map(question, SELECT)).toMatchObject({ status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" } });
  });

  it("leaves the heading alone unmapped", async () => {
    expect((await mapper.map("Employment Eligibility Information", SELECT)).status).toBe("UNMAPPED");
  });

  it("still maps ordinary U.S. work authorization to authorized_to_work", async () => {
    expect(await mapper.map("Are you authorized to work in the United States?", SELECT)).toMatchObject({
      status: "MAPPED",
      key: "authorized_to_work",
      scope: { kind: "country", code: "US" }
    });
  });
});
