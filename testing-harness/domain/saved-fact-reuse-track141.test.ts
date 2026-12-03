import { describe, expect, it } from "vitest";

import {
  candidateFactSchema,
  factOption,
  graduationOptionsMiss,
  graduationOtherOption,
  highestEducationOption,
  isHighestEducationCompletedQuestion,
  promotableFactValue
} from "@internship-agent/domain";

/**
 * (Track 141) Saved-fact reuse gaps on the application board: the highest level of education completed (a fact saved only
 * from the candidate's own answer, with a conservative option rule) and a graduation list whose only fitting option is a
 * bare "Other". Option shapes modelled on stored pause options captured 2026-12-03; every name and date here is fictional.
 */

const FIXTURE_CORP = "4. If hired by Fixture Corp, we will verify your most recent graduation date and the highest degree or diploma received. What is the highest level of education you've received?";

describe("(Track 141) highest level of education completed: the question", () => {
  it.each([
    "What is your highest level of education completed?",
    "Please share your highest level of education completed",
    "Highest Education Level Completed",
    FIXTURE_CORP
  ])("reads %s as the highest education completed", (question) => {
    expect(isHighestEducationCompletedQuestion(question)).toBe(true);
  });

  it.each([
    "What is your highest level of education?",
    "What is the highest degree you are pursuing?",
    "What is the highest level of education you expect to have completed by the start of the internship?",
    "Level of education completed once you've graduated?"
  ])("does not read %s as the highest education completed", (question) => {
    expect(isHighestEducationCompletedQuestion(question)).toBe(false);
  });
});

describe("(Track 141) highest level of education completed: promotion and schema", () => {
  it("promotes the candidate's own answer naming one level exactly", () => {
    expect(promotableFactValue("highest_education_completed", FIXTURE_CORP, "High School Diploma")).toEqual({ value: "High School Diploma" });
    expect(promotableFactValue("highest_education_completed", FIXTURE_CORP, "high school diploma.")).toEqual({ value: "High School Diploma" });
  });

  it("refuses another wording or a question that does not ask for it, never echoing the answer", () => {
    const other = promotableFactValue("highest_education_completed", FIXTURE_CORP, "High School Diploma / GED");
    expect(other).toHaveProperty("reason");
    expect(JSON.stringify(other)).not.toContain("GED");
    const notAsked = promotableFactValue("highest_education_completed", "What is the highest degree you are pursuing?", "High School Diploma");
    expect(notAsked).toHaveProperty("reason");
    expect(JSON.stringify(notAsked)).not.toContain("High School Diploma");
  });

  it("accepts a global level and rejects other values and scopes", () => {
    const base = {
      id: "fact-141", candidateId: "candidate-1", key: "highest_education_completed", valueType: "text", source: "user",
      sourceDetail: { kind: "remembered_answer", question: FIXTURE_CORP }, confidence: 1, sensitivity: "standard", reusePolicy: "auto",
      rememberedAt: null, createdAt: "2026-12-03T00:00:00.000Z", supersededAt: null, supersededById: null, revokedAt: null
    };
    expect(candidateFactSchema.safeParse({ ...base, scope: { kind: "global" }, value: "Bachelor's Degree" }).success).toBe(true);
    expect(candidateFactSchema.safeParse({ ...base, scope: { kind: "global" }, value: "Some College" }).success).toBe(false);
    expect(candidateFactSchema.safeParse({ ...base, scope: { kind: "company", name: "Fixture Corp" }, value: "Bachelor's Degree" }).success).toBe(false);
  });
});

describe("(Track 141) a graduation list whose only fitting option is a bare Other", () => {
  const TERMS = ["Sept - Dec 2029", "Jan - April 2030", "May - Aug 2030", "Sept - Dec 2030"];
  const LATER = "2031-05-15";

  it("picks Other when every term reads and leaves out the date", () => {
    expect(graduationOtherOption([...TERMS, "Other"], LATER)).toBe("Other");
    expect(factOption("graduation_date", LATER, [...TERMS, "Other"], { nearPosting: false })?.option).toBe("Other");
    expect(graduationOptionsMiss(TERMS, LATER)).toBe(true);
  });

  it("stays null when another option does not read, Other is not alone or bare, too few terms read, or a term holds the date", () => {
    expect(graduationOtherOption([...TERMS, "N/A", "Other"], LATER)).toBeNull();
    expect(factOption("graduation_date", LATER, [...TERMS, "N/A", "Other"], { nearPosting: false })).toBeNull();
    expect(graduationOtherOption([...TERMS, "Other", "Other"], LATER)).toBeNull();
    expect(graduationOtherOption(["Sept - Dec 2029", "Other"], LATER)).toBeNull();
    expect(graduationOtherOption([...TERMS, "Other (please specify)"], LATER)).toBeNull();
    expect(factOption("graduation_date", LATER, [...TERMS, "Other (please specify)"], { nearPosting: false })).toBeNull();
    const holding = [...TERMS, "May - Aug 2031", "Other"];
    expect(graduationOtherOption(holding, LATER)).toBeNull();
    expect(factOption("graduation_date", LATER, holding, { nearPosting: false })?.option).toBe("May - Aug 2031");
  });

  it("ignores a prompt row", () => {
    expect(graduationOtherOption(["Select...", ...TERMS, "Other"], LATER)).toBe("Other");
  });
});

describe("(Track 141) the highest education option rule", () => {
  const LAB = ["No formal education completed", "High School Diploma / GED", "Technical Certificate and/or Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctoral Degree"];
  const CURRICULUM = ["High school or equivalency diploma", "Technical certificate", "Associate degree", "Bachelor degree", "Masters degree", "Doctorate"];
  const CONTRACTOR = ["No Degree/Diploma Awarded", "General Education Development Diploma (GED)", "High School Diploma", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate"];
  const MEALS = ["Select...", "Some High School", "High School Diploma/GED", "Some College", "Associate Degree", "Bachelor Degree", "Post Graduate Degree"];

  it("picks the one high-school diploma option while graduation is ahead", () => {
    expect(highestEducationOption("High School Diploma", LAB, true)).toBe("High School Diploma / GED");
    expect(highestEducationOption("High School Diploma", CURRICULUM, true)).toBe("High school or equivalency diploma");
    expect(highestEducationOption("High School Diploma", CONTRACTOR, true)).toBe("High School Diploma");
    expect(factOption("highest_education_completed", "High School Diploma", LAB, { nearPosting: false, graduationAhead: true })?.option).toBe("High School Diploma / GED");
  });

  it("stays null with a partial-college option, a passed graduation date, or another level", () => {
    expect(highestEducationOption("High School Diploma", MEALS, true)).toBeNull();
    expect(highestEducationOption("High School Diploma", LAB, false)).toBeNull();
    expect(highestEducationOption("Bachelor's Degree", LAB, true)).toBeNull();
    expect(factOption("highest_education_completed", "High School Diploma", LAB, { nearPosting: false })).toBeNull();
    expect(factOption("highest_education_completed", "High School Diploma", MEALS, { nearPosting: false, graduationAhead: true })).toBeNull();
  });
});
