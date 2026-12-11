import { z } from "zod";

import { normalizeCompanyName } from "./company-name";
import { exportControlCategory } from "./export-control";

/**
 * Application channels that can carry their own answer for a fact. The one
 * channel, `handshake_internal`, is the candidate's alternate application
 * profile: it applies to Handshake-native applications (Quick Apply / Apply
 * inside Handshake) and to any application whose form asks for a transcript.
 * Everything else, including Handshake postings that redirect to an employer
 * site, uses the global answer.
 */
export const applicationChannelSchema = z.enum(["handshake_internal"]);

export const factScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("global") }),
  z.object({ kind: z.literal("application_channel"), channel: applicationChannelSchema }),
  z.object({ kind: z.literal("country"), code: z.string().trim().min(2).max(3).transform((value) => value.toUpperCase()) }),
  z.object({ kind: z.literal("location"), name: z.string().trim().min(2).max(120) }),
  // One employer, stored normalized (normalizeCompanyName); matched exactly, never fuzzily.
  z.object({
    kind: z.literal("company"),
    name: z.string().trim().min(1).max(120).transform(normalizeCompanyName).refine((value) => value.length > 0, "Company name is empty")
  })
]);

export const factSourceSchema = z.enum(["user", "verified_evidence"]);
export const factSensitivitySchema = z.enum(["standard", "sensitive", "protected"]);
export const factReusePolicySchema = z.enum(["auto", "confirm", "never"]);

export type FactScope = z.infer<typeof factScopeSchema>;
export type ApplicationChannel = z.infer<typeof applicationChannelSchema>;
export type FactSource = z.infer<typeof factSourceSchema>;
export type FactSensitivity = z.infer<typeof factSensitivitySchema>;
export type FactReusePolicy = z.infer<typeof factReusePolicySchema>;

type FactDefinition = {
  label: string;
  valueType: "boolean" | "date" | "text";
  valueSchema: z.ZodType<boolean | string>;
  allowedScopes: FactScope["kind"][];
  sensitivity: FactSensitivity;
  reusePolicy: FactReusePolicy;
  explicitUserSourceRequired: boolean;
};

export const selfIdentificationKeys = ["eeo_gender", "eeo_race_ethnicity", "eeo_veteran_status", "eeo_military_service", "eeo_disability_status", "eeo_sexual_orientation", "eeo_transgender"] as const;
export type SelfIdentificationKey = (typeof selfIdentificationKeys)[number];
/** Saved voluntary self-identification answers by key; only browser runs' EEO matching reads these. */
export type SelfIdentificationAnswers = Partial<Record<SelfIdentificationKey, string>>;
export const eeoGenderSchema = z.enum(["male", "female", "non_binary"]);
export const eeoRaceEthnicitySchema = z.enum([
  "hispanic_or_latino",
  "white",
  "black_or_african_american",
  "asian",
  "american_indian_or_alaska_native",
  "native_hawaiian_or_pacific_islander",
  "two_or_more_races"
]);
export const eeoVeteranStatusSchema = z.enum(["not_veteran", "veteran_not_protected", "protected_veteran"]);
// (Track 134) U.S. military service, counting the reserves and National Guard: never served; serving now; served before, not now.
export const eeoMilitaryServiceSchema = z.enum(["never_served", "serving_now", "served_before"]);
export const eeoDisabilityStatusSchema = z.enum(["no_disability", "has_disability"]);
export const eeoSexualOrientationSchema = z.enum(["heterosexual", "gay", "lesbian", "bisexual", "pansexual", "asexual", "queer"]);
export const eeoTransgenderSchema = z.enum(["transgender", "not_transgender"]);

/** (Track 111) A saved skill set: 1 to 60 items of 1 to 200 characters, joined by "; " (multi-select.ts MULTI_SELECT_JOIN). */
const skillSetValueSchema = z
  .string()
  .trim()
  .min(1)
  .max(2_000)
  .refine((value) => {
    const items = value.split(";").map((item) => item.trim());
    return items.length <= 60 && items.every((item) => item.length >= 1 && item.length <= 200);
  }, "A skill list names 1 to 60 items separated by \";\".");

/** (Track 141) The levels a saved highest_education_completed may hold. */
export const HIGHEST_EDUCATION_LEVELS = ["High School Diploma", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate"] as const;

const HIGHEST_EDUCATION_ASKED = /\bhighest (?:level of )?(?:education(?:al)?(?: level)?|degree(?: or diploma)?|diploma(?: or degree)?)\b/;
const EDUCATION_COMPLETED = /\b(?:completed|received|earned|attained|obtained|achieved)\b/;
const EDUCATION_NOT_YET = /\b(?:pursu\w*|in progress|working (?:towards?|on)|enrolled|currently (?:attending|studying)|will (?:have|be|hold|receive|complete|earn)|expect\w*|anticipat\w*|plan(?:ned)? to|upon|once you|by the (?:start|time)|at the (?:start|time) of|after (?:you )?graduat\w*)\b/;

/** The text the highest-education readers compare: NFKC, lower case, straight apostrophes, whitespace collapsed. */
function educationQuestionText(question: string): string {
  return question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim();
}

// (Track 205) The instruction a highest-education question may give a current student ("If currently enrolled, please select the
// highest degree received.", Cooper Standard 2026-12-08; the U.S. Census wording "If currently enrolled, mark the previous grade or
// highest degree received."): the label's own rule for answering, not a degree in progress.
const ENROLLED_HIGHEST_RECEIVED = /\bif (?:you are |you're )?(?:currently |presently |now )?(?:enrolled|attending|in school|a (?:current )?student)(?: in (?:school|college|a (?:college|university|degree program)))?,? (?:please )?(?:select|choose|mark|indicate|pick) (?:the |your )?(?:previous grade or )?highest (?:degree|diploma|level(?: of education)?)(?: or (?:diploma|degree))? (?:that )?(?:you have |you've )?(?:received|completed|earned|attained|obtained|awarded)\b[.!]?/;

/**
 * (Track 205) Whether a highest-education label tells a current student to select the highest degree (or diploma, or level)
 * received, completed, earned, attained, obtained, or awarded.
 */
export function highestEducationEnrolledInstruction(question: string): boolean {
  return ENROLLED_HIGHEST_RECEIVED.test(educationQuestionText(question));
}

/**
 * (Track 141) Whether a question asks for the highest level of education the candidate has completed or received
 * ("What is your highest level of education completed?", "What is the highest level of education you've received?"),
 * never a degree pursued, expected, or held at a later time.
 * (Track 205) A current-student instruction to select the highest degree received is removed before the in-progress check and counts as the completed sense.
 */
export function isHighestEducationCompletedQuestion(question: string): boolean {
  const text = educationQuestionText(question);
  if (text.length === 0 || text.length > 400) return false;
  const instructed = ENROLLED_HIGHEST_RECEIVED.test(text);
  const asked = instructed ? text.replace(new RegExp(ENROLLED_HIGHEST_RECEIVED.source, "g"), " ") : text;
  return HIGHEST_EDUCATION_ASKED.test(asked) && (instructed || EDUCATION_COMPLETED.test(asked)) && !EDUCATION_NOT_YET.test(asked);
}

export const factDefinitions = {
  willing_to_relocate: {
    label: "Willing to relocate",
    valueType: "boolean",
    valueSchema: z.boolean(),
    // Recorded per country (or a named place); global stays only so older rows still parse.
    allowedScopes: ["global", "country", "location"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  authorized_to_work: {
    label: "Authorized to work",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["country"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  requires_sponsorship: {
    label: "Requires employment sponsorship",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["country"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  available_start_date: {
    label: "Available start date",
    valueType: "date",
    valueSchema: z.iso.date(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  graduation_date: {
    label: "Graduation date",
    valueType: "date",
    valueSchema: z.iso.date(),
    allowedScopes: ["global", "application_channel"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  enrolled_full_time: {
    label: "Enrolled full-time",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  how_heard: {
    label: "How you heard about the job",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(120),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  previously_worked_here: {
    label: "Previously worked or interned at the company",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "company"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  age_18_or_older: {
    label: "18 or older",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  age_16_or_older: {
    label: "16 or older",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  pronouns: {
    label: "Pronouns",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(40),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  relatives_at_company: {
    label: "Relatives working at the company",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "company"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  available_end_date: {
    label: "Latest internship end date",
    valueType: "date",
    valueSchema: z.iso.date(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 83) Full-time (40 h/week) work availability; answers a dated question only inside the saved start..end window.
  available_full_time: {
    label: "Available to work full-time (40 h/week) for the saved internship window",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  work_arrangement: {
    label: "Open to on-site and hybrid work",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // Willingness only; never the criminal_conviction fact or the attestation setting's background-check authorization.
  willing_background_check: {
    label: "Willing to undergo a background check",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // A separate key from willing_to_relocate, which does not say who pays for the move.
  willing_to_relocate_at_own_expense: {
    label: "Willing to relocate at own expense",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "country", "location"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // Built from candidate_coursework at resolve time (pnpm profile:coursework); never stored as a fact.
  relevant_coursework: {
    label: "Relevant coursework",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(10_000),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 111) Skill sets: written only from the candidate's own answer to a
  // check-all-that-apply question or by pnpm profile:facts; never from the
  // resume, a model, or an inference. Items are joined by "; ".
  programming_languages: {
    label: "Programming languages you have used",
    valueType: "text",
    valueSchema: skillSetValueSchema,
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  ml_frameworks: {
    label: "ML and AI frameworks you have used",
    valueType: "text",
    valueSchema: skillSetValueSchema,
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_gender: {
    label: "Gender (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoGenderSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_race_ethnicity: {
    label: "Race or ethnicity (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoRaceEthnicitySchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_veteran_status: {
    label: "Veteran status (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoVeteranStatusSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_military_service: {
    label: "U.S. military service, counting the reserves and National Guard (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoMilitaryServiceSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_disability_status: {
    label: "Disability status (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoDisabilityStatusSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_sexual_orientation: {
    label: "Sexual orientation (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoSexualOrientationSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  eeo_transgender: {
    label: "Transgender identity (voluntary self-identification)",
    valueType: "text",
    valueSchema: eeoTransgenderSchema,
    allowedScopes: ["global"],
    sensitivity: "protected",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // The candidate's standard legal and background answers (pnpm profile:facts, 2026-11-20).
  us_citizen: {
    label: "U.S. citizen",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  us_person_export_controls: {
    label: "U.S. person status (export controls)",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(200).refine((value) => exportControlCategory(value) !== null, "Not a recognized export-control status"),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  security_clearance_eligible: {
    label: "Eligible for a security clearance",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  holds_security_clearance: {
    label: "Holds an active security clearance",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  criminal_conviction: {
    label: "Criminal conviction",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  government_debarment_or_exclusion: {
    label: "Government debarment or exclusion",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_compete: {
    label: "Subject to a non-compete agreement",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_solicitation: {
    label: "Subject to a non-solicitation agreement",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_solicitation_ends: {
    label: "Non-solicitation agreement end date",
    valueType: "date",
    valueSchema: z.iso.date(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_solicitation_explanation: {
    label: "Non-solicitation agreement explanation",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(2_000),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_compete_or_non_solicitation: {
    label: "Subject to a non-compete or non-solicitation agreement",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  non_solicitation_restricts_this_job: {
    label: "Non-solicitation agreement restricts the role",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  conflict_of_interest: {
    label: "Conflict of interest",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  relative_government_official: {
    // (Track 169) Narrowed on 2026-12-05: a relative employed by a government body as a non-official is relative_government_employee.
    label: "Relative who is a government official in the narrow sense: an elected, appointed, or senior office holder, a politically exposed person, a foreign (non-U.S.) official, an employee of a state-owned or government-owned company, or an official with authority over the employer's business",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  immediate_family_health_care_professional: {
    label: "Immediate family member who is a health care professional",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // Scoped to one named place only; a San Francisco answer never answers another city.
  lives_within_50_miles: {
    label: "Lives within 50 miles",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["location"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 83) The county of the current address; county lists match it exactly once (with the profile's state when listed).
  county: {
    label: "County of the current address",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(80),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // A rule, not a value: the posting's stated pay as an hourly figure (standard-answers.ts).
  salary_expectation_rule: {
    label: "Salary expectation rule",
    valueType: "text",
    valueSchema: z.enum(["posting_pay_hourly"]),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  concerns_working_on_dod_projects: {
    label: "Concerns about working on Department of Defense projects",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // Built from the saved answers above at resolve time (standard-answers.ts); never stored as facts.
  us_person: {
    label: "U.S. person (ITAR/EAR)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  us_citizen_or_national: {
    label: "U.S. citizen or national",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  us_citizen_or_permanent_resident: {
    label: "U.S. citizen or permanent resident",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  f1_optional_practical_training: {
    label: "On or eligible for F-1 Optional Practical Training (OPT)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  unrestricted_us_work_authorization: {
    label: "Unrestricted right to work in the United States",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 79) Canonical test scores, saved only from the candidate's own answer (pnpm profile:answers --promote).
  sat_score: {
    label: "SAT total score",
    valueType: "text",
    valueSchema: z.string().trim().regex(/^\d{3,4}$/).refine((value) => Number(value) >= 400 && Number(value) <= 1600, "An SAT total score is 400 to 1600"),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  act_score: {
    label: "ACT composite score",
    valueType: "text",
    valueSchema: z.string().trim().regex(/^\d{1,2}$/).refine((value) => Number(value) >= 1 && Number(value) <= 36, "An ACT composite score is 1 to 36"),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 83) Whether the candidate took the ACT; a saved No picks a list's one "did not take" option, never a score.
  act_taken: {
    label: "Took the ACT",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 87) How many internships the candidate completed before; a "how many" list takes the one option holding it, and a
  // "have you completed at least one previous internship?" question reads Yes or No from it (fact-options.ts).
  prior_internships_count: {
    label: "Number of internships completed before",
    valueType: "text",
    valueSchema: z.string().trim().regex(/^\d{1,2}$/),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 87) Whether the candidate has outstanding offers or offer deadlines; a question also asking to name them takes only a saved No.
  has_outstanding_offers: {
    label: "Has outstanding offers or deadlines",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 141) The highest level of education completed, saved only from the candidate's own answer (pnpm profile:answers
  // --promote); a list takes its one option naming it only while the run's graduation date is ahead (fact-options.ts).
  highest_education_completed: {
    label: "Highest level of education completed",
    valueType: "text",
    valueSchema: z.enum(HIGHEST_EDUCATION_LEVELS),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 162) The candidate's 2026-12-05 statement: never served in the military, never held a government job, never referred to a job,
  // never held or been denied a clearance, and consent to AI screening and AI interview recording. Saved only with pnpm profile:facts.
  government_employment_ever: {
    label: "Ever held a civilian government job or public office (any level), not counting military service or work for a government contractor",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  military_service_ever: {
    label: "Ever served in any armed forces (U.S. or another country), counting the reserves and National Guard",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 162) Never stored: built at resolve time from government_employment_ever and military_service_ever.
  government_or_military_service_ever: {
    label: "Ever employed by a government, counting military service (built from the saved government employment and military service answers)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  security_clearance_ever_held: {
    label: "Ever held a security clearance (any level, active or not)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  security_clearance_ever_denied_or_revoked: {
    label: "Ever had a security clearance or access denied, suspended, or revoked",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 162) A Yes must name the company (company scope); a global No answers every application.
  referred_to_job: {
    label: "Referred to the job by anyone (an employee, a referral program, a recruiter, or an agency)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "company"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  ai_screening_consent: {
    label: "Consents to AI screening or AI-assisted review of applications",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  ai_interview_recording_consent: {
    label: "Consents to interviews being recorded or transcribed, including by AI notetakers",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 165) The candidate's 2026-12-05 statements: "I have not worked at a government-owned company" and "my work history is complete".
  // Saved only with pnpm profile:facts.
  government_owned_company_employment_ever: {
    label: "Ever employed by a government-owned or state-owned company or entity (any country)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 165) Never stored: built at resolve time.
  government_service_or_owned_entity_ever: {
    label: "Ever employed by a government or a government-owned or state-owned company, counting military service (built from the saved government employment, military service, and government-owned company answers)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  work_history_complete: {
    label: "The saved work history (experience entries added to work history) lists every job and internship the candidate has held",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 165) Never stored: built at resolve time from the saved work history once it is saved as complete.
  currently_employed: {
    label: "Currently employed (built from the saved complete work history)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The candidate, 2026-12-05: "lmaooo say yes then for [current venture]" / "for employment if that was the standard".
  // Saved only with pnpm profile:facts; answers current employment only while one approved current experience entry names it.
  current_employer: {
    label: "Current employer: which approved current experience entry the candidate counts as current employment (the candidate's statement)",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(160),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The candidate, 2026-12-05: "dont' put co-founder" / "put what I put in my resume" / "as the title". Never stored.
  current_job_title: {
    label: "Current job title (built from the role on the approved current experience entry naming the saved current employer)",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(160),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The candidate, 2026-12-05: "For 2027 summer, if I am turning in my resume that says graduation date 2028, then yes." Never stored.
  term_class_standing: {
    label: "Class standing at the start of a summer internship (built from the application's graduation date and the posting's stated summer term)",
    valueType: "text",
    valueSchema: z.enum(["Sophomore", "Junior", "Senior"]),
    allowedScopes: ["global", "application_channel"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The same 2026-12-05 decision, for Yes/No wordings. Never stored.
  term_class_standing_matches: {
    label: "Whether a stated class standing holds at the start of a summer internship (built from the application's graduation date and the posting's stated summer term)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "application_channel"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 208) Yes only from the application's graduation date inside the posting's stated window, by month. Never stored.
  graduation_in_posting_window: {
    label: "Expected to graduate within the graduation window a posting states (built from the application's graduation date and the posting's stated window, by month)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "application_channel"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 208) Yes only from saved availability dates covering the posting's stated internship dates and length. Never stored.
  available_for_posting_dates: {
    label: "Available for the whole internship a posting states (built from the saved availability dates and the posting's stated internship dates)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The candidate, 2026-12-05: "no relationships with any company, [current venture] answer is no". Saved only with pnpm profile:facts.
  relationships_with_employer: {
    label: "Has an active or potential business, client, investor, vendor, or other relationship with the company applied to (a Yes names the company)",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global", "company"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The same 2026-12-05 words: the candidate's current venture does not continue during the internship. Saved only with pnpm profile:facts.
  outside_activities_during_employment: {
    label: "Will be engaged in outside business activities or other employment while employed by the company applied to, including during an internship",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  // (Track 169) The candidate, 2026-12-05: a parent works in a U.S. public school as a non-official employee. Stores only the boolean.
  relative_government_employee: {
    label: "An immediate family member is employed by a U.S. federal, state, or local government body or public institution (such as a public school), not as an elected, appointed, or senior official",
    valueType: "boolean",
    valueSchema: z.boolean(),
    allowedScopes: ["global"],
    sensitivity: "sensitive",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  },
  salary_expectation: {
    label: "Salary expectation",
    valueType: "text",
    valueSchema: z.string().trim().min(1).max(200),
    allowedScopes: ["global"],
    sensitivity: "standard",
    reusePolicy: "auto",
    explicitUserSourceRequired: true
  }
} satisfies Record<string, FactDefinition>;

export const candidateFactKeySchema = z.enum([
  "willing_to_relocate",
  "authorized_to_work",
  "requires_sponsorship",
  "available_start_date",
  "graduation_date",
  "enrolled_full_time",
  "how_heard",
  "previously_worked_here",
  "age_18_or_older",
  "age_16_or_older",
  "pronouns",
  "relatives_at_company",
  "available_end_date",
  "available_full_time",
  "work_arrangement",
  "willing_background_check",
  "willing_to_relocate_at_own_expense",
  "relevant_coursework",
  "programming_languages",
  "ml_frameworks",
  "eeo_gender",
  "eeo_race_ethnicity",
  "eeo_veteran_status",
  "eeo_military_service",
  "eeo_disability_status",
  "eeo_sexual_orientation",
  "eeo_transgender",
  "us_citizen",
  "us_person_export_controls",
  "security_clearance_eligible",
  "holds_security_clearance",
  "criminal_conviction",
  "government_debarment_or_exclusion",
  "non_compete",
  "non_solicitation",
  "non_solicitation_ends",
  "non_solicitation_explanation",
  "non_compete_or_non_solicitation",
  "non_solicitation_restricts_this_job",
  "conflict_of_interest",
  "relative_government_official",
  "immediate_family_health_care_professional",
  "lives_within_50_miles",
  "county",
  "salary_expectation_rule",
  "concerns_working_on_dod_projects",
  "us_person",
  "us_citizen_or_national",
  "us_citizen_or_permanent_resident",
  "f1_optional_practical_training",
  "unrestricted_us_work_authorization",
  "salary_expectation",
  "sat_score",
  "act_score",
  "act_taken",
  "prior_internships_count",
  "has_outstanding_offers",
  "highest_education_completed",
  "government_employment_ever",
  "military_service_ever",
  "government_or_military_service_ever",
  "security_clearance_ever_held",
  "security_clearance_ever_denied_or_revoked",
  "referred_to_job",
  "ai_screening_consent",
  "ai_interview_recording_consent",
  "government_owned_company_employment_ever",
  "government_service_or_owned_entity_ever",
  "work_history_complete",
  "currently_employed",
  // (Track 169)
  "current_employer",
  "current_job_title",
  "term_class_standing",
  "term_class_standing_matches",
  // (Track 208)
  "graduation_in_posting_window",
  "available_for_posting_dates",
  "relationships_with_employer",
  "outside_activities_during_employment",
  "relative_government_employee"
]);

export type CandidateFactKey = z.infer<typeof candidateFactKeySchema>;
export type CandidateFactValue = boolean | string;

export const factSourceDetailSchema = z.object({
  kind: z.enum(["profile", "remembered_answer", "verified_evidence"]),
  question: z.string().trim().min(1).max(1_000).optional(),
  evidenceId: z.string().min(1).optional()
});

export const candidateFactSchema = z.object({
  id: z.string().min(1),
  candidateId: z.string().min(1),
  key: candidateFactKeySchema,
  scope: factScopeSchema,
  value: z.union([z.boolean(), z.string()]),
  valueType: z.enum(["boolean", "date", "text"]),
  source: factSourceSchema,
  sourceDetail: factSourceDetailSchema,
  confidence: z.number().min(0).max(1),
  sensitivity: factSensitivitySchema,
  reusePolicy: factReusePolicySchema,
  rememberedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  supersededAt: z.iso.datetime().nullable(),
  supersededById: z.string().nullable(),
  revokedAt: z.iso.datetime().nullable()
}).superRefine((fact, context) => {
  const definition = factDefinitions[fact.key];
  const valueResult = definition.valueSchema.safeParse(fact.value);
  if (!valueResult.success) {
    context.addIssue({ code: "custom", path: ["value"], message: `Invalid value for ${fact.key}` });
  }
  if (fact.valueType !== definition.valueType) {
    context.addIssue({ code: "custom", path: ["valueType"], message: `Expected ${definition.valueType}` });
  }
  if (!(definition.allowedScopes as FactScope["kind"][]).includes(fact.scope.kind)) {
    context.addIssue({ code: "custom", path: ["scope"], message: `Scope ${fact.scope.kind} is not allowed for ${fact.key}` });
  }
  if (definition.explicitUserSourceRequired && fact.source !== "user") {
    context.addIssue({ code: "custom", path: ["source"], message: `${fact.key} requires an explicit user source` });
  }
  if ((fact.key === "previously_worked_here" || fact.key === "relatives_at_company" || fact.key === "referred_to_job" || fact.key === "relationships_with_employer") && fact.value === true && fact.scope.kind !== "company") {
    context.addIssue({ code: "custom", path: ["value"], message: `A Yes for ${fact.key} must name the company (company scope).` });
  }
});

export type CandidateFact = z.infer<typeof candidateFactSchema>;

/** (Track 162) The two saved AI consent facts (the candidate's decision, 2026-12-05); the standing consent settings never stand in for them. */
export const AI_CONSENT_FACT_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>(["ai_screening_consent", "ai_interview_recording_consent"]);

/** (Track 162) True for ai_screening_consent and ai_interview_recording_consent. */
export function isAiConsentFactKey(key: string): key is "ai_screening_consent" | "ai_interview_recording_consent" {
  return key === "ai_screening_consent" || key === "ai_interview_recording_consent";
}

export function scopeKey(scope: FactScope): string {
  if (scope.kind === "global") return "global";
  if (scope.kind === "country") return `country:${scope.code.toUpperCase()}`;
  if (scope.kind === "application_channel") return `channel:${scope.channel}`;
  if (scope.kind === "company") return `company:${normalizeCompanyName(scope.name)}`;
  return `location:${scope.name.trim().toLocaleLowerCase("en-US")}`;
}

/** The channel a posting's application type belongs to, if any. */
export function applicationChannelFor(applicationType: string | null | undefined): ApplicationChannel | null {
  return applicationType === "HANDSHAKE_INTERNAL" ? "handshake_internal" : null;
}

/** True when a fact key may carry a channel-specific answer. */
export function allowsChannelScope(key: CandidateFactKey): boolean {
  return (factDefinitions[key].allowedScopes as FactScope["kind"][]).includes("application_channel");
}

export function parseFactAnswer(key: CandidateFactKey, input: string): CandidateFactValue {
  const definition = factDefinitions[key];
  const trimmed = input.trim();
  const candidateValue = definition.valueType === "boolean"
    ? parseBooleanAnswer(trimmed)
    : trimmed;
  return definition.valueSchema.parse(candidateValue);
}

function parseBooleanAnswer(input: string): boolean {
  const normalized = input.toLocaleLowerCase("en-US");
  if (["yes", "y", "true"].includes(normalized)) return true;
  if (["no", "n", "false"].includes(normalized)) return false;
  throw new Error("Answer with yes or no.");
}

export function formatFactValue(value: CandidateFactValue): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

/**
 * (Track 79) Keys a saved question-memory answer may be promoted to (pnpm profile:answers --promote); (Track 141) also
 * highest_education_completed.
 */
export const PROMOTABLE_FACT_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>(["sat_score", "act_score", "highest_education_completed"]);

const PROMOTABLE_SCORE = /^\s*(\d{1,4})\s*(?:\((sat|act)\))?\s*$/i;

/**
 * (Track 79) The canonical fact value a saved question-memory answer gives a promotable key, or why it does not:
 * "1234" or "1234 (SAT)" for sat_score, "30" or "30 (ACT)" for act_score. A tag must name the key's test; without one
 * the saved question must name only that test. The value must pass the key's schema. (Track 141) highest_education_completed
 * takes an answer naming one of HIGHEST_EDUCATION_LEVELS exactly, only when its question asks for the highest level of
 * education completed or received. Reasons never contain the value.
 */
export function promotableFactValue(key: CandidateFactKey, question: string, answer: string): { value: string } | { reason: string } {
  if (!PROMOTABLE_FACT_KEYS.has(key)) return { reason: `${key} is not a key a saved answer can be promoted to.` };
  if (key === "highest_education_completed") {
    if (!isHighestEducationCompletedQuestion(question)) return { reason: "The saved answer's question does not ask for the highest level of education completed or received." };
    const wanted = answer.normalize("NFKC").replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim().replace(/\.$/, "").toLocaleLowerCase("en-US");
    const level = HIGHEST_EDUCATION_LEVELS.find((entry) => entry.toLocaleLowerCase("en-US") === wanted);
    return level ? { value: level } : { reason: "The saved answer is not one of the education levels this fact records." };
  }
  const test = key === "sat_score" ? "sat" : "act";
  const other = test === "sat" ? "act" : "sat";
  const match = PROMOTABLE_SCORE.exec(answer);
  if (!match) return { reason: "The saved answer is not a single score." };
  const tag = match[2]?.toLocaleLowerCase("en-US");
  if (tag && tag !== test) return { reason: `The saved answer is tagged as another test, not ${test.toUpperCase()}.` };
  if (!tag) {
    const asked = question.toLocaleLowerCase("en-US");
    if (!new RegExp(`\\b${test}\\b`).test(asked) || new RegExp(`\\b${other}\\b`).test(asked)) {
      return { reason: `The saved answer has no test tag, and its question does not name only the ${test.toUpperCase()}.` };
    }
  }
  const parsed = factDefinitions[key].valueSchema.safeParse(match[1]);
  if (!parsed.success) return { reason: `The saved answer is not a valid ${factDefinitions[key].label}.` };
  return { value: String(parsed.data) };
}
