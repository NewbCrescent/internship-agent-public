import type { BrowserField } from "./browser";
import { graduationOptionsMiss, isGraduationMonthQuestion } from "./fact-options";
import {
  asksExportLicenseNeed,
  asksScreeningWillingness,
  clearanceListWithoutPlainNone,
  clearanceNoOptionsDifferOnHistory,
  usPersonQuestionUnsettled
} from "./standard-answers";
import { startDateSessionFits, startOnDateOutsideWindow, type AvailabilityWindow } from "./term-availability";

/**
 * (Track 124) Why a resolved saved fact deliberately picks none of a choice question's options. The planner marks
 * such a pause `heldByRule`, and the application scoreboard files it as the candidate's question ("needs the
 * candidate"), never as "saved fact not used". A null answer means the miss may be a reuse gap, which stays visible
 * as "saved fact not used". The reasons are fixed sentences that never repeat the saved value.
 * (Track 152) `statementOptionHold` adds three statement-of-fact holds the planner applies before option matching: an
 * export-control question asking willingness to provide screening information, export-control options that only
 * acknowledge a notice, and a no-conflict option that also speaks for family members or others.
 * (Track 211) A Yes/No start-on-a-date question whose every stated start date lies outside the saved availability
 * (`startOnDateOutsideWindow`) is held for the candidate, since a Yes is not settled and a No is never chosen.
 * (Track 226) An office-location choice worded "select the best option below" after "work in our office" is the candidate's preference, and a graduation question naming a degree whose field the site left blank is held for the candidate.
 */

/** Option text compared: NFKC, lower case, straight quotes, "-" for dashes, whitespace collapsed. */
function optionKey(option: string): string {
  return option
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

// A Yes option that also states where the candidate lives, on-site days, help with the move, or a condition.
const QUALIFIED_YES = /\b(?:expenses?|costs?|assist\w*|support\w*|reimburs\w*|packages?|stipends?|housing|commut\w*|located|live|living|nearby|near|resid\w*|remote|hybrid|office|temporar\w*|but|however|unless|until|except|if)\b/;
// (Track 149) Yes options that differ on moving abroad or limit the move to one place ("Yes, US only", "Yes, US or Non US").
const ABROAD_OR_ONLY_YES = /\b(?:non[- ]?u\.?s\.?|outside (?:of )?(?:the )?(?:u\.?s\.?|united states)|international\w*|abroad|overseas|worldwide|only)\b/;

// (Track 140) The same denial and visa-list gates as `sponsorshipDenialOption` (packages/domain/src/fact-options.ts):
// a hold names only the absence of any such option, never which one was unpickable.
const HOLD_VISA_CLASS = /\b(?:opt|cpt|h-?1b|h1b|tn|j-?1|f-?1|e-?3|l-?1|o-?1)\b/;
const HOLD_NO_SPONSORSHIP = /\b(?:will not|won't|do not|don't|does not|doesn't|never|without)\b.{0,30}\b(?:sponsor\w*|visas?\b)/;
const HOLD_NO_VISA = new Set(["none", "none needed", "none required", "no sponsorship", "no sponsorship needed", "no sponsorship required", "not applicable", "n/a", "na"]);
const HOLD_BARE_MONTH = /^(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)$/;
// (Track 226) PatientPoint <run id>: "pursuing a bachelor's or master's degree in with an anticipated graduation date …" (the site left the field blank).
const DEGREE_FIELD_BLANK = /\bdegrees? in (?:with|and|by|for|that|to)\b|\bdegrees? in ?[,?.]|\bdegrees? in$/;
const HOLD_MONTH_WORDS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The choice asks for an application-specific decision that its related saved fact cannot settle. */
export function applicationChoiceFactKey(
  label: string,
  kind: BrowserField["kind"] | null | undefined,
  options: readonly string[] = []
): "willing_to_relocate_at_own_expense" | "conflict_of_interest" | null {
  if (kind !== "select" && kind !== "radio" && kind !== "checkbox") return null;
  const question = optionKey(label);
  const choices = options.map(optionKey).filter((option) => !/^select one\.?$/.test(option));

  // (Track 226) Tinder's SF-or-NYC wording says "select the best option below" after "work in our office" (run <run id>, 2026-12-12).
  if ((/\bselect the (?:best|preferred) office location\b/.test(question) ||
      (/\bselect the (?:best|preferred) option\b/.test(question) && /\bwork (?:in|from|at) (?:our|the) office\b/.test(question))) &&
      /\b(?:relocation support|housing assistance)\b/.test(question) &&
      choices.length >= 2 && choices.every((option) => !/^(?:yes|no)\b/.test(option))) {
    return "willing_to_relocate_at_own_expense";
  }
  if (/^certain federal law may require that you inform your federal agency\b/.test(question) &&
      /\bprospective employment with federal contractors\b/.test(question) &&
      choices.length === 3 && ["a current", "a former", "not a current or former"].every((option) => choices.includes(option))) {
    return "conflict_of_interest";
  }
  if (/\bpotential conflicts of interest that may arise as a result of your government service\b/.test(question) &&
      choices.some((option) => /^none of the above\.?$/.test(option)) &&
      choices.some((option) => /\bofficial involved with contracts\b.+\bbidder or offeror\b/.test(option)) &&
      choices.some((option) => /\bwhile employed by the government\b/.test(option))) {
    return "conflict_of_interest";
  }
  return null;
}

export function permitQualifiedAuthorizationOptions(options: readonly string[]): boolean {
  const yes = options.map(optionKey).filter((option) => /^yes\b/.test(option));
  return yes.length > 0 && yes.every((option) =>
    /\b(?:currently|presently) hold(?:ing)? an? valid work permit\b/.test(option)
  );
}

// (Track 152) Options that only acknowledge a notice ("I have read and understand the selection criteria.") and list placeholders.
const ACKNOWLEDGMENT_OPTION = /^(?:i (?:have )?(?:read|reviewed)\b|i (?:understand|acknowledge)\b)/;
const PLACEHOLDER_OPTION = /^(?:select(?: one)?|please select|choose one)\b/;
// (Track 152) A no-conflict option, and words that make it also speak for family members or others.
const NO_CONFLICT_OPTION = /\b(?:no|not have an?y?|do not have an?y?|don't have an?y?) (?:actual or potential |potential or actual )?conflicts? of interest\b/;
const FAMILY_OR_OTHERS = /\b(?:family|relatives?|spouse|household|neither i\b|member of my)/;

/**
 * (Track 152) Why a resolved statement-of-fact answer does not settle a choice question as asked, checked before any
 * option is matched: an export-control question asking whether the candidate is willing to provide screening
 * information, export-control options that only acknowledge a notice, or a no-conflict option that also speaks for
 * family members or others. Null otherwise. Fixed sentences that never repeat the saved value. Pure.
 */
export function statementOptionHold(input: {
  key: string;
  value: boolean | string;
  question: string;
  options: readonly string[];
}): string | null {
  const { key, value, question, options } = input;
  if (key === "us_person_export_controls" && typeof value === "string") {
    if (asksScreeningWillingness(question)) {
      return "It asks whether you are willing to provide information for export-control screening, which your saved export-control status does not answer.";
    }
    const offered = options.map(optionKey).filter((option) => option !== "" && !PLACEHOLDER_OPTION.test(option));
    if (offered.length > 0 && offered.every((option) => ACKNOWLEDGMENT_OPTION.test(option))) {
      return "It asks you to acknowledge an export-control notice, which your saved export-control status does not answer.";
    }
  }
  if (key === "conflict_of_interest" && value === false) {
    const noConflict = options.map(optionKey).filter((option) => NO_CONFLICT_OPTION.test(option));
    if (noConflict.length > 0 && noConflict.every((option) => FAMILY_OR_OTHERS.test(option))) {
      return "The no-conflict option also speaks for your family members or others, which your saved conflict-of-interest answer does not settle.";
    }
  }
  return null;
}

export function savedFactOptionHold(input: {
  key: string;
  value: boolean | string;
  question: string;
  options: readonly string[];
  window?: AvailabilityWindow;
}): string | null {
  const { key, value, question, options, window } = input;
  const statement = statementOptionHold(input);
  if (statement) return statement;
  if (key === "us_person_export_controls" && typeof value === "string" && (usPersonQuestionUnsettled(question) || asksExportLicenseNeed(question))) {
    return "It asks something your saved export-control status does not settle (dual citizenship, sanctioned countries, a license, or a non-U.S. status).";
  }
  if (key === "graduation_date" && typeof value === "string" && graduationOptionsMiss(options, value)) {
    return "None of the offered options holds your saved graduation date.";
  }
  if (key === "graduation_date" && DEGREE_FIELD_BLANK.test(optionKey(question))) {
    return "It asks about a degree in a field the question leaves blank, which your saved answers do not settle.";
  }
  if (key === "available_start_date") {
    const fits = startDateSessionFits(options, window);
    if (fits && fits.length === 0) return "No offered session lies inside your saved availability.";
    if (fits && fits.length >= 2) return "More than one offered session lies inside your saved availability; which you prefer is your choice.";
    // (Track 211) Every stated start date lies outside the saved availability: a Yes is not settled and a No is never chosen.
    if (startOnDateOutsideWindow(question, window)) return "It asks whether you can start on a date outside your saved availability; whether that date works for you is your answer.";
  }
  if (key === "willing_to_relocate" && value === true) {
    const yes = options.map(optionKey).filter((option) => /^yes\b/.test(option));
    if (yes.length > 0 && yes.every((option) => QUALIFIED_YES.test(option))) {
      return "Each Yes option also states something your saved answers do not settle (where you live now, on-site days, or help with the move).";
    }
    if (yes.length >= 2 && yes.some((option) => ABROAD_OR_ONLY_YES.test(option))) {
      return "The Yes options differ on where you would move (outside the United States, or one place only), which your saved relocation answer does not settle.";
    }
  }
  if (key === "holds_security_clearance" && value === false && clearanceListWithoutPlainNone(options)) {
    return "The clearance list offers no single plain none option (only never held, expired, or not disclosed), which your saved answer does not settle.";
  }
  // (Track 177) "No, Currently Inactive …" beside "No, Never have held …": a saved No to holding a clearance alone does not pick one.
  if (key === "holds_security_clearance" && value === false && clearanceNoOptionsDifferOnHistory(options)) {
    return "The No options differ on whether and when you last held a clearance, which your saved answer to holding one does not settle.";
  }
  if (key === "work_arrangement" && value === true) {
    const yes = options.map(optionKey).filter((option) => /^yes\b/.test(option));
    if (yes.length >= 2) return "Several Yes options name different places or schedules; which one you choose is your preference.";
  }
  if (key === "requires_sponsorship" && value === false) {
    const keys = options.map(optionKey);
    const visaCount = keys.filter((entry) => HOLD_VISA_CLASS.test(entry)).length;
    const denied = keys.some((entry) => HOLD_NO_SPONSORSHIP.test(entry))
      || (visaCount >= 2 && keys.some((entry) => HOLD_NO_VISA.has(entry.replace(/[.!]$/, ""))));
    if (!denied) return "None of the offered options denies sponsorship.";
  }
  if (key === "graduation_date" && typeof value === "string" && isGraduationMonthQuestion(question)) {
    const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(value);
    const month = match ? Number(match[2]) : 0;
    if (month >= 1 && month <= 12) {
      const readable = options.map(optionKey).map((entry) => entry.replace(/[.?!]$/, ""))
        .filter((entry) => HOLD_BARE_MONTH.test(entry));
      if (readable.length >= 2) {
        const holds = readable.filter((entry) => HOLD_MONTH_WORDS.findIndex((name) => name.startsWith(entry)) === month - 1);
        if (holds.length === 0) return "None of the offered options holds your saved graduation month.";
      }
    }
  }
  return null;
}
