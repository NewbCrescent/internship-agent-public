import { bachelorKind } from "./application-history";
import { mentionsDates } from "./fact-options";

/**
 * (Track 208) The graduation window and the internship dates a posting states, read conservatively from its text, and
 * the Yes/No questions that refer to them ("… within the eligibility dates specified in the job posting?", "… available
 * for the full duration of the internship (listed in the job posting)?"). A question is answered Yes only from a saved
 * graduation date inside the stated window (by month, inclusive) or from saved availability dates covering the stated
 * internship dates and length; a comparison that would give No holds, because the agent never answers No for the
 * candidate here (eligibility matching already fails a posting whose stated window excludes the saved graduation date,
 * and Track 89/98 never choose a No from availability). Any doubt in the posting's reading (no year, a second window
 * or date range, a negation) reads as no stated window or dates, so the question holds.
 */

const key = (text: string) => text
  .normalize("NFKC")
  .toLocaleLowerCase("en-US")
  .replace(/[‘’ʼ]/g, "'")
  .replace(/[“”]/g, "\"")
  .replace(/[‐-―−–—]/g, "-")
  .replace(/\s+/g, " ")
  .trim();

const MONTH_ALT = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (word: string) => MONTHS.findIndex((month) => month.startsWith(word.toLocaleLowerCase("en-US").slice(0, 3))) + 1;
const pad = (value: number) => String(value).padStart(2, "0");

function sentencesOf(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<!\b(?:jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec))\.(?=\s|$)/i))
    .map(key)
    .filter((piece) => piece.length > 0);
}

export type PostingGraduationWindow = { earliest: string; latest: string };
export type PostingProgramDates = { start: string; end: string; weeks?: number };
export type GraduationDegreeLevel = "associate" | "bachelor" | "master" | "doctorate";

const GRADUATION_SENTENCE = /\bgraduat\w*|\bclass of\b|\bdegree conferr\w*/;
const MONTH_YEAR = String.raw`(?:\b(?:${MONTH_ALT})\b\.?,?\s+20\d\d\b|\b(?:0?[1-9]|1[0-2])\/20\d\d\b)`;
const SPAN_WORD = String.raw`(?:-|to|through|thru|until)`;
const WINDOW = new RegExp(
  String.raw`\bbetween\s+(${MONTH_YEAR})\s+and\s+(${MONTH_YEAR})|\bfrom\s+(${MONTH_YEAR})\s*${SPAN_WORD}\s*(${MONTH_YEAR})|(${MONTH_YEAR})\s*${SPAN_WORD}\s*(${MONTH_YEAR})`,
  "g"
);
const WINDOW_NEGATION = /\bnot\b|n't\b|\bexcept\b|\bexclud\w*|\bnever\b/;
const ANY_YEAR = /\b20\d\d\b/;

/** "december 2027", "dec. 2027", "12/2027" as YYYY-MM. */
function monthYear(token: string): string {
  const numeric = /^(\d{1,2})\/(20\d\d)$/.exec(token.trim());
  if (numeric) return `${numeric[2]}-${pad(Number(numeric[1]))}`;
  const named = /^([a-z]+)\.?,?\s+(20\d\d)$/.exec(token.trim())!;
  return `${named[2]}-${pad(monthOf(named[1]!))}`;
}

/** The one graduation window a posting states, by month. */
export function statedGraduationWindow(text: string): PostingGraduationWindow | null {
  const windows = new Map<string, PostingGraduationWindow>();
  for (const sentence of sentencesOf(text)) {
    if (!GRADUATION_SENTENCE.test(sentence)) continue;
    const matches = [...sentence.matchAll(WINDOW)];
    if (matches.length > 0 && WINDOW_NEGATION.test(sentence)) return null;
    if (ANY_YEAR.test(sentence.replace(WINDOW, " "))) return null;
    for (const match of matches) {
      const first = match[1] ?? match[3] ?? match[5]!;
      const second = match[2] ?? match[4] ?? match[6]!;
      const window = { earliest: monthYear(first), latest: monthYear(second) };
      if (window.earliest > window.latest) return null;
      windows.set(`${window.earliest}|${window.latest}`, window);
    }
  }
  return windows.size === 1 ? [...windows.values()][0]! : null;
}

const PROGRAM_SENTENCE = /\b(?:internships?|interns?|programs?|co-?ops?)\b/;
const NOT_PROGRAM_DATES = /\bappl(?:y|ying|ied|ication|ications|icant|icants)\b|\bdeadline\b|\binterview\w*|\brecruit\w*|\bgraduat\w*|\bclass of\b|\bsubmit\w*|\bposted\b|\bclos(?:e|es|ing)\b|\boffer\w*|\bhousing\b|\bpaid time off\b|\bholidays?\b/;
const DAY = String.raw`(?:\b(${MONTH_ALT})\b\.?\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:,?\s*(20\d\d)\b)?|\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b)`;
const BETWEEN_DAYS = new RegExp(String.raw`\bbetween\s+${DAY}\s*(?:-|and|to|through|thru|until)\s*${DAY}`, "g");
const DAY_SPAN = new RegExp(String.raw`(?:\bfrom\s+)?${DAY}\s*${SPAN_WORD}\s*${DAY}`, "g");
const MONTH_YEAR_SPAN = new RegExp(String.raw`\b(${MONTH_ALT})\b\.?\s+(20\d\d)\s*${SPAN_WORD}\s*\b(${MONTH_ALT})\b\.?\s+(20\d\d)\b`, "g");
const MONTH_SPAN = new RegExp(String.raw`\b(${MONTH_ALT})\b\.?\s*${SPAN_WORD}\s*\b(${MONTH_ALT})\b\.?,?\s+(20\d\d)\b`, "g");
const LEFTOVER_DATE = /\b(?:january|february|march|april|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|oct|nov|dec)\b|\bmay\s+\d|\b\d{1,2}\/\d{1,2}\b/;
const WEEKS = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)[- ]?weeks?\b/g;
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"];

function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function lastDayOf(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

type Day = { month: number; day: number; year: number | null };

/** The day read from DAY's three-plus-three groups starting at offset. */
function dayOf(match: RegExpMatchArray, offset: number): Day {
  if (match[offset] !== undefined) {
    return { month: monthOf(match[offset]!), day: Number(match[offset + 1]), year: match[offset + 2] ? Number(match[offset + 2]) : null };
  }
  return { month: Number(match[offset + 3]), day: Number(match[offset + 4]), year: Number(match[offset + 5]) };
}

/** A span as ISO dates, or "invalid" when it cannot be read (no year, an impossible date, start after end). */
function daySpan(first: Day, second: Day): { start: string; end: string } | "invalid" {
  const startYear = first.year ?? second.year;
  const endYear = second.year ?? first.year;
  if (startYear === null || endYear === null) return "invalid";
  const start = isoDay(startYear, first.month, first.day);
  const end = isoDay(endYear, second.month, second.day);
  if (!start || !end || start > end) return "invalid";
  return { start, end };
}

/** The one set of internship dates a posting states. */
export function statedProgramDates(text: string): PostingProgramDates | null {
  const spans = new Map<string, { start: string; end: string }>();
  let weeks = 0;
  for (const sentence of sentencesOf(text)) {
    if (!PROGRAM_SENTENCE.test(sentence) || NOT_PROGRAM_DATES.test(sentence)) continue;
    for (const match of sentence.matchAll(WEEKS)) {
      const word = match[1]!;
      const count = /^\d+$/.test(word) ? Number(word) : NUMBER_WORDS.indexOf(word) + 1;
      if (count >= 1 && count <= 52 && count > weeks) weeks = count;
    }
    let rest = sentence;
    for (const pattern of [BETWEEN_DAYS, DAY_SPAN]) {
      for (const match of rest.matchAll(pattern)) {
        const span = daySpan(dayOf(match, 1), dayOf(match, 7));
        if (span === "invalid") return null;
        spans.set(`${span.start}|${span.end}`, span);
      }
      rest = rest.replace(pattern, " ");
    }
    for (const match of rest.matchAll(MONTH_YEAR_SPAN)) {
      const start = `${match[2]}-${pad(monthOf(match[1]!))}-01`;
      const end = lastDayOf(Number(match[4]), monthOf(match[3]!));
      if (start > end) return null;
      spans.set(`${start}|${end}`, { start, end });
    }
    rest = rest.replace(MONTH_YEAR_SPAN, " ");
    for (const match of rest.matchAll(MONTH_SPAN)) {
      const [first, last, year] = [monthOf(match[1]!), monthOf(match[2]!), Number(match[3])];
      if (first > last) return null;
      const span = { start: `${year}-${pad(first)}-01`, end: lastDayOf(year, last) };
      spans.set(`${span.start}|${span.end}`, span);
    }
    rest = rest.replace(MONTH_SPAN, " ");
    if (LEFTOVER_DATE.test(rest)) return null;
  }
  if (spans.size !== 1) return null;
  const span = [...spans.values()][0]!;
  return { ...span, ...(weeks > 0 ? { weeks } : {}) };
}

const YES_NO = /^(?:are|will|would|do|does|is|can|could)\s+(?:you|your)\b|^(?:please\s+)?confirm\b/;
const WINDOW_QUESTION_REFUSED = /\bnot\b|n't\b|\bnever\b|\bunless\b|\bexcept\b|\bhigh school\b|\bsecondary\b|\bged\b|\balready graduated\b|\bhave you graduated\b|\bdid you graduate\b/;
const WINDOW_REF = /\b(?:eligibility|graduation)\s+(?:dates?|window|period|range|time ?frame|requirements?|criteria)\b|\b(?:dates?|window|range|time ?frame|period)\s+(?:listed|specified|stated|outlined|noted|shown|given|provided|mentioned|described|required|indicated)\b/;
const POSTING_REF = /\b(?:in|on|from|by|per|within)\s+(?:the|this)\s+(?:job\s+|position\s+|internship\s+)?(?:posting|description|listing|post|advertisement|ad|requisition)\b|\b(?:posting|description|listing)'s\b|\babove\b/;
const SELF_REF = /\beligibility\s+(?:dates?|window|period|range)\b|\bgraduation\s+window\b/;

const questionMarks = (text: string) => (text.match(/\?/g) ?? []).length;

/** A Yes/No question asking whether the candidate graduates within the window the posting states. */
export function postingGraduationWindowQuestion(question: string): { levels: GraduationDegreeLevel[] } | null {
  const n = key(question);
  if (!/\bgraduat\w*/.test(n) || mentionsDates(question) || questionMarks(n) > 1 || WINDOW_QUESTION_REFUSED.test(n) || !YES_NO.test(n)) return null;
  if (!WINDOW_REF.test(n) || !(POSTING_REF.test(n) || SELF_REF.test(n))) return null;
  const levels = new Set<GraduationDegreeLevel>();
  if (/\bbachelor'?s?\b|\bundergrad(?:uate)?\b|\bb\.[as]\./.test(n)) levels.add("bachelor");
  if (/\bmaster'?s?\b|\bm\.s\.|\bmba\b/.test(n)) levels.add("master");
  if (/\bph\.?\s?d\b|\bdoctor\w*/.test(n)) levels.add("doctorate");
  if (/\bassociate'?s?\s+degree\b/.test(n)) levels.add("associate");
  if (/\bgraduate\s+(?:degree|program|school|studies|student)s?\b/.test(n)) {
    levels.add("master");
    levels.add("doctorate");
  }
  return { levels: [...levels] };
}

const STATED_LENGTH = /\b(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[- ]?(?:week|month)s?\b/;
const DURATION_REFUSED = /\bnot\b|n't\b|\bnever\b|\bunable\b|\bunless\b|\bexcept\b/;
const OTHER_PARTS = /\bfull[- ]?time\b|\bpart[- ]?time\b|\bhours?\b|\brelocat\w*|\bon[- ]?site\b|\bin[- ]person\b|\bin[- ]office\b|\boffice\b|\bcommut\w*|\bremote\w*|\bhybrid\b|\blocated\b|\bphysically\b|\bhousing\b|\bwilling\b|\btravel\w*|\bweekends?\b/;
const AVAILABLE = /\b(?:available|availability|able to (?:work|attend|commit|participate|intern)|commit(?:ted)? to)\b/;
const DURATION_REF = /\b(?:full|entire|whole|complete)\s+(?:duration|length|period|term|time ?frame)\s+of\s+(?:the|this|our|your)\s+(?:summer\s+)?(?:internship|program|co-?op)(?:\s+program)?\b|\b(?:full|entire|whole)\s+(?:summer\s+)?(?:internship|program)\b|\b(?:internship|program)\s+(?:dates|timeline|timing|schedule|period)\s+(?:listed|specified|stated|outlined|noted|shown|given|provided|mentioned|described|indicated)\b/;

/** A Yes/No question asking whether the candidate is available for the whole internship (its dates as the posting states them). */
export function fullDurationQuestion(question: string): boolean {
  const n = key(question);
  if (mentionsDates(question) || STATED_LENGTH.test(n) || questionMarks(n) > 1 || DURATION_REFUSED.test(n) || OTHER_PARTS.test(n) || !YES_NO.test(n)) return false;
  return AVAILABLE.test(n) && DURATION_REF.test(n);
}

/** The degree level a saved degree names, or null. */
export function degreeLevelOf(degree: string | null | undefined): GraduationDegreeLevel | null {
  if (!degree) return null;
  if (bachelorKind(degree) !== null) return "bachelor";
  if (/\bmaster'?s?\b|\bm\.s\.|\bmba\b|\bm\.?eng\b/i.test(degree)) return "master";
  if (/\bph\.?\s?d\b|\bdoctor/i.test(degree)) return "doctorate";
  if (/\bassociate/i.test(degree)) return "associate";
  return null;
}

/** Whether a graduation date falls inside a posting's window, by month, inclusive. */
export function graduationInWindow(graduationDate: string, window: PostingGraduationWindow): boolean {
  const month = graduationDate.slice(0, 7);
  return window.earliest <= month && month <= window.latest;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether saved availability dates cover a posting's internship dates and, when it states one, its length in weeks from the start. */
export function availabilityCoversProgram(saved: { start: string; end: string }, program: PostingProgramDates): boolean {
  if (!ISO_DAY.test(saved.start) || !ISO_DAY.test(saved.end) || Number.isNaN(Date.parse(saved.start)) || Number.isNaN(Date.parse(saved.end))) return false;
  let needEnd = program.end;
  if (program.weeks) {
    const byLength = new Date(Date.parse(`${program.start}T00:00:00Z`) + (program.weeks * 7 - 1) * 86_400_000).toISOString().slice(0, 10);
    if (byLength > needEnd) needEnd = byLength;
  }
  return saved.start <= program.start && saved.end >= needEnd;
}
