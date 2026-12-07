import type { BrowserFieldKind } from "./browser";
import { candidateFactKeySchema, type CandidateFact, type CandidateFactKey } from "./candidate-facts";
import { mentionsCompany, mentionsSiteTenant, mentionsSiteTenantAbbreviation, normalizeCompanyName } from "./company-name";
import { isMultiSelectField, parseMultiSelectAnswer } from "./multi-select";
import { matchOfferedOption, normalizeAnswerText, normalizeQuestionText } from "./question-answer-memory";
import { factGroupsOf, type FactGroup } from "./standing-consent";
import { isDraftableQuestion } from "./voice";

/**
 * (Track 160) Span answering: the candidate's saved information is the basis, and a question that follows from it is
 * answered without asking (the candidate's decision, 2026-12-05). These are its pure rules. The model only chooses
 * (in span or not, which basis items, which offered option, which basis value); the code decides. Protected
 * self-identification is never sent or derived; statements of fact are answered only through the hand-written
 * entailment table below; open-ended prompts and essays are never derived ("no writing essays", "no ai writing
 * basically", 2026-12-05); a free-text answer must be a saved value copied verbatim or a whitelisted pure transform
 * of one. See docs/technical/10-candidate-memory-policy/131-span-answering-from-saved-information-track-160-2026-12-05.md.
 */

/** The kinds of saved information a basis item comes from. */
export type SpanBasisKind = "profile" | "fact" | "saved_answer" | "resume_entry" | "resume_bullet" | "course";

/** What the whitelisted transforms may read from a basis item (dates, the graduation date, the GPA, an entry's months). */
export type SpanDerivable = {
  dates?: string[];
  graduationDate?: string;
  gpa?: string;
  duration?: { start: string; end: string | null };
};

/** A cited basis item as the value check reads it: its kind, its atomic values, and what the transforms may read. */
export type SpanCitedItem = { kind: SpanBasisKind; values: readonly string[]; derive?: SpanDerivable };

export type SpanTier = "A" | "B" | "open-ended";

// Protected self-identification topics, matched in a question or its options. Over-matching is intended: a question it
// catches keeps today's handling and never reaches a model.
const PROTECTED_TEXT = /\b(?:gender|genders|sex|sexes|races?|racial|ethnic\w*|hispanic|latin[oaxe]s?|veterans?|military|armed forces|uniformed services?|national guard|active duty|service ?members?|disab\w*|handicap\w*|impairment\w*|sexual orientation|heterosexual|homosexual|gay|lesbian|bisexual|queer|lgbt\w*|transgender|gender identity|non-?binary|pronouns?)\b/i;
const PROTECTED_OPTION = /^(?:male|female|man|woman)$|\bwhite\b|\basian\b|\bblack or african american\b|\bamerican indian\b|\balaska native\b|\bnative hawaiian\b|\bpacific islander\b|\btwo or more races\b|\bprotected veteran\b|\bi have a disability\b|\bi am a veteran\b/i;

/** Whether a question or any of its options names a protected self-identification topic. */
export function mentionsProtectedTopic(text: string, options: readonly string[] = []): boolean {
  if (PROTECTED_TEXT.test(text)) return true;
  return options.some((option) => {
    const flat = option.replace(/\s+/g, " ").trim();
    return PROTECTED_TEXT.test(flat) || PROTECTED_OPTION.test(flat.replace(/[.!]+$/, ""));
  });
}

/** IDs and secrets never enter the basis: a saved answer or fact whose question names one is left out. */
export const ID_OR_SECRET = /\b(?:student|school|university|campus|employee|member|applicant|candidate|national|tax|passport|driver'?s?\s+licen[cs]e)\s*(?:id|identification|number|no\.?|#)(?![a-z])|\bssn\b|\bsocial security\b|\bpass(?:word|code|phrase)\b|\bpin\b|\btoken\b|\bapi key\b|\bcookies?\b/i;
const SECRET_VALUE = /\bssn\b|\bsocial security\b|\bpass(?:word|code|phrase)\b|\bpin\b|\btoken\b|\bapi key\b|\bcookies?\b/i;

/** Whether a question names an ID or a secret (ID_OR_SECRET), or its answer names a secret. */
export function namesIdOrSecret(question: string, answer = ""): boolean {
  return ID_OR_SECRET.test(question) || SECRET_VALUE.test(answer);
}

/** Tier A: statements of fact and legal questions, answered only through TIER_A_ENTAILMENTS. */
export const SPAN_STATEMENT_GROUPS: ReadonlySet<FactGroup> = new Set<FactGroup>([
  "citizenship-export", "government-clearance", "debarment", "conflict-of-interest", "criminal-history", "prior-employment",
  "non-compete", "relatives", "work-authorization", "age", "residence", "demographic"
]);
const TIER_A_WORDS = /\bnon-?solicit\w*|\bnon-?compet\w*|\bsecurity clearance\b|\bclearance\b|\bgovernment\b|\bdepartment of defense\b|\bdod\b|\bexport control\w*|\bitar\b|\bu\.?\s?s\.? persons?\b|\bcitizen\w*|\bnationality\b|\bdebar\w*|\bconflicts? of interest\b|\bcriminal\b|\bconvict\w*|\bfelon\w*/i;

/** Wordings that ask for new information (opinions, interests, motivations, plans, or prose): never derived. */
export const NEW_INFORMATION = /\bwhy\b|\binterest(?:s|ed|ing)?\b|\bexcit\w*|\bpassion\w*|\bmotivat\w*|\binspir\w*|\bhope\b|\bhoping\b|\bgoals?\b|\baspir\w*|\bplans?\b|\bplanning\b|\bfuture\b|\bprefer\w*|\bfavou?rite\b|\bopinions?\b|\bthoughts?\b|\bbelieve\b|\bfeel\b|\bvalues?\b|\bpersonality\b|\bhobb(?:y|ies)\b|\benjoy\w*|\bhow would you\b|\bwhat would you\b|\bif you (?:were|could|had)\b|\bimagine\b|\banything else\b|\badditional (?:information|comments)\b|\brank\w*|\bweakness\w*|\bstrengths?\b|\bdescribe\b|\btell us\b|\btell me\b|\bexplain\b|\bwalk us through\b|\bshare\b|\bproud\b|\bcover letter\b/i;

/**
 * (Track 95) A text box label that asks an open question (what, which, where, when, who, how) or asks to list, name,
 * describe, explain, specify, share, or provide something: a Yes or No never answers it (the AI review and span answering).
 */
export const OPEN_QUESTION = /^(?:what|which|where|when|who|whom|whose|how|list|name|describe|explain|please (?:list|name|describe|explain|specify|share|provide))\b/i;

/** The tier a question belongs to; reads its label and, when kept, its whole text. */
export function spanTier(question: { label: string; fullLabel?: string; kind: BrowserFieldKind; options?: readonly string[] }): SpanTier {
  const texts = [question.label, ...(question.fullLabel ? [question.fullLabel] : [])];
  if (texts.some((text) => factGroupsOf(text).some((group) => SPAN_STATEMENT_GROUPS.has(group)) || TIER_A_WORDS.test(text))) return "A";
  if (question.kind === "textarea" || isDraftableQuestion({ label: question.label, kind: question.kind })) return "open-ended";
  if (texts.some((text) => NEW_INFORMATION.test(text))) return "open-ended";
  return "B";
}

const NEGATED = /\bnot\b|n['’]t\b|\bnever\b|\bno longer\b|\bneither\b|\bnor\b|\bwithout\b|\bunless\b|\bexcept\b|\bother than\b|\bunable\b|\bfail(?:ed)? to\b/i;

/** A wording the model may misread: negated or double-negated, or a compound question (several asks). Null otherwise. */
export function spanMisreadGuard(text: string): "negated wording" | "compound question" | null {
  if (NEGATED.test(text)) return "negated wording";
  if ((text.match(/\?/g) ?? []).length >= 2) return "compound question";
  const asks = text.split(";").filter((part) => part.trim().split(/\s+/).filter(Boolean).length >= 3);
  if (asks.length >= 2) return "compound question";
  return null;
}

/** Whether an answer says no (no, none, not, never, n/a, "I have not", …). */
export function isNegativeAnswer(text: string): boolean {
  return /^(?:no|none|not|never|n a|i have not|i am not|i do not|i haven t|i don t|i m not)\b/.test(normalizeAnswerText(text));
}

// ---- Whitelisted pure transforms: the only derivations of a free-text value.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH = /^(\d{4})-(\d{2})$/;

/** An ISO date or month in other formats (and, with classYear, the class year): the formats a form may ask for. */
export function dateFormats(value: string, options: { classYear?: boolean } = {}): string[] {
  const trimmed = value.trim();
  const day = ISO_DATE.exec(trimmed);
  const month = day ? null : ISO_MONTH.exec(trimmed);
  const parts = day ?? month;
  if (!parts) return [];
  const y = parts[1]!;
  const m = Number(parts[2]);
  if (m < 1 || m > 12) return [];
  const mm = parts[2]!;
  const name = MONTH_NAMES[m - 1]!;
  const out = [`${y}-${mm}`, `${mm}/${y}`, `${m}/${y}`, `${name} ${y}`, `${name.slice(0, 3)} ${y}`, y];
  if (day) {
    const dd = day[3]!;
    const d = Number(dd);
    out.unshift(`${y}-${mm}-${dd}`, `${mm}/${dd}/${y}`, `${m}/${d}/${y}`);
    out.push(`${name} ${d}, ${y}`);
  }
  if (options.classYear) out.push(`Class of ${y}`);
  return [...new Set(out)];
}

/** The academic standing a graduation date in April to June gives today; null for any other month. */
export function academicStanding(graduationDate: string, today: string): "Freshman" | "Sophomore" | "Junior" | "Senior" | null {
  const grad = /^(\d{4})-(\d{2})/.exec(graduationDate.trim());
  const now = /^(\d{4})-(\d{2})/.exec(today.trim());
  if (!grad || !now) return null;
  const gradMonth = Number(grad[2]);
  if (gradMonth < 4 || gradMonth > 6) return null;
  const academicYearEnd = Number(now[2]) >= 7 ? Number(now[1]) + 1 : Number(now[1]);
  const remaining = Number(grad[1]) - academicYearEnd;
  return (["Senior", "Junior", "Sophomore", "Freshman"] as const)[remaining] ?? null;
}

/** The months (counted inclusively) between an entry's start and end months (a current entry: until today), and whole years. */
export function durationValues(startMonth: string, endMonth: string | null, today: string): string[] {
  const start = /^(\d{4})-(\d{2})/.exec(startMonth.trim());
  const end = /^(\d{4})-(\d{2})/.exec((endMonth ?? today).trim());
  if (!start || !end) return [];
  const months = (Number(end[1]) * 12 + Number(end[2])) - (Number(start[1]) * 12 + Number(start[2])) + 1;
  if (months < 1) return [];
  const out = [`${months}`, `${months} ${months === 1 ? "month" : "months"}`];
  if (months % 12 === 0) {
    const years = months / 12;
    out.push(`${years}`, `${years} ${years === 1 ? "year" : "years"}`);
  }
  return out;
}

/** A GPA as saved and rounded half-up to one and two decimals ("3.691" gives 3.691, 3.69, 3.7). */
export function gpaValues(gpa: string): string[] {
  const match = /^(\d+)\.(\d+)$/.exec(gpa.trim());
  if (!match) return /^\d+$/.test(gpa.trim()) ? [gpa.trim()] : [];
  const whole = match[1]!;
  const fraction = match[2]!;
  const out = [gpa.trim()];
  for (const places of [2, 1]) {
    if (fraction.length > places) {
      let digits = Number(whole + fraction.slice(0, places));
      if (Number(fraction[places]) >= 5) digits += 1;
      const text = String(digits).padStart(places + 1, "0");
      out.push(`${text.slice(0, -places)}.${text.slice(-places)}`);
    } else {
      out.push(`${whole}.${fraction.padEnd(places, "0")}`);
    }
  }
  return [...new Set(out)];
}

/** Every value a cited item allows a free-text answer to equal (normalized): its atomic values and their transforms. */
function allowedValues(cited: readonly SpanCitedItem[], today: string): Set<string> {
  const allowed = new Set<string>();
  const add = (value: string) => {
    const key = normalizeAnswerText(value);
    if (key) allowed.add(key);
  };
  for (const item of cited) {
    item.values.forEach(add);
    const derive = item.derive;
    if (!derive) continue;
    for (const date of derive.dates ?? []) dateFormats(date).forEach(add);
    if (derive.graduationDate) {
      dateFormats(derive.graduationDate, { classYear: true }).forEach(add);
      const standing = academicStanding(derive.graduationDate, today);
      if (standing) add(standing);
    }
    if (derive.gpa) gpaValues(derive.gpa).forEach(add);
    if (derive.duration) durationValues(derive.duration.start, derive.duration.end, today).forEach(add);
  }
  return allowed;
}

const containsWords = (haystack: string, needle: string) => needle !== "" && ` ${haystack} `.includes(` ${needle} `);

/** (Track 194) A not-applicable option ("Other/Not Applicable", "Not applicable/Do not recall", "N/A"), normalized. */
export function isNotApplicableOption(option: string): boolean {
  return /^(?:other )?(?:not applicable|n a)(?: (?:other|do not recall|i do not recall))?$/.test(normalizeAnswerText(option));
}

/** The check that refuses a derived answer's value, or null when every value in it is traceable to a cited item. */
export function spanValueCheck(input: {
  kind: BrowserFieldKind;
  widget?: "autocomplete";
  multiple?: boolean;
  answer: string;
  options?: readonly string[];
  cited: readonly SpanCitedItem[];
  today: string;
}): null | "not a basis value" | "prose" | "unsupported option detail" {
  const options = input.options ?? [];
  const listed = input.kind === "select" || input.kind === "radio" || input.kind === "checkbox" || (input.widget === "autocomplete" && options.length > 0);
  const citedValues = input.cited.flatMap((item) => item.values.map(normalizeAnswerText)).filter(Boolean);
  if (listed) {
    const multi = isMultiSelectField({ kind: input.kind, options: [...options], multiple: input.multiple });
    let chosen: string[];
    if (multi) {
      const parsed = parseMultiSelectAnswer(options, input.answer);
      if (!parsed.ok) return "unsupported option detail";
      chosen = parsed.options;
    } else if (input.kind === "checkbox" && options.length < 2) {
      chosen = [input.answer];
    } else {
      chosen = [matchOfferedOption(options, input.answer) ?? input.answer];
    }
    for (const option of chosen) {
      const key = normalizeAnswerText(option);
      if (key === "yes" || key === "no") continue;
      // (Track 194) A not-applicable option's words are not details to trace to a cited value.
      if (!multi && isNotApplicableOption(option)) continue;
      const tokens = option.split(/\s+/).map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")).filter(Boolean);
      for (const [index, token] of tokens.entries()) {
        const url = /^(?:https?:\/\/|www\.)/i.test(token) || /\.[a-z]{2,}\//i.test(token);
        const digit = /\d/.test(token);
        const capital = index > 0 && /^\p{Lu}/u.test(token) && !/^I(?:'m|'ve|’m|’ve)?$/.test(token);
        if (!url && !digit && !capital) continue;
        const needle = normalizeAnswerText(token);
        if (!citedValues.some((value) => containsWords(value, needle))) return "unsupported option detail";
      }
      if (multi && !citedValues.some((value) => containsWords(value, key))) return "unsupported option detail";
    }
    return null;
  }
  const answer = input.answer.trim();
  if (/\n/.test(answer) || answer.length > 200 || /[.!?]\s+[A-Z]/.test(answer)) return "prose";
  const allowed = allowedValues(input.cited, input.today);
  if (allowed.has(normalizeAnswerText(answer))) return null;
  if (input.kind === "number") return "not a basis value";
  const elements = answer.split(/[;,]/).map((part) => part.trim()).filter(Boolean);
  if (elements.length < 2) return "not a basis value";
  return elements.every((element) => allowed.has(normalizeAnswerText(element))) ? null : "not a basis value";
}

// ---- Decision text: a derived answer is never shown as the candidate's own words.

export const DERIVED_ANSWER_PREFIX = "Derived from your saved information for ";
const DERIVED_ANSWER_SUFFIX = "; not your own words.";

function quotedLabel(label: string): string {
  const flat = label.replace(/\s+/g, " ").trim().replaceAll('"', "'");
  return flat.length > 150 ? `${flat.slice(0, 149)}…` : flat;
}

/** The decision reason of a derived answer, naming the question by its label (clipped to 150, quotes made single). */
export function derivedAnswerReason(label: string): string {
  return `${DERIVED_ANSWER_PREFIX}"${quotedLabel(label)}"${DERIVED_ANSWER_SUFFIX}`.slice(0, 500);
}

/** The question label a derived-answer reason names, or null when the reason is not one. */
export function derivedAnswerLabel(reason: string | undefined | null): string | null {
  if (!reason || !reason.startsWith(DERIVED_ANSWER_PREFIX) || !reason.endsWith(DERIVED_ANSWER_SUFFIX)) return null;
  const quoted = reason.slice(DERIVED_ANSWER_PREFIX.length, reason.length - DERIVED_ANSWER_SUFFIX.length);
  return quoted.length >= 2 && quoted.startsWith('"') && quoted.endsWith('"') ? quoted.slice(1, -1) : null;
}

/** Whether a decision reason marks a derived answer. */
export function isDerivedAnswerReason(reason: string | undefined | null): boolean {
  return derivedAnswerLabel(reason) !== null;
}

/** The job-level timeline marker of a revoked derived answer; span answering never derives that question again for the application. */
export function spanRevocationEventDetail(label: string): string {
  return `Derived answer to "${quotedLabel(label)}" revoked by you; it waits for your answer and is not derived again for this application.`.slice(0, 1000);
}

/** The timeline line of a possible false negative: the candidate answered a question span answering left to them (never the answer). */
export function spanFalseNegativeEventDetail(label: string, tier: SpanTier, why: string): string {
  return `Possible span-answering false negative: you answered "${quotedLabel(label)}", which span answering left to you (tier ${tier}, ${why.replace(/\s+/g, " ").trim().slice(0, 80)}).`.slice(0, 1000);
}

/** The timeline line of a derived answer whose cited saved information changed or vanished. */
export function spanStaleEventDetail(label: string): string {
  return `The saved information behind the derived answer to "${quotedLabel(label)}" changed; it waits for you.`.slice(0, 1000);
}

// ---- Tier A: hand-written entailments only.

/**
 * The only way span answering answers a statement of fact: a hand-written rule from a saved fact. Only hand-written
 * rules belong here, and each needs a regression. The `us_citizen_or_national` and `us_citizen_or_permanent_resident`
 * branches of packages/agent/src/standard-answers.ts are earlier hand-written entailments of the same kind
 * (us_citizen = true gives Yes) and remain.
 */
export const TIER_A_ENTAILMENTS = [
  {
    id: "us_person_from_us_citizen",
    target: "us_person",
    from: { key: "us_citizen", value: true },
    answer: true,
    note: "A U.S. citizen is a U.S. person under the export control rules (ITAR, EAR)."
  }
] as const satisfies ReadonlyArray<{ id: string; target: CandidateFactKey; from: { key: CandidateFactKey; value: boolean | string }; answer: boolean | string; note: string }>;

export type TierAEntailment = (typeof TIER_A_ENTAILMENTS)[number];

/** The table rule that answers `target` from a saved fact, with that fact; null when no rule fires. */
export function tierAEntailment(
  target: CandidateFactKey,
  get: (key: CandidateFactKey) => CandidateFact | null
): { rule: TierAEntailment; from: CandidateFact } | null {
  for (const rule of TIER_A_ENTAILMENTS) {
    if (rule.target !== target) continue;
    const fact = get(rule.from.key);
    if (fact && fact.value === rule.from.value) return { rule, from: fact };
  }
  return null;
}

// ---- (Track 165) A saved complete work history: hand-written entailments only.

/**
 * The only uses of `work_history_complete` (the candidate's decision, 2026-12-05: "my work history is complete").
 * The fact is a standard answer key, so it never enters the span basis and no model claim can use it. A list of jobs
 * never settles how a job ended, agreements signed, contractor work, an industry, or related companies.
 */
export const WORK_HISTORY_ENTAILMENTS = [
  {
    id: "previously_worked_here_from_complete_history",
    target: "previously_worked_here",
    note: "A complete work history with no role at the posting's company: the candidate never worked there."
  },
  {
    id: "currently_employed_from_complete_history",
    target: "currently_employed",
    note: "A complete work history: Yes when a job in it is marked current; No when none is and no other experience entry is current."
  }
] as const satisfies ReadonlyArray<{ id: string; target: CandidateFactKey; note: string }>;

/**
 * Words a list of employer names does not settle: related companies (subsidiaries, affiliates, parents, dealers),
 * other kinds of work (contractor, consultant, agency, volunteer), clients, partners and competitors, and applying,
 * interviewing, or offers.
 */
export const WORK_HISTORY_NOT_ENTAILED = /\b(?:subsidiar\w*|affiliat\w*|parents?|sister compan\w*|joint ventures?|operating compan\w*|family of compan\w*|owned by|related (?:compan\w*|entit\w*)|divisions?|member firms?|group compan\w*|dealers?|dealerships?|franchis\w*|predecessors?|acquired|contractors?|subcontract\w*|consult\w*|contract|temp(?:orary)?|staffing|agency|agencies|vendors?|freelanc\w*|volunteer\w*|clients?|customers?|partners?|competitors?|suppliers?|appl(?:y|ied|ying|icant|ication)s?|interview\w*|offers?)\b/i;

/** A saved experience entry: its company, whether it is marked current, and whether it is a work-history row (in work history, approved, not archived). */
export type WorkHistoryEntry = { company: string; current: boolean; workRow: boolean };

/** Same first word of the normalized names, at least 4 letters ("Fixture Energy" and "Fixture Brands"). */
function sameFirstWord(a: string, b: string): boolean {
  const first = (name: string) => normalizeCompanyName(name).split(" ")[0] ?? "";
  const left = first(a);
  return left.length >= 4 && left === first(b);
}

/**
 * True when a saved experience entry names the posting's company or the employer site's tenant, or the question
 * names the entry's company. `loose` also counts a shared first word (over-matching only holds a question).
 */
export function experienceNamesEmployer(
  entries: readonly WorkHistoryEntry[],
  input: { companyName?: string | null; employerSite?: string | null; question: string; loose: boolean }
): boolean {
  const companyName = input.companyName?.trim() ?? "";
  const employerSite = input.employerSite?.trim() ?? "";
  return entries.some(({ company }) => {
    if (company.trim().length === 0) return false;
    if (companyName && (mentionsCompany(companyName, company) || mentionsCompany(company, companyName) || (input.loose && sameFirstWord(company, companyName)))) return true;
    if (employerSite && (mentionsSiteTenant(company, employerSite) || mentionsSiteTenantAbbreviation(company, employerSite))) return true;
    return mentionsCompany(input.question, company);
  });
}

const REGEX_METACHARACTERS = /[.*+?^${}()|[\]\\]/g;

/** The question with every literal occurrence of the posting's company name removed, so the name's own words never count. */
function withoutCompanyName(question: string, companyName: string): string {
  if (companyName.length === 0) return question;
  return question.replace(new RegExp(companyName.replace(REGEX_METACHARACTERS, "\\$&"), "gi"), " ");
}

/** Previous employment by the posting's company, from a saved complete work history: No only when nothing in it or the question points to that company. */
export function workHistoryPreviousEmployment(input: {
  complete: boolean;
  entries: readonly WorkHistoryEntry[];
  companyName?: string | null;
  employerSite?: string | null;
  question: string;
}): { answer: false } | { hold: string } {
  if (!input.complete) return { hold: "Your saved answers do not say that your work history is complete; answer it directly." };
  const companyName = input.companyName?.trim() ?? "";
  const employerSite = input.employerSite?.trim() ?? "";
  if (!companyName && !employerSite) return { hold: "The posting's company is not known, so your work history cannot settle it; answer it directly." };
  if (WORK_HISTORY_NOT_ENTAILED.test(withoutCompanyName(input.question, companyName))) {
    return { hold: "The question also asks about the company's related companies or another kind of work, which a list of your jobs does not settle; answer it directly." };
  }
  if (experienceNamesEmployer(input.entries, { companyName, employerSite, question: input.question, loose: true })) {
    return { hold: "Your saved experience lists a role at this company; answer it directly." };
  }
  return { answer: false };
}

/** Current employment from a saved complete work history: Yes when a work-history row is current; held when another current entry is not a row; else No. */
export function workHistoryCurrentEmployment(input: { complete: boolean; entries: readonly WorkHistoryEntry[] }): { answer: boolean } | { hold: string } {
  if (!input.complete) return { hold: "Your saved answers do not say that your work history is complete; answer it directly." };
  if (input.entries.some((entry) => entry.current && entry.workRow)) return { answer: true };
  if (input.entries.some((entry) => entry.current && !entry.workRow)) return { hold: "Your experience lists a current role that is not in your work history; answer it directly." };
  return { answer: false };
}

// ---- Missing basis items (for Track 161): what saved information would settle a question span answering asked.

type MissingKey = { key: string; source: "suggested" | "model_fact" | "slug" };

/** The missing item's key and where it came from: the pause's catalog key, a catalog key the model named, or a slug. */
export function missingItemKeySource(input: { suggestedKey: string | null; modelKey: string | null }): MissingKey | null {
  const suggested = candidateFactKeySchema.safeParse(input.suggestedKey);
  if (suggested.success) return { key: suggested.data, source: "suggested" };
  const raw = input.modelKey?.trim() ?? "";
  if (!raw) return null;
  const exact = candidateFactKeySchema.safeParse(raw);
  if (exact.success) return { key: exact.data, source: "model_fact" };
  const folded = candidateFactKeySchema.safeParse(raw.toLocaleLowerCase("en-US").replace(/[\s-]+/g, "_"));
  if (folded.success) return { key: folded.data, source: "model_fact" };
  const slug = normalizeQuestionText(raw).replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 60).replace(/_$/, "");
  if (!slug || mentionsProtectedTopic(slug.replace(/_/g, " "))) return null;
  return { key: slug, source: "slug" };
}

/** A stable, normalized key for the missing basis item: catalog key first, then a slug; null when none or protected. */
export function missingItemKeyFor(input: { suggestedKey: string | null; modelKey: string | null }): string | null {
  const found = missingItemKeySource(input);
  if (!found || mentionsProtectedTopic(found.key.replace(/_/g, " "))) return null;
  return found.key;
}

/**
 * The model's missing-item statement, cleaned: whitespace flattened and clipped to 160; null when empty, protected,
 * holding a run of 3 or more digits, an "@", or a URL, or containing any forbidden value (4 or more characters,
 * normalized) such as a basis value or the candidate's name, email, or phone.
 */
export function cleanMissingItem(text: string | null, forbidden: readonly string[]): string | null {
  if (text === null) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return null;
  const clipped = flat.length > 160 ? `${flat.slice(0, 159)}…` : flat;
  if (mentionsProtectedTopic(clipped) || /\d{3,}/.test(clipped) || clipped.includes("@") || /https?:\/\/|www\./i.test(clipped)) return null;
  const key = normalizeAnswerText(clipped);
  for (const value of forbidden) {
    const needle = normalizeAnswerText(value);
    if (needle.length >= 4 && containsWords(key, needle)) return null;
  }
  return clipped;
}
