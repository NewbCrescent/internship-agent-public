import { describe, expect, it } from "vitest";

import { isTypedMultiSelectField, isWorkdaySkillsFieldId, typedMultiSelectTerms, typedSearchPick } from "@internship-agent/domain";

// (Track 174) Workday's "Type to Add Skills" prompt: a typed multi-select whose saved
// answer's items are each searched and picked. Fictional skill names only.

describe("(Track 174) isWorkdaySkillsFieldId", () => {
  it("names Workday's skills prompt, planned or page-prefixed", () => {
    expect(isWorkdaySkillsFieldId("formField-skills")).toBe(true);
    expect(isWorkdaySkillsFieldId("My Experience::formField-skills")).toBe(true);
  });

  it("never names another field", () => {
    expect(isWorkdaySkillsFieldId("formField-skillsOther")).toBe(false);
    expect(isWorkdaySkillsFieldId("formField-fieldOfStudy")).toBe(false);
    expect(isWorkdaySkillsFieldId("My Experience::history:education:x:field")).toBe(false);
  });
});

describe("(Track 174) isTypedMultiSelectField", () => {
  const typed = { id: "formField-skills", kind: "select" as const, multiple: true, options: [] as string[] };

  it("is Workday's skills select read as multi-select with no offered options", () => {
    expect(isTypedMultiSelectField(typed)).toBe(true);
    expect(isTypedMultiSelectField({ ...typed, id: "My Experience::formField-skills" })).toBe(true);
    expect(isTypedMultiSelectField({ id: "formField-skills", kind: "select", multiple: true })).toBe(true);
  });

  it("is nothing else", () => {
    expect(isTypedMultiSelectField({ ...typed, options: ["Python", "Java"] })).toBe(false);
    expect(isTypedMultiSelectField({ ...typed, widget: "autocomplete" })).toBe(false);
    expect(isTypedMultiSelectField({ id: "formField-skills", kind: "select", options: [] })).toBe(false);
    expect(isTypedMultiSelectField({ ...typed, kind: "checkbox" })).toBe(false);
    // A react-select isMulti list read with no options keeps its own path.
    expect(isTypedMultiSelectField({ ...typed, id: "question_123" })).toBe(false);
  });
});

describe("(Track 174) typedMultiSelectTerms", () => {
  it("splits on ';', trims, and drops empty parts", () => {
    expect(typedMultiSelectTerms(" Python ;JavaScript;; Zorblang ")).toEqual(["Python", "JavaScript", "Zorblang"]);
  });

  it("falls back to ',' when there is no ';'", () => {
    expect(typedMultiSelectTerms("Python, JavaScript")).toEqual(["Python", "JavaScript"]);
    expect(typedMultiSelectTerms("Python; Quux, Frob")).toEqual(["Python", "Quux, Frob"]);
  });

  it("drops later duplicates by normalized text, keeping the first spelling", () => {
    expect(typedMultiSelectTerms("Python; JavaScript; python; PYTHON")).toEqual(["Python", "JavaScript"]);
  });

  it("keeps C++ and C apart", () => {
    expect(typedMultiSelectTerms("C++; C")).toEqual(["C++", "C"]);
  });

  it("refuses exclusive and Other items, empty answers, and oversized lists", () => {
    expect(typedMultiSelectTerms("None")).toBeNull();
    expect(typedMultiSelectTerms("Python; N/A")).toBeNull();
    expect(typedMultiSelectTerms("Other")).toBeNull();
    expect(typedMultiSelectTerms("")).toBeNull();
    expect(typedMultiSelectTerms(" ; ; ")).toBeNull();
    expect(typedMultiSelectTerms(Array.from({ length: 101 }, (_, index) => `Skill${index}`).join("; "))).toBeNull();
    expect(typedMultiSelectTerms(Array.from({ length: 100 }, (_, index) => `Skill${index}`).join("; "))).toHaveLength(100);
    expect(typedMultiSelectTerms(`Python; ${"x".repeat(201)}`)).toBeNull();
  });
});

describe("(Track 174) typedSearchPick", () => {
  it("prefers the plain result over a parenthesized one", () => {
    expect(typedSearchPick(["Python (Programming Language)", "Python"], "Python")).toBe("Python");
  });

  it("takes a single parenthesized result when no plain one is offered", () => {
    expect(typedSearchPick(["Python (Programming Language)", "Pythonic Style"], "Python")).toBe("Python (Programming Language)");
  });

  it("takes nothing when two parenthesized results tie", () => {
    expect(typedSearchPick(["Python (Programming Language)", "Python (Snake Care)"], "Python")).toBeNull();
  });

  it("never takes a longer name", () => {
    expect(typedSearchPick(["React Native"], "React")).toBeNull();
  });

  it("never takes an exclusive option", () => {
    expect(typedSearchPick(["None of the Above"], "None of the Above")).toBeNull();
  });

  it("matches case-insensitively", () => {
    expect(typedSearchPick(["JAVASCRIPT"], "javascript")).toBe("JAVASCRIPT");
    expect(typedSearchPick([], "Python")).toBeNull();
    expect(typedSearchPick(["Python"], "  ")).toBeNull();
  });
});
