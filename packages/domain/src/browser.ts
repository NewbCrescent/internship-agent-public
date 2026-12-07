import { z } from "zod";

import { atsKindSchema } from "./ats";

/**
 * Milestone 7 browser automation. Deterministic Playwright mechanics fill
 * what the candidate already knows; semantic ambiguity pauses for the
 * candidate; final submission needs a second explicit approval. The browser
 * never guesses, never bypasses safeguards, and never submits unapproved.
 */

export const browserFieldKindSchema = z.enum([
  "text",
  "number",
  "email",
  "tel",
  "url",
  "date",
  "textarea",
  "select",
  "radio",
  "checkbox",
  "file",
  "unknown"
]);

/** (Track 123) Real forms list every school (3,379 options on one Greenhouse list, 3,302 on a Lever list); recognition trims beyond this. */
export const BROWSER_FIELD_OPTIONS_MAX = 10_000;
/** (Track 152) The longest whole question text recognition keeps beside the 300-character label (fullLabel). */
export const BROWSER_FIELD_FULL_LABEL_MAX = 4_000;
/** Pause records (stored with the run, shown in the answer inbox) keep at most this many of a field's options. */
export const PAUSE_OPTIONS_MAX = 500;
/** A pause record's copy of a field's options: at most PAUSE_OPTIONS_MAX, none when the field has none. */
export function pauseOptions(options: readonly string[] | undefined): { options: string[] } | Record<string, never> {
  return options?.length ? { options: options.slice(0, PAUSE_OPTIONS_MAX) } : {};
}
/** (Track 124, Track 149) A label recognition clipped: at the 300-character label limit, or ending in "…". */
export function isClippedLabel(label: string): boolean {
  return label.length >= 300 || label.endsWith("…");
}
/** (Track 152) The text a question's classification reads: its full text when recognition kept one, else its label. */
export function questionTextOf(question: { label: string; fullLabel?: string | undefined }): string {
  return question.fullLabel ?? question.label;
}
/** (Track 152) Whether a question's deciding words may be missing: a kept full text that hit its limit or ends in "…", or, with none kept, a clipped label (isClippedLabel). */
export function isQuestionCutOff(question: { label: string; fullLabel?: string | undefined }): boolean {
  return question.fullLabel !== undefined
    ? question.fullLabel.length >= BROWSER_FIELD_FULL_LABEL_MAX || question.fullLabel.endsWith("…")
    : isClippedLabel(question.label);
}

export const browserFieldSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(300),
  /** (Track 152) The whole question text when it is longer than the 300-character label (Lever's question block, a long Workday or Greenhouse statement), bounded to BROWSER_FIELD_FULL_LABEL_MAX; absent on short labels and older records. Classification reads it; display, identity, and memory keys keep label. */
  fullLabel: z.string().min(1).max(BROWSER_FIELD_FULL_LABEL_MAX).optional(),
  kind: browserFieldKindSchema,
  required: z.boolean(),
  /** Real forms list every country or school; recognition trims beyond BROWSER_FIELD_OPTIONS_MAX (Track 123). */
  options: z.array(z.string().min(1).max(200)).max(BROWSER_FIELD_OPTIONS_MAX).optional(),
  /** A value the site already shows (a Workday default, a saved draft), kept when nothing better is known. */
  currentValue: z.string().min(1).max(300).optional(),
  /** A type-ahead field (Lever's location box, Ashby's "Start typing..." input, an async react-select): the value is typed and a suggestion picked. */
  widget: z.enum(["autocomplete"]).optional(),
  /** (Track 111) A question that takes several options (a checkbox group, a multi-select list); absent on older records. */
  multiple: z.boolean().optional()
});

export const recognizedFormSchema = z.object({
  url: z.string().min(1).max(2_000),
  title: z.string().max(300),
  fields: z.array(browserFieldSchema).max(120)
});

/**
 * `keep` leaves a value the site already shows (a resume Handshake pre-attached)
 * exactly as it is. `remove` records a history row the run deleted because it
 * is not one of the candidate's (Workday's My Experience).
 */
export const fillActionSchema = z.enum(["fill", "choose", "check", "upload", "keep", "pause", "skip", "remove"]);

/** The candidate's local three-detector voice-proxy gate result for one draft. */
export const voiceGateSummarySchema = z.object({
  passed: z.boolean(),
  averagePercentile: z.number(),
  targetAverage: z.number(),
  detectors: z.record(z.string(), z.object({ score: z.number(), percentile: z.number(), passed: z.boolean() })),
  /** Detector-informed revisions used (0 when the first draft passed). */
  revisions: z.number().int().min(0)
});

/**
 * A model draft in the candidate's voice. Generated text is never candidate
 * truth: it fills a field only after the voice gate passes, and is shown for
 * review before the submit approval.
 */
export const voiceDraftSchema = z.object({
  text: z.string().max(4_000),
  gate: voiceGateSummarySchema.nullable(),
  /** Why the draft did not fill the field (gate failure, unsupported claim, …). */
  reason: z.string().max(500).nullable(),
  /** Who wrote it: the voice drafter (absent on older runs) or the AI review of a pause batch, whose suggestion is never filled. */
  source: z.enum(["voice", "pause_review"]).optional()
});

export const decisionBasisSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("voice_draft"), gate: voiceGateSummarySchema }),
  z.object({
    kind: z.literal("fact"),
    key: z.string().min(1),
    scope: z.string().min(1),
    // (Track 162) The exact question text a saved AI consent answered, logged on the timeline.
    statement: z.string().min(1).max(BROWSER_FIELD_FULL_LABEL_MAX).optional()
  }),
  z.object({ kind: z.literal("package-answer"), prompt: z.string().min(1) }),
  z.object({ kind: z.literal("profile"), field: z.string().min(1) }),
  z.object({ kind: z.literal("resume_entry"), entryId: z.string().uuid() }),
  z.object({ kind: z.literal("variant"), variantId: z.string().uuid() }),
  z.object({ kind: z.literal("base_resume"), baseResumeId: z.string().uuid() }),
  z.object({ kind: z.literal("candidate_document"), documentId: z.string().uuid() }),
  z.object({ kind: z.literal("question_answer"), answerId: z.string().uuid() }),
  /**
   * (Track 160) An answer span answering derived from the candidate's saved information (span-answers.ts): the
   * citations name the basis items it follows from (`<stable id>#<hash of the item text>`), and `basisVersion` is the
   * basis it was derived against. Never the candidate's own words, and never saved as a candidate fact.
   */
  z.object({
    kind: z.literal("derived"),
    citations: z.array(z.string().min(1).max(160)).min(1).max(12),
    basisVersion: z.string().regex(/^[0-9a-f]{16}$/)
  }),
  /**
   * Accepted or signed under the candidate's standing settings
   * (standing-consent.ts): `group` is a StandingGroup, "e-signature", or
   * "signature-date"; `statement` is the field label, or for a signed
   * statement its whole text (fullLabel, Track 199), as read.
   */
  z.object({
    kind: z.literal("standing_consent"),
    setting: z.enum(["accept_data_consent", "sign_attestations", "both"]),
    group: z.string().min(1).max(40),
    statement: z.string().min(1).max(BROWSER_FIELD_FULL_LABEL_MAX)
  })
]);

/** The longest text a decision's reason or a pause question holds (fillDecisionSchema, pauseSuggestionSchema, pauseRecordSchema). */
export const DECISION_TEXT_MAX = 500;

/**
 * A decision's reason or a pause question bounded to DECISION_TEXT_MAX, a
 * shortened one ending with an ellipsis (Track 72: a pause that quoted a saved
 * coursework answer and a long label stopped a whole run). Only explanatory
 * text is bounded here: a statement accepted or signed under the standing
 * settings keeps its exact text in its basis and timeline line.
 */
export function clipDecisionText(text: string, max: number = DECISION_TEXT_MAX): string {
  if (text.length <= max) return text;
  let kept = text.slice(0, max - 1);
  // Never leave half of a surrogate pair before the ellipsis.
  if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
  return `${kept.trimEnd()}…`;
}

export const pauseSuggestionSchema = z.object({
  question: z.string().min(1).max(DECISION_TEXT_MAX),
  key: z.string().min(1).max(80).nullable(),
  scope: z.string().min(1).max(160).nullable(),
  safeguard: z.boolean(),
  /** (Track 124) A saved fact exists or may exist for suggestedKey, but the deterministic rules decided it does not settle this question as asked (the resolver held it, or the saved value deliberately picks none of the offered options); the board files it as the candidate's question, never as a saved fact left unused. */
  heldByRule: z.literal(true).optional()
});

/**
 * (Track 146) What a decision's field was on the load the run planned or filled it on, so a later load's field is
 * matched by its question when the site renumbers its controls (Rippling's `field-<n>`, Oracle Candidate Experience's
 * `<name>-<n>`). `label` is the label as read, invisible characters dropped, spaces collapsed, lower-case; `options`
 * is a digest of a radio or check-box question's offered options in order; `occurrence` counts earlier fields on the
 * same form with the same label, kind, options, and `multiple`.
 */
export const fieldIdentitySchema = z.object({
  label: z.string().max(300),
  kind: browserFieldKindSchema,
  options: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  multiple: z.literal(true).optional(),
  occurrence: z.number().int().min(0).max(119)
});

export const fillDecisionSchema = z.object({
  fieldId: z.string().min(1).max(200),
  action: fillActionSchema,
  value: z.string().max(4_000).nullable(),
  basis: decisionBasisSchema.nullable(),
  reason: z.string().min(1).max(DECISION_TEXT_MAX),
  pause: pauseSuggestionSchema.nullable(),
  /** (Track 111) For a multi-select `choose`: exactly the options left chosen; `value` holds them joined by "; ". */
  values: z.array(z.string().min(1).max(200)).min(1).max(100).optional(),
  /** (Track 146) The field's identity on the load this decision was saved on; absent on older runs and on records that name no field (a hold, the kept attachment). */
  field: fieldIdentitySchema.optional()
});

export const pauseStatusSchema = z.enum(["open", "answered"]);

/**
 * (Track 160) Span answering's decision record for one reviewed question: its tier ("A" statements of fact, "B"
 * closed factual questions, "open-ended" prompts that are never derived), whether the answer was derived or asked of
 * the candidate, the check that refused it, the independent verifier's verdict, the cited basis items, and the basis
 * version. `candidateAnswered` marks a question span answering left to the candidate that the candidate then answered
 * (a possible false negative). `missingItem` and `missingItemKey` (asked only) name, without any candidate value, the
 * saved information that would settle it (Track 161 ranks them).
 */
export const spanDecisionSchema = z.object({
  tier: z.enum(["A", "B", "open-ended"]),
  outcome: z.enum(["derived", "asked"]),
  check: z.string().max(60).nullable(),
  verifier: z.enum(["agree", "disagree", "unsure", "not_run"]),
  citations: z.array(z.string().min(1).max(160)).max(12),
  basisVersion: z.string().regex(/^[0-9a-f]{16}$/).nullable(),
  at: z.iso.datetime(),
  candidateAnswered: z.literal(true).optional(),
  missingItem: z.string().min(1).max(160).nullable().optional(),
  missingItemKey: z.string().regex(/^[a-z0-9_]{1,60}$/).nullable().optional()
});

export const pauseRecordSchema = z.object({
  fieldId: z.string().min(1).max(200),
  label: z.string().min(1).max(300),
  /** (Track 152) The field's fullLabel when the pause was recorded; absent on older runs. */
  fullLabel: z.string().min(1).max(BROWSER_FIELD_FULL_LABEL_MAX).optional(),
  question: z.string().min(1).max(DECISION_TEXT_MAX),
  suggestedKey: z.string().min(1).max(80).nullable(),
  suggestedScope: z.string().min(1).max(160).nullable(),
  safeguard: z.boolean(),
  /** Sensitive pauses (EEO/demographic) are never filled from memory and never remembered. */
  sensitive: z.boolean(),
  /** File-upload pauses: the candidate attaches the document; text answers never fill them. */
  upload: z.boolean().default(false),
  status: pauseStatusSchema,
  answer: z.string().max(4_000).nullable(),
  /** The best voice draft when drafting could not fill the field; the candidate writes the answer. */
  draft: voiceDraftSchema.nullable().default(null),
  /** The field's kind and offered options when the pause was recorded; absent on older runs. */
  fieldKind: browserFieldKindSchema.optional(),
  options: z.array(z.string().min(1).max(200)).max(PAUSE_OPTIONS_MAX).optional(),
  /** (Track 111) A question that takes several options (a checkbox group, a multi-select list); absent on older records. */
  multiple: z.boolean().optional(),
  /** (Track 124) A saved fact exists or may exist for suggestedKey, but the deterministic rules decided it does not settle this question as asked (the resolver held it, or the saved value deliberately picks none of the offered options); the board files it as the candidate's question, never as a saved fact left unused. */
  heldByRule: z.literal(true).optional(),
  /** (Track 160) Span answering's decision record for this question; absent when span answering never looked at it. */
  span: spanDecisionSchema.optional()
});

export const browserRunStatusSchema = z.enum([
  "started",
  "paused-needs-input",
  "awaiting-approval",
  "submitting",
  "submitted",
  "failed",
  "cancelled"
]);

/** The graduation profile a run used: the default answer, or the alternate profile a transcript form needs. */
export const applicationProfileSchema = z.enum(["default", "transcript"]);

export const browserRunSchema = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid(),
  applicationUrl: z.url(),
  status: browserRunStatusSchema,
  packageId: z.string().uuid(),
  variantId: z.string().uuid().nullable(),
  /** Set when the run uploads a candidate-supplied base resume instead of the rendered variant. */
  baseResumeId: z.string().uuid().nullable().default(null),
  /** The graduation profile the run used (default, or the alternate transcript profile); absent on runs saved before migration 0029. */
  applicationProfile: applicationProfileSchema.nullable().optional(),
  atsKind: atsKindSchema,
  atsConfidence: z.number().min(0).max(1),
  suggestedAtsKind: atsKindSchema.nullable(),
  /** Explicit candidate confirmation (auto-classified or manually confirmed, including generic). */
  atsConfirmed: z.boolean(),
  decisions: z.array(fillDecisionSchema),
  pauses: z.array(pauseRecordSchema),
  submittedAnswers: z.record(z.string(), z.string()).nullable(),
  confirmationText: z.string().max(2_000).nullable(),
  submissionApprovedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime()
});

export type BrowserFieldKind = z.infer<typeof browserFieldKindSchema>;
export type BrowserField = z.infer<typeof browserFieldSchema>;
export type RecognizedForm = z.infer<typeof recognizedFormSchema>;
export type FillAction = z.infer<typeof fillActionSchema>;
export type DecisionBasis = z.infer<typeof decisionBasisSchema>;
export type PauseSuggestion = z.infer<typeof pauseSuggestionSchema>;
export type FieldIdentity = z.infer<typeof fieldIdentitySchema>;
export type FillDecision = z.infer<typeof fillDecisionSchema>;
export type PauseStatus = z.infer<typeof pauseStatusSchema>;
export type PauseRecord = z.infer<typeof pauseRecordSchema>;
export type SpanDecision = z.infer<typeof spanDecisionSchema>;
/** A decision with its reason and pause question bounded by clipDecisionText; the run-save safety net (Track 72). */
export function boundDecisionText(decision: FillDecision): FillDecision {
  return {
    ...decision,
    reason: clipDecisionText(decision.reason),
    pause: decision.pause ? { ...decision.pause, question: clipDecisionText(decision.pause.question) } : null
  };
}

/** A pause record with its question bounded by clipDecisionText; the run-save safety net (Track 72). */
export function boundPauseQuestion(pause: PauseRecord): PauseRecord {
  return { ...pause, question: clipDecisionText(pause.question) };
}

export type BrowserRunStatus = z.infer<typeof browserRunStatusSchema>;
export type BrowserRun = z.infer<typeof browserRunSchema>;
export type ApplicationProfile = z.infer<typeof applicationProfileSchema>;
export type VoiceGateSummary = z.infer<typeof voiceGateSummarySchema>;
export type VoiceDraft = z.infer<typeof voiceDraftSchema>;
