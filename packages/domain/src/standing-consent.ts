import { booleanOption } from "./standard-answers";
import { manualOnly } from "./submission-mode";

/**
 * Standing consent and attestations: two explicit candidate settings
 * (2026-11-20) that let the agent accept or sign application statements whose
 * truth does not depend on an unknown candidate fact.
 *
 * - INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT=1 accepts data-processing,
 *   data-retention, and privacy-policy consent that is a condition of applying,
 *   and a site's terms and conditions or terms of use accepted as a condition
 *   of applying (the candidate's decision, 2026-11-24).
 * - INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1 signs accuracy certifications,
 *   electronic signatures, acknowledgments (at-will, privacy or applicant
 *   notice, including a Yes to "Have you read the privacy notice?", temporary
 *   internship, equal-opportunity statement), and
 *   background-check, drug-test, reference-check, and arbitration
 *   authorizations (including a notice that the process will require a
 *   background check or drug screen, acknowledged).
 *
 * A list or radio set with only one option is decided on its label and that
 * option together (`singleOptionStatement`, Track 67), so the option's own
 * words count and a fact it asserts still vetoes it.
 *
 * The classifier is a deterministic whitelist. Statements of fact about the
 * candidate (citizenship, export control, clearance, debarment, criminal
 * history, prior employment, relatives and immediate family, where they live,
 * …) and marketing opt-ins are checked first and veto acceptance; a label
 * recognition clipped ("…") is never accepted. A vetoed statement is left to
 * the usual rules, where only the candidate's saved facts can answer it.
 * Manual checklist mode turns both settings off.
 */
export type StandingConsentSettings = { acceptDataConsent: boolean; signAttestations: boolean };

export function standingConsentSettings(env: Record<string, string | undefined> = process.env): StandingConsentSettings {
  if (manualOnly(env)) return { acceptDataConsent: false, signAttestations: false };
  return {
    acceptDataConsent: env.INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT?.trim() === "1",
    signAttestations: env.INTERNSHIP_AGENT_SIGN_ATTESTATIONS?.trim() === "1"
  };
}

export type StandingGroup =
  | "data-retention"
  | "data-processing"
  | "privacy-policy"
  | "terms-of-use"
  | "accuracy-certification"
  | "acknowledgment"
  | "authorization";

export const DATA_CONSENT_GROUPS: ReadonlySet<StandingGroup> = new Set<StandingGroup>(["data-retention", "data-processing", "privacy-policy", "terms-of-use"]);
export const ATTESTATION_GROUPS: ReadonlySet<StandingGroup> = new Set<StandingGroup>(["accuracy-certification", "acknowledgment", "authorization"]);

/** The setting a `standing_consent` basis records. */
export type StandingBasisSetting = "accept_data_consent" | "sign_attestations" | "both";

/** The kinds of fact statement that veto acceptance (`factGroupsOf`). */
export type FactGroup =
  | "citizenship-export"
  | "government-clearance"
  | "debarment"
  | "conflict-of-interest"
  | "criminal-history"
  | "prior-employment"
  | "non-compete"
  | "relatives"
  | "residence"
  | "work-authorization"
  | "age"
  | "enrollment"
  | "demographic"
  | "first-person-fact";

/**
 * Within-sentence character span helper: matches up to `max` characters, allowing
 * non-sentence-ending periods (no trailing space/closing quote/paren like `U.S.`,
 * `W.R.`, `example.com`, `3.5`, `Inc.,`; single-letter initials like `W. R.` not
 * preceded by `/`; and corporate/title/legal abbreviations like `Inc.`, `Corp.`).
 */
const IN_SENTENCE_DOT = String.raw`(?:\.(?=[^\s"')\]\u2019\u201d])|(?<=(?:^|[\s.(])[a-z]|\b(?:inc|corp|co|ltd|llc|llp|lp|pc|na|sa|plc|gmbh|ag|nv|bv|pty|bros|dept|govt?|st|mt|ft|dr|mr|mrs|ms|jr|sr|no|etc|vs))\.)`;
const inSentence = (max: number, exclude = "") => `(?:[^.${exclude}]|${IN_SENTENCE_DOT}){0,${max}}`;

/** Statements of fact about the candidate: never accepted, whatever the settings. */
const FACT_GROUPS: ReadonlyArray<{ group: FactGroup; pattern: RegExp }> = [
  // Citizenship, U.S. person, export control.
  {
    group: "citizenship-export",
    pattern:
      /\bu\.?s\.? (?:citizen|person|national)s?\b|\bcitizen(?:ship)?\b|\bpermanent resident\b|\bgreen card\b|\bexport[- ]control\w*|\bitar\b|\bdeemed export|\bexport administration regulations\b/i
  },
  // Government, DoD, clearance.
  {
    group: "government-clearance",
    pattern: /\bdepartment of defense\b|\bdod\b|\bgovernment (?:employee|official|eligibility)\b|\bfederal employee\b|\b(?:security )?clearance\b/i
  },
  // Debarment and exclusion.
  { group: "debarment", pattern: /\bdebar\w*|\bexclusion list\b|\bexcluded from\b|\boig\b|\bfda\b|\bsanction(?:ed|s)?\b/i },
  // Conflict of interest.
  { group: "conflict-of-interest", pattern: /\bconflicts? of interest\b/i },
  // A criminal-history assertion (an authorization that merely mentions "criminal history" is not one).
  {
    group: "criminal-history",
    pattern: new RegExp(
      String.raw`\b(?:i have (?:never|not) been|have you (?:ever )?been|i am not|i have no)\b${inSentence(40)}\b(?:convicted|charged|arrested|criminal)\b|\bfelon(?:y|ies)\b|\bmisdemeanou?rs?\b|\bpending (?:criminal )?charges\b`,
      "i"
    )
  },
  // Prior employment.
  {
    group: "prior-employment",
    pattern: /\b(?:previously|formerly|ever|before) (?:been )?(?:worked|employed|interned)\b|\bformer (?:employee|intern|contractor)\b|\bcurrent or former\b/i
  },
  // Non-compete and restrictive covenants.
  { group: "non-compete", pattern: /\bnon[- ]?(?:compete|competition|solicitation|disclosure)\b|\brestrictive covenants?\b/i },
  // Relatives and immediate family (at the company, in government, in health care).
  { group: "relatives", pattern: /\brelatives?\b|\bfamily members?\b|\b(?:am|is|are) related to\b|\bimmediate family\b/i },
  // Where the candidate lives ("I live within 50 miles of …").
  {
    group: "residence",
    pattern: new RegExp(
      String.raw`\b(?:live|lives|living|reside|resides|residing|located|based)\b${inSentence(40)}\bwithin\s+(?:\d+|fifty)\s*(?:-\s*)?mi(?:les?)?\b|\bwithin\s+(?:\d+|fifty)\s*(?:-\s*)?miles?\s+(?:of|from)\b`,
      "i"
    )
  },
  // Work authorization and visas.
  {
    group: "work-authorization",
    pattern: /\bauthori[sz]ed to work\b|\bwork authori[sz]ation\b|\beligible to work\b|\blegally (?:able|authori[sz]ed|permitted) to work\b|\bsponsor\w*|\bvisa\b/i
  },
  // Age.
  { group: "age", pattern: /\b(?:at least|over|under) (?:18|eighteen|21)\b|\b\d{2} years of age\b|\b(?:18|eighteen) (?:years (?:of age )?)?or older\b/i },
  // Enrolment and degree.
  { group: "enrollment", pattern: /\bcurrently enrolled\b|\benrolled (?:full|part)[- ]time\b|\bgpa\b|\bgraduat\w*|\bdegree\b/i },
  // Demographic self-identification ("I identify as…", "I am a veteran/female/…", "my gender/race…").
  {
    group: "demographic",
    pattern:
      /\bi identify\b|\bself[- ]identif\w*|\bmy (?:gender|race|ethnicity|disability|veteran status|sexual orientation)\b|\bprotected veteran\b|\bhave a disability\b|\b(?:i am|i'm)\s+(?:not\s+)?(?:an?\s+)?(?:male|female|man|woman|non[- ]?binary|transgender|hispanic|latino|latina|latinx|white|black|african[- ]american|asian|native american|american indian|alaska native|pacific islander|native hawaiian|veteran|disabled|gay|lesbian|bisexual|heterosexual|straight)\b/i
  },
  // Any other first-person assertion ("I am able to…", "I'm available…"); certification verbs ("I am providing…") are not facts.
  {
    group: "first-person-fact",
    pattern:
      /\b(?:i am|i'm)\b(?!\s+(?:providing|submitting|applying|aware|signing|giving|entering|consenting|authori[sz]ing|agreeing|acknowledging|making|reading|completing|certifying|attesting|confirming|furnishing|supplying)\b)/i
  }
];

/**
 * Marketing, newsletter, and talent-pool opt-ins: never accepted (left unchecked when optional).
 * Text-message opt-ins are never accepted here; the candidate's text rule is `textMessageTopic`.
 */
const MARKETING = /\bnewsletters?\b|\bmarketing\b|\bpromotional\b|\bjob alerts?\b|\btalent (?:community|network|pool)\b|\bfuture (?:job |career )?(?:opportunities|openings|roles|positions)\b|\btext messages?\b|\bsms\b|\bwhatsapp\b|\bsubscribe\b|\bmailing list\b/i;

const DATA_RETENTION = new RegExp(
  String.raw`\b(?:consent|agree|authori[sz]e|permit|allow)\b${inSentence(160)}\b(?:retain|retention|store|storing|stored|keep|keeping|hold|holding)\b${inSentence(100)}\b(?:data|information|details|application|cv|resume)\b|\bretain(?:s|ing)? my (?:personal )?(?:data|information|application)\b|\bhas my consent to retain\b`,
  "i"
);
const DATA_PROCESSING = new RegExp(
  String.raw`\b(?:consent|agree|authori[sz]e|permit|allow)\b${inSentence(160)}\b(?:process|processing|processed|collect|collection|collecting|use|using|transfer|transferring)\b${inSentence(100)}\b(?:personal )?(?:data|information|details)\b`,
  "i"
);
/**
 * "privacy terms" is a privacy policy (Track 120: an Oracle box "I agree with the recruitment privacy terms" whose dialog
 * lists the employer's applicant privacy notices, captured 2026-12-01).
 */
const PRIVACY_POLICY = new RegExp(
  String.raw`\b(?:agree|consent|accept)\b${inSentence(80)}\b(?:privacy (?:policy|notice|statement|terms)|data (?:protection|privacy) (?:policy|notice|statement)|candidate privacy|applicant privacy|gdpr)\b|\bi have read and (?:agree|accept|consent)\b${inSentence(80)}\bprivacy\b`,
  "i"
);
/**
 * A site's terms and conditions or terms of use (2026-11-24); employment or offer terms are not site terms,
 * and never a statement that also asks about texts (textMessageTopic decides those).
 */
const TERMS = new RegExp(
  String.raw`\b(?:agree|agrees|agreed|consent|accept|accepts|accepted|acknowledge)\b${inSentence(120)}\b(?:terms (?:and|&) conditions|terms of (?:use|service)|terms and policies)\b|\bi have read(?:,? understood,?)? and (?:agree|accept|consent)\w*\b${inSentence(120)}\bterms\b`,
  "i"
);
const EMPLOYMENT_TERMS = /\bterms (?:and|&) conditions of (?:employment|the (?:offer|position|internship|role))\b|\bterms of (?:employment|the offer)\b/i;
/**
 * "<heading>: I agree and consent": a bare agreement after a heading (Greenhouse's one-box question, read with its legend),
 * or "<heading>: I Acknowledge/Accept this Statement" (Ashby's one-option acknowledgment, Track 67).
 */
const HEADED_AGREEMENT = /^(.+):\s*(?:yes[,.]?\s*)?(?:i\s+)?(?:agree|accept|consent|acknowledge)(?:\s*(?:,|and|&|\/)\s*(?:i\s+)?(?:agree|accept|consent|acknowledge|understand))*(?:\s+(?:this|the)\s+statement)?[.!]?$/i;
const TERMS_NOUN = /\bterms (?:and|&) conditions\b|\bterms of (?:use|service)\b|\bterms and policies\b/i;
// (Track 213) a state consumer-privacy law's notice (CCPA, CPRA; iCIMS's notice at collection, captured 2026-12-11) is a privacy notice.
const PRIVACY_NOUN = /\bprivacy (?:policy|notice|statement|terms)\b|\b(?:candidate|applicant) privacy\b|\bdata (?:privacy|protection)\b|\bgdpr\b|\bconsumer privacy (?:act|rights act)\b|\bprivacy rights act\b|\bccpa\b|\bcpra\b/i;
const PERSONAL_DATA_NOUN = /\bpersonal (?:data|information)\b|\bdata processing\b|\bprocessing of (?:my |your )?(?:personal )?(?:data|information)\b/i;

const CERTIFY = new RegExp(
  String.raw`\b(?:certify|attest|affirm|declare|confirm|represent)\b${inSentence(120)}\b(?:true|accurate|correct|complete|truthful)\b`,
  "i"
);
const FALSE_STATEMENTS = new RegExp(
  String.raw`\b(?:false|misleading|inaccurate|incomplete)\b${inSentence(40)}\b(?:statements?|information|answers|representations?)\b|\bmisrepresentations?\b|\bomissions?\b`,
  "i"
);
const CONSEQUENCE = new RegExp(
  String.raw`\b(?:result in|grounds for|lead to|cause|may)\b${inSentence(60)}\b(?:disqualif\w*|reject\w*|dismiss\w*|terminat\w*|withdraw\w*|rescind\w*|revo\w*)\b`,
  "i"
);

const AT_WILL = /\bat[- ]will\b/i;
const NOTICE_READ = new RegExp(
  String.raw`\b(?:acknowledge|have read|(?:have|did) you (?:read|review(?:ed)?)|read and understand|confirm that i (?:have )?read|reviewed)\b${inSentence(80, "?")}\b(?:privacy (?:notice|policy|statement)|applicant (?:privacy )?notice|notice to applicants|candidate privacy)\b`,
  "i"
);
const TEMPORARY = new RegExp(
  String.raw`\b(?:internship|position|role|assignment)\b${inSentence(80)}\b(?:temporary|fixed[- ]term|limited (?:duration|term)|seasonal)\b|\bnot (?:a )?(?:guarantee|promise|offer) of (?:full[- ]time|permanent|future|continued) employment\b`,
  "i"
);
const EEO_STATEMENT = new RegExp(
  String.raw`\b(?:acknowledge|have read|read and understand|understand|reviewed)\b${inSentence(80)}\b(?:equal (?:employment )?opportunity|eeo|affirmative action)\b`,
  "i"
);

const AUTHORIZATION = new RegExp(
  String.raw`\b(?:authori[sz]e|consent to|agree to|permit|allow|understand)\b${inSentence(120)}\b(?:background (?:check|screening|investigation)s?|consumer reports?|drug (?:test|testing|screen|screening)s?|reference (?:check|checks|checking)|contact(?:ing)? (?:my )?references|employment (?:verification|history verification)|verify (?:my )?(?:employment|education))\b`,
  "i"
);
const ARBITRATION = /\barbitrat\w*/i;
const ARBITRATION_VERB = /\b(?:agree|acknowledge|accept|consent|understand)\b/i;

/**
 * A notice that the process will require a background check, employment or
 * education verification, or a drug screen, answered by acknowledging it
 * ("Subject to applicable federal and/or state law, you will be required at
 * some point in the process to submit to a criminal background check …",
 * littelfuse.wd1, 2026-11-25): a background-check or drug-test authorization.
 * A question ("?") is never one; willingness is the candidate's own fact.
 */
const SCREENING_NOTICE = new RegExp(
  String.raw`\b(?:you will|you'll|you may|candidates will|applicants will)\b${inSentence(80, "?")}\b(?:required|asked)\b${inSentence(80, "?")}\bto (?:submit to|undergo|complete)\b${inSentence(60, "?")}\b(?:background (?:check|screening|investigation)s?|drug (?:test|testing|screen|screening)s?|reference checks?|employment verification|education verification)\b`,
  "i"
);

const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The candidate's text-message rule (2026-11-20, verbatim: "Texts yes about my application status").
 * Which texts a consent question asks about, read from its label and options together: "application"
 * when it names only texts about this application (its status, the hiring process, interviews),
 * "marketing" when it names only marketing, job alerts, other openings, newsletters, events, or a
 * talent community, and "unclear" when it names both, another channel (WhatsApp, calls, email),
 * neither, or its label was clipped ("…"). Null when it is not a consent question about texts.
 * Deterministic; no model participates. The standing settings never accept texts (MARKETING above);
 * the planner applies this rule first (textMessageConsentDecision, packages/browser/src/standing-fields.ts).
 */
export type TextMessageTopic = "application" | "marketing" | "unclear";

const TEXTS = /\btext[- ]?messag\w*|\btexting\b|\btexts\b|\btext (?:you|me)\b|\bsms\b|\bmms\b|\bwhatsapp\b/i;
const TEXT_CONSENT = /\bconsent\w*|\bagree\w*|\bopt(?:[- ]?(?:in|out)|s? in)\b|\breceiv\w*|\bpermission\b|\bauthori[sz]\w*|\bmay (?:we|i)\b|\bcan we\b|\bok(?:ay)? (?:to|for)\b|\ballow\w*|\bsign (?:me )?up\b|\bsubscri\w*|\bsend (?:you|me)\b|\bwould you like\b/i;
const OTHER_CHANNEL = /\bwhatsapp\b|\bauto[- ]?dial\w*|\bpre-?recorded\b|\bartificial voice\b|\bcalls?\b|\bvoicemails?\b|\be-?mails?\b/i;
const APPLICATION_TEXTS = /\b(?:your|my|this|the) (?:job |internship )?application\b|\bapplication (?:status|updates?|process|progress)\b|\b(?:job|internship) application\b|\bcandidacy\b|\binterview\w*|\bhiring process\b|\brecruit(?:ing|ment) process\b/i;
const MARKETING_TEXTS = /\bmarketing\b|\bpromotion(?:al|s)?\b|\bnewsletters?\b|\bnews\b|\b(?:job|career) alerts?\b|\bjob (?:recommendations?|matches|openings?|postings?)\b|\b(?:future|other|new|similar|relevant|additional|upcoming) (?:job |career |employment )?(?:opportunit(?:y|ies)|openings?|roles?|positions?|jobs|vacancies)\b|\btalent (?:community|network|pool)\b|\b(?:recruiting|career|hiring|company) events?\b|\bspecial offers?\b|\bdeals?\b|\bsurveys?\b|\bsubscri\w*/i;

export function textMessageTopic(question: string, options: readonly string[] = []): TextMessageTopic | null {
  const label = normalize(question);
  const text = normalize([label, ...options].join(" "));
  if (!TEXTS.test(text) || !TEXT_CONSENT.test(text)) return null;
  if (label.endsWith("…") || OTHER_CHANNEL.test(text)) return "unclear";
  const application = APPLICATION_TEXTS.test(text);
  const marketing = MARKETING_TEXTS.test(text);
  if (application && marketing) return "unclear";
  return application ? "application" : marketing ? "marketing" : "unclear";
}

/** (Track 199) "If I am hired, …" states a condition, not a fact about the candidate; only the first-person-fact veto skips it. */
const CONDITIONAL_HIRE = /\b(?:if|when|once|after|unless|until)\s+(?:i am|i'm)\s+(?:hired|selected|employed|offered|engaged|retained|extended)\b/gi;

/**
 * Every fact group whose pattern a statement matches, in list order. (Track 199) A conditional hiring clause ("If I am
 * hired, I understand …") is removed before the first-person-fact pattern only; every other group reads the whole text.
 */
export function factGroupsOf(text: string): FactGroup[] {
  const statement = normalize(text);
  const withoutConditionalHire = statement.replace(CONDITIONAL_HIRE, " ");
  return FACT_GROUPS.filter(({ group, pattern }) => pattern.test(group === "first-person-fact" ? withoutConditionalHire : statement)).map(({ group }) => group);
}

/**
 * (Track 151) Consent to biometric processing (facial geometry, face matching, voice characteristics), to recording or
 * analysis of interviews, or to the use of artificial intelligence ("AI" itself case-sensitive, followed by a use word
 * such as tools, screening, interviews or employment, or written as "use of AI"). It is not the data-processing consent
 * INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT covers (the candidate's decision; APEX Analytix's AI consent form, decided
 * conservatively), so the standing settings never accept it and the usual rules apply: a required one pauses. A company
 * name containing "AI" alone ("the Fixture AI Privacy Policy") does not veto.
 */
const BIOMETRIC = /\bbiometric\w*|\bfacial (?:geometry|images?|recognition|scans?|analysis)\b|\bface (?:scan\w*|geometry|recognition|match\w*)\b|\bvoice ?prints?\b|\bvoice characteristics\b/i;
const INTERVIEW_ANALYSIS = /\b(?:record\w*|analy[sz]\w*)\b[^.!?]{0,60}\binterviews?\b/i;
const AI_TERM = String.raw`(?:\bAI\b|\b[Aa]rtificial [Ii]ntelligence\b(?:\s*\(AI\))?)`;
/** A word whose first letter may be either case (the regex below is case-sensitive so "AI" stays case-sensitive). */
const anyCaseFirst = (word: string): string => `[${word[0]!.toUpperCase()}${word[0]!.toLowerCase()}]${word.slice(1)}`;
const AI_USE_WORDS = [
  "tools?", "technolog(?:y|ies)", "systems?", "software", "screening", "assessments?", "interviews?", "analysis", "review",
  "powered", "driven", "based", "assisted", "enabled", "generated", "employment"
].map(anyCaseFirst).join("|");
const AI_USE = new RegExp(`${AI_TERM}[\\s-]+(?:${AI_USE_WORDS})\\b|\\b${anyCaseFirst("us")}(?:e|es|ed|ing)\\s+(?:of\\s+)?${AI_TERM}`);

export type StandingClassification = {
  groups: StandingGroup[]; fact: boolean; factGroups: FactGroup[]; marketing: boolean; truncated: boolean;
  /** (Track 151) Names biometric processing, recording or analysis of interviews, or the use of AI (BIOMETRIC, INTERVIEW_ANALYSIS, AI_USE). */
  aiOrBiometric: boolean;
};

/** Which whitelisted kinds a statement is, and whether a fact or marketing veto or a clipped label applies. */
export function classifyStandingStatement(text: string): StandingClassification {
  const statement = normalize(text);
  const groups: StandingGroup[] = [];
  if (DATA_RETENTION.test(statement)) groups.push("data-retention");
  if (DATA_PROCESSING.test(statement)) groups.push("data-processing");
  if (PRIVACY_POLICY.test(statement)) groups.push("privacy-policy");
  const headed = HEADED_AGREEMENT.exec(statement)?.[1] ?? "";
  if ((TERMS.test(statement) || TERMS_NOUN.test(headed)) && !EMPLOYMENT_TERMS.test(statement) && textMessageTopic(statement) === null) groups.push("terms-of-use");
  if (PRIVACY_NOUN.test(headed) && !groups.includes("privacy-policy")) groups.push("privacy-policy");
  if (PERSONAL_DATA_NOUN.test(headed) && !groups.includes("data-processing")) groups.push("data-processing");
  if (CERTIFY.test(statement) || (FALSE_STATEMENTS.test(statement) && CONSEQUENCE.test(statement))) groups.push("accuracy-certification");
  const dataMatched = groups.some((group) => DATA_CONSENT_GROUPS.has(group));
  if (AT_WILL.test(statement) || (!dataMatched && NOTICE_READ.test(statement)) || TEMPORARY.test(statement) || EEO_STATEMENT.test(statement)) {
    groups.push("acknowledgment");
  }
  if (AUTHORIZATION.test(statement) || (ARBITRATION.test(statement) && ARBITRATION_VERB.test(statement)) || (SCREENING_NOTICE.test(statement) && !statement.includes("?"))) groups.push("authorization");
  const factGroups = factGroupsOf(statement);
  return {
    groups,
    fact: factGroups.length > 0,
    factGroups,
    marketing: MARKETING.test(statement),
    truncated: statement.endsWith("…"),
    aiOrBiometric: BIOMETRIC.test(statement) || INTERVIEW_ANALYSIS.test(statement) || AI_USE.test(statement)
  };
}

export type StandingDecision =
  | { verdict: "accept"; setting: StandingBasisSetting; groups: StandingGroup[] }
  | { verdict: "fact" }
  | { verdict: "marketing" }
  | { verdict: "needs-setting"; groups: StandingGroup[] }
  | { verdict: "none" };

/**
 * Whether the candidate's settings accept a statement. A clipped label is
 * never accepted; a fact statement and a marketing opt-in always veto; a
 * statement spanning data consent and an attestation needs both settings.
 * (Track 151) Consent to the use of AI, to recording or analysis of
 * interviews, or to biometric processing is not the data-processing consent
 * INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT covers (the candidate's decision,
 * decided conservatively): it is never accepted, so the usual rules apply;
 * a company name containing "AI" alone does not veto.
 */
export function standingStatementDecision(text: string, settings: StandingConsentSettings): StandingDecision {
  const classified = classifyStandingStatement(text);
  if (classified.truncated) return { verdict: "none" };
  if (classified.fact) return { verdict: "fact" };
  if (classified.marketing) return { verdict: "marketing" };
  if (classified.aiOrBiometric) return { verdict: "none" };
  if (classified.groups.length === 0) return { verdict: "none" };
  const needsData = classified.groups.some((group) => DATA_CONSENT_GROUPS.has(group));
  const needsAttestation = classified.groups.some((group) => ATTESTATION_GROUPS.has(group));
  if ((needsData && !settings.acceptDataConsent) || (needsAttestation && !settings.signAttestations)) {
    return { verdict: "needs-setting", groups: classified.groups };
  }
  const setting: StandingBasisSetting = needsData && needsAttestation ? "both" : needsData ? "accept_data_consent" : "sign_attestations";
  return { verdict: "accept", setting, groups: classified.groups };
}

/**
 * (Track 162, the candidate's decision 2026-12-05: "I do consent to AI screening and AI interview recording.") The two
 * saved AI consent facts, ai_screening_consent and ai_interview_recording_consent, answer a consent question that is
 * only about AI screening or AI-assisted review of the application, or only about recording or transcribing interviews
 * (AI notetakers; interview recording without the word "AI" counts too, as the narrower permission). The Track 151
 * veto above is unchanged: the standing settings alone never accept AI consent. Deterministic; no model participates.
 */
export type AiConsentTopic = "ai_screening" | "ai_interview_recording";

const AI_CONSENT_IDENTITY = /\b(?:likeness|identity verification|verif(?:y|ies|ying) (?:your|my) identity|government[- ]issued id|compar\w* (?:your|my) face)\b/i;
const AI_CONSENT_VIDEO_ANALYSIS = /\bvideo\b[^.!?]{0,60}\b(?:analy[sz]\w*|assess\w*|evaluat\w*|scor\w*)\b|\b(?:analy[sz]\w*|assess\w*|evaluat\w*|scor\w*)\b[^.!?]{0,60}\bvideo\b/i;
const AI_CONSENT_TRAINING: readonly RegExp[] = [
  /\btrain(?:s|ed|ing)?\b/i,
  /\bimprov\w*\b[^.!?]{0,40}\b(?:models?|algorithms?|products?|services?|tools?|systems?|technolog\w*|AI)\b/i,
  /\b(?:research|product development)\b/i
];
const AI_CONSENT_OTHER_JOBS = /\bretain\w*|\bretention\b|\bkeep (?:your|my) (?:application|information|data|profile)\b|\b(?:additional|future|other|similar|new|upcoming) (?:job |career |employment )?(?:openings?|opportunit(?:y|ies)|roles?|positions?|jobs|vacancies|requisitions)\b|\btalent (?:pool|community|network)\b/i;
const AI_CONSENT_OTHER_SUBJECT = /\bbackground (?:check|screening)|\bdrug (?:test|screen)|\bterms (?:and|&) conditions\b|\bterms of (?:use|service)\b/i;

/**
 * (Track 162) The AI or recording consent also covers something the saved facts never answer: biometric processing,
 * identity or likeness matching, video analysis, training or improving models or products, research, keeping the
 * application for other or future jobs or a talent pool, marketing or texts, or another consent (background check,
 * drug test, terms).
 */
export function aiConsentBundled(text: string): boolean {
  const statement = normalize(text);
  return BIOMETRIC.test(statement)
    || AI_CONSENT_IDENTITY.test(statement)
    || AI_CONSENT_VIDEO_ANALYSIS.test(statement)
    || AI_CONSENT_TRAINING.some((pattern) => pattern.test(statement))
    || AI_CONSENT_OTHER_JOBS.test(statement)
    || MARKETING.test(statement)
    || TEXTS.test(statement)
    || AI_CONSENT_OTHER_SUBJECT.test(statement);
}

const AI_CONSENT_SHAPE = /\b(?:consent\w*|agree\w*|opt(?:[- ]?(?:in|out)|s? (?:in|out))|permission|approv\w*|allow\w*|authori[sz]\w*|acknowledg\w*|accept\w*)\b|\bi understand\b|\bwould you like\b|\b(?:can|may) (?:we|\w+) (?:record|transcribe|use)\b/;
// The candidate's own use of AI, or a policy to comply with ("prohibits the use of unauthorized outside assistance", "without the aid of AI tools").
const AI_CONSENT_OWN_USE = /\b(?:your|candidates?'?|applicants?'?) (?:own )?use of (?:ai|artificial intelligence|generative)\b|\bhow you use\b|\b(?:prohibit\w*|unauthori[sz]ed|outside assistance|not permitted|refrain|cheat\w*|comply with)\b|\bai (?:usage|policy|policies)\b|\bwithout (?:the )?(?:aid|use|help|assistance) of\b/;
const AI_CONSENT_DEVICE = /\b(?:camera|microphone|device|internet connect\w*)\b/;
const AI_CONSENT_RECORDING = /\b(?:record\w*|transcri\w*)\b[^.!?]{0,80}\b(?:interviews?|conversations?|discussions?|calls?|meetings?)\b|\b(?:interviews?|conversations?|discussions?)\b[^.!?]{0,80}\b(?:record\w*|transcri\w*)\b|\bnote-?tak\w*/;
const AI_CONSENT_AI_TOOL = /\bAI[\s-]+[Nn]ote-?tak\w*|\bAI[\s-]+[Mm]odels?\b|\b[Aa]rtificial [Ii]ntelligence\b/;
const AI_CONSENT_SCREENING_VERB = /\b(?:screen\w*|review\w*|assess\w*|evaluat\w*|match\w*|rank\w*|grade|grading|scor\w*|sort\w*|insights?|compar\w*|align\w*|analy[sz]\w*|assist\w*|shortlist\w*)\b/;
const AI_CONSENT_SCREENING_OBJECT = /\b(?:applications?|applicants?|candidates?|candidacy|resumes?|cvs?|qualifications|profile|skills|recruit\w*|hiring|selection)\b/;
// (Track 234) A sentence saying what the role, position, job, or internship itself involves ("this role involves evaluating AI models") is about the job, not a consent.
const AI_CONSENT_JOB_DUTIES = /\b(?:this|the|our) (?:role|position|job|internship)\b[^.!?]{0,30}\b(?:involves?|includes?|requires?|entails?|works? (?:on|with)|focus(?:es)? on)\b/;

/**
 * (Track 162) Which saved AI consent fact a consent question asks about: "ai_screening" for a consent only about AI
 * screening or AI-assisted review of the application, "ai_interview_recording" for one only about recording or
 * transcribing interviews (AI notetakers), "held" when it also covers something the facts never answer
 * (aiConsentBundled) or both topics at once, and null when it is not such a consent question (the candidate's own AI
 * use, an AI policy, a camera or device question, a notice with no recognized purpose). (Track 234) The screening must be
 * of the application or the candidate (applications, applicants, candidates, resumes, qualifications, profile, skills,
 * recruiting, hiring, selection); a role, job, or position alone is the job's content, and a sentence saying what this
 * role, position, job, or internship involves, includes, requires, entails, works on or with, or focuses on is about the
 * job, not a consent.
 */
export function aiConsentTopic(text: string): AiConsentTopic | "held" | null {
  const statement = normalize(text);
  const n = statement.toLocaleLowerCase("en-US");
  if (!AI_CONSENT_SHAPE.test(n)) return null;
  if (AI_CONSENT_OWN_USE.test(n)) return null;
  if (AI_CONSENT_DEVICE.test(n)) return null;
  const recording = AI_CONSENT_RECORDING.test(n);
  const aiMention = AI_USE.test(statement) || AI_CONSENT_AI_TOOL.test(statement);
  const screening = aiMention && AI_CONSENT_SCREENING_VERB.test(n) && AI_CONSENT_SCREENING_OBJECT.test(n);
  if (!recording && !screening) return null;
  if (screening && !recording && AI_CONSENT_JOB_DUTIES.test(n)) return null;
  if (aiConsentBundled(statement)) return "held";
  if (recording && screening) return "held";
  return recording ? "ai_interview_recording" : "ai_screening";
}

const AI_CONSENT_PLACEHOLDER = /^(?:select|choose|--|please select)/i;
const AI_CONSENT_QUALIFIED_OPTION = /\b(?:but|however|although|though|until|unless|except|only)\b/i;
const AI_CONSENT_NEGATIVE_OPTION = /\b(?:not|don'?t|decline|disagree|opt[- ]?out|refuse)\b/i;
const AI_CONSENT_YES_OPTION = /^(?:i )?(?:opt[- ]?in|consent|agree|accept)\b/;
const AI_CONSENT_NO_OPTION = /^(?:i )?(?:do not|don'?t) (?:consent|agree)\b|^(?:opt[- ]?out|decline)\b/i;

/**
 * (Track 162) The option a saved AI consent answer picks: for a Yes the one consent option ("Yes, I opt-in", "Opt-In",
 * "Yes, I consent to be recorded"), for a No the one decline option ("No, I opt-out", "Opt out of recording").
 * Placeholders, options naming something the facts never answer (aiConsentBundled), and qualified options ("but",
 * "only", "unless") never count. Null when there is not exactly one.
 */
export function aiConsentOption(value: boolean, options: readonly string[]): string | null {
  const kept = options.filter((option) => {
    const text = normalize(option);
    return text.length > 0 && !AI_CONSENT_PLACEHOLDER.test(text) && !aiConsentBundled(text) && !AI_CONSENT_QUALIFIED_OPTION.test(text);
  });
  const lower = (option: string) => normalize(option).toLocaleLowerCase("en-US");
  if (value) {
    const yes = booleanOption(true, kept);
    if (yes) return AI_CONSENT_NEGATIVE_OPTION.test(yes) ? null : yes;
    const hits = kept.filter((option) => AI_CONSENT_YES_OPTION.test(lower(option)) && !AI_CONSENT_NEGATIVE_OPTION.test(option));
    return hits.length === 1 ? hits[0]! : null;
  }
  const no = booleanOption(false, kept);
  if (no) return no;
  const hits = kept.filter((option) => AI_CONSENT_NO_OPTION.test(lower(option)));
  return hits.length === 1 ? hits[0]! : null;
}

const labelKey = (label: string) => normalize(label).toLocaleLowerCase("en-US").replace(/\s*:\s*$/, "");

const SIGNATURE_DATE = /^(?:date|today'?s date|current date|signature date|date signed|date of signature|signed date)(?:\s*\((?:mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd|mm-dd-yyyy)\))?$/;
// (Track 219) A date box whose label itself names the signer's signature date ("Candidate Signature Date", Piper Sandler's Workday
// application questions, 2026-12-05; "Applicant's Signature Date", "Date of Applicant's Signature"): it dates that signature.
const SIGNER = String.raw`(?:(?:applicant|candidate)(?:['’]s|s)?|your)`;
const NAMED_SIGNATURE_DATE = new RegExp(String.raw`^(?:${SIGNER} (?:electronic |e-? ?|digital )?signature date|date of (?:the )?${SIGNER} (?:electronic |e-? ?|digital )?signature)(?:\s*\((?:mm\/dd\/yyyy|dd\/mm\/yyyy|yyyy-mm-dd|mm-dd-yyyy)\))?(?:\s*\*)?$`);
const SIGNATURE_LABELS: RegExp[] = [
  /^(?:applicant(?:'s|s)? |candidate(?:'s|s)? |your )?(?:electronic |e-? ?|digital )?signature\b/,
  /\b(?:electronic|e-|digital) ?signature\b/,
  new RegExp(String.raw`\btype (?:your )?(?:full |legal |full legal )?name\b${inSentence(60)}\b(?:sign|signature|signing)\b`),
  /\bsign (?:here|by typing)\b/
];

/** The date box beside an electronic signature ("Date", "Date signed", "Date (MM/DD/YYYY)"), (Track 219) or a label naming the signer's signature date (isNamedSignatureDateLabel). */
export function isSignatureDateLabel(label: string): boolean {
  return SIGNATURE_DATE.test(labelKey(label)) || isNamedSignatureDateLabel(label);
}

/** (Track 219) A date box whose label names the candidate's or applicant's own signature date; it dates that signature even with no signature box on the form. */
export function isNamedSignatureDateLabel(label: string): boolean {
  return NAMED_SIGNATURE_DATE.test(labelKey(label));
}

/** (Track 122) Workday's CC-305 self-identification date box (`formField-dateSignedOn`, littelfuse.wd1's Self Identify step, 2026-11-30): the date the form is signed. */
export function isWorkdayDateSignedField(fieldId: string): boolean {
  return /(?:^|::)formField-dateSignedOn$/.test(fieldId);
}

/** (Track 199) A statement the candidate signs by typing their name or signing ("By typing my name above, I certify …", "By signing below, …"). handshake-executor.ts's in-page collector keeps a copy. */
const SIGNED_BY_NAME = /\bby (?:typing|entering) (?:my|your) (?:full |legal )?name\b|\bby signing (?:above|below)\b/i;

/** (Track 199) Whether a text is a statement the candidate's typed name signs (SIGNED_BY_NAME). */
export function isSignedStatement(text: string): boolean {
  return SIGNED_BY_NAME.test(normalize(text));
}

/** A text box that takes the candidate's typed name as an electronic signature. */
export function isSignatureLabel(label: string): boolean {
  const key = labelKey(label);
  if (isSignatureDateLabel(key)) return false;
  return SIGNATURE_LABELS.some((pattern) => pattern.test(key));
}

/**
 * Today's date (YYYY-MM-DD) in the signature date box's format: a format hint
 * in the label wins; else a date input takes YYYY-MM-DD; else MM/DD/YYYY.
 */
export function signatureDateValue(today: string, kind: string, label: string): string {
  const [year, month, day] = today.split("-");
  const key = labelKey(label);
  if (key.includes("mm/dd/yyyy")) return `${month}/${day}/${year}`;
  if (key.includes("dd/mm/yyyy")) return `${day}/${month}/${year}`;
  if (key.includes("yyyy-mm-dd")) return `${year}-${month}-${day}`;
  if (key.includes("mm-dd-yyyy")) return `${month}-${day}-${year}`;
  if (kind === "date") return `${year}-${month}-${day}`;
  return `${month}/${day}/${year}`;
}

const AFFIRMATIVE = /^(?:yes|i (?:agree|accept|consent|acknowledge|certify|understand)|agree|accept|acknowledged?|i have read and agree)\b/i;
const NEGATIVE = /\b(?:not|don'?t|do not|decline|disagree|no)\b/i;

/** The one affirmative option of a consent or attestation list ("Yes", "I agree"); null when none or several. */
export function affirmativeOption(options: string[]): string | null {
  const matches = options.filter((option) => {
    const text = normalize(option);
    return AFFIRMATIVE.test(text) && !NEGATIVE.test(text);
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** "Have you read the Fixture Privacy Policy?": a Yes/No question asking whether the candidate read a privacy policy or notice. */
const PRIVACY_READ_QUESTION = new RegExp(
  String.raw`^(?:have|did) you (?:read|review(?:ed)?)\b${inSentence(80, "?")}\b(?:privacy (?:policy|notice|statement)|applicant privacy|candidate privacy|data (?:protection|privacy) (?:policy|notice|statement))\b`,
  "i"
);

/** True when a label asks whether the candidate read a privacy policy or notice. */
export function isPrivacyReadQuestion(label: string): boolean {
  return PRIVACY_READ_QUESTION.test(normalize(label));
}

/**
 * The statement a privacy-policy read question's one affirmative option makes (littelfuse.wd1, 2026-11-25):
 * the question and that option together ("Have you read the … Privacy Policy? — Yes, I have read and consent
 * to the Global Privacy Policy"), decided like any statement, so an option that also consents needs the
 * data-consent setting. Null for another label, a clipped label, no single affirmative option, or a
 * statement over 300 characters (the basis limit).
 */
export function privacyReadStatement(label: string, options: readonly string[]): { option: string; statement: string } | null {
  const question = normalize(label);
  if (!PRIVACY_READ_QUESTION.test(question) || question.endsWith("…")) return null;
  const option = affirmativeOption([...options]);
  if (!option) return null;
  const statement = `${question} — ${normalize(option)}`;
  return statement.length <= 300 ? { option, statement } : null;
}

/** "I have read the Privacy Notice.": a one-option list's only option, read as affirmative (never with a negative word). */
const READ_OPTION = /^i have read\b/i;

/**
 * The statement a list or radio set with exactly one option makes (Track 67, 2026-11-27: an Ashby
 * "Arbitration Acknowledgment:" or "GDPR Acknowledgement" whose only option is "I Acknowledge/Accept
 * this Statement", a Greenhouse privacy-notice list whose only option is "Yes"): the label and that
 * option together, "<label>: <option>" (a trailing colon dropped) or "<label> — <option>" after a label
 * ending in ".", "?", or "!", decided like any statement, so a fact the option asserts still vetoes it.
 * Null for zero or several options, an option that is not affirmative ("Yes", "I agree", "I acknowledge…",
 * "I have read…"), a clipped label or option ("…"), or a statement over `max` characters: 300 unless the caller passes
 * the whole question text's limit (Track 235: a question read whole as fullLabel, up to BROWSER_FIELD_FULL_LABEL_MAX,
 * which the basis statement also allows).
 */
export function singleOptionStatement(label: string, options: readonly string[], max = 300): { option: string; statement: string } | null {
  if (options.length !== 1) return null;
  const question = normalize(label).replace(/\s*:\s*$/, "");
  const only = options[0]!;
  const text = normalize(only);
  if (!question || question.endsWith("…") || text.endsWith("…")) return null;
  const affirmative = affirmativeOption([only]) ?? (READ_OPTION.test(text) && !NEGATIVE.test(text) ? only : null);
  if (!affirmative) return null;
  const statement = /[.?!]$/.test(question) ? `${question} — ${text}` : `${question}: ${text}`;
  return statement.length <= max ? { option: affirmative, statement } : null;
}

/**
 * Track 117 (2026-12-01): a box labelled only with an agreement ("I accept", "I agree", "I consent", "I have read and
 * accept") whose statement is its whole own block agrees to the notice the block holds above the label. Only the iCIMS
 * account step knows a statement is a whole block (iCIMS's #gdpr_container: the legal text and the box in one container,
 * markup captured 2026-12-01 at three career sites), so no other path uses this rule. The statement is decided like any
 * statement first, so the fact and marketing vetoes, a clipped statement, and every phrasing the whitelist already reads
 * keep their verdict; only a "none" is then read as that notice's agreement: a notice naming a privacy policy, notice, or
 * statement, candidate or applicant privacy, data protection, or GDPR is privacy-policy consent, one naming personal data
 * or information or its processing is data-processing consent, and one naming a site's terms of use or terms and
 * conditions (never employment or offer terms, never with texts) is terms-of-use consent, all under the data-consent
 * setting. A statement not read as the box's whole block, a label that is not a bare agreement, text after the label, or
 * an empty notice (a bare "I accept", hq-lifeway.icims.com) keeps "none".
 */
const BARE_AGREEMENT = /^(?:yes[,.]?\s*)?(?:i\s+)?(?:have read(?:,? understood,?)? and\s+)?(?:agree|accept|consent)(?:\s*(?:,|and|&|\/)\s*(?:i\s+)?(?:agree|accept|consent|acknowledge|understand))*[.!]?$/i;

export type NoticeAgreementBox = { statement: string; label: string; wholeBlock: boolean };

export function noticeAgreementDecision(box: NoticeAgreementBox, settings: StandingConsentSettings): StandingDecision {
  const decision = standingStatementDecision(box.statement, settings);
  if (decision.verdict !== "none" || !box.wholeBlock) return decision;
  const statement = normalize(box.statement);
  const label = normalize(box.label);
  if (!label || statement.endsWith("…") || !BARE_AGREEMENT.test(label)) return decision;
  if (!statement.toLocaleLowerCase("en-US").endsWith(label.toLocaleLowerCase("en-US"))) return decision;
  const notice = statement.slice(0, statement.length - label.length).trim();
  const groups: StandingGroup[] = [];
  if (PRIVACY_NOUN.test(notice)) groups.push("privacy-policy");
  if (PERSONAL_DATA_NOUN.test(notice)) groups.push("data-processing");
  if (TERMS_NOUN.test(notice) && !EMPLOYMENT_TERMS.test(statement) && textMessageTopic(statement) === null) groups.push("terms-of-use");
  if (groups.length === 0) return decision;
  return settings.acceptDataConsent ? { verdict: "accept", setting: "accept_data_consent", groups } : { verdict: "needs-setting", groups };
}

/**
 * Track 119 (2026-12-01; the manager's decision under the candidate's standing authority, recorded in
 * bugs/resolved/icims-consent-boxes-described-only-by-screen-reader-text-were-held-as-unknown-consent.md): a box labelled
 * only "I accept" or "I agree" whose read statement and visible block are exactly that label (no visible statement) and
 * whose accessible description is exactly iCIMS's consent-to-processing sentence ("You must indicate that you have read
 * the privacy notice and consent to the processing of your personal data before you can continue.", hq-lifeway.icims.com,
 * captured 2026-12-01) is data-processing consent under the data-consent setting. The sentence is matched narrowly (read
 * the privacy notice and consent to processing of personal data; nothing else in it), and the fact and marketing vetoes
 * and a clipped description still refuse it. Only the iCIMS email step passes a described box, so no other path uses this
 * rule; any other label, a visible statement, another description, or a missing one keeps "none".
 * Track 133 (2026-12-02, planner's decision under the manager's delegated authority; captured at epsilon-publicisgroupe.icims.com):
 * the box's own block shows only the label while its #gdpr_container also shows a notice (iCIMS's #gdpr_legal_text) above
 * iCIMS's data-retention preference list; the box is decided as Track 119's, and the notice must pass the fact, marketing, and
 * clipped vetoes. The list is answered separately (icimsConsentTypeChoice).
 */
const BARE_ACCEPT = /^i (?:accept|agree)[.!]?$/i;
const ICIMS_PROCESSING_DESCRIPTION = /^(?:you must indicate that )?you have read the privacy (?:notice|policy|statement) and consent to the processing of your personal (?:data|information)(?: before you can continue)?\.?$/i;

export type DescribedAgreementBox = { statement: string; label: string; blockText: string; description: string; notice?: string };

export function describedAgreementDecision(box: DescribedAgreementBox, settings: StandingConsentSettings): StandingDecision {
  const none: StandingDecision = { verdict: "none" };
  const key = (text: string) => normalize(text).toLocaleLowerCase("en-US");
  const label = normalize(box.label);
  if (!BARE_ACCEPT.test(label)) return none;
  if (key(box.statement) !== key(label) || key(box.blockText) !== key(label)) return none;
  const description = normalize(box.description);
  if (!ICIMS_PROCESSING_DESCRIPTION.test(description)) return none;
  const classified = classifyStandingStatement(description);
  if (classified.fact || classified.marketing || classified.truncated) return none;
  if (box.notice !== undefined) {
    const n = classifyStandingStatement(box.notice);
    if (n.fact || n.marketing || n.truncated) return none;
  }
  const groups: StandingGroup[] = ["data-processing"];
  return settings.acceptDataConsent ? { verdict: "accept", setting: "accept_data_consent", groups } : { verdict: "needs-setting", groups };
}

/**
 * Track 228 (2026-12-12; planner's decision under the manager's delegated authority, captured at
 * michaelfoodshrjobs-postholdings.icims.com): a bare agreement box read as its whole own block (Track 117's shape) whose notice
 * is only an employer's applicant or candidate notice title ("<Company> Applicant Notice", "Notice to Applicants"), optionally
 * after "Please review/read the" and before iCIMS's "Please indicate your acceptance below:" prompt, acknowledges that notice
 * (an applicant-notice acknowledgment under the attestation setting). When the box carries iCIMS's consent-to-processing
 * description (Track 119's sentence), it also gives data-processing consent and needs both settings; any other description,
 * a title naming anything else (BUNDLED), a period in the company name, a fact, marketing, AI or biometric wording, a clipped
 * statement, or text after the label keeps "none". The service tries this rule only when Tracks 117 and 119 say "none".
 */
const APPLICANT_NOTICE_PROMPT = /\s*\bplease (?:indicate|confirm) your (?:acceptance|acknowledge?ment)(?: below)?\s*[.:]?$/i;
const APPLICANT_NOTICE_TITLE = /^(?:please (?:review|read) (?:the |our )?)?([^.:;!?…]{0,80}?)\s*\b(?:(?:job )?(?:applicant|candidate)s?['’]? notice|notice to (?:job )?(?:applicants|candidates))[.:]?$/i;
const APPLICANT_NOTICE_BUNDLED = /\b(?:and|or|plus|with|terms|conditions|polic(?:y|ies)|agreements?|consent\w*|authori[sz]\w*|certif\w*|attest\w*|arbitrat\w*|background|drug|employment|offer|texts?|sms|alerts?|newsletters?|marketing)\b|[\/&+]/i;

export type ApplicantNoticeBox = NoticeAgreementBox & { description?: string };

export function applicantNoticeDecision(box: ApplicantNoticeBox, settings: StandingConsentSettings): StandingDecision {
  const none: StandingDecision = { verdict: "none" };
  if (!box.wholeBlock) return none;
  const statement = normalize(box.statement);
  const label = normalize(box.label);
  if (!label || statement.endsWith("…") || !BARE_AGREEMENT.test(label)) return none;
  if (!statement.toLocaleLowerCase("en-US").endsWith(label.toLocaleLowerCase("en-US"))) return none;
  const notice = statement.slice(0, statement.length - label.length).trim();
  const title = APPLICANT_NOTICE_TITLE.exec(notice.replace(APPLICANT_NOTICE_PROMPT, "").trim());
  if (!title || APPLICANT_NOTICE_BUNDLED.test(title[1] ?? "")) return none;
  const classified = classifyStandingStatement(statement);
  if (classified.fact || classified.marketing || classified.truncated || classified.aiOrBiometric) return none;
  const groups: StandingGroup[] = ["acknowledgment"];
  const description = box.description === undefined ? "" : normalize(box.description);
  if (description) {
    if (!ICIMS_PROCESSING_DESCRIPTION.test(description)) return none;
    const described = classifyStandingStatement(description);
    if (described.fact || described.marketing || described.truncated || described.aiOrBiometric) return none;
    groups.push("data-processing");
  }
  const needsData = groups.includes("data-processing");
  if (!settings.signAttestations || (needsData && !settings.acceptDataConsent)) return { verdict: "needs-setting", groups };
  return { verdict: "accept", setting: needsData ? "both" : "sign_attestations", groups };
}

export type IcimsListOption = { value: string; text: string };

const THIS_JOB_ONLY = /\b(?:this|the) (?:job|position|role|opening|vacancy|requisition)(?: opportunity)? only\b|\bonly (?:for |to )?(?:this|the) (?:job|position|role|opening|vacancy)(?: opportunity)?\b/i;
const FURTHER_CONTACT = /\b(?:further|future|other|additional|new|similar|upcoming) (?:job |career |employment )?(?:positions?|opportunit(?:y|ies)|openings?|roles?|vacancies|jobs)\b|\btalent (?:community|network|pool)\b/i;

/**
 * Track 133: iCIMS's GDPR consent-type list (#gdpr_consent_type) beside the email step's consent box ("Please indicate your
 * preference regarding your application."; captured epsilon-publicisgroupe.icims.com 2026-12-02): the one option that applies to
 * this job only, never one that also agrees to be contacted for further positions (a talent-pool opt-in, never accepted). Null
 * unless exactly one non-empty option reads as this-job-only (and not as an opt-in or clipped) and every other non-empty option
 * reads as such an opt-in (FURTHER_CONTACT or MARKETING). The empty-value option is the placeholder.
 */
export function icimsConsentTypeChoice(options: ReadonlyArray<IcimsListOption>): IcimsListOption | null {
  const real = options.filter((option) => option.value.trim() !== "");
  const optIn = (option: IcimsListOption) => FURTHER_CONTACT.test(normalize(option.text)) || MARKETING.test(normalize(option.text));
  const only = real.filter((option) => THIS_JOB_ONLY.test(normalize(option.text)) && !optIn(option) && !normalize(option.text).endsWith("…"));
  if (only.length !== 1) return null;
  const choice = only[0]!;
  return real.every((option) => option === choice || optIn(option)) ? choice : null;
}

const CONSENT_WORD = /\b(?:consent\w*|opt(?:[- ]?in|s? in)|agree\w*|subscri\w*|sign (?:me )?up|withdraw\w*)\b/i;

/**
 * Track 133: a box's own block over 600 characters (iCIMS's long privacy statements) is never read as its statement, but it still
 * vetoes the box: any statement of fact (factGroupsOf on the whole text) is "fact", and any sentence that names marketing
 * (MARKETING) together with a consent word is "marketing" (Keysight's "with your consent, we will use your contact information to
 * send you promotional emails …", captured 2026-12-02). Null otherwise.
 */
export function longNoticeVeto(text: string): "fact" | "marketing" | null {
  const notice = normalize(text);
  if (!notice) return null;
  if (factGroupsOf(notice).length > 0) return "fact";
  return notice.split(/(?<=[.!?])\s+/).some((sentence) => MARKETING.test(sentence) && CONSENT_WORD.test(sentence)) ? "marketing" : null;
}
