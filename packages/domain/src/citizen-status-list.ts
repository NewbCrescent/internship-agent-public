import { isDeclineOption } from "./decline-option";
import { exportControlCategoriesOf, usCitizenOption } from "./export-control";

/**
 * (Track 214) A citizenship status list: a question about the candidate's own current status ("Work Status",
 * "Please advise your current status.", an export-control preamble ending "… you must answer the following question:")
 * whose every offered option is a status (U.S. citizen, U.S. national, permanent resident, refugee, asylee, protected
 * individual, a visa class, or none / other), with exactly one U.S. citizen option. A saved U.S. citizenship Yes makes that
 * option the one true answer. Placeholders ("Select One") and decline options ("Decline to Self Identify") are not counted.
 * Never a question about someone else (a spouse, a family member), sponsorship or a future status, dual or another
 * country's citizenship, or a security clearance; never a list with a non-status option or two U.S. citizen options. Pure.
 */
const PLACEHOLDER = /^(?:select(?: one| an option)?|choose(?: one| an option)?|please select(?: one)?|-+\s*(?:select|choose)?\s*-*)\.{0,3}$/i;
const VISA_STATUS = /\b(?:h-?1-?b?|h-?4|tn|f-?1|j-?1|l-?1|l-?2|e-?3|o-?1|opt|cpt|ead|daca|tps|visas?|work permit|non-?immigrant)\b/i;
const OTHER_STATUS = /^(?:other|none|none of the above|none of these|n\/a|not applicable)\b/i;
const STATUS_CUE = /\bstatus\b|\bcitizen(?:s|ship)?\b|\bexport\b|\bitar\b|\bear\b|\bu\.?\s?s\.? persons?\b|\bimmigration\b|\bfollowing\b/i;
const NOT_OWN_STATUS = /\bspouse\b|\bpartner\b|\bparents?\b|\bfamily\b|\brelatives?\b|\bdependents?\b|\bsponsor\w*|\bfuture\b|\bwill (?:you )?(?:need|require)\b|\bdual\b|\b(?:other|another|second|foreign)\s+(?:\w+\s+)?citizen\w*|\bcitizen(?:ship)? of (?!the united states|the u\.?\s?s\.?|america)|\bclearances?\b|\bsecret\b|\bpolygraph\b|\bpublic trust\b/i;

/** (Track 214) The one U.S. citizen option of a citizenship status list about the candidate's own status; null otherwise. */
export function usCitizenStatusList(question: string, options: readonly string[]): string | null {
  const text = question.replace(/’/g, "'").replace(/\s+/g, " ").trim();
  if (!STATUS_CUE.test(text) || NOT_OWN_STATUS.test(text)) return null;
  const offered = options.map((option) => option.trim()).filter((option) => option.length > 0 && !PLACEHOLDER.test(option) && !isDeclineOption(option));
  if (offered.length < 2) return null;
  const isStatus = (option: string) => exportControlCategoriesOf(option).size > 0 || VISA_STATUS.test(option) || OTHER_STATUS.test(option);
  if (!offered.every(isStatus)) return null;
  const citizen = usCitizenOption(offered);
  if (!citizen || /\bdual\b/i.test(citizen)) return null;
  return citizen;
}
