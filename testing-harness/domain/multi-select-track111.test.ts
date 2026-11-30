import { describe, expect, it } from "vitest";

import {
  candidateFactSchema,
  factDefinitions,
  fillDecisionSchema,
  isExclusiveOption,
  isMultiSelectField,
  isMultiSelectPause,
  mergeSkillSet,
  parseMultiSelectAnswer,
  pauseRecordSchema,
  skillSetKeysFor,
  skillSetOptions
} from "@internship-agent/domain";

/**
 * Track 111 (2026-11-30): check-all-that-apply questions. The option lists are the shapes of two held Ashby questions
 * (an Amplify posting's languages and languages-and-frameworks questions); no candidate answer appears here.
 */
const LANGUAGES = ["JavaScript / TypeScript", "Python", "Java", "C++", "Go / Rust", "HTML / CSS", "None of the Above"];
const FRAMEWORKS = ["Python", "PyTorch", "TensorFlow / Keras", "Scikit-learn", "R", "SQL", "None of the Above"];
const LANGUAGES_LABEL = "Which programming languages do you have experience using through coursework, personal projects, or prior internships/co-ops?";
const MIXED_LABEL = "Which programming languages and ML frameworks do you use regularly for data modeling or AI development?";

describe("parseMultiSelectAnswer (Track 111)", () => {
  it("reads a whole answer that is one option, including options with \"/\" and \"+\"", () => {
    expect(parseMultiSelectAnswer(LANGUAGES, "JavaScript / TypeScript")).toEqual({ ok: true, options: ["JavaScript / TypeScript"] });
    expect(parseMultiSelectAnswer(LANGUAGES, "c++")).toEqual({ ok: true, options: ["C++"] });
  });

  it("reads several options separated by \";\" in offered order, duplicates collapsed", () => {
    expect(parseMultiSelectAnswer(LANGUAGES, "C++; Python")).toEqual({ ok: true, options: ["Python", "C++"] });
    expect(parseMultiSelectAnswer(LANGUAGES, " python ;C++; Python ;")).toEqual({ ok: true, options: ["Python", "C++"] });
  });

  it("refuses an unknown part by its position, never echoing it", () => {
    const parsed = parseMultiSelectAnswer(LANGUAGES, "Python; Fixturelang");
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.reason).toContain("Choice 2 of 2");
    expect(parsed.reason).not.toContain("Fixturelang");
  });

  it("refuses an exclusive option combined with another, and accepts it alone", () => {
    const parsed = parseMultiSelectAnswer(LANGUAGES, "Python; None of the Above");
    expect(parsed).toEqual({ ok: false, reason: "\"None of the Above\" cannot be combined with other choices." });
    expect(parseMultiSelectAnswer(LANGUAGES, "None of the Above")).toEqual({ ok: true, options: ["None of the Above"] });
  });

  it("refuses an empty answer", () => {
    expect(parseMultiSelectAnswer(LANGUAGES, " ; ").ok).toBe(false);
  });
});

describe("isExclusiveOption (Track 111)", () => {
  it.each([
    "None", "None of the Above", "none of these", "N/A", "Not applicable", "Prefer not to say", "I prefer not to answer.",
    "Decline to self-identify", "I don't wish to answer", "I do not have any experience"
  ])("reads %s as exclusive", (option) => {
    expect(isExclusiveOption(option)).toBe(true);
  });

  it.each(["Python", "Node.js", "Nonesuch", "Other", "None of the above apply to me in my role"])("reads %s as an ordinary option", (option) => {
    expect(isExclusiveOption(option)).toBe(false);
  });
});

describe("skillSetKeysFor (Track 111)", () => {
  it("reads both Amplify wordings", () => {
    expect(skillSetKeysFor(LANGUAGES_LABEL)).toEqual(["programming_languages"]);
    expect(skillSetKeysFor(MIXED_LABEL)).toEqual(["programming_languages", "ml_frameworks"]);
  });

  it("reads no skill set in other, ranking, learning, or interest questions", () => {
    expect(skillSetKeysFor("Which web or application frameworks have you used?")).toEqual([]);
    expect(skillSetKeysFor("Please rank your top 3 programming languages:")).toEqual([]);
    expect(skillSetKeysFor("Which programming languages would you like to learn?")).toEqual([]);
  });
});

describe("skillSetOptions (Track 111)", () => {
  it("picks an option one of whose parts is a saved item", () => {
    expect(skillSetOptions(["Python", "C++", "TypeScript"], LANGUAGES)).toEqual(["JavaScript / TypeScript", "Python", "C++"]);
    expect(skillSetOptions(["C++"], ["C/C++", "Java"])).toEqual(["C/C++"]);
  });

  it("matches a saved combined item only to the same whole option", () => {
    expect(skillSetOptions(["Go / Rust"], LANGUAGES)).toEqual(["Go / Rust"]);
    expect(skillSetOptions(["Go / Rust"], ["Go", "Rust", "Java"])).toEqual([]);
  });

  it("never picks an exclusive or Other option, and picks nothing when nothing matches", () => {
    expect(skillSetOptions(["None of the Above", "Other"], [...LANGUAGES, "Other (please specify)"])).toEqual([]);
    expect(skillSetOptions(["Haskell"], LANGUAGES)).toEqual([]);
  });

  it("picks a framework list's matching options only", () => {
    expect(skillSetOptions(["Python", "PyTorch"], FRAMEWORKS)).toEqual(["Python", "PyTorch"]);
  });
});

describe("mergeSkillSet (Track 111)", () => {
  it("keeps the saved order, adds new items, and never adds None or Other", () => {
    expect(mergeSkillSet(["Python", "Java"], ["java", "C++", "None of the Above", "Other"])).toEqual(["Python", "Java", "C++"]);
    expect(mergeSkillSet([], ["None of the Above"])).toEqual([]);
  });
});

describe("multi-select fields and pauses (Track 111)", () => {
  it("reads checkbox groups and flagged lists as multi-select, never a radio set", () => {
    expect(isMultiSelectField({ kind: "checkbox", options: ["A", "B"] })).toBe(true);
    expect(isMultiSelectField({ kind: "checkbox", options: ["A"] })).toBe(false);
    expect(isMultiSelectField({ kind: "select", options: ["A", "B"], multiple: true })).toBe(true);
    expect(isMultiSelectField({ kind: "select", options: ["A", "B"] })).toBe(false);
    expect(isMultiSelectField({ kind: "radio", options: ["A", "B"], multiple: true })).toBe(false);
  });

  it("reads an older checkbox-group pause without the flag as multi-select", () => {
    expect(isMultiSelectPause({ fieldKind: "checkbox", options: LANGUAGES })).toBe(true);
    expect(isMultiSelectPause({ fieldKind: "select", options: LANGUAGES, multiple: true })).toBe(true);
    expect(isMultiSelectPause({ fieldKind: "radio", options: LANGUAGES })).toBe(false);
  });

  it("parses older pause records and decisions without the new fields", () => {
    const pause = pauseRecordSchema.parse({
      fieldId: "JavaScript / TypeScript", label: LANGUAGES_LABEL, question: `How should "${LANGUAGES_LABEL}" be answered?`,
      suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false, status: "open", answer: null,
      fieldKind: "checkbox", options: LANGUAGES
    });
    expect(pause.multiple).toBeUndefined();
    const decision = fillDecisionSchema.parse({ fieldId: "f", action: "choose", value: "Python", basis: null, reason: "r", pause: null });
    expect(decision.values).toBeUndefined();
    expect(fillDecisionSchema.parse({ ...decision, value: "Python; Java", values: ["Python", "Java"] }).values).toEqual(["Python", "Java"]);
  });
});

describe("skill-set facts (Track 111)", () => {
  const fact = (value: string) => ({
    id: "fact-1", candidateId: "local", key: "programming_languages", scope: { kind: "global" }, value, valueType: "text",
    source: "user", sourceDetail: { kind: "remembered_answer", question: LANGUAGES_LABEL }, confidence: 1, sensitivity: "standard",
    reusePolicy: "auto", rememberedAt: null, createdAt: "2026-11-30T00:00:00.000Z", supersededAt: null, supersededById: null, revokedAt: null
  });

  it("accepts a \";\"-separated list and refuses 61 items", () => {
    expect(factDefinitions.programming_languages.valueSchema.safeParse("Python; C++").success).toBe(true);
    expect(candidateFactSchema.safeParse(fact("Python; C++")).success).toBe(true);
    const many = Array.from({ length: 61 }, (_, index) => `L${index}`).join("; ");
    expect(factDefinitions.programming_languages.valueSchema.safeParse(many).success).toBe(false);
    expect(factDefinitions.ml_frameworks.valueSchema.safeParse("PyTorch;;").success).toBe(false);
  });

  it("requires the candidate's own source", () => {
    expect(candidateFactSchema.safeParse({ ...fact("Python"), source: "verified_evidence" }).success).toBe(false);
  });
});
