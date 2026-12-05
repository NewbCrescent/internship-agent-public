import { describe, expect, it } from "vitest";

import {
  candidateFactSchema,
  DERIVED_STANDARD_KEYS,
  experienceNamesEmployer,
  factDefinitions,
  STANDARD_ANSWER_KEYS,
  standardAnswerOption,
  WORK_HISTORY_ENTAILMENTS,
  workHistoryCurrentEmployment,
  workHistoryPreviousEmployment,
  type CandidateFactKey,
  type WorkHistoryEntry
} from "@internship-agent/domain";

/**
 * (Track 165) The candidate's 2026-12-05 statements, "I have not worked at a government-owned company" and "my work
 * history is complete", as facts, and the two hand-written work-history entailments. All companies are fictional.
 */
const NEW_KEYS: Array<{ key: CandidateFactKey; sensitivity: "sensitive" | "standard"; derived: boolean }> = [
  { key: "government_owned_company_employment_ever", sensitivity: "sensitive", derived: false },
  { key: "government_service_or_owned_entity_ever", sensitivity: "sensitive", derived: true },
  { key: "work_history_complete", sensitivity: "standard", derived: false },
  { key: "currently_employed", sensitivity: "standard", derived: true }
];

function fact(key: CandidateFactKey, value: boolean, source: "user" | "verified_evidence" = "user") {
  const definition = factDefinitions[key];
  return candidateFactSchema.safeParse({
    id: "fact-165",
    candidateId: "candidate-1",
    key,
    scope: { kind: "global" },
    value,
    valueType: definition.valueType,
    source,
    sourceDetail: { kind: "profile" },
    confidence: 1,
    sensitivity: definition.sensitivity,
    reusePolicy: definition.reusePolicy,
    rememberedAt: "2026-12-05T12:00:00.000Z",
    createdAt: "2026-12-05T12:00:00.000Z",
    supersededAt: null,
    supersededById: null,
    revokedAt: null
  });
}

const entry = (company: string, current = false, workRow = true): WorkHistoryEntry => ({ company, current, workRow });

describe("(Track 165) fact definitions", () => {
  it("defines the four keys as global, explicitly user-given, automatically reused booleans", () => {
    for (const { key, sensitivity } of NEW_KEYS) {
      const definition = factDefinitions[key];
      expect(definition.valueType, key).toBe("boolean");
      expect(definition.allowedScopes, key).toEqual(["global"]);
      expect(definition.sensitivity, key).toBe(sensitivity);
      expect(definition.reusePolicy, key).toBe("auto");
      expect(definition.explicitUserSourceRequired, key).toBe(true);
      expect(fact(key, false).success, key).toBe(true);
      expect(fact(key, false, "verified_evidence").success, key).toBe(false);
    }
  });

  it("lists all four as standard answers and builds the two derived ones at resolve time", () => {
    for (const { key, derived } of NEW_KEYS) {
      expect(STANDARD_ANSWER_KEYS.has(key), key).toBe(true);
      expect(DERIVED_STANDARD_KEYS.has(key), key).toBe(derived);
    }
  });

  it("names exactly two work-history entailments", () => {
    expect(WORK_HISTORY_ENTAILMENTS.map((rule) => rule.id)).toEqual([
      "previously_worked_here_from_complete_history",
      "currently_employed_from_complete_history"
    ]);
  });
});

describe("(Track 165) workHistoryPreviousEmployment", () => {
  const base = { complete: true, entries: [entry("Example Tutoring Co")], companyName: "Fixture Labs", question: "Have you ever worked for Fixture Labs?" };

  it("answers No only from a complete history with no role at the posting's company", () => {
    expect(workHistoryPreviousEmployment(base)).toEqual({ answer: false });
    expect(workHistoryPreviousEmployment({ ...base, complete: false })).toHaveProperty("hold");
  });

  it("holds when an entry names the company, the site's tenant, or a company the question names", () => {
    expect(workHistoryPreviousEmployment({ ...base, entries: [entry("Fixture Labs Inc")] })).toHaveProperty("hold");
    expect(workHistoryPreviousEmployment({ ...base, entries: [entry("Other Fixture Corp")], question: "Have you ever worked for Fixture Labs or Other Fixture Corp?" }))
      .toHaveProperty("hold");
    expect(workHistoryPreviousEmployment({ ...base, companyName: null, employerSite: "fixturelabs", question: "Have you ever worked here?", entries: [entry("Fixture Labs")] }))
      .toHaveProperty("hold");
    expect(workHistoryPreviousEmployment({ ...base, companyName: null, employerSite: "fixturelabs", question: "Have you ever worked here?" })).toEqual({ answer: false });
    expect(workHistoryPreviousEmployment({ ...base, companyName: "Fixture Brands", question: "Have you ever worked for Fixture Brands?", entries: [entry("Fixture Energy")] }))
      .toHaveProperty("hold");
  });

  it("holds related companies, other kinds of work, and applying", () => {
    for (const question of [
      "Have you ever worked for Fixture Labs or any of its subsidiaries?",
      "Have you ever worked for Fixture Labs as a contractor?",
      "Have you ever applied to or worked for Fixture Labs?"
    ]) {
      expect(workHistoryPreviousEmployment({ ...base, question }), question).toHaveProperty("hold");
    }
  });

  it("never holds on the posting company's own name", () => {
    expect(workHistoryPreviousEmployment({ ...base, companyName: "Fixture Partners", question: "Have you ever worked for Fixture Partners?" }))
      .toEqual({ answer: false });
  });

  it("holds when the posting's company is not known", () => {
    expect(workHistoryPreviousEmployment({ ...base, companyName: null, employerSite: null })).toHaveProperty("hold");
  });

  it("matches strictly unless asked to match loosely", () => {
    const question = "Have you ever worked for Fixture Brands?";
    expect(experienceNamesEmployer([entry("Fixture Energy")], { companyName: "Fixture Brands", question, loose: false })).toBe(false);
    expect(experienceNamesEmployer([entry("Fixture Energy")], { companyName: "Fixture Brands", question, loose: true })).toBe(true);
    expect(experienceNamesEmployer([entry("Fixture Labs Inc")], { companyName: "Fixture Labs", question: "Have you worked here?", loose: false })).toBe(true);
  });
});

describe("(Track 165) workHistoryCurrentEmployment", () => {
  it("is Yes for a current work-history row, held for a current entry outside the rows, and No otherwise", () => {
    expect(workHistoryCurrentEmployment({ complete: true, entries: [entry("Example Tutoring Co", true, true)] })).toEqual({ answer: true });
    expect(workHistoryCurrentEmployment({ complete: true, entries: [entry("Example Tutoring Co"), entry("Example Startup", true, false)] })).toHaveProperty("hold");
    expect(workHistoryCurrentEmployment({ complete: true, entries: [entry("Example Tutoring Co")] })).toEqual({ answer: false });
    expect(workHistoryCurrentEmployment({ complete: false, entries: [entry("Example Tutoring Co")] })).toHaveProperty("hold");
  });

  it("picks the one not-employed option for a No", () => {
    const options = ["Select One", "Not currently employed", "Currently employed, you may contact my current employer.", "Currently employed, do not contact my current employer."];
    expect(standardAnswerOption("currently_employed", false, options)).toBe("Not currently employed");
    expect(standardAnswerOption("currently_employed", true, options)).toBeNull();
    expect(standardAnswerOption("currently_employed", false, ["Yes", "No"])).toBe("No");
  });
});
