import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper, reconcileFullQuestion } from "@internship-agent/agent";
import { planAutofill, type FieldResolution, type PlannerInputs } from "@internship-agent/browser";
import type { BrowserField, FillDecision, QuestionContext, QuestionMapping, QuestionResolution, RecognizedForm } from "@internship-agent/domain";

import { track214WorkAuthorizationReading } from "../../packages/agent/src/work-authorization-wordings";

/**
 * (Track 214) Held work-authorization and citizenship wordings the saved U.S. citizenship, U.S. work authorization, and
 * export-control answers strictly entail. fixture: modelled (copied from stored pause records, not a DOM capture); every
 * company name is fictional. Near misses (another country, no country on a non-U.S. posting, a clearance, a qualifier on the
 * citizenship, a condition in the notice) and the wordings the run deliberately leaves with the candidate (proof or
 * documentation, an immigration-status text box) keep their present handling.
 */

const mapper = new DeterministicQuestionMapper();
const SELECT: QuestionContext = { postingCountryCode: "US", companyName: "Fixture Co", fieldKind: "select" };
const RADIO: QuestionContext = { postingCountryCode: "US", companyName: "Fixture Co", fieldKind: "radio" };
const clipped = (label: string) => `${label.slice(0, 299)}…`;

const PERMANENT = "Do you have legal authority to work permanently in the United States?";
const IRCA = "As required by the Immigration Reform and Control Act of 1986 (IRCA), Fixture Motors has a legal obligation to employ only persons who can establish identity and authorization to work in the United States. The responsibility to comply with the IRCA is very important to Fixture Motors. Do you currently have unrestricted employment authorization that will allow you to work with any employer in the United States for an unlimited duration?";
const CURRENTLY_ANY_EMPLOYER = "Are you currently authorized to work for any employer in the United States?";
const ELIGIBLE_NOTICE = "Are you legally eligible for employment in the United States? In compliance with federal law, all persons hired will be required to verify identity and eligibility to work in the United States and to complete the required employment eligibility verification document upon hire. Fixture Probe Inc. dba Fixture Probe Systems® participates in E-Verify and will provide the federal government with your Form I-9 information to confirm that you are authorized to work in the U.S..";
const WITHOUT_SPONSORSHIP = "Are you able to work without requiring sponsorship for visa status (either now or in the future)?";
const YES_IF_CITIZEN = "Due to the nature of our work, it is required that all employees/candidates be US citizens. Please respond \"yes\" if you are a U.S. citizen and \"no\" if you are not. Thank you!";

const unrestrictedGlobal = { status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" }, method: "deterministic" };
const notMapping = (mapping: QuestionMapping, key: string) => mapping.status !== "MAPPED" || mapping.key !== key;

describe("work-authorization wordings the saved answers settle (Track 214)", () => {
  it("maps permanent legal authority in the United States to the unrestricted right to work", async () => {
    expect(await mapper.map(PERMANENT, SELECT)).toMatchObject(unrestrictedGlobal);
    expect(notMapping(await mapper.map("Do you have legal authority to work permanently in Canada?", SELECT), "unrestricted_us_work_authorization")).toBe(true);
    const noCountry = await mapper.map("Do you have legal authority to work permanently?", { ...SELECT, postingCountryCode: "CA" });
    expect(noCountry.status).toBe("AMBIGUOUS");
    expect(noCountry.status === "AMBIGUOUS" && noCountry.reason.startsWith("(Track 214)")).toBe(true);
  });

  it("maps being able to work without requiring sponsorship now or in the future to the unrestricted right to work", async () => {
    expect(await mapper.map(WITHOUT_SPONSORSHIP, RADIO)).toMatchObject(unrestrictedGlobal);
    const canada = await mapper.map(WITHOUT_SPONSORSHIP, { ...RADIO, postingCountryCode: "CA" });
    expect(canada.status).toBe("AMBIGUOUS");
    expect(canada.status === "AMBIGUOUS" && canada.reason.startsWith("(Track 214)")).toBe(true);
    expect(notMapping(await mapper.map("Are you able to work without requiring sponsorship for a Secret clearance (either now or in the future)?", RADIO), "unrestricted_us_work_authorization")).toBe(true);
  });

  it("maps the respond-yes-if-citizen instruction to U.S. citizenship, and nothing that qualifies it", async () => {
    expect(await mapper.map(YES_IF_CITIZEN, RADIO)).toMatchObject({ status: "MAPPED", key: "us_citizen", scope: { kind: "global" }, method: "deterministic" });
    for (const variant of [
      "Due to the nature of our work, it is required that all employees/candidates be US citizens or permanent residents. Please respond \"yes\" if you are a U.S. citizen or a permanent resident and \"no\" if you are not.",
      "Please respond \"yes\" if you are a U.S. citizen by birth and \"no\" if you are not."
    ]) {
      expect(track214WorkAuthorizationReading(variant, RADIO), variant).toBeNull();
      expect(notMapping(await mapper.map(variant, RADIO), "us_citizen"), variant).toBe(true);
    }
    // A qualifier after "citizen" is never read by the Track 214 rule, and (Track 222) the residence condition holds the whole wording.
    const texas = "Please respond \"yes\" if you are a U.S. citizen and live in Texas.";
    expect(track214WorkAuthorizationReading(texas, RADIO)).toBeNull();
    const texasMapping = await mapper.map(texas, RADIO);
    expect(texasMapping.status).toBe("AMBIGUOUS");
    expect(texasMapping.status === "AMBIGUOUS" && texasMapping.reason.startsWith("(Track 222)")).toBe(true);
    expect(notMapping(await mapper.map(YES_IF_CITIZEN, { ...RADIO, fieldKind: "text" }), "us_citizen")).toBe(true);
  });

  it("reads the any-employer wording with currently as the unrestricted right to work", async () => {
    expect(await mapper.map(CURRENTLY_ANY_EMPLOYER, SELECT)).toMatchObject(unrestrictedGlobal);
  });

  it("reads the leading eligibility question before an E-Verify notice, clipped or whole", async () => {
    const authorizedUs = { status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" } };
    expect(await mapper.map(clipped(ELIGIBLE_NOTICE), RADIO)).toMatchObject(authorizedUs);
    expect(await mapper.map(ELIGIBLE_NOTICE, RADIO)).toMatchObject(authorizedUs);
  });

  it("keeps a notice that adds a citizenship requirement or a condition on Yes with the candidate", async () => {
    expect(notMapping(await mapper.map(`${ELIGIBLE_NOTICE} You must be a U.S. citizen.`, RADIO), "authorized_to_work")).toBe(true);
    // A condition on Yes in the notice is never re-read by the Track 214 rule, and (Track 222) it holds the whole wording.
    const conditioned = "Are you legally eligible for employment in the United States? Select yes only if you can provide proof of eligibility upon hire.";
    expect(track214WorkAuthorizationReading(conditioned, RADIO)).toBeNull();
    const conditionedMapping = await mapper.map(conditioned, RADIO);
    expect(conditionedMapping.status).toBe("AMBIGUOUS");
    expect(conditionedMapping.status === "AMBIGUOUS" && conditionedMapping.reason.startsWith("(Track 222)")).toBe(true);
  });

  it("leaves proof, documentation, and status text-box wordings as they were", async () => {
    const proofWithClearance = await mapper.map("Some positions with Fixture Health require government security clearances. You may be required to provide proof of U.S. citizenship. Are you able to provide proof of U.S. citizenship?", SELECT);
    expect(proofWithClearance.status).toBe("AMBIGUOUS");
    expect((await mapper.map("Can you, after employment, offer proof of your legal right to work in the U.S.?", SELECT)).status).toBe("UNMAPPED");
    expect((await mapper.map("What is your current immigration status?", { ...SELECT, fieldKind: "textarea" })).status).toBe("AMBIGUOUS");
  });
});

describe("a clipped authorization label refined by its unrestricted whole text (Track 214)", () => {
  const mapping = (key: string, scope: { kind: "global" } | { kind: "country"; code: string }) =>
    ({ status: "MAPPED" as const, key, scope, confidence: 0.9, method: "deterministic" as const, explanation: "fixture" });
  const needs = (key: string, scope: { kind: "global" } | { kind: "country"; code: string }): QuestionResolution =>
    ({ status: "NEEDS_INPUT", question: "fixture", mapping: mapping(key, scope) as never, reason: "fixture" });

  it("uses the whole text's unrestricted reading for a U.S. authorization label", () => {
    const full = needs("unrestricted_us_work_authorization", { kind: "global" });
    expect(reconcileFullQuestion(needs("authorized_to_work", { kind: "country", code: "US" }), full)).toBe(full);
  });

  it("still waits in the other direction or for another country", () => {
    expect(reconcileFullQuestion(needs("unrestricted_us_work_authorization", { kind: "global" }), needs("authorized_to_work", { kind: "country", code: "US" })).status).toBe("AMBIGUOUS");
    expect(reconcileFullQuestion(needs("authorized_to_work", { kind: "country", code: "CA" }), needs("unrestricted_us_work_authorization", { kind: "global" })).status).toBe("AMBIGUOUS");
  });
});

const TODAY = "2030-01-10";
const inputs = (resolutions: Map<string, FieldResolution>): PlannerInputs => ({
  profile: { fieldOfStudy: "Fixture Studies" },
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
const field = (id: string, label: string, kind: "select" | "radio", options: string[], fullLabel?: string): BrowserField =>
  ({ id, label, kind, required: true, options, ...(fullLabel ? { fullLabel } : {}) });
const plan = (fields: BrowserField[], planned: PlannerInputs) =>
  planAutofill({ url: "https://apply.fixture.example/apply", title: "Apply", fields } satisfies RecognizedForm, planned);
const decisionOf = (decisions: FillDecision[], id: string) => decisions.find((decision) => decision.fieldId === id)!;
const citizen: FieldResolution = { status: "RESOLVED", key: "us_citizen", scope: "global", display: "Yes", value: true };
const unrestricted: FieldResolution = { status: "RESOLVED", key: "unrestricted_us_work_authorization", scope: "global", display: "Yes", value: true };

const EXPORT_PREAMBLE = "As the position you are applying for requires access to export controlled technology, we must ask the following questions for the sole purpose of ensuring compliance with U.S. rules concerning the export of controlled or protected technologies or information, including but not limited to U.S. State Department regulations at 22 C.F.R. Part 120 et seq., the U.S. Department of Commerce’s Export Administration Regulations found in 15 C.F.R. Part 730 et seq., and the Office of Foreign Assets Control, Department of the Treasury Regulations at 31 C.F.R. Part 500 et seq., as may be amended (collectively, “Export Control Laws”). If you do wish to be considered for this position whose activities are subject to the Export Control Laws, then you must answer the following question:";

describe("planner (Track 214)", () => {
  it("chooses the U.S. citizen option of the three status lists from a resolved citizenship Yes", () => {
    const lists = [
      field("work-status", "Work Status", "select", ["Select One", "None", "US Citizen", "Permanent Resident", "H1 Visa", "TN Visa", "F1 Visa", "Decline to Self Identify"]),
      field("five-status", "Until such time as current restrictions are adjusted, Fixture Power may be unable to hire applicants whose status is other than one of the five status options listed. Please advise your current status.", "select", ["US Citizen", "US National", "Asylee", "Refugee", "Lawful Permanent Resident", "None of the Above"]),
      field("export", clipped(EXPORT_PREAMBLE), "select", ["(a) a citizen of the United States;", "(b) a U.S. national (*);", "(c) a lawful permanent resident of the United States (green card holder); or", "(d) a person admitted into the United States as an asylee or refugee:"], EXPORT_PREAMBLE)
    ];
    const expected = ["US Citizen", "US Citizen", "(a) a citizen of the United States;"];
    for (const [index, list] of lists.entries()) {
      const { decisions } = plan([list], inputs(new Map([[list.id, citizen]])));
      expect(decisionOf(decisions, list.id), list.id).toMatchObject({ action: "choose", value: expected[index], basis: { kind: "fact", key: "us_citizen", scope: "global" } });
    }
  });

  it("chooses Yes for the unrestricted right to work on Yes/No lists, the any-employer wording with currently included", () => {
    const cases: Array<[BrowserField, string]> = [
      [field("permanent", PERMANENT, "select", ["Select One", "Yes", "No"]), "Yes"],
      [field("sponsorship", WITHOUT_SPONSORSHIP, "radio", ["YES", "NO"]), "YES"],
      [field("any-employer", CURRENTLY_ANY_EMPLOYER, "select", ["Yes", "No"]), "Yes"],
      [field("irca", clipped(IRCA), "select", ["Select One", "Yes", "No"], IRCA), "Yes"]
    ];
    for (const [question, answer] of cases) {
      const { decisions } = plan([question], inputs(new Map([[question.id, unrestricted]])));
      expect(decisionOf(decisions, question.id), question.id).toMatchObject({ action: "choose", value: answer, basis: { kind: "fact", key: "unrestricted_us_work_authorization", scope: "global" } });
    }
  });
});
