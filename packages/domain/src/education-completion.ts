import { HIGHEST_EDUCATION_LEVELS } from "./candidate-facts";
import { isDeclineOption } from "./decline-option";
import { booleanOption } from "./standard-answers";

/**
 * (Track 216) Two education-completion questions the saved highest level of education completed settles:
 * "Do you have a high school diploma or GED?" (any saved level is a high-school diploma or higher, so Yes) and
 * "Have you completed your undergraduate or graduate degree?" (a saved high-school level, a bachelor's degree, and a
 * graduation date still ahead mean the undergraduate degree is in progress). A plain "Do you have a high school diploma?"
 * without the GED or equivalency alternative is not read: a saved level does not say which credential was earned.
 */
export type EducationCompletionQuestion = "high_school" | "undergraduate_degree";

const HIGH_SCHOOL_OR_EQUIVALENT = /^(?:do you (?:currently )?(?:have|hold|possess)|have you (?:earned|received|obtained|completed|attained)|did you (?:earn|receive|obtain|complete))\s+(?:a|an|your)\s+high school (?:diploma|degree)\s*(?:,|\/|or)\s*(?:a |an |the |its )?(?:ged|g\.e\.d\.?|equivalent|equivalency(?: diploma| certificate)?|high school equivalency(?: diploma| certificate)?)\s*\??$/;
const GRADUATED_OR_GED = /^(?:have you|did you) (?:graduated?|completed|finished) (?:from )?high school or (?:obtained|earned|received) (?:a |an |the |its )?(?:ged|equivalent|equivalency(?: diploma)?)\s*\??$/;
const UNDERGRADUATE_COMPLETED = /^have you (?:completed|finished|earned|received) (?:your|a) (?:undergraduate|bachelor'?s?)(?: degree)?(?: or (?:graduate|master'?s?|advanced))? degree\s*\??$/;

/** Text compared: NFKC, lower case, straight apostrophes, whitespace collapsed, a leading number and a trailing "*" removed. */
function textKey(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\*$/, "")
    .replace(/^\d+[.)]\s*/, "")
    .trim();
}

/** (Track 216) Which education-completion question the text asks, or null. */
export function educationCompletionQuestion(question: string): EducationCompletionQuestion | null {
  const text = textKey(question);
  if (text.length > 200) return null;
  if (HIGH_SCHOOL_OR_EQUIVALENT.test(text) || GRADUATED_OR_GED.test(text)) return "high_school";
  if (UNDERGRADUATE_COMPLETED.test(text)) return "undergraduate_degree";
  return null;
}

const UNDERGRADUATE_IN_PROGRESS = /\bundergraduate\b|\bbachelor'?s?\b/;
const IN_PROGRESS = /\bin progress\b|\bpursuing\b|\bcurrently enrolled\b/;

/**
 * (Track 216) The one option the saved highest level of education completed picks for an education-completion question,
 * or null (the field pauses). A decline option is never chosen.
 */
export function educationCompletionOption(
  kind: EducationCompletionQuestion,
  savedLevel: string,
  options: readonly string[],
  context: { graduationAhead: boolean; degreeLevel: "bachelor" | null }
): string | null {
  const offered = options.filter((option) => !isDeclineOption(option));
  if (kind === "high_school") {
    return (HIGHEST_EDUCATION_LEVELS as readonly string[]).includes(savedLevel) ? booleanOption(true, offered) : null;
  }
  if (savedLevel !== "High School Diploma" || !context.graduationAhead || context.degreeLevel !== "bachelor") return null;
  const rows = offered.map((option) => ({ option, key: textKey(option) }));
  const inProgress = rows.filter(({ key }) => /^no\b/.test(key) && UNDERGRADUATE_IN_PROGRESS.test(key) && IN_PROGRESS.test(key));
  if (inProgress.length === 1) return inProgress[0]!.option;
  if (inProgress.length > 1 || rows.some(({ key }) => /\bin progress\b/.test(key))) return null;
  return booleanOption(false, offered);
}
