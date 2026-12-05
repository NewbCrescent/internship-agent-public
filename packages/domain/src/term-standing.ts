import type { TargetTerm } from "./application-target";

/**
 * (Track 169) Class standing at the start of a summer internship, worked out deterministically from the graduation
 * date of the profile the run applies with and the posting's stated summer term. The candidate, 2026-12-05: "For 2027
 * summer, if I am turning in my resume that says graduation date 2028, then yes." So a May 2028 graduate is a rising
 * senior in summer 2027 (junior year completed), and a May 2029 graduate a rising junior. Only a spring graduation and
 * a summer term are settled; anything else asks. Track 166's span refusal of model-derived time-relative standing still
 * applies: this rule is the only path that answers these questions, and only when the posting states its term.
 */

type Season = TargetTerm["season"];

const TITLE_SEASON_YEAR = /\b(summer|fall|autumn|winter|spring)\s*'?\s*(20\d\d|\d\d)\b/g;
const TEXT_SEASON_YEAR = /\b(summer|fall|autumn|winter|spring)\s+(?:of\s+)?(20\d\d)\b|\b(summer|fall|autumn|winter|spring)\s*'(\d\d)\b/g;
const BARE_SEASON = /\b(summer|fall|autumn|winter|spring)\b/g;

function seasonOf(word: string): Season {
  return (word === "autumn" ? "fall" : word) as Season;
}

function distinctTerms(terms: TargetTerm[]): TargetTerm[] {
  const seen = new Map<string, TargetTerm>();
  for (const term of terms) seen.set(`${term.season}-${term.year}`, term);
  return [...seen.values()];
}

/**
 * The one season and year a posting states: from the title when the title names exactly one season-year, else from
 * the text when the text names exactly one (and the title names no other bare season). Null when none or several.
 */
export function statedPostingTerm(title: string, text: string): TargetTerm | null {
  const lowerTitle = title.toLocaleLowerCase("en-US");
  const titleTerms = distinctTerms([...lowerTitle.matchAll(TITLE_SEASON_YEAR)].map((match) => ({
    season: seasonOf(match[1]!),
    year: Number.parseInt(match[2]!.length === 2 ? `20${match[2]}` : match[2]!, 10)
  })));
  if (titleTerms.length === 1) return titleTerms[0]!;
  if (titleTerms.length > 1) return null;
  const lowerText = text.toLocaleLowerCase("en-US");
  const textTerms = distinctTerms([...lowerText.matchAll(TEXT_SEASON_YEAR)].map((match) => {
    const season = match[1] ?? match[3]!;
    const year = match[2] ?? `20${match[4]!}`;
    return { season: seasonOf(season), year: Number.parseInt(year, 10) };
  }));
  if (textTerms.length !== 1) return null;
  const term = textTerms[0]!;
  const titleSeasons = [...lowerTitle.matchAll(BARE_SEASON)].map((match) => seasonOf(match[1]!));
  if (titleSeasons.some((season) => season !== term.season)) return null;
  return term;
}

/**
 * The year of study a bachelor's student enters in the fall after a summer term: 4 (rising senior), 3 (rising junior)
 * or 2 (rising sophomore). Null for a non-summer term, a graduation month outside April to June, or a graduation not
 * one to three years after the summer.
 */
export function enteringYearAtSummer(graduationDate: string, term: TargetTerm): 2 | 3 | 4 | null {
  if (term.season !== "summer") return null;
  const match = /^(\d{4})-(\d{2})/.exec(graduationDate);
  if (!match) return null;
  const month = Number.parseInt(match[2]!, 10);
  if (month < 4 || month > 6) return null;
  const left = Number.parseInt(match[1]!, 10) - term.year;
  if (left === 1) return 4;
  if (left === 2) return 3;
  if (left === 3) return 2;
  return null;
}

export type TermStandingQuestion = { kind: "completed"; year: 1 | 2 | 3 | 4 } | { kind: "entering"; year: 2 | 3 | 4 } | { kind: "standing" };

const NEGATED = /\bnot\b|n't\b|\bnever\b|\bno longer\b|\bunless\b|\bexcept\b/;
const GRADUATE = /\bgraduate (?:student|program|school|degree)s?\b|\bgrad students?\b|\bmaster'?s\b|\bph\.?\s?d\b|\bmba\b|\bdoctora\w*|\bpost-?grad\w*|\balready graduated\b|\bhigh school\b/;
const MONTH = /\b(?:january|february|march|april|june|july|august|september|october|november|december)\b|\bmay\s+(?:\d|20\d\d)/;
const YEAR_WORD = /\b(?:(first|second|third|fourth|final)[- ]year|(freshman|sophomore|junior|senior)s?)\b/g;
const YEAR_NUMBER: Record<string, 1 | 2 | 3 | 4> = {
  freshman: 1, first: 1, sophomore: 2, second: 2, junior: 3, third: 3, senior: 4, fourth: 4, final: 4,
  one: 1, two: 2, three: 3, four: 4, "1": 1, "2": 2, "3": 3, "4": 4
};

const COMPLETED = /\b(?:have you|will you have|you will have|will have)(?: successfully)? (?:completed|finished) (?:at least )?(?:your |the )?(?:(freshman|sophomore|junior|senior|first|second|third|fourth|final) year|(one|two|three|four|[1-4]) (?:full )?(?:academic )?years? (?:of|at) (?:your )?(?:college|university|undergraduate|undergrad|school|study|studies|coursework))\b/;
const ENTERING = /\b(?:entering|going into|starting|beginning|heading into) (?:your |the |their )?(sophomore|junior|senior|second|third|fourth|final) year\b/;
const RISING = /\brising (sophomore|junior|senior|second[- ]year|third[- ]year|fourth[- ]year)\b/;
const WILL_BE = /\bwill you be (?:a |an )?(sophomore|junior|senior|second[- ]year|third[- ]year|fourth[- ]year|final[- ]year)\b/;
const STANDING_NOUN = /\b(?:class standing|class level|year in school|year of study|year in (?:college|university)|school year|academic year)\b/;

function normalized(question: string): string {
  return question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

function yearOf(word: string): 1 | 2 | 3 | 4 {
  return YEAR_NUMBER[word.split(/[- ]/)[0]!]!;
}

function enteringOf(word: string): 2 | 3 | 4 | null {
  const year = yearOf(word);
  return year === 1 ? null : year;
}

/**
 * Which class-standing question this is, read at the start of a summer internship, or null when the rule does not
 * settle it: a non-summer term, a negated or graduate-level question, a month, another year or season, several
 * questions, several years of study, or a present-only wording ("What is your current class standing?").
 * A present-tense "Have you completed your junior year?" counts (the candidate's 2026-12-05 answer to such a question
 * for a summer-2027 posting: "yes").
 */
export function termStandingQuestion(question: string, term: TargetTerm): TermStandingQuestion | null {
  if (term.season !== "summer") return null;
  const n = normalized(question);
  const year = String(term.year);
  if (NEGATED.test(n) || GRADUATE.test(n) || MONTH.test(n)) return null;
  if ([...n.matchAll(/\b20\d\d\b/g)].some((match) => match[0] !== year)) return null;
  if (/\b(?:winter|spring)\b/.test(n)) return null;
  const fall = new RegExp(`\\b(?:fall|autumn)(?: semester| term| quarter)? (?:of )?${year}\\b|\\bthe fall (?:after|following) (?:the|your|this) internship\\b`);
  if (/\b(?:fall|autumn)\b/.test(n.replace(new RegExp(fall.source, "g"), " "))) return null;
  if ((n.match(/\?/g) ?? []).length >= 2) return null;
  const studyYears = new Set([...n.matchAll(YEAR_WORD)].map((match) => yearOf(match[1] ?? match[2]!)));
  if (studyYears.size > 1) return null;
  const reference = new RegExp(`\\b(?:at|by|before|prior to|as of) the (?:start|beginning|commencement) of (?:the|your|this) (?:internship|program|position)\\b|\\b(?:during|at the time of) (?:the|your|this) internship\\b|\\bby (?:the )?summer(?: of)? ${year}\\b|\\bsummer (?:of )?${year}\\b`);
  const anchored = reference.test(n) || fall.test(n);

  const completed = COMPLETED.exec(n);
  if (completed) return { kind: "completed", year: yearOf(completed[1] ?? completed[2]!) };
  const entering = ENTERING.exec(n) ?? RISING.exec(n);
  if (entering) {
    const value = enteringOf(entering[1]!);
    return value ? { kind: "entering", year: value } : null;
  }
  const willBe = WILL_BE.exec(n);
  if (willBe && anchored) {
    const value = enteringOf(willBe[1]!);
    return value ? { kind: "entering", year: value } : null;
  }
  if (STANDING_NOUN.test(n) && anchored && studyYears.size === 0) return { kind: "standing" };
  return null;
}

const STANDING_LABEL = ["", "", "Sophomore", "Junior", "Senior"] as const;

/** The answer for a class-standing question, for a student entering year `entering` in the fall after the summer. */
export function termStandingValue(question: TermStandingQuestion, entering: 2 | 3 | 4): boolean | "Sophomore" | "Junior" | "Senior" {
  if (question.kind === "completed") return question.year < entering;
  if (question.kind === "entering") return question.year === entering;
  return STANDING_LABEL[entering] as "Sophomore" | "Junior" | "Senior";
}

const optionKey = (option: string) => option.normalize("NFKD").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "");
const ORDINAL: Record<string, string> = { sophomore: "(?:2nd|second)", junior: "(?:3rd|third)", senior: "(?:4th|fourth)" };

/**
 * The one offered option naming a class standing: exactly the label ("Senior"), else exactly "Rising Senior", else
 * the one ordinal year ("4th year", "Fourth-year student"). A tier with several hits gives null.
 */
export function termStandingOption(value: string, options: readonly string[]): string | null {
  if (value !== "Sophomore" && value !== "Junior" && value !== "Senior") return null;
  const label = value.toLocaleLowerCase("en-US");
  const tiers: Array<(key: string) => boolean> = [
    (key) => key === label,
    (key) => key === `rising ${label}`,
    (key) => new RegExp(`^${ORDINAL[label]}[- ]year(?: student)?$`).test(key)
  ];
  for (const tier of tiers) {
    const hits = options.filter((option) => tier(optionKey(option)));
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) return null;
  }
  return null;
}
