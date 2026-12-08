import type { BrowserField, BrowserFieldKind, RecognizedForm } from "@internship-agent/domain";
import { BROWSER_FIELD_FULL_LABEL_MAX, BROWSER_FIELD_OPTIONS_MAX, browserFieldSchema, hasMultiSelectWording } from "@internship-agent/domain";

import { isCaptchaTokenControl } from "./challenge";

/** A raw form control as read from the page, before interpretation. */
export type RawControl = {
  tag: "input" | "textarea" | "select" | "button";
  type?: string;
  name?: string;
  id?: string;
  label?: string;
  placeholder?: string;
  required?: boolean;
  options?: string[];
  /** The value the control already shows, if any. */
  value?: string;
  /**
   * Adapter-internal: a react-select list or a checkbox group read as one
   * control. `autocomplete` (a type-ahead field) is copied onto the field so
   * the planner types and picks a suggestion instead of filling.
   */
  widget?: "combobox" | "checkbox-group" | "autocomplete";
  /**
   * Adapter-internal: a handle for a control with no id or name, written to
   * the element as `data-ia-control` so the field can be found again.
   */
  ref?: string;
  /**
   * Adapter-internal: a bare ARIA combobox input (not react-select),
   * "readonly" when it cannot be typed into. Its list is read by opening it
   * (createPlaywrightPage.collectControls).
   */
  listbox?: "readonly" | "editable";
  /**
   * (Track 111) The control takes several options: a native `<select
   * multiple>`, a react-select isMulti list, or an Oracle multi-select pill
   * list. recognizeFields copies it onto the field as `multiple: true`.
   */
  multiple?: boolean;
  /**
   * (Track 152) Adapter-internal: the collector's fuller reading of the same
   * label when its label was cut in the page (Lever's question block read by
   * collectControlsIn at 300 characters). recognizeFields keeps it as the
   * field's fullLabel.
   */
  fullLabel?: string;
  /**
   * (Track 207) Adapter-internal: the heading of the section a Workday file
   * drop sits in (collectWorkdayControlsIn); markWorkdayResumeUpload reads it.
   * recognizeFields ignores it.
   */
  section?: string;
};

/** Required markers sites append to labels: `*`, `∗`, `✱`, `＊`, or "(required)". */
const REQUIRED_MARKER = /\s*(?:[*∗✱＊]+|\(required\))\s*$/i;

/**
 * Strips a trailing required marker ("Full name✱", "Phone ✱", "Email *",
 * "Name (required)") and says whether one was there.
 */
export function stripRequiredMarker(label: string): { label: string; marked: boolean } {
  let text = label.trim();
  let marked = false;
  for (let guard = 0; guard < 3 && REQUIRED_MARKER.test(text); guard += 1) {
    text = text.replace(REQUIRED_MARKER, "").trim();
    marked = true;
  }
  return { label: text, marked };
}

/** Button words that are never a question's whole label. */
const ACTION_WORD = /^(?:discard|back|next|previous|submit|cancel|continue|save|close|done|apply|edit|remove|delete)$/i;

const MAX_FIELDS = 120;
const MAX_LABEL = 300;
const MAX_ID = 200;
const MAX_OPTION = 200;
const MAX_OPTIONS = BROWSER_FIELD_OPTIONS_MAX;

/**
 * Invisible characters sites draw into labels: soft hyphen, combining
 * grapheme joiner, Arabic letter mark, Hangul fillers, Khmer inherent vowels,
 * Mongolian variation selectors, zero-width space/joiners and direction
 * marks, bidi embeddings and isolates, word joiner and invisible operators,
 * variation selectors, the byte-order mark. Dover's outlined inputs carry an
 * empty notched-outline legend holding only U+200B. Global: use it only with
 * `.replace`, never `.test` (lastIndex makes a global regex stateful).
 * handshake-executor.ts's in-page `collectControlsIn` keeps its own copy.
 */
export const INVISIBLE_CHARACTERS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;

/** Page text with invisible characters removed and whitespace collapsed. */
export function readableText(text: string | null | undefined): string {
  return (text ?? "").replace(INVISIBLE_CHARACTERS, "").replace(/\s+/g, " ").trim();
}

/** A generated UUID, the whole text. */
const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A generated UUID anywhere in the text ("question_<uuid>"). */
const UUID_IN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HAS_WORD_CHARACTER = /[\p{L}\p{N}]/u;

/** A control name usable as a label: never a generated id holding a UUID (Dover names custom questions by UUID). */
export function nameAsLabel(name: string | null | undefined): string {
  const text = readableText(name);
  return UUID_IN.test(text) ? "" : text;
}

/** The label text a control reads: its label, then placeholder, then a name that is not a generated id. */
function labelSourceOf(control: RawControl): string {
  for (const candidate of [readableText(control.label), readableText(control.placeholder)]) {
    const text = stripRequiredMarker(candidate).label;
    if (HAS_WORD_CHARACTER.test(text) && !UUID_ONLY.test(text)) return candidate;
  }
  const name = nameAsLabel(control.name);
  return HAS_WORD_CHARACTER.test(name) ? name : "";
}

/** Trims page text to a schema limit instead of rejecting the whole form. */
function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max - 1).trimEnd() + "…";
}

/** (Track 152) The whole question text when it is longer than the label limit: the collector's fuller reading of the label it used, else that label; required marker stripped, bounded to BROWSER_FIELD_FULL_LABEL_MAX. */
function fullQuestionText(control: RawControl, source: string, label: string): string | undefined {
  const fuller = control.fullLabel && source === readableText(control.label) ? stripRequiredMarker(readableText(control.fullLabel)).label : label;
  return fuller.length > MAX_LABEL ? clip(fuller, BROWSER_FIELD_FULL_LABEL_MAX) : undefined;
}

/** Chatbot controls (e.g. Oracle Digital Assistant) are floating page widgets, never application questions. */
export function isChatbotControl(control: RawControl): boolean {
  return /^oda-|^chatbot|chatbot/i.test(control.id || control.name || "");
}

/**
 * Deterministic form recognition. Labels resolve from aria/label text first,
 * then placeholder, then a name that is not a generated id (no UUID) — never
 * guessed from layout or pixels. Invisible characters are removed first, and
 * a source with no letter or digit left (Dover's U+200B legend) or that is a
 * bare UUID is skipped; with none left the control is "Unlabeled". No model
 * participates: recognition is a pure function of the DOM snapshot.
 * (Track 152) A label longer than 300 characters, or one the collector cut in
 * the page and read again in full, also keeps its whole text (at most
 * BROWSER_FIELD_FULL_LABEL_MAX) as the field's fullLabel; label is unchanged.
 */
export function recognizeFields(controls: RawControl[]): BrowserField[] {
  const fields: BrowserField[] = [];
  for (const control of controls.slice(0, MAX_FIELDS)) {
    if (control.tag === "button") continue;
    if (control.tag === "input" && ["submit", "hidden", "image", "button", "reset"].includes((control.type ?? "").toLowerCase())) {
      continue;
    }
    // The hidden CAPTCHA token field is page machinery, never a question.
    if (isCaptchaTokenControl(control) || isChatbotControl(control)) continue;
    const source = labelSourceOf(control);
    const stripped = stripRequiredMarker(source);
    const label = stripped.label;
    const fullLabel = fullQuestionText(control, source, label);
    const labelMarked = stripRequiredMarker(readableText(control.label)).marked;
    // An unknown control labelled only with an action word ("Discard", "Next") is a button, not a field.
    if (kindOf(control) === "unknown" && ACTION_WORD.test(label.trim())) continue;
    const options = control.options?.map((option) => clip(readableText(option), MAX_OPTION)).filter(Boolean).slice(0, MAX_OPTIONS);
    const kind = kindOf(control);
    // (Track 111) Several options: every checkbox group by markup, a list the
    // collector read as multi-select, or a react-select list whose label says
    // "select all that apply". Plural wording alone never flags a radio set.
    const multiple =
      (kind === "checkbox" && (options?.length ?? 0) >= 2) ||
      (kind === "select" && control.multiple === true) ||
      (control.widget === "combobox" && hasMultiSelectWording(label));
    fields.push(browserFieldSchema.parse({
      id: clip(control.id || control.name || control.ref || `${control.tag}-${fields.length}`, MAX_ID),
      label: clip(label || `Unlabeled ${control.tag} control ${fields.length + 1}`, MAX_LABEL),
      ...(fullLabel ? { fullLabel } : {}),
      kind,
      required: (control.required ?? false) || stripped.marked || labelMarked,
      options,
      currentValue: control.value?.trim() ? clip(control.value.trim(), MAX_LABEL) : undefined,
      widget: control.widget === "autocomplete" ? "autocomplete" : undefined,
      ...(multiple ? { multiple: true } : {})
    }));
  }
  return fields;
}

export function recognizeForm(url: string, title: string, controls: RawControl[]): RecognizedForm {
  return { url, title: title.slice(0, 300), fields: recognizeFields(controls) };
}

function kindOf(control: RawControl): BrowserFieldKind {
  if (control.tag === "textarea") return "textarea";
  if (control.tag === "select") return "select";
  if (control.tag !== "input") return "unknown";
  switch ((control.type ?? "text").toLowerCase()) {
    case "email": return "email";
    case "tel": return "tel";
    case "url": return "url";
    case "date": return "date";
    // The Workday collector's split month/day/year boxes, typed part by part by the Workday adapter.
    case "workday-date": return "date";
    case "file": return "file";
    case "checkbox": return "checkbox";
    case "radio": return "radio";
    case "number": return "number";
    case "text":
    case "search":
    case "month":
      return "text";
    default:
      return "unknown";
  }
}

/**
 * A label that names a CAPTCHA or bot check. "Challenge" alone is not one
 * ("Describe a technical challenge you solved"); visible challenge widgets
 * are found by challenge.ts instead.
 */
const SAFEGUARD_PATTERN = /\b(?:captcha|recaptcha|hcaptcha|bot check|prove you.?re (?:a )?human|verify (?:that )?you(?:'re| are) (?:a )?human|are you a robot|i'?m not a robot|security check|(?:captcha|security|human verification) challenge|access denied)\b/i;

/** The label recognizeFields gives a control with no label, placeholder, or name. */
export const UNLABELED_CONTROL_LABEL = /^Unlabeled (?:input|textarea|select|button) control \d+$/;

/** (Track 106) Field-id prefix of an Oracle CE single-choice pill question (`cx-select-pills`), read by collectControlsIn (which keeps its own copy). */
export const ORACLE_CHOICE_ID_PREFIX = "oracle-choice-";
/** (Track 111) Field-id prefix of an Oracle CE multi-select pill question (collectControlsIn keeps its own copy). */
export const ORACLE_MULTI_ID_PREFIX = "oracle-multi-";
/** (Track 106) Field-id prefix of a required Oracle CE question whose answer control the agent does not read (collectControlsIn keeps its own copy). */
export const UNREAD_QUESTION_ID_PREFIX = "unread-question-";
/** (Track 106) A required question the agent saw but could not read the answer control of: it always pauses (planAutofill). Pure. */
export function isUnreadQuestion(field: BrowserField): boolean {
  return field.kind === "unknown" && field.id.startsWith(UNREAD_QUESTION_ID_PREFIX);
}

/** Labels that must pause the run instead of being filled or submitted past. */
export function isSafeguardField(field: BrowserField): boolean {
  return SAFEGUARD_PATTERN.test(field.label);
}

/** Ids of job-alert, newsletter, and talent-community signup boxes (Phenom's "notifiedEmail" box beside a posting). */
const SIGNUP_ID = /notif(?:y|ied|ication)|job[-_]?alerts?|alert[-_]?email|subscri|newsletter|talent[-_]?(?:community|network)/i;

/** A text or email box that signs up for job alerts or a newsletter: never an application field. Pure. */
export function isSignupField(field: BrowserField): boolean {
  return (field.kind === "text" || field.kind === "email") && SIGNUP_ID.test(field.id);
}

/** A list's own search box, labelled only "Search". */
const SEARCH_BOX = /^(?:search|search\s*(?:\.\.\.|…)|type to search|search options)$/i;

/** A list's own search box (Rippling's phone-country popover): never a question. Pure. */
export function isListSearchBox(field: BrowserField): boolean {
  return field.kind === "text" && SEARCH_BOX.test(stripRequiredMarker(readableText(field.label)).label);
}

/** Button labels that count as the terminal application submit. */
export function isSubmitControl(control: RawControl): boolean {
  if (control.tag !== "button" && (control.type ?? "").toLowerCase() !== "submit") return false;
  const text = `${control.label ?? ""} ${control.type ?? ""}`;
  return /\b(submit|apply|send application|complete application)\b/i.test(text);
}

/**
 * Confirmation phrases. The longer ones ("thank you for applying", "we've
 * received your application") come before the bare "thank you", so they tally
 * as their own phrases: a job description that already says "Thank you for
 * your interest" cannot hide a later "Thank you for applying".
 */
const CONFIRMATION_PATTERN = /\b(thanks for applying|application (?:has been|was|is) (?:successfully )?(?:submitted|received|complete)|thank you for applying|we[’']ve received your application|we have received your application|thank you|application received|successfully submitted|confirmation|we received your application|application submitted|applied on|submission received|applied successfully)\b/i;

/**
 * Confirmation that appeared because of the submit click: the phrase must
 * occur more often after the click than before it, so a page that already
 * says "confirmation" or "thank you" cannot pass for a submitted one. Each
 * phrase is counted on its own ("thank you for applying" is not "thank you").
 */
export function readNewConfirmation(before: string, after: string): string | null {
  const counts = (text: string) => {
    const tally = new Map<string, { count: number; text: string }>();
    for (const match of text.match(new RegExp(CONFIRMATION_PATTERN.source, "gi")) ?? []) {
      const phrase = match.toLocaleLowerCase("en-US");
      const entry = tally.get(phrase);
      tally.set(phrase, { count: (entry?.count ?? 0) + 1, text: entry?.text ?? match });
    }
    return tally;
  };
  const earlier = counts(before);
  for (const [phrase, entry] of counts(after)) {
    if (entry.count > (earlier.get(phrase)?.count ?? 0)) return entry.text;
  }
  return null;
}

/** Confirmation detection on the landing page after submit. */
export function readConfirmationFromText(bodyText: string): string | null {
  const match = bodyText.match(CONFIRMATION_PATTERN);
  return match ? match[0].slice(0, 2_000) : null;
}

/**
 * Waits until a page's form has rendered: controls exist and their count
 * holds steady for `stableMs`. Client-rendered forms (Ashby, parts of
 * Greenhouse) draw fields seconds after the load event. Gives up quietly at
 * `timeoutMs` so the caller reads whatever is there.
 */
export async function waitForStableControls(
  count: () => Promise<number>,
  options: { intervalMs?: number; stableMs?: number; timeoutMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}
): Promise<number> {
  const intervalMs = options.intervalMs ?? 250;
  const stableMs = options.stableMs ?? 1_000;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = now();
  let last = await count();
  let steadySince = now();
  while (now() - started < timeoutMs) {
    if (last > 0 && now() - steadySince >= stableMs) return last;
    await sleep(intervalMs);
    const current = await count();
    if (current !== last) { last = current; steadySince = now(); }
  }
  return last;
}
