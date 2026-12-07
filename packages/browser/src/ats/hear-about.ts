/**
 * "How did you hear about us?" follows the candidate's own rule: the saved
 * how_heard answer verbatim when it is offered, else a job-board option (the
 * postings came from job lists), else LinkedIn (candidate, 2026-11-19), else
 * another general board, else N/A, else an option named Other (Track 67: the
 * truthful pick when no listed source is a job board), else a seeded
 * non-referral pick. "How did you connect with us?" is the same question, and
 * so is "How did you discover this opportunity?" (Track 197). The
 * candidate chose that last fallback; referral-style options are still never
 * picked, since a referral claim invites an employer to contact a referrer who
 * does not exist. The fallback is seeded, so a rerun of the same application
 * gives the same answer. (Track 88) On a type-ahead whose suggestions match
 * nothing the saved answer says, the rule picks among what the job-board,
 * LinkedIn, N/A, Other, and Non-Referral searches (HEAR_ABOUT_SEARCHES) show, never the
 * seeded pick; "LinkedIn Jobs" is a job board.
 */
// "Where did you first hear about this job?" (Track 79): "first" may follow "how did you" or "where did you".
const HEAR_ABOUT = /how did you (?:first )?(hear|learn|find out) (about|of)|how did you find (us|this|out)|where did you (?:first )?(hear|learn|find|see)|how did you (?:first )?connect with us|how did you (?:first )?discover (?:us\b|(?:this|the|our) (?:opportunity|position|job|role|posting|opening|internship|company|firm)\b)|referral source|^(application |candidate )?source$/i;
const JOB_BOARD = /job ?boards?|job (site|website|posting|search)s?|online job|\blinked ?in jobs?\b/i;
const LINKEDIN = /\blinked ?in\b/i;
const GENERAL_BOARD = /\b(linkedin|indeed|handshake|glassdoor)\b/i;
const NOT_APPLICABLE = /^(n\/?a|not applicable|none)$/i;
const OTHER = /^other\b/i;
const NEVER = /refer|employee|recruiter|friend|colleague|family|contacted me|contingent worker|currently .*(employed|worker)/i;

export function isHearAboutQuestion(label: string): boolean {
  return HEAR_ABOUT.test(label.replace(/\*+$/, "").trim());
}

function comparable(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");
}

/**
 * (Track 88) What a how-heard type-ahead's searches typed (job, board, linkedin, …) and the candidate's rule picks among
 * the suggestions they show, in this order.
 */
export const HEAR_ABOUT_SEARCHES: readonly string[] = ["job", "board", "linkedin", "indeed", "handshake", "glassdoor", "online", "n/a", "none", "other", "non"];

function isNonReferral(option: string): boolean {
  return /^(?:other\s*\/\s*)?non\s*[-‐‑‒–—−]\s*referral$/i.test(comparable(option));
}

function eligibleSource(option: string): boolean {
  return isNonReferral(option) || !NEVER.test(option);
}

function usableOptions(options: string[]): string[] {
  return options.map((option) => option.trim()).filter((option) => option && !/^select one$/i.test(option));
}

/** The candidate's tiers (job board, LinkedIn, another board, N/A, Other), first in order within a tier; never a referral. */
function tierPick(usable: string[]): string | null {
  for (const tier of [JOB_BOARD, LINKEDIN, GENERAL_BOARD, NOT_APPLICABLE, OTHER]) {
    const match = usable.find((option) => eligibleSource(option) && (tier.test(option) || (tier === OTHER && isNonReferral(option))));
    if (match) return match;
  }
  return null;
}

/**
 * (Track 88) The rule's pick among the suggestions a how-heard type-ahead showed: the tiers only, without the saved
 * answer step and without the seeded fallback; null when no tier fits.
 */
export function pickListedHearAboutOption(options: string[]): string | null {
  return tierPick(usableOptions(options));
}

export function pickHearAboutOption(options: string[], seed: string, preferred: string | null = null): string | null {
  const usable = usableOptions(options);
  if (preferred) {
    const wanted = comparable(preferred);
    const match = usable.find((option) => comparable(option) === wanted && eligibleSource(option));
    if (match) return match;
  }
  const tiered = tierPick(usable);
  if (tiered) return tiered;
  const pool = usable.filter(eligibleSource);
  if (pool.length === 0) return null;
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return pool[hash % pool.length]!;
}
