import type { BrowserField, PauseRecord } from "./browser";
import type { CandidateFactKey } from "./candidate-facts";
import { matchOfferedOption, normalizeAnswerText } from "./question-answer-memory";

/**
 * (Track 111) Check-all-that-apply questions. A checkbox group (any site, by
 * markup) or a multi-select list takes several options; the answer is the set
 * of options left chosen. Answers name options separated by ";" ("Python;
 * C++"); an exclusive option ("None of the Above", "Prefer not to say") never
 * combines with another. Skill sets (the candidate's programming languages and
 * ML frameworks) are saved only from the candidate's own answers and reused on
 * other lists by exact option text, never inferred.
 */

/** The separator between options in a multi-select answer, a saved skill set, and a decision's `value`. */
export const MULTI_SELECT_JOIN = "; ";
/** The longest joined multi-select answer (the decision and pause answer bound). */
export const MULTI_SELECT_VALUE_MAX = 4_000;

const MULTI_SELECT_WORDING =
  /\b(?:select|check|mark|choose|pick|tick)\s+(?:all|any|each)\b|\ball\s+that\s+appl(?:y|ies)\b|\bselect\s+(?:one\s+or\s+more|multiple|up\s+to\s+\d+)\b|\bmultiple\s+(?:selections?|answers?|choices?)\s+(?:are\s+)?(?:allowed|permitted|accepted|possible)\b/i;

/** True when a label says several options may be chosen ("select all that apply", "check any"). */
export function hasMultiSelectWording(label: string): boolean {
  return MULTI_SELECT_WORDING.test(label);
}

/** A recognized field that takes several options: a checkbox group, or a list read as multi-select. */
export function isMultiSelectField(field: Pick<BrowserField, "kind" | "options" | "multiple">): boolean {
  if ((field.options?.length ?? 0) < 2) return false;
  return field.kind === "checkbox" || (field.kind === "select" && field.multiple === true);
}

/** A pause on a question that takes several options; covers older checkbox-group pauses saved without the flag. */
export function isMultiSelectPause(pause: Pick<PauseRecord, "fieldKind" | "options" | "multiple">): boolean {
  if ((pause.options?.length ?? 0) < 2) return false;
  return pause.fieldKind === "checkbox" || pause.multiple === true;
}

const INVISIBLE = /[­​-‏⁠﻿]/g;
const EXCLUSIVE_OPTION =
  /^(?:none|none of (?:the )?(?:above|these|the above options|the options(?: listed)?)|not applicable|n\/?a|no experience|i (?:do not|don['’]t) have (?:any )?(?:experience|any of these)|(?:i )?(?:prefer|choose|decline|wish) not to (?:say|answer|disclose|respond|self[- ]identify|specify)|i (?:do not|don['’]t) wish to (?:answer|disclose|self[- ]identify)|decline to (?:answer|state|disclose|self[- ]identify))$/;

/** An option that excludes every other ("None of the Above", "N/A", "Prefer not to say"). */
export function isExclusiveOption(option: string): boolean {
  const text = option
    .toLocaleLowerCase("en-US")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!]+$/, "")
    .trim();
  return EXCLUSIVE_OPTION.test(text);
}

/** The parts of a multi-select answer: split on ";", trimmed, empty parts dropped. */
export function splitMultiSelectAnswer(answer: string): string[] {
  return answer
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** Options joined with MULTI_SELECT_JOIN. */
export function formatMultiSelectAnswer(options: readonly string[]): string {
  return options.join(MULTI_SELECT_JOIN);
}

export type MultiSelectParse = { ok: true; options: string[] } | { ok: false; reason: string };

/**
 * Reads a multi-select answer against the offered options. A whole answer that
 * matches one option is that option (an option may contain ";"); otherwise
 * each ";"-separated part must match exactly one offered option. Duplicates
 * collapse and the result is in offered order. Reasons never echo the
 * candidate's text.
 */
export function parseMultiSelectAnswer(options: readonly string[], answer: string): MultiSelectParse {
  if (answer.trim() === "") return { ok: false, reason: "The answer is empty." };
  const whole = matchOfferedOption(options, answer);
  let chosen: Set<string>;
  if (whole !== null) {
    chosen = new Set([whole]);
  } else {
    const parts = splitMultiSelectAnswer(answer);
    if (parts.length === 0) return { ok: false, reason: "The answer is empty." };
    chosen = new Set<string>();
    for (const [index, part] of parts.entries()) {
      const match = matchOfferedOption(options, part);
      if (match === null) {
        return {
          ok: false,
          reason: `Choice ${index + 1} of ${parts.length} is not one of the offered options; pnpm run:questions lists them.`
        };
      }
      chosen.add(match);
    }
  }
  const ordered = options.filter((option) => chosen.has(option));
  if (ordered.length > 1) {
    const exclusive = ordered.find(isExclusiveOption);
    if (exclusive !== undefined) return { ok: false, reason: `"${exclusive}" cannot be combined with other choices.` };
  }
  if (ordered.length > 100 || formatMultiSelectAnswer(ordered).length > MULTI_SELECT_VALUE_MAX) {
    return { ok: false, reason: "Too many choices for one answer." };
  }
  return { ok: true, options: ordered };
}

/** The candidate facts that hold a skill set; only multi-select fields read them. */
export const SKILL_SET_FACT_KEYS: ReadonlySet<string> = new Set<CandidateFactKey>(["programming_languages", "ml_frameworks"]);
export type SkillSetKey = "programming_languages" | "ml_frameworks";

const LANGUAGES = /\b(?:programming|coding|scripting|software|computer)\s+languages?\b/i;
const ML_FRAMEWORKS = /\b(?:ml|machine[- ]learning|ai|deep[- ]learning)\s+(?:frameworks?|librar(?:y|ies))\b/i;
const NOT_A_SET =
  /\brank\w*|\btop\s+(?:\d+|one|two|three|five)\b|\bmost\s+(?:proficient|comfortable|experienced|familiar)\b|\bfavou?rite\b|\b(?:primary|strongest|best)\b|\blearn(?:ing)?\b|\b(?:interest\w*|want|wish|would like|hope|plan)\b/i;

/**
 * The skill sets a question asks for: programming languages, ML frameworks, or
 * both. Ranking, favourite, strongest, learning, and interest questions ask
 * for something else and get none.
 */
export function skillSetKeysFor(label: string): SkillSetKey[] {
  if (NOT_A_SET.test(label)) return [];
  const keys: SkillSetKey[] = [];
  if (LANGUAGES.test(label)) keys.push("programming_languages");
  if (ML_FRAMEWORKS.test(label)) keys.push("ml_frameworks");
  return keys;
}

const OTHER_OPTION = /^other\b/i;

function pickable(option: string): boolean {
  return !isExclusiveOption(option) && !OTHER_OPTION.test(option.trim());
}

/** An option's parts: parenthesized text removed, then split on "/", ",", "&", " or ", " and ". */
function optionParts(option: string): string[] {
  return option
    .replace(/\([^)]*\)/g, " ")
    .split(/\/|,|&|\s+or\s+|\s+and\s+/i)
    .map((part) => normalizeAnswerText(part))
    .filter((part) => part.length > 0);
}

/**
 * The offered options a saved skill set answers, in offered order: an option
 * whose whole text equals a saved item, or one of whose parts does ("JavaScript
 * / TypeScript" for a saved "TypeScript"). A saved combined item ("Go / Rust")
 * matches only the same whole option. Exclusive and "Other…" options are never
 * picked.
 */
export function skillSetOptions(saved: readonly string[], options: readonly string[]): string[] {
  const items = new Set(saved.map((item) => normalizeAnswerText(item)).filter((item) => item.length > 0));
  if (items.size === 0) return [];
  return options.filter((option) => {
    if (!pickable(option)) return false;
    if (items.has(normalizeAnswerText(option))) return true;
    return optionParts(option).some((part) => items.has(part));
  });
}

/** The saved set grown by the chosen options: saved order first, duplicates (normalized) dropped, exclusive and "Other…" options never added. */
export function mergeSkillSet(saved: readonly string[], chosen: readonly string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...saved, ...chosen.filter(pickable)]) {
    const text = item.trim();
    const key = normalizeAnswerText(text);
    if (text === "" || key === "" || seen.has(key)) continue;
    seen.add(key);
    merged.push(text);
  }
  return merged;
}

/** (Track 174) The id of Workday's "Type to Add Skills" prompt on My Experience. */
export const WORKDAY_SKILLS_FIELD_ID = "formField-skills";

/** (Track 174) True for Workday's skills prompt id, planned ("formField-skills") or page-prefixed ("My Experience::formField-skills"). */
export function isWorkdaySkillsFieldId(id: string): boolean {
  return id === WORKDAY_SKILLS_FIELD_ID || id.endsWith("::" + WORKDAY_SKILLS_FIELD_ID);
}

/**
 * (Track 174) A typed multi-select: Workday's "Type to Add Skills" prompt only,
 * read as a multi-select list with no offered options, where each item is
 * searched and picked. Other typed multi-select widgets (a react-select isMulti
 * list read with no options) are out of scope and keep their own path.
 */
export function isTypedMultiSelectField(field: Pick<BrowserField, "id" | "kind" | "options" | "multiple" | "widget">): boolean {
  return (
    isWorkdaySkillsFieldId(field.id) &&
    field.kind === "select" &&
    field.multiple === true &&
    (field.options?.length ?? 0) === 0 &&
    field.widget !== "autocomplete"
  );
}

/**
 * (Track 174) The items a typed multi-select searches for: the answer split on
 * ";" (on "," when it has no ";"), trimmed, empty parts and later duplicates
 * (normalized) dropped, first spelling kept in order. Null when nothing is
 * left, more than 100 items, an item over 200 characters, an exclusive or
 * "Other…" item, or the joined list is over MULTI_SELECT_VALUE_MAX.
 */
export function typedMultiSelectTerms(answer: string): string[] | null {
  const raw = answer.includes(";") ? answer.split(";") : answer.split(",");
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const piece of raw) {
    const text = piece.trim();
    if (text === "") continue;
    const key = normalizeAnswerText(text);
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(text);
  }
  if (parts.length === 0 || parts.length > 100) return null;
  if (parts.some((part) => part.length > 200 || isExclusiveOption(part) || OTHER_OPTION.test(part))) return null;
  if (formatMultiSelectAnswer(parts).length > MULTI_SELECT_VALUE_MAX) return null;
  return parts;
}

/**
 * (Track 174) The search result that names a typed item: the first offered
 * option whose text equals the item (normalized); otherwise the single option
 * that equals it once parenthesized text is removed. "Python (Programming
 * Language)" answers "Python" only when no plain "Python" is offered; "React
 * Native" never answers "React". Exclusive and "Other…" options are never
 * picked.
 */
export function typedSearchPick(options: readonly string[], item: string): string | null {
  const key = normalizeAnswerText(item);
  if (key === "") return null;
  const usable = options.filter(pickable);
  const exact = usable.find((option) => normalizeAnswerText(option) === key);
  if (exact !== undefined) return exact;
  const loose = usable.filter((option) => normalizeAnswerText(option.replace(/\([^)]*\)/g, " ")) === key);
  return loose.length === 1 ? (loose[0] ?? null) : null;
}
