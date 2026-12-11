import type { DatabaseSync } from "node:sqlite";

import type { FieldResolution } from "@internship-agent/browser";
import { getCurrentFact, LOCAL_CANDIDATE_ID } from "@internship-agent/db";
import {
  formatFactValue,
  isQuestionCutOff,
  plainWorkAuthorizationWording,
  questionTextOf,
  scopeKey,
  usCitizenStatusList,
  type BrowserField,
  type MappedQuestion,
  type QuestionContext,
  type QuestionMapping
} from "@internship-agent/domain";

import { asksForProof } from "./proof-and-condition-holds";
import { namesClearanceWords } from "./standard-question-mapper";

const US_PLACE = String.raw`(?:the )?(?:united states(?: of america)?|u\.?\s?s\.?(?:a\.?)?)`;
// (Track 214) "Do you have legal authority to work permanently in the United States?" (American Financial Group, 2026-12-09).
const PERMANENT_AUTHORITY = new RegExp(String.raw`^(?:do you (?:currently )?have (?:the )?(?:legal )?(?:authority|right|authori[sz]ation) to work|are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible|entitled|permitted) to work) permanently(?: (?:in|within) (${US_PLACE}))?\s*\??$`);
// (Track 214) "Are you able to work without requiring sponsorship for visa status (either now or in the future)?" (Geoprobe, 2026-12-09).
const WITHOUT_SPONSORSHIP = new RegExp(String.raw`^(?:are you|will you be|would you be) (?:legally )?able to work(?: (?:in|within) (${US_PLACE}))? without (?:requiring|needing|the need for|requiring any|needing any|any) (?:(?:visa|employer|employment|immigration|company) )?sponsorship(?: (?:for|of) (?:a |your )?(?:visa|work|employment|immigration)(?: (?:status|visa|authori[sz]ation))?)?(?: (?:in|within) (${US_PLACE}))?(?:,? ?\(?(?:either )?now or in the future\)?)?\s*\??$`);
// (Track 214) "Please respond "yes" if you are a U.S. citizen and "no" if you are not." (Pacific Defense, 2026-12-09): the Yes clause ends at "citizen".
const YES_CLAUSE = /\b(?:please )?(?:respond|answer|select|choose|click|mark|indicate|reply)(?: with)? ["“”']?yes["“”']?,? if you are (?:a )?(?:u\.?\s?s\.?|united states) citizen(?=\s*(?:[.,;!]|$|and ["“”']?no["“”']?,? if you are not\b))/;
const NO_CLAUSE_LEAD = /["“”']?no["“”']?,? if you are\b/;
const NO_CLAUSE = /["“”']?no["“”']?,? if you are not(?: (?:a )?(?:u\.?\s?s\.?|united states) citizen)?(?=\s*(?:[.,;!]|$))/;
const YES_IF_CITIZEN_NOT = /\bpermanent residen|\bgreen card\b|\bnationals?\b|\bu\.?\s?s\.? persons?\b|\bvisas?\b|\bauthori[sz]|\beligib|\bsponsor|\bdual\b|\b(?:other|another|foreign|second)\s+(?:\w+\s+)?citizen|\bcitizen(?:ship)? of (?!the united states|the u\.?\s?s\.?|america)|\bbirth\b|\bborn\b|\bnaturali[sz]\w*/;
// (Track 214) "Are you legally eligible for employment in the United States? In compliance with federal law, … E-Verify …" (Geoprobe, 2026-12-09).
const LEADING_QUESTION = /^((?:are|do|is) you\b[^?]*\?)\s+(\S[\s\S]*)$/i;
const LEADING_ELIGIBILITY = /\b(?:legally )?eligible (?:to work|for employment)\b|\bauthori[sz]ation to work\b|\blegally (?:able|permitted|entitled) to work\b/;
const LEADING_US_PLACE = new RegExp(String.raw`(?:in|within) ${US_PLACE}`);
const LEADING_NOT = /\b(?:government|federal|public sector|dod|department of defense|defen[cs]e|export\w*|itar|ear|citizen\w*|u\.?\s?s\.? (?:person|national)s?|clearances?|security|contracts?|contractors?|projects?|sponsor\w*|visas?)\b/;
const REST_NOT = /\bcitizen\w*|\bpermanent residen\w*|\bgreen card\b|\bu\.?\s?s\.? (?:person|national)s?\b|\bexport\w*|\bitar\b|\bear\b|\bsponsor\w*|\bvisas?\b/;
// An answering instruction or a condition in the notice changes what Yes means ("Select yes only if you can provide proof upon hire.").
const REST_CONDITION = /\b(?:answer|respond|reply|select|choose|click|mark|indicate|check)\b[^.]*\b(?:yes|no)\b|\bif (?:yes|no|so|not)\b|\bonly if\b|\bpermanent\w*|\bunrestricted\b|\bwithout restrictions?\b|\bany employer\b/;

function lower(text: string): string {
  return text.replace(/’/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}

/** The U.S. scope of a permanent-authority or work-without-sponsorship match: a named U.S. place, else the posting's one U.S. country. */
function usScope(match: RegExpExecArray, context: QuestionContext): boolean {
  if (match.slice(1).some((place) => place !== undefined)) return true;
  return context.postingCountryCode === "US" && (context.countryCode === undefined || context.countryCode === "US");
}

const NO_COUNTRY_HOLD = "(Track 214) The question names no country and the posting states no one U.S. location; answer it directly.";

function unrestricted(explanation: string): QuestionMapping {
  return { status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" }, confidence: 0.95, method: "deterministic", explanation };
}

/**
 * (Track 214) Work-authorization and citizenship wordings the saved answers settle, read after the any-employer rule:
 * permanent legal authority to work in the United States and being able to work there without sponsorship now or in the
 * future map the unrestricted U.S. right to work (a U.S. place named, or none named on a posting whose one country is the
 * U.S.; else held); a Yes/No citizenship question with a stated "respond yes if you are a U.S. citizen (and no if you are
 * not)" instruction maps U.S. citizenship; a leading Yes/No eligibility-to-work-in-the-U.S. question followed by a notice
 * that asks nothing else is re-read alone (`asked`). A clearance named anywhere is left to the clearance rules. Null when
 * none applies.
 */
export function track214WorkAuthorizationReading(
  question: string,
  context: QuestionContext
): { kind: "mapping"; mapping: QuestionMapping } | { kind: "asked"; question: string } | null {
  if (namesClearanceWords(question)) return null;
  const n = lower(plainWorkAuthorizationWording(question)).replace(/\s*(?:\*+|\(required\))$/, "").trim();

  const permanent = PERMANENT_AUTHORITY.exec(n);
  if (permanent) {
    if (!usScope(permanent, context)) return { kind: "mapping", mapping: { status: "AMBIGUOUS", reason: NO_COUNTRY_HOLD } };
    return { kind: "mapping", mapping: unrestricted("(Track 214) Permanent legal authority to work in the United States, built from your saved citizenship or export-control status.") };
  }

  const withoutSponsorship = WITHOUT_SPONSORSHIP.exec(n);
  if (withoutSponsorship) {
    if (!usScope(withoutSponsorship, context)) return { kind: "mapping", mapping: { status: "AMBIGUOUS", reason: NO_COUNTRY_HOLD } };
    return { kind: "mapping", mapping: unrestricted("(Track 214) Able to work in the United States without sponsorship now or in the future, built from your saved citizenship or export-control status (No only from a saved No to U.S. work authorization).") };
  }

  if (context.fieldKind !== "text" && context.fieldKind !== "textarea" && YES_CLAUSE.test(n) && !n.includes("?") && !YES_IF_CITIZEN_NOT.test(n)
    && (!NO_CLAUSE_LEAD.test(n) || NO_CLAUSE.test(n))) {
    return {
      kind: "mapping",
      mapping: { status: "MAPPED", key: "us_citizen", scope: { kind: "global" }, confidence: 0.95, method: "deterministic", explanation: "(Track 214) A U.S. citizenship question with a stated Yes-if-citizen instruction." }
    };
  }

  const leading = LEADING_QUESTION.exec(question.replace(/\s+/g, " ").trim());
  if (leading) {
    const asked = leading[1]!;
    const lead = lower(asked);
    const rest = lower(leading[2]!);
    if (LEADING_ELIGIBILITY.test(lead) && LEADING_US_PLACE.test(lead) && !LEADING_NOT.test(lead)
      && !rest.includes("?") && !REST_NOT.test(rest) && !REST_CONDITION.test(rest) && !namesClearanceWords(rest)) {
      return { kind: "asked", question: asked };
    }
  }
  return null;
}

/**
 * (Track 214) Whether a whole text's reading refines its clipped label's: the label read only a U.S. work-authorization
 * preamble (`authorized_to_work` for the U.S.) and the whole text asks for the unrestricted U.S. right to work. Only that direction.
 */
export function unrestrictedRefinesAuthorization(label: MappedQuestion, full: MappedQuestion): boolean {
  return label.key === "authorized_to_work" && scopeKey(label.scope) === "country:US"
    && full.key === "unrestricted_us_work_authorization" && scopeKey(full.scope) === "global";
}

/**
 * (Track 214) A citizenship status list (`usCitizenStatusList`: one U.S. citizen option among status options, for the
 * candidate's own status) resolved from the saved, user-given U.S. citizenship Yes for automatic reuse; the planner then picks
 * the U.S. citizen option. Null for a multi-select, a question whose deciding words may be cut off, or any other saved answer.
 * (Track 222) Never for a question asking whether you can provide proof (`asksForProof`).
 */
export function citizenStatusListResolution(database: DatabaseSync, field: BrowserField): FieldResolution | null {
  if ((field.kind !== "select" && field.kind !== "radio") || field.multiple || !field.options || field.options.length === 0 || isQuestionCutOff(field)) return null;
  if (asksForProof(questionTextOf(field))) return null;
  if (!usCitizenStatusList(questionTextOf(field), field.options)) return null;
  const fact = getCurrentFact(database, LOCAL_CANDIDATE_ID, "us_citizen", { kind: "global" });
  if (!fact || fact.value !== true || fact.source !== "user" || fact.reusePolicy !== "auto") return null;
  return { status: "RESOLVED", key: "us_citizen", scope: "global", display: formatFactValue(fact.value), value: true };
}
