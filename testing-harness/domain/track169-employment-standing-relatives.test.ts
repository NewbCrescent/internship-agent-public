import { describe, expect, it } from "vitest";

import {
  candidateFactSchema,
  currentEmploymentQuestion,
  DERIVED_STANDARD_KEYS,
  employerRelationshipQuestion,
  enteringYearAtSummer,
  factDefinitions,
  outsideActivitiesQuestion,
  relativeGovernmentReading,
  relativeGovernmentYesOption,
  savedCurrentRole,
  STANDARD_ANSWER_KEYS,
  standardAnswerOption,
  statedPostingTerm,
  termStandingOption,
  termStandingQuestion,
  termStandingValue,
  type CandidateFactKey,
  type TargetTerm
} from "@internship-agent/domain";

/**
 * (Track 169) Current employment, relationships with the company, outside activities, summer class standing, and
 * relatives in government. Fictional companies only ("Fixture …"); never anyone's real answers.
 */

const SUMMER_2027: TargetTerm = { season: "summer", year: 2027 };
const FALL_2027: TargetTerm = { season: "fall", year: 2027 };

describe("statedPostingTerm", () => {
  it("reads one season-year from the title first, then the text", () => {
    expect(statedPostingTerm("Software Engineering Intern - Summer 2027", "")).toEqual(SUMMER_2027);
    expect(statedPostingTerm("Software Intern, Summer '27", "")).toEqual(SUMMER_2027);
    expect(statedPostingTerm("Software Engineering Intern", "The internship runs in summer 2027 in Fixture City.")).toEqual(SUMMER_2027);
    expect(statedPostingTerm("Software Engineering Intern - Fall 2027", "")).toEqual(FALL_2027);
  });

  it("gives null for none or several terms, or a title naming another season", () => {
    expect(statedPostingTerm("Software Engineering Intern", "Join us.")).toBeNull();
    expect(statedPostingTerm("Software Engineering Intern", "Open for summer 2027 and fall 2027.")).toBeNull();
    expect(statedPostingTerm("Summer 2027 / Fall 2027 Intern", "")).toBeNull();
    expect(statedPostingTerm("Fall Software Intern", "Our summer 2027 program is full.")).toBeNull();
  });
});

describe("enteringYearAtSummer", () => {
  it("places a spring graduate in a four-year program", () => {
    expect(enteringYearAtSummer("2028-05-15", SUMMER_2027)).toBe(4);
    expect(enteringYearAtSummer("2029-05-15", SUMMER_2027)).toBe(3);
    expect(enteringYearAtSummer("2030-05-15", SUMMER_2027)).toBe(2);
  });

  it("gives null for a graduation that summer, a winter graduation, or a non-summer term", () => {
    expect(enteringYearAtSummer("2027-05-15", SUMMER_2027)).toBeNull();
    expect(enteringYearAtSummer("2028-12-15", SUMMER_2027)).toBeNull();
    expect(enteringYearAtSummer("2028-05-15", FALL_2027)).toBeNull();
  });
});

describe("termStandingQuestion", () => {
  it("reads each family at the start of a summer internship", () => {
    expect(termStandingQuestion("Will you have completed your junior year by the start of the internship?", SUMMER_2027)).toEqual({ kind: "completed", year: 3 });
    expect(termStandingQuestion("Have you completed your junior year?", SUMMER_2027)).toEqual({ kind: "completed", year: 3 });
    expect(termStandingQuestion("Will you have completed three years of college by summer 2027?", SUMMER_2027)).toEqual({ kind: "completed", year: 3 });
    expect(termStandingQuestion("Will you be entering your senior year in Fall 2027?", SUMMER_2027)).toEqual({ kind: "entering", year: 4 });
    expect(termStandingQuestion("Are you a rising senior?", SUMMER_2027)).toEqual({ kind: "entering", year: 4 });
    expect(termStandingQuestion("Will you be a senior in the fall following the internship?", SUMMER_2027)).toEqual({ kind: "entering", year: 4 });
    expect(termStandingQuestion("What will your class standing be at the start of the internship?", SUMMER_2027)).toEqual({ kind: "standing" });
    expect(termStandingQuestion("What is your class standing for Fall 2027?", SUMMER_2027)).toEqual({ kind: "standing" });
  });

  it("leaves vetoed and present-only wordings to the candidate", () => {
    for (const question of [
      // Track 166's wording: two years of study and a graduate option.
      "Have you completed your junior year of study (i.e., are you entering your senior year) or are you a graduate student?",
      "Are you a graduate student entering your second year?",
      "Will you have completed your junior year by May 2027?",
      "Will you be a senior in fall 2028?",
      "Will you not have completed your junior year by the start of the internship?",
      "What is your current class standing?",
      "Are you a junior?",
      "Will you be entering your senior year in spring 2027?",
      "Have you completed your junior year? Are you a rising senior?"
    ]) expect(termStandingQuestion(question, SUMMER_2027), question).toBeNull();
    expect(termStandingQuestion("Will you have completed your junior year by the start of the internship?", FALL_2027)).toBeNull();
  });
});

describe("termStandingValue and termStandingOption", () => {
  it("answers each kind", () => {
    expect(termStandingValue({ kind: "completed", year: 3 }, 4)).toBe(true);
    expect(termStandingValue({ kind: "completed", year: 3 }, 3)).toBe(false);
    expect(termStandingValue({ kind: "entering", year: 4 }, 4)).toBe(true);
    expect(termStandingValue({ kind: "entering", year: 4 }, 3)).toBe(false);
    expect(termStandingValue({ kind: "standing" }, 4)).toBe("Senior");
    expect(termStandingValue({ kind: "standing" }, 3)).toBe("Junior");
    expect(termStandingValue({ kind: "standing" }, 2)).toBe("Sophomore");
  });

  it("picks the one offered option", () => {
    expect(termStandingOption("Senior", ["Freshman", "Sophomore", "Junior", "Senior"])).toBe("Senior");
    expect(termStandingOption("Senior", ["Rising Junior", "Rising Senior"])).toBe("Rising Senior");
    expect(termStandingOption("Senior", ["2nd year", "3rd year", "4th year"])).toBe("4th year");
    expect(termStandingOption("Junior", ["Second-year student", "Third-year student"])).toBe("Third-year student");
    expect(termStandingOption("Senior", ["4th year", "Fourth year"])).toBeNull();
    expect(termStandingOption("Graduate", ["Graduate"])).toBeNull();
    expect(standardAnswerOption("term_class_standing", "Senior", ["Junior", "Senior"])).toBe("Senior");
  });
});

describe("current employment questions", () => {
  it("maps short current-employer and current-title wordings", () => {
    for (const question of ["Current company", "Current employer", "Current or most recent employer", "Current or previous employer", "Current Company Name", "Current employer:"]) {
      expect(currentEmploymentQuestion(question), question).toBe("employer");
    }
    for (const question of ["What is your current or previous job title?", "Current job title", "Current title", "Current position", "Current Job Title *"]) {
      expect(currentEmploymentQuestion(question), question).toBe("title");
    }
  });

  it("never maps checkboxes or other wordings", () => {
    for (const question of ["Current role", "I currently work here", "Current location", "Current school", "Most recent employer", "Previous employer", "Current employer phone number"]) {
      expect(currentEmploymentQuestion(question), question).toBeNull();
    }
    expect(currentEmploymentQuestion("Current company", "checkbox")).toBeNull();
  });

  it("finds the one approved current entry naming the saved employer", () => {
    const entry = { company: "Fixture Labs", role: "Founding Software Engineer", current: true, approved: true };
    expect(savedCurrentRole("Fixture Labs", [entry])).toEqual({ company: "Fixture Labs", role: "Founding Software Engineer" });
    expect(savedCurrentRole("Fixture Labs Inc.", [{ ...entry, role: "  " }])).toEqual({ company: "Fixture Labs", role: null });
    expect(savedCurrentRole("Fixture Labs", [])).toHaveProperty("hold");
    expect(savedCurrentRole("Fixture Labs", [{ ...entry, current: false }])).toHaveProperty("hold");
    expect(savedCurrentRole("Fixture Labs", [{ ...entry, approved: false }])).toHaveProperty("hold");
    expect(savedCurrentRole("Fixture Labs", [entry, entry])).toHaveProperty("hold");
    expect(savedCurrentRole("Fixture Labs", [{ ...entry, company: "Other Fixture" }])).toHaveProperty("hold");
  });
});

describe("relationships with the company and outside activities", () => {
  const input = { companyName: "Fixture Capital" };

  it("reads relationship questions about the company applied to", () => {
    expect(employerRelationshipQuestion("Are you involved in any active or potential relationships with Fixture Capital?", input)).toBe("yes_no");
    expect(employerRelationshipQuestion("Are you involved in any active or potential relationships with Fixture Capital?", { ...input, fieldKind: "textarea" })).toBe("yes_no");
    expect(employerRelationshipQuestion("Please list any business relationships you have with this company", { ...input, fieldKind: "textarea" })).toBe("list");
  });

  it("leaves relatives, people, government, referrals, prior employment, conflicts, and other companies alone", () => {
    for (const question of [
      "Do you have any relatives with a relationship to Fixture Capital?",
      "Do you have a personal relationship with a current employee of Fixture Capital?",
      "Do you have a relationship with a government official connected to Fixture Capital?",
      "Were you referred through a relationship with Fixture Capital?",
      "Have you worked in any relationship with Fixture Capital?",
      "Is there any conflict of interest from your relationships with Fixture Capital?",
      "Are you involved in any active or potential relationships with Other Fixture Bank?",
      "Are you not involved in any relationships with Fixture Capital?"
    ]) expect(employerRelationshipQuestion(question, input), question).toBeNull();
  });

  it("reads forward-looking outside activity questions only", () => {
    expect(outsideActivitiesQuestion("Are you currently or do you expect to be engaged in any other outside business activities or employment once employed by Fixture Capital?")).toBe("yes_no");
    expect(outsideActivitiesQuestion("Will you continue any outside employment during the internship?")).toBe("yes_no");
    expect(outsideActivitiesQuestion("Please describe outside activities you will continue once employed", "textarea")).toBe("list");
    expect(outsideActivitiesQuestion("Are you currently engaged in any outside business activities?")).toBeNull();
    expect(outsideActivitiesQuestion("Will a relative continue outside employment during the internship?")).toBeNull();
  });
});

describe("relatives in government", () => {
  it("tells broad, narrow, and undefined readings apart", () => {
    // Coinbase-style definition (fixture: modelled from captured 2026-12-05 text).
    expect(relativeGovernmentReading("Are you a relative of a current government official or of someone who was a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?")).toBe("broad");
    // Tallgrass-style non-U.S. official (fixture: modelled from captured 2026-12-05 text).
    expect(relativeGovernmentReading("8. Are you a relative of a \"non-US government official\"? See Disclosure of Non-U.S. Government Official Status and Relationships for definitions.")).toBe("narrow");
    expect(relativeGovernmentReading("Does any immediate family member work for a public school?")).toBe("broad");
    expect(relativeGovernmentReading("Are any of your relatives politically exposed persons?")).toBe("narrow");
    expect(relativeGovernmentReading("Is any relative an employee of an International, Federal, State or Local Government?")).toBe("broad");
    expect(relativeGovernmentReading("Is any member of your immediate family a government official?")).toBe("undefined");
  });

  it("picks the one current Yes option", () => {
    const options = ["No, I am not a relative of a government official.", "Yes, I am a relative of a current Government Official", "Yes, I am a relative of a former Government Official"];
    expect(relativeGovernmentYesOption(options)).toBe("Yes, I am a relative of a current Government Official");
    expect(standardAnswerOption("relative_government_employee", true, options)).toBe("Yes, I am a relative of a current Government Official");
    expect(standardAnswerOption("relative_government_employee", false, options)).toBe("No, I am not a relative of a government official.");
    expect(relativeGovernmentYesOption(["Yes, currently", "Yes, a current one"])).toBeNull();
  });
});

describe("Track 169 fact keys", () => {
  const fact = (key: CandidateFactKey, value: boolean | string, scope: object = { kind: "global" }) => candidateFactSchema.safeParse({
    id: "fixture", candidateId: "local", key, scope, value, valueType: factDefinitions[key].valueType, source: "user",
    sourceDetail: { kind: "profile" }, confidence: 1, sensitivity: factDefinitions[key].sensitivity, reusePolicy: "auto",
    rememberedAt: null, createdAt: "2026-12-05T00:00:00.000Z", supersededAt: null, supersededById: null, revokedAt: null
  });

  it("requires a company scope for a relationship Yes", () => {
    expect(fact("relationships_with_employer", true).success).toBe(false);
    expect(fact("relationships_with_employer", true, { kind: "company", name: "Fixture Capital" }).success).toBe(true);
    expect(fact("relationships_with_employer", false).success).toBe(true);
    expect(fact("term_class_standing", "Senior", { kind: "application_channel", channel: "handshake_internal" }).success).toBe(true);
    expect(fact("term_class_standing", "Freshman").success).toBe(false);
  });

  it("registers sensitivities, derived keys, and standard keys", () => {
    expect(factDefinitions.current_employer.sensitivity).toBe("standard");
    expect(factDefinitions.relationships_with_employer.sensitivity).toBe("sensitive");
    expect(factDefinitions.outside_activities_during_employment.sensitivity).toBe("sensitive");
    expect(factDefinitions.relative_government_employee.sensitivity).toBe("sensitive");
    for (const key of ["current_job_title", "term_class_standing", "term_class_standing_matches"] as const) expect(DERIVED_STANDARD_KEYS.has(key)).toBe(true);
    for (const key of ["current_employer", "current_job_title", "term_class_standing", "term_class_standing_matches", "relationships_with_employer", "outside_activities_during_employment", "relative_government_employee"] as const) {
      expect(STANDARD_ANSWER_KEYS.has(key)).toBe(true);
    }
  });
});
