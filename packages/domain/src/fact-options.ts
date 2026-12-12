import { highestEducationEnrolledInstruction } from "./candidate-facts";
import { isDeclineOption } from "./decline-option";
import { educationCompletionOption, educationCompletionQuestion } from "./education-completion";
import { booleanOption } from "./standard-answers";
import { startDateSessionOption, type AvailabilityWindow } from "./term-availability";

/**
 * Deterministic rules by which a saved fact picks one offered option when no
 * option repeats its value (2026-11-24): the salary rule agrees with a
 * posting's advertised range, own-expense relocation picks its option (or
 * "already located near the city" when the profile's place is the posting's
 * one place), the available start date picks an offer-relative bucket
 * ("2–4 weeks", "6+ weeks", "Within 1 month after offer acceptance") counted
 * from today, background-check willingness picks Yes or No, and the
 * graduation date picks the term option holding it ("Spring 2027",
 * "December 2027", "December 2028 or later"; Track 43), a season pair
 * ("Spring/Summer 2028") or a degree level with a date range ("Bachelors -
 * Junior (December 2027 - June 2028)"; Track 57). A saved Yes/No work
 * authorization or relocation willingness picks the one option that starts
 * with its Yes or No and says nothing more (Track 57). When several options
 * start with Yes, a saved relocation Yes picks the one Yes option that names
 * relocating and says nothing more, a saved U.S. citizenship picks the one
 * work-authorization option citizenship makes true (citizenAuthorizationOption),
 * and `relocationQuestionParts` reads what else a relocation question asks
 * (Track 62). (Track 79) More term shapes ("May/June 2028", "Spring 2028 (January - May)", "2029 or later",
 * "After Spring 2028"), graduation comparisons ("Will you be graduating before September 2027?"), the closest
 * single-month option when the label asks for the closest date, numeric score buckets ("1200 - 1390", "1500+") and
 * the test-type pick for a saved SAT or ACT score, and sentence Yes/No options for age, sponsorship ("None" of a
 * visa-class list), previous employment, relatives, full-time enrollment, and on-site work. (Track 87) The saved
 * number of previous internships picks the one count option holding it, or answers an "at least one previous
 * internship" Yes/No. (Track 89) A bare-year graduation list, own-relocation wording, a "Not applicable" visa kind, the
 * role's own location in a relocation question, and the saved test's own score scale. (Track 141) A graduation list
 * whose every term leaves out the saved date takes its one bare "Other", and a saved highest education level picks the
 * one high-school diploma option only while the run's graduation date is ahead and no partial-college option is offered.
 * (Track 205) A list that also offers a partial-college option takes it only when the label tells a current student to select the highest degree received and the candidate saved Yes to full-time enrollment.
 * Each rule returns null rather than guess, so the field pauses.
 */

/** Keys whose saved value picks an offered option by a rule (planner: factOptionDecision). */
export const FACT_OPTION_KEYS: ReadonlySet<string> = new Set([
  "salary_expectation_rule",
  "willing_to_relocate_at_own_expense",
  "available_start_date",
  "willing_background_check",
  "requires_sponsorship",
  "graduation_date",
  "sat_score",
  "act_score",
  // (Track 83)
  "act_taken",
  "county",
  // (Track 87)
  "prior_internships_count",
  // (Track 141)
  "highest_education_completed"
]);

/**
 * `question` is the field's label (a graduation comparison or a test-type question reads it); `closest` says the
 * label asks for the closest date ("Select the closest date"), so a single-month option near the date may be picked.
 */
export type FactOptionContext = {
  today?: string;
  nearPosting: boolean;
  degreeLevel?: "bachelor" | null;
  question?: string;
  closest?: boolean;
  /** (Track 140) the resolution carries a saved U.S. citizenship Yes, so a combined sponsorship denial it settles may be picked. */
  citizen?: boolean;
  /** (Track 83) The profile's two-letter state code, so a "<County>, <ST>" list matches only the profile's state. */
  regionCode?: string;
  /** (Track 124) the saved availability window, for dated session lists */
  window?: AvailabilityWindow;
  /** (Track 141) the run profile's graduation date is after today, so a saved high-school level is still the highest completed. */
  graduationAhead?: boolean;
  /** (Track 205) the resolution carries a saved Yes to full-time enrollment (currentlyEnrolledSettles), so a label's own rule for a current student may decide. */
  enrolled?: boolean;
};

/** Option text compared: NFKC, lower case, straight quotes, "-" for dashes, whitespace collapsed. */
function optionKey(option: string): string {
  return option
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30 };
const UNIT = "(day|week|month)s?";
const IMMEDIATE = /^(?:immediately|immediate|right away|asap|as soon as possible)\b/;
const RANGE = new RegExp(`^(\\d+)\\s*-\\s*(\\d+)\\s*${UNIT}$`);
const PLUS = new RegExp(`^(\\d+)\\s*\\+\\s*${UNIT}$`);
const MORE_THAN = new RegExp(`^(?:more than|over|at least|longer than) (\\d+)\\s*${UNIT}$`);
const OR_MORE = new RegExp(`^(\\d+)\\s*${UNIT} or (?:more|longer)$`);
const UP_TO = new RegExp(`^(?:(?:within|less than|under|up to|in) )?(\\d+)\\s*${UNIT}$`);
// "Within 1 month after offer acceptance" (micron.wd1, 2026-11-25): the window counts from the offer, as every bucket does.
const OFFER_SUFFIX = /\s*\b(?:after|from|following|of)\s+(?:(?:the|an|my)\s+)?(?:offer(?:\s+acceptance)?|acceptance(?:\s+of\s+(?:(?:the|an)\s+)?offer)?|accepting\s+(?:(?:the|an)\s+)?offer)$/;

/** The days from an offer an option allows ("2-4 weeks" is 14 to 28; "6+ weeks" is 42 or more); null when it names none. */
export function startWindowDays(option: string): { min: number; max: number } | null {
  const key = optionKey(option).replace(OFFER_SUFFIX, "");
  if (IMMEDIATE.test(key)) return { min: 0, max: 0 };
  let match = RANGE.exec(key);
  if (match) {
    const unit = UNIT_DAYS[match[3]!]!;
    const low = Number(match[1]) * unit;
    const high = Number(match[2]) * unit;
    return low <= high ? { min: low, max: high } : null;
  }
  match = PLUS.exec(key) ?? MORE_THAN.exec(key) ?? OR_MORE.exec(key);
  if (match) return { min: Number(match[1]) * UNIT_DAYS[match[2]!]!, max: Infinity };
  match = UP_TO.exec(key);
  if (match) return { min: 1, max: Number(match[1]) * UNIT_DAYS[match[2]!]! };
  return null;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function utcDay(date: string): number | null {
  const match = ISO.exec(date);
  if (!match) return null;
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const parsed = new Date(time);
  if (parsed.getUTCFullYear() !== Number(match[1]) || parsed.getUTCMonth() !== Number(match[2]) - 1 || parsed.getUTCDate() !== Number(match[3])) return null;
  return time / 86_400_000;
}

/**
 * The "how soon after an offer could you start" bucket for a start date:
 * whole days from today (a past date counts as 0), then the matching bucket
 * with the latest start, so a boundary day never promises an earlier start.
 * Null when fewer than two options name a window, none matches, or two tie.
 */
export function startBucketOption(options: readonly string[], startDate: string, today: string): { option: string; days: number } | null {
  const start = utcDay(startDate);
  const now = utcDay(today);
  if (start === null || now === null) return null;
  const days = Math.max(0, start - now);
  const parsed = options.map((option) => ({ option, window: startWindowDays(option) }))
    .filter((entry): entry is { option: string; window: { min: number; max: number } } => entry.window !== null);
  if (parsed.length < 2) return null;
  const hits = parsed.filter(({ window }) => window.min <= days && days <= window.max);
  if (hits.length === 0) return null;
  const latest = Math.max(...hits.map(({ window }) => window.min));
  const best = hits.filter(({ window }) => window.min === latest);
  return best.length === 1 ? { option: best[0]!.option, days } : null;
}

const AGREE = /^(?:yes|agree|i agree|i am comfortable|i'm comfortable|comfortable|i accept|accept|acceptable)\b/;
const DISAGREE = /\b(?:not|no|disagree|don't|do not|uncomfortable|unable)\b/;

/** The one agreeing option ("Yes", "Agree", "I am comfortable"); null when none or several. */
export function agreeOption(options: readonly string[]): string | null {
  const matches = options.filter((option) => {
    const key = optionKey(option);
    return AGREE.test(key) && !DISAGREE.test(key);
  });
  return matches.length === 1 ? matches[0]! : null;
}

const UNRESTRICTED_AUTHORIZATION_QUESTION = /^are you legally authori[sz]ed to work in the united states without restrictions for any employer(?:\s*\(such as u\.s\. citizen, lawful permanent resident, asylee, or refugee\??\))?\??$/;
const UNRESTRICTED_AUTHORIZATION_STEM = /\bauthori[sz]ed to work\b.*\bwithout restrictions for any employer\b/;
// (Track 199) "Are you authorized to work in the United States for any employer?" (GRVTY's Greenhouse "Employment Eligibility
// Information", whose description holds the question), alone or after the short heading the collector puts in front.
// (Track 204) "for any employer" may come before the place ("… to work for any employer in the United States?").
// (Track 214) "currently" or "presently" before the wording (Redapt, 2026-12-09) reads as the exact wording; the proposition is the same.
const ANY_EMPLOYER_LEAD = String.raw`^(?:[^:?]{1,60}:\s+)?are you (?:currently |presently )?(?:legally )?authori[sz]ed to work `;
const US_PLACE = String.raw`(?:the )?(?:united states(?: of america)?|u\.?\s?s\.?(?:a\.?)?)`;
// (Track 204) The posting's country named without naming it (Underwriters Laboratories on Workday, 2026-12-07: "… for any employer in the country to which you are applying?").
const POSTING_COUNTRY = String.raw`the country (?:(?:to|for|in) which you (?:are applying|have applied|applied|apply)|(?:that |which )?you (?:are applying|have applied|applied|apply) (?:to|for|in)|(?:where|in which) (?:this|the) (?:job|position|role|internship|opening|opportunity) is (?:located|based)|(?:this|the) (?:job|position|role|internship|opening|opportunity) is (?:located|based) in|of (?:this|the) (?:job|position|role|internship|opening|opportunity|posting))`;
const anyEmployerIn = (place: string) => new RegExp(`${ANY_EMPLOYER_LEAD}(?:(?:in|within) ${place} for any employer|for any employer (?:in|within) ${place})\\??$`);
const ANY_EMPLOYER_QUESTION = anyEmployerIn(US_PLACE);
const ANY_EMPLOYER_POSTING_COUNTRY = anyEmployerIn(POSTING_COUNTRY);
const ANY_EMPLOYER_STEM = /\bauthori[sz]ed to work\b.*\bfor any employer\b/;
// (Track 203) A legal adverb between "to" and "work" ("authorized to legally work", "eligible to lawfully work", "able to legally work",
// "authorization to legally work"): moved in front of the wording ("legally authorized to work") or dropped after a noun ("authorization to work"),
// so every work-authorization rule reads it exactly as the plain wording it already knows. A closed list: other adverbs ("only", "permanently") change the proposition.
const WORK_ADVERB_STATE = /\b(authori[sz]ed|eligible|able|permitted|entitled)\s+to\s+(?:legally|lawfully)\s+work\b/gi;
const WORK_ADVERB_NOUN = /\b(authori[sz]ation|right|permission|eligibility)\s+to\s+(?:legally|lawfully)\s+work\b/gi;

/** (Track 203) The question with a legal adverb between "to" and "work" moved to the plain work-authorization wording; any other text unchanged. */
export function plainWorkAuthorizationWording(question: string): string {
  return question
    .replace(WORK_ADVERB_STATE, (_match: string, word: string, offset: number, whole: string) =>
      /\blegally\s+$/i.test(whole.slice(0, offset)) ? `${word} to work` : `legally ${word} to work`)
    .replace(WORK_ADVERB_NOUN, "$1 to work");
}

/** The question as the any-employer rules read it: the Track 203 plain wording, option-key normalized, a trailing "*" or "(required)" dropped. */
function anyEmployerText(question: string): string {
  return optionKey(plainWorkAuthorizationWording(question)).replace(/\s*(?:\*+|\(required\))$/i, "").trim();
}
// (Track 201) A clearance, a clearance level (Secret, TS, SCI, public trust), or a polygraph named anywhere, a heading included: never the exact wording.
const CLEARANCE_NAMED = /\bclearances?\b|\bsecret\b|\bts\b|\bsci\b|\bpublic trust\b|\bpolygraph\b|\bpoly\b/;

/**
 * The exact any-employer authorization wording, and near misses that cannot use ordinary authorization. (Track 199)
 * "Are you authorized to work in the United States for any employer?" (alone or after a short heading) is exact too;
 * any other wording of authorization "for any employer" is a near miss.
 * (Track 201) The exact wording after a heading that names a clearance, a clearance level, or a polygraph is a near miss.
 * (Track 203) A legal adverb between "to" and "work" ("authorized to legally work") is read as the plain wording first (`plainWorkAuthorizationWording`).
 * (Track 204) "for any employer" before the U.S. place, and the posting's country named without naming it ("… in the country to which you are applying?"), are exact too; the mapper scopes the posting-country wording (`anyEmployerPostingCountryQuestion`).
 */
export function anyEmployerAuthorizationQuestion(question: string): "exact" | "ambiguous" | null {
  const text = anyEmployerText(question);
  if (UNRESTRICTED_AUTHORIZATION_QUESTION.test(text) || ANY_EMPLOYER_QUESTION.test(text) || ANY_EMPLOYER_POSTING_COUNTRY.test(text)) return CLEARANCE_NAMED.test(text) ? "ambiguous" : "exact";
  return UNRESTRICTED_AUTHORIZATION_STEM.test(text) || ANY_EMPLOYER_STEM.test(text) ? "ambiguous" : null;
}

/** (Track 204) The exact any-employer wording naming the posting's country without naming it ("… for any employer in the country to which you are applying?"); the mapper scopes it to the posting's one stated country and holds without one. */
export function anyEmployerPostingCountryQuestion(question: string): boolean {
  return ANY_EMPLOYER_POSTING_COUNTRY.test(anyEmployerText(question));
}

/** A unique bare Yes/No or affirmative/negative restatement of the same unrestricted proposition. */
export function anyEmployerAuthorizationOption(value: boolean, options: readonly string[]): string | null {
  const restatement = value
    ? /^yes, i have the authori[sz]ation to work in the united states without any restrictions\.?$/
    : /^no, i do not have the authori[sz]ation to work in the united states without any restrictions\.?$/;
  const bare = value ? "yes" : "no";
  const matches = options.filter((option) => {
    const text = optionKey(option);
    return text === bare || restatement.test(text);
  });
  return matches.length === 1 ? matches[0]! : null;
}

// Option words that say more than a Yes/No work authorization: sponsorship, visas, citizenship or residence, permanence or restrictions, an employer, a time limit.
const BEYOND_AUTHORIZATION = /\b(?:sponsor\w*|visas?|citizen\w*|nationals?|permanent\w*|green card|residen\w*|unrestricted|restrict\w*|indefinite\w*|employers?|export\w*|clearances?|h-?1b|opt|cpt|f-?1|j-?1|temporar\w*|fixed|renew\w*|extensions?|pending)\b/;
// Option words that say more than a Yes/No willingness to relocate: who pays, housing, commuting, already living nearby, remote or office terms, a temporary move.
const BEYOND_RELOCATION = /\b(?:own|expenses?|costs?|assist\w*|support\w*|reimburs\w*|packages?|stipends?|housing|commut\w*|located|live|living|nearby|near|resid\w*|remote|hybrid|office|temporar\w*)\b/;

/**
 * The option a saved Yes/No work authorization or relocation willingness picks when no option is exactly "Yes"/"No"
 * (Track 57): the one option that starts with the saved Yes or No (booleanOption) and says nothing beyond it; null
 * when none start so, or the option names more (sponsorship, citizenship, restrictions, an employer; who pays,
 * commuting, living nearby). When several options start with Yes, a saved relocation Yes picks the one that names
 * relocating and says nothing more ("Yes: I am willing to relocate" beside "Yes: I live nearby or the role is
 * remote"; Track 62); otherwise null. (Track 79) A saved age, sponsorship, previous-employment, relatives,
 * full-time-enrollment, or on-site answer picks its sentence option by sentenceYesNoOption, and (Track 87) so does a
 * saved outstanding-offers answer, and (Track 162) a saved referral answer. Other keys return null. A decline option
 * ("Prefer not to say", "Decline to answer"; isDeclineOption) is never the saved Yes or No: it is left out before any
 * rule reads the list, so a list whose only No-like option is a decline returns null.
 */
export function savedYesNoOption(key: string, value: boolean | string, given: readonly string[]): string | null {
  if (typeof value !== "boolean") return null;
  const options = given.filter((option) => !isDeclineOption(option));
  if (Object.hasOwn(SENTENCE_VETOES, key)) return sentenceYesNoOption(key, value, options);
  const beyond = key === "authorized_to_work" ? BEYOND_AUTHORIZATION : key === "willing_to_relocate" ? BEYOND_RELOCATION : null;
  if (!beyond) return null;
  const option = booleanOption(value, options);
  if (option) return !beyond.test(optionKey(option)) ? option : null;
  if (key !== "willing_to_relocate" || value !== true) return null;
  const plain = options.filter((candidate) => {
    const text = optionKey(candidate);
    return /^yes\b/.test(text) && /\brelocat\w*/.test(text) && !BEYOND_RELOCATION.test(text);
  });
  return plain.length === 1 ? plain[0]! : null;
}

// A qualified Yes or No ("Yes, but require relocation", "No, however …") says more than the saved answer.
const SENTENCE_COMMON_VETO = /\b(?:but|however|although|though|until|unless|except)\b/;
const NOT_EMPLOYMENT = /\b(?:applied|interview\w*)\b/;
/** (Track 79) Keys whose saved Yes/No picks a sentence option ("Yes, I am at least 18 years of age."), and the words that say more than that answer. */
const SENTENCE_VETOES: Record<string, RegExp | null> = {
  age_18_or_older: null,
  age_16_or_older: null,
  // A sponsorship sentence that also claims authorization, citizenship, or residence says more than the saved need.
  requires_sponsorship: /\b(?:opt|cpt|h-?1b|f-?1|j-?1|tn|stem|ead|transfer|extension|authori[sz]\w*|citizen\w*|permanent|green card|resident\w*)\b/,
  previously_worked_here: NOT_EMPLOYMENT,
  relatives_at_company: NOT_EMPLOYMENT,
  enrolled_full_time: /\b(?:part[- ]?time|graduate|master'?s?|ph\.?\s?d)\b/,
  work_arrangement: /\b(?:relocat\w*|live|living|located|reside|commut\w*|remote|require\w*|need\w*)\b/,
  // (Track 87) "No, I do not have any outstanding offers."
  has_outstanding_offers: null,
  // (Track 162) "No, I was not referred."
  referred_to_job: null
};
const NEGATION = /\b(?:not|never|no)\b/;
const VISA_CLASS = /\b(?:opt|cpt|h-?1b|h1b|tn|j-?1|f-?1|e-?3|l-?1|o-?1)\b/;
// (Track 89) "Not applicable", "N/A": Waymo's visa-kind list.
const NO_VISA = new Set(["none", "none needed", "none required", "no sponsorship", "no sponsorship needed", "no sponsorship required", "not applicable", "n/a", "na"]);

/**
 * (Track 79) A saved Yes/No for age, sponsorship, previous employment, relatives, full-time enrollment, or on-site
 * work picks the one option that starts with that Yes or No (booleanOption) and names nothing the key's veto lists;
 * a saved No to previous employment or relatives picks the one negated statement ("I have not previously been
 * employed at …") when no other option is negated; a saved No to sponsorship picks the one "None" option of a
 * visa-class list ("OPT | H1B | TN | None | Other"). (Track 177) A saved No to previous employment also picks the one
 * "Neither"/"None of the above" option of a list whose other options name only a current or former employment relation
 * ("Current Employee | Current Contractor | Neither"; employmentNeitherOption).
 * (Track 180) A saved No to relatives also picks the one "None of the above" option of a list whose other options name only family relationships (familyNoneOption).
 * Null otherwise. Its caller, savedYesNoOption, has already left out decline options, so "Prefer not to say" never counts as the negated statement.
 */
function sentenceYesNoOption(key: string, value: boolean, options: readonly string[]): string | null {
  const veto = SENTENCE_VETOES[key] ?? null;
  const says = (text: string) => SENTENCE_COMMON_VETO.test(text) || (veto !== null && veto.test(text));
  const option = booleanOption(value, options);
  if (option) return says(optionKey(option)) ? null : option;
  if (value) return null;
  const keys = options.map(optionKey);
  if (key === "previously_worked_here" || key === "relatives_at_company") {
    const negated = options.filter((_, index) => NEGATION.test(keys[index]!));
    if (negated.length === 0 && key === "previously_worked_here") return employmentNeitherOption(options);
    if (negated.length === 0 && key === "relatives_at_company") return familyNoneOption(options);
    if (negated.length !== 1) return null;
    const text = optionKey(negated[0]!);
    return says(text) ? null : negated[0]!;
  }
  if (key === "requires_sponsorship") {
    if (keys.filter((text) => VISA_CLASS.test(text)).length < 2) return null;
    const none = options.filter((_, index) => NO_VISA.has(keys[index]!.replace(/[.!]$/, "")));
    return none.length === 1 ? none[0]! : null;
  }
  return null;
}

// (Track 177) Options naming only a current or former employment relation with the company ("Current Employee", "Current Contractor", "Former Intern").
const EMPLOYMENT_RELATION_OPTION = /^(?:(?:i am|i'm) (?:a |an )?|an? )?(?:current|former|previous|past|active)\s+(?:[a-z&'-]+\s+){0,2}?(?:employee|contractor|intern|consultant|worker|associate|team member|temp|temporary worker)s?[.!]?$/;
const NEITHER_OPTION = /^(?:neither|none|none of the above|none of these)[.!]?$/;
const RELATION_PLACEHOLDER = /^(?:select(?: one)?|please select|choose one)\b|^-+$/;

/** (Track 177) For a saved No to previous employment: the one "Neither"/"None of the above" option of a list whose every other option names only a current or former employment relation. Null otherwise. */
function employmentNeitherOption(options: readonly string[]): string | null {
  const offered = options.filter((option) => {
    const text = optionKey(option);
    return text !== "" && !RELATION_PLACEHOLDER.test(text);
  });
  const neither = offered.filter((option) => NEITHER_OPTION.test(optionKey(option)));
  const relations = offered.filter((option) => EMPLOYMENT_RELATION_OPTION.test(optionKey(option)));
  return neither.length === 1 && relations.length >= 1 && neither.length + relations.length === offered.length ? neither[0]! : null;
}

// (Track 180) Options naming only family relationships ("Spouse", "Child(en)", "Father in law/Mother in law", "Step child/Half brother/Half sister", "Legal guardian").
const FAMILY_WORD = /^(?:spouses?|husbands?|wife|wives|child|children|en|sons?|daughters?|fathers?|mothers?|parents?|brothers?|sisters?|siblings?|grandparents?|grandchild|grandchildren|grandfathers?|grandmothers?|grandsons?|granddaughters?|great|step|stepfathers?|stepmothers?|stepparents?|stepchild|stepchildren|stepbrothers?|stepsisters?|half|in|laws?|legal|guardians?|aunts?|uncles?|nieces?|nephews?|cousins?|and|or)$/;
const FAMILY_CONNECTOR = new Set(["en", "in", "law", "laws", "and", "or", "great", "step", "half", "legal"]);
// (Track 180) "None of the above applies to me."
const NONE_APPLIES_OPTION = /^(?:neither|none|none of the above|none of these)(?: (?:applies|apply))?(?: to me)?[.!]?$/;

function familyRelationOption(text: string): boolean {
  const words = text.split(/[^a-z]+/).filter(Boolean);
  return words.length > 0 && words.every((word) => FAMILY_WORD.test(word)) && words.some((word) => !FAMILY_CONNECTOR.has(word));
}

/** (Track 180) For a saved No to relatives at the company: the one "None of the above" option of a list whose every other option names only a family relationship (at least two). Null otherwise. */
function familyNoneOption(options: readonly string[]): string | null {
  const offered = options.filter((option) => {
    const text = optionKey(option);
    return text !== "" && !RELATION_PLACEHOLDER.test(text);
  });
  const none = offered.filter((option) => NONE_APPLIES_OPTION.test(optionKey(option)));
  const relations = offered.filter((option) => familyRelationOption(optionKey(option)));
  return none.length === 1 && relations.length >= 2 && none.length + relations.length === offered.length ? none[0]! : null;
}

// An option that affirms work authorization: it starts with a Yes, "Authorized", "Eligible", "Unrestricted" or "U.S. citizen", or says "I am authorized / eligible / permitted / a citizen".
const CITIZEN_AFFIRMS = [
  /^(?:yes|authori[sz]ed|eligible|unrestricted|(?:u\.?s\.? )?citizen)\b/,
  /\b(?:i am|i'm|i have)\b.{0,30}\b(?:authori[sz]ed|eligible|permitted|the (?:legal )?right|a (?:u\.?s\.? )?citizen)\b/
];
// Words citizenship does not settle: a No or a negation, restrictions or a time limit, one employer, a visa or permit class, an unknown status, a clearance or export-control status, another country.
const CITIZEN_DENIES = [
  /^no\b/,
  /\bnot\b.{0,25}\b(?:authori[sz]ed|eligible|permitted|legally|able|a citizen)\b/,
  /\b(?:restrict(?:ed|ion|ions|s)?|limited|fixed|temporar\w*|conditional|time[- ]limited|expir\w*)\b/,
  /\brequir\w*\b.{0,30}\b(?:extensions?|renewals?)\b/,
  /\b(?:present|current|my|one|a single|specific|this)\s+employer\b/,
  /\b(?:opt|cpt|h-?1b|f-?1|j-?1|tn visa|e-?3|ead|daca|tps|asylum|asylee|refugee|work permit)\b/,
  /\b(?:pending|unknown|unsure|not sure|other|explain|prefer not)\b/,
  /\b(?:clearances?|export\w*|itar|u\.?s\.? persons?)\b/,
  /\b(?:canada|united kingdom|uk|britain|european union|eu|mexico|india|australia|germany|ireland|china|japan)\b/
];
// (Track 149) "without restriction(s)" / "with no restriction(s)" says the authorization is unrestricted, as "unrestricted" already does.
const UNRESTRICTED_PHRASE = /\b(?:without|with no)\s+(?:any\s+)?restrictions?\b/g;
const SPONSORSHIP = /\bsponsor\w*|\bvisas?\b/;
const NO_SPONSORSHIP = /\b(?:will not|won't|do not|don't|does not|doesn't|never|without)\b.{0,30}\b(?:sponsor\w*|visas?)\b/;
const PERMANENT_RESIDENCE = /\b(?:permanent resident\w*|lawful permanent|green card)\b/;
const NATIONAL = /\bnationals?\b/;
const CITIZEN_WORD = /\bcitizen\w*/;
// A qualified or changing claim ("… now but will in the future", "until …"): citizenship does not make the whole option true.
const CITIZEN_CHANGING_CLAIM = /\b(?:but|however|although|though|until|except|unless)\b/;
// A need for sponsorship, a visa or another status later ("I will need it later", "may require sponsorship in the future").
const CITIZEN_FUTURE_NEED = /\b(?:will|may|might|could|would|expect to|going to|plan to)\s+(?:(?:eventually|later|soon|also)\s+)?(?:need|require)\b/;

function citizenSettles(key: string): boolean {
  if (!CITIZEN_AFFIRMS.some((pattern) => pattern.test(key))) return false;
  const denied = key.replace(UNRESTRICTED_PHRASE, "unrestricted");
  if (CITIZEN_DENIES.some((pattern) => pattern.test(denied))) return false;
  if (CITIZEN_CHANGING_CLAIM.test(key) || CITIZEN_FUTURE_NEED.test(key)) return false;
  if (SPONSORSHIP.test(key) && !NO_SPONSORSHIP.test(key)) return false;
  if (PERMANENT_RESIDENCE.test(key) && !CITIZEN_WORD.test(key)) return false;
  if (NATIONAL.test(key) && !CITIZEN_WORD.test(key)) return false;
  return true;
}

/**
 * The one U.S. work-authorization option that U.S. citizenship makes true (Track 62; the candidate's statement,
 * 2026-11-27: "I am a citizen"): an option that affirms authorization and names nothing citizenship does not settle
 * (restrictions or a time limit, one employer, a visa or permit class, needed sponsorship, permanent residence or
 * nationality alone, a clearance or export-control status, another country, an unknown status, a qualified or changing
 * claim (but, until, unless …) or a need stated for later). "Without restriction" or "with no restriction" counts as
 * affirming unrestricted authorization, as "unrestricted" does (Track 149). Never an option
 * citizenship does not settle; null when none or several qualify. Placeholders ("Select One") never qualify.
 */
export function citizenAuthorizationOption(options: readonly string[]): string | null {
  const hits = options.filter((option) => citizenSettles(optionKey(option)));
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * (Track 140) The one sponsorship denial a saved `requires_sponsorship=false` picks: an option denying sponsorship
 * (`NO_SPONSORSHIP`: "will not / do not / without … sponsorship/visa"), or the one "None"-class option of a visa-class
 * list (at least two `VISA_CLASS` options, as `sentenceYesNoOption` requires). Unique-only, else null. Plain Yes/No lists
 * never qualify (no denial wording, no visa-class None), so today's `booleanOption`/`savedYesNoOption` "No" path is
 * preserved. An option that also affirms U.S. citizenship or authorization ("I am authorized … no sponsorship
 * required", "US citizen — no sponsorship") counts only when `citizen` is true and `citizenSettles` holds it in full;
 * otherwise it stays a pause. A pure denial with a qualified or changing claim ("but", "until") or a need stated for
 * later never counts. A decline option (isDeclineOption) never counts. For a saved `true` the caller returns null (the
 * sentence fallback is unchanged).
 */
export function sponsorshipDenialOption(options: readonly string[], citizen: boolean): string | null {
  const keys = options.map(optionKey);
  const visaCount = keys.filter((key) => VISA_CLASS.test(key)).length;
  const hits: string[] = [];
  for (let index = 0; index < options.length; index++) {
    const key = keys[index]!;
    // A decline ("I do not wish to answer about visa sponsorship") is never the saved No.
    if (isDeclineOption(options[index]!)) continue;
    const visaNone = NO_VISA.has(key.replace(/[.!]$/, "")) && visaCount >= 2;
    const denial = NO_SPONSORSHIP.test(key);
    if (!visaNone && !denial) continue;
    if (denial) {
      if (CITIZEN_AFFIRMS.some((pattern) => pattern.test(key))) {
        if (citizen !== true) continue;
        if (!citizenSettles(key)) continue;
      } else {
        if (CITIZEN_CHANGING_CLAIM.test(key) || CITIZEN_FUTURE_NEED.test(key)) continue;
      }
    }
    hits.push(options[index]!);
  }
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * (Track 180) For a U.S. work-authorization Yes whose candidate also saved No to U.S. sponsorship: when every offered option
 * (placeholders aside, at least two) is a sponsorship answer (`SPONSORSHIP`), the one denial sponsorshipDenialOption picks
 * ("I do not need any sponsorship" beside "I do need sponsorship"). Null for any list with an option about something else.
 */
export function sponsorshipListOption(options: readonly string[], citizen: boolean): string | null {
  const offered = options.filter((option) => {
    const text = optionKey(option);
    return text !== "" && !RELATION_PLACEHOLDER.test(text);
  });
  if (offered.length < 2 || !offered.every((option) => SPONSORSHIP.test(optionKey(option)))) return null;
  return sponsorshipDenialOption(offered, citizen);
}

/** A bare month token ("May", "Sept", "dec."): exactly one month name or abbreviation and nothing else. */
const BARE_MONTH = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/;

/**
 * (Track 140) The one bare-month option ("May") holding a YYYY-MM-DD graduation date: each option reads as exactly one
 * month name or abbreviation with nothing else (no year or range); at least two options must read so, and exactly one
 * may hold the saved month. Null otherwise (fewer than two readable months, none or several holding it).
 */
export function graduationMonthOption(options: readonly string[], date: string): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const readable = options.filter((option) => BARE_MONTH.test(optionKey(option).replace(/[.?!]$/, "")));
  if (readable.length < 2) return null;
  const hits = readable.filter((option) => monthIndex(optionKey(option).replace(/[.?!]$/, "")) === month - 1);
  return hits.length === 1 ? hits[0]! : null;
}

/**
 * (Track 194) A list of bare month names ("January" … "December", or 3-letter forms): the one month holding the saved
 * start date; null when any other option is offered (placeholders such as "Select One" aside) or none or several match.
 */
export function startMonthOption(options: readonly string[], date: string): string | null {
  const match = /^(\d{4})-(\d{2})/.exec(date);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const offered = options.filter((option) => {
    const text = option.trim();
    return text !== "" && !/^(?:select|choose|please select)\b|^-+$/i.test(text);
  });
  const words = offered.map((option) => optionKey(option).replace(/\.$/, ""));
  if (words.length === 0 || !words.every((word) => START_MONTH_WORD.test(word))) return null;
  const hits = offered.filter((_option, index) => START_MONTH_WORDS.indexOf(words[index]!) % 12 === month - 1);
  return hits.length === 1 ? hits[0]! : null;
}

const START_MONTH_WORDS = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"
];
const START_MONTH_WORD = new RegExp(`^(?:${START_MONTH_WORDS.join("|")})$`);

/**
 * (Track 140) A graduation date asked for as a month only ("What month will you graduate?", mirroring
 * `graduationYearDecision`): the label names a month and no year, date, or day.
 */
export function isGraduationMonthQuestion(label: string): boolean {
  const text = optionKey(label);
  return /\bmonth\b/.test(text) && !/\b(?:year|date|day)\b/.test(text);
}

const RELOCATION_ON_SITE = /\b(?:in[- ]office|on[- ]?site|in[- ]person|office|hybrid)\b|\b(?:\d+|one|two|three|four|five)\s+days?\s+(?:a|per|each|every)\s+week\b/;
const RELOCATION_LOCAL_WORDS = /\b(?:commut\w*|located|live|living|lives|reside|residing|resident|based|nearby|near|local(?:ly)?)\b/;
// (Track 89) "This role is located in …" says where the job is, not where you live.
const ROLE_LOCATED = /\b(?:this|the|our) (?:role|position|job|internship|program|programme|team|office|opportunity)(?: is| will be)? (?:located|based)\b/g;
const RELOCATION_DISJUNCTION = [
  /\b(?:commut\w*|located|live|living|reside|residing|based|nearby|near|local)\b.{0,80}?\b(?:or|if not)\b.{0,40}?\brelocat/,
  /\brelocat\w*.{0,40}?\bor\b.{0,80}?\b(?:commut\w*|located|live|living|reside|residing|based|nearby|near|local)\b/
];
// Living nearby asked as a condition ("If you do not live in the area, are you able to relocate?") (Track 83).
const RELOCATION_CONDITIONAL_LOCAL = [
  /\bif (?:you are|you're|you) (?:not|do not|don't)\b[^?.!]{0,60}?\b(?:local(?:ly)?|live|living|reside|residing|based|commut\w*|nearby|near)\b/,
  /\bif (?:you are |you're )?not (?:already )?(?:local(?:ly)?|based locally|nearby)\b/
];
const RELOCATION_TEMPORARY = /\btemporar\w*/;
// A temporary move for the internship or program is the internship relocation itself (Track 83).
const RELOCATION_FOR_PROGRAM = /\b(?:during|for|throughout) (?:the|this|your) (?:program|internship(?: program)?|summer|duration of (?:the|your) internship)\b/;
const RELOCATION_LATER = /\bpermanent\w*|\bfull[- ]?time (?:role|position|job|offer|employment|opportunit\w*)\b|\bupon (?:completion|graduation)\b|\bafter (?:you )?graduat\w*|\bpost[- ]?graduat\w*|\bfollowing the (?:end|completion|conclusion) of (?:the |your |this )?internship\b|\bafter (?:the|your|this) internship\b|\bat the end of (?:the|your|this) internship\b|\bonce (?:the|your) internship (?:ends|is over)\b/;
const RELOCATION_SUPPORT = /\b(?:support|assistance|assist|reimburs\w*|packages?|stipends?|housing|expenses?|costs?|pay for|own expense)\b/;
const RELOCATION_DATES = [
  /\b(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec)\b/,
  /\bmay\b(?=\s*(?:-|to\b|through\b|and\b|or\b|\d))|\b(?:between|from|in|starting|until|through|by|of)\s+may\b/,
  /\b(?:\d+|one|two|three|four|five|six|eight|ten|twelve)[- ](?:consecutive[- ])?(?:weeks?|months?)\b/,
  /\b20\d\d\b/,
  /\b\d{1,2}\/\d{1,2}\b/
];
const RELOCATION_REMOTE = /\bremote(?:ly)?\b/;

/**
 * What else a relocation question asks besides relocating (Track 62): `onSite` when it names office or on-site work
 * or a number of days a week, `local` when it offers living nearby or commuting joined to relocating by "or", or a
 * condition: "if you do not live in the area, are you able to relocate?" (Track 83), and `held` the reason a part the
 * saved relocation answer cannot settle stays open (a temporary move not tied to the internship or program, a
 * permanent move or one after the internship, who pays, stated dates or lengths, remote work, or living nearby asked
 * alongside relocating). With `ownExpense` (the own-expense question) who pays is not a held part: the own-expense
 * answer settles it (Track 83). Only the relocation part is answered from the saved relocation answer.
 */
export function relocationQuestionParts(question: string, options: { ownExpense?: boolean } = {}): { onSite: boolean; local: boolean; held: string | null } {
  const text = optionKey(question).replace(ROLE_LOCATED, " ");
  const onSite = RELOCATION_ON_SITE.test(text);
  const localWords = RELOCATION_LOCAL_WORDS.test(text);
  const disjunction = RELOCATION_DISJUNCTION.some((pattern) => pattern.test(text)) || RELOCATION_CONDITIONAL_LOCAL.some((pattern) => pattern.test(text));
  const local = localWords && disjunction;
  let held: string | null = null;
  if (RELOCATION_TEMPORARY.test(text) && !RELOCATION_FOR_PROGRAM.test(text)) held = "It asks about a temporary move.";
  else if (RELOCATION_LATER.test(text)) held = "It asks about a permanent move or one after the internship.";
  else if (!options.ownExpense && RELOCATION_SUPPORT.test(text)) held = "It also says who pays for the move or what support comes with it.";
  else if (RELOCATION_DATES.some((pattern) => pattern.test(text))) held = "It also asks about your availability on stated dates or for a stated length.";
  else if (RELOCATION_REMOTE.test(text)) held = "It also asks about remote work.";
  else if (localWords && !disjunction) held = "It also asks whether you already live nearby or can commute.";
  return { onSite, local, held };
}

const LOCAL = /\b(?:located|live|living|reside|residing|based)\b.{0,40}\b(?:in|near|within|close to|around)\b/;
// (Track 89) "Yes, I will arrange my own relocation to …".
const OWN = /\brelocat\w*\b.{0,60}\b(?:(?:my |your )?own (?:expense|cost)s?|without (?:relocation )?(?:assistance|support|reimbursement)|self[- ]funded)\b|\b(?:arrange|handle|pay for|cover|fund|manage) (?:my|your) own (?:relocation|move)\b/;
const NEGATED = /\b(?:not|unwilling|unable|cannot|can't|won't|will not)\b/;
// A willingness statement option ("I am willing to temporarily relocate") (Track 83).
const WILLING_TO_RELOCATE = /^(?:yes\b[\s,:;.–—-]*)?(?:i am|i'm|im|i would be|i'd be) (?:willing|able|open) to (?:temporarily )?relocat\w*\b/;

const isLocal = (key: string) => LOCAL.test(key) && !key.includes("relocat") && !/^no\b/.test(key) && !NEGATED.test(key);
const isOwn = (key: string) => OWN.test(key) && !NEGATED.test(key);

/**
 * The option of a combined "Are you located in or near the city? If not, are
 * you willing to relocate at your own expense?" question: "already located"
 * only when the profile's place is the posting's, else the own-expense option
 * when the saved answer is yes. A plain Yes/No list takes Yes only for a
 * saved yes; otherwise a saved yes takes the one option that states the
 * willingness ("I am willing to temporarily relocate", not negated) (Track 83).
 * Null otherwise (a saved no pauses; nothing is guessed).
 */
export function relocationOption(value: boolean, options: readonly string[], nearPosting: boolean): { option: string; local: boolean } | null {
  const keys = options.map(optionKey);
  const local = options.filter((_, index) => isLocal(keys[index]!));
  const own = options.filter((_, index) => isOwn(keys[index]!));
  const plain = local.length === 0 && own.length === 0;
  if (nearPosting) {
    if (local.length === 1) return { option: local[0]!, local: true };
    if (plain && value) {
      const yes = booleanOption(true, options);
      return yes ? { option: yes, local: false } : null;
    }
    return null;
  }
  if (!value) return null;
  if (own.length === 1) return { option: own[0]!, local: false };
  if (plain) {
    const yes = booleanOption(true, options);
    if (yes) return { option: yes, local: false };
  }
  const willing = options.filter((_, index) => WILLING_TO_RELOCATE.test(keys[index]!) && !NEGATED.test(keys[index]!));
  return willing.length === 1 ? { option: willing[0]!, local: false } : null;
}

const placeKey = (place: string) => place.replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");

/** Whether the profile's "City, Region" is the posting's one place, exactly ("Berkeley, CA" is not "Berkeley, California"). */
export function samePlace(current: string | undefined, postingLocations: readonly string[] | undefined): boolean {
  if (!current || !postingLocations || postingLocations.length !== 1) return false;
  const key = placeKey(current);
  return key.length > 0 && key === placeKey(postingLocations[0]!);
}

const MONTH_WORDS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// Graduation seasons as months: Spring April–June (semester and quarter ends), Summer July–August, Fall or Autumn September–December. Winter spans two years and is never read alone or first; as the second season of a pair ("Fall/Winter 2027") it adds no months.
const SEASONS: Record<string, [number, number]> = { spring: [4, 6], summer: [7, 8], fall: [9, 12], autumn: [9, 12] };
const TERM = /^(?:(spring|summer|fall|autumn)(?:\s*[\/-]\s*(spring|summer|fall|autumn|winter))?|(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?)\s+(20\d\d)(?:\s+(or later|or after|and later|and after|or earlier|or before|and earlier|and before))?$/;

// (Track 177) "2028 Spring", "2028 - Fall" (Activision-shaped): a year-first season term reads as "Spring 2028".
const YEAR_FIRST_TERM = /^(20\d\d)\s*[-,:]?\s*((?:spring|summer|fall|autumn)(?:\s*[\/-]\s*(?:spring|summer|fall|autumn|winter))?)$/;

const MONTH_ALT = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
const SEASON_ALT = "spring|summer|fall|autumn";
// (Track 79) "May/June 2028", "January - June 2028", "Spring 2028 (January - May)", "Summer 2028 (June or later)", "2029 or later", "After Spring 2028", "Before 2026".
const MONTH_PAIR = new RegExp(`^(${MONTH_ALT})\\.?\\s*\\/\\s*(${MONTH_ALT})\\.?\\s+(20\\d\\d)$`);
const MONTH_SPAN = new RegExp(`^(${MONTH_ALT})\\.?\\s*-\\s*(${MONTH_ALT})\\.?\\s+(20\\d\\d)$`);
const SEASON_SPAN = new RegExp(`^(${SEASON_ALT})\\s+(20\\d\\d)\\s*\\((${MONTH_ALT})\\.?\\s*-\\s*(${MONTH_ALT})\\.?\\)$`);
const SEASON_FROM = new RegExp(`^(${SEASON_ALT})\\s+(20\\d\\d)\\s*\\((${MONTH_ALT})\\.?\\s+(?:or|and)\\s+(?:later|after)\\)$`);
const OPEN_YEAR = /^(20\d\d)\s+(or later|or after|and later|and after|or earlier|or before|and earlier|and before)$/;
const AFTER_TERM = /^(?:after|later than)\s+(.+)$/;
const BEFORE_TERM = /^(?:before|earlier than|prior to)\s+(.+)$/;
const YEAR_ONLY = /^(20\d\d)$/;
// (Track 124) "05/2028" or "5/2028": one month.
const NUMERIC_MONTH_YEAR = /^(0?[1-9]|1[0-2])\s*\/\s*(20\d\d)$/;

/** A bare year ("2028") as its twelve months; only read inside an open or prefixed option. */
function yearMonths(key: string): { from: number; to: number } | null {
  const match = YEAR_ONLY.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  return { from: year * 12, to: year * 12 + 11 };
}

/** The months of the (Track 79) shapes TERM does not read; null otherwise. */
function extendedTermMonths(key: string): { from: number; to: number } | null {
  let match = MONTH_PAIR.exec(key) ?? MONTH_SPAN.exec(key);
  if (match) {
    const first = monthIndex(match[1]!);
    const last = monthIndex(match[2]!);
    const year = Number(match[3]);
    if (first < 0 || last < first) return null;
    return { from: year * 12 + first, to: year * 12 + last };
  }
  match = SEASON_SPAN.exec(key);
  if (match) {
    const year = Number(match[2]);
    const first = monthIndex(match[3]!);
    const last = monthIndex(match[4]!);
    if (first < 0 || last < first) return null;
    return { from: year * 12 + first, to: year * 12 + last };
  }
  match = SEASON_FROM.exec(key);
  if (match) {
    const year = Number(match[2]);
    const first = monthIndex(match[3]!);
    const last = SEASONS[match[1]!]![1] - 1;
    if (first < 0 || last < first) return null;
    return { from: year * 12 + first, to: year * 12 + last };
  }
  match = OPEN_YEAR.exec(key);
  if (match) {
    const year = Number(match[1]);
    return /earlier|before/.test(match[2]!) ? { from: -Infinity, to: year * 12 + 11 } : { from: year * 12, to: Infinity };
  }
  match = AFTER_TERM.exec(key);
  if (match) {
    const term = baseTermMonths(match[1]!) ?? yearMonths(match[1]!);
    return term && Number.isFinite(term.to) ? { from: term.to + 1, to: Infinity } : null;
  }
  match = BEFORE_TERM.exec(key);
  if (match) {
    const term = baseTermMonths(match[1]!) ?? yearMonths(match[1]!);
    return term && Number.isFinite(term.from) ? { from: -Infinity, to: term.from - 1 } : null;
  }
  match = NUMERIC_MONTH_YEAR.exec(key);
  if (match) {
    const month = Number(match[1]);
    const year = Number(match[2]);
    return { from: year * 12 + month - 1, to: year * 12 + month - 1 };
  }
  return null;
}

/**
 * The months (year * 12 + month - 1) a graduation term option covers: "Spring 2027", "Spring/Summer 2028", "Fall/Winter
 * 2027", "December 2027", "Dec 2027", "December 2028 or later", "Spring 2026 or earlier"; (Track 79) "May/June 2028",
 * "January – June 2028", "Spring 2028 (January - May)", "Summer 2028 (June or later)", "2029 or later", "After Spring
 * 2028", "Later than Summer 2028", "Before 2026", (Track 124) "05/2028"-style MM/YYYY, and any of these with another trailing parenthetical ("2026 or earlier
 * (already graduated …)"); (Track 177) year-first season terms ("2028 Spring"). Winter alone stays unread. Null when it names none.
 */
export function graduationTermMonths(option: string): { from: number; to: number } | null {
  const key = optionKey(option);
  const read = baseTermMonths(key) ?? extendedTermMonths(key);
  if (read) return read;
  const stripped = key.replace(/\s*\([^()]*\)\s*$/, "").trim();
  return stripped !== key && stripped ? baseTermMonths(stripped) ?? extendedTermMonths(stripped) : null;
}

function baseTermMonths(key: string): { from: number; to: number } | null {
  const yearFirst = YEAR_FIRST_TERM.exec(key);
  const match = TERM.exec(yearFirst ? `${yearFirst[2]} ${yearFirst[1]}` : key);
  if (!match) return null;
  const year = Number(match[4]);
  let first: number;
  let last: number;
  if (match[1]) {
    first = SEASONS[match[1]]![0];
    const second = match[2];
    if (second && second !== "winter") {
      const secondLast = SEASONS[second]![1];
      if (secondLast < first) return null;
      last = secondLast;
    } else {
      last = SEASONS[match[1]]![1];
    }
  } else {
    const word = match[3]!;
    const index = MONTH_WORDS.findIndex((name) => name.startsWith(word));
    if (index < 0) return null;
    first = last = index + 1;
  }
  const end = match[5] ?? "";
  const from = /earlier|before/.test(end) ? -Infinity : year * 12 + first - 1;
  const to = /later|after/.test(end) ? Infinity : year * 12 + last - 1;
  return { from, to };
}

/** The one term option holding a YYYY-MM-DD graduation date; null when fewer than two options name a term, or none or several hold it. */
export function graduationTermOption(options: readonly string[], date: string): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const value = Number(match[1]) * 12 + month - 1;
  // (Track 89) "When will you be graduating?" with "2026" … "2030": a bare year option is its twelve months here only.
  const parsed = options.map((option) => ({ option, months: graduationTermMonths(option) ?? yearMonths(optionKey(option)) }))
    .filter((entry): entry is { option: string; months: { from: number; to: number } } => entry.months !== null);
  if (parsed.length < 2) return null;
  const hits = parsed.filter(({ months }) => months.from <= value && value <= months.to);
  return hits.length === 1 ? hits[0]!.option : null;
}

/**
 * (Track 124) The offered terms all leave out the saved graduation date (Riot's years, Verkada's month spans): the
 * candidate decides. True when at least two options read as months (a term, a bare year, or a month-year range) and
 * none holds the YYYY-MM-DD date; false for an invalid date or fewer than two readable options.
 */
export function graduationOptionsMiss(options: readonly string[], date: string): boolean {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return false;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return false;
  const value = Number(match[1]) * 12 + month - 1;
  const ranges = options.map(graduationOptionMonths).filter((months): months is { from: number; to: number } => months !== null);
  return ranges.length >= 2 && ranges.every(({ from, to }) => value < from || to < value);
}

/** The months a graduation option covers as graduationOptionsMiss reads it (a term, a bare year, or a month-year range); null otherwise. */
function graduationOptionMonths(option: string): { from: number; to: number } | null {
  const key = optionKey(option);
  const months = graduationTermMonths(option) ?? yearMonths(key);
  if (months) return months;
  const range = DATE_RANGE.exec(key);
  if (!range) return null;
  const m1 = monthIndex(range[1]!);
  const m2 = monthIndex(range[3]!);
  if (m1 < 0 || m2 < 0) return null;
  const from = Number(range[2]) * 12 + m1;
  const to = Number(range[4]) * 12 + m2;
  return to >= from ? { from, to } : null;
}

const BARE_OTHER = /^other$/;
const PROMPT_ROW = /^(?:select(?: one)?|please select(?: one)?|choose(?: one)?)(?:\s*(?:\.\.\.|…))?$|^-+$/;

/**
 * (Track 141) The one bare "Other" of a graduation list whose every other option reads as months (a term, a bare year, or a
 * month-year range) and leaves out the saved date: Verkada's "Sept - Dec 2027 | … | Sept - Dec 2028 | Other" for a May 2029
 * graduation. Null when another option does not read, fewer than two read, one holds the date, or there is not exactly one "Other".
 */
export function graduationOtherOption(options: readonly string[], date: string): string | null {
  const rows = options.map((option) => ({ option, key: optionKey(option).replace(/[.:]+$/, "").trim() }))
    .filter(({ key }) => key !== "" && !PROMPT_ROW.test(key));
  const others = rows.filter(({ key }) => BARE_OTHER.test(key));
  if (others.length !== 1) return null;
  const terms = rows.filter(({ key }) => !BARE_OTHER.test(key)).map(({ option }) => option);
  if (terms.length < 2 || terms.some((option) => graduationOptionMonths(option) === null)) return null;
  return graduationOptionsMiss(terms, date) ? others[0]!.option : null;
}

// (Track 141) A high-school diploma option (also "… / GED", "or equivalency diploma"); never "Some High School", incomplete, or in progress.
const HIGH_SCHOOL_OPTION = /\b(?:high school|secondary school)\b/;
const HIGH_SCHOOL_PARTIAL = /\b(?:some|incomplete|no diploma|not (?:yet )?complet\w*|in progress|attending|current\w*|non-?graduate)\b/;
// An option a current university student could also take as their highest level ("Some College", "College coursework", "Currently enrolled").
const PARTIAL_COLLEGE = /\bsome (?:college|university|post-?secondary|higher education|undergraduate)\b|\b(?:college|university|undergraduate) (?:coursework|credits?)\b|\bcurrently (?:enrolled|attending)\b|\bin progress\b/;

/**
 * (Track 141) The one option naming a saved highest education level: today only "High School Diploma", only while the run's
 * graduation date is ahead. (Track 205) A list that also offers a partial-college option is decided only by the label's own rule:
 * when it tells a current student to select the highest degree received (highestEducationEnrolledInstruction) and the candidate
 * saved Yes to full-time enrollment, the partial-college options name no degree received and are set aside. Null otherwise, and
 * whenever not exactly one high-school diploma option is offered (the field pauses).
 */
export function highestEducationOption(value: string, options: readonly string[], graduationAhead: boolean, rule: { question?: string; enrolled?: boolean } = {}): string | null {
  if (value !== "High School Diploma" || !graduationAhead) return null;
  const rows = options.map((option) => ({ option, key: optionKey(option) }));
  const instructed = rule.enrolled === true && rule.question !== undefined && highestEducationEnrolledInstruction(rule.question);
  if (!instructed && rows.some(({ key }) => PARTIAL_COLLEGE.test(key))) return null;
  const hits = rows.filter(({ key }) => HIGH_SCHOOL_OPTION.test(key) && !HIGH_SCHOOL_PARTIAL.test(key));
  return hits.length === 1 ? hits[0]!.option : null;
}

/** (Track 205) Whether a list offers an option a current university student could also take as their highest level. */
function offersPartialCollege(options: readonly string[]): boolean {
  return options.some((option) => PARTIAL_COLLEGE.test(optionKey(option)));
}

/** (Track 124) a graduation date asked for a master's or doctoral degree is not a bachelor's student's saved graduation date. */
export function otherDegreeGraduationQuestion(question: string, degreeLevel: "bachelor" | null): boolean {
  if (degreeLevel !== "bachelor") return false;
  const asked = optionKey(question);
  return /\b(?:master'?s?|mba|doctor\w*|ph\.?\s?d|graduate (?:degree|program|school|studies))\b/.test(asked) && !/\b(?:bachelor'?s?|undergrad\w*)\b/.test(asked);
}

const MONTH = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const DATE_RANGE = new RegExp(`\\b${MONTH}\\.?\\s+(20\\d\\d)\\s*(?:-|to|through)\\s*${MONTH}\\.?\\s+(20\\d\\d)\\b`);

function monthIndex(word: string): number {
  return MONTH_WORDS.findIndex((name) => name.startsWith(word));
}

/** The degree level an option names ("Bachelors - Junior", "Masters - 1st Year", "Doctorate Student"); null when it names none. */
function optionDegreeLevel(key: string): "bachelor" | "master" | "doctorate" | null {
  if (/\b(?:bachelor'?s?|undergrad\w*)\b/.test(key)) return "bachelor";
  if (/\b(?:master'?s?|mba)\b/.test(key)) return "master";
  if (/\b(?:doctor\w*|ph\.?\s?d)\b/.test(key)) return "doctorate";
  return null;
}

/**
 * The one degree-and-range option ("Bachelors - Junior (December 2027 - June 2028)") of the profile degree's level
 * whose month range holds a YYYY-MM-DD graduation date (Track 57); null when fewer than two options name a range,
 * the options name levels and the profile's level is unknown, or none or several hold it.
 */
export function graduationRangeOption(options: readonly string[], date: string, level: "bachelor" | null): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(date);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const value = Number(match[1]) * 12 + month - 1;
  const parsed: { option: string; from: number; to: number; level: "bachelor" | "master" | "doctorate" | null }[] = [];
  for (const option of options) {
    const key = optionKey(option);
    const range = DATE_RANGE.exec(key);
    if (!range) continue;
    const m1 = monthIndex(range[1]!);
    const m2 = monthIndex(range[3]!);
    if (m1 < 0 || m2 < 0) continue;
    const from = Number(range[2]) * 12 + m1;
    const to = Number(range[4]) * 12 + m2;
    if (to < from) continue;
    parsed.push({ option, from, to, level: optionDegreeLevel(key) });
  }
  if (parsed.length < 2) return null;
  const kept = parsed.some((entry) => entry.level !== null) ? parsed.filter((entry) => level !== null && entry.level === level) : parsed;
  const hits = kept.filter(({ from, to }) => from <= value && value <= to);
  return hits.length === 1 ? hits[0]!.option : null;
}

/** The option a saved fact picks by its rule, with the reason shown; null when the rule does not decide. */
export function factOption(key: string, value: boolean | string, options: readonly string[], context: FactOptionContext): { option: string; reason: string } | null {
  if (key === "salary_expectation_rule" && value === "posting_pay_hourly") {
    const option = agreeOption(options);
    return option ? { option, reason: "Your salary rule is the posting's stated pay, so you agree with its advertised range." } : null;
  }
  if (key === "willing_to_relocate_at_own_expense" && typeof value === "boolean") {
    const picked = relocationOption(value, options, context.nearPosting);
    if (!picked) return null;
    return {
      option: picked.option,
      reason: picked.local ? "Your saved current location is the posting's location." : "You are willing to relocate at your own expense (your saved answer)."
    };
  }
  if (key === "available_start_date" && typeof value === "string") {
    const picked = context.today ? startBucketOption(options, value, context.today) : null;
    if (picked) return { option: picked.option, reason: `Your available start date is ${picked.days} days from today, which falls in "${picked.option}".` };
    // (Track 124) A dated session list: the one session inside the saved window.
    const session = context.window ? startDateSessionOption(options, context.window) : null;
    if (session) return { option: session, reason: "The one offered session that lies inside your saved availability (start and end dates)." };
    const month = startMonthOption(options, value);
    return month ? { option: month, reason: `Your saved available start date is in ${month}.` } : null;
  }
  if (key === "willing_background_check" && typeof value === "boolean") {
    const option = booleanOption(value, options);
    return option ? { option, reason: "A remembered fact matches one of the offered options." } : null;
  }
  if (key === "requires_sponsorship" && value === false) {
    const option = sponsorshipDenialOption(options, context.citizen === true);
    return option ? { option, reason: `Your saved sponsorship answer picks "${option}".` } : null;
  }
  if (key === "requires_sponsorship") return null;
  if (key === "graduation_date" && typeof value === "string") {
    const compared = context.question ? graduationComparison(context.question, value) : null;
    if (compared !== null) {
      const option = booleanOption(compared.answer, options);
      return option ? { option, reason: `Your graduation date is ${compared.answer ? "" : "not "}${compared.relation} ${compared.term}.` } : null;
    }
    const option = graduationTermOption(options, value) ?? graduationRangeOption(options, value, context.degreeLevel ?? null);
    if (option) return { option, reason: `Your graduation date falls in "${option}".` };
    const month = context.question && isGraduationMonthQuestion(context.question) ? graduationMonthOption(options, value) : null;
    if (month) return { option: month, reason: `Your graduation month is "${month}".` };
    // (Track 141) Every offered term leaves out the date and the list offers one bare "Other".
    const other = graduationOtherOption(options, value);
    if (other) return { option: other, reason: `None of the offered terms holds your graduation date, so "${other}".` };
    const near = context.closest ? closestGraduationOption(options, value) : null;
    return near ? { option: near, reason: `"${near}" is the closest offered date to your graduation date.` } : null;
  }
  if ((key === "sat_score" || key === "act_score") && typeof value === "string") {
    if (context.question && isStandardizedTestTypeQuestion(context.question)) {
      const option = testTypeOption(key === "sat_score" ? "sat" : "act", options);
      return option ? { option, reason: `You saved ${key === "sat_score" ? "an SAT" : "an ACT"} score.` } : null;
    }
    const score = Number(value);
    const option = Number.isFinite(score) ? numericRangeOption(score, onTestScale(options, key === "sat_score" ? 1600 : 36)) : null;
    return option ? { option, reason: `Your saved ${key === "sat_score" ? "SAT" : "ACT"} score falls in "${option}".` } : null;
  }
  if (key === "act_taken") {
    const option = value === false ? notTakenOption(options) : null;
    return option ? { option, reason: "You have not taken the ACT (your saved answer)." } : null;
  }
  if (key === "county" && typeof value === "string") {
    const option = countyOption(value, options, context.regionCode);
    return option ? { option, reason: "The county of your saved address." } : null;
  }
  if (key === "prior_internships_count" && typeof value === "string" && /^\d{1,2}$/.test(value)) {
    const count = Number(value);
    const threshold = context.question ? priorInternshipThreshold(context.question) : null;
    if (threshold !== null) {
      const option = booleanOption(count >= threshold, options);
      return option ? { option, reason: "Read from your saved number of previous internships." } : null;
    }
    const option = internshipCountOption(count, options);
    return option ? { option, reason: `Your saved number of previous internships falls in "${option}".` } : null;
  }
  if (key === "highest_education_completed" && typeof value === "string") {
    // (Track 216) "Do you have a high school diploma or GED?" and "Have you completed your undergraduate or graduate degree?".
    const completion = context.question ? educationCompletionQuestion(context.question) : null;
    if (completion) {
      const option = educationCompletionOption(completion, value, options, { graduationAhead: context.graduationAhead === true, degreeLevel: context.degreeLevel ?? null });
      return option
        ? {
            option,
            reason: completion === "high_school"
              ? "Your saved highest level of education completed is a high-school diploma or higher."
              : "Your saved highest level of education completed is a high-school diploma, your degree is a bachelor's still in progress, and your graduation date is ahead."
          }
        : null;
    }
    const option = highestEducationOption(value, options, context.graduationAhead === true, { question: context.question, enrolled: context.enrolled === true });
    if (!option) return null;
    return {
      option,
      reason: offersPartialCollege(options)
        ? "Your saved highest level of education completed: the question tells a current student to select the highest degree received, you saved that you are enrolled full-time, and your graduation date is still ahead."
        : "Your saved highest level of education completed, while your graduation date is still ahead."
    };
  }
  return null;
}

/** (Track 87) A question's text with trailing marks and a time tail ("before this summer", "so far") cut, for the internship-count wordings. */
function internshipQuestionText(question: string): string {
  return optionKey(question)
    .replace(/[\s*:?.!]+$/, "")
    .replace(/\s+(?:before|prior to) (?:this|the|next) (?:summer|year|internship|application|term)$/, "")
    .replace(/\s+(?:so far|to date|in total|previously|before|in the past|until now)$/, "")
    .trim();
}

// (Track 87) "How many internships have you completed (before this summer)?", "Number of prior internships". Any other
// qualifier (technical, paid, at a company, in a field, co-ops or jobs) changes the count, so it is not read.
const INTERNSHIP_COUNT_QUESTION = [
  /^how many (?:(?:previous|prior|past|total) )?internships? (?:have you (?:ever )?(?:completed|done|had|held|participated in)|did you (?:complete|do|have)|have you)$/,
  /^(?:(?:total )?number|#|no\.?) of (?:(?:previous|prior|past|completed) )?internships?(?: completed)?$/
];
// (Track 87) "Have you completed at least one previous internship?", "Have you ever interned before?", "Do you have any
// prior internship experience?". The same qualifiers as above are not read.
const PRIOR_INTERNSHIP_YES_NO = [
  /^(?:have you|did you) (?:ever |previously |already )?(?:completed|complete|done|do|had|have|held|participated in|participate in) (at least (?:one|1|two|2|three|3)|an|a|any) (?:(?:previous|prior|past|other) )?internships?(?: experience)?$/,
  /^have you (?:ever |previously )?interned$/,
  /^do you have (?:any |an? )?(?:(?:previous|prior|past) )?internship experience$/
];
const THRESHOLD_WORDS: Record<string, number> = { one: 1, "1": 1, two: 2, "2": 2, three: 3, "3": 3 };

/** (Track 87) Whether a label asks how many internships the candidate completed before, with no other qualifier. */
export function isPriorInternshipCountQuestion(question: string): boolean {
  const text = internshipQuestionText(question);
  return INTERNSHIP_COUNT_QUESTION.some((pattern) => pattern.test(text));
}

/**
 * (Track 87) The number of previous internships a Yes/No question asks for ("at least one previous internship" is 1,
 * "at least two" is 2, "an internship" or "any internship experience" is 1); null when the label is not such a question.
 */
export function priorInternshipThreshold(question: string): number | null {
  const text = internshipQuestionText(question);
  for (const pattern of PRIOR_INTERNSHIP_YES_NO) {
    const match = pattern.exec(text);
    if (!match) continue;
    const words = /^at least (\w+)$/.exec(match[1] ?? "");
    return words ? THRESHOLD_WORDS[words[1]!] ?? null : 1;
  }
  return null;
}

const COUNT_WORDS: Record<string, string> = { none: "0", zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5" };

/**
 * (Track 87) The one count option holding the saved number of previous internships ("0", "None", "1", "2", "3+",
 * "3 or more", "1-2", "More than 3"; a trailing "internship(s)" is dropped). Null when fewer than two options name a
 * count, or none or several hold it.
 */
export function internshipCountOption(count: number, options: readonly string[]): string | null {
  const read = options.map((option) => {
    const text = optionKey(option).replace(/\s+internships?$/, "").replace(/\b(none|zero|one|two|three|four|five)\b/g, (word) => COUNT_WORDS[word]!);
    return { option, range: numericRange(text) };
  }).filter((entry): entry is { option: string; range: NonNullable<ReturnType<typeof numericRange>> } => entry.range !== null);
  if (read.length < 2) return null;
  const hits = read.filter(({ range }) =>
    (range.minOpen ? count > range.min : count >= range.min) && (range.maxOpen ? count < range.max : count <= range.max));
  return hits.length === 1 ? hits[0]!.option : null;
}

const NOT_TAKEN = /\b(?:did not|didn'?t|have not|haven'?t|never) (?:take|taken|took)\b|\bnot taken\b|\b(?:do not|don'?t) have (?:an? )?(?:act )?(?:score|scores)\b|\bno (?:act )?scores?\b|^(?:n\/?a|none|not applicable)\b/;

/** (Track 83) The one option saying the test was not taken ("Did not take/Do not recall", "I don't have ACT score", "N/A"); null when none or several. */
function notTakenOption(options: readonly string[]): string | null {
  const hits = options.filter((option) => NOT_TAKEN.test(optionKey(option)));
  return hits.length === 1 ? hits[0]! : null;
}

const COUNTY_SUFFIX = /\s+(?:county|parish)$/;
const STATE_SUFFIX = /,\s*([a-z]{2})$/;

/**
 * (Track 83) The one option naming the saved county ("Fixture", "Fixture County", "Fixture, CA"). An option with a
 * ", XX" state suffix matches only when the profile's state is known and is XX. Null when none or several match.
 */
function countyOption(value: string, options: readonly string[], regionCode: string | undefined): string | null {
  const name = optionKey(value).replace(COUNTY_SUFFIX, "").trim();
  if (!name) return null;
  const region = regionCode?.trim().toLocaleLowerCase("en-US");
  const hits = options.filter((option) => {
    let text = optionKey(option);
    const state = STATE_SUFFIX.exec(text);
    if (state) {
      if (!region || state[1] !== region) return false;
      text = text.slice(0, state.index).trim();
    }
    return text.replace(COUNTY_SUFFIX, "").trim() === name;
  });
  return hits.length === 1 ? hits[0]! : null;
}

const STATED_MONTH = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
const STATED_WORD_DATE = new RegExp(`\\b(${STATED_MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "g");
const STATED_SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;

function isoDate(year: number, month: number, day: number): string | null {
  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return utcDay(iso) === null ? null : iso;
}

/**
 * (Track 83) The date range a question states: exactly two full dates with years ("May 24, 2027 - August 13, 2027",
 * "5/24/2027 to 8/13/2027"), as ISO dates. Null when there are not exactly two, a date is invalid, or the end is
 * before the start.
 */
export function statedDateRange(question: string): { from: string; to: string } | null {
  const text = optionKey(question);
  const found: { index: number; iso: string | null }[] = [];
  for (const match of text.matchAll(STATED_WORD_DATE)) {
    const word = match[1]!;
    const month = MONTH_WORDS.findIndex((name) => name.startsWith(word.slice(0, 3))) + 1;
    found.push({ index: match.index, iso: month > 0 ? isoDate(Number(match[3]), month, Number(match[2])) : null });
  }
  for (const match of text.matchAll(STATED_SLASH_DATE)) {
    found.push({ index: match.index, iso: isoDate(Number(match[3]), Number(match[1]), Number(match[2])) });
  }
  if (found.length !== 2) return null;
  found.sort((left, right) => left.index - right.index);
  const [from, to] = [found[0]!.iso, found[1]!.iso];
  if (!from || !to || to < from) return null;
  return { from, to };
}

const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const STATED_LENGTH = new RegExp(`\\b(\\d{1,2}|${NUMBER_WORDS.join("|")})[- ]?(week|month)s?\\b`, "g");

/** (Track 83) The length a question states ("12-week", "10 weeks", "three months") in days (a week is 7, a month 30); null when none or several. */
export function statedLengthDays(question: string): number | null {
  const matches = [...optionKey(question).matchAll(STATED_LENGTH)];
  if (matches.length !== 1) return null;
  const count = /^\d+$/.test(matches[0]![1]!) ? Number(matches[0]![1]) : NUMBER_WORDS.indexOf(matches[0]![1]!) + 1;
  if (count < 1) return null;
  return count * (matches[0]![2] === "week" ? 7 : 30);
}

// "may" counts only before a day or year, so the verb "you may" is not a date word.
const DATE_WORDS = /\b(?:january|february|march|april|june|july|august|september|sept|october|november|december)\b|\bmay\s+\d|\b20\d\d\b/;

/** (Track 160) Whether a question names a month, a day of May, or a 20xx year (the date words availabilityWindowHold reads). */
export function mentionsDates(question: string): boolean {
  return DATE_WORDS.test(optionKey(question));
}

const OUTSIDE_WINDOW = "It states dates outside your saved availability, or your availability dates are not saved.";
const LENGTH_NOT_COVERED = "It states a length your saved availability does not cover.";
const DATES_UNREAD = "It states dates the agent cannot compare with your saved availability.";

/**
 * (Track 83) Why a saved full-time availability answer does not answer this question, or null. A stated date range
 * must fall inside the saved start..end window, a stated length must fit in it, and any other date words hold. A
 * saved No answers only a question without dates, a length, or date words.
 */
export function availabilityWindowHold(question: string, window: { start: string | null; end: string | null }, value: boolean): string | null {
  const range = statedDateRange(question);
  const length = range ? null : statedLengthDays(question);
  const dateWords = !range && length === null && DATE_WORDS.test(optionKey(question));
  if (!value) return range ? OUTSIDE_WINDOW : length !== null ? LENGTH_NOT_COVERED : dateWords ? DATES_UNREAD : null;
  const start = window.start ? utcDay(window.start) : null;
  const end = window.end ? utcDay(window.end) : null;
  if (range) return start !== null && end !== null && window.start! <= range.from && range.to <= window.end! ? null : OUTSIDE_WINDOW;
  if (length !== null) return start !== null && end !== null && end - start + 1 >= length ? null : LENGTH_NOT_COVERED;
  return dateWords ? DATES_UNREAD : null;
}

/** (Track 79) "Test type", "Score type", "Which standardized test did you take?": which test a score is for. */
export const STANDARDIZED_TEST_TYPE = /\b(?:standardized )?test (?:score )?type\b|\bscore type\b|\bwhich (?:standardized )?test (?:did|have) you (?:take|taken)\b|\bwhich standardized test\b/i;

export function isStandardizedTestTypeQuestion(question: string): boolean {
  return STANDARDIZED_TEST_TYPE.test(optionKey(question));
}

/** The one option that is exactly "SAT" (or "ACT"); null when none, several, or any option names both tests or "Both". */
function testTypeOption(test: "sat" | "act", options: readonly string[]): string | null {
  const keys = options.map((option) => optionKey(option).replace(/[.!]$/, ""));
  if (keys.some((key) => /\bboth\b|\bsat\b.*\bact\b|\bact\b.*\bsat\b/.test(key))) return null;
  const hits = options.filter((_, index) => keys[index] === test);
  return hits.length === 1 ? hits[0]! : null;
}

const NUMBER = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const NUMERIC_BETWEEN = new RegExp(`^${NUMBER}\\s*(?:-|to)\\s*${NUMBER}$`);
const NUMERIC_BELOW = new RegExp(`^(?:<\\s*|under |below |less than )${NUMBER}$`);
const NUMERIC_ABOVE = new RegExp(`^(?:>\\s*|above |more than |over )${NUMBER}$`);
const NUMERIC_AT_LEAST = new RegExp(`^${NUMBER}\\s*(?:\\+|or (?:more|higher|above)|and (?:above|higher|up))$`);

const NUMERIC_EXACT = new RegExp(`^${NUMBER}$`);
const toNumber = (text: string) => Number(text.replace(/,/g, ""));

/** The range a numeric bucket option names ("1200 - 1390", "1200–1390", "1400 to 1600", "<1000", "Under 1000", ">1500", "1500+", "1500 or more", or a plain "31"; a trailing "out of 1600" is dropped); null otherwise. */
export function numericRange(option: string): { min: number; max: number; minOpen?: true; maxOpen?: true } | null {
  // "1550-1599 out of 1600", "34 out of 36": the scale is not part of the bucket.
  const key = optionKey(option).replace(/\s+out of \d[\d,]*$/, "");
  let match = NUMERIC_BETWEEN.exec(key);
  if (match) {
    const min = toNumber(match[1]!);
    const max = toNumber(match[2]!);
    return min <= max ? { min, max } : null;
  }
  match = NUMERIC_BELOW.exec(key);
  if (match) return { min: -Infinity, max: toNumber(match[1]!), maxOpen: true };
  match = NUMERIC_ABOVE.exec(key);
  if (match) return { min: toNumber(match[1]!), max: Infinity, minOpen: true };
  match = NUMERIC_AT_LEAST.exec(key);
  if (match) return { min: toNumber(match[1]!), max: Infinity };
  // A plain number ("31" on an ACT list) is that one value.
  match = NUMERIC_EXACT.exec(key);
  if (match) return { min: toNumber(match[1]!), max: toNumber(match[1]!) };
  return null;
}

/** (Track 89) A list with both the 1600 and the 2400 SAT scale: only the options on the saved test's own scale ("out of 1600"), when some option states it. */
function onTestScale(options: readonly string[], max: number): readonly string[] {
  const scaled = (option: string) => /\bout of (\d[\d,]*)$/.exec(optionKey(option));
  if (!options.some((option) => scaled(option)?.[1]?.replace(/,/g, "") === String(max))) return options;
  return options.filter((option) => {
    const stated = scaled(option);
    return !stated || stated[1]!.replace(/,/g, "") === String(max);
  });
}

/** (Track 79) The one bucket option holding a number; null when fewer than two options name a range, or none or several hold it. */
export function numericRangeOption(value: number, options: readonly string[]): string | null {
  const parsed = options.map((option) => ({ option, range: numericRange(option) }))
    .filter((entry): entry is { option: string; range: NonNullable<ReturnType<typeof numericRange>> } => entry.range !== null);
  if (parsed.length < 2) return null;
  const hits = parsed.filter(({ range }) =>
    (range.minOpen ? value > range.min : value >= range.min) && (range.maxOpen ? value < range.max : value <= range.max));
  return hits.length === 1 ? hits[0]!.option : null;
}

const COMPARED_TERM = String.raw`((?:(?:${MONTH_ALT})\.? |(?:${SEASON_ALT}) )?20\d\d)`;
const GRADUATION_RELATION = new RegExp(String.raw`\bgraduat(?:e|ing) (before|after|by|prior to|no later than|no earlier than) (?:the )?${COMPARED_TERM}\b`, "g");
const GRADUATION_OPEN_YEAR = /\bgraduation date (?:is )?in (20\d\d) or (later|after|earlier|before)\b/g;
const NOT_THE_DEGREE = /\b(?:master'?s?|graduate student|ph\.?\s?d|high school|full[- ]?time|start\w*|offer)\b/;

/**
 * (Track 79) Whether a YYYY-MM-DD graduation date makes a graduation comparison true: "Will you be graduating before
 * September 2027?", "… graduate by Spring 2028?", "Is your expected graduation date in 2028 or later?". Null when the
 * question makes no such comparison, makes two, or is about another degree, a full-time start, or an offer.
 */
export function graduationComparison(question: string, isoDate: string): { answer: boolean; relation: string; term: string } | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const value = Number(match[1]) * 12 + month - 1;
  const text = optionKey(question);
  if (NOT_THE_DEGREE.test(text)) return null;
  const relations = [...text.matchAll(GRADUATION_RELATION)];
  const years = [...text.matchAll(GRADUATION_OPEN_YEAR)];
  // One comparison naming one year ("… after 2029 but before 2031" makes two).
  if (relations.length + years.length !== 1 || (text.match(/\b20\d\d\b/g) ?? []).length !== 1) return null;
  if (years.length === 1) {
    const year = Number(years[0]![1]);
    const later = /later|after/.test(years[0]![2]!);
    return { answer: later ? value >= year * 12 : value <= year * 12 + 11, relation: "in", term: `${year} or ${later ? "later" : "earlier"}` };
  }
  const relation = relations[0]![1]!;
  const termText = relations[0]![2]!;
  const term = baseTermMonths(termText) ?? yearMonths(termText);
  if (!term) return null;
  const answer = relation === "before" || relation === "prior to" ? value < term.from
    : relation === "after" ? value > term.to
    : relation === "no earlier than" ? value >= term.from
    : value <= term.to;
  return { answer, relation, term: termText };
}

/** (Track 79) For a "Select the closest date" list: the one single-month option within two months of the date that is nearest it; null on a tie or when none is that near. */
export function closestGraduationOption(options: readonly string[], isoDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const value = Number(match[1]) * 12 + month - 1;
  const months = options.map((option) => ({ option, months: graduationTermMonths(option) }))
    .filter((entry): entry is { option: string; months: { from: number; to: number } } => entry.months !== null && entry.months.from === entry.months.to);
  if (months.length < 2) return null;
  const near = months.map((entry) => ({ option: entry.option, distance: Math.abs(entry.months.from - value) })).filter((entry) => entry.distance <= 2);
  if (near.length === 0) return null;
  const best = Math.min(...near.map((entry) => entry.distance));
  const hits = near.filter((entry) => entry.distance === best);
  return hits.length === 1 ? hits[0]!.option : null;
}
