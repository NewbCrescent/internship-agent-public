import type { CandidateFactKey, QuestionMapping } from "@internship-agent/domain";

/**
 * (Track 222) Holds for citizenship and work-authorization wordings the saved status does not settle, applied to a
 * mapping the rules already made: a question asking whether you can provide proof, documentation, or verification of
 * your citizenship, export-control status, or right to work (doc 014's proof policy) is left unmapped, as Proofpoint's
 * proof question already was; an answering instruction that sets a condition on Yes ("Select yes only if you can provide
 * proof upon hire.") and a citizenship clause joined to another condition ("… a U.S. citizen and live in Texas.") hold
 * (AMBIGUOUS), as Track 202 holds two-part statements of fact. Every other mapping is returned unchanged. Pure.
 */

const STATUS_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>([
  "us_citizen", "us_citizen_or_permanent_resident", "us_citizen_or_national", "us_person", "us_person_export_controls",
  "authorized_to_work", "unrestricted_us_work_authorization"
]);
const CITIZENSHIP_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>(["us_citizen", "us_citizen_or_permanent_resident", "us_citizen_or_national", "us_person"]);

// The question inside the planner's pause wrapper ('How should "…" be answered? AI review: …'), so a review note is never read.
const PAUSE_WRAPPER = /^how should "(.+?)" be answered\?/;
const ABBREVIATIONS = /\bu\.\s?s\.(?:\s?a\.)?|\be\.g\.|\bi\.e\./g;
const ABILITY = String.raw`\b(?:able|unable|willing|prepared|can|could|will you|would you)\b`;
const HAND_OVER = String.raw`\b(?:provide|offer|show|present|submit|furnish|produce|supply|bring|upload|share)\b`;
const PROOF_NOUN = String.raw`\b(?:proof|evidence|documentation|documents?|verification)\b`;
// "Are you able to provide proof of U.S. citizenship?", "Can you, after employment, offer proof …", "Can you verify your citizenship?".
const PROOF_ASK = new RegExp(String.raw`${ABILITY}[^.?!]{0,40}?${HAND_OVER}[^.?!]{0,30}?${PROOF_NOUN}|${ABILITY}[^.?!]{0,40}?\b(?:verify|document|prove)\b`);
// A label naming only the proof ("Proof of U.S. Citizenship").
const PROOF_LABEL = /^(?:proof|evidence|documentation|verification) of\b[^.?!]{0,80}$/;
// A statement with no question that names providing proof ("You may be required to provide proof of U.S. citizenship.").
const PROOF_NOTICE = new RegExp(String.raw`${HAND_OVER}[^.?!]{0,30}?${PROOF_NOUN}|\b(?:proof|evidence|documentation|verification) of (?:your )?(?:us |united states |american )?(?:citizenship|citizen status|status|eligibility|employment eligibility|identity|legal right|right to work|authori[sz]ation)\b`);
// A list or Yes-clause instruction in a statement asks for the status itself, so a proof notice beside it is only a notice.
const ASKS_STATUS = /\b(?:select|choose|indicate|identify|advise|specify|which|what|respond|answer|reply)\b/;
// "Select yes only if you can provide proof of eligibility upon hire.", "… only if you are able to …".
const YES_CONDITION = /\b(?:answer|respond|reply|select|choose|click|mark|indicate|check)\b(?: with)? ["“”']?yes["“”']?,? only if\b|\bonly if you\b/;
const STATUS_WORDS = String.raw`(?:citizens?|citizenship|nationals?|permanent residents?|lawful permanent|green card|refugees?|asylees?|persons?)`;
// "… a U.S. citizen and live in Texas", "… a citizen of the United States and over 18", "… a U.S. citizen living in Texas".
const CONJOINED = new RegExp(String.raw`\b(?:citizens?|citizenship|nationals?|permanent residents?|green card holders?|persons?)(?: of (?:the )?(?:united states(?: of america)?|usa?|america))?\s*,?\s+(?:and(?!\s*(?:\/|or\b))\s+(?!["“”']?no["“”']?(?:\W|$)|(?:an? |are |is )?(?:us |united states |american )?${STATUS_WORDS}\b)|(?:who |that )?(?:live|lives|living|reside|resides|residing|located|based|domiciled)\b)`);

const PROOF_REASON = "(Track 222) The question asks whether you can provide proof, documentation, or verification of your citizenship, export-control status, or right to work, which no saved answer settles; answer it directly.";
const CONDITION_REASON = "(Track 222) An answering instruction sets a condition on Yes that your saved citizenship or work-authorization answer does not settle; answer it directly.";
const CONJOINED_REASON = "(Track 222) The question joins your citizenship to another condition (where you live, your age, or another requirement) that the saved citizenship answer does not settle; answer it directly.";

/** Lowercased text with straight apostrophes, single spaces, and "U.S."-style abbreviations without their dots. */
function plain(question: string): string {
  const n = question.replace(/’/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
  const inner = PAUSE_WRAPPER.exec(n)?.[1] ?? n;
  return inner.replace(ABBREVIATIONS, (match) => match.replace(/[.\s]/g, "")).replace(/\s*(?:\*+|\(required\))\s*$/, "").trim();
}

/** The sentences that end in a question mark, or the whole text when none does. */
function askedSentences(n: string): string {
  const asked = n.split(/(?<=[.?!])\s+/).filter((sentence) => sentence.includes("?"));
  return asked.length > 0 ? asked.join(" ") : n;
}

/** (Track 222) Whether the question asks whether you can provide proof, documentation, or verification ("Are you able to provide proof of U.S. citizenship?", "Proof of U.S. Citizenship"). */
export function asksForProof(question: string): boolean {
  const n = plain(question);
  return PROOF_ASK.test(askedSentences(n)) || PROOF_LABEL.test(n.replace(/[\s:?]+$/, ""));
}

/** (Track 222) The mapping with the holds above applied; every other mapping unchanged. */
export function withProofAndConditionHolds(question: string, mapping: QuestionMapping): QuestionMapping {
  if (mapping.status !== "MAPPED" || !STATUS_KEYS.has(mapping.key)) return mapping;
  const n = plain(question);
  if (YES_CONDITION.test(n)) return { status: "AMBIGUOUS", reason: CONDITION_REASON };
  if (CITIZENSHIP_KEYS.has(mapping.key) && CONJOINED.test(askedSentences(n))) return { status: "AMBIGUOUS", reason: CONJOINED_REASON };
  if (asksForProof(question)) return { status: "UNMAPPED", reason: PROOF_REASON };
  if (!n.includes("?") && mapping.key !== "us_person_export_controls" && PROOF_NOTICE.test(n) && !ASKS_STATUS.test(n)) {
    return { status: "UNMAPPED", reason: PROOF_REASON };
  }
  return mapping;
}
