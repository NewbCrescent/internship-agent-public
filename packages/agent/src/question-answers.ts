import type { DatabaseSync } from "node:sqlite";

import { isOwnPronounsQuestion, mentionsPronouns } from "@internship-agent/browser";
import { getCurrentQuestionAnswer } from "@internship-agent/db";
import {
  applicationChoiceFactKey,
  COURSEWORK_FACT_KEY,
  checkboxAnswer,
  derivedAnswerReason,
  formatMultiSelectAnswer,
  genericSaveBlocker,
  isExclusiveOption,
  isMultiSelectField,
  isMultiSelectPause,
  isTypedMultiSelectField,
  matchOfferedOption,
  normalizeQuestionText,
  notSavedReasonText,
  parseMultiSelectAnswer,
  questionReuseBlocked,
  questionTextOf,
  skillSetKeysFor,
  typedMultiSelectTerms,
  type BrowserField,
  type CandidateFactKey,
  type FillDecision,
  type PauseRecord,
  type QuestionAnswerNotSavedReason,
  type QuestionContext,
  type SavedQuestionAnswer
} from "@internship-agent/domain";

import { DeterministicQuestionMapper, type SemanticQuestionMapper } from "./question-mapper";

/**
 * Where a held run's answer goes: catalog facts (the existing candidate memory
 * path), question memory (generic questions the catalog does not map), or this
 * run only, with the reason. Fully deterministic; no model is ever called.
 */

export type PauseMemoryPlan =
  | { path: "fact"; key: CandidateFactKey }
  | { path: "question"; questionKey: string }
  | { path: "once"; reason: QuestionAnswerNotSavedReason };

export type PauseAnswerOutcome =
  | { saved: true; store: "fact"; factKey: CandidateFactKey }
  | { saved: true; store: "question"; answerId: string; status: "saved" | "replaced" | "unchanged" }
  | { saved: false; reason: QuestionAnswerNotSavedReason; detail: string };

export function usedOnce(reason: QuestionAnswerNotSavedReason, detail?: string): PauseAnswerOutcome {
  return { saved: false, reason, detail: detail ?? notSavedReasonText(reason) };
}

/** Decides which store a pause's answer may go to; never-save rules make it this run only. */
export async function planPauseMemory(
  pause: PauseRecord,
  input: { companyName: string | null; context: QuestionContext; answer?: string; mapper?: SemanticQuestionMapper }
): Promise<PauseMemoryPlan> {
  if (pause.safeguard) return { path: "once", reason: "safeguard" };
  if (pause.upload) return { path: "once", reason: "upload" };
  if (pause.sensitive) return { path: "once", reason: "sensitive" };
  if (applicationChoiceFactKey(questionTextOf(pause), pause.fieldKind, pause.options ?? [])) return { path: "once", reason: "fact_rule" };
  // (Track 92b) A pronoun question is judged by its label: the candidate's own pronoun question saves the answer as the
  // pronouns fact; any other (another person's pronouns) is answered for this run only, never as the candidate's pronouns.
  if (mentionsPronouns(pause.label)) {
    return isOwnPronounsQuestion(pause.label) ? { path: "fact", key: "pronouns" } : { path: "once", reason: "blocked_protected" };
  }
  // (Track 111) A check-all-that-apply question about programming languages or ML frameworks is a skill set, read by its
  // label before the mapper (whose coursework rule reads "through coursework" as the coursework question). One kind is
  // saved as that fact; a question asking for both, or a "None" answer, is used for this run only.
  if (isMultiSelectPause(pause)) {
    const keys = skillSetKeysFor(pause.label);
    if (keys.length >= 2) return { path: "once", reason: "skill_set_mixed" };
    if (keys.length === 1) {
      if (input.answer !== undefined) {
        const parsed = parseMultiSelectAnswer(pause.options ?? [], input.answer);
        if (parsed.ok && parsed.options.every(isExclusiveOption)) return { path: "once", reason: "skill_set_none" };
      }
      return { path: "fact", key: keys[0]! };
    }
  }
  const mapper = input.mapper ?? new DeterministicQuestionMapper();
  const mapping = await mapper.map(pause.question, input.context);
  if (mapping.status === "MAPPED" && mapping.key === COURSEWORK_FACT_KEY) return { path: "once", reason: "coursework" };
  if (mapping.status === "MAPPED" && mapping.broader) return { path: "once", reason: "fact_rule" };
  // (Track 88) A current-employment previous-employment answer is used once, never saved.
  if (mapping.status === "MAPPED" && mapping.narrower && mapping.key === "previously_worked_here") return { path: "once", reason: "fact_rule" };
  // (Track 162) So is a referral answer to a narrower wording (referred by an employee, an agency).
  if (mapping.status === "MAPPED" && mapping.narrower && mapping.key === "referred_to_job") return { path: "once", reason: "fact_rule" };
  if (mapping.status === "MAPPED") {
    // (Track 152) A question the run kept whole saves its answer as a fact only when the whole text maps the same fact.
    if (pause.fullLabel) {
      const full = await mapper.map(pause.fullLabel, input.context);
      if (full.status === "BLOCKED") return { path: "once", reason: full.policy === "attestation" ? "blocked_attestation" : "blocked_protected" };
      if (full.status !== "MAPPED" || full.key !== mapping.key) return { path: "once", reason: "ambiguous" };
    }
    return { path: "fact", key: mapping.key };
  }
  if (mapping.status === "BLOCKED") {
    return { path: "once", reason: mapping.policy === "attestation" ? "blocked_attestation" : "blocked_protected" };
  }
  if (mapping.status === "AMBIGUOUS") return { path: "once", reason: "ambiguous" };
  const labelMapping = await mapper.map(pause.label, input.context);
  if (labelMapping.status === "BLOCKED") {
    return { path: "once", reason: labelMapping.policy === "attestation" ? "blocked_attestation" : "blocked_protected" };
  }
  if (labelMapping.status === "MAPPED" || labelMapping.status === "AMBIGUOUS") return { path: "once", reason: "ambiguous" };
  // (Track 152) A question whose whole text is a catalog question is never saved to question memory under its clipped label.
  if (pause.fullLabel) {
    const fullMapping = await mapper.map(pause.fullLabel, input.context);
    if (fullMapping.status === "BLOCKED") {
      return { path: "once", reason: fullMapping.policy === "attestation" ? "blocked_attestation" : "blocked_protected" };
    }
    if (fullMapping.status === "MAPPED" || fullMapping.status === "AMBIGUOUS") return { path: "once", reason: "ambiguous" };
  }
  const blocker = genericSaveBlocker({
    label: pause.label,
    fieldId: pause.fieldId,
    fieldKind: pause.fieldKind,
    companyName: input.companyName,
    hasDraft: pause.draft !== null,
    answer: input.answer ?? null
  });
  if (blocker) return { path: "once", reason: blocker };
  return { path: "question", questionKey: normalizeQuestionText(pause.label) };
}

/**
 * The answer as the field takes it: an offered option's exact text for a select or radio, Yes/No for a single checkbox,
 * and (Track 111) for a check-all-that-apply question the offered options it names ("A; B"), joined by "; " in offered
 * order, with `options` holding them.
 */
export function answerForPause(pause: PauseRecord, answer: string): { value: string; offered: boolean; options?: string[] } {
  if (answer.trim() === "") throw new Error("The answer is empty.");
  if (isMultiSelectPause(pause)) {
    const parsed = parseMultiSelectAnswer(pause.options ?? [], answer);
    if (!parsed.ok) throw new Error(parsed.reason);
    return { value: formatMultiSelectAnswer(parsed.options), offered: true, options: parsed.options };
  }
  if ((pause.fieldKind === "select" || pause.fieldKind === "radio") && pause.options?.length) {
    const option = matchOfferedOption(pause.options, answer);
    if (!option) {
      throw new Error("That answer is not one of the offered options for this question; pnpm run:questions lists them.");
    }
    return { value: option, offered: true };
  }
  if (pause.fieldKind === "checkbox" && !pause.options?.length) {
    const box = checkboxAnswer(answer);
    if (!box) throw new Error("Answer yes or no for a checkbox.");
    return { value: box, offered: true };
  }
  return { value: answer, offered: false };
}

/** The saved question-memory answer for this field, unless the field names the company or meets a never-reuse rule. */
export function rememberedAnswerFor(
  database: DatabaseSync,
  candidateId: string,
  field: BrowserField,
  companyName: string | null | undefined
): SavedQuestionAnswer | null {
  if (questionReuseBlocked(field, companyName)) return null;
  return getCurrentQuestionAnswer(database, candidateId, field.label);
}

/**
 * The fill decision for a pause the candidate answered, or null when the
 * answer does not fit the field (the pause then reopens): a type-ahead chooses
 * the offered option or types the answer into its suggestion list; (Track 111)
 * a check-all-that-apply question (a checkbox group, a multi-select list)
 * chooses exactly the offered options the answer names ("A; B"; `values`),
 * or, with `allowSet: false` (the AI pause review), one offered option only;
 * a list or radio set chooses one exactly matching offered option and is never
 * typed into; a single checkbox is checked by a yes and left unchecked by a
 * no; a number box takes only a number; an upload is never answered here; any
 * other field is filled with the answer. (Track 174) Workday's skills prompt (a
 * typed multi-select) takes the answer's items to search (`values`), never
 * with `allowSet: false` (the AI pause review).
 */
export function answeredPauseDecision(
  field: BrowserField,
  answer: string,
  basis: FillDecision["basis"],
  options: { allowSet?: boolean } = {}
): FillDecision | null {
  const reason = "The candidate answered this pause during review.";
  const trimmed = answer.trim();
  if (trimmed === "") return null;
  const choose = (value: string): FillDecision => ({ fieldId: field.id, action: "choose", value, basis, reason, pause: null });
  // (Track 174) Workday's skills prompt: each item of the answer is searched and picked by the filler.
  if (isTypedMultiSelectField(field)) {
    if (options.allowSet === false) return null;
    const terms = typedMultiSelectTerms(answer);
    return terms ? { fieldId: field.id, action: "choose", value: formatMultiSelectAnswer(terms), values: terms, basis, reason, pause: null } : null;
  }
  if (field.widget === "autocomplete") {
    const option = field.options?.length ? matchOfferedOption(field.options, answer) : null;
    return choose(option ?? trimmed);
  }
  if (isMultiSelectField(field)) {
    const parsed = parseMultiSelectAnswer(field.options!, answer);
    if (!parsed.ok) return null;
    if (options.allowSet !== false) {
      return { fieldId: field.id, action: "choose", value: formatMultiSelectAnswer(parsed.options), values: parsed.options, basis, reason, pause: null };
    }
    return parsed.options.length === 1 ? choose(parsed.options[0]!) : null;
  }
  if (field.kind === "select" || field.kind === "radio") {
    if (!field.options?.length) return null;
    const option = matchOfferedOption(field.options, answer);
    return option ? choose(option) : null;
  }
  if (field.kind === "checkbox") {
    const box = checkboxAnswer(answer);
    if (box === "Yes") return { fieldId: field.id, action: "check", value: "true", basis, reason, pause: null };
    if (box === "No") {
      return {
        fieldId: field.id,
        action: "skip",
        value: null,
        basis: null,
        reason: "The candidate answered no; the box stays unchecked.",
        pause: null
      };
    }
    return null;
  }
  if (field.kind === "number" && !/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  if (field.kind === "file") return null;
  return { fieldId: field.id, action: "fill", value: answer, basis, reason, pause: null };
}

/**
 * (Track 160) The fill decision for an answered pause on a continue: a derived answer keeps its derived basis and
 * reason (never shown as the candidate's words); any other answer is the candidate's (or a saved fact's, when the pause
 * names one), as before. Null when the answer does not fit the field.
 */
export function answeredDecisionForPause(field: BrowserField, pause: PauseRecord): FillDecision | null {
  if (!pause.answer) return null;
  if (pause.span?.outcome === "derived" && pause.span.basisVersion && pause.span.citations.length > 0) {
    const decision = answeredPauseDecision(field, pause.answer, { kind: "derived", citations: pause.span.citations, basisVersion: pause.span.basisVersion }, { allowSet: true });
    if (!decision) return null;
    return decision.action === "skip" ? decision : { ...decision, reason: derivedAnswerReason(field.label) };
  }
  return answeredPauseDecision(
    field,
    pause.answer,
    pause.suggestedKey && pause.suggestedScope ? { kind: "fact", key: pause.suggestedKey, scope: pause.suggestedScope } : null
  );
}

/** The application timeline's line for an answered pause; never includes the answer. */
export function pauseAnswerEventDetail(label: string, outcome: PauseAnswerOutcome, factLabel?: string): string {
  const shown = label.replace(/\s+/g, " ").trim().slice(0, 150);
  let detail: string;
  if (outcome.saved && outcome.store === "fact") {
    detail = `Answer to "${shown}" saved for reuse as ${(factLabel ?? outcome.factKey).toLocaleLowerCase("en-US")}.`;
  } else if (outcome.saved) {
    detail = `Answer to "${shown}" saved for reuse.`;
  } else {
    detail = `Answer to "${shown}" used for this run only: ${outcome.detail.replace(/[.\s]+$/, "")}.`;
  }
  return detail.slice(0, 1000);
}

/** (Track 169) The application timeline's line for an answer the candidate replaced on a held run; never includes either answer. */
export function pauseReplacedEventDetail(label: string): string {
  const shown = label.replace(/\s+/g, " ").trim().slice(0, 150);
  return `Answer to "${shown}" replaced by you before submission; the earlier answer is not used.`.slice(0, 1000);
}
