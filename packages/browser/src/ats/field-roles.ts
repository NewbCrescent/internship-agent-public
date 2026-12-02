import type { BrowserField, FieldRole } from "@internship-agent/domain";

type RolePattern = { role: FieldRole; pattern: RegExp };

/**
 * Canonical application form model: every recognized field maps to one
 * semantic role. The `eeo` role covers demographic and equal-opportunity
 * questions, which are sensitive by construction — they pause unless the
 * candidate's saved voluntary self-identification answer matches exactly one
 * offered option (ats/self-identification.ts), and answers given in-session
 * are never remembered. The candidate's own pronoun question is not `eeo`, even
 * worded "gender pronouns": it takes the saved pronouns answer (Track 82); only a
 * label isOwnPronounsQuestion accepts is exempt, so another person's "gender
 * pronouns" label stays `eeo` (Track 92b).
 */
const ROLE_PATTERNS: RolePattern[] = [
  { role: "email", pattern: /\b(e-?mail|email address)\b/i },
  { role: "phone", pattern: /\b(phone|mobile|telephone|cell)\b/i },
  { role: "resume", pattern: /\b(resume|cv|curriculum vitae)\b|r[eé]sum[eé]|add resume|attach resume/i },
  { role: "cover", pattern: /\bcover ?letter\b/i },
  { role: "linkedin", pattern: /linked ?in/i },
  { role: "github", pattern: /github/i },
  { role: "portfolio", pattern: /\b(portfolio|website|personal site)\b/i },
  { role: "work-auth", pattern: /\b(authoriz|eligible to work|legally able to work)\b/i },
  { role: "sponsorship", pattern: /\bsponsor(ship)?\b/i },
  { role: "start-date", pattern: /\b(start date|available|availability|begin work)\b/i },
  { role: "location", pattern: /\b(location|city|address|where are you|relocat)\b/i },
  { role: "name", pattern: /\b(full name|first name|last name|preferred name|your name)\b/i },
  {
    role: "eeo",
    pattern: /\b(gender|race|racial|ethnicity|ethnic|veterans?|disabilit(?:y|ies)|sexual orientation|transgender|age over|hispanic|latin[oaxe]|lgbt\w*|equal opportunity|voluntary self-identification|demographic|sex(?!\s*offend))\b/i
  }
];

// (Track 92b) Pronoun words a label may offer as examples ("(e.g. she/her)", "(he/him, she/her)"); they name no one.
const EXAMPLE_PRONOUN = String.raw`(?:he|him|his|she|her|hers|they|them|their|theirs|xe|xem|xyr|ze|zir|hir|ey|em|eir|fae|faer)`;
// An example set is two or more pronoun words joined by "/" ("she/her", "he/him/his"); sets are joined by commas,
// semicolons, or "or".
const EXAMPLE_SET = String.raw`${EXAMPLE_PRONOUN}(?:\s*\/\s*${EXAMPLE_PRONOUN})+`;
const EXAMPLE_SETS = String.raw`${EXAMPLE_SET}(?:\s*[,;]?\s*(?:or\s+)?${EXAMPLE_SET})*(?:,?\s*etc\.?)?`;
const EXAMPLE_LEAD = String.raw`(?:e\.?\s?g\.?|ex\.?|for example|such as|i\.?\s?e\.?)[,:]?\s*`;
// "(e.g. she/her)", "(she/her, he/him)": a trailing parenthetical holding only example sets. "(them)" or "(mentee)" is
// not one.
const EXAMPLE_PARENTHETICAL = new RegExp(String.raw`\s*\(\s*(?:${EXAMPLE_LEAD})?${EXAMPLE_SETS}\s*\)$`);
// ", e.g. they/them" at the end of a label: example sets after an example word only.
const EXAMPLE_TAIL = new RegExp(String.raw`\s*[,:;\-–—]?\s*\b${EXAMPLE_LEAD}${EXAMPLE_SETS}$`);
const PRONOUN_HINT_PARENTHETICAL = /\s*\((?:optional|voluntary|required|not required)\)$/;
// Exact lead-in sentences a form puts before the candidate's own pronoun question, as normalized below
// (Strava's Ashby form, real held runs of 2026-11-28).
const OWN_PRONOUNS_PREAMBLES: readonly string[] = [
  "we are dedicated to fostering the same safe and inclusive environment for our candidates as our employees. "
];
const OWN_ADJECTIVES = String.raw`(?:(?:preferred|personal) )*`;
// The candidate's own pronoun question, in full ("gender pronouns" already read as "pronouns").
const OWN_PRONOUNS_SHAPES: readonly RegExp[] = [
  // "Pronouns", "Your pronouns", "Preferred Pronoun", "Personal pronouns", "Gender pronouns", "Preferred gender pronouns"
  new RegExp(String.raw`^(?:your )?${OWN_ADJECTIVES}pronouns?$`),
  // "What are your pronouns?", "What are your personal gender pronouns?"
  new RegExp(String.raw`^(?:what|which) (?:are|is) your ${OWN_ADJECTIVES}pronouns?$`),
  // "What pronouns do you use?", "Which pronouns do you use?"
  /^(?:what|which) pronouns do you (?:use|prefer|go by)$/,
  // "Please share your pronouns"
  new RegExp(String.raw`^(?:please )?(?:share|enter|select|choose|indicate|list|provide|specify) your ${OWN_ADJECTIVES}pronouns$`),
  // "What pronouns should we use when referring to you?"
  /^(?:what|which) pronouns (?:should we|would you like us to|do you want us to) use (?:for you|when (?:referring to|addressing) you|to (?:refer to|address) you)$/
];

/**
 * (Track 92b) The question a pronoun label asks: lower-cased, required markers dropped, a trailing "(optional)"-style
 * hint, example sets and trailing punctuation removed, "pronoun(s)" read as "pronouns" and "gender pronouns" as
 * "pronouns".
 */
function pronounQuestionText(label: string): string {
  let text = label
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[‘’`]/g, "'")
    .replace(/[*✱]+/g, " ")
    .replace(/\bpronoun\(s\)/g, "pronouns")
    .replace(/\s+/g, " ")
    .trim();
  for (let i = 0; i < 4; i += 1) {
    const before = text;
    text = text
      .replace(PRONOUN_HINT_PARENTHETICAL, "")
      .replace(EXAMPLE_PARENTHETICAL, "")
      .replace(EXAMPLE_TAIL, "")
      .replace(/[.?!:;,\s]+$/, "")
      .trim();
    if (text === before) break;
  }
  return text.replace(/\bgender (pronouns?)\b/g, "$1");
}

/** (Track 92b) Whether a label names pronouns at all ("Pronouns", "Preferred Pronoun"; never "pronunciation"). */
export function mentionsPronouns(label: string): boolean {
  return /\bpronouns?\b/i.test(label.normalize("NFKC"));
}

/**
 * (Track 92b) Whether a label is the candidate's own pronoun question, the only question the saved pronouns answer:
 * the question it asks (pronounQuestionText), after at most one known lead-in sentence (OWN_PRONOUNS_PREAMBLES), is in
 * full one of OWN_PRONOUNS_SHAPES. Any other label naming pronouns (another person's, "name and pronouns", "Gender
 * identity and pronouns", a parenthetical that is not a hint or example set) is not, so it pauses. An allow-list, not a
 * list of other people (Track 92's deny-list failed three rechecks).
 */
export function isOwnPronounsQuestion(label: string): boolean {
  let text = pronounQuestionText(label);
  const preamble = OWN_PRONOUNS_PREAMBLES.find((lead) => text.startsWith(lead));
  if (preamble) text = text.slice(preamble.length);
  return OWN_PRONOUNS_SHAPES.some((shape) => shape.test(text));
}

export function classifyFieldRole(field: BrowserField): FieldRole {
  if (field.kind === "email") return "email";
  if (field.kind === "tel") return "phone";
  if (field.kind === "file") return classifyUploadRole(field.label, field.id);
  // (Track 122) A question whose answers name disability (the CC-305 form's "Please check one of the boxes below:") is
  // self-identification whatever its label.
  if ((field.options ?? []).filter((option) => /\bdisabilit(?:y|ies)\b/i.test(option)).length >= 2) return "eeo";
  // The candidate's own pronoun question is the saved pronouns answer's (question-mapper.ts `pronouns`), not
  // self-identification, even worded "gender pronouns" (Strava, Track 82); only a label isOwnPronounsQuestion accepts is
  // read that way, so another person's "gender pronouns" or "gender identity and pronouns" still names gender and stays
  // eeo (Track 92b).
  const label = isOwnPronounsQuestion(field.label) ? field.label.replace(/\bgender\s+pronouns?\b/gi, "pronouns") : field.label;
  for (const { role, pattern } of ROLE_PATTERNS) {
    if (pattern.test(label)) return role;
  }
  return field.kind === "unknown" ? "unknown" : "custom";
}

/**
 * File fields are routed by what they ask for. Only a field that names a
 * resume or CV receives the resume and only a transcript field receives the
 * transcript; a cover letter or an unlabeled attachment is the candidate's
 * call, so it never silently receives the resume.
 */
export function classifyUploadRole(label: string, fieldId?: string): "resume" | "transcript" | "cover" | "document" {
  if (/\btranscripts?\b|\bacademic record\b/i.test(label) || /\btranscript\b/i.test(fieldId ?? "")) return "transcript";
  if (/\bcover ?letter\b/i.test(label) || /\bcover/i.test(fieldId ?? "")) return "cover";
  if (/\b(resume|cv|curriculum vitae)\b|r[eé]sum[eé]|add resume|attach resume/i.test(label)) return "resume";
  if (fieldId && (/^file-input-0$/i.test(fieldId) || /\b(resume|cv)\b/i.test(fieldId))) return "resume";
  return "document";
}

/** True when the form asks the candidate to upload a transcript. */
export function hasTranscriptField(fields: BrowserField[]): boolean {
  return fields.some((field) => field.kind === "file" && classifyUploadRole(field.label, field.id) === "transcript");
}

/** Sensitive roles pause unless the candidate's saved voluntary self-identification answer matches exactly one offered option (ats/self-identification.ts); answers given in-session are never remembered. */
export function isSensitiveRole(role: FieldRole): boolean {
  return role === "eeo";
}
