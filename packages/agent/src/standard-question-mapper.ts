import { mentionsCompany, relativeGovernmentReading, SAN_FRANCISCO, type CandidateFactKey, type FactScope, type QuestionContext, type QuestionMapping } from "@internship-agent/domain";

/**
 * Deterministic phrasings of the candidate's standard legal and background
 * questions (citizenship and export control, clearance, criminal history,
 * debarment, restrictive covenants, conflicts of interest, relatives in
 * government or health care, living within 50 miles of a place, Department
 * of Defense work, salary expectations, F-1 Optional Practical Training;
 * Track 162: government employment and military service ever, and clearance
 * history, whether one was ever held, denied, suspended, or revoked).
 * Returns null when no group matches,
 * so the mapper's later rules run. A question that combines several groups,
 * a negated statement, an open "describe" or "which" question asking for more
 * than a Yes/No, and a question broader or other than the saved fact all
 * hold (AMBIGUOUS). A question about a subset of a saved fact ("a felony" for
 * "a conviction") is flagged `narrower`: only a saved No answers it.
 */

const HEADING = /^[A-Z][A-Z0-9 &/,'’()-]{2,80}(?::|\s[-–—])\s+/;
const YES_NO_LEAD = /^(?:are|is|do|does|did|have|has|had|will|would|can|could|were|was|should)\b/;
const WH_LEAD = /^(?:what|which|when|how|where|who|list|describe|explain|please (?:describe|explain|list|provide))\b/;
const NEGATION = /\bnever\b|\bnot\b|n't\b|\bno longer\b/;
// (Track 159) "If not, enter "none"." is an instruction for a salary text box, not a negation of the question.
const NONE_INSTRUCTION = /\bif (?:not|none|no)\b,?\s*(?:please\s+)?(?:enter|type|write|put|answer|respond with|say)\s+["“']?(?:none|n\/a|na|no|not applicable)["”']?\.?/g;
const EXPLAIN = /\bexplain\b|\bdescribe\b|\bdetails?\b|\belaborate\b|\bprovide (?:more )?information\b|\bif (?:yes|so)\b/;

const SALARY = /\bsalary\b|\bcompensation\b|\bpay\s+(?:expectations?|requirements?|range|rate)\b|\b(?:desired|expected|target|requested)\s+(?:pay|rate|wage|hourly rate|compensation|salary)\b|\bhourly\s+(?:rate|wage|pay)\b|\brate of pay\b|\bwage expectations?\b/;
const CITIZENSHIP = /\bcitizen(?:s|ship)?\b|\bpermanent resident\b|\bgreen card\b|\bu\.?\s?s\.? (?:person|national)\b|\bitar\b|\bear\b|\bexport[- ]control\w*|\bexport administration regulations\b|\binternational traffic in arms\b|\bdeemed exports?\b|\bexport regulations?\b|\b(?:visa|immigration) status\b/;
// "You must be a U.S. Person because … Are you a US Person?": a Yes/No question asked after a statement.
const ASKS_US_PERSON = /(?:^|[.?!:;)]\s+)(?:are|is) you (?:a |an )?(?:u\.?\s?s\.?|us) person\b[^?]*\?/;
const CLEARANCE = /\bclearances?\b/;
const CLEARANCE_CONTEXT = /\bsecurity\b|\bsecret\b|\bts\b|\bsci\b|\bgovernment\b|\bfederal\b|\bdod\b|\bdepartment of defense\b|\bpublic trust\b|\b[ql] clearance\b|\b(?:type|level|kind) of (?:security )?clearance\b|\bclearance (?:type|level|status)\b/;
// (Track 200) A clearance held, kept, or obtainable, named with no security, level, or government word ("an active clearance",
// "must hold a clearance", "the ability to obtain and maintain a clearance", "clearance eligibility").
const HELD_CLEARANCE = /\b(?:active|current|interim|existing|valid|final|confidential)\s+clearances?\b|\b(?:hold|holds|holding|possess|possesses|possessing|maintain|maintains|maintaining|obtain|obtains|obtaining|acquire|acquiring|receive|receiving|eligible for|eligibility for)\s+(?:(?:and|or)\s+(?:maintain|obtain|hold|keep)\s+)?(?:an?|any)\s+(?:(?:active|current|interim|valid|final)\s+)?(?:u\.?\s?s\.?\s+)?clearances?\b|\bclearance eligibility\b/;
// (Track 200) Clearances that are not security clearances ("a medical clearance", "clearance to work", "a current clearance from your doctor").
const NON_SECURITY_CLEARANCE = /\b(?:medical|health|dental|physical|fitness|drug|immunization|vaccination|customs|credit|financial|tax|copyright|music|travel|export|import|shipping|academic|athletic|sports?|background|bank|school|university|college|work)\s+clearances?\b|\bclearances?\s+to\s+(?:work|start|begin|travel|enter|practice|participate|return)\b|\bclearances?\s+from\b/;
// (Track 200) A clearance, a clearance level, or a polygraph: citizenship alone never settles a question that names one.
const CLEARANCE_WORDS = /\bclearances?\b|\bsecret\b|\bts\b|\bsci\b|\bpublic trust\b|\bpolygraph\b|\bpoly\b/;
// (Track 83) "(Requires U.S Citizenship)" after a clearance question is a requirement note, not a citizenship question.
const CITIZENSHIP_NOTE = /\(\s*(?:requires?|required:?)\s+(?:u\.?\s?s\.?|united states)\s+citizenship\s*\)/;
const CRIMINAL = /\bconvict\w*|\bfelon(?:y|ies)\b|\bmisdemeanou?rs?\b|\bcriminal\b|\bpled (?:guilty|no contest)\b|\bpleaded (?:guilty|no contest)\b|\barrest\w*|\bpending charges\b|\bcharged with\b/;
const DEBARMENT = /\bdebar\w*|\bexclu(?:ded|sion)\b[^.?]{0,80}\b(?:federal|government|health ?care|medicare|medicaid|programs?|lists?|contract\w*|procurement|oig|fda)\b|\bsuspended\b[^.?]{0,60}\b(?:federal|government|contract\w*|procurement)\b|\boig\b|\bsam\.gov\b|\bsanctioned\b/;
const NON_COMPETE = /\bnon[- ]?compet(?:e|es|ition)\b/;
const NON_SOLICIT = /\bnon[- ]?solicit(?:ation)?\b/;
const RESTRICTIVE = /\brestrictive covenants?\b/;
const OTHER_COVENANT = /\bnon[- ]?disclosure\b|\bconfidentiality\b|\bnda\b|\bintellectual property\b|\binvention assignment\b|\bno[- ]hire\b|\bnon[- ]?disparagement\b/;
// Today's detail words (a date, an end, a duration): a covenant question asking one holds.
const COVENANT_DETAIL = /\bwhen\b|\bdate\b|\bexpir\w*|\bends?\b|\bended\b|\bhow long\b|\bduration\b/;
const COI = /\bconflicts? of interest\b/;
const RELATIVE = /\brelatives?\b|\bfamily members?\b|\bimmediate family\b|\bhousehold members?\b|\brelated to\b|\bspouse\b/;
const GOVERNMENT = /\bgovernment\b|\bpublic officials?\b|\bforeign officials?\b|\bstate[- ]owned\b|\bfederal agency\b|\bpublic office\b/;
// (Track 169) A relative employed by a public body (a public school, agency, or the civil service), and politically exposed persons.
const PUBLIC_BODY = /\bpublic (?:schools?|agenc(?:y|ies)|institutions?|universit(?:y|ies)|sector|employees?)\b|\bcivil service\b|\bpolitically exposed\b/;
const HEALTH = /\bhealth ?care (?:professionals?|providers?|practitioners?|workers?)\b|\bphysicians?\b|\bdoctors?\b|\bnurses?\b|\bpharmacists?\b|\bprescribers?\b|\bclinicians?\b|\blicensed (?:health|medical)\b/;
const DISTANCE = /\bwithin\s+(\d{1,4}|fifty)\s*(?:-\s*)?(?:mi\b|miles?\b|mile radius)/;
const DOD = /\bdepartment of defense\b|\bdod\b|\bdefense (?:projects?|programs?|contracts?|work|customers?|industry|sector)\b/;
// (Track 162) Government employment and military service ever (the candidate's 2026-12-05 statement).
const MILITARY = /\b(?:military|armed forces|army|navy|air force|marine corps|marines|coast guard|space force|national guard)\b/;
const MILITARY_SERVICE = /\bserv(?:e|ed|ing)\b|\bservice\b|\bmember of\b|\benlisted\b|\bactive duty\b|\breserves?\b/;
const GOVERNMENT_BODY = /\b(?:government|federal|state,? or local|municipal|civil service|public office|public official|elected official|political appointee)\b/;
const GOVERNMENT_ROLE = /\b(?:employ\w*|employee|job|position|work(?:ed|ing|s)? for|served as|official|office|appointee|civilian)\b/;
const DOD_EMPLOYMENT = /\bwork(?:ed|ing)? for (?:the )?(?:u\.?s\.? )?(?:department of defense|dod)\b|\b(?:department of defense|dod)\b[^?.]{0,40}\b(?:employ\w*|employee)\b|\b(?:employ\w*|employee)\b[^?.]{0,40}\b(?:department of defense|dod)\b/;
// (Track 216) A school district or a state education agency is a local or state government body.
const EDUCATION_AGENCY = /\b(?:local|state) education(?:al)? agenc(?:y|ies)\b|\bschool districts?\b|\bstate (?:department|board) of education\b/;
// Parts the saved answers do not cover: contractors, advisory or elected roles sought, government-controlled companies, interests, family, training, discharge.
// A government-owned or state-owned company is answered (Track 165) only when the owned phrase is a whole entity phrase (OWNED_ENTITY), which is
// removed before this check; "-controlled", banks, and owned words outside a whole entity phrase still hold.
const GOVERNMENT_HELD = /\b(?:contractors?|subcontractors?|consultants?|vendors?|suppliers?|retained|state[- ]owned|government[- ](?:owned|controlled)|state[- ]controlled|advisory|committee|panel|board|commission|seeking|running for|candidate for|campaign|political part\w*|special government employee|oversight|responsibilit\w*|involved|particular matter|procurement|contracts?|business|interests?|relationships?|lobby\w*|experience|talent recruitment|bank|university|academic|grants?|funding|research|selective service|training|spouse|partner|dependents?|discharge\w*|rank|dd-?214|disab\w*)\b/;
// Not the candidate's own service history: someone else ("Any ties to a federal employee in your circle?", "Is your parent a government
// employee?"), or applying, eligibility, willingness, or plans ("Have you applied for a federal job?"). Not this group, so today's rules run,
// unless a held part (GOVERNMENT_HELD) also appears, which holds the question.
const GOVERNMENT_NOT_HISTORY = /\b(?:appl(?:y|ied|ying|ication)|offer\w*|eligib\w*|interested|willing|intend\w*|plan(?:s|ned|ning)?|future|will|would|ties|tie|circle|know|knows|acquaint\w*|friends?|associates?|connections?|connected|anyone|someone|somebody|people|household|close personal|parents?|father|mother|siblings?|brothers?|sisters?|children|child|sons?|daughters?|uncles?|aunts?|cousins?|in-laws?|guardians?|roommates?)\b/;
// (Track 226) A held government question naming anyone but the candidate never takes a saved per-wording answer (Track 169's relatives rules decide those).
const OTHER_PEOPLE = /\b(?:spouse|partner|dependents?|family|relatives?|household|immediate)\b/;
// A foreign or international government is held; a foreign military is still military service (military_service_ever covers any country).
const FOREIGN_GOVERNMENT = /\b(?:foreign|non-?u\.?s\.?|international)\b/;
// (Track 165) A government-owned or state-owned company or entity (the candidate's 2026-12-05 statement); "-controlled" stays held.
const OWNED_ENTITY = /\b(?:government|state)[-\s]owned\s+(?:entit(?:y|ies)|compan(?:y|ies)|enterprises?|corporations?|organi[sz]ations?|business(?:es)?|firms?)\b/;
const OWNED_ENTITY_ALL = new RegExp(OWNED_ENTITY.source, "g");
const CIVILIAN = /\bcivilian\b/;
// A Yes/No about the candidate somewhere in the question, or a short title ("Prior Government Employment?").
const ASKS_YOU = /(?:^|[,.;:?!)]\s*|\b(?:and|or)\s+)(?:are|were|have|has|had|did|do|will|would)\s+you\b/;
// The broad wordings: anything else about government or military service asks about a part of it (narrower).
const GOVERNMENT_BROAD = /^(?:have you ever been employed by (?:a|the|any) government|have you ever worked for (?:a|the|any) government(?: entity| agency)?|are you (?:a )?current or former government employee|prior government employment|are you currently working for a government entity or have you in the past|have you (?:ever )?served in the military|have you (?:ever )?served in (?:the )?armed forces)$/;

const EMPLOYER_REFERENCE = /\b(?:here|for us|with us|(?:this|our|the)\s+(?:company|organization|organisation|firm|employer))\b/;
// F-1 Optional Practical Training (KLA, 2026-11-25). The acronym only in capitals, never "opt in"/"opt-out".
const OPT_WORDS = /\boptional practical training\b/;
const OPT_ACRONYM = /\b(?:STEM[- ])?OPT\b(?![- ]?(?:in|out|IN|OUT)\b)/;
const OPT_CURRENT = /\b(?:currently|presently|now)\b[^?]{0,40}\b(?:on|in|using)\b[^?]{0,30}\b(?:optional practical training|(?:stem )?opt)\b|^(?:are|is) you (?:currently |presently )?(?:on|in) (?:a period of )?(?:optional practical training|(?:stem )?opt)\b/;
// (Track 89) "Are you on EAD, OPT or CPT? Or need a H-1B visas transfer?": a saved U.S. citizenship or permanent residence answers No (the f1 rule).
const VISA_CLASS_ITEM = String.raw`(?:stem opt|opt|cpt|ead|f-?1|j-?1|h-?1b|tn)(?: (?:visa|visas|status))?`;
const VISA_CLASS_NOW = new RegExp(String.raw`^(?:are|is) you (?:currently |presently |now )?(?:on|in|holding|using) (?:an? )?${VISA_CLASS_ITEM}(?:(?:\s*,\s*or\s+|\s*,\s*|\s*\/\s*|\s+or\s+)${VISA_CLASS_ITEM}){1,5}\s*\??(?:\s*(?:or )?(?:do you )?(?:need|require) (?:an? )?h-?1b (?:visas? )?transfer\s*\??)?$`);
const OPT_EXTENSION = /\beligib\w*\b[^?]{0,40}\b(?:(?:stem )?opt|optional practical training)\b[^?]{0,30}\bextension\b|\beligib\w*\b[^?]{0,20}\bstem opt\b/;

type Prepared = {
  text: string;
  n: string;
  yesNo: boolean;
  wh: boolean;
  statement: boolean;
  textField: boolean;
  choiceField: boolean;
  usWords: boolean;
  context: QuestionContext;
};

const ambiguous = (reason: string): QuestionMapping => ({ status: "AMBIGUOUS", reason });

function mapped(key: CandidateFactKey, explanation: string, options: { scope?: FactScope; narrower?: boolean; broader?: boolean } = {}): QuestionMapping {
  return {
    status: "MAPPED",
    key,
    scope: options.scope ?? { kind: "global" },
    confidence: 0.9,
    method: "deterministic",
    explanation,
    ...(options.narrower ? { narrower: true } : {}),
    ...(options.broader ? { broader: true } : {})
  };
}

/** A Yes/No fact: an open "what/which/describe" question, or a text box asking for details without a Yes/No lead, holds. */
function yesNo(
  question: Prepared,
  key: CandidateFactKey,
  explanation: string,
  options: { scope?: FactScope; narrower?: boolean; broader?: boolean; allowWh?: boolean } = {}
): QuestionMapping {
  if ((!options.allowWh && question.wh) || (question.textField && EXPLAIN.test(question.n) && !question.yesNo)) {
    return ambiguous("The question asks for more than a saved Yes or No; answer it directly.");
  }
  return mapped(key, explanation, options);
}

/** A question's text read once: lowercased form, leads, field kind, and whether it names the United States. */
function prepare(text: string, context: QuestionContext): Prepared {
  const n = text.replace(/’/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim().replace(/\s*\*$/, "");
  const yesNoLead = YES_NO_LEAD.test(n);
  const whLead = WH_LEAD.test(n);
  return {
    text,
    n,
    yesNo: yesNoLead,
    wh: whLead,
    statement: !text.includes("?") && !yesNoLead && !whLead,
    textField: context.fieldKind === "text" || context.fieldKind === "textarea",
    choiceField: context.fieldKind === "select" || context.fieldKind === "radio",
    usWords: /\bu\.\s?s\.?(?:\s?a\.?)?(?![a-z])|\bunited states\b|\bamerica(?:n)?\b|\busa\b/i.test(text) || /\bUS\b/.test(text) ||
      context.postingCountryCode?.toUpperCase() === "US",
    context
  };
}

type GroupName =
  | "salary" | "citizenship" | "clearance" | "criminal" | "debarment" | "covenant" | "coi" | "relativeGov" | "familyHealth"
  | "distance" | "dod" | "opt" | "governmentService";

/** Whether the text names a security clearance: a clearance word with a security, level, or government word, or (Track 200) one held, kept, or obtainable that is not a medical, customs, school, or work clearance. */
function namesSecurityClearance(n: string): boolean {
  if (!CLEARANCE.test(n)) return false;
  return CLEARANCE_CONTEXT.test(n) || (HELD_CLEARANCE.test(n) && !NON_SECURITY_CLEARANCE.test(n));
}

/** Every standard group a prepared question names, in a fixed order. */
function groupsOf(prepared: Prepared): GroupName[] {
  const { n } = prepared;
  const covenant = NON_COMPETE.test(n) || NON_SOLICIT.test(n) || RESTRICTIVE.test(n) || OTHER_COVENANT.test(n);
  const clearance = namesSecurityClearance(n);
  const governmentService = !clearance && !RELATIVE.test(n) && (!GOVERNMENT_NOT_HISTORY.test(n) || GOVERNMENT_HELD.test(n)) && !COI.test(n) && !DEBARMENT.test(n) &&
    (namesGovernmentEmployment(n) || (MILITARY.test(n) && MILITARY_SERVICE.test(n)) || (OWNED_ENTITY.test(n) && GOVERNMENT_ROLE.test(n)));
  const groups: Record<GroupName, boolean> = {
    salary: SALARY.test(n),
    citizenship: CITIZENSHIP.test(clearance ? n.replace(CITIZENSHIP_NOTE, " ") : n),
    clearance,
    criminal: CRIMINAL.test(n),
    debarment: DEBARMENT.test(n),
    covenant,
    coi: COI.test(n),
    relativeGov: RELATIVE.test(n) && (GOVERNMENT.test(n) || PUBLIC_BODY.test(n)),
    familyHealth: RELATIVE.test(n) && HEALTH.test(n),
    distance: DISTANCE.test(n),
    dod: DOD.test(n) && !clearance && !governmentService,
    opt: OPT_WORDS.test(n) || OPT_ACRONYM.test(prepared.text),
    governmentService
  };
  return (Object.keys(groups) as GroupName[]).filter((group) => groups[group]);
}

// (Track 199) A requirement note before a Yes/No question ("This position requires U.S. citizenship pursuant to a government contract.").
const ASKED_AFTER_PREAMBLE = /^(.+?[.!])\s+((?:are|is|do|does|have|has|will|would|can)\s+you\b[^?]*\?)\s*$/i;
const REQUIREMENT_PREAMBLE = /^(?:this|the) (?:position|role|job|internship|opportunity|program)\b[^?]*\b(?:requires?|required|will require|is subject to)\b/i;

/** (Track 199) The Yes/No question after a requirement note that is not negated, or null when the text is not that shape. */
function askedAfterRequirement(text: string): string | null {
  const match = ASKED_AFTER_PREAMBLE.exec(text.replace(/\s+/g, " ").trim());
  if (!match) return null;
  const preamble = match[1]!;
  if (!REQUIREMENT_PREAMBLE.test(preamble) || NEGATION.test(preamble.toLocaleLowerCase("en-US"))) return null;
  return match[2]!;
}

/** (Track 201) The Yes/No question asked after a requirement sentence (Track 199's shape, after a short heading), or null. */
export function questionAfterRequirement(question: string): string | null {
  return askedAfterRequirement(question.trim().replace(HEADING, ""));
}

/** (Track 201) Whether the text names a clearance, a clearance level (Secret, TS, SCI, public trust), or a polygraph (`CLEARANCE_WORDS`). */
export function namesClearanceWords(question: string): boolean {
  return CLEARANCE_WORDS.test(question.replace(/’/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " "));
}

export function mapStandardQuestion(question: string, context: QuestionContext): QuestionMapping | null {
  let prepared = prepare(question.trim().replace(HEADING, ""), context);
  let matched = groupsOf(prepared);
  if (matched.length > 1) {
    // (Track 199) "This position requires U.S. citizenship pursuant to a government contract. Are you a U.S. citizen?":
    // a requirement sentence asks nothing, so the question after it decides when it names one group alone.
    const asked = askedAfterRequirement(prepared.text);
    if (asked) {
      const narrowed = prepare(asked, context);
      const askedGroups = groupsOf(narrowed);
      if (askedGroups.length === 1) {
        prepared = narrowed;
        matched = askedGroups;
      }
    }
  }
  const { n } = prepared;
  if (matched.length === 0) return null;
  if (matched.length > 1) return ambiguous("The question combines several saved legal or background answers; answer it directly.");
  const negationText = matched[0] === "salary" ? n.replace(NONE_INSTRUCTION, " ") : n;
  if (prepared.statement && NEGATION.test(negationText)) return ambiguous("A negated statement is answered directly.");

  switch (matched[0]!) {
    case "salary": return salary(prepared);
    case "citizenship": return citizenship(prepared);
    case "clearance": return clearanceQuestion(prepared);
    case "criminal": return criminal(prepared);
    case "debarment":
      return yesNo(prepared, "government_debarment_or_exclusion", "Government debarment or exclusion question.", {
        narrower: /\bfda\b|\boig\b|\bhhs\b|\bmedicare\b|\bmedicaid\b|\bhealth ?care\b|\bsam\.gov\b|\bgsa\b|\bdepartment of\b|\bfood and drug\b|\binspector general\b|\bsanction\w*/.test(n)
      });
    case "covenant": return covenantQuestion(prepared);
    case "coi": return yesNo(prepared, "conflict_of_interest", "Conflict-of-interest question.");
    case "relativeGov": return relativeGovernment(prepared);
    case "familyHealth": return familyHealth(prepared);
    case "distance": return distance(prepared);
    case "dod": return dod(prepared);
    case "opt": return optQuestion(prepared);
    case "governmentService": return governmentServiceQuestion(prepared);
  }
}

/** (Track 162) The question names government employment: a government body with a job or employment word, or Department of Defense employment. */
function namesGovernmentEmployment(n: string): boolean {
  return (GOVERNMENT_BODY.test(n) && GOVERNMENT_ROLE.test(n)) || DOD_EMPLOYMENT.test(n) || (EDUCATION_AGENCY.test(n) && GOVERNMENT_ROLE.test(n));
}

/**
 * (Track 162) Government employment and military service ever. Military only reads military_service_ever; government
 * named as civilian (and no military) reads government_employment_ever; any other government wording, or government
 * and military together, reads the built government_or_military_service_ever (military members are government
 * employees too). A contractor, a foreign or international government, a government-owned company, an advisory or
 * sought office, family, training, or another part the saved answers do not cover holds, and so do a notice that is not
 * a question, an open question, and a negated one. Anything but the broad wordings is narrower: only a saved No answers it.
 * (Track 165) A whole government-owned or state-owned entity phrase (OWNED_ENTITY) is removed before the held check: a
 * wording naming only such a company reads government_owned_company_employment_ever, and one that also names government
 * employment or the military reads the built government_service_or_owned_entity_ever; both are always narrower.
 * (Track 226) A held Yes/No about the candidate alone (no relative, spouse, household, employer, open, or negated wording) is flagged answeredByWording, so the candidate's saved answer to that exact wording may answer it.
 */
function governmentServiceQuestion(question: Prepared): QuestionMapping {
  const { n } = question;
  const owned = OWNED_ENTITY.test(n);
  const rest = owned ? n.replace(OWNED_ENTITY_ALL, " ").replace(/\s+/g, " ") : n;
  const military = MILITARY.test(rest);
  const government = namesGovernmentEmployment(rest);
  if (GOVERNMENT_HELD.test(rest) || (government && FOREIGN_GOVERNMENT.test(rest))) {
    const reason = "The question also asks about a contractor, a foreign or international government, a state-owned company, an advisory role, family, or another part the saved answers do not cover; answer it directly.";
    const aboutCandidateAlone = ASKS_YOU.test(n) && !question.wh && !NEGATION.test(n) && !GOVERNMENT_NOT_HISTORY.test(n) && !OTHER_PEOPLE.test(n) && !namesEmployer(question);
    return aboutCandidateAlone ? { status: "AMBIGUOUS", reason, answeredByWording: true } : ambiguous(reason);
  }
  if (owned && GOVERNMENT_NOT_HISTORY.test(rest)) {
    return ambiguous("The question is about someone else's work or about applying, not whether you worked for a government-owned company; answer it directly.");
  }
  if (question.wh || NEGATION.test(n)) return ambiguous("The question asks for more than a saved Yes or No about government or military service; answer it directly.");
  // Only a Yes/No about the candidate ("Have you …", "Are you …") or a short title ("Prior Government Employment?") is read.
  if (!ASKS_YOU.test(n) && (question.yesNo || /\byour?\b/.test(n) || n.length > 60 || n.includes("."))) {
    return ambiguous("The text does not ask whether you held a government job or served in the military; answer it directly.");
  }
  if (owned) {
    const ownedKey: CandidateFactKey = government || military ? "government_service_or_owned_entity_ever" : "government_owned_company_employment_ever";
    const ownedExplanation = ownedKey === "government_service_or_owned_entity_ever"
      ? "(Track 165) Whether you were ever employed by a government or a government-owned company, counting military service."
      : "(Track 165) Whether you were ever employed by a government-owned or state-owned company.";
    return yesNo(question, ownedKey, ownedExplanation, { narrower: true });
  }
  const key: CandidateFactKey = military && !government
    ? "military_service_ever"
    : government && CIVILIAN.test(n) && !military
      ? "government_employment_ever"
      : "government_or_military_service_ever";
  const explanation = key === "military_service_ever"
    ? "(Track 162) Whether you ever served in the military."
    : key === "government_employment_ever"
      ? "(Track 162) Whether you ever held a civilian government job."
      : "(Track 162) Whether you were ever employed by a government, counting military service.";
  return yesNo(question, key, explanation, { narrower: !GOVERNMENT_BROAD.test(n.replace(/\s*\?+\s*$/, "")) });
}

// "Are you comfortable with the advertised salary range?" asked as a list: the salary rule (the posting's stated pay) agrees.
const RANGE_COMFORT = /\b(?:comfortable|okay|ok|fine|agree|accept(?:able)?|align\w*|happy)\b[^?]{0,60}\b(?:advertised|posted|listed|stated|published|displayed)\b[^?]{0,20}\b(?:range|rate|salary|pay|compensation|wage)\b|\b(?:advertised|posted|listed|stated|published)\s+(?:salary |pay |compensation |hourly )?(?:range|rate)\b[^?]{0,40}\b(?:comfortable|okay|acceptable|agree|align\w*)\b/;

// (Track 159) "The hourly rate for our 2027 internship program is $30.00. If selected, will you accept this rate?" asked as a list:
// the employer states the pay and asks whether you accept it, which the salary rule (the posting's stated pay) agrees with.
const STATED_RATE_ACCEPT = /\b(?:rate|pay|salary|compensation|wage|stipend)\b[^?]{0,100}\$\s?\d[\d,]*(?:\.\d{1,2})?[^?]{0,120}\b(?:will|would|do|can|are)\s+you\s+(?:be\s+)?(?:willing\s+to\s+)?(?:accept|agree\s+(?:to|with)|comfortable\s+with|(?:okay|ok|fine)\s+with)\s+(?:this|that|the|these|our)\s+(?:hourly\s+|pay\s+)?(?:rate|pay|salary|compensation|wage|range|amount|stipend)\b/;

function salary(question: Prepared): QuestionMapping {
  const { n } = question;
  if (question.choiceField && (RANGE_COMFORT.test(n) || STATED_RATE_ACCEPT.test(n))) {
    return mapped("salary_expectation_rule", "Comfortable with the posting's advertised pay range; your salary rule is the posting's stated pay.");
  }
  if (/\b(?:current|previous|prior|last|past|most recent|present)\s+(?:base\s+)?(?:salary|pay|compensation|wage|hourly rate|rate)\b|\bsalary history\b|\bcompensation history\b/.test(n) ||
    /\bminimum\b|\blowest\b/.test(n) ||
    (question.yesNo && /\b(?:comfortable|acceptable|okay|ok|agree|accept|aligns?|fine|willing|meet)\b/.test(n))) {
    return ambiguous("The question asks about pay other than the candidate's expectation; answer it directly.");
  }
  return mapped("salary_expectation", "Salary or pay expectation question; answered from the posting's stated pay.");
}

function citizenship(question: Prepared): QuestionMapping {
  const { n } = question;
  // (Track 200) "This position requires U.S. citizenship and an active clearance. Do you meet these requirements?": a clearance, level, or polygraph named beside citizenship is never answered from a citizenship fact.
  if (CLEARANCE_WORDS.test(n)) {
    return ambiguous("The question also names a security clearance, a clearance level, or a polygraph, which citizenship alone does not settle; answer it directly.");
  }
  if (/\b(?:dual|other|another|any other|foreign)\s+(?:\w+\s+)?citizen/.test(n) || /\bcitizen(?:ship)? of (?!the united states|the u\.?s\.?|america)/.test(n)) {
    return ambiguous("The question asks about a citizenship other than U.S. citizenship; answer it directly.");
  }
  const exportWords = /\bu\.?\s?s\.? person\b|\bitar\b|\bear\b|\bexport\b|\binternational traffic in arms\b|\bdeemed exports?\b/.test(n);
  // (Track 89) "Please select appropriate response:" also asks for one option of a status list.
  const listWords = /\b(?:which|what|select|indicate|choose|identify)\b[^?]{0,80}\b(?:describes|applies|apply|status|category|categories|following)\b|\bselect (?:the |an? )?(?:appropriate|applicable|correct) (?:response|answer|option)\b/.test(n);
  if (exportWords) {
    if (listWords) return mapped("us_person_export_controls", "Export-control status list (U.S. person under ITAR/EAR).");
    if (question.yesNo || ASKS_US_PERSON.test(n) || /^(?:i am|i'm)\b/.test(n)) return yesNo(question, "us_person", "U.S. person (ITAR/EAR) question.");
    if (question.choiceField) return mapped("us_person_export_controls", "Export-control status choice (U.S. person under ITAR/EAR).");
    return ambiguous("The export-control statement does not ask a question the saved status answers; answer it directly.");
  }
  if (!question.usWords) return ambiguous("Citizenship questions are answered only for the United States, and the question names no country.");
  if (/\b(?:visa|immigration) status\b/.test(n)) {
    return question.choiceField && !question.yesNo
      ? mapped("us_person_export_controls", "(Track 89) Visa or immigration status list; only the one option naming your saved export-control status is chosen.")
      : ambiguous("A visa or immigration status question that is not a list is answered directly.");
  }
  const lpr = /\bpermanent resident\b|\bgreen card\b/.test(n);
  const refugeeEtc = /\brefugee\b|\basyl(?:ee|um)\b|\bprotected individual\b/.test(n);
  const national = /\bnational\b/.test(n);
  const citizen = /\bcitizen(?:s|ship)?\b/.test(n);
  if (citizen && lpr && refugeeEtc) return yesNo(question, "us_person", "U.S. citizen, permanent resident, refugee, or asylee question.");
  if (refugeeEtc) return ambiguous("The question lists only some U.S. person categories; answer it directly.");
  if (citizen && lpr) {
    if (national) return ambiguous("The question mixes citizenship, nationality, and permanent residence; answer it directly.");
    return yesNo(question, "us_citizen_or_permanent_resident", "U.S. citizen or permanent resident question.");
  }
  if (citizen && national) return yesNo(question, "us_citizen_or_national", "U.S. citizen or national question.");
  if (citizen) {
    if (listWords || /\bcitizenship status\b/.test(n)) {
      return question.choiceField
        ? mapped("us_citizen", "U.S. citizenship status choice.")
        : ambiguous("A citizenship status text box is answered directly.");
    }
    return yesNo(question, "us_citizen", "U.S. citizenship question.");
  }
  return ambiguous("The question asks about U.S. residence status other than citizenship; answer it directly.");
}

// (Track 199) A list titled only by the clearance type or level ("Security Clearance Type"; GRVTY on Greenhouse, whose description asks for the level held today).
const CLEARANCE_TYPE_TITLE = /^(?:(?:current|active) )?(?:u\.?s\.? )?(?:government )?(?:security )?clearance (?:type|level)[:.]?$|^(?:(?:current|active) )?(?:type|level) of (?:u\.?s\.? )?(?:security )?clearance[:.]?$/;

function clearanceQuestion(question: Prepared): QuestionMapping {
  const { n } = question;
  const eligible = /\beligib\w*|\bable to (?:obtain|get|acquire|receive)\b|\bobtain\b|\bqualify\b|\bqualified to (?:obtain|receive)\b/.test(n);
  const holds = /\b(?:hold|holds|have|has|possess|possesses)\b|\bactive\b|\bcurrent(?:ly)?\b|\bexisting\b/.test(n);
  const strongHolds = /\bcurrently (?:hold|have|possess)\b|\b(?:hold|possess)(?:es)? (?:an?|any)\b|\bactive (?:\w+ )?clearance\b|\bcurrent (?:\w+ )?clearance\b|\bexisting (?:\w+ )?clearance\b/.test(n);
  // (Track 162) Clearance history: denied, suspended, or revoked; ever held (the candidate's 2026-12-05 statement).
  if (/\b(?:den(?:y|ied|ial)|revok\w*|revocation|suspend\w*|suspension)\b/.test(n)) {
    if (/\b(?:eligib\w*|obtain|willing|interested|pending|under investigation|reinvestigat\w*)\b/.test(n) || /\b(?:employ\w*|employee|debar\w*)\b/.test(n)) {
      return ambiguous("The clearance question asks about more than a clearance denied, suspended, or revoked; answer it directly.");
    }
    return yesNo(question, "security_clearance_ever_denied_or_revoked", "(Track 162) Whether a security clearance was ever denied, suspended, or revoked.", {
      narrower: !(/\bden(?:y|ied|ial)\b/.test(n) && /\brevok\w*|\brevocation\b/.test(n) && /\bsuspend\w*|\bsuspension\b/.test(n))
    });
  }
  if (/\b(?:ever|previously|past|prior|former(?:ly)?|inactive|expired|lapsed|most recent|recent(?:ly)?)\b/.test(n)) {
    if (eligible || /\b(?:willing|interested|sponsor\w*)\b/.test(n) || /\b(?:employ\w*|employee)\b/.test(n)) {
      return ambiguous("The clearance question asks about more than whether a clearance was ever held; answer it directly.");
    }
    if (question.wh && question.choiceField && /\b(?:status|type|level|kind)\b/.test(n)) {
      return mapped("security_clearance_ever_held", "(Track 162) Your current or most recent clearance, as a list; a saved No picks its one never-held option.");
    }
    if (question.wh) return ambiguous("The clearance history question asks for more than a saved Yes or No; answer it directly.");
    return yesNo(question, "security_clearance_ever_held", "(Track 162) Whether a security clearance was ever held.", {
      narrower: /\b(?:inactive|expired|lapsed|within|previously held)\b|\b(?:last|past) (?:\d+|two|three|four|five|ten) (?:\(\d+\) )?years?\b|\b(?:secret|top secret|ts|sci|public trust|doe|dod|department of|agency|agencies)\b/.test(n)
    });
  }
  if (/\b(?:ever|previously|past|expired|inactive|lapsed|most recent|recent(?:ly)?|former|prior)\b/.test(n) || (/\b(?:willing|interested)\b/.test(n) && !eligible) || (eligible && strongHolds)) {
    return ambiguous("The clearance question asks about more than an active clearance or eligibility; answer it directly.");
  }
  if (eligible) return yesNo(question, "security_clearance_eligible", "Security-clearance eligibility question.");
  if (question.choiceField && CLEARANCE_TYPE_TITLE.test(n)) {
    return mapped("holds_security_clearance", "(Track 199) A clearance type or level list; only its one none option is chosen for a saved No.");
  }
  if (holds && question.wh && question.choiceField && /\b(?:type|level|kind)\b/.test(n)) {
    return mapped("holds_security_clearance", "(Track 83) Which clearance you hold, as a list; only its one none option is chosen for a saved No.");
  }
  if (holds) return yesNo(question, "holds_security_clearance", "Active security-clearance question.");
  return ambiguous("The clearance question does not ask whether a clearance is held or obtainable; answer it directly.");
}

function criminal(question: Prepared): QuestionMapping {
  const { n } = question;
  if (/\barrest\w*|\bpending\b|\bcharged\b|\bindict\w*|\bunder investigation\b|\bdeferred\b|\bdiversion\b|\bprobation\b|\bparole\b/.test(n) ||
    !/\bconvict\w*|\bpled\b|\bpleaded\b|\bguilty\b/.test(n) ||
    (/\btraffic\b/.test(n) && !/\bexclud\w*|\bother than\b|\bexcept\b/.test(n))) {
    return ambiguous("The criminal-history question asks about more than convictions; answer it directly.");
  }
  return yesNo(question, "criminal_conviction", "Criminal conviction question.", {
    narrower: /\bfelon(?:y|ies)\b|\bmisdemeanou?rs?\b|\b(?:last|past)\s+(?:\d+|\w+)\s+years?\b|\bviolent\b|\bfraud\b|\btheft\b|\bdu[iw]\b|\bdrug\b/.test(n)
  });
}

function covenantQuestion(question: Prepared): QuestionMapping {
  const { n } = question;
  const nc = NON_COMPETE.test(n);
  const ns = NON_SOLICIT.test(n);
  const otherKinds = OTHER_COVENANT.test(n) || (RESTRICTIVE.test(n) && !(nc && ns));
  if (otherKinds || COVENANT_DETAIL.test(n)) {
    // (Track 216) An agreement list naming non-solicitation among other kinds is answered only by the saved, still-active non-solicitation Yes.
    const listed = otherKinds ? agreementListNamingNonSolicitation(question) : null;
    if (listed) return listed;
    return ambiguous("The question asks about an agreement or detail the saved answers do not cover; answer it directly.");
  }
  const restrict = /\b(?:restrict|prevent|prohibit|limit|preclude|bar|impact|affect|impair|interfere)\w*\b/.test(n) &&
    /\b(?:job|role|position|work|working|duties|employment|ability|perform\w*)\b/.test(n);
  if (restrict) {
    if (ns && !nc) return yesNo(question, "non_solicitation_restricts_this_job", "Whether the non-solicitation agreement restricts this role.");
    if (nc && !ns) return yesNo(question, "non_compete", "Whether a non-compete agreement restricts this role.", { narrower: true });
    return ambiguous("The question asks whether several agreements restrict this role; answer it directly.");
  }
  if (ns && !nc) {
    const explain = EXPLAIN.test(n) && (question.textField || (question.context.fieldKind === undefined && !question.yesNo));
    if (explain) return mapped("non_solicitation_explanation", "Non-solicitation agreement explanation.");
    return yesNo(question, "non_solicitation", "Non-solicitation agreement question.");
  }
  if (nc && ns) {
    if (EXPLAIN.test(n) && question.textField) return ambiguous("The question asks to explain several agreements; answer it directly.");
    return yesNo(question, "non_compete_or_non_solicitation", "Non-compete or non-solicitation agreement question.");
  }
  return yesNo(question, "non_compete", "Non-compete agreement question.");
}

// (Track 216) An agreement list naming non-solicitation among the kinds it asks about ("Have you signed a confidentiality,
// non-competition, non-solicitation, invention or other restrictive agreement …?"): any one listed kind makes the answer Yes,
// so only the saved, still-active non-solicitation Yes answers it (broader); a saved No, or one whose end date passed, does not.
// A wording asking whether an agreement restricts or prevents this job, a detail (a date), a negation, a relative, this
// employer, or only the current employer stays ambiguous (covenantQuestion's mixed-covenant rule is unchanged).
const OTHERWISE_DISJUNCT = /,?\s*\bor (?:are|have|do|were) you otherwise\b[^?]*/;
const NOT_LIMITED = /,?\s*\b(?:but )?not limited to\b,?/g;
const SIGNED_AGREEMENT_LEAD = /^(?:have you (?:ever )?(?:signed|entered into|executed|accepted)\b|are you (?:currently |presently )?(?:bound by|subject to|(?:a )?party to)\b)/;
const NON_SOLICIT_LISTED = /(?:,|\bor\b|\/)\s*(?:an?\s+|any\s+)?non[- ]?solicit\w*|non[- ]?solicit\w*(?:\s+(?:agreements?|provisions?|clauses?|covenants?))?\s*(?:,|\bor\b|\/)/;
const NON_SOLICIT_JOINED = /non[- ]?solicit\w*(?:\s+(?:agreements?|provisions?|clauses?|covenants?))?\s+and\b|\band\s+(?:an?\s+)?non[- ]?solicit/;
const RESTRICTS_WORK = /\b(?:restrict|prevent|prohibit|limit|preclude|bar|impact|affect|impair|interfere)\w*\b[^?]{0,80}\b(?:job|role|position|work|working|duties|employment|ability|perform\w*|responsibilit\w*)\b/;

/** (Track 216) The broader non_solicitation mapping for an agreement list naming non-solicitation, or null when the wording is not that shape. */
function agreementListNamingNonSolicitation(question: Prepared): QuestionMapping | null {
  const text = question.n.replace(OTHERWISE_DISJUNCT, " ").replace(NOT_LIMITED, " ").replace(/\s+/g, " ").trim();
  const asked = text.split("?")[0]!.trim();
  if (!SIGNED_AGREEMENT_LEAD.test(asked) || !NON_SOLICIT.test(asked) || !NON_SOLICIT_LISTED.test(asked) || NON_SOLICIT_JOINED.test(asked)) return null;
  if (RESTRICTS_WORK.test(text) || COVENANT_DETAIL.test(text) || NEGATION.test(text) || RELATIVE.test(text) || EMPLOYER_REFERENCE.test(text)) return null;
  if (question.context.companyName && mentionsCompany(text, question.context.companyName)) return null;
  const currentEmployerOnly = /\bcurrent employers?\b/.test(asked) && !/\b(?:previous|prior|former|past|other|any)\b/.test(asked);
  if (currentEmployerOnly || question.wh) return null;
  return yesNo(question, "non_solicitation", "(Track 216) An agreement listing non-solicitation among the kinds it asks about: only your saved, still-active non-solicitation agreement answers it, and only with Yes.", { broader: true });
}

function namesEmployer(question: Prepared): boolean {
  return EMPLOYER_REFERENCE.test(question.n) ||
    Boolean(question.context.companyName && mentionsCompany(question.text, question.context.companyName));
}

const SELF_TOO = /\b(?:are|have|were) you,? or (?:a |an |any |your )?(?:relative|family|immediate|member|spouse|household)/;
const NON_PARENT_ONLY = /\bspouse\b|\bhousehold\b|\bdomestic partner\b|\bchildren\b|\bsiblings?\b|\bdependents?\b/;
const PARENT_OR_RELATIVES = /\bparents?\b|\bmother\b|\bfather\b|\brelatives?\b|\bfamily members?\b|\bimmediate family\b|\bfamily\b/;

/**
 * (Track 169, the candidate's decision 2026-12-05) A question defining "government official" broadly (any employee of a
 * government body or public institution, a public school, the civil service) reads relative_government_employee; one
 * limited to foreign, elected, appointed, senior or politically exposed officials, state-owned companies, or officials
 * with authority over the employer reads relative_government_official (always narrower); an undefined bare "government
 * official" is answered directly and kept per wording. A broad question only about a spouse, household, children or
 * siblings is narrower, so a saved Yes about a parent never answers it.
 */
function relativeGovernment(question: Prepared): QuestionMapping {
  const { n } = question;
  if (/\bassociates?\b|\bfriends?\b|\bbusiness partners?\b/.test(n) || namesEmployer(question)) {
    return ambiguous("The question asks about more than relatives in government; answer it directly.");
  }
  const reading = relativeGovernmentReading(question.text);
  if (reading === "undefined") {
    return { status: "UNMAPPED", reason: "(Track 169) The question does not define \"government official\"; answer it directly (your answer is kept for this wording)." };
  }
  if (reading === "narrow") {
    if (SELF_TOO.test(n)) return ambiguous("The question asks about you and your relatives together; answer it directly.");
    return yesNo(question, "relative_government_official", "(Track 169) Relatives who are government officials in the narrow sense (foreign, elected, appointed, senior, politically exposed, state-owned, or with authority over the employer).", { narrower: true });
  }
  return yesNo(question, "relative_government_employee", "(Track 169) Relatives employed by a government body or public institution.", {
    narrower: NON_PARENT_ONLY.test(n) && !PARENT_OR_RELATIVES.test(n)
  });
}

function familyHealth(question: Prepared): QuestionMapping {
  const { n } = question;
  if (!/\bimmediate family\b|\bhousehold\b|\bspouse\b|\bparents?\b|\bsiblings?\b|\bchildren\b/.test(n)) {
    return ambiguous("The question asks about relatives beyond immediate family; answer it directly.");
  }
  // A label naming the employer only as a buyer or user of its products stays mapped (narrower).
  if (namesEmployer(question) && !/\bproducts?\b|\bcustomers?\b|\buse\b|\bpurchas\w*/.test(n)) {
    return ambiguous("The question asks about family at this employer; answer it directly.");
  }
  return yesNo(question, "immediate_family_health_care_professional", "Immediate family members who are health care professionals question.", {
    narrower: /\bspouse\b|\bparents?\b|\bsiblings?\b|\bchildren\b|\bprescrib\w*|\bpurchas\w*|\bproducts?\b|\bcustomers?\b|\brefer\w*|\bpractic\w*/.test(n)
  });
}

const SAN_FRANCISCO_PLACE = /^(?:the\s+)?(?:city of\s+)?(?:san francisco|sf)(?:\s*,?\s*(?:ca|california))?(?:\s*,?\s*(?:usa|us|united states))?$/i;

function distance(question: Prepared): QuestionMapping {
  const { n } = question;
  const radius = DISTANCE.exec(n)?.[1];
  if (radius !== "50" && radius !== "fifty") return ambiguous("Only a 50-mile distance answer is saved; answer it directly.");
  if (!/\b(?:live|lives|living|reside|resides|residing|located|based|home)\b|\bare you (?:currently )?within\b/.test(n)) {
    return ambiguous("The distance question does not ask where the candidate lives; answer it directly.");
  }
  const captured = /\bwithin\s+(?:50|fifty)\s*(?:-\s*)?(?:mi|miles?|mile radius)\s+(?:of|from)\s+(.+?)\s*(?:[?.!;(]|$)/i.exec(question.text)?.[1] ?? "";
  const place = captured.trim()
    .replace(/^(?:our|the|your)\s+/i, "")
    .replace(/\s+(?:offices?|hq|headquarters|campus|location)$/i, "")
    .replace(/,$/, "")
    .trim();
  if (SAN_FRANCISCO_PLACE.test(place)) {
    return yesNo(question, "lives_within_50_miles", "Lives within 50 miles of San Francisco question.", { scope: { kind: "location", name: SAN_FRANCISCO } });
  }
  if (place.length < 2 || place.length > 120 || /\b(?:office|this|our)\b/i.test(place)) {
    return ambiguous("The distance question names no place the saved answer can be scoped to; answer it directly.");
  }
  return yesNo(question, "lives_within_50_miles", `Lives within 50 miles of ${place} question.`, { scope: { kind: "location", name: place } });
}

// (Track 216) A "covered DoD official" (DFARS 252.203-7000) left Department of Defense service, civilian or military.
const COVERED_DOD_OFFICIAL = /\bcovered (?:dod|department of defense) officials?\b/;

/** (Track 216) "Are you, or have you been in the last 2 years, a covered DoD official?": only the saved No to both government employment and military service answers it (narrower). */
function coveredDodOfficial(question: Prepared): QuestionMapping | null {
  const { n } = question;
  if (!COVERED_DOD_OFFICIAL.test(n)) return null;
  if (RELATIVE.test(n) || GOVERNMENT_NOT_HISTORY.test(n) || GOVERNMENT_HELD.test(n) || NEGATION.test(n) || question.wh || !ASKS_YOU.test(n)) {
    return ambiguous("(Track 216) The covered DoD official question asks about someone else, a held part, or more than a Yes or No; answer it directly.");
  }
  return yesNo(question, "government_or_military_service_ever", "(Track 216) A covered DoD official left Department of Defense service (civilian or military): only your saved No to both government employment and military service answers it.", { narrower: true });
}

function dod(question: Prepared): QuestionMapping {
  const covered = coveredDodOfficial(question);
  if (covered) return covered;
  if (!/\bconcerns?\b|\breservations?\b|\bobjections?\b|\bobject to\b|\bopposed\b/.test(question.n)) {
    return ambiguous("Only concerns about Department of Defense work are saved; answer this one directly.");
  }
  return yesNo(question, "concerns_working_on_dod_projects", "Concerns about working on Department of Defense projects question.");
}

/**
 * Only "currently on OPT?" and "eligible for the (STEM) OPT extension?" Yes/No questions, and (Track 89) "Are you on
 * EAD, OPT or CPT? Or need a H-1B visas transfer?"; a date, a future need, or a negation holds.
 */
function optQuestion(question: Prepared): QuestionMapping {
  const { n } = question;
  if (!question.yesNo || NEGATION.test(n) || !(OPT_CURRENT.test(n) || OPT_EXTENSION.test(n) || VISA_CLASS_NOW.test(n))) {
    return ambiguous("Only Yes/No questions about being on F-1 OPT now or eligible for its STEM extension are answered; answer this one directly.");
  }
  return yesNo(question, "f1_optional_practical_training", "F-1 Optional Practical Training (OPT) question.");
}
