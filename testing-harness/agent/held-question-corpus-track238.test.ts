import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper, reconcileFullQuestion } from "@internship-agent/agent";
import type { QuestionMapping, QuestionResolution } from "@internship-agent/domain";

import { ircaPreambleWorkAuthorization } from "../../packages/agent/src/work-authorization-wordings";

/**
 * (Track 238) Corpus regressions for:
 * 1. "What is your year of graduation?" (Genius Sports Greenhouse run <run id>) -> graduation_date,
 *    preserving Track 236 high-school/secondary-school/GED exclusions and graduation near-miss guards.
 * 2. GDIT run <run id>'s captured clipped IRCA preamble before "Are you legally authorized to work in the United States?",
 *    handled narrowly by ircaPreambleWorkAuthorization without altering reconcileFullQuestion(unmapped, mapped) === AMBIGUOUS.
 * fixture: captured 2026-12-12 (Genius Sports <run id> and GDIT <run id>); no candidate PII.
 */

const mapper = new DeterministicQuestionMapper();
const isGraduationDate = (mapping: QuestionMapping) => mapping.status === "MAPPED" && mapping.key === "graduation_date";

const GDIT_IRCA_LABEL =
  'Under the Immigration Reform and Control Act, the Company employs only individuals who are authorized and eligible to work in the United States. Proof of employment eligibility to work in the United States will be required after hire. As a participant in the Department of Homeland Security ""E-Veri…';

const GDIT_IRCA_FULL_LABEL =
  'Under the Immigration Reform and Control Act, the Company employs only individuals who are authorized and eligible to work in the United States. Proof of employment eligibility to work in the United States will be required after hire. As a participant in the Department of Homeland Security ""E-Verify"" program, the Company confirms the eligibility to work of all new hires by directly accessing DHS and/or Social Security Administration databases. If an individual is unable to demonstrate eligibility to work in the United States, employment will be terminated.Are you legally authorized to work in the United States?';

describe('"What is your year of graduation?" maps to graduation_date (Track 238)', () => {
  it("maps global and handshake_internal scopes", async () => {
    expect(await mapper.map("What is your year of graduation?", {})).toMatchObject({
      status: "MAPPED",
      key: "graduation_date",
      scope: { kind: "global" }
    });
    expect(
      await mapper.map("What is your year of graduation?", { applicationChannel: "handshake_internal" })
    ).toMatchObject({
      status: "MAPPED",
      key: "graduation_date",
      scope: { kind: "application_channel", channel: "handshake_internal" }
    });
  });

  it("preserves Track 236 high-school, secondary-school, and GED exclusions", async () => {
    for (const question of [
      "Year of high school graduation",
      "Please provide your high school graduation date.",
      "Secondary school completion date",
      "GED date",
      "Year of secondary school graduation"
    ]) {
      const mapping = await mapper.map(question, {});
      expect(mapping.status, question).toBe("AMBIGUOUS");
      expect(isGraduationDate(mapping), question).toBe(false);
    }
  });

  it("preserves existing graduation near-miss guards", async () => {
    for (const question of [
      "Have you graduated from college?",
      "Have you recently graduated from an accredited university?",
      "Graduated within the past 12 months?",
      "After you graduate, are you looking for full-time employment?",
      "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment?"
    ]) {
      expect(isGraduationDate(await mapper.map(question, {})), question).toBe(false);
    }
  });
});

describe("GDIT clipped IRCA preamble before plain U.S. work authorization (Track 238)", () => {
  const usMapping = {
    status: "MAPPED" as const,
    key: "authorized_to_work" as const,
    scope: { kind: "country" as const, code: "US" },
    confidence: 0.95,
    method: "deterministic" as const,
    explanation: "fixture"
  };
  const unmapped: QuestionResolution = { status: "UNMAPPED", question: GDIT_IRCA_LABEL, reason: "fixture" };
  const fullResolved: QuestionResolution = {
    status: "RESOLVED",
    question: GDIT_IRCA_FULL_LABEL,
    mapping: usMapping,
    fact: {
      id: "fact-1",
      candidateId: "local-candidate",
      key: "authorized_to_work",
      scope: { kind: "country", code: "US" },
      value: true,
      source: "user",
      sourceDetail: { kind: "profile" },
      confidence: 1,
      reusePolicy: "auto",
      rememberedAt: "2026-12-12T00:00:00.000Z",
      revokedAt: null
    },
    displayAnswer: "Yes"
  };

  it("accepts GDIT run 0856b478's captured IRCA / E-Verify preamble (including DHS and Social Security Administration)", () => {
    expect(
      ircaPreambleWorkAuthorization(
        { label: GDIT_IRCA_LABEL, fullLabel: GDIT_IRCA_FULL_LABEL },
        unmapped,
        fullResolved
      )
    ).toBe(fullResolved);
  });

  it("rejects unrelated, clearance, sponsorship, unrestricted, or question-mark preambles", () => {
    const negatives = [
      // Unrelated CDL requirement
      "Under the Immigration Reform and Control Act, the Company complies with federal law. This role requires a valid commercial driver's license (CDL). Are you legally authorized to work in the United States?",
      // Security clearance
      "Under the Immigration Reform and Control Act, the Company confirms work eligibility via E-Verify. A security clearance is required for this position. Are you legally authorized to work in the United States?",
      // Sponsorship mention
      "Under the Immigration Reform and Control Act, the Company confirms work eligibility via E-Verify. The Company does not offer visa sponsorship. Are you legally authorized to work in the United States?",
      // Unrestricted condition
      "Under the Immigration Reform and Control Act, the Company confirms work eligibility via E-Verify. Work authorization must be unrestricted. Are you legally authorized to work in the United States?",
      // Question mark in preamble
      "Under the Immigration Reform and Control Act, will you be available full-time? E-Verify applies. Are you legally authorized to work in the United States?",
      // Missing IRCA/E-Verify/Form I-9 marker
      "The Company employs only individuals who are eligible to work in the United States. Proof of employment eligibility will be required after hire. Are you legally authorized to work in the United States?"
    ];
    for (const fullLabel of negatives) {
      const clipped = `${fullLabel.slice(0, 299)}…`;
      expect(
        ircaPreambleWorkAuthorization(
          { label: clipped, fullLabel },
          { status: "UNMAPPED", question: clipped, reason: "fixture" },
          { ...fullResolved, question: fullLabel }
        ),
        fullLabel
      ).toBeNull();
    }
  });

  it("preserves Track 152 invariant: reconcileFullQuestion(unmapped, mapped) remains AMBIGUOUS", () => {
    expect(reconcileFullQuestion(unmapped, fullResolved).status).toBe("AMBIGUOUS");
  });
});
