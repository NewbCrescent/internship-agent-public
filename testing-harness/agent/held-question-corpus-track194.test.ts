import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import { conditionalYesFollowUp, planAutofill, type FieldResolution, type PlannerInputs } from "@internship-agent/browser";
import type { BrowserField, FillDecision, RecognizedForm } from "@internship-agent/domain";

/**
 * Track 194 regression corpus (2026-12-06): held questions the saved answers or the profile settle. Labels, field kinds,
 * option lists, and step order follow the stored pauses and decisions of runs <run id> (Workday), <run id> and <run id>
 * (Greenhouse); every candidate value here (field of study, address, degree, dates) is fictional.
 */

const mapper = new DeterministicQuestionMapper();
const US = { postingCountryCode: "US", companyName: "Fixture Co" };
const keyOf = async (question: string) => {
  const mapped = await mapper.map(question, US);
  return mapped.status === "MAPPED" ? mapped.key : mapped.status;
};

const ENROLLED = "Are you currently enrolled in a degree seeking program?";
const START_MONTH = "Please select the month you will be able to start your internship.";
const MAJOR = "If you answered \"Yes\" to question 1, please provide your major. If you did not answer \"Yes\", please enter \"N/A\".";
const ADDRESS = "If you answered \"Yes\" to question 1, please provide your permanent address. If you did not answer \"Yes\", please enter \"N/A\".";
const DEGREE_PROGRAM = "What is your Current Degree Program?";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

describe("mapper: enrollment and start month (Track 194)", () => {
  it("maps the degree-seeking enrollment question and the internship start month", async () => {
    expect(await mapper.map(ENROLLED, US)).toMatchObject({ status: "MAPPED", key: "enrolled_full_time", scope: { kind: "global" }, method: "deterministic" });
    expect(await mapper.map(START_MONTH, US)).toMatchObject({ status: "MAPPED", key: "available_start_date", scope: { kind: "global" }, method: "deterministic" });
  });

  it("keeps other month questions off the internship start date", async () => {
    for (const question of ["Start date month", "Graduation month", "What month do you plan to start full-time employment after you graduate?"]) {
      expect(await keyOf(question), question).not.toBe("available_start_date");
    }
  });
});

const STEP = "Application Questions 2 of 2";
const PROFILE = {
  fieldOfStudy: "Fixture Studies",
  addressLine1: "1 Example Way",
  addressCity: "Sampletown",
  addressRegion: "CA",
  addressPostalCode: "90000",
  addressCountry: "United States"
};
const TODAY = "2030-01-10";
const WINDOW = { start: "2030-05-20", end: "2030-08-20" };
const inputs = (resolutions: Map<string, FieldResolution> = new Map(), extra: Partial<PlannerInputs> = {}): PlannerInputs => ({
  profile: PROFILE,
  resolutions,
  packageAnswers: [],
  variantId: null,
  education: {
    school: "Fixture State University",
    degree: "B.S. Fixture Engineering",
    graduation: { date: "2032-05-15", basis: { kind: "profile", field: "graduationDate" } }
  },
  standing: { acceptDataConsent: false, signAttestations: false, today: TODAY },
  availability: WINDOW,
  ...extra
});
const select = (id: string, label: string, options: string[]): BrowserField => ({ id, label, kind: "select", required: true, options });
const textarea = (id: string, label: string): BrowserField => ({ id, label, kind: "textarea", required: true });
const plan = (fields: BrowserField[], planned: PlannerInputs) =>
  planAutofill({ url: "https://fixture.wd1.myworkdayjobs.com/apply", title: "Apply", fields } satisfies RecognizedForm, planned);
const decisionOf = (decisions: FillDecision[], id: string) => decisions.find((decision) => decision.fieldId === id)!;
const enrolled = (value: boolean): FieldResolution => ({ status: "RESOLVED", key: "enrolled_full_time", scope: "global", display: value ? "Yes" : "No", value });

const MAJORS = ["Select One", "N/A", "Aerospace Engineering", "Fixture Studies", "Other Studies", "OTHER"];
const workdayStep = (prefix = `${STEP}::`) => [
  select(`${prefix}q1`, ENROLLED, ["Select One", "Yes", "No"]),
  textarea(`${prefix}q2`, "How many credit hours towards your degree do you anticipate having completed by the time you would start this position?"),
  select(`${prefix}q3`, MAJOR, MAJORS),
  textarea(`${prefix}q4`, ADDRESS),
  select(`${prefix}q5`, DEGREE_PROGRAM, ["Select One", "Associates", "Bachelors", "Masters", "Ph.D."])
];

describe("planner: conditional Yes follow-ups (Track 194)", () => {
  it("parses the follow-up wording into its question number and core question", () => {
    expect(conditionalYesFollowUp(MAJOR)).toEqual({ question: 1, core: "please provide your major" });
    expect(conditionalYesFollowUp(ADDRESS)).toEqual({ question: 1, core: "please provide your permanent address" });
    expect(conditionalYesFollowUp("If you answered “Yes” to question 3, please provide your major. If you did not answer “Yes”, please enter “N/A”.")).toEqual({ question: 3, core: "please provide your major" });
    expect(conditionalYesFollowUp("Please provide your major.")).toBeNull();
    expect(conditionalYesFollowUp("If you answered \"Yes\" to question 1, please provide your veteran status. If you did not answer \"Yes\", please enter \"N/A\".")).toBeNull();
  });

  it("answers the major and permanent address once question 1 on the step is answered Yes", () => {
    const { decisions } = plan(workdayStep(), inputs(new Map([[`${STEP}::q1`, enrolled(true)]])));
    expect(decisionOf(decisions, `${STEP}::q1`)).toMatchObject({ action: "choose", value: "Yes" });
    expect(decisionOf(decisions, `${STEP}::q2`).action).toBe("pause");
    const major = decisionOf(decisions, `${STEP}::q3`);
    expect(major).toMatchObject({ action: "choose", value: "Fixture Studies", basis: { kind: "profile", field: "fieldOfStudy" } });
    expect(major.reason).toMatch(/^Question 1 on this page was answered Yes, so: /);
    expect(decisionOf(decisions, `${STEP}::q4`)).toMatchObject({ action: "fill", value: "1 Example Way, Sampletown, CA 90000", basis: { kind: "profile", field: "address" } });
  });

  it("pauses both follow-ups when question 1 is No or not settled", () => {
    for (const resolutions of [new Map([[`${STEP}::q1`, enrolled(false)]]), new Map<string, FieldResolution>()]) {
      const { decisions } = plan(workdayStep(), inputs(resolutions));
      expect(decisionOf(decisions, `${STEP}::q3`).action).toBe("pause");
      expect(decisionOf(decisions, `${STEP}::q4`).action).toBe("pause");
    }
  });

  it("pauses a follow-up whose ids name no step and no answer is passed in", () => {
    const { decisions } = plan(workdayStep(""), inputs(new Map([["q1", enrolled(true)]])));
    expect(decisionOf(decisions, "q3").action).toBe("pause");
  });

  it("answers a lone follow-up from the answer the stop re-check passes in", () => {
    const field = select(`${STEP}::q3`, MAJOR, MAJORS);
    const answered = plan([field], inputs(new Map(), { conditionalAnswers: new Map([[field.id, "Yes"]]) }));
    expect(decisionOf(answered.decisions, field.id)).toMatchObject({ action: "choose", value: "Fixture Studies" });
    const no = plan([field], inputs(new Map(), { conditionalAnswers: new Map([[field.id, "No"]]) }));
    expect(decisionOf(no.decisions, field.id).action).toBe("pause");
  });

  it("reads the whole question kept beside a clipped label", () => {
    const field: BrowserField = { ...textarea(`${STEP}::q4`, "If you answered \"Yes\" to question 1, please provide your perm…"), fullLabel: ADDRESS };
    const { decisions } = plan([field], inputs(new Map(), { conditionalAnswers: new Map([[field.id, "Yes"]]) }));
    expect(decisionOf(decisions, field.id)).toMatchObject({ action: "fill", value: "1 Example Way, Sampletown, CA 90000" });
  });
});

describe("planner: current degree program (Track 194)", () => {
  const field = select("q", DEGREE_PROGRAM, ["Select One", "Associates", "Bachelors", "Masters", "Ph.D."]);

  it("chooses the one bachelor's option while the graduation date is ahead", () => {
    expect(decisionOf(plan([field], inputs()).decisions, "q")).toMatchObject({ action: "choose", value: "Bachelors", basis: { kind: "profile", field: "degree" } });
  });

  it("does not choose from a list of majors or after graduation", () => {
    const majors = select("q", DEGREE_PROGRAM, ["Select One", "Fixture Studies", "Other Studies"]);
    expect(decisionOf(plan([majors], inputs()).decisions, "q").action).not.toBe("choose");
    const graduated = inputs(new Map(), { standing: { acceptDataConsent: false, signAttestations: false, today: "2033-01-10" } });
    expect(decisionOf(plan([field], graduated).decisions, "q").action).not.toBe("choose");
  });
});

describe("planner: enrollment status by the start of employment (Track 194)", () => {
  const LABEL = "Please select your enrollment status:";
  const three = [
    "I will be enrolled in a bachelor’s degree program by the start of employment",
    "I will be enrolled in a graduate degree program by the start of employment",
    "None of the above"
  ];
  const discipline = [
    "I will be enrolled in a bachelor’s degree program in an engineering, physics or math discipline by start of employment",
    "I will not be enrolled in a bachelor’s degree program in an engineering, physics or math discipline by start of employment"
  ];
  const decide = (options: string[], planned: PlannerInputs = inputs()) => decisionOf(plan([select("q", LABEL, options)], planned).decisions, "q");

  it("chooses the bachelor's option when graduation is after the saved availability window", () => {
    expect(decide(three)).toMatchObject({ action: "choose", value: three[0], basis: { kind: "profile", field: "degree" } });
  });

  it("pauses discipline options, a missing window, and a graduation before the window ends", () => {
    expect(decide(discipline).action).toBe("pause");
    expect(decide(three, inputs(new Map(), { availability: undefined })).action).toBe("pause");
    expect(decide(three, inputs(new Map(), { availability: { start: null, end: null } })).action).toBe("pause");
    const early = inputs();
    early.education = { ...early.education!, graduation: { date: "2030-06-15", basis: { kind: "profile", field: "graduationDate" } } };
    expect(decide(three, early).action).toBe("pause");
  });
});

describe("planner: internship start month (Track 194)", () => {
  const start: FieldResolution = { status: "RESOLVED", key: "available_start_date", scope: "global", display: "2030-05-20", value: "2030-05-20" };

  it("chooses the saved start month from a bare-month list", () => {
    expect(decisionOf(plan([select("q", START_MONTH, MONTHS)], inputs(new Map([["q", start]]))).decisions, "q"))
      .toMatchObject({ action: "choose", value: "May", basis: { kind: "fact", key: "available_start_date" } });
  });

  it("does not use the bare-month rule for month-and-year options", () => {
    const decision = decisionOf(plan([select("q", START_MONTH, ["May 2030", "June 2030"])], inputs(new Map([["q", start]]))).decisions, "q");
    expect(decision.reason).not.toMatch(/saved available start date is in/);
  });
});
