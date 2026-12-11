import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import type { QuestionContext, QuestionMapping } from "@internship-agent/domain";

import { asksForProof, withProofAndConditionHolds } from "../../packages/agent/src/proof-and-condition-holds";

/**
 * (Track 222) Citizenship and work-authorization wordings a saved answer does not settle: a question asking whether you can
 * provide proof, documentation, or verification is left unmapped, a citizenship clause joined to another condition and an
 * answering instruction that sets a condition on Yes hold, and plain questions, proof notices beside them, and Track 214's
 * kept wordings keep their mapping. fixture: modelled (wordings from the Track 214 rechecker's probes and stored pause labels,
 * not a DOM capture); every company name is fictional.
 */

const mapper = new DeterministicQuestionMapper();
const SELECT: QuestionContext = { postingCountryCode: "US", companyName: "Fixture Co", fieldKind: "select" };
const RADIO: QuestionContext = { ...SELECT, fieldKind: "radio" };
const clipped = (label: string) => `${label.slice(0, 299)}…`;

const IRCA = "As required by the Immigration Reform and Control Act of 1986 (IRCA), Fixture Motors has a legal obligation to employ only persons who can establish identity and authorization to work in the United States. The responsibility to comply with the IRCA is very important to Fixture Motors. Do you currently have unrestricted employment authorization that will allow you to work with any employer in the United States for an unlimited duration?";
const ELIGIBLE_NOTICE = "Are you legally eligible for employment in the United States? In compliance with federal law, all persons hired will be required to verify identity and eligibility to work in the United States and to complete the required employment eligibility verification document upon hire. Fixture Probe Inc. dba Fixture Probe Systems® participates in E-Verify and will provide the federal government with your Form I-9 information to confirm that you are authorized to work in the U.S..";
const YES_IF_CITIZEN = "Due to the nature of our work, it is required that all employees/candidates be US citizens. Please respond \"yes\" if you are a U.S. citizen and \"no\" if you are not. Thank you!";

const heldBy222 = (mapping: QuestionMapping, status: "UNMAPPED" | "AMBIGUOUS") =>
  mapping.status === status && mapping.reason.startsWith("(Track 222)");
const citizen = { status: "MAPPED", key: "us_citizen", scope: { kind: "global" } };
const authorizedUs = { status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" } };

describe("proof or documentation asked is left with the candidate (Track 222)", () => {
  it("leaves each proof, documentation, and verification wording unmapped", async () => {
    const cases: [string, QuestionContext][] = [
      ["Are you able to provide proof of U.S. citizenship?", SELECT],
      ["Can you provide documentation of U.S. citizenship?", SELECT],
      ["Can you provide proof of citizenship?", SELECT],
      ["Will you be able to provide proof of your U.S. citizenship upon hire?", RADIO],
      ["Citizenship: Are you able to provide proof of U.S. citizenship?", SELECT],
      ["This position requires government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?", SELECT],
      ["Proof of U.S. Citizenship", SELECT],
      ["You may be required to provide proof of U.S. citizenship.", RADIO],
      ["Can you provide documentation for the ITAR and EAR requirement above?", SELECT],
      ["Can you provide verification of both your identity and authorization to work in the United States, to the extent required by law?", SELECT]
    ];
    for (const [question, context] of cases) {
      const mapping = await mapper.map(question, context);
      expect(heldBy222(mapping, "UNMAPPED"), `${question} -> ${JSON.stringify(mapping)}`).toBe(true);
    }
  });
});

describe("a citizenship clause joined to another condition holds (Track 222)", () => {
  it("holds each conjoined citizenship wording", async () => {
    const cases: [string, QuestionContext][] = [
      ["Please respond \"yes\" if you are a U.S. citizen and live in Texas.", RADIO],
      ["Are you a U.S. citizen and a Texas resident?", SELECT],
      ["Are you a citizen of the United States and over 18?", SELECT],
      ["Are you a U.S. citizen living in Texas?", SELECT],
      ["I am a U.S. citizen and reside in Texas.", RADIO],
      ["Are you a US citizen and do you reside in the state of Texas?", SELECT]
    ];
    for (const [question, context] of cases) {
      const mapping = await mapper.map(question, context);
      expect(heldBy222(mapping, "AMBIGUOUS"), `${question} -> ${JSON.stringify(mapping)}`).toBe(true);
    }
  });
});

describe("a condition on Yes holds (Track 222)", () => {
  it("holds each Select-yes-only-if wording", async () => {
    for (const question of [
      "Are you legally eligible for employment in the United States? Select yes only if you can provide proof of eligibility upon hire.",
      "Are you authorized to work in the United States? Select yes only if you can provide proof upon hire."
    ]) {
      const mapping = await mapper.map(question, RADIO);
      expect(heldBy222(mapping, "AMBIGUOUS"), `${question} -> ${JSON.stringify(mapping)}`).toBe(true);
    }
  });
});

describe("plain questions and notices keep their mapping (Track 222)", () => {
  it("keeps plain citizenship and work-authorization questions and proof notices beside them", async () => {
    expect(await mapper.map("Are you a U.S. citizen?", SELECT)).toMatchObject(citizen);
    expect(await mapper.map("Are you legally eligible for employment in the United States?", SELECT)).toMatchObject(authorizedUs);
    expect(await mapper.map("3. Are you legally eligible for employment in the United States? (Proof of identity and employment eligibility will be required within 3 days of hire).", {})).toMatchObject(authorizedUs);
    expect(await mapper.map("Hired candidates will be asked to bring proof of citizenship on their first day of work. Are you a U.S. citizen?", SELECT)).toMatchObject(citizen);
    expect(await mapper.map("Are you a U.S. citizen? Proof of citizenship will be required upon hire.", SELECT)).toMatchObject(citizen);
    expect(await mapper.map(YES_IF_CITIZEN, RADIO)).toMatchObject(citizen);
    expect(await mapper.map("Are you a U.S. citizen or permanent resident?", SELECT)).toMatchObject({ status: "MAPPED", key: "us_citizen_or_permanent_resident" });
    expect(await mapper.map("Are you a U.S. citizen and/or permanent resident?", SELECT)).toMatchObject({ status: "MAPPED", key: "us_citizen_or_permanent_resident" });
    expect(await mapper.map("This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?", SELECT)).toMatchObject(citizen);
    expect(await mapper.map("Proof of citizenship will be required upon hire. Please select your citizenship status.", SELECT)).toMatchObject(citizen);
    expect(await mapper.map("This position may require access and/or be exposed to ITAR or EAR export-controlled data. If you fall into one of the below listed categories, you can access or be exposed to export-controlled data without an export license. You will be required to provide proof of your ability to access or be exposed to export-controlled data.", SELECT)).toMatchObject({ status: "MAPPED", key: "us_person_export_controls" });
  });

  it("keeps Track 214's eligibility notice and IRCA wordings, whole and clipped", async () => {
    expect(await mapper.map(ELIGIBLE_NOTICE, RADIO)).toMatchObject(authorizedUs);
    expect(await mapper.map(clipped(ELIGIBLE_NOTICE), RADIO)).toMatchObject(authorizedUs);
    expect(await mapper.map(IRCA, SELECT)).toMatchObject({ status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" } });
    expect(await mapper.map(clipped(IRCA), SELECT)).toMatchObject(authorizedUs);
  });

  it("leaves the holds that already applied with their old reasons", async () => {
    const proofpoint = await mapper.map("Can you, after employment, offer proof of your legal right to work in the U.S.?", SELECT);
    expect(proofpoint.status).toBe("UNMAPPED");
    expect(proofpoint.status === "UNMAPPED" && !proofpoint.reason.startsWith("(Track 222)")).toBe(true);
    const multiGroup = await mapper.map("Some positions with Fixture Health require government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?", SELECT);
    expect(multiGroup.status).toBe("AMBIGUOUS");
    expect(multiGroup.status === "AMBIGUOUS" && !multiGroup.reason.startsWith("(Track 222)")).toBe(true);
  });
});

describe("proof-and-condition-holds (Track 222)", () => {
  it("reads a proof ask and nothing else as one", () => {
    expect(asksForProof("Can you, after employment, offer proof of your legal right to work in the U.S.?")).toBe(true);
    expect(asksForProof("Are you a U.S. citizen?")).toBe(false);
  });

  it("returns any other key's mapping and any non-MAPPED result unchanged", () => {
    const referral: QuestionMapping = { status: "MAPPED", key: "how_heard", scope: { kind: "global" }, confidence: 0.9, method: "deterministic", explanation: "fixture" };
    expect(withProofAndConditionHolds("Are you able to provide proof of your referral?", referral)).toBe(referral);
    const ambiguous: QuestionMapping = { status: "AMBIGUOUS", reason: "fixture" };
    expect(withProofAndConditionHolds("Are you able to provide proof of U.S. citizenship?", ambiguous)).toBe(ambiguous);
  });
});
