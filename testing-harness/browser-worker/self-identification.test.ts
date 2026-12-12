import { describe, expect, it } from "vitest";

import {
  classifyFieldRole,
  HISPANIC_CHECKBOX_REASON,
  hispanicCheckboxChoice,
  isCc305DisabilityQuestion,
  isIdentityQuestion,
  isOwnPronounsQuestion,
  isSensitiveRole,
  matchSelfIdentificationOption,
  mentionsPronouns,
  planAutofill,
  RACE_ONLY_DECLINE_REASON,
  selfIdentificationCategory,
  VETERAN_CLASSIFICATION_EMPTY_REASON,
  veteranClassificationLeftEmpty,
  type FieldResolution
} from "@internship-agent/browser";
import {
  SITE_VALUE_CONFIRMED_REASON, SITE_VALUE_KEPT_REASON, UNCONFIRMED_SITE_VALUE_PAUSE_REASON, UNCONFIRMED_SITE_VALUE_REASON, type BrowserField, type PauseRecord,
  type SelfIdentificationAnswers
} from "@internship-agent/domain";

import { pauseReviewEligible } from "../../packages/agent/src/pause-recheck";
import { OWN_PRONOUN_WORDINGS, THIRD_PARTY_PRONOUN_WORDINGS, UNLISTED_PRONOUN_WORDINGS } from "./pronoun-wordings";

// Each case saves one answer at a time: these are option-table checks, not a candidate.
function field(label: string, options: string[] | undefined, kind: BrowserField["kind"] = "select"): BrowserField {
  return { id: label.toLowerCase().replace(/\W+/g, "-"), label, kind, required: true, ...(options ? { options } : {}) };
}
const pick = (target: BrowserField, answers: SelfIdentificationAnswers) => matchSelfIdentificationOption(target, answers)?.option ?? null;

const greenhouseGender = field("Gender", ["Male", "Female", "Decline To Self Identify"]);
const ashbyGender = field("What is your gender?", ["Man", "Woman", "Non-binary", "I don't wish to answer"]);
const greenhouseHispanic = field("Are you Hispanic/Latino?", ["Yes", "No", "Decline To Self Identify"]);
const greenhouseRace = field("Race", [
  "American Indian or Alaskan Native", "Asian", "Black or African American", "Hispanic or Latino", "White",
  "Native Hawaiian or Other Pacific Islander", "Two or More Races", "Decline To Self Identify"
]);
const leverRace = field("Race/Ethnicity", [
  "Hispanic or Latino", "White (Not Hispanic or Latino)", "Black or African American (Not Hispanic or Latino)",
  "Asian (Not Hispanic or Latino)", "Two or More Races (Not Hispanic or Latino)", "Decline to self-identify"
]);
const greenhouseVeteran = field("Veteran Status", [
  "I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"
]);
const workdayVeteran = field("Please select the veteran status which most accurately describes your status", [
  "I am not a veteran", "I identify as a veteran, just not a protected veteran",
  "I identify as one or more of the classifications of protected veteran", "I do not wish to answer"
]);
const yesNoVeteran = field("Are you a protected veteran?", ["Yes", "No", "Decline to answer"]);
const disability = field("Disability Status", [
  "Yes, I have a disability (or previously had a disability)", "No, I do not have a disability", "I do not want to answer"
], "radio");

describe("voluntary self-identification option matching", () => {
  it("names one category per EEO question", () => {
    expect(selfIdentificationCategory(greenhouseGender)).toBe("gender");
    expect(selfIdentificationCategory(greenhouseHispanic)).toBe("hispanic");
    expect(selfIdentificationCategory(greenhouseRace)).toBe("race");
    expect(selfIdentificationCategory(leverRace)).toBe("race");
    expect(selfIdentificationCategory(workdayVeteran)).toBe("veteran");
    expect(selfIdentificationCategory(disability)).toBe("disability");
  });

  it("matches gender options", () => {
    expect(pick(greenhouseGender, { eeo_gender: "male" })).toBe("Male");
    expect(pick(greenhouseGender, { eeo_gender: "female" })).toBe("Female");
    expect(pick(greenhouseGender, { eeo_gender: "non_binary" })).toBeNull();
    expect(pick(ashbyGender, { eeo_gender: "male" })).toBe("Man");
    expect(pick(ashbyGender, { eeo_gender: "female" })).toBe("Woman");
    expect(pick(ashbyGender, { eeo_gender: "non_binary" })).toBe("Non-binary");
  });

  it("answers the Hispanic/Latino yes-no question from the saved race or ethnicity", () => {
    expect(pick(greenhouseHispanic, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Yes");
    expect(pick(greenhouseHispanic, { eeo_race_ethnicity: "asian" })).toBe("No");
    expect(pick(greenhouseHispanic, { eeo_race_ethnicity: "white" })).toBe("No");
  });

  it("matches every race category on a Greenhouse list", () => {
    const expected: Record<string, string> = {
      hispanic_or_latino: "Hispanic or Latino",
      white: "White",
      black_or_african_american: "Black or African American",
      asian: "Asian",
      american_indian_or_alaska_native: "American Indian or Alaskan Native",
      native_hawaiian_or_pacific_islander: "Native Hawaiian or Other Pacific Islander",
      two_or_more_races: "Two or More Races"
    };
    for (const [value, option] of Object.entries(expected)) {
      expect(pick(greenhouseRace, { eeo_race_ethnicity: value }), value).toBe(option);
    }
  });

  it("never reads a Lever “(Not Hispanic or Latino)” option as Hispanic or Latino", () => {
    expect(pick(leverRace, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Hispanic or Latino");
    expect(pick(leverRace, { eeo_race_ethnicity: "white" })).toBe("White (Not Hispanic or Latino)");
    expect(pick(leverRace, { eeo_race_ethnicity: "asian" })).toBe("Asian (Not Hispanic or Latino)");
    expect(pick(leverRace, { eeo_race_ethnicity: "two_or_more_races" })).toBe("Two or More Races (Not Hispanic or Latino)");
  });

  it("matches veteran status on Greenhouse, Workday, and yes-no forms", () => {
    expect(pick(greenhouseVeteran, { eeo_veteran_status: "not_veteran" })).toBe("I am not a protected veteran");
    expect(pick(greenhouseVeteran, { eeo_veteran_status: "veteran_not_protected" })).toBe("I am not a protected veteran");
    expect(pick(greenhouseVeteran, { eeo_veteran_status: "protected_veteran" })).toBe("I identify as one or more of the classifications of protected veteran");
    expect(pick(workdayVeteran, { eeo_veteran_status: "not_veteran" })).toBe("I am not a veteran");
    expect(pick(workdayVeteran, { eeo_veteran_status: "veteran_not_protected" })).toBe("I identify as a veteran, just not a protected veteran");
    expect(pick(workdayVeteran, { eeo_veteran_status: "protected_veteran" })).toBe("I identify as one or more of the classifications of protected veteran");
    expect(pick(yesNoVeteran, { eeo_veteran_status: "not_veteran" })).toBe("No");
    expect(pick(yesNoVeteran, { eeo_veteran_status: "veteran_not_protected" })).toBe("No");
    expect(pick(yesNoVeteran, { eeo_veteran_status: "protected_veteran" })).toBe("Yes");
  });

  it("matches the CC-305 disability answers", () => {
    expect(pick(disability, { eeo_disability_status: "has_disability" })).toBe("Yes, I have a disability (or previously had a disability)");
    expect(pick(disability, { eeo_disability_status: "no_disability" })).toBe("No, I do not have a disability");
  });

  it("holds when the question is not a voluntary single-category select or radio", () => {
    expect(pick(field("Gender", undefined, "text"), { eeo_gender: "female" })).toBeNull();
    expect(pick(field("Gender", undefined, "textarea"), { eeo_gender: "female" })).toBeNull();
    expect(pick(field("Disability", ["Yes", "No", "I do not want to answer"], "checkbox"), { eeo_disability_status: "has_disability" })).toBeNull();
    expect(pick(field("Gender and veteran status", ["Female", "Male", "Decline to answer"]), { eeo_gender: "female" })).toBeNull();
    expect(pick(field("Gender", ["Female", "F", "Decline to answer"]), { eeo_gender: "female" })).toBeNull();
    for (const label of ["Gender pronouns", "Sexual orientation", "Do you identify as transgender?", "Do you need a disability accommodation?", "Sex assigned at birth"]) {
      const target = field(label, ["Yes", "No", "Female", "Decline to answer"]);
      expect(pick(target, { eeo_gender: "female", eeo_disability_status: "has_disability" }), label).toBeNull();
    }
    expect(pick(greenhouseGender, {})).toBeNull();
    expect(pick(greenhouseGender, { eeo_race_ethnicity: "asian" })).toBeNull();
    expect(pick(greenhouseGender, { eeo_gender: "unknown_value" })).toBeNull();
  });

  it("answers Greenhouse's \"How would you describe your …? (mark all that apply)\" lists with the one matching option", () => {
    const decline = ["I prefer to self-describe", "I don't wish to answer"];
    const gender = field("How would you describe your gender identity? (mark all that apply)", ["Man", "Non-binary", "Woman", ...decline]);
    const race = field("How would you describe your racial/ethnic background? (mark all that apply)", [
      "Black or of African descent", "East Asian", "Hispanic, Latinx or of Spanish Origin", "Indigenous, American Indian or Alaska Native",
      "Middle Eastern or North African", "Native Hawaiian or Pacific Islander", "South Asian", "Southeast Asian", "White or European", ...decline
    ]);
    expect(selfIdentificationCategory(gender)).toBe("gender");
    expect(selfIdentificationCategory(race)).toBe("race");
    expect(pick(gender, { eeo_gender: "male" })).toBe("Man");
    expect(pick(race, { eeo_race_ethnicity: "white" })).toBe("White or European");
    expect(pick(race, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Hispanic, Latinx or of Spanish Origin");
    // "East Asian", "South Asian", and "Southeast Asian" are several or none: no single match.
    expect(pick(race, { eeo_race_ethnicity: "asian" })).toBeNull();
    const orientation = field("How would you describe your sexual orientation? (mark all that apply)", ["Heterosexual", "Gay", ...decline]);
    const transgender = field("Do you identify as transgender?", ["Yes", "No", ...decline]);
    expect(pick(orientation, { eeo_gender: "male" })).toBeNull();
    expect(pick(transgender, { eeo_gender: "male" })).toBeNull();
    // An open "Describe your …" prompt is still not the self-identification itself.
    expect(pick(field("Describe your gender identity", ["Man", "Woman", "I don't wish to answer"]), { eeo_gender: "male" })).toBeNull();
  });
});

function plan(fields: BrowserField[], resolutions: Array<[string, FieldResolution]>) {
  return planAutofill({ url: "https://example.test/apply", title: "Apply", fields }, {
    profile: {},
    resolutions: new Map(resolutions),
    packageAnswers: [],
    variantId: null
  });
}

describe("planning saved self-identification and saved answers", () => {
  it("chooses a matched EEO option with a fact basis and a reason that never names the answer", () => {
    const result = plan([greenhouseGender], [[greenhouseGender.id, { status: "SELF_IDENTIFIED", key: "eeo_gender", option: "Female" }]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "Female", basis: { kind: "fact", key: "eeo_gender", scope: "global" } });
    expect(result.decisions[0]!.reason).not.toMatch(/female/i);
  });

  it("pauses an EEO question whose saved option is not offered, or with no saved answer", () => {
    const stale = plan([greenhouseGender], [[greenhouseGender.id, { status: "SELF_IDENTIFIED", key: "eeo_gender", option: "Woman" }]]);
    expect(stale.decisions[0]).toMatchObject({ action: "pause" });
    expect(stale.pauses[0]).toMatchObject({ sensitive: true });
    const none = plan([greenhouseGender], [[greenhouseGender.id, { status: "UNAVAILABLE" }]]);
    expect(none.decisions[0]).toMatchObject({ action: "pause" });
    expect(none.pauses[0]).toMatchObject({ sensitive: true });
  });

  const heard = (display: string): FieldResolution => ({ status: "RESOLVED", key: "how_heard", scope: "global", display, value: display });

  it("chooses the saved how-heard answer verbatim when offered, else LinkedIn", () => {
    const offered = field("How did you hear about us?", ["Employee Referral", "Job Board", "Online Job Board", "LinkedIn"]);
    expect(plan([offered], [[offered.id, heard("Online job board")]]).decisions[0]).toMatchObject({
      action: "choose", value: "Online Job Board", basis: { kind: "fact", key: "how_heard" }
    });
    const linkedin = field("How did you hear about us?", ["Employee Referral", "LinkedIn", "Indeed"]);
    expect(plan([linkedin], [[linkedin.id, heard("Online job board")]]).decisions[0]).toMatchObject({
      action: "choose", value: "LinkedIn", basis: { kind: "fact", key: "how_heard" }
    });
  });

  it("writes the saved how-heard text into a free-text field and keeps a Workday pick", () => {
    const text = field("How did you hear about this job?", undefined, "text");
    expect(plan([text], [[text.id, heard("Online job board")]]).decisions[0]).toMatchObject({ action: "fill", value: "Online job board" });
    const shown: BrowserField = { ...field("How Did You Hear About Us?", undefined), currentValue: "Job Board" };
    expect(plan([shown], [[shown.id, heard("Online job board")]]).decisions[0]).toMatchObject({ action: "keep", value: "Job Board", reason: SITE_VALUE_KEPT_REASON });
  });

  it("asks a value the site already shows when a recognized question has no saved answer that confirms it (Track 179)", () => {
    const country: BrowserField = { ...field("Country Phone Code", undefined), currentValue: "Fixtureland (+1)" };
    expect(plan([country], []).decisions[0]).toMatchObject({ action: "keep", value: "Fixtureland (+1)", reason: SITE_VALUE_KEPT_REASON });
    expect(plan([country], [[country.id, { status: "UNAVAILABLE" }]]).decisions[0]).toMatchObject({ action: "keep", reason: SITE_VALUE_KEPT_REASON });
    const held = plan([country], [[country.id, { status: "UNAVAILABLE", held: true }]]);
    expect(held.decisions[0]).toMatchObject({
      action: "pause", value: null, basis: null, reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON,
      pause: { question: 'How should "Country Phone Code" be answered?', key: null }
    });
    expect(held.pauses).toHaveLength(1);
    expect(held.pauses[0]).toMatchObject({ label: "Country Phone Code", status: "open", suggestedKey: null, sensitive: false });
    const group: BrowserField = { ...field("Which shifts can you work?", ["Days", "Nights"], "checkbox"), currentValue: "Days" };
    const needsInput = plan([group], [[group.id, { status: "NEEDS_INPUT", key: "x", scope: "global" }]]);
    expect(needsInput.decisions[0]).toMatchObject({
      action: "pause", basis: null, reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON, pause: { key: "x", scope: "global", heldByRule: true }
    });
    expect(needsInput.pauses[0]).toMatchObject({ suggestedKey: "x", suggestedScope: "global", heldByRule: true, options: ["Days", "Nights"] });
    // A saved answer that matches none of the options never lets the shown one through: it is asked.
    const unfit = plan([group], [[group.id, { status: "RESOLVED", key: "x", scope: "global", display: "Weekends", value: "Weekends" }]]);
    expect(unfit.decisions[0]).toMatchObject({ action: "pause", reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON, pause: { key: "x", heldByRule: true } });
    for (const result of [held, needsInput, unfit]) {
      const decision = result.decisions[0]!;
      for (const text of [decision.reason, decision.pause?.question ?? "", result.pauses[0]?.question ?? ""]) {
        expect(text).not.toMatch(/Fixtureland|Days|Weekends/);
      }
      expect(result.decisions.some((entry) => entry.reason === UNCONFIRMED_SITE_VALUE_REASON)).toBe(false);
    }
  });

  it("keeps a shown value a saved question answer matches exactly as confirmed, and asks one it does not match (Track 179)", () => {
    const answerId = "00000000-0000-4000-8000-000000000179";
    const color: BrowserField = { ...field("Favorite fixture color", undefined, "text"), currentValue: "Teal" };
    const saved = (answer: string): FieldResolution => ({ status: "REMEMBERED_ANSWER", answerId, answer, answerKey: "favorite fixture color", answerKind: "option" });
    const matched = plan([color], [[color.id, saved("teal")]]);
    expect(matched.pauses).toEqual([]);
    expect(matched.decisions[0]).toMatchObject({ action: "keep", value: "Teal", reason: SITE_VALUE_CONFIRMED_REASON, basis: { kind: "question_answer", answerId } });
    const other = plan([color], [[color.id, saved("Coral")]]);
    expect(other.decisions[0]).toMatchObject({ action: "pause", basis: null, reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON });
    expect(other.pauses).toHaveLength(1);
    for (const text of [other.decisions[0]!.reason, other.decisions[0]!.pause?.question ?? "", other.pauses[0]!.question]) {
      expect(text).not.toMatch(/coral|teal/i);
    }
  });

  it("matches saved pronouns to a longer option and fills free text", () => {
    const pronouns: FieldResolution = { status: "RESOLVED", key: "pronouns", scope: "global", display: "he/him", value: "he/him" };
    const select = field("Pronouns", ["She/Her", "He/Him/His", "They/Them"]);
    expect(plan([select], [[select.id, pronouns]]).decisions[0]).toMatchObject({ action: "choose", value: "He/Him/His", basis: { kind: "fact", key: "pronouns" } });
    const text = field("What are your pronouns?", undefined, "text");
    expect(plan([text], [[text.id, pronouns]]).decisions[0]).toMatchObject({ action: "fill", value: "he/him" });
  });
});

describe("sexual orientation and transgender identity (2026-11-24)", () => {
  const decline = ["I prefer to self-describe", "I don't wish to answer"];
  const orientation = field("How would you describe your sexual orientation? (mark all that apply)", [
    "Asexual", "Bisexual and/or pansexual", "Gay", "Heterosexual", "Lesbian", "Queer", ...decline
  ]);
  const transgender = field("Do you identify as transgender?", ["Yes", "No", "I don't wish to answer"]);

  it("picks the one matching orientation option of a voluntary list", () => {
    expect(selfIdentificationCategory(orientation)).toBe("orientation");
    expect(pick(orientation, { eeo_sexual_orientation: "queer" })).toBe("Queer");
    expect(pick(orientation, { eeo_sexual_orientation: "pansexual" })).toBe("Bisexual and/or pansexual");
    expect(pick(orientation, { eeo_sexual_orientation: "heterosexual" })).toBe("Heterosexual");
    expect(pick(field("Sexual orientation", ["Straight", "Gay", "Decline to answer"]), { eeo_sexual_orientation: "heterosexual" })).toBe("Straight");
    expect(pick(orientation, { eeo_sexual_orientation: "unlisted_value" })).toBeNull();
  });

  it("never reads asexual as bisexual or pansexual", () => {
    expect(pick(field("Sexual orientation", ["Bisexual", "Pansexual", "Decline to answer"]), { eeo_sexual_orientation: "asexual" })).toBeNull();
    expect(pick(field("Sexual orientation", ["Bisexual", "Asexual", "Decline to answer"]), { eeo_sexual_orientation: "asexual" })).toBe("Asexual");
  });

  it("holds without a decline option or with two matches; an LGBTQ+ question takes both saved answers (Track 82)", () => {
    expect(pick(field("Sexual orientation", ["Gay", "Queer", "Heterosexual"]), { eeo_sexual_orientation: "queer" })).toBeNull();
    expect(pick(field("Sexual orientation", ["Gay man", "Gay woman", "Decline to answer"]), { eeo_sexual_orientation: "gay" })).toBeNull();
    expect(pick(field("Do you identify as LGBTQ+?", ["Yes", "No", "Decline to answer"]), { eeo_sexual_orientation: "queer", eeo_transgender: "transgender" })).toBe("Yes");
    expect(pick(field("What is your sexual orientation and gender?", ["Queer", "Woman", "Decline to answer"]), { eeo_sexual_orientation: "queer", eeo_gender: "female" })).toBeNull();
  });

  it("answers the transgender question from its own saved answer", () => {
    expect(selfIdentificationCategory(transgender)).toBe("transgender");
    expect(pick(transgender, { eeo_transgender: "not_transgender" })).toBe("No");
    expect(pick(transgender, { eeo_transgender: "transgender" })).toBe("Yes");
    expect(pick(field("Transgender identity", ["I am transgender", "I am not transgender", "Decline to answer"]), { eeo_transgender: "transgender" })).toBe("I am transgender");
    expect(pick(field("Transgender identity", ["I am transgender", "I am not transgender", "Decline to answer"]), { eeo_transgender: "not_transgender" })).toBe("I am not transgender");
    expect(pick(transgender, { eeo_gender: "non_binary" })).toBeNull();
  });

  it("accepts a \"mark all that apply\" checkbox group, never another checkbox group", () => {
    const boxes = field("How would you describe your sexual orientation? (mark all that apply)", ["Gay", "Queer", "Heterosexual", ...decline], "checkbox");
    expect(selfIdentificationCategory(boxes)).toBe("orientation");
    expect(pick(boxes, { eeo_sexual_orientation: "queer" })).toBe("Queer");
    const plain = field("Sexual orientation", ["Gay", "Queer", "Heterosexual", ...decline], "checkbox");
    expect(pick(plain, { eeo_sexual_orientation: "queer" })).toBeNull();
    const result = plan([boxes], [[boxes.id, { status: "SELF_IDENTIFIED", key: "eeo_sexual_orientation", option: "Queer" }]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "Queer", basis: { kind: "fact", key: "eeo_sexual_orientation", scope: "global" } });
    expect(result.decisions[0]!.reason).not.toMatch(/queer/i);
  });
});

describe("race-only lists take their decline option (the candidate's rule, 2026-11-26)", () => {
  // A synthetic copy of a race-only list seen on a Rippling form; the saved values are test values.
  const RACE_ONLY_OPTIONS = ["American Indian or Alaskan Native", "Asian", "Black or African American", "Middle Eastern or North African", "White",
    "Native Hawaiian or other Pacific Islander", "Two or more races", "Choose not to disclose"];
  const raceOnly = field("Please identify your race", RACE_ONLY_OPTIONS);
  const hispanic: SelfIdentificationAnswers = { eeo_race_ethnicity: "hispanic_or_latino" };
  const resolve = (target: BrowserField, answers: SelfIdentificationAnswers): FieldResolution => {
    const saved = matchSelfIdentificationOption(target, answers);
    return saved ? { status: "SELF_IDENTIFIED", ...saved } : { status: "UNAVAILABLE" };
  };
  const expectSensitivePause = (target: BrowserField, answers: SelfIdentificationAnswers) => {
    const result = plan([target], [[target.id, resolve(target, answers)]]);
    expect(result.decisions[0], target.label).toMatchObject({ action: "pause" });
    expect(result.pauses[0], target.label).toMatchObject({ sensitive: true });
  };

  it("chooses the decline option for a saved answer the race-only list does not offer", () => {
    expect(selfIdentificationCategory(raceOnly)).toBe("race");
    expect(matchSelfIdentificationOption(raceOnly, hispanic)).toEqual({ key: "eeo_race_ethnicity", option: "Choose not to disclose", rule: "race_only_decline" });
    for (const decline of ["I don't wish to answer", "Decline to self-identify", "Prefer not to say"]) {
      const target = field("Please identify your race", [...RACE_ONLY_OPTIONS.slice(0, -1), decline]);
      expect(pick(target, hispanic), decline).toBe(decline);
    }
    expect(pick(field("Please identify your race", RACE_ONLY_OPTIONS, "radio"), hispanic)).toBe("Choose not to disclose");
    expect(pick(field("What is your racial category?", RACE_ONLY_OPTIONS), hispanic)).toBe("Choose not to disclose");
  });

  it("chooses the saved answer's own option when the race-only list offers it", () => {
    expect(matchSelfIdentificationOption(raceOnly, { eeo_race_ethnicity: "white" })).toEqual({ key: "eeo_race_ethnicity", option: "White" });
    expect(pick(raceOnly, { eeo_race_ethnicity: "two_or_more_races" })).toBe("Two or more races");
  });

  it("keeps the existing match on combined race and ethnicity lists", () => {
    expect(pick(leverRace, hispanic)).toBe("Hispanic or Latino");
    expect(pick(greenhouseRace, hispanic)).toBe("Hispanic or Latino");
    for (const label of ["Race/Ethnicity", "What is your race or ethnicity?", "Ethnicity", "Race (Hispanic or Latino origin)"]) {
      expect(pick(field(label, RACE_ONLY_OPTIONS), hispanic), label).toBeNull();
    }
    expect(pick(greenhouseHispanic, hispanic)).toBe("Yes");
  });

  it("pauses a race-only list without exactly one decline option", () => {
    const noDecline = field("Please identify your race", RACE_ONLY_OPTIONS.slice(0, -1));
    expect(matchSelfIdentificationOption(noDecline, hispanic)).toBeNull();
    expectSensitivePause(noDecline, hispanic);
    const twoDeclines = field("Please identify your race", [...RACE_ONLY_OPTIONS, "I don't wish to answer"]);
    expect(matchSelfIdentificationOption(twoDeclines, hispanic)).toBeNull();
    expectSensitivePause(twoDeclines, hispanic);
  });

  it("pauses with nothing saved, an unknown saved value, or several matching options", () => {
    const ambiguous = field("Please identify your race", ["Asian Indian", "Asian American", "White", "Choose not to disclose"]);
    const cases: Array<[BrowserField, SelfIdentificationAnswers]> = [
      [raceOnly, {}],
      [raceOnly, { eeo_gender: "female" }],
      [raceOnly, { eeo_race_ethnicity: "unknown_value" }],
      [ambiguous, { eeo_race_ethnicity: "asian" }]
    ];
    for (const [target, answers] of cases) {
      expect(matchSelfIdentificationOption(target, answers), JSON.stringify(answers)).toBeNull();
      expectSensitivePause(target, answers);
    }
  });

  it("never names the saved answer in the decision reason or the plan", () => {
    const result = plan([raceOnly], [[raceOnly.id, resolve(raceOnly, hispanic)]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({
      action: "choose", value: "Choose not to disclose", basis: { kind: "fact", key: "eeo_race_ethnicity", scope: "global" }, reason: RACE_ONLY_DECLINE_REASON
    });
    expect(JSON.stringify(result)).not.toMatch(/hispanic|latin/i);
    const matched = plan([raceOnly], [[raceOnly.id, resolve(raceOnly, { eeo_race_ethnicity: "white" })]]);
    expect(matched.decisions[0]).toMatchObject({
      action: "choose", value: "White", reason: "Your saved voluntary self-identification answer matches one of the offered options."
    });
  });
});

describe("held self-identification questions (Track 82, fictional answers)", () => {
  const optional = (label: string, kind: BrowserField["kind"], options?: string[]): BrowserField =>
    ({ ...field(label, options, kind), required: false });
  const resolve = (target: BrowserField, answers: SelfIdentificationAnswers): FieldResolution => {
    const saved = matchSelfIdentificationOption(target, answers);
    if (saved) return { status: "SELF_IDENTIFIED", ...saved };
    if (veteranClassificationLeftEmpty(target, answers)) return { status: "SELF_IDENTIFIED", key: "eeo_veteran_status", option: "", rule: "veteran_classification_empty" };
    return { status: "UNAVAILABLE" };
  };
  const FICTIONAL_VALUES = /female|male|asian|white|hispanic|latin|queer|gay|heterosexual|transgender|veteran_not_protected|not_veteran|protected_veteran|non_binary|they\/them/i;

  it("answers a transgender list worded \"I do not identify as transgender\"", () => {
    const target = field("Transgender identity", ["I identify as transgender", "I do not identify as transgender", "I don't wish to answer"]);
    expect(pick(target, { eeo_transgender: "not_transgender" })).toBe("I do not identify as transgender");
    expect(pick(target, { eeo_transgender: "transgender" })).toBe("I identify as transgender");
  });

  it("answers \"I am a veteran or active military\" for any saved veteran, never \"not a veteran or active military\"", () => {
    const target = field("Veteran status", ["I am a veteran or active military", "I am not a veteran or active military", "I don't wish to answer"]);
    expect(pick(target, { eeo_veteran_status: "veteran_not_protected" })).toBe("I am a veteran or active military");
    expect(pick(target, { eeo_veteran_status: "protected_veteran" })).toBe("I am a veteran or active military");
    // Not serving now is not saved: the not-a-veteran answer does not settle "active military".
    expect(pick(target, { eeo_veteran_status: "not_veteran" })).toBeNull();
  });

  it("answers a combined \"not a protected veteran / prefer not to answer\" option by its first part", () => {
    const protectedOption = "I identify as one or more of the Classifications of Protected Veteran Listed above";
    const target = field("Please select your Protected Veteran Status. (A definition of each group is provided above.)", [
      protectedOption, "I am not a protected Veteran / I prefer not to answer"
    ]);
    expect(pick(target, { eeo_veteran_status: "not_veteran" })).toBe("I am not a protected Veteran / I prefer not to answer");
    expect(pick(target, { eeo_veteran_status: "veteran_not_protected" })).toBe("I am not a protected Veteran / I prefer not to answer");
    expect(pick(target, { eeo_veteran_status: "protected_veteran" })).toBe(protectedOption);
  });

  it("answers an LGBTQ+ membership question from the saved orientation and transgender answers", () => {
    const cargurus = field("LGBTQIA+ identity", ["I identify as LGBTQIA+", "I do not identify as LGBTQIA+", "I don't wish to answer"]);
    const community = field(
      "Do you consider yourself a member of the Lesbian, Gay, Bisexual and/or Transgender, Queer and Questioning (LGBTQ) community?",
      ["Yes", "No", "Prefer not to say"],
      "radio"
    );
    expect(selfIdentificationCategory(cargurus)).toBe("lgbtq");
    expect(selfIdentificationCategory(community)).toBe("lgbtq");
    expect(classifyFieldRole(cargurus)).toBe("eeo");
    expect(matchSelfIdentificationOption(cargurus, { eeo_sexual_orientation: "gay" })).toEqual({ key: "eeo_sexual_orientation", option: "I identify as LGBTQIA+" });
    expect(matchSelfIdentificationOption(community, { eeo_sexual_orientation: "gay" })).toEqual({ key: "eeo_sexual_orientation", option: "Yes" });
    expect(matchSelfIdentificationOption(community, { eeo_sexual_orientation: "heterosexual", eeo_transgender: "transgender" }))
      .toEqual({ key: "eeo_transgender", option: "Yes" });
    const straightCis: SelfIdentificationAnswers = { eeo_sexual_orientation: "heterosexual", eeo_transgender: "not_transgender" };
    expect(pick(cargurus, straightCis)).toBe("I do not identify as LGBTQIA+");
    expect(pick(community, straightCis)).toBe("No");
    for (const answers of [{ eeo_sexual_orientation: "heterosexual" }, { eeo_sexual_orientation: "asexual", eeo_transgender: "not_transgender" }, {}] as SelfIdentificationAnswers[]) {
      expect(pick(cargurus, answers), JSON.stringify(answers)).toBeNull();
      expect(pick(community, answers), JSON.stringify(answers)).toBeNull();
    }
    expect(pick(field("LGBTQIA+ identity", ["I identify as LGBTQIA+", "I do not identify as LGBTQIA+"]), { eeo_sexual_orientation: "gay" })).toBeNull();
    expect(pick(field("LGBTQ+ and gender identity", ["Yes", "No", "I don't wish to answer"]), { eeo_sexual_orientation: "gay", eeo_gender: "female" })).toBeNull();
  });

  it("classifies Hispanic, Latinx, or Spanish origin questions as EEO and answers them from the saved race or ethnicity", () => {
    const origin = field("Are you of Hispanic, Latinx or Spanish origin?", ["Yes", "No", "I don't wish to answer"]);
    const workday = field("Please indicate if you are Hispanic or Latino", ["Select One", "Yes", "No"]);
    for (const target of [origin, workday]) {
      expect(classifyFieldRole(target), target.label).toBe("eeo");
      expect(selfIdentificationCategory(target), target.label).toBe("hispanic");
      expect(pick(target, { eeo_race_ethnicity: "hispanic_or_latino" }), target.label).toBe("Yes");
      expect(pick(target, { eeo_race_ethnicity: "white" }), target.label).toBe("No");
    }
    expect(classifyFieldRole(field("Have you lived in Latin America?", ["Yes", "No"]))).not.toBe("eeo");
  });

  it("fills gender, race, and Hispanic lists without a decline option, never the other categories", () => {
    expect(pick(field("Gender", ["Male", "Female"]), { eeo_gender: "female" })).toBe("Female");
    expect(pick(field("Sex", ["Female", "Male"]), { eeo_gender: "female" })).toBe("Female");
    expect(pick(field("What gender do you identify as?", ["Female", "Male", "Non-binary"], "radio"), { eeo_gender: "non_binary" })).toBe("Non-binary");
    const race = field("Please identify your race", [
      "American Indian or Alaskan Native", "Asian", "Black or African American", "White", "Native Hawaiian or Other Pacific Islander", "Two or More Races"
    ]);
    expect(pick(race, { eeo_race_ethnicity: "asian" })).toBe("Asian");
    // No decline option to take: the race-only rule does not apply.
    expect(pick(race, { eeo_race_ethnicity: "hispanic_or_latino" })).toBeNull();
    expect(pick(field("Do you have a disability?", ["Yes", "No"]), { eeo_disability_status: "has_disability" })).toBeNull();
    expect(pick(field("Are you a veteran?", ["Yes", "No"]), { eeo_veteran_status: "protected_veteran" })).toBeNull();
    expect(pick(field("Sexual orientation", ["Gay", "Queer", "Heterosexual"]), { eeo_sexual_orientation: "queer" })).toBeNull();
    expect(pick(field("Do you identify as transgender?", ["Yes", "No"]), { eeo_transgender: "transgender" })).toBeNull();
    const long = `Gender (this voluntary question helps us meet our reporting obligations; ${"it is optional and kept apart from your application ".repeat(2)})`;
    expect(long.length).toBeGreaterThan(100);
    expect(pick(field(long, ["Female", "Male"]), { eeo_gender: "female" })).toBeNull();
  });

  it("reads Lever's concatenated \"asSelect all that apply\" ethnicity list", () => {
    const tinder = field("I identify my ethnicity asSelect all that apply", [
      "African American/Black", "East Asian (Chinese, Japanese, Korean, Mongolian, Tibetan, Taiwanese, etc.)", "Hispanic, Latinx, or Spanish origin",
      "Middle Eastern or North African", "Native American/Alaska Native/First Nations", "Pacific Islander or Native Hawaiian",
      "South Asian (Bangladeshi, Bhutanese, Indian, Nepali, Pakistani, Sri Lankan)", "Southeast Asian (Burmese, Cambodian, Filipino, Hmong)",
      "White/Caucasian", "Bi-Racial/Mixed Race - Having 2 or more racial/ethnic groups", "Another race, ethnicity, or origin", "I prefer not to disclose"
    ], "checkbox");
    expect(selfIdentificationCategory(tinder)).toBe("race");
    expect(pick(tinder, { eeo_race_ethnicity: "white" })).toBe("White/Caucasian");
    expect(pick(tinder, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Hispanic, Latinx, or Spanish origin");
    expect(pick(tinder, { eeo_race_ethnicity: "two_or_more_races" })).toBe("Bi-Racial/Mixed Race - Having 2 or more racial/ethnic groups");
    expect(pick(tinder, { eeo_race_ethnicity: "asian" })).toBeNull();
    const hermeus = field("I identify my ethnicity asSelect all that apply", [
      "Black / African American", "East Asian", "Hispanic / Latinx", "South Asian", "White / Caucasian", "Two or more races"
    ], "checkbox");
    expect(pick(hermeus, { eeo_race_ethnicity: "white" })).toBe("White / Caucasian");
  });

  it("sends pronoun questions to the saved pronouns, even worded \"gender pronouns\"", () => {
    const radio = field("What are your personal gender pronouns?", ["They/Them/Theirs", "She/Her/Hers", "He/Him/His", "I don't wish to answer", "I prefer to self-describe"], "radio");
    const text = field("We are dedicated to fostering the same safe and inclusive environment for our candidates as our employees. What are your personal gender pronouns?", undefined, "text");
    const boxes = field("What pronouns do you use?", ["She/her/hers", "He/him/his", "They/them/theirs", "Prefer not to answer"], "checkbox");
    expect(classifyFieldRole(radio)).toBe("custom");
    expect(classifyFieldRole(text)).toBe("custom");
    expect(classifyFieldRole(field("Gender identity and pronouns", ["Man", "Woman", "I don't wish to answer"]))).toBe("eeo");
    const pronouns: FieldResolution = { status: "RESOLVED", key: "pronouns", scope: "global", display: "he/him", value: "he/him" };
    const result = plan([radio, text, boxes], [[radio.id, pronouns], [text.id, pronouns], [boxes.id, pronouns]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "He/Him/His", basis: { kind: "fact", key: "pronouns" } });
    expect(result.decisions[1]).toMatchObject({ action: "fill", value: "he/him" });
    expect(result.decisions[2]).toMatchObject({ action: "choose", value: "He/him/his", basis: { kind: "fact", key: "pronouns" } });
  });

  it("leaves optional veteran classifications empty for a saved not-a-veteran or not-protected answer", () => {
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const fields = [
      optional("Disabled Veteran", "checkbox"),
      optional("Armed Forces Service Medal Veteran", "checkbox"),
      optional("Recently Separated Veteran", "checkbox"),
      optional("Newly Separated Veteran Discharge Date Month", "select", months),
      optional("Newly Separated Veteran Discharge Date Year", "text")
    ];
    for (const value of ["not_veteran", "veteran_not_protected"]) {
      const answers: SelfIdentificationAnswers = { eeo_veteran_status: value };
      for (const target of fields) expect(veteranClassificationLeftEmpty(target, answers), `${target.label} ${value}`).toBe(true);
      const result = plan(fields, fields.map((target) => [target.id, resolve(target, answers)]));
      expect(result.pauses).toEqual([]);
      for (const entry of result.decisions) {
        expect(entry).toMatchObject({ action: "skip", value: null, reason: VETERAN_CLASSIFICATION_EMPTY_REASON });
        expect(entry.reason).not.toMatch(FICTIONAL_VALUES);
      }
    }
  });

  it("pauses a veteran classification any other saved answer, a required field, or a different label leaves open", () => {
    const box = optional("Disabled Veteran", "checkbox");
    const notVeteran: SelfIdentificationAnswers = { eeo_veteran_status: "not_veteran" };
    const cases: Array<[BrowserField, SelfIdentificationAnswers]> = [
      [box, { eeo_veteran_status: "protected_veteran" }],
      [box, {}],
      [{ ...box, required: true }, notVeteran],
      [optional("I am not a protected veteran", "checkbox"), notVeteran],
      [optional("Veteran", "checkbox"), notVeteran]
    ];
    for (const [target, answers] of cases) {
      expect(veteranClassificationLeftEmpty(target, answers), `${target.label} ${JSON.stringify(answers)}`).toBe(false);
      const result = plan([target], [[target.id, resolve(target, answers)]]);
      expect(result.decisions[0], target.label).toMatchObject({ action: "pause" });
      expect(result.pauses[0], target.label).toMatchObject({ sensitive: true });
    }
  });

  it("keeps the newly classified EEO wordings out of the AI pause review", () => {
    const pauseOf = (target: BrowserField): PauseRecord => ({
      fieldId: target.id, label: target.label, question: `How should "${target.label}" be answered?`, suggestedKey: null, suggestedScope: null,
      safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null, fieldKind: target.kind, options: target.options
    });
    for (const target of [
      field("Are you of Hispanic, Latinx or Spanish origin?", ["Yes", "No", "I don't wish to answer"]),
      field("LGBTQIA+ identity", ["I identify as LGBTQIA+", "I do not identify as LGBTQIA+", "I don't wish to answer"])
    ]) {
      expect(pauseReviewEligible(pauseOf(target), target), target.label).toBe(false);
    }
    const ordinary = field("Which office would you prefer?", ["Austin", "Remote"]);
    expect(pauseReviewEligible(pauseOf(ordinary), ordinary)).toBe(true);
  });

  it("never names a saved value in a self-identification decision reason", () => {
    const targets: Array<[BrowserField, SelfIdentificationAnswers]> = [
      [field("LGBTQIA+ identity", ["I identify as LGBTQIA+", "I do not identify as LGBTQIA+", "I don't wish to answer"]), { eeo_sexual_orientation: "queer" }],
      [field("Sex", ["Female", "Male"]), { eeo_gender: "female" }],
      [field("Are you of Hispanic, Latinx or Spanish origin?", ["Yes", "No", "I don't wish to answer"]), { eeo_race_ethnicity: "hispanic_or_latino" }],
      [field("Veteran status", ["I am a veteran or active military", "I am not a veteran or active military", "I don't wish to answer"]), { eeo_veteran_status: "protected_veteran" }]
    ];
    for (const [target, answers] of targets) {
      const result = plan([target], [[target.id, resolve(target, answers)]]);
      expect(result.pauses, target.label).toEqual([]);
      expect(result.decisions[0]!.reason, target.label).not.toMatch(FICTIONAL_VALUES);
    }
  });
});

describe("protected answers answer only identity questions (Track 82, rounds 2–3, fictional answers)", () => {
  const YES_NO = ["Yes", "No", "Prefer not to say"];
  const TOYOTA = "Do you consider yourself a member of the Lesbian, Gay, Bisexual and/or Transgender, Queer and Questioning (LGBTQ) community?";
  const optional = (label: string, kind: BrowserField["kind"], options?: string[]): BrowserField =>
    ({ ...field(label, options, kind), required: false });
  // Built exactly as resolveFields in packages/agent/src/browser-orchestrator.ts builds it.
  const resolve = (target: BrowserField, answers: SelfIdentificationAnswers): FieldResolution => {
    const saved = matchSelfIdentificationOption(target, answers);
    return saved ? { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option } : { status: "UNAVAILABLE" };
  };
  const hispanic: SelfIdentificationAnswers = { eeo_race_ethnicity: "hispanic_or_latino" };
  const veteran: SelfIdentificationAnswers = { eeo_veteran_status: "protected_veteran" };
  const disabled: SelfIdentificationAnswers = { eeo_disability_status: "has_disability" };
  const lgbtq: SelfIdentificationAnswers = { eeo_sexual_orientation: "gay" };
  const gender: SelfIdentificationAnswers = { eeo_gender: "female" };
  const negatives: Array<[string, SelfIdentificationAnswers, string[]?]> = [
    // Round 2 (N1–N11, N13, N14)
    ["Are you interested in joining our LGBTQ+ employee resource group?", lgbtq],
    ["Do you have experience working with LGBTQ+ communities?", lgbtq],
    ["Are you a member of the Latinx Professionals Association?", hispanic],
    ["Do you speak Spanish? (Hispanic markets role)", hispanic],
    ["Are you interested in our disability ERG?", disabled],
    ["Do you identify as an LGBTQ+ ally?", { eeo_sexual_orientation: "heterosexual", eeo_transgender: "not_transgender" }],
    ["Did you attend a Hispanic-Serving Institution?", hispanic],
    ["Are you a member of a veterans' association?", veteran],
    ["Would you like to join our Women in Engineering network? (gender)", gender, ["Yes", "No", "I don't wish to answer"]],
    ["Do you have experience supporting employees with disabilities?", disabled],
    ["Are you interested in Hispanic/Latino outreach programs?", hispanic],
    ["Do you consider yourself part of the Hispanic business community?", hispanic],
    ["Do you consider yourself a member of the LGBTQ+ ally community?", lgbtq],
    // The round-2 recheck's probes
    ["Are you part of a Hispanic student group?", hispanic],
    ["Are you affiliated with a veterans group?", veteran],
    ["Do you identify with any disability advocacy groups?", disabled],
    ["Are you an LGBTQ+ advocate?", lgbtq],
    ["Are you passionate about LGBTQ+ equity?", lgbtq],
    ["Are you comfortable with Hispanic customers?", hispanic],
    ["Are you familiar with disability accessibility standards (WCAG)?", disabled],
    ["Are you a veteran-owned business?", veteran],
    ["Are you a veteran of the software industry?", veteran],
    ["Are you applying through a veterans hiring initiative?", veteran],
    ["Which LGBTQ+ community events would you attend?", lgbtq],
    ["Do you identify as an LGBTQ+ ally?", lgbtq],
    // A parenthetical that is not a list hint stays part of the question (round 3)
    ["Are you a veteran? (veteran-owned business)", veteran],
    ["Gender (Women in Engineering network)", gender],
    ["Are you LGBTQ+ (ally)?", lgbtq],
    ["Disability (accessibility standards WCAG)", disabled],
    ["Veteran (of the software industry)", veteran],
    ["Are you Hispanic (customers)?", hispanic]
  ];
  const FICTIONAL_VALUE_TOKENS = /gay|hispanic_or_latino|female|has_disability|protected_veteran/i;

  it("never answers a wording that is not, in full, an identity shape", () => {
    for (const [label, answers, options] of negatives) {
      const target = field(label, options ?? YES_NO);
      expect(isIdentityQuestion(label), label).toBe(false);
      expect(matchSelfIdentificationOption(target, answers), label).toBeNull();
      expect(classifyFieldRole(target), label).toBe("eeo");
      const result = plan([target], [[target.id, resolve(target, answers)]]);
      expect(result.decisions[0], label).toMatchObject({ action: "pause" });
      expect(result.pauses[0], label).toMatchObject({ sensitive: true });
      for (const entry of result.decisions) expect(entry.reason, label).not.toMatch(FICTIONAL_VALUE_TOKENS);
    }
  });

  it("leaves a veteran classification empty only on its exact label", () => {
    const notVeteran: SelfIdentificationAnswers = { eeo_veteran_status: "not_veteran" };
    const months = ["January", "February", "March"];
    for (const target of [
      { ...field("Disabled Veteran Outreach Program", ["Disabled Veteran Outreach Program"], "checkbox"), required: false },
      optional("Disabled Veteran Outreach Program", "checkbox"),
      optional("Disabled veterans group member", "checkbox"),
      optional("Veteran discharge date of your spouse", "select", months)
    ]) {
      expect(veteranClassificationLeftEmpty(target, notVeteran), target.label).toBe(false);
    }
    for (const target of [
      optional("Disabled Veteran", "checkbox"),
      optional("Armed Forces Service Medal Veteran", "checkbox"),
      optional("Recently Separated Veteran", "checkbox"),
      optional("Newly Separated Veteran Discharge Date Month", "select", months)
    ]) {
      expect(veteranClassificationLeftEmpty(target, notVeteran), target.label).toBe(true);
    }
  });

  it("still answers real self-identification wordings", () => {
    const orientation = field("How would you describe your sexual orientation? (mark all that apply)", [
      "Asexual", "Bisexual and/or pansexual", "Gay", "Heterosexual", "Lesbian", "Queer", "I prefer to self-describe", "I don't wish to answer"
    ], "checkbox");
    expect(pick(field("Gender", ["Male", "Female", "Decline To Self Identify"]), gender)).toBe("Female");
    expect(pick(field("Are you Hispanic/Latino?", ["Yes", "No", "Decline To Self Identify"]), hispanic)).toBe("Yes");
    expect(pick(greenhouseVeteran, { eeo_veteran_status: "not_veteran" })).toBe("I am not a protected veteran");
    expect(pick(workdayVeteran, { eeo_veteran_status: "not_veteran" })).toBe("I am not a veteran");
    expect(pick(yesNoVeteran, veteran)).toBe("Yes");
    expect(pick(field("Are you a veteran?", YES_NO), veteran)).toBe("Yes");
    expect(pick(disability, { eeo_disability_status: "no_disability" })).toBe("No, I do not have a disability");
    expect(pick(field("Do you have a disability?", YES_NO), disabled)).toBe("Yes");
    expect(pick(field("LGBTQIA+ identity", ["I identify as LGBTQIA+", "I do not identify as LGBTQIA+", "I don't wish to answer"]), lgbtq))
      .toBe("I identify as LGBTQIA+");
    expect(pick(field("Do you identify as LGBTQ+?", YES_NO), lgbtq)).toBe("Yes");
    expect(pick(field("Do you identify as transgender?", ["Yes", "No", "I don't wish to answer"]), { eeo_transgender: "transgender" })).toBe("Yes");
    expect(pick(orientation, { eeo_sexual_orientation: "queer" })).toBe("Queer");
    expect(pick(field(TOYOTA, YES_NO, "radio"), lgbtq)).toBe("Yes");
    expect(pick(field("Sex", ["Female", "Male"]), gender)).toBe("Female");
    expect(pick(field("Are you of Hispanic, Latinx or Spanish origin?", ["Yes", "No", "I don't wish to answer"]), hispanic)).toBe("Yes");
    expect(pick(field("Please indicate if you are Hispanic or Latino", ["Select One", "Yes", "No"]), hispanic)).toBe("Yes");
  });

  it("counts real self-identification labels, with or without list hints, as identity questions", () => {
    for (const label of [
      "Gender", "Sex", "Race", "Race/Ethnicity", "Ethnicity", "What is your race or ethnicity?", "Disability", "Disability Status",
      "Veteran Status", "Veteran status", "Sexual orientation", "Transgender identity", "LGBTQIA+ identity",
      "What is your gender?", "What is your racial category?", "Are you Hispanic/Latino?", "Are you a protected veteran?", "Are you a veteran?",
      "Do you have a disability?", "Do you identify as transgender?", "Do you identify as LGBTQ+?",
      "How would you describe your gender identity? (mark all that apply)",
      "How would you describe your racial/ethnic background? (mark all that apply)",
      "How would you describe your sexual orientation? (mark all that apply)",
      "Please identify your race",
      "Please indicate if you are Hispanic or Latino",
      "Please select the veteran status which most accurately describes your status",
      "Please select your Protected Veteran Status. (A definition of each group is provided above.)",
      "What gender do you identify as?",
      "I identify my ethnicity asSelect all that apply",
      "I identify my ethnicity as (mark all that apply):",
      "Are you of Hispanic, Latinx or Spanish origin?",
      "Which ethnicity(ies) do you identify with? Please select all that apply.",
      "How do you identify your sexual orientation? Please select all that apply.",
      "Please select the ethnicity(ies) which most accurately describes how you identify yourself.",
      TOYOTA
    ]) {
      expect(isIdentityQuestion(label), label).toBe(true);
    }
  });
});

describe("self-identification questions still held after Track 82 (Track 90, fictional answers)", () => {
  const optional = (label: string, kind: BrowserField["kind"], options?: string[]): BrowserField =>
    ({ ...field(label, options, kind), required: false });
  // Built exactly as resolveFields in packages/agent/src/browser-orchestrator.ts builds it.
  const resolve = (target: BrowserField, answers: SelfIdentificationAnswers): FieldResolution => {
    const saved = matchSelfIdentificationOption(target, answers);
    if (saved) return { status: "SELF_IDENTIFIED", ...saved };
    if (veteranClassificationLeftEmpty(target, answers)) return { status: "SELF_IDENTIFIED", key: "eeo_veteran_status", option: "", rule: "veteran_classification_empty" };
    const box = hispanicCheckboxChoice(target, answers);
    if (box) {
      return { status: "SELF_IDENTIFIED", key: "eeo_race_ethnicity", option: box === "check" ? "true" : "", rule: box === "check" ? "hispanic_checkbox_checked" : "hispanic_checkbox_empty" };
    }
    return { status: "UNAVAILABLE" };
  };
  const FICTIONAL_VALUES = /hispanic_or_latino|white|asian|not_veteran|veteran_not_protected|protected_veteran|no_disability|has_disability/i;
  // Oracle (INL 2026-11-28) and Greenhouse (EQT, ParetoHealth, SharkNinja, Veeam) wordings, read from the held runs' pauses.
  const ORACLE_VETERAN = field("Veteran Self-Identification Status", ["Declines to Self-Identify", "Not a Protected Veteran", "Protected Veteran (Must select one or more boxes below)"]);
  const GREENHOUSE_DISABILITY_LABEL = "Do you have a disability or chronic condition (physical, visual, auditory, cognitive, mental, emotional, or other) that substantially limits one or more of your major life activities, including mobility, communication (seeing, hearing, speaking), and learning?";
  const GREENHOUSE_DISABILITY = field(GREENHOUSE_DISABILITY_LABEL, ["Yes", "No", "I prefer to self-describe", "I don't wish to answer"]);
  const ARMED_FORCES = field("Are you a veteran or active member of the United States Armed Forces?", [
    "Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I prefer to self-describe", "I don't wish to answer"
  ]);
  const HISPANIC_BOX = optional("I am Hispanic or Latino.", "checkbox");
  const ACTIVE_DUTY = optional("Active Duty Wartime or Campaign Badge Veterans", "checkbox");

  it("answers Oracle's \"Veteran Self-Identification Status\" list from the saved veteran answer", () => {
    expect(isIdentityQuestion(ORACLE_VETERAN.label)).toBe(true);
    expect(classifyFieldRole(ORACLE_VETERAN)).toBe("eeo");
    expect(pick(ORACLE_VETERAN, { eeo_veteran_status: "not_veteran" })).toBe("Not a Protected Veteran");
    expect(pick(ORACLE_VETERAN, { eeo_veteran_status: "veteran_not_protected" })).toBe("Not a Protected Veteran");
    // A protected veteran must also tick the classification boxes below, which no saved answer settles.
    expect(pick(ORACLE_VETERAN, { eeo_veteran_status: "protected_veteran" })).toBeNull();
    expect(pick(ORACLE_VETERAN, {})).toBeNull();
  });

  it("leaves Oracle's plural \"Active Duty Wartime or Campaign Badge Veterans\" box empty like the other classifications", () => {
    for (const value of ["not_veteran", "veteran_not_protected"]) {
      expect(veteranClassificationLeftEmpty(ACTIVE_DUTY, { eeo_veteran_status: value }), value).toBe(true);
      const result = plan([ACTIVE_DUTY], [[ACTIVE_DUTY.id, resolve(ACTIVE_DUTY, { eeo_veteran_status: value })]]);
      expect(result.pauses).toEqual([]);
      expect(result.decisions[0]).toMatchObject({ action: "skip", value: null, reason: VETERAN_CLASSIFICATION_EMPTY_REASON });
    }
    expect(veteranClassificationLeftEmpty(ACTIVE_DUTY, { eeo_veteran_status: "protected_veteran" })).toBe(false);
    expect(veteranClassificationLeftEmpty({ ...ACTIVE_DUTY, required: true }, { eeo_veteran_status: "not_veteran" })).toBe(false);
  });

  it("answers Greenhouse's long disability question word for word", () => {
    expect(isIdentityQuestion(GREENHOUSE_DISABILITY_LABEL)).toBe(true);
    expect(pick(GREENHOUSE_DISABILITY, { eeo_disability_status: "no_disability" })).toBe("No");
    expect(pick(GREENHOUSE_DISABILITY, { eeo_disability_status: "has_disability" })).toBe("Yes");
    expect(pick(GREENHOUSE_DISABILITY, {})).toBeNull();
    const result = plan([GREENHOUSE_DISABILITY], [[GREENHOUSE_DISABILITY.id, resolve(GREENHOUSE_DISABILITY, { eeo_disability_status: "no_disability" })]]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "No", basis: { kind: "fact", key: "eeo_disability_status", scope: "global" } });
    expect(result.decisions[0]!.reason).not.toMatch(FICTIONAL_VALUES);
  });

  it("checks Oracle's \"I am Hispanic or Latino.\" box for a saved Hispanic or Latino answer and leaves it empty for another", () => {
    expect(hispanicCheckboxChoice(HISPANIC_BOX, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("check");
    for (const value of ["white", "asian", "two_or_more_races"]) expect(hispanicCheckboxChoice(HISPANIC_BOX, { eeo_race_ethnicity: value }), value).toBe("empty");
    const checked = plan([HISPANIC_BOX], [[HISPANIC_BOX.id, resolve(HISPANIC_BOX, { eeo_race_ethnicity: "hispanic_or_latino" })]]);
    expect(checked.pauses).toEqual([]);
    expect(checked.decisions[0]).toMatchObject({ action: "check", value: "true", basis: { kind: "fact", key: "eeo_race_ethnicity", scope: "global" }, reason: HISPANIC_CHECKBOX_REASON });
    const empty = plan([HISPANIC_BOX], [[HISPANIC_BOX.id, resolve(HISPANIC_BOX, { eeo_race_ethnicity: "white" })]]);
    expect(empty.pauses).toEqual([]);
    expect(empty.decisions[0]).toMatchObject({ action: "skip", value: null, reason: HISPANIC_CHECKBOX_REASON });
    for (const entry of [...checked.decisions, ...empty.decisions]) expect(entry.reason).not.toMatch(FICTIONAL_VALUES);
  });

  it("pauses the Hispanic box with nothing saved, an unknown value, or a required box the answer leaves empty", () => {
    const cases: Array<[BrowserField, SelfIdentificationAnswers]> = [
      [HISPANIC_BOX, {}],
      [HISPANIC_BOX, { eeo_race_ethnicity: "something_else" }],
      [HISPANIC_BOX, { eeo_gender: "female" }],
      [{ ...HISPANIC_BOX, required: true }, { eeo_race_ethnicity: "white" }]
    ];
    for (const [target, answers] of cases) {
      expect(hispanicCheckboxChoice(target, answers), JSON.stringify(answers)).toBeNull();
      const result = plan([target], [[target.id, resolve(target, answers)]]);
      expect(result.decisions[0]).toMatchObject({ action: "pause" });
      expect(result.pauses[0]).toMatchObject({ sensitive: true });
    }
    // A required box is still checked for a saved Hispanic or Latino answer.
    expect(hispanicCheckboxChoice({ ...HISPANIC_BOX, required: true }, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("check");
  });

  it("keeps the closest non-identity wordings paused", () => {
    const hispanic: SelfIdentificationAnswers = { eeo_race_ethnicity: "hispanic_or_latino" };
    const white: SelfIdentificationAnswers = { eeo_race_ethnicity: "white" };
    const notVeteran: SelfIdentificationAnswers = { eeo_veteran_status: "not_veteran" };
    const noDisability: SelfIdentificationAnswers = { eeo_disability_status: "no_disability" };
    const boxes = [
      "I am interested in Hispanic or Latino outreach programs",
      "I am a member of the Hispanic or Latino employee network",
      "I am Hispanic or Latino (spouse)",
      "I am Hispanic or Latino and bilingual",
      "My manager is Hispanic or Latino",
      "I support Hispanic or Latino communities"
    ];
    for (const label of boxes) {
      const target = optional(label, "checkbox");
      for (const answers of [hispanic, white]) {
        expect(hispanicCheckboxChoice(target, answers), label).toBeNull();
        const result = plan([target], [[target.id, resolve(target, answers)]]);
        expect(result.decisions[0]?.action, label).not.toBe("check");
      }
    }
    // A checkbox group under the same label is not the single box.
    expect(hispanicCheckboxChoice(optional("I am Hispanic or Latino.", "checkbox", ["Yes", "No"]), hispanic)).toBeNull();
    // A select or radio worded as the box is not the box.
    expect(hispanicCheckboxChoice(optional("I am Hispanic or Latino.", "select", ["Yes", "No"]), hispanic)).toBeNull();
    for (const label of [
      "Veteran Self-Identification Status of your spouse",
      "Veteran self-identification program interest",
      "Is your spouse's Veteran Self-Identification Status on file?"
    ]) {
      const target = field(label, ORACLE_VETERAN.options);
      expect(isIdentityQuestion(label), label).toBe(false);
      expect(matchSelfIdentificationOption(target, notVeteran), label).toBeNull();
    }
    for (const label of [
      "Do you have a disability or chronic condition that requires accommodation?",
      "Does your child have a disability or chronic condition (physical, visual, auditory, cognitive, mental, emotional, or other) that substantially limits one or more of your major life activities, including mobility, communication (seeing, hearing, speaking), and learning?",
      `${GREENHOUSE_DISABILITY_LABEL} (for our accessibility customers)`,
      "Do you have experience supporting people with a disability or chronic condition (physical, visual, auditory, cognitive, mental, emotional, or other) that substantially limits one or more of your major life activities, including mobility, communication (seeing, hearing, speaking), and learning?"
    ]) {
      const target = field(label, GREENHOUSE_DISABILITY.options);
      expect(matchSelfIdentificationOption(target, noDisability), label).toBeNull();
      const result = plan([target], [[target.id, resolve(target, noDisability)]]);
      expect(result.decisions[0], label).toMatchObject({ action: "pause" });
    }
    for (const label of ["Active Duty Wartime or Campaign Badge Veterans Outreach", "Active Duty Wartime or Campaign Badge Veterans in your family"]) {
      expect(veteranClassificationLeftEmpty(optional(label, "checkbox"), notVeteran), label).toBe(false);
    }
  });

  it("keeps a veteran-or-active-member question held on a saved \"not a veteran\" alone, since current service is not saved", () => {
    const answers: SelfIdentificationAnswers = { eeo_veteran_status: "not_veteran" };
    expect(matchSelfIdentificationOption(ARMED_FORCES, answers)).toBeNull();
    const result = plan([ARMED_FORCES], [[ARMED_FORCES.id, resolve(ARMED_FORCES, answers)]]);
    expect(result.decisions[0]).toMatchObject({ action: "pause" });
    expect(result.pauses[0]).toMatchObject({ sensitive: true });
    // (Track 134) A saved veteran answer has served, so it takes the Yes option (serviceVerdict).
    for (const value of ["veteran_not_protected", "protected_veteran"]) {
      expect(pick(ARMED_FORCES, { eeo_veteran_status: value }), value).toBe("Yes, I am a veteran or active member");
    }
  });

  it("answers Lever's demographic-survey \"What is your location?\" country list from the profile address's country only", () => {
    const countries = ["Afghanistan", "Albania", ...Array.from({ length: 60 }, (_, index) => `Fixture Country ${index}`), "Mexico", "United States", "Zimbabwe"];
    const location = optional("What is your location?", "select", countries);
    const planWith = (target: BrowserField, profile: Record<string, string>) => planAutofill({ url: "https://example.test/apply", title: "Apply", fields: [target] }, {
      profile, resolutions: new Map(), packageAnswers: [], variantId: null
    });
    const chosen = planWith(location, { addressCountry: "US", addressCity: "Springfield", addressRegion: "IL" });
    expect(chosen.decisions[0]).toMatchObject({ action: "choose", value: "United States", basis: { kind: "profile", field: "addressCountry" } });
    expect(planWith(location, { addressCountry: "Mexico" }).decisions[0]).toMatchObject({ action: "choose", value: "Mexico" });
    // No profile country, a country the list lacks, an office list, a text box, or another label: planned as before.
    const notCountry = (target: BrowserField, profile: Record<string, string>) =>
      expect(planWith(target, profile).decisions[0], target.label).not.toMatchObject({ basis: { kind: "profile", field: "addressCountry" } });
    notCountry(location, {});
    notCountry(location, { addressCountry: "Canada" });
    notCountry(optional("What is your location?", "select", ["New York", "Austin", "United States - Remote"]), { addressCountry: "US" });
    notCountry(optional("What is your location?", "text"), { addressCountry: "US" });
    notCountry(optional("What is your location preference?", "select", countries), { addressCountry: "US" });
    notCountry(optional("What is your preferred office location?", "select", countries), { addressCountry: "US" });
  });
});

describe("Workday later-page self-identification wordings (Track 95, fictional answers)", () => {
  // Toro's, Danaher's, and T-Mobile's Workday Voluntary Disclosures wordings (the employers' public form text).
  const TORO_GENDER = field("Which most closely describes your gender?", [
    "Select One", "I choose not to self-identify", "I identify as female", "I identify as male", "I identify as non-binary"
  ]);
  const TORO_HISPANIC = field("Please check if you are Hispanic or Latino.", ["Select One", "Yes", "No"]);
  const WORKDAY_RACES = [
    "American Indian or Alaska Native (United States of America)",
    "Asian (United States of America)",
    "Black or African American (United States of America)",
    "Hispanic or Latino (United States of America)",
    "Native Hawaiian or Other Pacific Islander (United States of America)",
    "Not Specified (United States of America)",
    "Two or More Races (United States of America)",
    "White (United States of America)"
  ];
  const TORO_RACE = field("Please indicate your race/ethnicity.", WORKDAY_RACES);
  const DANAHER_LABEL = "Please select the race/ethnicity which most accurately describes how you identify yourself.";
  const DANAHER_GROUP = field(DANAHER_LABEL, WORKDAY_RACES, "checkbox");
  const TMOBILE_PREAMBLE = "In addition to our obligations under Section 4212, our company values all forms of military service. Please take the time to self-identify your Veterans status with the following questions.";
  const TMOBILE_LABEL = `${TMOBILE_PREAMBLE} Do you currently or have you ever served in the U.S. Military?`;
  const TMOBILE_SERVED = "Yes, I am either currently serving or have served, in the Armed Forces of the United States of America (including reserves and national guard)";
  const TMOBILE_OPTIONS = ["Select One", TMOBILE_SERVED, "No, I have never served in the U.S. Armed Forces, reserves or national guard", "I do not wish to answer"];
  const TMOBILE_VETERAN = field(TMOBILE_LABEL, TMOBILE_OPTIONS);

  it("answers Toro's \"Which most closely describes your gender?\" with its \"I identify as …\" option", () => {
    expect(isIdentityQuestion(TORO_GENDER.label)).toBe(true);
    expect(classifyFieldRole(TORO_GENDER)).toBe("eeo");
    expect(pick(TORO_GENDER, { eeo_gender: "female" })).toBe("I identify as female");
    expect(pick(TORO_GENDER, { eeo_gender: "male" })).toBe("I identify as male");
    expect(pick(TORO_GENDER, { eeo_gender: "non_binary" })).toBe("I identify as non-binary");
    expect(pick(TORO_GENDER, {})).toBeNull();
  });

  it("answers Toro's \"Please check if you are Hispanic or Latino.\" Yes or No", () => {
    expect(isIdentityQuestion(TORO_HISPANIC.label)).toBe(true);
    expect(pick(TORO_HISPANIC, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Yes");
    expect(pick(TORO_HISPANIC, { eeo_race_ethnicity: "asian" })).toBe("No");
    expect(pick(TORO_HISPANIC, {})).toBeNull();
  });

  it("still answers Toro's \"Please indicate your race/ethnicity.\" list", () => {
    expect(isIdentityQuestion(TORO_RACE.label)).toBe(true);
    expect(pick(TORO_RACE, { eeo_race_ethnicity: "asian" })).toBe("Asian (United States of America)");
  });

  it("answers Danaher's Workday race/ethnicity checkbox group with its one matching option", () => {
    expect(selfIdentificationCategory(DANAHER_GROUP)).toBe("race");
    expect(pick(DANAHER_GROUP, { eeo_race_ethnicity: "asian" })).toBe("Asian (United States of America)");
    expect(pick(DANAHER_GROUP, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Hispanic or Latino (United States of America)");
    expect(pick(DANAHER_GROUP, { eeo_race_ethnicity: "two_or_more_races" })).toBe("Two or More Races (United States of America)");
    expect(pick(DANAHER_GROUP, {})).toBeNull();
    // Other checkbox groups with the same options are not self-identification lists.
    expect(pick(field("Please check one of the boxes below:", WORKDAY_RACES, "checkbox"), { eeo_race_ethnicity: "asian" })).toBeNull();
    expect(pick(field("Select the race/ethnicity of your household members", WORKDAY_RACES, "checkbox"), { eeo_race_ethnicity: "asian" })).toBeNull();
    // The planner chooses the one option of the group.
    const saved = matchSelfIdentificationOption(DANAHER_GROUP, { eeo_race_ethnicity: "asian" })!;
    const result = plan([DANAHER_GROUP], [[DANAHER_GROUP.id, { status: "SELF_IDENTIFIED", ...saved }]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "Asian (United States of America)", basis: { kind: "fact", key: "eeo_race_ethnicity", scope: "global" } });
  });

  it("answers T-Mobile's Section 4212 veteran question only from a saved veteran answer", () => {
    expect(isIdentityQuestion(TMOBILE_LABEL)).toBe(true);
    expect(selfIdentificationCategory(TMOBILE_VETERAN)).toBe("veteran");
    expect(pick(TMOBILE_VETERAN, { eeo_veteran_status: "veteran_not_protected" })).toBe(TMOBILE_SERVED);
    expect(pick(TMOBILE_VETERAN, { eeo_veteran_status: "protected_veteran" })).toBe(TMOBILE_SERVED);
    // "Not a veteran" does not say the candidate never served in the reserves or national guard, or is not serving now.
    expect(pick(TMOBILE_VETERAN, { eeo_veteran_status: "not_veteran" })).toBeNull();
    expect(pick(TMOBILE_VETERAN, {})).toBeNull();
  });

  it("keeps the short gender options and a not-veteran answer on a question without service wording", () => {
    expect(pick(field("Gender", ["Male", "Female", "Decline To Self Identify"]), { eeo_gender: "male" })).toBe("Male");
    expect(pick(field("Gender", ["Male", "Female", "Decline To Self Identify"]), { eeo_gender: "female" })).toBe("Female");
    expect(pick(field("Are you a protected veteran?", ["Yes", "No", "I don't wish to answer"]), { eeo_veteran_status: "not_veteran" })).toBe("No");
  });

  it("never answers look-alike wordings that are not the candidate's own identity question", () => {
    const probes: Array<[string, string[], BrowserField["kind"], SelfIdentificationAnswers]> = [
      ["Which most closely describes your gender identity group's needs?", TORO_GENDER.options!, "select", { eeo_gender: "female" }],
      ["Which most closely describes your manager's gender?", TORO_GENDER.options!, "select", { eeo_gender: "female" }],
      ["Which best describes your interest in our veterans network?", ["Yes", "No", "I do not wish to answer"], "select", { eeo_veteran_status: "veteran_not_protected" }],
      ["Please check if you are Hispanic or Latino and interested in our ERG.", ["Select One", "Yes", "No"], "select", { eeo_race_ethnicity: "hispanic_or_latino" }],
      ["Please check if your spouse is Hispanic or Latino.", ["Select One", "Yes", "No"], "select", { eeo_race_ethnicity: "hispanic_or_latino" }],
      [`${TMOBILE_PREAMBLE} Has your spouse or domestic partner ever served in the U.S. Military?`, TMOBILE_OPTIONS, "select", { eeo_veteran_status: "veteran_not_protected" }],
      [`${TMOBILE_PREAMBLE} Are you currently serving in the National Guard?`, TMOBILE_OPTIONS, "select", { eeo_veteran_status: "veteran_not_protected" }],
      ["Do you currently or have you ever served in the U.S. Military?", TMOBILE_OPTIONS, "select", { eeo_veteran_status: "veteran_not_protected" }],
      ["Please select the race/ethnicity which most accurately describes your manager.", WORKDAY_RACES, "checkbox", { eeo_race_ethnicity: "asian" }],
      ["Please select the race/ethnicity which most accurately describes your manager.", WORKDAY_RACES, "select", { eeo_race_ethnicity: "asian" }]
    ];
    for (const [label, options, kind, answers] of probes) {
      expect(isIdentityQuestion(label), label).toBe(false);
      expect(matchSelfIdentificationOption(field(label, options, kind), answers), label).toBeNull();
    }
  });
});

describe("held self-identification wordings (Track 134, fictional answers)", () => {
  // The held runs' labels (Amplify, Samsara, Tanium, Tinder, GCM Grosvenor, Point72, Riot, Samsung, Sundt, CarGurus,
  // Robinhood, SeatGeek); option lists are the forms' standard EEO lists, never a candidate's answer.
  const GENDER = ["Male", "Female", "Non-binary", "I don't wish to answer"];
  const RACES = [
    "American Indian or Alaska Native", "Asian", "Black or African American", "Hispanic or Latinx",
    "Native Hawaiian or Other Pacific Islander", "White", "Two or More Races", "I prefer not to say"
  ];
  const OFCCP_VETERAN = ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"];
  const YES_NO = ["Yes", "No", "I don't wish to answer"];
  const SAMSUNG_RACES = [
    "American Indian or Alaska Native (United States of America)",
    "Asian (United States of America)",
    "Black or African American (United States of America)",
    "Hispanic or Latino (United States of America)",
    "Native Hawaiian or Other Pacific Islander (United States of America)",
    "No Response (United States of America)",
    "Two or More Races (United States of America)",
    "White (United States of America)"
  ];
  const SAMSUNG_VETERAN = ["Select One", "I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran"];

  const genderCases: Array<[string, string[]]> = [
    ["In accordance with applicable state law, we invite all applicants to voluntarily self-identify their gender from the classifications below:", GENDER],
    ["How do you identify? (gender identity)", ["Man", "Woman", "Non-binary", "I prefer to self-describe", "I don't wish to answer"]],
    ["Gender: What gender do you most closely identify with?", GENDER],
    ["What gender do you most closely identify as?", GENDER],
    ["What gender do you currently identify as?", GENDER]
  ];
  const raceCases: Array<[string, string[]]> = [
    ["Please indicate your Ethnicity/Race", RACES],
    ["Ethnicity/Race", RACES],
    ["Please indicate the option that best describes your race or ethnic identity.", RACES],
    ["How do you identify? (race/ethnicity)", RACES],
    ["Race/Ethnic Background: What ethnicity do you most closely identify with?", RACES]
  ];
  const veteranCases: Array<[string, string[], string, string]> = [
    ["If you are based in the US, what is your veteran status?", OFCCP_VETERAN, OFCCP_VETERAN[0]!, OFCCP_VETERAN[1]!],
    ["Veteran Status: Are you a protected veteran?", YES_NO, "No", "Yes"],
    ["Veteran Status?", SAMSUNG_VETERAN, SAMSUNG_VETERAN[1]!, SAMSUNG_VETERAN[2]!]
  ];
  const disabilityCases = [
    "I have a disability (physical or non-physical)",
    "Do you have a physical or mental disability, impairment, or condition that substantially limits major life activity?"
  ];
  const lgbtqCases = [
    "Do you identify as part of the LGBTQ+ community?",
    "Do you identify as part of the LGBTQIA+ community?",
    "Do you identify as part of the LGBTQ(IA)+ community?",
    "I consider myself a member of the LGBTQ+ community"
  ];

  it("answers the held gender wordings from the saved gender answer", () => {
    for (const [label, options] of genderCases) {
      const target = field(label, options);
      expect(isIdentityQuestion(label), label).toBe(true);
      expect(selfIdentificationCategory(target), label).toBe("gender");
      expect(pick(target, { eeo_gender: "female" }), label).toBe(options[1]);
      expect(pick(target, { eeo_gender: "male" }), label).toBe(options[0]);
      expect(pick(target, {}), label).toBeNull();
    }
  });

  it("answers the held race and ethnicity wordings and Point72's \"Are you Hispanic/Latinx?\"", () => {
    for (const [label, options] of raceCases) {
      const target = field(label, options);
      expect(isIdentityQuestion(label), label).toBe(true);
      expect(selfIdentificationCategory(target), label).toBe("race");
      expect(pick(target, { eeo_race_ethnicity: "asian" }), label).toBe("Asian");
      expect(pick(target, { eeo_race_ethnicity: "white" }), label).toBe("White");
      expect(pick(target, { eeo_race_ethnicity: "hispanic_or_latino" }), label).toBe("Hispanic or Latinx");
    }
    const hispanic = field("Are you Hispanic/Latinx?", ["Yes", "No", "Decline To Self Identify"]);
    expect(isIdentityQuestion(hispanic.label)).toBe(true);
    expect(selfIdentificationCategory(hispanic)).toBe("hispanic");
    expect(pick(hispanic, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("Yes");
    expect(pick(hispanic, { eeo_race_ethnicity: "asian" })).toBe("No");
  });

  it("answers Samsung's Workday \"Race/Ethnicity?\" checkbox group with its one matching option, and reads \"No Response\" as a decline", () => {
    const group: BrowserField = { ...field("Race/Ethnicity?", SAMSUNG_RACES, "checkbox"), id: "Voluntary Disclosures::formField-ethnicityMulti", multiple: true };
    expect(selfIdentificationCategory(group)).toBe("race");
    expect(pick(group, { eeo_race_ethnicity: "asian" })).toBe("Asian (United States of America)");
    expect(pick(group, { eeo_race_ethnicity: "white" })).toBe("White (United States of America)");
    expect(pick(group, { eeo_race_ethnicity: "two_or_more_races" })).toBe("Two or More Races (United States of America)");
    expect(pick(group, {})).toBeNull();
    const saved = matchSelfIdentificationOption(group, { eeo_race_ethnicity: "asian" })!;
    const result = plan([group], [[group.id, { status: "SELF_IDENTIFIED", ...saved }]]);
    expect(result.pauses).toEqual([]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: "Asian (United States of America)", basis: { kind: "fact", key: "eeo_race_ethnicity", scope: "global" } });
  });

  it("answers the held veteran wordings, including Samsung's list without a decline option", () => {
    for (const [label, options, notVeteran, protectedVeteran] of veteranCases) {
      const target = field(label, options);
      expect(isIdentityQuestion(label), label).toBe(true);
      expect(selfIdentificationCategory(target), label).toBe("veteran");
      expect(pick(target, { eeo_veteran_status: "not_veteran" }), label).toBe(notVeteran);
      expect(pick(target, { eeo_veteran_status: "protected_veteran" }), label).toBe(protectedVeteran);
      expect(pick(target, {}), label).toBeNull();
    }
  });

  it("answers the held disability wordings", () => {
    for (const label of disabilityCases) {
      const target = field(label, YES_NO);
      expect(isIdentityQuestion(label), label).toBe(true);
      expect(selfIdentificationCategory(target), label).toBe("disability");
      expect(pick(target, { eeo_disability_status: "no_disability" }), label).toBe("No");
      expect(pick(target, { eeo_disability_status: "has_disability" }), label).toBe("Yes");
    }
  });

  it("answers the held LGBTQ+ community wordings from the saved orientation and transgender answers", () => {
    for (const label of lgbtqCases) {
      const target = field(label, YES_NO);
      expect(isIdentityQuestion(label), label).toBe(true);
      expect(selfIdentificationCategory(target), label).toBe("lgbtq");
      expect(pick(target, { eeo_sexual_orientation: "queer", eeo_transgender: "transgender" }), label).toBe("Yes");
      expect(pick(target, { eeo_sexual_orientation: "heterosexual", eeo_transgender: "not_transgender" }), label).toBe("No");
      expect(pick(target, { eeo_sexual_orientation: "heterosexual" }), label).toBeNull();
    }
  });

  it("checks or leaves Sundt's Oracle \"Hispanic or Latino\" box from the saved answer", () => {
    const box: BrowserField = { ...field("Hispanic or Latino", undefined, "checkbox"), required: false };
    expect(hispanicCheckboxChoice(box, { eeo_race_ethnicity: "hispanic_or_latino" })).toBe("check");
    expect(hispanicCheckboxChoice(box, { eeo_race_ethnicity: "asian" })).toBe("empty");
    expect(hispanicCheckboxChoice({ ...box, required: true }, { eeo_race_ethnicity: "asian" })).toBeNull();
    expect(hispanicCheckboxChoice(box, {})).toBeNull();
  });

  it("keeps look-alike wordings that are not the candidate's identity question held", () => {
    const answers: SelfIdentificationAnswers = {
      eeo_gender: "female", eeo_race_ethnicity: "asian", eeo_veteran_status: "not_veteran", eeo_military_service: "never_served",
      eeo_disability_status: "no_disability", eeo_sexual_orientation: "queer", eeo_transgender: "transgender"
    };
    const probes: Array<[string, string[]]> = [
      ["Gender: What gender is your manager?", GENDER],
      ["How do you identify? (team role)", GENDER],
      ["Do you identify as part of the LGBTQ+ employee resource group?", YES_NO],
      ["I have a disability insurance policy (physical or non-physical)", YES_NO],
      ["If you are based in the US, what is your veteran-owned business status?", OFCCP_VETERAN],
      ["Are you a veteran or active member of the Rotary Club?", ["Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I don't wish to answer"]],
      ["Please indicate the option that best describes your race car experience", RACES],
      ["Veteran status: are you a veteran-owned business?", YES_NO],
      ["In accordance with applicable state law, we invite all applicants to join our gender equity group", GENDER]
    ];
    for (const [label, options] of probes) {
      expect(isIdentityQuestion(label), label).toBe(false);
      expect(matchSelfIdentificationOption(field(label, options), answers), label).toBeNull();
    }
    // A bare veteran list whose options do not each name a veteran status still needs a decline option.
    expect(matchSelfIdentificationOption(field("Veteran Status", ["Yes", "No"]), answers)).toBeNull();
    expect(matchSelfIdentificationOption(field("Veteran Status", ["Select One", "Yes", "No"]), answers)).toBeNull();
    // Other bare-category checkbox groups are not lists.
    expect(pick(field("Disability", ["Yes", "No", "I do not want to answer"], "checkbox"), { eeo_disability_status: "has_disability" })).toBeNull();
    expect(pick(field("Gender", GENDER, "checkbox"), { eeo_gender: "female" })).toBeNull();
  });
});

describe("military service answers (Track 134, fictional answers)", () => {
  const GREENHOUSE = field("Are you a veteran or active member of the United States Armed Forces?", [
    "Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I prefer to self-describe", "I don't wish to answer"
  ]);
  const TMOBILE_PREAMBLE = "In addition to our obligations under Section 4212, our company values all forms of military service. Please take the time to self-identify your Veterans status with the following questions.";
  const TMOBILE_SERVED = "Yes, I am either currently serving or have served, in the Armed Forces of the United States of America (including reserves and national guard)";
  const TMOBILE_NEVER = "No, I have never served in the U.S. Armed Forces, reserves or national guard";
  const TMOBILE = field(`${TMOBILE_PREAMBLE} Do you currently or have you ever served in the U.S. Military?`, ["Select One", TMOBILE_SERVED, TMOBILE_NEVER, "I do not wish to answer"]);
  const CARGURUS = field("Veteran status", ["I am a veteran or active military", "I am not a veteran or active military", "I don't wish to answer"]);
  const fields: Array<[string, BrowserField, string, string]> = [
    ["Greenhouse", GREENHOUSE, "Yes, I am a veteran or active member", "No, I am not a veteran or active member"],
    ["T-Mobile", TMOBILE, TMOBILE_SERVED, TMOBILE_NEVER],
    ["CarGurus", CARGURUS, "I am a veteran or active military", "I am not a veteran or active military"]
  ];

  it("answers a service question from the saved military service answer, and only from a saved veteran answer without it", () => {
    for (const [site, target, member, notMember] of fields) {
      expect(selfIdentificationCategory(target), site).toBe("veteran");
      // A saved "not a veteran" alone does not say the candidate never served in the reserves or National Guard.
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "not_veteran" }), site).toBeNull();
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "not_veteran", eeo_military_service: "never_served" }), site)
        .toEqual({ key: "eeo_military_service", option: notMember });
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "not_veteran", eeo_military_service: "serving_now" }), site)
        .toEqual({ key: "eeo_military_service", option: member });
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "protected_veteran" }), site)
        .toEqual({ key: "eeo_veteran_status", option: member });
      // Never served with a saved veteran answer is a contradiction.
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "protected_veteran", eeo_military_service: "never_served" }), site).toBeNull();
      expect(matchSelfIdentificationOption(target, {}), site).toBeNull();
    }
    // Served before, not now: only "currently or ever served" is settled.
    const servedBefore: SelfIdentificationAnswers = { eeo_veteran_status: "not_veteran", eeo_military_service: "served_before" };
    expect(pick(TMOBILE, servedBefore)).toBe(TMOBILE_SERVED);
    expect(pick(GREENHOUSE, servedBefore)).toBeNull();
    expect(pick(CARGURUS, servedBefore)).toBeNull();
  });

  it("does not treat an OFCCP classification list with an \"Active Duty Wartime or Campaign Badge Veteran\" option as a service question", () => {
    const ofccp = field("Veteran Status", [
      "I am not a protected veteran", "Active Duty Wartime or Campaign Badge Veteran", "Disabled Veteran", "I don't wish to answer"
    ]);
    expect(pick(ofccp, { eeo_veteran_status: "not_veteran" })).toBe("I am not a protected veteran");
    expect(pick(ofccp, { eeo_veteran_status: "not_veteran", eeo_military_service: "never_served" })).toBe("I am not a protected veteran");
    expect(matchSelfIdentificationOption(ofccp, { eeo_veteran_status: "not_veteran" })?.key).toBe("eeo_veteran_status");
  });
});

describe("the saved pronouns answer only the candidate's own pronoun question (Track 92b, fictional values)", () => {
  // Fictional saved pronouns; no real answer is used here.
  const pronouns: FieldResolution = { status: "RESOLVED", key: "pronouns", scope: "global", display: "xe/xem", value: "xe/xem" };
  const options = ["He/Him/His", "She/Her/Hers", "Xe/Xem/Xyr", "Prefer not to answer"];
  const notOwn = [...THIRD_PARTY_PRONOUN_WORDINGS, ...UNLISTED_PRONOUN_WORDINGS];

  it("recognizes the candidate's own pronoun question by an anchored allow-list", () => {
    for (const label of OWN_PRONOUN_WORDINGS) expect(isOwnPronounsQuestion(label), label).toBe(true);
    for (const label of notOwn) {
      expect(isOwnPronounsQuestion(label), label).toBe(false);
      expect(mentionsPronouns(label), label).toBe(true);
    }
    expect(mentionsPronouns("Name pronounciation")).toBe(false);
  });

  it("reads only the candidate's own \"gender pronouns\" question as a pronoun question, not self-identification", () => {
    for (const label of ["What are your personal gender pronouns?", "Gender pronouns", "Preferred gender pronouns"]) {
      expect(classifyFieldRole(field(label, options)), label).toBe("custom");
    }
    for (const label of ["Your referrer's gender pronouns", "Gender identity and pronouns"]) {
      expect(classifyFieldRole(field(label, options)), label).toBe("eeo");
    }
  });

  it("never fills another person's pronoun question, or an unlisted one, from the saved pronouns", () => {
    notOwn.forEach((label, i) => {
      const fields: BrowserField[] = [
        { ...field(label, options), id: `select-${i}` },
        { ...field(label, undefined, "text"), id: `text-${i}` },
        { ...field(label, options, "checkbox"), id: `boxes-${i}` },
        { ...field(label, options), id: `autocomplete-${i}`, widget: "autocomplete" }
      ];
      const result = plan(fields, fields.map((entry) => [entry.id, pronouns]));
      for (const decision of result.decisions) {
        expect(decision.action, `${label} ${decision.fieldId}`).toBe("pause");
        expect(decision.basis, `${label} ${decision.fieldId}`).toBeNull();
      }
      expect(result.pauses, label).toHaveLength(fields.length);
      for (const pause of result.pauses) {
        expect(pause.answer, `${label} ${pause.fieldId}`).toBeNull();
        expect(pause.draft, `${label} ${pause.fieldId}`).toBeNull();
        expect(pause.suggestedKey, `${label} ${pause.fieldId}`).not.toBe("pronouns");
      }
      // The saved value never appears; a pause's `options` are the page's own offered options ("Xe/Xem/Xyr" among them).
      expect(JSON.stringify(result, (key, value: unknown) => (key === "options" ? undefined : value)), label).not.toMatch(/xe\/xem/i);
      // An optional one stays empty; one whose label still names gender ("Your referrer's gender pronouns") is a
      // demographic question, which pauses even when optional. Neither takes the saved pronouns.
      const optional = { ...field(label, undefined, "text"), id: `optional-${i}`, required: false };
      const optionalDecision = plan([optional], [[optional.id, pronouns]]).decisions[0];
      expect(optionalDecision, label).toMatchObject({ action: classifyFieldRole(optional) === "eeo" ? "pause" : "skip", value: null, basis: null });
    });
  });

  it("asks a pronoun question off the allow-list that already shows a value, and keeps filling the candidate's own (Track 179, Littelfuse's shape, fictional values)", () => {
    const offered = ["He/Him", "She/Her", "They/Them", "Prefer not to say"];
    const fictional: FieldResolution = { status: "RESOLVED", key: "pronouns", scope: "global", display: "they/them", value: "they/them" };
    const resolutions: FieldResolution[] = [fictional, { status: "UNAVAILABLE", held: true }];
    // A label that names gender is a demographic question (planAutofill's sensitive branch), never this path.
    const asked = notOwn.filter((label) => !isSensitiveRole(classifyFieldRole(field(label, offered))));
    expect(asked.length).toBeGreaterThan(0);
    asked.forEach((label, i) => {
      for (const resolution of resolutions) {
        const shown: BrowserField = { ...field(label, offered), id: `shown-${i}`, currentValue: "They/Them" };
        const result = plan([shown], [[shown.id, resolution]]);
        expect(result.decisions[0], `${label} ${resolution.status}`).toMatchObject({
          action: "pause", value: null, basis: null, reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON,
          pause: { key: null, question: `How should "${label}" be answered?` }
        });
        expect(result.pauses, label).toHaveLength(1);
        expect(result.pauses[0], label).toMatchObject({ label, status: "open", suggestedKey: null, options: offered });
      }
    });
    OWN_PRONOUN_WORDINGS.forEach((label, i) => {
      const shown: BrowserField = { ...field(label, offered), id: `own-shown-${i}`, currentValue: "He/Him" };
      expect(plan([shown], [[shown.id, fictional]]).decisions[0], label).toMatchObject({ action: "choose", value: "They/Them", basis: { kind: "fact", key: "pronouns" } });
    });
  });

  it("fills every allow-listed own pronoun question from the saved pronouns", () => {
    OWN_PRONOUN_WORDINGS.forEach((label, i) => {
      const select = { ...field(label, options), id: `own-select-${i}` };
      const text = { ...field(label, undefined, "text"), id: `own-text-${i}` };
      const result = plan([select, text], [[select.id, pronouns], [text.id, pronouns]]);
      expect(result.pauses, label).toEqual([]);
      expect(result.decisions[0], label).toMatchObject({ action: "choose", value: "Xe/Xem/Xyr", basis: { kind: "fact", key: "pronouns" } });
      expect(result.decisions[1], label).toMatchObject({ action: "fill", value: "xe/xem", basis: { kind: "fact", key: "pronouns" } });
    });
  });
});

describe("Workday's CC-305 disability boxes (Track 122, fictional answers)", () => {
  // The federal CC-305 form's wording, as littelfuse.wd1's Self Identify step showed it on 2026-11-30.
  const CC305_OPTIONS = [
    "Yes, I have a disability, or have had one in the past",
    "No, I do not have a disability and have not had one in the past",
    "I do not want to answer"
  ];
  const CC305: BrowserField = { id: "formField-disabilityStatus", label: "Please check one of the boxes below:", kind: "checkbox", required: false, options: CC305_OPTIONS };

  it("reads the group as the disability question though its label names no category", () => {
    expect(isCc305DisabilityQuestion(CC305)).toBe(true);
    expect(classifyFieldRole(CC305)).toBe("eeo");
    expect(selfIdentificationCategory(CC305)).toBe("disability");
    expect(pick(CC305, { eeo_disability_status: "no_disability" })).toBe(CC305_OPTIONS[1]);
    expect(pick(CC305, { eeo_disability_status: "has_disability" })).toBe(CC305_OPTIONS[0]);
    expect(pick(CC305, {})).toBeNull();
    const result = plan([CC305], [[CC305.id, { status: "SELF_IDENTIFIED", key: "eeo_disability_status", option: CC305_OPTIONS[1]! }]]);
    expect(result.decisions[0]).toMatchObject({ action: "choose", value: CC305_OPTIONS[1], basis: { kind: "fact", key: "eeo_disability_status" } });
    const unsaved = plan([{ ...CC305, required: true }], [[CC305.id, { status: "UNAVAILABLE" }]]);
    expect(unsaved.decisions[0]).toMatchObject({ action: "pause" });
    expect(unsaved.pauses[0]).toMatchObject({ sensitive: true });
  });

  it("does not read the same prompt over other answers as CC-305, and keeps a disability list eeo under another label", () => {
    const other: BrowserField = { ...CC305, options: ["I agree", "I do not agree"] };
    expect(isCc305DisabilityQuestion(other)).toBe(false);
    expect(classifyFieldRole(other)).not.toBe("eeo");
    expect(selfIdentificationCategory(other)).toBeNull();
    const relabelled: BrowserField = { ...CC305, label: "Form CC-305 answers" };
    expect(isCc305DisabilityQuestion(relabelled)).toBe(false);
    expect(classifyFieldRole(relabelled)).toBe("eeo");
  });
});

describe("OFCCP veteran question \"Please confirm your veteran status:\" (Track 188, fictional answers)", () => {
  // Option texts from NCR Voyix's Workday run <run id> (2026-12-06), Voluntary Disclosures step. Every saved value is
  // fictional, and each case saves one combination at a time.
  const NCR_LABEL = "Please confirm your veteran status:";
  const NCR_PROTECTED = "I identify as one or more of the classifications listed.";
  const NCR_NOT_PROTECTED = "I identify as a Veteran, just not a Protected Veteran.";
  const NCR_NOT_VETERAN = "I am not a Veteran.";
  const NCR_DECLINE = "I do not wish to self-identify.";
  const NCR_OPTIONS = ["Select One", NCR_PROTECTED, NCR_NOT_PROTECTED, NCR_NOT_VETERAN, NCR_DECLINE];
  const NCR = field(NCR_LABEL, NCR_OPTIONS);
  const VETERAN_VALUES = [undefined, "not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const SERVICE_VALUES = [undefined, "never_served", "serving_now", "served_before"] as const;
  type Veteran = (typeof VETERAN_VALUES)[number];
  type Service = (typeof SERVICE_VALUES)[number];
  const SAVED_VETERAN = ["not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const EXPECTED: Record<(typeof SAVED_VETERAN)[number], string> = {
    not_veteran: NCR_NOT_VETERAN,
    veteran_not_protected: NCR_NOT_PROTECTED,
    protected_veteran: NCR_PROTECTED
  };
  const answers = (v: Veteran, s: Service): SelfIdentificationAnswers => ({
    ...(v ? { eeo_veteran_status: v } : {}),
    ...(s ? { eeo_military_service: s } : {})
  });

  it("reads the label as a veteran identity question", () => {
    expect(isIdentityQuestion(NCR_LABEL)).toBe(true);
    expect(selfIdentificationCategory(NCR)).toBe("veteran");
    expect(classifyFieldRole(NCR)).toBe("eeo");
  });

  it("maps every saved veteran answer to its one option, whatever military service answer is saved", () => {
    for (const v of SAVED_VETERAN) {
      for (const s of SERVICE_VALUES) {
        const match = matchSelfIdentificationOption(NCR, answers(v, s));
        expect(match, `${v} ${s}`).toEqual({ key: "eeo_veteran_status", option: EXPECTED[v] });
        expect(match?.option, `${v} ${s}`).not.toBe(NCR_DECLINE);
        expect(match?.option, `${v} ${s}`).not.toBe("Select One");
      }
    }
  });

  it("pauses with no saved veteran answer or an unknown one", () => {
    for (const s of SERVICE_VALUES) {
      expect(matchSelfIdentificationOption(NCR, answers(undefined, s)), `${s}`).toBeNull();
    }
    expect(matchSelfIdentificationOption(NCR, { eeo_veteran_status: "veteran" })).toBeNull();
  });

  it("answers the same options under other recognised veteran labels", () => {
    for (const label of ["Veteran Status", "Please confirm your protected veteran status"]) {
      const target = field(label, NCR_OPTIONS);
      for (const v of SAVED_VETERAN) {
        expect(matchSelfIdentificationOption(target, answers(v, undefined)), `${label} ${v}`)
          .toEqual({ key: "eeo_veteran_status", option: EXPECTED[v] });
      }
    }
  });

  it("plans the chosen option with a reason that never names the saved answer", () => {
    for (const v of SAVED_VETERAN) {
      const saved = matchSelfIdentificationOption(NCR, answers(v, undefined));
      const resolution: FieldResolution = saved ? { status: "SELF_IDENTIFIED", ...saved } : { status: "UNAVAILABLE" };
      const result = plan([NCR], [[NCR.id, resolution]]);
      expect(result.pauses, v).toEqual([]);
      expect(result.decisions[0], v).toMatchObject({ action: "choose", value: EXPECTED[v] });
      expect(result.decisions[0]!.reason, v).not.toMatch(/not_veteran|veteran_not_protected|protected_veteran/i);
    }
  });

  it("keeps every other veteran option set's answers for every saved value", () => {
    const GREENHOUSE_OPTIONS = [
      "I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"
    ];
    const WORKDAY_OPTIONS = [
      "I am not a veteran", "I identify as a veteran, just not a protected veteran",
      "I identify as one or more of the classifications of protected veteran", "I do not wish to answer"
    ];
    const COMBINED_OPTIONS = [
      "I identify as one or more of the Classifications of Protected Veteran Listed above", "I am not a protected Veteran / I prefer not to answer"
    ];
    const SAMSUNG_OPTIONS = [
      "Select One", "I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran"
    ];
    const OFCCP_ACTIVE_OPTIONS = [
      "I am not a protected veteran", "Active Duty Wartime or Campaign Badge Veteran", "Disabled Veteran", "I don't wish to answer"
    ];
    // Non-service lists: the answer depends on the saved veteran answer alone; with none, every list pauses.
    // [set, field, not_veteran, veteran_not_protected, protected_veteran]
    const nonService: Array<[string, BrowserField, string | null, string | null, string | null]> = [
      ["greenhouse", field("Veteran Status", GREENHOUSE_OPTIONS), GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[1]!],
      ["workday", field("Please select the veteran status which most accurately describes your status", WORKDAY_OPTIONS),
        WORKDAY_OPTIONS[0]!, WORKDAY_OPTIONS[1]!, WORKDAY_OPTIONS[2]!],
      ["yesno", field("Are you a protected veteran?", ["Yes", "No", "Decline to answer"]), "No", "No", "Yes"],
      ["combined", field("Please select your Protected Veteran Status. (A definition of each group is provided above.)", COMBINED_OPTIONS),
        COMBINED_OPTIONS[1]!, COMBINED_OPTIONS[1]!, COMBINED_OPTIONS[0]!],
      ["oracle", field("Veteran Self-Identification Status", [
        "Declines to Self-Identify", "Not a Protected Veteran", "Protected Veteran (Must select one or more boxes below)"
      ]), "Not a Protected Veteran", "Not a Protected Veteran", null],
      ["samsara", field("If you are based in the US, what is your veteran status?", GREENHOUSE_OPTIONS),
        GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[1]!],
      ["tanium", field("Veteran Status: Are you a protected veteran?", ["Yes", "No", "I don't wish to answer"]), "No", "No", "Yes"],
      ["samsung", field("Veteran Status?", SAMSUNG_OPTIONS), SAMSUNG_OPTIONS[1]!, SAMSUNG_OPTIONS[1]!, SAMSUNG_OPTIONS[2]!],
      ["ofccpActive", field("Veteran Status", OFCCP_ACTIVE_OPTIONS), OFCCP_ACTIVE_OPTIONS[0]!, OFCCP_ACTIVE_OPTIONS[0]!, null]
    ];
    for (const [set, target, notVeteran, notProtected, protectedVeteran] of nonService) {
      const byVeteran: Record<string, string | null> = {
        none: null, not_veteran: notVeteran, veteran_not_protected: notProtected, protected_veteran: protectedVeteran
      };
      for (const v of VETERAN_VALUES) {
        for (const s of SERVICE_VALUES) {
          expect(pick(target, answers(v, s)), `${set} ${v} ${s}`).toBe(byVeteran[v ?? "none"]);
        }
      }
    }

    // Service lists: rows are the saved veteran answer (unset, not_veteran, veteran_not_protected, protected_veteran),
    // columns the saved military service answer (unset, never_served, serving_now, served_before);
    // "Y" is the member option, "N" the non-member option, "-" a pause.
    const ARMED_OPTIONS = [
      "Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I prefer to self-describe", "I don't wish to answer"
    ];
    const CARGURUS_OPTIONS = ["I am a veteran or active military", "I am not a veteran or active military", "I don't wish to answer"];
    const TMOBILE_PREAMBLE = "In addition to our obligations under Section 4212, our company values all forms of military service. Please take the time to self-identify your Veterans status with the following questions.";
    const TMOBILE_SERVED = "Yes, I am either currently serving or have served, in the Armed Forces of the United States of America (including reserves and national guard)";
    const TMOBILE_NEVER = "No, I have never served in the U.S. Armed Forces, reserves or national guard";
    const ARMED_GRID = ["-NY-", "-NY-", "Y-YY", "Y-YY"];
    const TMOBILE_GRID = ["-NYY", "-NYY", "Y-YY", "Y-YY"];
    const service: Array<[string, BrowserField, string, string, string[]]> = [
      ["armed", field("Are you a veteran or active member of the United States Armed Forces?", ARMED_OPTIONS),
        ARMED_OPTIONS[0]!, ARMED_OPTIONS[1]!, ARMED_GRID],
      ["cargurus", field("Veteran status", CARGURUS_OPTIONS), CARGURUS_OPTIONS[0]!, CARGURUS_OPTIONS[1]!, ARMED_GRID],
      ["tmobile", field(`${TMOBILE_PREAMBLE} Do you currently or have you ever served in the U.S. Military?`, [
        "Select One", TMOBILE_SERVED, TMOBILE_NEVER, "I do not wish to answer"
      ]), TMOBILE_SERVED, TMOBILE_NEVER, TMOBILE_GRID]
    ];
    for (const [set, target, member, notMember, grid] of service) {
      VETERAN_VALUES.forEach((v, row) => {
        SERVICE_VALUES.forEach((s, column) => {
          const cell = grid[row]![column]!;
          const expected = cell === "Y" ? member : cell === "N" ? notMember : null;
          expect(pick(target, answers(v, s)), `${set} ${v} ${s}`).toBe(expected);
        });
      });
    }
  });

  it("keeps look-alike confirm wordings and an ambiguous list paused", () => {
    const lookAlikes = [
      "Please confirm your spouse's veteran status",
      "Please confirm your veteran status is current",
      "Please confirm your veteran-owned business status",
      "Please confirm your veteran status (veteran-owned business)",
      "Please confirm your veterans group membership"
    ];
    const yesNo = field("Please confirm your veteran status", ["Yes", "No"]);
    for (const v of SAVED_VETERAN) {
      for (const label of lookAlikes) {
        expect(matchSelfIdentificationOption(field(label, NCR_OPTIONS), answers(v, undefined)), `${label} ${v}`).toBeNull();
      }
      expect(matchSelfIdentificationOption(yesNo, answers(v, undefined)), `yes-no ${v}`).toBeNull();
    }
    const ambiguous = field("Veteran Status", [
      NCR_PROTECTED, "I identify as one or more of the classifications of protected veteran", "I am not a protected veteran", "I don't wish to answer"
    ]);
    expect(matchSelfIdentificationOption(ambiguous, answers("protected_veteran", undefined))).toBeNull();
    const disabilityList = field("Disability Status", [NCR_PROTECTED, "No, I do not have a disability", "I do not want to answer"]);
    expect(matchSelfIdentificationOption(disabilityList, { eeo_disability_status: "has_disability", eeo_veteran_status: "protected_veteran" }))
      .toBeNull();
  });
});

describe("held self-identification wordings (Track 215, fictional answers)", () => {
  // Labels and option texts copied from held runs' pause records (2026-12-11). Every saved value is fictional, and each
  // table iterates over every value of the key, one saved combination at a time.
  const GENDER_VALUES = ["male", "female", "non_binary"] as const;
  const RACE_VALUES = [
    "hispanic_or_latino", "white", "black_or_african_american", "asian", "american_indian_or_alaska_native",
    "native_hawaiian_or_pacific_islander", "two_or_more_races"
  ] as const;
  const VETERAN_VALUES = [undefined, "not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const SERVICE_VALUES = [undefined, "never_served", "serving_now", "served_before"] as const;
  const SAVED_VETERAN = ["not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const DISABILITY_VALUES = ["has_disability", "no_disability"] as const;
  const TRANSGENDER_VALUES = ["transgender", "not_transgender"] as const;
  type Veteran = (typeof VETERAN_VALUES)[number];
  type Service = (typeof SERVICE_VALUES)[number];
  const service = (v: Veteran, s: Service): SelfIdentificationAnswers => ({
    ...(v ? { eeo_veteran_status: v } : {}),
    ...(s ? { eeo_military_service: s } : {})
  });
  const withFull = (target: BrowserField, fullLabel: string): BrowserField => ({ ...target, fullLabel });
  const clip = (text: string) => `${text.slice(0, 299)}…`;

  // iCapital's Greenhouse (<run id>, <run id>).
  const ICAPITAL_GENDER = field("Voluntary Self-Identification: What is your Gender?", ["Male", "Female", "Decline to Self Identify"]);
  const ICAPITAL_HISPANIC = field("Voluntary Self-Identification: Are you Hispanic / Latino?", ["Yes", "No", "Decline to Self Identify"]);
  const ICAPITAL_VETERAN_OPTIONS = [
    "I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "I don't wish to answer"
  ];
  const ICAPITAL_VETERAN = field("Voluntary Self-Identification: What is your veteran status?", ICAPITAL_VETERAN_OPTIONS);
  const ICAPITAL_DISABILITY = field("Voluntary Self-Identification: What is your disability status?", [
    "Yes, I've have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not wish to answer"
  ]);
  // KLA's Workday (<run id>, <run id>), Voluntary Disclosures step.
  const KLA_LABEL = "Are you Hispanic or Latino - A person of Cuban, Mexican, Puerto Rican, South or Central American, or other Spanish culture or origin regardless of race?";
  const YES_NO_SELECT = ["Select One", "Yes", "No"];
  const KLA = field(KLA_LABEL, YES_NO_SELECT);
  // Johnson Controls' Workday (<run id>).
  const JCI_GENDER = field("Please select your gender which most accurately describes how you identify yourself.", [
    "Select One", "Female", "Male", "None", "Not Declared"
  ]);
  const JCI_RACE_LABEL = "Please select your race which most accurately describes how you identify yourself.";
  const JCI_RACE_OPTIONS = [
    "Select One",
    "American Indian or Alaska Native (Not Hispanic or Latino) (United States of America)",
    "Asian (Not Hispanic or Latino) (United States of America)",
    "Black or African American (Not Hispanic or Latino) (United States of America)",
    "Hispanic or Latino (United States of America)",
    "Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino) (United States of Ameri",
    "Two or More Races (Not Hispanic or Latino) (United States of America)",
    "White (United States of America)"
  ];
  const JCI_RACE = field(JCI_RACE_LABEL, JCI_RACE_OPTIONS);
  const JCI_RACE_EXPECTED: Record<(typeof RACE_VALUES)[number], string> = {
    american_indian_or_alaska_native: JCI_RACE_OPTIONS[1]!,
    asian: JCI_RACE_OPTIONS[2]!,
    black_or_african_american: JCI_RACE_OPTIONS[3]!,
    hispanic_or_latino: JCI_RACE_OPTIONS[4]!,
    native_hawaiian_or_pacific_islander: JCI_RACE_OPTIONS[5]!,
    two_or_more_races: JCI_RACE_OPTIONS[6]!,
    white: JCI_RACE_OPTIONS[7]!
  };
  // Lockheed Martin's Eightfold (<run id>).
  const LOCKHEED_LABEL = "Please indicate the ethnic group with which you identify. (A definition of each ethnic group is provided above.)";
  const LOCKHEED_OPTIONS = [
    "American Indian /Alaskan Native (Not Hispanic/Latino)",
    "Asian (Not Hispanic/Latino)",
    "Black or African American (Not Hispanic/Latino)",
    "Native Hawaiian/Pacific Islander (Not Hispanic/Latino)",
    "White (Not Hispanic/Latino)",
    "Two or More Races (Not Hispanic/Latino)",
    "I do not wish to self-identify",
    "Hispanic or Latino"
  ];
  const LOCKHEED = field(LOCKHEED_LABEL, LOCKHEED_OPTIONS);
  const LOCKHEED_EXPECTED: Record<(typeof RACE_VALUES)[number], string> = {
    american_indian_or_alaska_native: LOCKHEED_OPTIONS[0]!,
    asian: LOCKHEED_OPTIONS[1]!,
    black_or_african_american: LOCKHEED_OPTIONS[2]!,
    native_hawaiian_or_pacific_islander: LOCKHEED_OPTIONS[3]!,
    white: LOCKHEED_OPTIONS[4]!,
    two_or_more_races: LOCKHEED_OPTIONS[5]!,
    hispanic_or_latino: LOCKHEED_OPTIONS[7]!
  };
  // Waymo's Greenhouse (<run id>).
  const WAYMO_RACE_OPTIONS = [
    "American Indian or Alaska Native", "Asian", "Black or African American", "Hispanic or Latino", "Middle Eastern or North African",
    "Native Hawaiian or Other Pacific Islander", "White (Not of Hispanic Origin)", "I don't wish to answer"
  ];
  const WAYMO_RACE: BrowserField = { ...field("Please indicate your race / ethnic group (choose all that apply)", WAYMO_RACE_OPTIONS), multiple: true };
  const WAYMO_RACE_EXPECTED: Record<(typeof RACE_VALUES)[number], string | null> = {
    american_indian_or_alaska_native: WAYMO_RACE_OPTIONS[0]!,
    asian: WAYMO_RACE_OPTIONS[1]!,
    black_or_african_american: WAYMO_RACE_OPTIONS[2]!,
    hispanic_or_latino: WAYMO_RACE_OPTIONS[3]!,
    native_hawaiian_or_pacific_islander: WAYMO_RACE_OPTIONS[5]!,
    white: WAYMO_RACE_OPTIONS[6]!,
    two_or_more_races: null
  };
  const SERVICE_YES = "Yes, I am a veteran or active member";
  const SERVICE_NO = "No, I am not a veteran or active member";
  const WAYMO_SERVICE_OPTIONS = [SERVICE_YES, SERVICE_NO, "I don't wish to answer"];
  const WAYMO_SERVICE = field("Please indicate if you are a veteran or active member of the United States Armed Forces.", WAYMO_SERVICE_OPTIONS);
  // United Educators' Greenhouse (<run id>).
  const UE_SERVICE = field("Are you a veteran or active member of the United States Armed Forces? (select one)", [
    SERVICE_YES, SERVICE_NO, "I prefer to self-describe", "I don't wish to answer"
  ]);
  const UE_OPTIONS = ["Yes", "No", "I prefer to self-describe", "I don't wish to answer"];
  const UE_TRANSGENDER = field("Do you identify as transgender? (select one)", UE_OPTIONS);
  const UE_DISABILITY_LABEL = "Do you have a disability or chronic condition (physical, visual, auditory, cognitive, mental, emotional, or other) that substantially limits one or more of your major life activities, including mobility, communication (seeing, hearing, speaking), and learning? (select one)";
  const UE_DISABILITY = field(UE_DISABILITY_LABEL, UE_OPTIONS);
  // NVIDIA's Workday (<run id>, <run id>).
  const NVIDIA_LABEL = "Do you identify as one of the following protected veterans (Disabled Veteran, Recently Separated Veteran, Active Duty Wartime or Campaign Badge Veteran, Armed Forces Service Medal Veteran)?";
  const NVIDIA_PROTECTED = "I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE";
  const NVIDIA_NOT_PROTECTED = "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN";
  const NVIDIA_NOT_VETERAN = "I AM NOT A VETERAN";
  const NVIDIA = field(NVIDIA_LABEL, ["Select One", NVIDIA_PROTECTED, NVIDIA_NOT_PROTECTED, NVIDIA_NOT_VETERAN, "I DO NOT WISH TO SELF-IDENTIFY"]);
  // Boston Scientific's Eightfold (<run id>).
  const BSC_NOT_SERVED = "I am not a Veteran (I did not serve in the Military)";
  const BSC_PROTECTED = "I am a Protected Veteran";
  const BSC_SERVED = "I am not a Protected Veteran (I served in the Military but do not fall into any Veteran category listed above)";
  const BSC_OPTIONS = [BSC_NOT_SERVED, BSC_PROTECTED, "I choose not to self identify", BSC_SERVED];
  const BSC = field("Veteran Status", BSC_OPTIONS);
  // Geoprobe's Workable (<run id>): every radio label starts with an icon's fallback text.
  const S = "SVGs not supported by this browser.";
  const GEOPROBE_GENDER_OPTIONS = [`${S}Male`, `${S}Female`, `${S}I don't wish to answer`];
  const GEOPROBE_GENDER = field("Gender", GEOPROBE_GENDER_OPTIONS, "radio");
  const GEOPROBE_PREAMBLE = "To help us comply with federal equal opportunity record keeping, we appreciate you voluntarily providing the following information. Completion of this data will not affect your opportunity for employment or terms or conditions of employment. The information provided shall be held in the strictest confidence and will be maintained in a separate file. Completion of this form is required, but you have the option to select \"I do not wish to answer.\"";
  const GEOPROBE_RACE_FULL = `${GEOPROBE_PREAMBLE} Race / Ethnicity`;
  const GEOPROBE_RACE_OPTIONS = [
    `${S}American Indian or Alaska Native: A person having origins in any of the original peoples of North and South America (including Central America) and who maintains tribal affiliation or community attachment.`,
    `${S}Asian: A person having origins in any of the original peoples of the Far East, Southeast Asia, or the Indian Subcontinent.`,
    `${S}Black or African American: A person having origins in any of the black racial groups of Africa.`,
    `${S}Hispanic or Latino: A person of Cuban, Mexican, Puerto Rican, South or Central American, or other Spanish culture of origin, regardless of race.`,
    `${S}Native Hawaiian or Other Pacific Islander: A person having origins in any of the original peoples of Hawaii, Guam, Samoa, or other Pacific Islands.`,
    `${S}White: A person having origins in any of the original peoples of Europe, the Middle East, or North Africa.`,
    `${S}Multiracial - people who identify as more than one race`,
    `${S}I don't wish to answer`
  ];
  const GEOPROBE_RACE_CLIPPED = field(clip(GEOPROBE_RACE_FULL), GEOPROBE_RACE_OPTIONS, "radio");
  const GEOPROBE_RACE = withFull(GEOPROBE_RACE_CLIPPED, GEOPROBE_RACE_FULL);
  const GEOPROBE_RACE_EXPECTED: Record<(typeof RACE_VALUES)[number], string> = {
    american_indian_or_alaska_native: GEOPROBE_RACE_OPTIONS[0]!,
    asian: GEOPROBE_RACE_OPTIONS[1]!,
    black_or_african_american: GEOPROBE_RACE_OPTIONS[2]!,
    hispanic_or_latino: GEOPROBE_RACE_OPTIONS[3]!,
    native_hawaiian_or_pacific_islander: GEOPROBE_RACE_OPTIONS[4]!,
    white: GEOPROBE_RACE_OPTIONS[5]!,
    two_or_more_races: GEOPROBE_RACE_OPTIONS[6]!
  };
  const GEOPROBE_DISABILITY_FULL = "Individual with a Disability: any person who has a physical, sensory, or mental impairment which \"materially\" (Minnesota) or \"substantially\" (federal) limits one or more major life activities, or has a recored of or is regarded as having such an impairment. \"Individual with a Disability\" does not include an alcohol or drug abuser whose current use of alcohol or drugs renders that individual a direct threat to property or the safety of others.";
  const GEOPROBE_DISABILITY_YES = `${S}Yes, I have a disability (or previously had a disability)`;
  const GEOPROBE_DISABILITY_NO = `${S}No, I don't have a disability`;
  const GEOPROBE_DISABILITY_OPTIONS = [GEOPROBE_DISABILITY_YES, GEOPROBE_DISABILITY_NO, `${S}I don't wish to answer`];
  const GEOPROBE_DISABILITY = withFull(field(clip(GEOPROBE_DISABILITY_FULL), GEOPROBE_DISABILITY_OPTIONS, "radio"), GEOPROBE_DISABILITY_FULL);

  const OTHER_RACE = (v: (typeof RACE_VALUES)[number]) => v === "hispanic_or_latino" ? "Yes" : "No";

  it("reads the held labels as identity questions", () => {
    const labels = [
      ICAPITAL_GENDER.label, ICAPITAL_HISPANIC.label, ICAPITAL_VETERAN.label, ICAPITAL_DISABILITY.label, KLA_LABEL, JCI_GENDER.label,
      JCI_RACE_LABEL, LOCKHEED_LABEL, WAYMO_RACE.label, WAYMO_SERVICE.label, UE_TRANSGENDER.label, UE_DISABILITY_LABEL, UE_SERVICE.label,
      NVIDIA_LABEL
    ];
    for (const label of labels) expect(isIdentityQuestion(label), label).toBe(true);
    expect(selfIdentificationCategory(NVIDIA)).toBe("veteran");
  });

  it("maps every saved value to its one option on the held option lists", () => {
    const genderExpected = { male: "Male", female: "Female", non_binary: null } as const;
    for (const g of GENDER_VALUES) {
      for (const target of [ICAPITAL_GENDER, JCI_GENDER]) {
        const expected = genderExpected[g];
        expect(matchSelfIdentificationOption(target, { eeo_gender: g }), `${target.label} ${g}`)
          .toEqual(expected ? { key: "eeo_gender", option: expected } : null);
      }
    }
    for (const r of RACE_VALUES) {
      for (const target of [ICAPITAL_HISPANIC, KLA]) {
        expect(matchSelfIdentificationOption(target, { eeo_race_ethnicity: r }), `${target.label} ${r}`)
          .toEqual({ key: "eeo_race_ethnicity", option: OTHER_RACE(r) });
      }
      expect(matchSelfIdentificationOption(JCI_RACE, { eeo_race_ethnicity: r }), `jci ${r}`)
        .toEqual({ key: "eeo_race_ethnicity", option: JCI_RACE_EXPECTED[r] });
      expect(matchSelfIdentificationOption(LOCKHEED, { eeo_race_ethnicity: r }), `lockheed ${r}`)
        .toEqual({ key: "eeo_race_ethnicity", option: LOCKHEED_EXPECTED[r] });
      const waymo = WAYMO_RACE_EXPECTED[r];
      expect(matchSelfIdentificationOption(WAYMO_RACE, { eeo_race_ethnicity: r }), `waymo ${r}`)
        .toEqual(waymo ? { key: "eeo_race_ethnicity", option: waymo } : null);
    }
    const icapitalVeteran = {
      not_veteran: ICAPITAL_VETERAN_OPTIONS[0]!, veteran_not_protected: ICAPITAL_VETERAN_OPTIONS[0]!, protected_veteran: ICAPITAL_VETERAN_OPTIONS[1]!
    };
    for (const v of SAVED_VETERAN) {
      expect(matchSelfIdentificationOption(ICAPITAL_VETERAN, { eeo_veteran_status: v }), `icapital veteran ${v}`)
        .toEqual({ key: "eeo_veteran_status", option: icapitalVeteran[v] });
    }
    const icapitalDisability = { has_disability: ICAPITAL_DISABILITY.options![0]!, no_disability: ICAPITAL_DISABILITY.options![1]! };
    const yesNo = { has_disability: "Yes", no_disability: "No" };
    for (const d of DISABILITY_VALUES) {
      expect(matchSelfIdentificationOption(ICAPITAL_DISABILITY, { eeo_disability_status: d }), `icapital disability ${d}`)
        .toEqual({ key: "eeo_disability_status", option: icapitalDisability[d] });
      expect(matchSelfIdentificationOption(UE_DISABILITY, { eeo_disability_status: d }), `ue disability ${d}`)
        .toEqual({ key: "eeo_disability_status", option: yesNo[d] });
    }
    const transgender = { transgender: "Yes", not_transgender: "No" };
    for (const t of TRANSGENDER_VALUES) {
      expect(matchSelfIdentificationOption(UE_TRANSGENDER, { eeo_transgender: t }), `ue transgender ${t}`)
        .toEqual({ key: "eeo_transgender", option: transgender[t] });
    }
  });

  it("answers the veteran-or-active-member questions from the saved military service and veteran answers", () => {
    const veteranValue = (v: Veteran) => v === "veteran_not_protected" || v === "protected_veteran";
    const expected = (v: Veteran, s: Service) => {
      if (s === "never_served") return veteranValue(v) ? null : { key: "eeo_military_service", option: SERVICE_NO };
      if (s === "serving_now") return { key: "eeo_military_service", option: SERVICE_YES };
      if (s === "served_before") return veteranValue(v) ? { key: "eeo_military_service", option: SERVICE_YES } : null;
      return veteranValue(v) ? { key: "eeo_veteran_status", option: SERVICE_YES } : null;
    };
    for (const target of [WAYMO_SERVICE, UE_SERVICE]) {
      for (const v of VETERAN_VALUES) {
        for (const s of SERVICE_VALUES) {
          expect(matchSelfIdentificationOption(target, service(v, s)), `${target.label} ${v} ${s}`).toEqual(expected(v, s));
        }
      }
    }
  });

  it("reads NVIDIA's classification-list question as a veteran status question, not a service or disability one", () => {
    const nvidia = { not_veteran: NVIDIA_NOT_VETERAN, veteran_not_protected: NVIDIA_NOT_PROTECTED, protected_veteran: NVIDIA_PROTECTED };
    for (const v of VETERAN_VALUES) {
      for (const s of SERVICE_VALUES) {
        expect(matchSelfIdentificationOption(NVIDIA, service(v, s)), `nvidia ${v} ${s}`)
          .toEqual(v ? { key: "eeo_veteran_status", option: nvidia[v] } : null);
      }
    }
    expect(matchSelfIdentificationOption(NVIDIA, { eeo_disability_status: "has_disability" })).toBeNull();
  });

  it("reads Boston Scientific's veteran options without their service note only when the saved answers make it true", () => {
    const expected = (v: Veteran, s: Service): string | null => {
      if (v === "not_veteran") return s === "never_served" ? BSC_NOT_SERVED : null;
      if (v === "veteran_not_protected") return s === "never_served" ? null : BSC_SERVED;
      if (v === "protected_veteran") return BSC_PROTECTED;
      return null;
    };
    for (const v of VETERAN_VALUES) {
      for (const s of SERVICE_VALUES) {
        const option = expected(v, s);
        expect(matchSelfIdentificationOption(BSC, service(v, s)), `bsc ${v} ${s}`)
          .toEqual(option ? { key: "eeo_veteran_status", option } : null);
      }
    }
  });

  it("drops Workable's SVG fallback text and reads the question kept in fullLabel", () => {
    const genderExpected = { male: GEOPROBE_GENDER_OPTIONS[0]!, female: GEOPROBE_GENDER_OPTIONS[1]!, non_binary: null } as const;
    for (const g of GENDER_VALUES) {
      const option = genderExpected[g];
      expect(matchSelfIdentificationOption(GEOPROBE_GENDER, { eeo_gender: g }), `geoprobe gender ${g}`)
        .toEqual(option ? { key: "eeo_gender", option } : null);
    }
    expect(GEOPROBE_RACE_CLIPPED.label.length).toBe(300);
    expect(selfIdentificationCategory(GEOPROBE_RACE)).toBe("race");
    expect(selfIdentificationCategory(GEOPROBE_RACE_CLIPPED)).toBeNull();
    for (const r of RACE_VALUES) {
      expect(matchSelfIdentificationOption(GEOPROBE_RACE, { eeo_race_ethnicity: r }), `geoprobe race ${r}`)
        .toEqual({ key: "eeo_race_ethnicity", option: GEOPROBE_RACE_EXPECTED[r] });
      expect(matchSelfIdentificationOption(GEOPROBE_RACE_CLIPPED, { eeo_race_ethnicity: r }), `geoprobe clipped race ${r}`).toBeNull();
    }
    expect(selfIdentificationCategory(GEOPROBE_DISABILITY)).toBe("disability");
    const disabilityExpected = { has_disability: GEOPROBE_DISABILITY_YES, no_disability: GEOPROBE_DISABILITY_NO };
    for (const d of DISABILITY_VALUES) {
      expect(matchSelfIdentificationOption(GEOPROBE_DISABILITY, { eeo_disability_status: d }), `geoprobe disability ${d}`)
        .toEqual({ key: "eeo_disability_status", option: disabilityExpected[d] });
    }
    for (const g of ["male", "female"] as const) {
      const match = matchSelfIdentificationOption(GEOPROBE_GENDER, { eeo_gender: g })!;
      const result = plan([GEOPROBE_GENDER], [[GEOPROBE_GENDER.id, { status: "SELF_IDENTIFIED", key: match.key, option: match.option }]]);
      expect(result.pauses).toEqual([]);
      expect(result.decisions[0]).toMatchObject({ action: "choose", value: genderExpected[g] });
      expect(result.decisions[0]!.reason).not.toMatch(/\bmale\b|\bfemale\b|non_binary/i);
    }
  });

  it("keeps a list with two matching options held", () => {
    const jci = field(JCI_RACE_LABEL, [...JCI_RACE_OPTIONS, "White (Not Hispanic or Latino) (United States of America)"]);
    expect(matchSelfIdentificationOption(jci, { eeo_race_ethnicity: "white" })).toBeNull();
    const geoprobe = field("Gender", [...GEOPROBE_GENDER_OPTIONS, "Male"], "radio");
    expect(matchSelfIdentificationOption(geoprobe, { eeo_gender: "male" })).toBeNull();
    const bsc = field("Veteran Status", [...BSC_OPTIONS, "I am not a Veteran"]);
    expect(matchSelfIdentificationOption(bsc, service("not_veteran", "never_served"))).toBeNull();
    const lockheed = field(LOCKHEED_LABEL, [...LOCKHEED_OPTIONS, "Hispanic/Latino"]);
    expect(matchSelfIdentificationOption(lockheed, { eeo_race_ethnicity: "hispanic_or_latino" })).toBeNull();
  });

  it("keeps look-alike and non-voluntary wordings held for every saved value", () => {
    const genderLists = [field("Voluntary Self-Identification: What is your manager's gender?", ["Male", "Female", "Decline to Self Identify"])];
    for (const g of GENDER_VALUES) for (const target of genderLists) expect(matchSelfIdentificationOption(target, { eeo_gender: g }), `${target.label} ${g}`).toBeNull();
    const veteranLists = [
      field("Voluntary Self-Identification: Are you a veteran-owned business?", ICAPITAL_VETERAN_OPTIONS),
      field("Please indicate if you are a veteran or active member of the United States Armed Forces reserve unit.", WAYMO_SERVICE_OPTIONS),
      field(NVIDIA_LABEL, ["Yes", "No"])
    ];
    for (const v of VETERAN_VALUES) {
      for (const s of SERVICE_VALUES) {
        for (const target of veteranLists) expect(matchSelfIdentificationOption(target, service(v, s)), `${target.label} ${v} ${s}`).toBeNull();
      }
    }
    const raceLists = [
      field("Is your spouse Hispanic or Latino - A person of Cuban, Mexican, Puerto Rican, South or Central American, or other Spanish culture or origin regardless of race?", YES_NO_SELECT),
      field("Are you Hispanic or Latino - A person who speaks Spanish at work?", YES_NO_SELECT),
      field("Please select your manager's race which most accurately describes how you identify yourself.", JCI_RACE_OPTIONS),
      field("Please indicate the ethnic group with which your team identifies.", LOCKHEED_OPTIONS),
      withFull(field(clip(`${GEOPROBE_PREAMBLE} Favorite race car`), GEOPROBE_RACE_OPTIONS, "radio"), `${GEOPROBE_PREAMBLE} Favorite race car`)
    ];
    for (const r of RACE_VALUES) {
      for (const target of raceLists) expect(matchSelfIdentificationOption(target, { eeo_race_ethnicity: r }), `${target.label} ${r}`).toBeNull();
    }
    const disabilityLists = [
      withFull(field(clip(GEOPROBE_DISABILITY_FULL), ["Yes", "No", "I don't wish to answer"], "radio"), GEOPROBE_DISABILITY_FULL),
      withFull(field(clip(GEOPROBE_DISABILITY_FULL), [GEOPROBE_DISABILITY_YES, GEOPROBE_DISABILITY_NO], "radio"), GEOPROBE_DISABILITY_FULL)
    ];
    for (const d of DISABILITY_VALUES) {
      for (const target of disabilityLists) expect(matchSelfIdentificationOption(target, { eeo_disability_status: d }), `${target.label} ${d}`).toBeNull();
    }
  });

  it("keeps every held wording paused with no saved answer", () => {
    const fields = [
      ICAPITAL_GENDER, ICAPITAL_HISPANIC, ICAPITAL_VETERAN, ICAPITAL_DISABILITY, KLA, JCI_GENDER, JCI_RACE, LOCKHEED, WAYMO_RACE, WAYMO_SERVICE,
      UE_SERVICE, UE_TRANSGENDER, UE_DISABILITY, NVIDIA, BSC, GEOPROBE_GENDER, GEOPROBE_RACE, GEOPROBE_DISABILITY
    ];
    for (const target of fields) expect(matchSelfIdentificationOption(target, {}), target.label).toBeNull();
  });

  it("applies the race-only decline rule through the widened Workday shape only with one decline option", () => {
    const twoDeclines = field(JCI_RACE_LABEL, [
      "Select One", "Asian (United States of America)", "White (United States of America)", "I do not wish to answer", "Decline to self-identify"
    ]);
    expect(matchSelfIdentificationOption(twoDeclines, { eeo_race_ethnicity: "black_or_african_american" })).toBeNull();
    const oneDecline = field(JCI_RACE_LABEL, ["Select One", "Asian (United States of America)", "White (United States of America)", "I do not wish to answer"]);
    expect(matchSelfIdentificationOption(oneDecline, { eeo_race_ethnicity: "black_or_african_american" }))
      .toEqual({ key: "eeo_race_ethnicity", option: "I do not wish to answer", rule: "race_only_decline" });
    expect(matchSelfIdentificationOption(WAYMO_RACE, { eeo_race_ethnicity: "two_or_more_races" })).toBeNull();
  });
});

describe("Pinpoint's veteran status with a classification-link hint (Track 233, fictional answers)", () => {
  // Label and options copied from IDT's Pinpoint runs' pause records (2026-12-12). Every saved value is fictional, and each case
  // saves one combination at a time.
  const PINPOINT_LABEL = "Veteran Status (click link above for full description of classifications)";
  const PINPOINT_PROTECTED = "I identify as one or more of the classifications of Protected Veteran listed";
  const PINPOINT_NOT_PROTECTED = "I am not a Protected Veteran";
  const PINPOINT_DECLINE = "I do not wish to identify";
  const PINPOINT_OPTIONS = [PINPOINT_PROTECTED, PINPOINT_NOT_PROTECTED, PINPOINT_DECLINE];
  const PINPOINT = field(PINPOINT_LABEL, PINPOINT_OPTIONS);
  const PINPOINT_PLACEHOLDER = field(PINPOINT_LABEL, ["Select...", ...PINPOINT_OPTIONS]);
  const VETERAN_VALUES = [undefined, "not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const SERVICE_VALUES = [undefined, "never_served", "serving_now", "served_before"] as const;
  type Veteran = (typeof VETERAN_VALUES)[number];
  type Service = (typeof SERVICE_VALUES)[number];
  const SAVED_VETERAN = ["not_veteran", "veteran_not_protected", "protected_veteran"] as const;
  const EXPECTED: Record<(typeof SAVED_VETERAN)[number], string> = {
    not_veteran: PINPOINT_NOT_PROTECTED,
    veteran_not_protected: PINPOINT_NOT_PROTECTED,
    protected_veteran: PINPOINT_PROTECTED
  };
  const answers = (v: Veteran, s: Service): SelfIdentificationAnswers => ({
    ...(v ? { eeo_veteran_status: v } : {}),
    ...(s ? { eeo_military_service: s } : {})
  });

  it("reads the hinted label as a veteran identity question", () => {
    expect(isIdentityQuestion(PINPOINT_LABEL)).toBe(true);
    expect(selfIdentificationCategory(PINPOINT)).toBe("veteran");
    expect(selfIdentificationCategory(PINPOINT_PLACEHOLDER)).toBe("veteran");
    expect(classifyFieldRole(PINPOINT)).toBe("eeo");
  });

  it("maps every saved veteran answer to its one option, whatever military service answer is saved, with or without the placeholder", () => {
    for (const target of [PINPOINT, PINPOINT_PLACEHOLDER]) {
      for (const v of SAVED_VETERAN) {
        for (const s of SERVICE_VALUES) {
          const match = matchSelfIdentificationOption(target, answers(v, s));
          expect(match, `${target.options?.length} ${v} ${s}`).toEqual({ key: "eeo_veteran_status", option: EXPECTED[v] });
          expect(match?.option, `${target.options?.length} ${v} ${s}`).not.toBe(PINPOINT_DECLINE);
          expect(match?.option, `${target.options?.length} ${v} ${s}`).not.toBe("Select...");
        }
      }
    }
  });

  it("answers common OFCCP option wordings under the hinted label and its variants", () => {
    const labels = [
      PINPOINT_LABEL,
      "Veteran Status (See the link above for a full description of the classifications.)",
      "Protected Veteran Status (click link above for full description of classifications)"
    ];
    const GREENHOUSE_OPTIONS = [
      "I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"
    ];
    const WORKDAY_OPTIONS = [
      "I am not a veteran", "I identify as a veteran, just not a protected veteran",
      "I identify as one or more of the classifications of protected veteran", "I do not wish to answer"
    ];
    const NCR_OPTIONS = [
      "Select One", "I identify as one or more of the classifications listed.", "I identify as a Veteran, just not a Protected Veteran.",
      "I am not a Veteran.", "I do not wish to self-identify."
    ];
    // [set, options, not_veteran, veteran_not_protected, protected_veteran]
    const sets: Array<[string, string[], string, string, string]> = [
      ["greenhouse", GREENHOUSE_OPTIONS, GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[0]!, GREENHOUSE_OPTIONS[1]!],
      ["workday", WORKDAY_OPTIONS, WORKDAY_OPTIONS[0]!, WORKDAY_OPTIONS[1]!, WORKDAY_OPTIONS[2]!],
      ["ncr", NCR_OPTIONS, "I am not a Veteran.", "I identify as a Veteran, just not a Protected Veteran.",
        "I identify as one or more of the classifications listed."]
    ];
    for (const label of labels) {
      for (const [set, options, notVeteran, notProtected, protectedVeteran] of sets) {
        const target = field(label, options);
        const expected: Record<(typeof SAVED_VETERAN)[number], string> = {
          not_veteran: notVeteran, veteran_not_protected: notProtected, protected_veteran: protectedVeteran
        };
        for (const v of SAVED_VETERAN) expect(pick(target, answers(v, undefined)), `${label} ${set} ${v}`).toBe(expected[v]);
      }
    }
  });

  it("pauses with no saved veteran answer or an unknown one", () => {
    for (const target of [PINPOINT, PINPOINT_PLACEHOLDER]) {
      for (const s of SERVICE_VALUES) {
        expect(matchSelfIdentificationOption(target, answers(undefined, s)), `${target.options?.length} ${s}`).toBeNull();
      }
      expect(matchSelfIdentificationOption(target, { eeo_veteran_status: "veteran" })).toBeNull();
    }
  });

  it("keeps two matching options, no matching option, and look-alike hinted labels held", () => {
    const twoProtected = field(PINPOINT_LABEL, [
      PINPOINT_PROTECTED, "I identify as one or more of the classifications of protected veteran", PINPOINT_NOT_PROTECTED, PINPOINT_DECLINE
    ]);
    const twoNotProtected = field(PINPOINT_LABEL, [PINPOINT_PROTECTED, PINPOINT_NOT_PROTECTED, "I am not a protected veteran.", PINPOINT_DECLINE]);
    const noMatch = field(PINPOINT_LABEL, ["Armed Forces Service Medal Veteran", "Recently Separated Veteran", PINPOINT_DECLINE]);
    const noDecline = field(PINPOINT_LABEL, [PINPOINT_PROTECTED, PINPOINT_NOT_PROTECTED, "Other"]);
    const lookAlikes = [
      "Spouse's Veteran Status (click link above for full description of classifications)",
      "Veteran Status (click link above)",
      "Veteran Status (click link above for full description of veteran-owned business classifications)",
      "Veteran Status (click link above for full description of classifications) (veteran-owned business)",
      "Veteran Status of your spouse (click link above for full description of classifications)"
    ];
    for (const v of SAVED_VETERAN) {
      for (const s of [undefined, "never_served"] as const) {
        const saved = answers(v, s);
        if (v === "protected_veteran") expect(matchSelfIdentificationOption(twoProtected, saved), `two ${v} ${s}`).toBeNull();
        else expect(matchSelfIdentificationOption(twoNotProtected, saved), `two ${v} ${s}`).toBeNull();
        expect(matchSelfIdentificationOption(noMatch, saved), `none ${v} ${s}`).toBeNull();
        expect(matchSelfIdentificationOption(noDecline, saved), `no decline ${v} ${s}`).toBeNull();
        for (const label of lookAlikes) {
          expect(matchSelfIdentificationOption(field(label, PINPOINT_OPTIONS), saved), `${label} ${v} ${s}`).toBeNull();
        }
      }
    }
  });

  it("plans the chosen option with a reason that never names the saved answer", () => {
    for (const v of SAVED_VETERAN) {
      const saved = matchSelfIdentificationOption(PINPOINT, answers(v, undefined));
      const resolution: FieldResolution = saved ? { status: "SELF_IDENTIFIED", ...saved } : { status: "UNAVAILABLE" };
      const result = plan([PINPOINT], [[PINPOINT.id, resolution]]);
      expect(result.pauses, v).toEqual([]);
      expect(result.decisions[0], v).toMatchObject({ action: "choose", value: EXPECTED[v] });
      expect(result.decisions[0]!.reason, v).not.toMatch(/not_veteran|veteran_not_protected|protected_veteran/i);
    }
  });
});
