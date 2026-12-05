import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import {
  getCandidate,
  getCurrentFact,
  getCurrentFacts,
  getJobPosting,
  listApplicationEvents,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  questionAliasStoreAvailable,
  recordQuestionAlias,
  recordModelInvocation,
  type ModelInvocationRecord,
  type RecordQuestionAliasInput
} from "@internship-agent/db";
import {
  aiReviewMatchReason,
  candidateFactKeySchema,
  cleanMissingItem,
  derivedAnswerReason,
  isQuestionCutOff,
  missingItemKeyFor,
  missingItemKeySource,
  OPEN_QUESTION,
  questionTextOf,
  spanRevocationEventDetail,
  spanTier,
  COURSEWORK_FACT_KEY,
  factDefinitions,
  factGroupsOf,
  formatFactValue,
  isDraftableQuestion,
  matchOfferedOption,
  mentionsProtectedTopic,
  normalizeAnswerText,
  questionSaveBlocker,
  scopeKey,
  SKILL_SET_FACT_KEYS,
  STANDARD_ANSWER_KEYS,
  type AtsKind,
  type BrowserField,
  type CandidateFact,
  type CandidateFactKey,
  type FactScope,
  type FillDecision,
  type AvailabilityWindow,
  type JobPostingStatus,
  type PauseRecord,
  type QuestionContext,
  type RecognizedForm,
  type SpanDecision,
  type SpanTier
} from "@internship-agent/domain";

import { OpenAiCompatibleProvider } from "./model/openai-compatible-provider";
import type { ModelProvider, ModelTask } from "./model/provider";
import { pauseReviewEligible } from "./pause-recheck";
import { DeterministicQuestionMapper, type SemanticQuestionMapper } from "./question-mapper";
import { answeredPauseDecision } from "./question-answers";
import { reusableAvailabilityWindow } from "./candidate-service";
import { buildSpanBasis, citationNames, type SpanBasis, type SpanBasisItem } from "./span-basis";
import { judgeSpanDerivation, type SpanCheck } from "./span-judge";
import { createSpanVerifier, type SpanVerdict, type SpanVerifier, type SpanVerifyItem } from "./span-verifier";

/**
 * The AI review of a pause batch (Track 45): when a run pauses on questions
 * the deterministic re-check could not answer, one model call looks at the
 * batch. Its output is a suggestion only; deterministic guardrails decide.
 * A saved-answer match is applied only when every check passes (it then does
 * not hold auto-submit, the candidate's decision of 2026-11-26, and the
 * auto-submit approval names the question by label); anything
 * else waits for the candidate with the model's reason added; a suggested
 * draft for an open-ended question is shown, never filled or stored. Any
 * model failure leaves the pauses exactly as they were. Each reviewed
 * question also gets a timeline line with its verdict, the fact key, and the
 * refusing check (and the mapper's result for a mapped question), never a value.
 *
 * (Track 160) Span answering: a fourth verdict, `derived`, answers a question
 * from the candidate's saved information (the basis) when no saved answer
 * fits; the model only chooses (offered options, basis items, a basis value
 * copied verbatim) and the deterministic checks of span-judge.ts plus an
 * independent verifier call (span-verifier.ts) decide. A derived answer is
 * marked as not the candidate's words, never saved as a fact, question memory,
 * or recorded wording, and does not hold auto-submit. Each looked-at question
 * gets a decision record on its pause (`span`). See doc 131.
 *
 * What is sent: the posting's company, title, and places; each question's
 * label, kind, options, and its whole text when the run kept one that is not
 * cut off; and the saved candidate facts the review may match, where only
 * standard-sensitivity values are sent and sensitive ones appear as "saved".
 * With span answering on (the default; INTERNSHIP_AGENT_SPAN_ANSWERS=0 turns
 * it off) it also sends the basis: the profile's school, degree, field of
 * study, GPA, graduation and education start months, city, region, and
 * country, and profile links; standard-sensitivity reusable facts in a
 * compatible scope; saved question answers that name no protected topic, ID,
 * or secret; approved resume entries and bullets; and coursework. Questions
 * naming a protected self-identification topic are never sent at all, and
 * nothing about the protected categories is sent in any form (no key,
 * description, value, or marker). Never the candidate's name, contact details,
 * address lines, postal code, high school, student ID or other IDs, sensitive
 * or protected values, secrets, or browser state. The verifier sees only each
 * question, its options, the proposed answer, and the items it cites.
 */

export const PAUSE_REVIEW_TASK: ModelTask = "application.pause_review";

export type PauseReviewRequest = {
  jobId: string;
  atsKind: AtsKind;
  posting: { companyName: string; title: string; locations: string[] };
  context: QuestionContext;
  form: RecognizedForm;
  decisions: FillDecision[];
  pauses: PauseRecord[];
  sourceRunId: string | null;
};

/**
 * Returns the decisions and pauses after the review. A matched pause comes
 * back answered (start drops it; continue and Workday keep it answered).
 */
export type PauseReviewer = (request: PauseReviewRequest) => Promise<{ decisions: FillDecision[]; pauses: PauseRecord[] }>;

export const PAUSE_REVIEW_INSTRUCTIONS = [
  "You review questions an internship application paused on, for a candidate who answers them later.",
  "Input JSON: posting (company, title, locations), questions (id, label, kind, options), and savedAnswers (key, description, scope, value; a value of \"saved\" means the candidate saved an answer whose value you are not shown).",
  "Return JSON: {\"reviews\": [{\"id\": string, \"verdict\": \"saved_answer\" | \"needs_candidate\" | \"draft\", \"key\": string | null, \"option\": string | null, \"reason\": string, \"draft\": string | null}]}, exactly one review per question id.",
  "saved_answer: only when one savedAnswers key answers the question exactly as asked (the same meaning and the same scope); set key to that key, and option to the offered option it maps to (null for a text box).",
  "needs_candidate: otherwise; reason is one plain sentence saying what the candidate must decide.",
  "draft: only for an open-ended writing prompt; draft is a short suggestion that uses only the posting and savedAnswers and claims no experience, skill, or fact that is not given (null if you cannot).",
  "Dates are not interchangeable: the start or end month or year of a past job, internship, or education entry is history, not availability, so an available start or end date never answers it, and a question about when the candidate can start or finish is availability, which a history date never answers.",
  "Never invent facts about the candidate, never choose an option that is not offered, and never answer for the candidate a question savedAnswers does not settle."
].join("\n");

/** (Track 160) The span-answering lines added to the instructions when the basis is sent. */
export const SPAN_ANSWER_INSTRUCTIONS = [
  "basis lists the candidate's saved information as items (id, kind, text); today is the current date.",
  "Return JSON reviews may also be {\"id\", \"verdict\": \"derived\", \"key\": null, \"option\", \"answer\", \"citations\", \"reason\", \"draft\": null, \"missingItem\", \"missingItemKey\"}.",
  "derived: only when no savedAnswers key fits but the answer follows directly from basis items. You never write text: answer must be an offered option exactly (for check-all, offered options joined by \"; \"), Yes or No for a single checkbox, or, for a text, number, or link box, a value copied exactly from a cited item (a name, role, school, place, link, date, number, or a list of such values), or that value as a date in another format, a class year, a duration in months or years between an entry's start and end months, or a GPA rounded to fewer decimals. Set option (null for text), citations (ids of every basis item it follows from, at least one), and reason (one sentence; never shown as the answer).",
  "Never derive: essays or open-ended prompts; anything about gender, race or ethnicity, veteran or military status, disability, sexual orientation, transgender identity; citizenship, export control, government or defense roles, clearance, debarment, conflicts of interest, criminal history, non-compete, or prior employment; opinions, interests, preferences, motivations, or plans; a No from something missing in the basis; availability for dates the saved availability does not cover in full. Use needs_candidate instead.",
  "A list of the candidate's jobs, even one the candidate saved as complete, never proves a No about past work (how a job ended, agreements signed, contractor work, an industry, or an employer's clients or related companies); use needs_candidate.",
  "A question joining parts with 'and' is derived only when every part follows; with 'or', only a Yes when one part follows.",
  "For needs_candidate (and whenever you cannot derive), set missingItem to one short question about the candidate that, once saved, would settle this question (\"Does the candidate hold a citizenship other than U.S.?\", \"Is the saved work history complete?\"), written without any of the candidate's values, and missingItemKey to a short snake_case key for that information; use a savedAnswers key or catalog fact key when one fits. Questions needing the same information get the same key."
].join("\n");

export const pauseReviewOutputSchema = z.object({
  reviews: z.array(z.object({
    id: z.string().max(10),
    verdict: z.enum(["saved_answer", "needs_candidate", "draft", "derived"]),
    key: z.string().max(80).nullable(),
    option: z.string().max(200).nullable(),
    reason: z.string().max(300),
    draft: z.string().max(2000).nullable(),
    /** (Track 160) A derived answer: an offered option, Yes/No, or a basis value copied verbatim (or a whitelisted transform of one). */
    answer: z.string().max(300).nullable().default(null),
    /** (Track 160) The basis item ids (b<n>) a derived answer follows from. */
    citations: z.array(z.string().max(10)).max(12).nullable().default(null),
    /** (Track 160, for Track 161) The saved information that would settle a question that is not derived; never a candidate value. */
    missingItem: z.string().max(200).nullable().default(null),
    missingItemKey: z.string().max(80).nullable().default(null)
  })).max(60)
});
export type PauseReviewOutput = z.infer<typeof pauseReviewOutputSchema>;
export type PauseReview = PauseReviewOutput["reviews"][number];

/** The deterministic check that refused a saved-answer match (shown on the pause as "did not pass the checks (<check>)"). */
export type PauseReviewCheck =
  | "unknown key" | "sensitive answer" | "standard answer" | "mapped question" | "statement of fact"
  | "never reused" | "scope" | "no options" | "no matching option" | "option disagrees" | "field kind"
  | "no wording store" | "field fit";

/** What became of one reviewed question: labels, fact keys, and check names only; never an answer, saved value, option, reason, or draft. */
export type PauseReviewDiagnostic = {
  id: string;
  label: string;
  verdict: PauseReview["verdict"] | "none";
  /** The model's key, only when it is one of the saved-answer keys sent (so never protected, and never the model's raw text). */
  key: CandidateFactKey | null;
  /** The check that refused a saved_answer verdict. */
  check: PauseReviewCheck | null;
  /** For a "mapped question" refusal: the mapper's status with its key (MAPPED) or policy (BLOCKED). */
  mapper: string | null;
  outcome: "matched" | "refused" | "waits" | "draft kept" | "no review" | "derived";
  /** (Track 160) A derived verdict: its tier, the check that refused it, the verifier's verdict, and the cited refs. */
  tier?: SpanTier;
  spanCheck?: SpanCheck | null;
  verifier?: SpanVerdict | "not_run";
  citations?: string[];
};

export type SavedAnswerForReview = { key: CandidateFactKey; description: string; scope?: string; value: string };

const DRAFT_REASON = "AI review suggestion; not sent. Use it with pnpm run:answer --use-draft, or write your own.";

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * The saved facts the review may match: reusable catalog facts (not
 * coursework, not the standard legal answers, not protected
 * self-identification facts), with values only for standard-sensitivity
 * facts; sensitive ones read "saved". Protected self-identification
 * categories are never sent in any form: no key, description, value, or
 * saved or not-saved marker.
 */
export function pauseReviewSavedAnswers(database: DatabaseSync, candidateId: string): SavedAnswerForReview[] {
  const answers: SavedAnswerForReview[] = [];
  const facts = getCurrentFacts(database, candidateId);
  for (const fact of facts) {
    const definition = factDefinitions[fact.key];
    if (
      fact.reusePolicy !== "auto"
      || fact.key === COURSEWORK_FACT_KEY
      || STANDARD_ANSWER_KEYS.has(fact.key)
      || definition.sensitivity === "protected"
    ) continue;
    answers.push({
      key: fact.key,
      description: definition.label,
      scope: scopeKey(fact.scope),
      value: definition.sensitivity === "standard" ? formatFactValue(fact.value) : "saved"
    });
  }
  return answers;
}

type Eligible = { id: string; pause: PauseRecord; field: BrowserField };

/** The open question pauses of this batch the review may look at, numbered q1, q2, … in form order. */
export function eligiblePauses(request: Pick<PauseReviewRequest, "form" | "decisions" | "pauses">): Eligible[] {
  const fields = new Map(request.form.fields.map((field) => [field.id, field]));
  const paused = new Set(request.decisions.filter((decision) => decision.action === "pause").map((decision) => decision.fieldId));
  const eligible: Eligible[] = [];
  for (const pause of request.pauses) {
    const field = fields.get(pause.fieldId);
    if (pause.status !== "open" || !paused.has(pause.fieldId) || !field || !pauseReviewEligible(pause, field)) continue;
    eligible.push({ id: `q${eligible.length + 1}`, pause, field });
  }
  return eligible;
}

/** The model's input for one batch; pure. */
export function buildPauseReviewInput(
  request: Pick<PauseReviewRequest, "posting">,
  eligible: readonly Eligible[],
  savedAnswers: readonly SavedAnswerForReview[],
  span?: { today: string; basis: ReadonlyArray<{ id: string; kind: string; text: string }> }
): string {
  return JSON.stringify({
    posting: { company: request.posting.companyName, title: request.posting.title, locations: request.posting.locations },
    questions: eligible.map(({ id, field }) => ({
      id,
      label: field.label,
      // (Track 160) The whole question text when the run kept one that is not cut off.
      ...(field.fullLabel && !isQuestionCutOff(field) ? { text: clip(field.fullLabel, 1500) } : {}),
      kind: field.widget === "autocomplete" ? "autocomplete" : field.kind,
      options: (field.options ?? []).slice(0, 50).map((option) => clip(option, 120))
    })),
    savedAnswers,
    ...(span ? { today: span.today, basis: span.basis } : {})
  });
}

/** (Track 160) The basis items as sent in one batch, numbered b1, b2, ... per call. */
export function numberSpanBasis(basis: SpanBasis): { sent: Map<string, SpanBasisItem>; payload: Array<{ id: string; kind: string; text: string }> } {
  const sent = new Map<string, SpanBasisItem>();
  const payload = basis.items.map((item, index) => {
    const id = `b${index + 1}`;
    sent.set(id, item);
    return { id, kind: item.kind, text: item.text };
  });
  return { sent, payload };
}

/**
 * (Track 160) Where the review's writes go: timeline lines, recorded wordings, and cost rows. The default writes
 * immediately; `pnpm questions:span` collects them and writes them only after checking the run did not change.
 */
export type PauseReviewSink = {
  event(input: { jobId: string; fromStatus: JobPostingStatus | null; toStatus: JobPostingStatus; detail: string }): void;
  alias(input: RecordQuestionAliasInput): void;
  invocation(row: ModelInvocationRecord): void;
};

export function immediatePauseReviewSink(database: DatabaseSync): PauseReviewSink {
  return {
    event: (input) => { logApplicationEvent(database, input); },
    alias: (input) => { recordQuestionAlias(database, input); },
    invocation: (row) => { recordModelInvocation(database, row); }
  };
}

/** (Track 160) What span answering needs for one batch: the basis as sent, the verifier, and the revoked labels. */
export type SpanReviewContext = {
  enabled: boolean;
  basis: SpanBasis | null;
  sent: ReadonlyMap<string, SpanBasisItem>;
  verifier: SpanVerifier | null;
  today: string;
  /** Labels (spanRevocationEventDetail) whose derived answer the candidate revoked on this application. */
  revokedDetails: ReadonlySet<string>;
  /**
   * Values the missing-item text may not contain (basis values, the values of items left out of the basis for naming a
   * protected topic (Track 166), the candidate's name, email, and phone); never sent.
   */
  forbidden: readonly string[];
  /** The saved availability window the date-boundary check reads. */
  availability: AvailabilityWindow;
};

export type PauseReviewDeps = {
  database: DatabaseSync;
  candidateId: string;
  mapper: SemanticQuestionMapper;
  sink?: PauseReviewSink;
  span?: SpanReviewContext;
};

type Applied = {
  decisions: FillDecision[]; pauses: PauseRecord[]; matched: number; drafts: number; diagnostics: PauseReviewDiagnostic[];
  /** (Track 160) Derived verdicts: how many there were, how many were applied, and what the verifier said. */
  span: { reviewed: number; derived: number; agreed: number; doubted: number };
};

/** The model's key when it is one of the keys sent; otherwise null (the model's own text is never logged). */
function sentKey(key: string | null, sent: readonly SavedAnswerForReview[]): CandidateFactKey | null {
  const parsed = candidateFactKeySchema.safeParse(key);
  return parsed.success && sent.some((answer) => answer.key === parsed.data) ? parsed.data : null;
}

/** One timeline line for one reviewed question; labels, keys, and check names only. */
export function pauseReviewDiagnosticDetail(diagnostic: PauseReviewDiagnostic): string {
  if (diagnostic.verdict === "derived") {
    const tier = diagnostic.tier ?? "B";
    const verifier = diagnostic.verifier === "agree" ? "agreed" : diagnostic.verifier === undefined || diagnostic.verifier === "not_run" ? "not run" : diagnostic.verifier;
    const outcome = diagnostic.outcome === "derived"
      ? `derived from your saved information (${citationNames(diagnostic.citations ?? [])}), verifier agreed`
      : `refused by the "${diagnostic.spanCheck ?? "unknown"}" check, verifier ${verifier}`;
    return `AI review of "${clip(diagnostic.label, 150)}" (${diagnostic.id}): verdict derived, tier ${tier}; ${outcome}.`.slice(0, 1000);
  }
  const verdict = diagnostic.verdict === "none"
    ? "no review returned"
    : `verdict ${diagnostic.verdict}${diagnostic.verdict === "saved_answer" ? `, ${diagnostic.key ? `key ${diagnostic.key}` : "no usable key"}` : ""}`;
  const outcome = diagnostic.outcome === "matched" ? "matched"
    : diagnostic.outcome === "refused" ? `refused by the "${diagnostic.check ?? "unknown"}" check${diagnostic.mapper ? ` (mapper: ${diagnostic.mapper})` : ""}`
    : diagnostic.outcome === "draft kept" ? "draft kept, not sent"
    : "waits for you";
  return `AI review of "${clip(diagnostic.label, 150)}" (${diagnostic.id}): ${verdict}; ${outcome}.`.slice(0, 1000);
}

/** The first current fact of this key whose scope applies here: the company's, then the posting country's, then the global one. */
function applicableFact(database: DatabaseSync, candidateId: string, key: CandidateFactKey, context: QuestionContext): { fact: CandidateFact; scope: FactScope } | null {
  const allowed = factDefinitions[key].allowedScopes as FactScope["kind"][];
  const scopes: FactScope[] = [];
  if (allowed.includes("company") && context.companyName) scopes.push({ kind: "company", name: context.companyName });
  if (allowed.includes("country") && context.postingCountryCode) scopes.push({ kind: "country", code: context.postingCountryCode });
  if (allowed.includes("global")) scopes.push({ kind: "global" });
  for (const scope of scopes) {
    const fact = getCurrentFact(database, candidateId, key, scope);
    if (fact) return fact.reusePolicy === "auto" ? { fact, scope } : null;
  }
  return null;
}

const OPTION_KINDS = new Set(["select", "radio"]);
// (Track 95) OPEN_QUESTION (span-answers.ts): a text box label that asks an open question or asks to list, name, describe,
// explain, specify, share, or provide something.

/** The answer text this fact gives this field, or the name of the check it fails. */
function fieldAnswer(field: BrowserField, value: boolean | string, valueType: string, modelOption: string | null): { text: string } | { failed: PauseReviewCheck } {
  const shown = formatFactValue(value);
  const listed = OPTION_KINDS.has(field.kind) || field.widget === "autocomplete" || (field.kind === "checkbox" && (field.options?.length ?? 0) >= 2);
  if (listed) {
    if (!field.options?.length) return { failed: "no options" };
    const option = matchOfferedOption(field.options, shown);
    if (!option) return { failed: "no matching option" };
    if (modelOption !== null && normalizeAnswerText(modelOption) !== normalizeAnswerText(option)) return { failed: "option disagrees" };
    return { text: option };
  }
  if (field.kind === "checkbox") return typeof value === "boolean" ? { text: shown } : { failed: "field kind" };
  if (["text", "textarea", "url", "number"].includes(field.kind)) {
    if (valueType === "date") return { failed: "field kind" };
    // (Track 95) A saved Yes or No never answers a text box whose label asks what, which, where, when, who, or how (or asks to
    // list, name, describe, explain, specify, share, or provide).
    if (typeof value === "boolean" && OPEN_QUESTION.test(field.label.trim())) return { failed: "field kind" };
    return { text: shown };
  }
  return { failed: "field kind" };
}

/**
 * The deterministic guardrails over the model's reviews; every check must
 * pass before a saved-answer match is applied. Pure apart from reading the
 * saved facts, the timeline lines, and the recorded wordings it writes for
 * applied matches. (Track 160) A derived verdict passes span-judge.ts's checks
 * and then the independent verifier (one call for the batch) before it is
 * applied; every looked-at question gets a span decision record on its pause.
 */
export async function applyPauseReview(
  reviews: readonly PauseReview[],
  request: PauseReviewRequest,
  eligible: readonly Eligible[],
  sent: readonly SavedAnswerForReview[],
  deps: PauseReviewDeps
): Promise<Applied> {
  let decisions = request.decisions;
  let pauses = request.pauses;
  let matched = 0;
  let drafts = 0;
  const spanCounts = { reviewed: 0, derived: 0, agreed: 0, doubted: 0 };
  const sink = deps.sink ?? immediatePauseReviewSink(deps.database);
  const span = deps.span;
  const at = new Date().toISOString();
  const byId = new Map(eligible.map((entry) => [entry.id, entry]));
  const done = new Set<string>();
  const diagnostics = new Map<string, PauseReviewDiagnostic>(eligible.map((entry) => [
    entry.id,
    { id: entry.id, label: entry.field.label, verdict: "none", key: null, check: null, mapper: null, outcome: "no review" }
  ]));
  const mark = (id: string, patch: Partial<PauseReviewDiagnostic>) => {
    const current = diagnostics.get(id);
    if (current) diagnostics.set(id, { ...current, ...patch });
  };
  const status = getJobPosting(deps.database, request.jobId)?.status ?? "APPLYING";
  const log = (detail: string) => sink.event({ jobId: request.jobId, fromStatus: status, toStatus: status, detail: detail.slice(0, 1000) });
  const currentPause = (fieldId: string, fallback: PauseRecord) => pauses.find((pause) => pause.fieldId === fieldId) ?? fallback;
  const replacePause = (fieldId: string, next: PauseRecord) => {
    pauses = pauses.map((pause) => (pause.fieldId === fieldId ? next : pause));
  };
  const note = (entry: Eligible, reason: string) => {
    const current = currentPause(entry.pause.fieldId, entry.pause);
    const base = current.question.split(" AI review: ")[0]!;
    replacePause(entry.pause.fieldId, { ...current, question: `${base} AI review: ${clip(reason, 200)}`.slice(0, 500) });
  };
  // (Track 160) The decision record of a question span answering left to the candidate, with the missing basis item.
  const asked = (entry: Eligible, review: PauseReview | null, check: SpanCheck, verifier: SpanDecision["verifier"], refs: readonly string[]) => {
    if (!span?.enabled) return;
    const keyInput = { suggestedKey: entry.pause.suggestedKey, modelKey: review?.missingItemKey ?? null };
    const raw = review?.missingItem ?? null;
    // (Track 166) The whole model-written text is screened for a protected topic before cleanMissingItem clips it to 160
    // characters, so a topic past the clip is never kept.
    const item = raw !== null && mentionsProtectedTopic(raw) ? null : cleanMissingItem(raw, span.forbidden);
    const source = missingItemKeySource(keyInput)?.source;
    const key = missingItemKeyFor(keyInput);
    const record: SpanDecision = {
      tier: spanTier(entry.field), outcome: "asked", check, verifier, citations: [...refs].slice(0, 12),
      basisVersion: span.basis?.version ?? null, at, missingItem: item,
      missingItemKey: key !== null && !(item === null && source === "slug") ? key : null
    };
    replacePause(entry.pause.fieldId, { ...currentPause(entry.pause.fieldId, entry.pause), span: record });
  };
  const refuseDerived = (entry: Eligible, review: PauseReview, tier: SpanTier, check: SpanCheck, verifier: SpanDecision["verifier"], refs: readonly string[]) => {
    mark(entry.id, { outcome: "refused", tier, spanCheck: check, verifier, citations: [...refs] });
    note(entry, `span answering could not derive it (${check}); answer it yourself.`);
    asked(entry, review, check, verifier, refs);
  };
  type Passed = { entry: Eligible; review: PauseReview; text: string; refs: string[]; cited: Array<{ id: string; text: string }> };
  const passed: Passed[] = [];
  for (const review of reviews) {
    const entry = byId.get(review.id);
    if (!entry || done.has(review.id)) continue;
    done.add(review.id);
    mark(review.id, { verdict: review.verdict, key: review.verdict === "saved_answer" ? sentKey(review.key, sent) : null });
    const { pause, field } = entry;
    if (review.verdict === "saved_answer") {
      const failed = await savedAnswerCheck(review, entry, request, sent, deps);
      if ("failed" in failed) {
        mark(review.id, { outcome: "refused", check: failed.failed, mapper: failed.mapper ?? null });
        note(entry, `AI review suggested a saved answer, but it did not pass the checks (${failed.failed}); answer it yourself.`);
        continue;
      }
      const { key, scope, text } = failed;
      // (Track 111) The AI review never produces a several-option answer.
      const decision = answeredPauseDecision(field, text, { kind: "fact", key, scope: scopeKey(scope) }, { allowSet: false });
      if (!decision) {
        mark(review.id, { outcome: "refused", check: "field fit" });
        note(entry, "AI review suggested a saved answer, but it did not pass the checks (field fit); answer it yourself.");
        continue;
      }
      mark(review.id, { outcome: "matched" });
      decisions = decisions.map((current) => (current.fieldId === field.id ? { ...decision, reason: aiReviewMatchReason(field.label) } : current));
      replacePause(field.id, { ...pause, status: "answered", answer: text, suggestedKey: key, suggestedScope: scopeKey(scope) });
      matched += 1;
      log(`AI review matched '${clip(field.label, 150)}' to saved answer ${key} (${scopeKey(scope)}).`);
      sink.alias({
        candidateId: deps.candidateId, wording: pause.label, target: { kind: "fact", factKey: key, scopeKey: scopeKey(scope) },
        atsKind: request.atsKind, fieldKind: pause.fieldKind ?? field.kind, options: field.options ?? [], source: "ai_review", sourceRunId: request.sourceRunId
      });
      continue;
    }
    if (review.verdict === "derived") {
      spanCounts.reviewed += 1;
      const judgement = await judgeSpanDerivation({
        field,
        review: { answer: review.answer, option: review.option, citations: review.citations },
        sent: span?.sent ?? new Map(),
        context: request.context,
        availability: span?.availability ?? { start: null, end: null },
        today: span?.today ?? at.slice(0, 10),
        mapper: deps.mapper,
        revoked: span?.revokedDetails.has(spanRevocationEventDetail(field.label)) ?? false,
        spanEnabled: span?.enabled === true && span.basis !== null
      });
      if (!judgement.ok) {
        refuseDerived(entry, review, judgement.tier, judgement.check, "not_run", judgement.refs);
        continue;
      }
      passed.push({
        entry, review, text: judgement.text, refs: judgement.refs,
        cited: (review.citations ?? []).map((id) => ({ id, text: span?.sent.get(id)?.text ?? "" }))
      });
      continue;
    }
    if (review.verdict === "draft") {
      const text = review.draft?.trim() ?? "";
      if (text && !pause.draft && (field.kind === "textarea" || isDraftableQuestion({ label: field.label, kind: field.kind }))) {
        replacePause(field.id, { ...pause, draft: { text: text.slice(0, 4000), gate: null, reason: DRAFT_REASON, source: "pause_review" } });
        drafts += 1;
        mark(review.id, { outcome: "draft kept" });
        asked(entry, review, "model: new information", "not_run", []);
        continue;
      }
    }
    mark(review.id, { outcome: "waits" });
    if (review.reason.trim()) note(entry, review.reason);
    asked(entry, review, "model: new information", "not_run", []);
  }
  if (passed.length > 0) {
    // One independent verifier call for every derivation that passed the deterministic checks; only "agree" is applied.
    const items: SpanVerifyItem[] = passed.map(({ entry, text, cited }) => ({
      id: entry.id, question: questionTextOf(entry.field), kind: entry.field.widget === "autocomplete" ? "autocomplete" : entry.field.kind,
      options: entry.field.options ?? [], answer: text, cited
    }));
    const verdicts = span?.verifier ? await span.verifier(request.jobId, items) : null;
    for (const { entry, review, text, refs } of passed) {
      const verdict: SpanDecision["verifier"] = verdicts ? verdicts.get(entry.id) ?? "unsure" : "not_run";
      if (verdict !== "agree") {
        spanCounts.doubted += 1;
        refuseDerived(entry, review, "B", verdict === "disagree" ? "verifier disagree" : "verifier unsure", verdict, refs);
        continue;
      }
      spanCounts.agreed += 1;
      const basisVersion = span!.basis!.version;
      const decision = answeredPauseDecision(entry.field, text, { kind: "derived", citations: refs, basisVersion }, { allowSet: true });
      if (!decision) {
        refuseDerived(entry, review, "B", "field fit", verdict, refs);
        continue;
      }
      const applied = decision.action === "skip" ? decision : { ...decision, reason: derivedAnswerReason(entry.field.label) };
      decisions = decisions.map((current) => (current.fieldId === entry.field.id ? applied : current));
      replacePause(entry.field.id, {
        ...currentPause(entry.field.id, entry.pause), status: "answered", answer: text,
        span: { tier: "B", outcome: "derived", check: null, verifier: "agree", citations: refs, basisVersion, at }
      });
      spanCounts.derived += 1;
      mark(entry.id, { outcome: "derived", tier: "B", spanCheck: null, verifier: "agree", citations: refs });
    }
  }
  return {
    decisions, pauses, matched, drafts, diagnostics: eligible.flatMap((entry) => diagnostics.get(entry.id) ?? []), span: spanCounts
  };
}

async function savedAnswerCheck(
  review: PauseReview,
  entry: Eligible,
  request: PauseReviewRequest,
  sent: readonly SavedAnswerForReview[],
  deps: PauseReviewDeps
): Promise<{ key: CandidateFactKey; scope: FactScope; text: string } | { failed: PauseReviewCheck; mapper?: string }> {
  const { field } = entry;
  const parsed = candidateFactKeySchema.safeParse(review.key);
  if (!parsed.success || !sent.some((answer) => answer.key === parsed.data)) return { failed: "unknown key" };
  const key = parsed.data;
  const definition = factDefinitions[key];
  if (definition.sensitivity !== "standard") return { failed: "sensitive answer" };
  // (Track 111) A saved skill set answers only check-all-that-apply questions, through the planner, never the AI review.
  if (key === COURSEWORK_FACT_KEY || STANDARD_ANSWER_KEYS.has(key) || SKILL_SET_FACT_KEYS.has(key)) return { failed: "standard answer" };
  const mapping = await deps.mapper.map(field.label, { ...request.context, fieldKind: field.kind });
  if (mapping.status !== "UNMAPPED") {
    return { failed: "mapped question", mapper: mapping.status === "MAPPED" ? `MAPPED ${mapping.key}` : mapping.status === "BLOCKED" ? `BLOCKED ${mapping.policy}` : mapping.status };
  }
  // (Track 152) A question the run kept whole is refused when its whole text maps to the catalog or names a statement of fact.
  if (field.fullLabel) {
    const full = await deps.mapper.map(field.fullLabel, { ...request.context, fieldKind: field.kind });
    if (full.status !== "UNMAPPED") {
      return { failed: "mapped question", mapper: full.status === "MAPPED" ? `MAPPED ${full.key}` : full.status === "BLOCKED" ? `BLOCKED ${full.policy}` : full.status };
    }
  }
  if (factGroupsOf(field.label).length > 0 || (field.fullLabel !== undefined && factGroupsOf(field.fullLabel).length > 0)) return { failed: "statement of fact" };
  if (questionSaveBlocker({ label: field.label, fieldId: field.id, fieldKind: field.kind, companyName: request.context.companyName ?? null })) return { failed: "never reused" };
  const found = applicableFact(deps.database, deps.candidateId, key, request.context);
  if (!found) return { failed: "scope" };
  const answer = fieldAnswer(field, found.fact.value, definition.valueType, review.option);
  if ("failed" in answer) return answer;
  // The match must be repeatable from its recorded wording, so later continues keep it marked as an AI review match.
  if (!questionAliasStoreAvailable(deps.database)) return { failed: "no wording store" };
  return { key, scope: found.scope, text: answer.text };
}

/**
 * A reviewer for one run invocation (start, continue, or one Workday walk):
 * at most one model call per distinct batch, and at most `maxCalls` calls.
 * (Track 160) With span answering on (`span`, default true), the batch also
 * gets the basis, and at most one verifier call checks the derivations that
 * passed the deterministic checks.
 */
export function createPauseReviewer(deps: {
  provider: ModelProvider;
  database: DatabaseSync;
  candidateId?: string;
  mapper?: SemanticQuestionMapper;
  maxCalls?: number;
  /** (Track 160) Span answering; default on. */
  span?: boolean;
  /** (Track 160) The independent verifier; default a second call to the same provider. Null verifies nothing, so nothing is derived. */
  verifier?: SpanVerifier | null;
  /** (Track 160) Where the writes go; default immediately. */
  sink?: PauseReviewSink;
  /** (Track 160) Today's date (YYYY-MM-DD) for the transforms; default the current date. */
  today?: string;
}): PauseReviewer {
  const reviewed = new Set<string>();
  const maxCalls = deps.maxCalls ?? 3;
  let calls = 0;
  const sink = deps.sink ?? immediatePauseReviewSink(deps.database);
  const spanOn = deps.span !== false;
  const verifier = deps.verifier === undefined
    ? createSpanVerifier({ provider: deps.provider, database: deps.database, record: (row) => sink.invocation(row) })
    : deps.verifier;
  const guard: PauseReviewDeps = {
    database: deps.database,
    candidateId: deps.candidateId ?? LOCAL_CANDIDATE_ID,
    mapper: deps.mapper ?? new DeterministicQuestionMapper(),
    sink
  };
  return async (request) => {
    const unchanged = { decisions: request.decisions, pauses: request.pauses };
    const eligible = eligiblePauses(request);
    if (eligible.length === 0) return unchanged;
    const signature = eligible.map(({ pause }) => `${pause.fieldId}\u0000${pause.label}`).sort().join("\u0001");
    if (reviewed.has(signature) || calls >= maxCalls) return unchanged;
    reviewed.add(signature);
    calls += 1;
    const sent = pauseReviewSavedAnswers(deps.database, guard.candidateId);
    const today = deps.today ?? new Date().toISOString().slice(0, 10);
    let span: SpanReviewContext = {
      enabled: false, basis: null, sent: new Map(), verifier: null, today, revokedDetails: new Set(), forbidden: [], availability: { start: null, end: null }
    };
    let basisPayload: Array<{ id: string; kind: string; text: string }> | null = null;
    if (spanOn) {
      const basis = buildSpanBasis(deps.database, guard.candidateId, request.context);
      const numbered = numberSpanBasis(basis);
      basisPayload = numbered.payload;
      const candidate = getCandidate(deps.database, guard.candidateId);
      span = {
        enabled: true, basis, sent: numbered.sent, verifier, today,
        revokedDetails: new Set(listApplicationEvents(deps.database, request.jobId).map((event) => event.detail ?? "")),
        forbidden: [
          ...basis.items.flatMap((item) => item.values),
          ...basis.withheldValues,
          ...[candidate?.fullName, candidate?.preferredName, candidate?.email, candidate?.phone, candidate?.legalFirstName, candidate?.legalLastName]
            .filter((value): value is string => Boolean(value))
        ],
        availability: reusableAvailabilityWindow(deps.database)
      };
    }
    const input = buildPauseReviewInput(request, eligible, sent, basisPayload ? { today, basis: basisPayload } : undefined);
    const instructions = spanOn ? `${PAUSE_REVIEW_INSTRUCTIONS}\n${SPAN_ANSWER_INSTRUCTIONS}` : PAUSE_REVIEW_INSTRUCTIONS;
    const status = getJobPosting(deps.database, request.jobId)?.status ?? "APPLYING";
    const event = (detail: string) => sink.event({ jobId: request.jobId, fromStatus: status, toStatus: status, detail });
    let output: PauseReviewOutput;
    let usage: { durationMs: number; inputTokens: number; outputTokens: number };
    try {
      const result = await deps.provider.complete({
        task: PAUSE_REVIEW_TASK, tier: "cheap", jobId: request.jobId, instructions, input,
        schema: pauseReviewOutputSchema, maxOutputTokens: 8000, reasoningEffort: "low"
      });
      sink.invocation({
        task: PAUSE_REVIEW_TASK, tier: "cheap", model: result.model, jobId: request.jobId, inputTokens: result.inputTokens,
        outputTokens: result.outputTokens, durationMs: result.durationMs, outcome: "succeeded"
      });
      output = result.value;
      usage = { durationMs: result.durationMs, inputTokens: result.inputTokens, outputTokens: result.outputTokens };
    } catch (error) {
      sink.invocation({
        task: PAUSE_REVIEW_TASK, tier: "cheap", model: "unavailable", jobId: request.jobId, inputTokens: 0, outputTokens: 0, durationMs: 0, outcome: "failed"
      });
      const name = error instanceof Error ? error.name : "Error";
      event(`AI review could not run (${clip(name, 60)}); the questions wait for you as before.`);
      return unchanged;
    }
    const applied = await applyPauseReview(output.reviews, request, eligible, sent, { ...guard, span });
    event(`AI review looked at ${eligible.length} open question(s): ${applied.matched} matched saved answers, ${eligible.length - applied.matched - applied.span.derived} wait for you, ${applied.drafts} suggested drafts (${Math.round(usage.durationMs)} ms, ${Math.round(usage.inputTokens)} input and ${Math.round(usage.outputTokens)} output tokens).`);
    if (applied.span.reviewed > 0) {
      event(`Span answering: ${applied.span.derived} derived from your saved information, ${applied.span.reviewed - applied.span.derived} left to you (verifier: ${applied.span.agreed} agreed, ${applied.span.doubted} disagreed or unsure).`);
    }
    for (const diagnostic of applied.diagnostics) event(pauseReviewDiagnosticDetail(diagnostic));
    return { decisions: applied.decisions, pauses: applied.pauses };
  };
}

/**
 * The default reviewer: the configured model (tier cheap), or none when no
 * model is configured or INTERNSHIP_AGENT_PAUSE_REVIEW=0 turns it off.
 * (Track 160) INTERNSHIP_AGENT_SPAN_ANSWERS=0 turns span answering off and keeps the rest of the review.
 */
export function createDefaultPauseReviewer(options: {
  database: DatabaseSync;
  candidateId?: string;
  env?: Record<string, string | undefined>;
}): PauseReviewer | null {
  const env = options.env ?? process.env;
  if (env.INTERNSHIP_AGENT_PAUSE_REVIEW?.trim() === "0") return null;
  const provider = new OpenAiCompatibleProvider({ timeoutMs: 90_000 });
  if (!provider.available) return null;
  return createPauseReviewer({ provider, database: options.database, candidateId: options.candidateId, span: spanAnswersEnabled(env) });
}

/** (Track 160) Span answering is on unless INTERNSHIP_AGENT_SPAN_ANSWERS=0 (the candidate's decision, 2026-12-05). */
export function spanAnswersEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.INTERNSHIP_AGENT_SPAN_ANSWERS?.trim() !== "0";
}
