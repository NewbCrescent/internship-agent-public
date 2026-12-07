import {
  availabilityWindowHold,
  checkboxAnswer,
  formatMultiSelectAnswer,
  isExclusiveOption,
  isMultiSelectField,
  isNegativeAnswer,
  isNotApplicableOption,
  isQuestionCutOff,
  matchOfferedOption,
  mentionsDates,
  mentionsProtectedTopic,
  normalizeAnswerText,
  OPEN_QUESTION,
  parseMultiSelectAnswer,
  questionSaveBlocker,
  questionTextOf,
  skillSetKeysFor,
  spanMisreadGuard,
  spanTier,
  spanValueCheck,
  withoutCoveredTerm,
  type AvailabilityWindow,
  type BrowserField,
  type QuestionContext,
  type SpanTier
} from "@internship-agent/domain";

import type { SemanticQuestionMapper } from "./question-mapper";
import type { SpanBasisItem } from "./span-basis";

/**
 * (Track 160) The deterministic checks over one derived claim from the AI review of a pause batch, in this order; the
 * first that fails names the refusal. A claim that passes them all still needs the independent verifier's agreement
 * (span-verifier.ts). No database access: the caller passes the basis items it sent (b<n> → item).
 */

export type SpanCheck =
  | "span off" | "revoked" | "protected" | "cut off" | "statement of fact" | "open-ended" | "mapped question" | "never derived"
  | "standard answer" | "negated wording" | "compound question" | "time-relative standing" | "field kind" | "citation" | "no matching option" | "option disagrees"
  | "absence is not evidence" | "date boundary" | "not a basis value" | "prose" | "unsupported option detail" | "field fit"
  | "verifier disagree" | "verifier unsure" | "basis changed" | "model: new information";

export type SpanJudgement =
  | { ok: true; tier: "B"; text: string; refs: string[]; items: SpanBasisItem[] }
  | { ok: false; tier: SpanTier; check: SpanCheck; refs: string[] };

const NEVER_KINDS = new Set(["file", "email", "tel", "date", "unknown"]);
const PASSWORD = /\bpass(?:word|code|phrase)\b/i;

// (Track 166) A class-standing or year-of-study question asked about another point in time than today (completed,
// completing, entering, rising, "will you be", by the start of the internship, next fall, as of, or a named month or
// year): the saved standing and graduation date describe today, so such a question stays with the candidate, like the
// date-boundary rule. A plain "What is your current class standing?" names today and may still be derived.
const STANDING_WORDS = /\b(?:class standing|academic standing|class year|class level|school year|academic year|year (?:of|in) (?:study|studies|school|college|university|your (?:degree|program|studies))|freshm[ae]n|sophomores?|juniors?|seniors?|first[- ]years?|second[- ]years?|third[- ]years?|fourth[- ]years?|final[- ]year|penultimate year|upperclass\w*|underclass\w*|graduate students?|grad students?)\b/i;
const OTHER_POINT_IN_TIME = /\bcomplet(?:e|ed|es|ing|ion)\b|\bfinish(?:ed|es|ing)?\b|\benter(?:ed|ing|s)?\b|\brising\b|\bwill (?:you )?(?:be|have)\b|\bgoing to be\b|\bupcoming\b|\bincoming\b|\breturning\b|\bnext (?:fall|spring|summer|winter|year|semester|term|quarter|academic year|school year)\b|\b(?:by|at|before|after|until) the (?:start|beginning|end|time) of\b|\b(?:during|after|before|by) the internship\b|\bas of\b|\bthis (?:coming )?(?:fall|spring|summer|winter)\b|\b(?:fall|spring|summer|winter) (?:semester|term|quarter)\b/i;

/** (Track 166) Whether a question asks the candidate's class standing or year of study at another point in time than today. */
export function timeRelativeStanding(text: string): boolean {
  return STANDING_WORDS.test(text) && (OTHER_POINT_IN_TIME.test(text) || mentionsDates(text));
}

export async function judgeSpanDerivation(input: {
  field: BrowserField;
  review: { answer: string | null; option: string | null; citations: readonly string[] | null };
  /** The basis items sent in this batch, by their per-call id (b1, b2, …). */
  sent: ReadonlyMap<string, SpanBasisItem>;
  context: QuestionContext;
  availability: AvailabilityWindow;
  today: string;
  mapper: SemanticQuestionMapper;
  revoked: boolean;
  spanEnabled: boolean;
}): Promise<SpanJudgement> {
  const { field, review } = input;
  const tier = spanTier(field);
  let refs: string[] = [];
  const refuse = (check: SpanCheck): SpanJudgement => ({ ok: false, tier, check, refs });
  if (!input.spanEnabled) return refuse("span off");
  if (input.revoked) return refuse("revoked");
  const options = field.options ?? [];
  const text = questionTextOf(field);
  if (mentionsProtectedTopic(field.label, options) || (field.fullLabel !== undefined && mentionsProtectedTopic(field.fullLabel))) return refuse("protected");
  if (isQuestionCutOff(field)) return refuse("cut off");
  if (tier === "A") return refuse("statement of fact");
  if (tier === "open-ended") return refuse("open-ended");
  for (const wording of [field.label, ...(field.fullLabel ? [field.fullLabel] : [])]) {
    const mapping = await input.mapper.map(wording, { ...input.context, fieldKind: field.kind });
    if (mapping.status !== "UNMAPPED") return refuse("mapped question");
  }
  const blocker = questionSaveBlocker({ label: field.label, fieldId: field.id, fieldKind: field.kind, companyName: input.context.companyName ?? null });
  if (blocker !== null && blocker !== "coursework") return refuse("never derived");
  const multi = isMultiSelectField(field);
  if (multi && skillSetKeysFor(field.label).length > 0) return refuse("standard answer");
  const misread = spanMisreadGuard(text);
  if (misread) return refuse(misread);
  if (timeRelativeStanding(field.label) || (field.fullLabel !== undefined && timeRelativeStanding(field.fullLabel))) return refuse("time-relative standing");
  if (NEVER_KINDS.has(field.kind) || PASSWORD.test(field.label)) return refuse("field kind");
  const listed = field.kind === "select" || field.kind === "radio" || field.kind === "checkbox" || (field.widget === "autocomplete" && options.length > 0);
  const freeAnswer = review.answer?.trim() ?? "";
  if (!listed && checkboxAnswer(freeAnswer) !== null && OPEN_QUESTION.test(field.label.trim())) return refuse("field kind");

  const cited = review.citations ?? [];
  if (cited.length === 0 || cited.length > 12 || new Set(cited).size !== cited.length || cited.some((id) => !input.sent.has(id))) return refuse("citation");
  const items = cited.map((id) => input.sent.get(id)!);
  refs = items.map((item) => item.ref);

  let answer: string;
  let negative: boolean;
  if (multi) {
    const parsed = parseMultiSelectAnswer(options, review.answer ?? review.option ?? "");
    if (!parsed.ok || parsed.options.some(isExclusiveOption)) return refuse("no matching option");
    answer = formatMultiSelectAnswer(parsed.options);
    negative = false;
  } else if (field.kind === "checkbox" && options.length < 2) {
    const box = checkboxAnswer(review.answer ?? review.option ?? "");
    if (!box) return refuse("no matching option");
    answer = box;
    negative = box === "No";
  } else if (listed) {
    if (review.option === null) return refuse("no matching option");
    const fromOption = matchOfferedOption(options, review.option);
    const fromAnswer = matchOfferedOption(options, review.answer ?? review.option);
    if (!fromOption || !fromAnswer) return refuse("no matching option");
    if (normalizeAnswerText(fromOption) !== normalizeAnswerText(fromAnswer)) return refuse("option disagrees");
    answer = fromOption;
    negative = isNegativeAnswer(fromOption) || isExclusiveOption(fromOption) || isNotApplicableOption(fromOption);
  } else {
    if (!freeAnswer) return refuse("not a basis value");
    answer = freeAnswer;
    negative = isNegativeAnswer(freeAnswer);
  }
  // Something missing from the basis never proves No: a negative needs a saved fact or saved answer that says so.
  if (negative && !items.some((item) => item.kind === "fact" || item.kind === "saved_answer")) return refuse("absence is not evidence");
  if (mentionsDates(text) && availabilityWindowHold(withoutCoveredTerm(text, input.availability), input.availability, !negative) !== null) {
    return refuse("date boundary");
  }
  const value = spanValueCheck({
    kind: field.kind, widget: field.widget, multiple: field.multiple, answer, options, today: input.today,
    cited: items.map((item) => ({ kind: item.kind, values: item.values, derive: item.derive }))
  });
  if (value) return refuse(value);
  return { ok: true, tier: "B", text: answer, refs, items };
}
