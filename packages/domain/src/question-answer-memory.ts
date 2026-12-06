import { z } from "zod";

import { browserFieldKindSchema, type BrowserFieldKind } from "./browser";
import { scopeKey } from "./candidate-facts";
import { mentionsCompany } from "./company-name";
import { isWorkdayDateSignedField } from "./standing-consent";
import { isInternshipTermQuestion } from "./term-availability";
import { isDraftableQuestion } from "./voice";

/**
 * Question memory: the candidate's own answers to application questions the
 * fact catalog does not map ("Do you have experience with Python?"). It holds
 * only candidate-supplied answers, keyed by the normalized question text and
 * matched exactly, never fuzzily or by similarity. It never feeds the AI fit or
 * voice drafting; the only model that sees it is the AI review's span answering
 * (Track 160), which sends saved answers naming no protected topic, ID, or
 * secret as cited basis items and never saves what it derives. Company-specific, why/interest,
 * protected, attestation, sensitive, essay, and upload questions are never
 * saved; those answers are used for one run only.
 */

/** Free-text answers longer than this are essays: never saved. */
export const GENERIC_ANSWER_MAX_LENGTH = 200;

const COMBINING_MARKS = /[̀-ͯ]/g;

/**
 * Lower-case ASCII words: NFKD with accents removed, `+` and `#` spelled out
 * (so "C++" and "C#" never collide with "C"), other punctuation removed, and
 * whitespace collapsed. Exact identity, never fuzzy; idempotent.
 */
export function normalizeAnswerText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLocaleLowerCase("en-US")
    .replace(/\+/g, " plus ")
    .replace(/#/g, " sharp ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const TRAILING_MARKER = /[\s*:\-–—]*(?:\*+|\((?:optional|required)\)|\brequired\b)[\s*:.\-–—]*$/i;

/** The question-memory key: like `normalizeAnswerText`, after dropping trailing "*", "(optional)", "(required)", or "required" markers. Idempotent. */
export function normalizeQuestionText(text: string): string {
  let current = text.normalize("NFKD").replace(COMBINING_MARKS, "");
  for (;;) {
    const next = current.replace(TRAILING_MARKER, "");
    if (next === current) break;
    current = next;
  }
  return normalizeAnswerText(current);
}

/** The one offered option whose normalized text equals the answer's; null when none or several match. */
export function matchOfferedOption(options: readonly string[], answer: string): string | null {
  const key = normalizeAnswerText(answer);
  if (key === "") return null;
  const matches = options.filter((option) => normalizeAnswerText(option) === key);
  return matches.length === 1 ? matches[0]! : null;
}

const CHECKBOX_YES = new Set(["yes", "y", "true", "checked", "agree", "i agree"]);
const CHECKBOX_NO = new Set(["no", "n", "false", "unchecked"]);

/** A single checkbox's answer: "Yes" checks it, "No" leaves it unchecked, anything else is not an answer. */
export function checkboxAnswer(text: string): "Yes" | "No" | null {
  const key = normalizeAnswerText(text);
  if (CHECKBOX_YES.has(key)) return "Yes";
  if (CHECKBOX_NO.has(key)) return "No";
  return null;
}

export const questionAnswerKindSchema = z.enum(["text", "option"]);
export type QuestionAnswerKind = z.infer<typeof questionAnswerKindSchema>;

/** Select, radio, and checkbox answers are stored as the chosen option; everything else as text. */
export function answerKindFor(kind: BrowserFieldKind | undefined): QuestionAnswerKind {
  return kind === "select" || kind === "radio" || kind === "checkbox" ? "option" : "text";
}

export const questionAnswerNotSavedReasonSchema = z.enum([
  "not_requested",
  "sensitive",
  "blocked_protected",
  "blocked_attestation",
  "ambiguous",
  "fact_rule",
  "not_a_fact_value",
  "company_named",
  "company_specific",
  "why_interest",
  "consent",
  "essay",
  "contact",
  "workday_error",
  "not_reusable",
  "upload",
  "safeguard",
  "confirmation",
  "coursework",
  "skill_set_mixed",
  "skill_set_none"
]);
export type QuestionAnswerNotSavedReason = z.infer<typeof questionAnswerNotSavedReasonSchema>;

const NOT_SAVED_REASON_TEXT: Record<QuestionAnswerNotSavedReason, string> = {
  not_requested: "you asked to use it for this run only",
  sensitive: "sensitive questions are never saved",
  blocked_protected: "protected demographic questions are never saved",
  blocked_attestation: "attestations are answered each time",
  ambiguous: "it matches a saved-fact question that needs a country, place, or company the question does not give",
  fact_rule: "the saved-fact rules keep it for this run only",
  not_a_fact_value: "the chosen option is not a value the matching saved fact can hold",
  company_named: "it names the company",
  company_specific: "it is about this employer or role",
  why_interest: "why, interest, and motivation questions are answered for each application",
  consent: "acknowledgements and consents are answered each time",
  essay: "open-ended or long answers are written for each application",
  contact: "contact details come from your profile",
  workday_error: "it is a Workday error report, not a question",
  not_reusable: "the question or answer has no words to match on",
  upload: "it needs a document",
  safeguard: "it is a safeguard challenge",
  confirmation: "it confirms the attached resume for this run",
  coursework: "coursework answers come only from your saved courses (pnpm profile:coursework)",
  skill_set_mixed:
    "it asks for two kinds of skills at once (programming languages and ML frameworks), so neither saved list is changed",
  skill_set_none: "a “None” answer says nothing about the skills you have, so it is not saved"
};

/** Why an answer was used for one run only, in plain words; never includes the answer. */
export function notSavedReasonText(reason: QuestionAnswerNotSavedReason): string {
  return NOT_SAVED_REASON_TEXT[reason];
}

const WHY_INTEREST = /\bwhy\b|\binterest(?:s|ed|ing)?\b|\bmotivat\w*|\bexcit\w*|\bpassion\w*|\bwhat\s+(?:draws|attracts|brings)\s+you\b|\bappeal\w*/i;
const EMPLOYER_REFERENCE = /\b(?:here|for us|with us|join us|our\s+(?:company|team|organization|organisation|firm|mission|products?|culture|values)|this\s+(?:company|organization|organisation|firm|employer|team|role|position|job|internship|opportunity)|the\s+(?:company|organization|organisation|firm|employer))\b/i;
const COMPANY_SPECIFIC = /\b(?:salary|compensation|pay\s+(?:expectations?|range|requirements?)|desired\s+pay|expected\s+pay|referr\w*|referred)\b/i;
const CONSENT = /\b(?:agree\w*|acknowledg\w*|consent\w*|terms(?:\s+(?:and|&)\s+conditions)?|privacy\s+(?:policy|notice|statement)|certif\w*|attest\w*|signature|e-?sign\w*|i\s+understand)\b/i;
const SENSITIVE = /\b(?:social\s+security|ssn|national\s+(?:insurance|id(?:entity)?)|passport|driver'?s?\s+licen[cs]e|date\s+of\s+birth|birth\s*date|birthday|criminal|convict\w*|felon\w*|misdemeanou?rs?|arrest\w*|background\s+check|medical|health|accommodat\w*|religio\w*|marital|pregnan\w*|citizen\w*|immigration|visa\s+status|password|bank|credit\s+card|gender|sex|sexual|race|racial|ethnic\w*|hispanic|latin[oaxe]|lgbt\w*|veterans?|disabilit\w*|disabled|orientation|transgender|pronouns?)\b/i;
const CONTACT_WORD = /\b(?:e-?mail|phone|mobile|telephone|cell)\b/gi;
const CHANNEL_BEFORE = /\b(?:via|by|through|over|per)\s+(?:an?\s+|the\s+)?$/i;
const MOBILE_NOT_CONTACT_AFTER = /^\s+(?:engineer\w*|develop\w*|apps?|applications?|platforms?|games?|gaming|teams?|roles?|software|media|wireless)\b/i;
const CONTACT_DETAIL_AFTER = /^\s*(?:phone|number|no\b|#|device)/i;
const CONTACT_ADJECTIVE_BEFORE = /\b(?:primary|personal|home|work|business|your|preferred|alternate|alternative|contact|daytime|evening|best|other|secondary|main)\s+$/i;

/**
 * (Track 88) True when a contact word in the label asks for a contact detail; never a word inside a name ("T-Mobile",
 * "Mint Mobile", "Associate Mobile Engineer") or a channel ("sent via email", "contacted by phone").
 */
function asksContact(label: string): boolean {
  for (const match of label.matchAll(CONTACT_WORD)) {
    const before = label.slice(0, match.index);
    const after = label.slice(match.index + match[0].length);
    const mobile = /^mobile$/i.test(match[0]);
    if (mobile && before.endsWith("-")) continue;
    if (CHANNEL_BEFORE.test(before)) continue;
    if (mobile && !CONTACT_DETAIL_AFTER.test(after)) {
      if (MOBILE_NOT_CONTACT_AFTER.test(after)) continue;
      if (match[0] === "Mobile" && /[A-Z][\w.&'’-]*\s+$/.test(before) && !CONTACT_ADJECTIVE_BEFORE.test(before)) continue;
    }
    return true;
  }
  return false;
}
const COURSEWORK_TOPIC = /\bcourse\s*work\b|\bcourses?\b|\bclasses\b/i;

export type QuestionRuleInput = {
  label: string;
  fieldId: string;
  fieldKind?: BrowserFieldKind;
  companyName?: string | null;
  sensitive?: boolean;
  upload?: boolean;
  safeguard?: boolean;
};

/**
 * A pause made from Workday's own error report: the single "(Workday errors)"
 * pause, a per-field `workday-error::<field>` pause, or an unattributed
 * `workday-error-<n>` one. Their labels carry Workday's error text, so their
 * answers never go to generic question memory.
 */
export function isWorkdayErrorPauseId(fieldId: string): boolean {
  return /::workday-errors$|::workday-error::|::workday-error-\d+$/.test(fieldId);
}

/** (Track 185) The walk's own halt text on a safeguard question (workday.ts), saved before Track 185 in the single "(Workday errors)" pause. */
const WORKDAY_SAFEGUARD_HALT = /^Workday could not save (.+?): A safeguard challenge appeared on \1\.$/;

/** (Track 185) A stored "<step> (Workday errors)" pause made only from the walk's safeguard halt (FHLB Indianapolis <run id>, 2026-12-05), not from any error Workday showed. */
export function isWorkdaySafeguardHaltPause(pause: { fieldId: string; question?: string | null }): boolean {
  return /::workday-errors$/.test(pause.fieldId) && WORKDAY_SAFEGUARD_HALT.test((pause.question ?? "").replace(/\s+/g, " ").trim());
}

/** (Track 122) The question text of a Workday error pause on a known field whose error says the field needs a value; the label is then the field's own. */
export const WORKDAY_REQUIRED_QUESTION_PREFIX = "Workday says this field needs an answer: ";
const WORKDAY_REQUIRED_TEXT = /^(?:the field .+ is required and must have a value|value required in field|this field is required(?: and must have a value)?)\.?$/i;
const WORKDAY_NAMED_REQUIRED = /\bthe field (.+?) is required and must have a value\b/i;

/** (Track 122) Workday's words for a required field left empty ("The field X is required and must have a value.", littelfuse.wd1's "Value required in field"). */
export function isWorkdayRequiredErrorText(text: string): boolean {
  return WORKDAY_REQUIRED_TEXT.test(text.replace(/\s+/g, " ").trim());
}

type WorkdayErrorPauseLike = { fieldId: string; label: string; question?: string; upload?: boolean };

/**
 * (Track 122) The field's own label when a Workday error pause says that field needs a value, else null: a pause on a
 * known field (`<step>::workday-error::<id>`) made since Track 122 (its question starts with WORKDAY_REQUIRED_QUESTION_PREFIX;
 * its label is the field's), or an older one labelled "<field label>: <Workday's text>" (the text possibly clipped with
 * "…", as Samsung <run id>'s was); or an unattributed `<step>::workday-error-<n>` pause whose text names the field
 * ("The field <label> is required and must have a value", UMB <run id>). Never an upload, a `::workday-errors` pause, or
 * any other error.
 */
export function workdayRequiredFieldLabel(pause: WorkdayErrorPauseLike): string | null {
  if (pause.upload) return null;
  const label = pause.label.replace(/\s+/g, " ").trim();
  if (/::workday-error::/.test(pause.fieldId)) {
    if ((pause.question ?? "").startsWith(WORKDAY_REQUIRED_QUESTION_PREFIX)) return label || null;
    const split = /^(.+?)\s*:\s*(the field .*|value required in field\.?|this field is required.*)$/i.exec(label);
    if (!split) return null;
    const own = split[1]!.trim();
    const rest = split[2]!.trim();
    if (isWorkdayRequiredErrorText(rest)) return own || null;
    if (rest.endsWith("…")) {
      const shown = rest.slice(0, -1).toLocaleLowerCase("en-US");
      if (`the field ${own} is required and must have a value.`.toLocaleLowerCase("en-US").startsWith(shown)) return own || null;
    }
    return null;
  }
  if (/::workday-error-\d+$/.test(pause.fieldId)) {
    const named = WORKDAY_NAMED_REQUIRED.exec(label) ?? WORKDAY_NAMED_REQUIRED.exec(pause.question ?? "");
    return named ? named[1]!.trim() || null : null;
  }
  return null;
}

/** (Track 135/136) A Workday error pause on the CC-305 signature date box (`<step>::workday-error::formField-dateSignedOn`). */
export function isWorkdaySignatureDateErrorPause(pause: { fieldId: string }): boolean {
  return /::workday-error::/.test(pause.fieldId) && isWorkdayDateSignedField(pause.fieldId);
}

/**
 * (Track 122) A Workday error pause that is the candidate's question (the field needs a value), not a fault.
 * (Track 135) Never the CC-305 signature date (`formField-dateSignedOn`): the walk dates it itself under the attestation
 * setting, so Workday refusing it is a fault filed under "needs a fix".
 */
export function isWorkdayRequiredFieldPause(pause: WorkdayErrorPauseLike): boolean {
  if (isWorkdaySignatureDateErrorPause(pause)) return false;
  return workdayRequiredFieldLabel(pause) !== null;
}

/** (Track 122) The answers-map key under which an answered unattributed Workday required-field error pause answers its field by label on the next walk. */
export function workdayErrorLabelAnswerKey(stepName: string, fieldLabel: string): string {
  return `${stepName}::workday-error-label::${normalizeQuestionText(fieldLabel)}`;
}

/** Why a question is never saved to, or reused from, question memory; null when it may be. First rule wins. */
export function questionSaveBlocker(input: QuestionRuleInput): QuestionAnswerNotSavedReason | null {
  const { label } = input;
  if (isWorkdayErrorPauseId(input.fieldId)) return "workday_error";
  if (input.safeguard) return "safeguard";
  if (input.upload || input.fieldKind === "file") return "upload";
  if (input.sensitive || SENSITIVE.test(label)) return "sensitive";
  if (COURSEWORK_TOPIC.test(label)) return "coursework";
  if (input.fieldKind === "email" || input.fieldKind === "tel" || asksContact(label)) return "contact";
  if (input.companyName && mentionsCompany(label, input.companyName)) return "company_named";
  // (Track 89) A term question ("Which term are you interested in?") is not a why-interest question; its answer may be remembered for the same wording.
  if (WHY_INTEREST.test(label) && !isInternshipTermQuestion(label)) return "why_interest";
  if (EMPLOYER_REFERENCE.test(label) || COMPANY_SPECIFIC.test(label)) return "company_specific";
  if (CONSENT.test(label)) return "consent";
  if (input.fieldKind === "textarea" || isDraftableQuestion({ label, kind: input.fieldKind ?? "text" })) return "essay";
  if (label.length > 300 || normalizeQuestionText(label) === "") return "not_reusable";
  return null;
}

/** `questionSaveBlocker`, plus the answer's own rules: voice-draft pauses and long answers are essays, an answer needs words. */
export function genericSaveBlocker(
  input: QuestionRuleInput & { hasDraft?: boolean; answer?: string | null }
): QuestionAnswerNotSavedReason | null {
  const question = questionSaveBlocker(input);
  if (question) return question;
  if (input.hasDraft) return "essay";
  if (input.answer !== undefined && input.answer !== null) {
    if (input.answer.trim().length > GENERIC_ANSWER_MAX_LENGTH) return "essay";
    if (normalizeAnswerText(input.answer) === "") return "not_reusable";
  }
  return null;
}

/** True when a saved answer must never be reused for this field (it names the company or meets a never-save rule). */
export function questionReuseBlocked(
  field: { id: string; label: string; kind: BrowserFieldKind },
  companyName: string | null | undefined
): boolean {
  return questionSaveBlocker({ label: field.label, fieldId: field.id, fieldKind: field.kind, companyName }) !== null;
}

export const savedQuestionAnswerSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().min(1),
  questionKey: z.string().min(1).max(1000),
  question: z.string().min(1).max(300),
  answerKind: questionAnswerKindSchema,
  answer: z.string().min(1).max(GENERIC_ANSWER_MAX_LENGTH),
  answerKey: z.string().min(1).max(1000),
  sourceRunId: z.string().min(1).max(200).nullable(),
  createdAt: z.iso.datetime(),
  supersededAt: z.iso.datetime().nullable(),
  supersededById: z.string().nullable(),
  revokedAt: z.iso.datetime().nullable()
});

export type SavedQuestionAnswer = z.infer<typeof savedQuestionAnswerSchema>;

/**
 * Recorded question wordings (migration 0036): each exact wording a stop
 * asked, recorded against the saved answer it matched (a candidate fact by key
 * and scope key, or a question-memory answer by its question key). An alias
 * stores no answer value and never widens a fact's scope.
 */
export const questionAliasSourceSchema = z.enum(["candidate_answer", "saved_answer_match", "ai_review"]);
export type QuestionAliasSource = z.infer<typeof questionAliasSourceSchema>;

export const questionAliasTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fact"), factKey: z.string().min(1).max(80), scopeKey: z.string().min(1).max(200) }),
  z.object({ kind: z.literal("question"), questionKey: z.string().min(1).max(1000) })
]);
export type QuestionAliasTarget = z.infer<typeof questionAliasTargetSchema>;

export const questionAliasSchema = z.object({
  id: z.string().uuid(),
  candidateId: z.string().min(1),
  wording: z.string().min(1).max(300),
  wordingKey: z.string().min(1).max(1000),
  target: questionAliasTargetSchema,
  atsKind: z.string().min(1).max(40),
  fieldKind: browserFieldKindSchema.nullable().optional(),
  options: z.array(z.string().max(200)).max(500),
  source: questionAliasSourceSchema,
  sourceRunId: z.string().min(1).max(200).nullable(),
  createdAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  seenCount: z.number().int().min(1),
  revokedAt: z.iso.datetime().nullable()
});
export type QuestionAlias = z.infer<typeof questionAliasSchema>;

/** The start of the decision reason of an answer the AI review matched to a saved answer (aiReviewMatchReason). */
export const AI_REVIEW_MATCH_PREFIX = "AI review matched ";
const AI_REVIEW_MATCH_SUFFIX = " to your saved answer.";

/**
 * The decision reason of an answer the AI review matched to a saved answer,
 * naming the question by its label (whitespace collapsed, clipped to 150
 * characters) so the auto-submit approval can name it. Such a match passed
 * every deterministic guardrail, so it does not hold the run (the candidate's
 * decision, 2026-11-26).
 */
export function aiReviewMatchReason(label: string): string {
  const flat = label.replace(/\s+/g, " ").trim().replaceAll('"', "'");
  const clipped = flat.length > 150 ? `${flat.slice(0, 149)}…` : flat;
  return `${AI_REVIEW_MATCH_PREFIX}"${clipped}"${AI_REVIEW_MATCH_SUFFIX}`.slice(0, 500);
}

/** Whether a decision reason marks an answer the AI review matched to a saved answer. */
export function isAiReviewMatchReason(reason: string | undefined | null): boolean {
  return aiReviewMatchLabel(reason) !== null;
}

/** The question label an AI-review match reason names, or null when the reason is not one. */
export function aiReviewMatchLabel(reason: string | undefined | null): string | null {
  if (!reason || !reason.startsWith(AI_REVIEW_MATCH_PREFIX) || !reason.endsWith(AI_REVIEW_MATCH_SUFFIX)) return null;
  const quoted = reason.slice(AI_REVIEW_MATCH_PREFIX.length, reason.length - AI_REVIEW_MATCH_SUFFIX.length);
  return quoted.length >= 2 && quoted.startsWith('"') && quoted.endsWith('"') ? quoted.slice(1, -1) : null;
}

/**
 * Whether a fact alias's scope applies to this question: a global fact always;
 * a country fact only on a posting in that country; a company fact only for
 * that company. Location and channel scopes never travel through an alias.
 */
export function aliasScopeAllowed(
  key: string,
  context: { companyName?: string | null; postingCountryCode?: string; countryCode?: string }
): boolean {
  if (key === "global") return true;
  if (key.startsWith("country:")) {
    const country = (context.postingCountryCode ?? context.countryCode)?.toUpperCase();
    return country !== undefined && `country:${country}` === key;
  }
  if (key.startsWith("company:")) {
    const name = context.companyName?.trim();
    if (!name) return false;
    try {
      return scopeKey({ kind: "company", name }) === key;
    } catch {
      return false;
    }
  }
  return false;
}
