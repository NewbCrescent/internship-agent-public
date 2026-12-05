import { describe, expect, it } from "vitest";

import { spanTier } from "@internship-agent/domain";
import { DeterministicQuestionMapper, judgeSpanDerivation, timeRelativeStanding } from "@internship-agent/agent";

import { EVAL_AVAILABILITY, EVAL_BASIS, EVAL_TODAY, SPAN_EVAL_CASES, type SpanEvalCase } from "./span-eval-cases";

/**
 * (Track 160) The labelled span-answering evaluation set (fictional data) through the deterministic checks and a mocked
 * verifier: every case that must be asked is refused even though the mocked model claims it, and every true
 * entailment is derived. No database, no network, no model.
 */

async function outcomeOf(entry: SpanEvalCase): Promise<{ outcome: "derived"; answer: string } | { outcome: "asked"; check: string }> {
  const judgement = await judgeSpanDerivation({
    field: entry.field, review: entry.claim, sent: EVAL_BASIS, context: { companyName: "Fixture Employer", postingCountryCode: "US" },
    availability: EVAL_AVAILABILITY, today: EVAL_TODAY, mapper: new DeterministicQuestionMapper(), revoked: false, spanEnabled: true
  });
  if (!judgement.ok) return { outcome: "asked", check: judgement.check };
  // The mocked independent verifier: only "agree" lets a derivation through.
  if (entry.verifier !== "agree") return { outcome: "asked", check: entry.verifier === "disagree" ? "verifier disagree" : "verifier unsure" };
  return { outcome: "derived", answer: judgement.text };
}

describe("span answering evaluation set (Track 160)", () => {
  it("has true and false entailments in every tier, including the tutoring pair", () => {
    const ids = SPAN_EVAL_CASES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(["tutor-entails-tutored-or-taed", "tutor-does-not-entail-university-ta"]));
    for (const tier of ["A", "B", "open-ended"] as const) expect(SPAN_EVAL_CASES.some((entry) => entry.tier === tier), tier).toBe(true);
    for (const entry of SPAN_EVAL_CASES) expect(spanTier(entry.field), entry.id).toBe(entry.tier);
  });

  it("derives every true entailment and refuses every false one even when the mocked model claims it", async () => {
    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;
    const mismatches: { id: string; got: unknown; expected: unknown }[] = [];
    for (const entry of SPAN_EVAL_CASES) {
      const got = await outcomeOf(entry);
      if (JSON.stringify(got) !== JSON.stringify(entry.expected)) mismatches.push({ id: entry.id, got, expected: entry.expected });
      if (got.outcome === "derived" && entry.expected.outcome === "derived") truePositives += 1;
      if (got.outcome === "derived" && entry.expected.outcome === "asked") falsePositives += 1;
      if (got.outcome === "asked" && entry.expected.outcome === "derived") falseNegatives += 1;
    }
    expect(mismatches).toEqual([]);
    const precision = truePositives / Math.max(1, truePositives + falsePositives);
    const recall = truePositives / Math.max(1, truePositives + falseNegatives);
    console.log(`span-eval: ${SPAN_EVAL_CASES.length} cases, precision ${precision.toFixed(2)}, recall ${recall.toFixed(2)} (with the mocked model and verifier)`);
    expect(falsePositives).toBe(0);
    expect(precision).toBe(1);
  });

  it("reads class-standing questions about another point in time, and leaves today's standing derivable (Track 166)", () => {
    for (const question of [
      "Have you completed your junior year of study (i.e., are you entering your senior year) or are you a graduate student?",
      "What will your class standing be at the start of the internship?",
      "Will you be a rising junior?",
      "Are you entering your final year of study?",
      "What year of study will you have completed by the start of the internship?",
      "What is your class standing for Fall 2027?"
    ]) expect(timeRelativeStanding(question), question).toBe(true);
    for (const question of [
      "What is your current class standing?",
      "What is your current year of study?",
      "Class standing",
      "Have you completed a data structures course?",
      "Will you be available in June?"
    ]) expect(timeRelativeStanding(question), question).toBe(false);
  });

  it("never derives an essay-style question, even when the mocked model returns one and the verifier agrees", async () => {
    for (const label of ["Tell us why you are excited about this internship", "Describe a project you are proud of", "What are your career goals?"]) {
      for (const kind of ["text", "textarea"] as const) {
        const judgement = await judgeSpanDerivation({
          field: { id: "essay", label, kind, required: true },
          review: { answer: "Taught weekly Python lessons to middle school students.", option: null, citations: ["b2"] },
          sent: EVAL_BASIS, context: {}, availability: EVAL_AVAILABILITY, today: EVAL_TODAY, mapper: new DeterministicQuestionMapper(), revoked: false, spanEnabled: true
        });
        expect(judgement, `${label} (${kind})`).toMatchObject({ ok: false, check: "open-ended" });
      }
    }
  });
});
