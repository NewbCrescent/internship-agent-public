import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import { planAutofill, type FieldResolution, type PlannerInputs } from "@internship-agent/browser";
import { anyEmployerAuthorizationQuestion, plainWorkAuthorizationWording, type BrowserField, type FillDecision, type QuestionMapping, type RecognizedForm } from "@internship-agent/domain";

/**
 * Track 203 regression corpus (2026-12-08): labels and options follow the stored pauses of runs <run id> and <run id>
 * (Workable) and the read-only search for questions held or answered under relevant_coursework. Company names are
 * fictional ("Fixture Aerospace"), and no saved value appears here. fixture: modelled (copied from stored pause records,
 * not a DOM capture).
 */

const mapper = new DeterministicQuestionMapper();
const RADIO = { postingCountryCode: "US", companyName: "Fixture Aerospace", fieldKind: "radio" } as const;
const keyOf = async (question: string, context: Parameters<DeterministicQuestionMapper["map"]>[1] = RADIO) => {
  const mapped = await mapper.map(question, context);
  return mapped.status === "MAPPED" ? mapped.key : mapped.status;
};
const track203Hold = (mapping: QuestionMapping) => mapping.status === "AMBIGUOUS" && mapping.reason.startsWith("(Track 203)");

const ADVERB_AUTHORIZATION = "Are you authorized to legally work in the US?";
const STUDY_YEARS = "Have you completed at least 2 years of undergraduate coursework?";

describe("mapper: a legal adverb between to and work (Track 203)", () => {
  it("maps the RAVE-style adverb wording to the U.S. work-authorization fact", async () => {
    expect(await mapper.map(ADVERB_AUTHORIZATION, RADIO)).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }, method: "deterministic" });
  });

  const PAIRS: Array<[string, string]> = [
    ["Are you authorized to legally work in the US?", "Are you legally authorized to work in the US?"],
    ["Are you eligible to lawfully work in the United States?", "Are you legally eligible to work in the United States?"],
    ["Are you able to legally work in the United States?", "Are you legally able to work in the United States?"],
    ["Are you permitted to lawfully work in Canada?", "Are you legally permitted to work in Canada?"],
    ["Are you entitled to legally work in the country the job is located in?", "Are you legally entitled to work in the country the job is located in?"],
    ["Do you have authorization to legally work in the United States?", "Do you have authorization to work in the United States?"],
    ["Do you have the unrestricted right to lawfully work in the United States?", "Do you have the unrestricted right to work in the United States?"],
    ["Are you authorized to legally work in the United States for any employer?", "Are you legally authorized to work in the United States for any employer?"],
    ["Will you require employer support to obtain authorization to legally work in the United States?", "Will you require employer support to obtain authorization to work in the United States?"],
    ["Are you a U.S. citizen and authorized to legally work in the United States?", "Are you a U.S. citizen and legally authorized to work in the United States?"],
    ["Are you a U.S. citizen or otherwise authorized to legally work in the United States?", "Are you a U.S. citizen or otherwise legally authorized to work in the United States?"],
    ["Are you authorized to legally work in the U.S. and do you hold an active security clearance?", "Are you legally authorized to work in the U.S. and do you hold an active security clearance?"],
    ["Are you a U.S. person under ITAR and authorized to legally work in the United States?", "Are you a U.S. person under ITAR and legally authorized to work in the United States?"],
    ["Are you eligible to legally work on U.S. government contracts?", "Are you legally eligible to work on U.S. government contracts?"],
    ["Citizenship: Are you eligible to lawfully work in the United States?", "Citizenship: Are you legally eligible to work in the United States?"],
    ["This position requires U.S. citizenship and authorization to legally work in the United States. Do you meet these requirements?", "This position requires U.S. citizenship and authorization to work in the United States. Do you meet these requirements?"]
  ];

  it("reads every adverb wording exactly like its plain wording", async () => {
    for (const [adverb, plain] of PAIRS) {
      expect(await mapper.map(adverb, RADIO), adverb).toEqual(await mapper.map(plain, RADIO));
    }
  });

  it("keeps the Track 199–202 guards on the adverb wordings", async () => {
    expect(await keyOf("Are you eligible to lawfully work in the United States?")).toBe("authorized_to_work");
    expect(await mapper.map("Are you permitted to lawfully work in Canada?", RADIO)).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "CA" } });
    expect(await keyOf("Do you have authorization to legally work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Do you have the unrestricted right to lawfully work in the United States?")).toBe("unrestricted_us_work_authorization");

    const anyEmployer = "Are you authorized to legally work in the United States for any employer?";
    expect(await keyOf(anyEmployer)).toBe("unrestricted_us_work_authorization");
    expect(anyEmployerAuthorizationQuestion(anyEmployer)).toBe("exact");
    const nearMiss = "Are you authorized to lawfully work in the United States for any employer, now and in the future?";
    expect(anyEmployerAuthorizationQuestion(nearMiss)).toBe("ambiguous");
    expect(await keyOf(nearMiss)).toBe("AMBIGUOUS");

    expect(await keyOf("Will you require employer support to obtain authorization to legally work in the United States?")).toBe("requires_sponsorship");
    expect(await keyOf("Are you a U.S. citizen and authorized to legally work in the United States?")).toBe("AMBIGUOUS");
    expect(await keyOf("Are you a U.S. citizen or otherwise authorized to legally work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("Are you authorized to legally work in the U.S. and do you hold an active security clearance?")).toBe("AMBIGUOUS");
    expect(await keyOf("Are you a U.S. person under ITAR and authorized to legally work in the United States?")).toBe("AMBIGUOUS");
    expect(await keyOf("Are you eligible to legally work on U.S. government contracts?")).not.toBe("authorized_to_work");
    expect(await keyOf("Citizenship: Are you eligible to lawfully work in the United States?")).toBe("authorized_to_work");
    expect(await keyOf("This position requires U.S. citizenship and authorization to legally work in the United States. Do you meet these requirements?")).toBe("AMBIGUOUS");
    expect(await keyOf("Are you a U.S. citizen, or will you require sponsorship to legally work in the United States?")).toBe("AMBIGUOUS");
  });

  it("leaves the stored sponsorship wording with \"to legally work\" a sponsorship question", async () => {
    expect(await mapper.map("Will you now, or in the future, require visa sponsorship to legally work in the country specified for this position?", RADIO))
      .toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
  });

  it("moves only a legal adverb between to and work", () => {
    expect(plainWorkAuthorizationWording("Are you authorized to legally work in the US?")).toBe("Are you legally authorized to work in the US?");
    expect(plainWorkAuthorizationWording("Are you legally authorized to lawfully work in the US?")).toBe("Are you legally authorized to work in the US?");
    expect(plainWorkAuthorizationWording("Do you have authorization to lawfully work here?")).toBe("Do you have authorization to work here?");
    for (const unchanged of [
      "Can you legally work in the US now or anytime in the future without sponsorship?",
      "Will you now, or in the future, require visa sponsorship to legally work in the country specified for this position?",
      "Are you authorized to only work on campus?"
    ]) {
      expect(plainWorkAuthorizationWording(unchanged)).toBe(unchanged);
    }
  });
});

describe("mapper: completed amounts of study never take the course list (Track 203)", () => {
  it("holds a Yes/No question about a completed amount of study for the candidate", async () => {
    for (const question of [
      STUDY_YEARS,
      "Have you completed at least two years of college?",
      "Have you completed four semesters of full-time study?",
      "Have you completed at least 60 credit hours?",
      "Do you have at least 30 college credits?",
      "Have you completed at least one year in a degree program?",
      "Will you have completed at least 2 years of undergraduate study by the start of the internship?",
      "Applicants must have completed two years of college coursework. Do you meet this requirement?",
      `How should "${STUDY_YEARS}" be answered? AI review: The candidate must decide.`
    ]) {
      const mapping = await mapper.map(question, RADIO);
      expect(mapping.status, question).toBe("AMBIGUOUS");
      expect(track203Hold(mapping), question).toBe(true);
    }
  });

  it("still answers completed years from Track 169's term standing when the posting states a summer term", async () => {
    expect(await mapper.map(STUDY_YEARS, { ...RADIO, postingTerm: { season: "summer", year: 2027 } })).toMatchObject({ status: "MAPPED", key: "term_class_standing_matches" });
  });

  it("never gives the course list to a Yes/No question that only mentions coursework", async () => {
    const backend = "Have you used a backend programming language, such as Python, Java, Go, or JavaScript/TypeScript (Node.js), to build a server-side application? Experience through coursework, personal projects, or internships qualifies.";
    const mapping = await mapper.map(backend, { ...RADIO, fieldKind: "select" });
    expect(mapping.status).toBe("UNMAPPED");
  });

  it("never gives the course list to amounts or to courses tutored or taught", async () => {
    for (const question of [
      "Outside of university coursework, what amount of software engineering experience do you have? This can include research/ laboratory work, and/or personal/team project experience.",
      "How many years of coursework have you completed?",
      "If yes, please list what courses or subject areas you tutored/TA'd for",
      "Which courses have you taught as a teaching assistant?"
    ]) {
      expect(await keyOf(question), question).not.toBe("relevant_coursework");
    }
  });

  it("still maps course-list questions to relevant_coursework", async () => {
    for (const question of ["Relevant coursework", "Which courses have you taken?", "What relevant classes have you completed?", "Have you taken any relevant coursework? If so, please list the courses."]) {
      expect(await mapper.map(question, RADIO), question).toMatchObject({ status: "MAPPED", key: "relevant_coursework", scope: { kind: "global" } });
    }
  });

  it("does not hold study still ahead, age, or experience questions", async () => {
    for (const question of [
      "Will you be returning to school at the end of the internship to continue academic studies for at least one quarter/semester",
      "Do you have at least one semester of school remaining after the internship?",
      "Are you at least 18 years of age?",
      "Do you have at least 2 years of experience with Python?"
    ]) {
      expect(track203Hold(await mapper.map(question, RADIO)), question).toBe(false);
    }
  });
});

const PROFILE = { fieldOfStudy: "Fixture Studies" };
const TODAY = "2030-01-10";
const inputs = (resolutions: Map<string, FieldResolution>): PlannerInputs => ({
  profile: PROFILE,
  resolutions,
  packageAnswers: [],
  variantId: null,
  education: {
    school: "Fixture State University",
    degree: "B.S. Fixture Engineering",
    graduation: { date: "2032-05-15", basis: { kind: "profile", field: "graduationDate" } }
  },
  standing: { acceptDataConsent: false, signAttestations: false, today: TODAY }
});
const radio = (id: string, label: string, options: string[]): BrowserField => ({ id, label, kind: "radio", required: true, options });
const plan = (fields: BrowserField[], planned: PlannerInputs) =>
  planAutofill({ url: "https://apply.workable.com/fixture-aerospace/j/ABC123/apply/", title: "Apply", fields } satisfies RecognizedForm, planned);
const decisionOf = (decisions: FillDecision[], id: string) => decisions.find((decision) => decision.fieldId === id)!;

describe("planner (Track 203)", () => {
  it("chooses YES for the adverb authorization question from the saved U.S. answer", () => {
    const field = radio("QA_1", ADVERB_AUTHORIZATION, ["YES", "NO"]);
    const resolution: FieldResolution = { status: "RESOLVED", key: "authorized_to_work", scope: "country:US", display: "Yes", value: true };
    const { decisions } = plan([field], inputs(new Map([[field.id, resolution]])));
    expect(decisionOf(decisions, field.id)).toMatchObject({ action: "choose", value: "YES", basis: { kind: "fact", key: "authorized_to_work", scope: "country:US" } });
  });

  it("pauses the completed-years question without linking the course list", () => {
    const field = radio("QA_2", STUDY_YEARS, ["YES", "NO"]);
    const { decisions } = plan([field], inputs(new Map([[field.id, { status: "UNAVAILABLE", held: true }]])));
    const decision = decisionOf(decisions, field.id);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.key ?? null).toBeNull();
  });
});
