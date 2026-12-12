import { z } from "zod";

import type { BrowserFieldKind } from "./browser";
import type { CandidateFactKey } from "./candidate-facts";
import { isDeclineOption } from "./decline-option";
import {
  exportControlCategoriesOf,
  exportControlCategory,
  matchExportControlOption,
  usCitizenOption,
  usPersonOption,
  type ExportControlCategory
} from "./export-control";
import { compensationPeriodSchema } from "./job-posting";
import { relativeGovernmentYesOption } from "./relative-government";
import { termStandingOption } from "./term-standing";

/**
 * The candidate's standard legal and background answers (2026-11-20): the
 * fact keys, the file `pnpm profile:facts --set-file` accepts for them, how a
 * saved Yes/No or status picks an offered option, the non-solicitation end
 * date, and the salary rule (the posting's own stated pay, as an hourly
 * figure). Statements of fact come only from the candidate's saved answers;
 * nothing here infers one.
 */

/** Stored keys, then the keys built at resolve time from them (DERIVED_STANDARD_KEYS). */
export const STANDARD_ANSWER_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>([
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
  "salary_expectation_rule",
  "concerns_working_on_dod_projects",
  "us_person",
  "us_citizen_or_national",
  "us_citizen_or_permanent_resident",
  "f1_optional_practical_training",
  "unrestricted_us_work_authorization",
  "salary_expectation",
  // (Track 162) The candidate's 2026-12-05 history and AI consent answers, saved only with pnpm profile:facts.
  "government_employment_ever",
  "military_service_ever",
  "government_or_military_service_ever",
  "security_clearance_ever_held",
  "security_clearance_ever_denied_or_revoked",
  "ai_screening_consent",
  "ai_interview_recording_consent",
  // (Track 165) The candidate's 2026-12-05 answers, saved only with pnpm profile:facts, and the two answers built from them.
  "government_owned_company_employment_ever",
  "government_service_or_owned_entity_ever",
  "work_history_complete",
  "currently_employed",
  // (Track 169) The candidate's 2026-12-05 answers, saved only with pnpm profile:facts, and the answers built at resolve time.
  "current_employer",
  "current_job_title",
  "term_class_standing",
  "term_class_standing_matches",
  "relationships_with_employer",
  "outside_activities_during_employment",
  "relative_government_employee",
  // (Track 208) Built at resolve time from saved facts and the posting's stated dates.
  "graduation_in_posting_window",
  "available_for_posting_dates"
]);

/** Built from other saved answers at resolve time and never stored as facts. */
export const DERIVED_STANDARD_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>([
  "us_person",
  "us_citizen_or_national",
  "us_citizen_or_permanent_resident",
  "f1_optional_practical_training",
  "unrestricted_us_work_authorization",
  "salary_expectation",
  "government_or_military_service_ever",
  "government_service_or_owned_entity_ever",
  "currently_employed",
  // (Track 169)
  "current_job_title",
  "term_class_standing",
  "term_class_standing_matches",
  // (Track 208)
  "graduation_in_posting_window",
  "available_for_posting_dates"
]);

export function isStandardAnswerKey(key: string): boolean {
  return (STANDARD_ANSWER_KEYS as ReadonlySet<string>).has(key);
}

/** The one place the "lives within 50 miles" answer is saved for. */
export const SAN_FRANCISCO = "San Francisco";

/** A posting's stated pay, as the salary rule reads it (job_compensation). */
export const postingPaySchema = z.object({
  minimum: z.number().nonnegative().nullable(),
  maximum: z.number().nonnegative().nullable(),
  currency: z.string().length(3),
  period: compensationPeriodSchema
});

export type PostingPay = z.infer<typeof postingPaySchema>;

/**
 * The standard answers file. Unknown keys fail (key names only are printed);
 * `salary_expectation` only opts into the coded salary rule, and its contents
 * are never stored or printed.
 */
export const standardAnswersFileSchema = z.object({
  source: z.string().trim().max(500).optional(),
  us_citizen: z.boolean(),
  us_person_export_controls: z.string().trim().min(1).max(200)
    .refine((value) => exportControlCategory(value) !== null, "Not a recognized export-control status"),
  security_clearance_eligible: z.boolean(),
  holds_security_clearance: z.boolean(),
  criminal_conviction: z.boolean(),
  government_debarment_or_exclusion: z.boolean(),
  non_compete: z.boolean(),
  non_solicitation: z.object({
    answer: z.boolean(),
    explanation: z.string().trim().max(2_000),
    ends: z.iso.date(),
    name_former_employer: z.literal(false),
    combined_non_compete_or_non_solicit_question: z.boolean(),
    agreement_restricts_this_job: z.boolean(),
    confirmed: z.string().trim().min(1).max(500)
  }).strict().superRefine((value, context) => {
    if (value.answer && value.explanation.length === 0) {
      context.addIssue({ code: "custom", path: ["explanation"], message: "A Yes needs an explanation." });
    }
  }),
  conflict_of_interest: z.boolean(),
  relative_government_official: z.boolean(),
  immediate_family_health_care_professional: z.boolean(),
  lives_within_50_miles_of_san_francisco: z.boolean(),
  salary_expectation: z.union([z.string().trim().min(1).max(2_000), z.record(z.string(), z.unknown())]),
  preferred_first_name: z.string().trim().min(1).max(80),
  concerns_working_on_dod_projects: z.boolean()
}).strict();

export type StandardAnswersFile = z.infer<typeof standardAnswersFileSchema>;

const optionKey = (option: string) => option.normalize("NFKD").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();

/**
 * The option a saved Yes or No picks: the one option that is exactly "Yes"
 * (or "No"), else the one that starts with the word ("Yes, I am …").
 * "None of the above" and "Not …" are never a No. Null when none or several.
 */
export function booleanOption(value: boolean, options: readonly string[]): string | null {
  const word = value ? "yes" : "no";
  const exact = options.filter((option) => new RegExp(`^${word}[.!]?$`).test(optionKey(option)));
  if (exact.length === 1) return exact[0]!;
  const prefixed = options.filter((option) => new RegExp(`^${word}\\b`).test(optionKey(option)));
  return prefixed.length === 1 ? prefixed[0]! : null;
}

/**
 * The option a saved standard answer picks, or null (the field then pauses without echoing the value). A saved Yes or
 * No never picks a decline option ("Prefer not to say", "Decline to answer"; isDeclineOption).
 */
export function standardAnswerOption(key: string, value: boolean | string, given: readonly string[]): string | null {
  if (!isStandardAnswerKey(key)) return null;
  if (key === "us_person_export_controls" && typeof value === "string") return matchExportControlOption(value, given) ?? usPersonOption(value, given);
  if (key === "term_class_standing" && typeof value === "string") return termStandingOption(value, given);
  if (typeof value === "boolean") {
    const options = given.filter((option) => !isDeclineOption(option));
    const option = booleanOption(value, options);
    if (option) return option;
    if (key === "relative_government_employee" && value) return relativeGovernmentYesOption(options);
    if (key === "us_citizen" && value) return usCitizenOption(options);
    if (key === "holds_security_clearance" && !value) return clearanceNoneOption(options);
    if (key === "security_clearance_ever_held" && !value) return clearanceNeverHeldOption(options);
    if (key === "currently_employed" && !value) return notCurrentlyEmployedOption(options);
  }
  return null;
}

const NOT_EMPLOYED_OPTION = /^(?:not (?:currently |presently )?employed|(?:i am |i'm )?(?:currently )?unemployed|i am not (?:currently |presently )?employed)[.!]?$/i;

/** (Track 165) For a saved-history No to current employment, the one option that says only "not employed" ("Not currently employed"). Null when none or several. */
function notCurrentlyEmployedOption(options: readonly string[]): string | null {
  const hits = options.filter((option) => NOT_EMPLOYED_OPTION.test(optionKey(option)));
  return hits.length === 1 ? hits[0]! : null;
}

const CLEARANCE_LEVEL = /\b(?:secret|top secret|ts\/sci|ts|sci|public trust|confidential|doe|"?[lq]"?|yankee white)\b/i;
const CLEARANCE_NONE = /^(?:none(?: of the above)?|n\/?a|not applicable|no(?: active)? (?:security )?clearance|none\s*\/\s*not required)\b/i;
const CLEARANCE_NONE_QUALIFIED = /\b(?:never|expired|previous\w*|inactive|lapsed|former|disclose|prefer)\b/i;

/**
 * (Track 83) For a saved No to holding a clearance, on a list naming clearance levels ("Secret", "TS/SCI", "Public
 * Trust"): the one plain none option ("None of the Above", "None/Not Required"). Options saying more than "none"
 * (never held, expired, inactive, prefer not to disclose) never count. Null when the list names no level, or when
 * there is not exactly one plain none option.
 */
function clearanceNoneOption(options: readonly string[]): string | null {
  if (!options.some((option) => CLEARANCE_LEVEL.test(optionKey(option)))) return null;
  const hits = options.filter((option) => CLEARANCE_NONE.test(optionKey(option)) && !CLEARANCE_NONE_QUALIFIED.test(optionKey(option)));
  return hits.length === 1 ? hits[0]! : null;
}

// (Track 177) "inactive" ("No, Currently Inactive (less than 24 months)") is a clearance-history option too.
const CLEARANCE_HISTORY_OPTION = /\b(?:previously held|expired|inactive)\b/i;
// (Track 177) "Never have held a Security Clearance" reads as never held.
const CLEARANCE_NEVER_HELD = /\bnever (?:have |has )?(?:held|had|been granted|obtained)\b/i;
const CLEARANCE_NEVER_HELD_QUALIFIED = /\b(?:disclose|prefer|but|except|however)\b/i;

/**
 * (Track 162) For a saved No to ever holding a clearance, on a list naming clearance levels or past clearances
 * ("Previously held Secret", "Expired"): the one never-held option ("Never held a clearance"), else the one plain none
 * option (clearanceNoneOption). Never-held options that say more (prefer not to disclose, but, except) never count.
 * Null when the list names no level or past clearance, or when several never-held options remain.
 */
function clearanceNeverHeldOption(options: readonly string[]): string | null {
  if (!options.some((option) => CLEARANCE_LEVEL.test(optionKey(option)) || CLEARANCE_HISTORY_OPTION.test(optionKey(option)))) return null;
  const hits = options.filter((option) => CLEARANCE_NEVER_HELD.test(optionKey(option)) && !CLEARANCE_NEVER_HELD_QUALIFIED.test(optionKey(option)));
  if (hits.length === 1) return hits[0]!;
  return hits.length === 0 ? clearanceNoneOption(options) : null;
}

/** (Track 177) For a saved No to holding a clearance together with a saved No to ever holding one: the one never-held option (clearanceNeverHeldOption). */
export function neverHeldClearanceOption(options: readonly string[]): string | null {
  return clearanceNeverHeldOption(options);
}

/** (Track 177) Several No options that differ on clearance history ("No, Currently Inactive …", "No, Never have held …"): a saved No to holding a clearance alone does not settle them. */
export function clearanceNoOptionsDifferOnHistory(options: readonly string[]): boolean {
  const no = options.filter((option) => /^no\b/.test(optionKey(option)));
  return no.length >= 2 && no.some((option) => CLEARANCE_HISTORY_OPTION.test(optionKey(option)) || CLEARANCE_NEVER_HELD.test(optionKey(option)));
}

/** (Track 149) A clearance-level list a saved No to holding a clearance picks nothing from: it names a level and has no single plain none option. */
export function clearanceListWithoutPlainNone(options: readonly string[]): boolean {
  return options.some((option) => CLEARANCE_LEVEL.test(optionKey(option))) && clearanceNoneOption(options) === null;
}

// (Track 89) "Are you one of the following: a U.S. citizen, a U.S. national, …?"
// (Track 79) A question that requires or asks U.S.-person status ("applicant must be a U.S. citizen, lawful permanent resident …", "are you a U.S. person?", "comply with ITAR"; Track 83: "U.S. person status (including …").
const US_PERSON_ASKED = /\bmust (?:either )?be (?:a )?["“]?u\.?s\.? (?:person|citizen)|\bare you a ["“]?u\.?s\.? person\b|\b(?:applicant|candidate|you) must be a u\.?s\.? citizen\b|\bu\.?s\.? person\b.{0,80}\b(?:includ\w*|defined)\b|\bcomply with itar\b|\bare you (?:one|any) of the following\s*:?\s*(?:an? )?u\.?s\.? citizen\b/;
// (Track 177) "Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual …, or eligible to obtain …?": a question listing the U.S.-person categories it accepts.
const US_PERSON_LISTED = /\bare you (?:a |an )?["“]?u\.?s\.? citizen\b,?\s+(?:or\s+)?(?:an?\s+)?(?:lawful(?:ly admitted)?\s+)?(?:u\.?s\.?\s+)?permanent resident\b/;
// (Track 177) A question that ends asking whether the candidate will need an export license ("… Will you need an export license to access …?").
const LICENSE_ASKED = /\b(?:will|would|do|does)\s+you\s+(?:need|require)\s+(?:an?\s+)?(?:u\.?s\.?\s+)?(?:government\s+)?(?:export\s+)?licen[cs]e\b[^?]*\?\s*$/;
// (Track 177) The question says the categories it lists may access the controlled data without a license.
const LICENSE_EXEMPT = /\bif you (?:fall (?:into|under|within)|belong to|are in|meet) (?:one|any) of\b[^.?]{0,160}\bwithout (?:an? )?(?:u\.?s\.? )?(?:export )?licen[cs]e\b/;
// (Track 177) Words a license question may add that a saved status never settles.
const LICENSE_UNSETTLED = /\b(?:non-?u\.?s\b|foreign (?:person|national)s?\b|cuba\b|iran\b|north korea\b|syria\b|sudan\b|crimea\b|sanction\w*|dual citizen\w*)/;
// Words that ask something the saved status does not settle: a non-U.S. person, sanctioned countries, a needed license, dual citizenship.
const US_PERSON_NOT_SETTLED = /\b(?:not a|non-?u\.?s\.?|foreign (?:person|national)|cuba|iran|north korea|syria|sudan|crimea|sanction\w*|license (?:is )?required|require (?:an )?(?:export )?license|dual citizen\w*)\b/;
// (Track 152) A question asking whether the candidate is willing to provide information for, or take part in, export-control screening: never answered from the saved status.
const SCREENING_WILLINGNESS = /\b(?:willing|agree|consent)\b[^?.]{0,40}?\b(?:provide|submit|share|disclose|supply|furnish|participate|undergo|complete|cooperate)\b/;
const QUALIFIED = /\b(?:but|however|although|though|until|unless|except|not)\b/;
// (Track 79, round 2) A question requiring U.S. citizenship ("applicant must be a U.S. citizen …"), and words that exclude a category it names ("permanent residents are not eligible").
const US_CITIZEN_REQUIRED = /\bmust (?:either )?be (?:a )?["“]?u\.?s\.? citizen|\b(?:applicant|candidate|you) must be a u\.?s\.? citizen\b/;
const CATEGORY_EXCLUDED = /\b(?:not eligible|ineligible|exclud\w*|except)\b/;
const US_PERSON_CATEGORIES: ReadonlySet<ExportControlCategory> = new Set<ExportControlCategory>([
  "citizen_or_national",
  "permanent_resident",
  "refugee",
  "asylee",
  "protected_individual"
]);

// (Track 238) Workday export-control list ("As of this date, are you one of the following? ... 1) ... ii) ... iii) ... iv) ...")
// with "Yes, I belong to one of the above groups." / "No, I do not belong to any of the above groups.".
const ABOVE_GROUPS_PROMPT = /\b(?:are you (?:currently |presently )?(?:one|any|a member) of the following|do you belong to (?:one|any) of the following)\b/;
const ABOVE_GROUPS_YES = /^yes,\s*i\s+(?:belong to|am in|fall (?:into|under|within)|meet)\s+(?:one|any)\s+of\s+the\s+(?:above|listed|following)\s+(?:groups?|categories)[.!]?$/;
const ABOVE_GROUPS_NO = /^no(?:,\s*i\s+(?:(?:do not|don't)\s+(?:belong to|fall (?:into|under|within)|meet)|am not in)\s+(?:any|one)\s+of\s+the\s+(?:above|listed|following)\s+(?:groups?|categories))?[.!]?$/;
const ABOVE_GROUPS_PLACEHOLDER = /^(?:select(?: one)?|please select(?: one)?|choose(?: one)?)\b|^-+$/;
const US_PERSON_CONTRAST = /["“”]?u\.?s\.?\s*persons?["“”]?\s*(?:\([^)]*\)\s*)?(?:are|is)\s+not\s+(?:considered\s+)?["“”]?foreign\s+persons?["“”]?/;
const ABOVE_GROUPS_NEVER = /\b(?:not a (?:u\.?s\.?|united states) (?:person|citizen)|non-?u\.?s\.?|cuba|iran|north korea|syria|sudan|crimea|sanction\w*|dual citizen\w*)\b/;
const LICENSE_NEEDED_PREAMBLE = /\b(?:do|will|would)\s+you\s+(?:need|require)\s+(?:an?\s+)?(?:export\s+(?:control\s+)?)?licen[cs]e\b|\blicense (?:is )?required\b/;
const FOREIGN_PERSON_RULE_IN_PREAMBLE = /\bforeign national\b|\bforeign persons?\b\s+(?:must|needs?|requires?)\b/;

/** (Track 238) Split Workday glued list markers without breaking parenthesized words such as "(Hawaii)" or "(Hawaii) Is". */
function splitGluedListMarkers(text: string): string {
  return text
    .replace(/\)([A-Za-z0-9])/g, ") $1")
    .replace(/(?<!\([A-Za-z]+)([a-z])((?:ii|iii|iv)\)(?=\s+[A-Z]))/g, "$1 $2")
    .replace(/(?<!\([A-Za-z0-9]+)([a-z])(\d+[).](?=\s+[A-Z]))/g, "$1 $2");
}

/** (Track 238) Above-groups Yes option when the question explicitly asks whether the candidate belongs to listed U.S.-person categories and the saved status names one. */
function aboveGroupsUsPersonOption(question: string, value: string, category: ExportControlCategory, options: readonly string[]): string | null {
  const asked = splitGluedListMarkers(question).normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  const match = ABOVE_GROUPS_PROMPT.exec(asked);
  if (!match) return null;
  const preamble = asked.slice(0, match.index);
  const listedText = asked.slice(match.index);
  if (!listedText.includes("?")) return null;
  if (
    preamble.includes("?") ||
    ABOVE_GROUPS_NEVER.test(preamble) ||
    LICENSE_NEEDED_PREAMBLE.test(preamble) ||
    CATEGORY_EXCLUDED.test(preamble) ||
    FOREIGN_PERSON_RULE_IN_PREAMBLE.test(preamble)
  ) {
    return null;
  }
  if ((/\bforeign (?:person|national)\b|\blicen[cs]e\b/.test(preamble)) && !US_PERSON_CONTRAST.test(preamble)) {
    return null;
  }
  if (US_PERSON_NOT_SETTLED.test(listedText) || CATEGORY_EXCLUDED.test(listedText)) return null;
  const named = exportControlCategoriesOf(listedText);
  if (named.size === 0 || named.has("none")) return null;
  if (!savedCategoryNamed(value, category, named, listedText)) return null;
  const offered = options.filter((option) => {
    const k = optionKey(option).replace(/[‘’]/g, "'");
    return k !== "" && !ABOVE_GROUPS_PLACEHOLDER.test(k);
  });
  if (offered.length !== 2) return null;
  const yes = offered.filter((option) => {
    const k = optionKey(option).replace(/[‘’]/g, "'");
    return /^yes[.!]?$/.test(k) || ABOVE_GROUPS_YES.test(k) || (/^yes,/.test(k) && /\bcomply\b/.test(k) && !QUALIFIED.test(k));
  });
  const no = offered.filter((option) => ABOVE_GROUPS_NO.test(optionKey(option).replace(/[‘’]/g, "'")));
  if (yes.length !== 1 || no.length !== 1 || yes[0] === no[0]) return null;
  return yes[0]!;
}

/**
 * (Track 79) The Yes option of a Yes/No question that requires or asks U.S.-person status ("To comply with U.S.
 * Government space technology export regulations, applicant must be a U.S. citizen, lawful permanent resident …"),
 * for a saved export-control status naming a U.S.-person category: the one Yes option that is "Yes" alone or a "Yes,"
 * that says it complies ("Yes, I comply with ITAR requirement."). A question requiring U.S. citizenship takes Yes only
 * for a saved citizen or national status, or a saved category the question itself names (never when the question says
 * a category is not eligible or excluded); a U.S.-person or ITAR question takes Yes for any saved U.S.-person category
 * (round 2). Null for any other key, a saved "none" status, a saved category the question does not accept, a
 * question naming what the status does not settle (a non-U.S. person, sanctioned countries, a needed license, dual
 * citizenship), a question asking whether the candidate is willing to provide export-control screening information
 * (Track 152), or any other option. Placeholders ("Select One") never count. (Track 177) A question listing the
 * categories it accepts ("Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual …?") takes
 * Yes for a saved category it names (savedCategoryNamed), and a question ending in "Will you need an export license …?"
 * is never answered here (exportLicenseOption answers it). (Track 238) An explicit "one/any of the following" list
 * ending in "?" with "Yes, I belong to one of the above groups." / "No, I do not belong to any of the above groups."
 * is handled strictly by `aboveGroupsUsPersonOption`.
 */
export function usPersonYesNoOption(question: string, key: string, value: boolean | string, options: readonly string[]): string | null {
  if (key !== "us_person_export_controls" || typeof value !== "string") return null;
  const category = exportControlCategory(value);
  if (!category || category === "none") return null;
  const asked = question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  // (Track 177) A question asking whether a license is needed is answered only by exportLicenseOption.
  if (LICENSE_ASKED.test(separatedQuestion(question))) return null;
  if (SCREENING_WILLINGNESS.test(asked)) return null;
  if (ABOVE_GROUPS_PROMPT.test(asked)) return aboveGroupsUsPersonOption(question, value, category, options);
  const listed = !US_PERSON_ASKED.test(asked) && US_PERSON_LISTED.test(asked);
  if ((!US_PERSON_ASKED.test(asked) && !listed) || US_PERSON_NOT_SETTLED.test(asked)) return null;
  if (listed) {
    // (Track 177) A listed-categories question accepts U.S. citizens plus each category it names.
    const named = new Set<ExportControlCategory>([...exportControlCategoriesOf(question)].filter((entry) => entry !== "none"));
    named.add("citizen_or_national");
    if (!savedCategoryNamed(value, category, named, question)) return null;
  } else if (!acceptedUsPersonCategories(question, asked).has(category)) return null;
  const yes = booleanOption(true, options);
  if (!yes) return null;
  const text = optionKey(yes);
  if (/^yes[.!]?$/.test(text)) return yes;
  return /^yes,/.test(text) && /\bcomply\b/.test(text) && !QUALIFIED.test(text) ? yes : null;
}

/**
 * (Track 177) The No option of a Yes/No question that ends asking whether the candidate will need an export license, when the
 * question itself says the categories it lists may access the controlled data without one (Crane-shaped) and the saved
 * export-control status names one of those categories (savedCategoryNamed). Null for any other key, a saved "none" or
 * unreadable status, a category the question does not list, a question naming what the status does not settle (a non-U.S. or
 * foreign person, sanctioned countries, dual citizenship) or asking about screening willingness, or when no option is exactly "No".
 */
export function exportLicenseOption(question: string, key: string, value: boolean | string, options: readonly string[]): string | null {
  if (key !== "us_person_export_controls" || typeof value !== "string") return null;
  const category = exportControlCategory(value);
  if (!category || category === "none") return null;
  const asked = separatedQuestion(question);
  if (!LICENSE_ASKED.test(asked) || !LICENSE_EXEMPT.test(asked)) return null;
  if (LICENSE_UNSETTLED.test(asked) || SCREENING_WILLINGNESS.test(asked)) return null;
  const named = exportControlCategoriesOf(question.replace(/([A-Za-z])(\d)/g, "$1 $2"));
  if (!savedCategoryNamed(value, category, named, question)) return null;
  const no = booleanOption(false, options);
  return no && /^no[.!]?$/.test(optionKey(no)) ? no : null;
}

/** (Track 177) The question ends asking whether the candidate will need an export license. */
export function asksExportLicenseNeed(question: string): boolean {
  return LICENSE_ASKED.test(separatedQuestion(question));
}

/** (Track 177) The question with glued words split ("Citizen2." → "Citizen 2.", "issuanceWill" → "issuance Will"), then normalized like `asked`. */
function separatedQuestion(question: string): string {
  return question.normalize("NFKC").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2")
    .toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

/** (Track 177) The saved category is one the question names; a saved citizen-or-national status counts for a question naming citizens only when the saved text says citizen or the question names nationals (a national who is not a citizen is not one). */
function savedCategoryNamed(saved: string, category: ExportControlCategory, named: ReadonlySet<ExportControlCategory>, question: string): boolean {
  if (!named.has(category)) return false;
  if (category !== "citizen_or_national") return true;
  return /\bcitizen\b/i.test(saved) || /\bnationals?\b/i.test(question);
}

/** (Track 124) the question names something a saved export-control status never settles (dual citizenship, sanctioned countries, a license, a non-U.S. person). */
export function usPersonQuestionUnsettled(question: string): boolean {
  const asked = question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  return US_PERSON_NOT_SETTLED.test(asked);
}

/** (Track 152) The question asks whether the candidate is willing to provide export-control screening information, which a saved status never answers. */
export function asksScreeningWillingness(question: string): boolean {
  const asked = question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
  return SCREENING_WILLINGNESS.test(asked);
}

/**
 * (Track 79, round 2) The saved categories a U.S.-person Yes/No question accepts: for a citizen requirement, a citizen
 * or national plus every other category the question names, or a citizen or national alone when the question excludes
 * a category; for a U.S.-person or ITAR question, every U.S.-person category.
 */
function acceptedUsPersonCategories(question: string, asked: string): ReadonlySet<ExportControlCategory> {
  if (!US_CITIZEN_REQUIRED.test(asked)) return US_PERSON_CATEGORIES;
  const accepted = new Set<ExportControlCategory>(["citizen_or_national"]);
  if (CATEGORY_EXCLUDED.test(asked)) return accepted;
  for (const named of exportControlCategoriesOf(question)) if (named !== "none") accepted.add(named);
  return accepted;
}

/** Whether a dated agreement still applies on `today`; the end date itself counts (inclusive). */
export function restrictiveCovenantActive(ends: string, today: string): boolean {
  return today <= ends;
}

/** The local calendar date as YYYY-MM-DD. */
export function localCalendarDate(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

const HOURS_PER_YEAR = 2_080;
const cents = (value: number) => Math.round(value * 100) / 100;

/** A USD hourly, monthly, or yearly pay as an hourly range (40 h/week); null for anything else. */
export function hourlyPayRange(pay: PostingPay): { low: number; high: number } | null {
  if (pay.currency !== "USD") return null;
  const factor = pay.period === "HOUR" ? 1 : pay.period === "YEAR" ? 1 / HOURS_PER_YEAR : pay.period === "MONTH" ? 12 / HOURS_PER_YEAR : null;
  if (factor === null) return null;
  const low = pay.minimum ?? pay.maximum;
  const high = pay.maximum ?? pay.minimum;
  if (low === null || high === null) return null;
  const range = { low: cents(low * factor), high: cents(high * factor) };
  return range.high <= 0 ? null : range;
}

const amount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));

/** "$45/hour" or "$40–$50/hour". */
export function formatHourlyPay(range: { low: number; high: number }): string {
  return range.low === range.high ? `$${amount(range.low)}/hour` : `$${amount(range.low)}–$${amount(range.high)}/hour`;
}

const HOURLY = /\bhour(?:ly)?\b|\bper hour\b|\/\s?h(?:ou)?r\b|\bhr\b/i;
const NOT_HOURLY = /\bannual\w*|\byearly\b|\bper year\b|\bmonthly\b|\bper month\b|\bweekly\b|\bper week\b/i;

/**
 * The salary rule: the posting's stated pay as an hourly figure or range;
 * "Open to discussion" in a text box when the posting states no pay figure
 * (no pay row, or one with no amount, such as a bare "stipend"); a hold
 * when a number is needed and none can be given exactly. Never invents a
 * number. Hold reasons never contain the candidate's values.
 */
export function postingPayAnswer(
  pay: PostingPay | null | undefined,
  input: { fieldKind?: BrowserFieldKind; question: string }
): { kind: "answer"; text: string } | { kind: "hold"; reason: string } {
  const kind = input.fieldKind;
  if (kind !== undefined && kind !== "text" && kind !== "textarea" && kind !== "number") {
    return { kind: "hold", reason: "The salary rule answers only text and number fields." };
  }
  if (!pay || (pay.minimum === null && pay.maximum === null)) {
    if (kind === "number") return { kind: "hold", reason: "The posting states no pay, and this field needs a number." };
    return { kind: "answer", text: "Open to discussion" };
  }
  const range = hourlyPayRange(pay);
  if (!range) return { kind: "hold", reason: "The posting's pay is not an hourly, monthly, or yearly USD figure." };
  if (kind === "number") {
    if (!HOURLY.test(input.question) || NOT_HOURLY.test(input.question)) {
      return { kind: "hold", reason: "This number field does not ask for an hourly rate." };
    }
    if (range.low !== range.high) return { kind: "hold", reason: "The posting states a pay range, and this field takes one number." };
    return { kind: "answer", text: amount(range.low) };
  }
  return { kind: "answer", text: formatHourlyPay(range) };
}

// (Track 204) The salary rule's text naming one whole-dollar hourly amount, as formatHourlyPay writes it ("$25/hour").
const SINGLE_WHOLE_HOURLY = /^\$(\d{1,4})\/hour$/;

/**
 * (Track 204) The digits a numbers-only box takes for the salary rule's text answer: the one whole-dollar amount of
 * "$N/hour", only when the question asks for an hourly figure (HOURLY and not NOT_HOURLY, as postingPayAnswer reads a
 * number field), so the number keeps its unit. Null for a range, an amount with cents, "Open to discussion", any other
 * text, or a question that names no unit or another one ("What is your desired salary?", "annual salary"): the field
 * then stays held, and no number is ever taken from a range.
 */
export function digitsOnlyPayAnswer(text: string, question: string): string | null {
  const match = SINGLE_WHOLE_HOURLY.exec(text.trim());
  if (!match) return null;
  if (!HOURLY.test(question) || NOT_HOURLY.test(question)) return null;
  return match[1]!;
}
