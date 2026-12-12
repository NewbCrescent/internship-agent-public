import { withoutCoveredTerm, type AvailabilityWindow } from "./term-availability";

const key = (text: string) => text.normalize("NFKC").toLocaleLowerCase("en-US")
  .replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").replace(/[‐-―−–—]/g, "-")
  .replace(/\s+/g, " ").trim();

const RELOCATING = /\b(?:will|would|can|plan to|am (?:able|willing|available|open) to|i'?ll)\b[^.;]{0,40}\brelocat\w*|\b(?:relocate|move) to\b|\bwork in \/ relocate to\b/;
const CLAIMS_LOCAL = /\b(?:currently|already) (?:live|living|reside|residing|located|based)\b|\b(?:live|reside) (?:in|near|within)\b(?![^.;]{0,20}\brelocat)/;
const NEEDS_MORE = /\b(?:assist\w*|support\w*|reimburs\w*|stipends?|housing|packages?|if (?:i am |i'm )?offered|remote\w*|part[- ]?time|but|however|unless|until|except|temporar\w*|not)\b/;
const LEFTOVER_DATE = /\b(?:january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\bmay\s+\d|\b20\d\d\b/;

/**
 * (Track 89) For a saved on-site Yes on a U.S. posting with a saved U.S.-wide relocation Yes: the one "Yes, I will
 * relocate …" option of an on-site question ("Yes, I currently live in <city>" / "Yes, I will relocate to <city> for
 * the internship" / "No …"). Never an option that claims living there, asks for relocation help, names remote work,
 * or is qualified; a covered summer term in the option is read away first. Null when none or several.
 */
export function onSiteRelocationOption(options: readonly string[], window: AvailabilityWindow | undefined): string | null {
  const hits = options.filter((option) => {
    const k = key(withoutCoveredTerm(option, window));
    return /^yes\b/.test(k) && RELOCATING.test(k) && !CLAIMS_LOCAL.test(k) && !NEEDS_MORE.test(k) && !LEFTOVER_DATE.test(k);
  });
  return hits.length === 1 ? hits[0]! : null;
}

export type RelocationStatementPick = { option: string } | { held: string };
export const RELOCATION_STATEMENT_HELD = "Another option says you already live near the office or within commuting distance, and your saved address may be near this posting, so which one applies is your answer.";

const STATEMENT_PLACEHOLDER = /^(?:select(?: one)?|please select|choose(?: one)?)\b|^-+$|^\.\.\.$/;
const YES_OR_NO_LED = /^(?:yes|no)\b/;
const RELOCATION_STATEMENT = /^(?:i am|i'm|im|i would be|i'd be) (?:willing|open|able) to (?:temporarily )?relocat(?:e|ion)(?: (?:with|given) (?:relocation )?(?:assistance|support))?$/;
const LIVES_NEAR = /\b(?:live|living|lives|reside|residing|located|based)\b.{0,60}\b(?:in|near|within|close to|around|nearby)\b|\bcommut\w*|\blocal(?:ly)?\b/;
const REMOTE_ONLY = /\bremote\b/;
const NOT_RELOCATING = /\b(?:not|unwilling|unable|cannot|can't|won't)\b[^.]{0,30}\brelocat\w*/;
const MENTIONS_RELOCATION = /relocat/;

/**
 * (Track 211) A list with no Yes or No option whose options state the candidate's situation (IDT's "I currently live within
 * commuting distance … | I am willing to relocate. | I am not willing to relocate.", Axon's "I am located near an office hub |
 * I am open to relocation with assistance | I am looking for remote only"): the one relocation statement, when every other
 * offered option only says the candidate lives nearby, works remotely, or will not relocate. `{ held }` when such a list
 * offers a living-nearby option and the candidate may live near the posting (`mayLiveNear`); null when any offered option
 * leads with Yes or No (the existing rules own those), when none or several options are relocation statements, or when
 * another option says anything else. Pure; fixed sentences only.
 */
export function relocationStatementOption(options: readonly string[], context: { mayLiveNear: boolean }): RelocationStatementPick | null {
  const offered = options
    .map((option) => ({ option, k: key(option).replace(/[.!]$/, "").trim() }))
    .filter(({ k }) => k !== "" && !STATEMENT_PLACEHOLDER.test(k));
  if (offered.some(({ k }) => YES_OR_NO_LED.test(k))) return null;
  const statements = offered.filter(({ k }) => RELOCATION_STATEMENT.test(k));
  if (statements.length !== 1) return null;
  let livesNear = false;
  for (const { k } of offered) {
    if (k === statements[0]!.k) continue;
    const near = LIVES_NEAR.test(k) && !MENTIONS_RELOCATION.test(k);
    const remote = REMOTE_ONLY.test(k) && !MENTIONS_RELOCATION.test(k);
    if (!near && !remote && !NOT_RELOCATING.test(k)) return null;
    if (near) livesNear = true;
  }
  if (livesNear && context.mayLiveNear) return { held: RELOCATION_STATEMENT_HELD };
  return { option: statements[0]!.option };
}
