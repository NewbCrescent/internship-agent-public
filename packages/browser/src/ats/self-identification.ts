import type { BrowserField, SelfIdentificationAnswers, SelfIdentificationKey } from "@internship-agent/domain";

/**
 * Voluntary self-identification (US EEO, the OFCCP veteran form, CC-305
 * disability) filled from the candidate's explicitly saved answers. Pure and
 * deterministic, with three gates, each failing safe (null → the field pauses):
 *
 * 1. The field is an EEO-shaped select or radio group that offers a decline
 *    option ("I don't wish to answer"), which is what makes it voluntary. A
 *    gender, race or ethnicity, or Hispanic/Latino list whose label is at most
 *    100 characters needs none (Track 82: Lever's U.S. EEO survey, INL's
 *    "Sex", Workday's "Please indicate if you are Hispanic or Latino"). A
 *    checkbox group counts only when its label says "mark all that apply"
 *    (Greenhouse's lists) or is Workday's "Please select the race/ethnicity
 *    which most accurately describes how you identify yourself." (Track 95:
 *    danaher.wd1 and littelfuse.wd1 draw it as one checkbox per option);
 *    free-text EEO fields and other checkbox groups (Workday's CC-305
 *    checkboxes) are never filled.
 * 2. The label names exactly one category (gender; Hispanic/Latino yes/no;
 *    race or ethnicity; veteran; disability; sexual orientation; transgender
 *    identity, 2026-11-24; LGBTQ+ membership, Track 82) and is not a pronoun,
 *    sex-assigned-at-birth, accommodation or open prompt. The "How would you
 *    describe your …" lead-in of standard EEO lists ("mark all that apply")
 *    is not an open prompt. (Track 82, rounds 2–3) The label must also be an
 *    identity question (isIdentityQuestion): the question it asks, without its
 *    list hints, is in full one of the anchored IDENTITY_SHAPES (a bare
 *    category such as "Gender" or "Veteran Status", "What is your …", "Are you
 *    <a member of the category>", "Do you have a disability?", and a few
 *    standard EEO wordings). Any other wording (a group, an advocate, an
 *    affiliation, customers, skills, a noun after the category, a parenthetical
 *    that is not a list hint) is not, so the field pauses. Round 2's word list
 *    is gone. (Track 90) Oracle's "Veteran Self-Identification Status" is a bare
 *    category, and Greenhouse's long "Do you have a disability or chronic
 *    condition (…) that substantially limits …" question is a shape word for word.
 *    (Track 134) More held wordings are shapes: Riot's "Please indicate the option that best describes your race or ethnic
 *    identity", Samsara's "How do you identify? (gender identity)", Amplify's "In accordance with applicable state law, we
 *    invite all applicants to voluntarily self-identify their gender …", CarGurus' "I have a disability (physical or
 *    non-physical)", Samsara's long disability question, Greenhouse's "Are you a veteran or active member of the United
 *    States Armed Forces?", and the LGBTQ+ community question led by "Do you identify as" or "I consider myself"; a
 *    leading "If you are based in the US," is dropped, and a "Category: <shape>" label (Tanium) is a shape. Workday's
 *    "Race/Ethnicity?" checkbox group is a list, and a bare "Veteran Status" list whose options each name a veteran status
 *    is voluntary without a decline option (Samsung).
 *    (Track 188) "Please confirm your veteran status" (NCR Voyix's Workday) is a "please <verb> your <category>" shape, and a saved protected veteran answer takes OFCCP's short "I identify as one or more of the classifications listed."
 *    (Track 215) A "Voluntary Self-Identification:" section prefix, a "(select one)" hint, "(A definition of each ethnic group is provided above.)", the OMB definition after "Are you Hispanic or Latino", OFCCP's classification list after NVIDIA's "Do you identify as one of the following protected veterans", Workable's equal-opportunity preamble before a bare category, and a spaced slash ("race / ethnic group") are not part of the question; Workday's "Please select your <category> which most accurately describes how you identify yourself.", Lockheed's "the ethnic group with which you identify", and Waymo's "Please indicate if you are a veteran or active member …" are shapes; the whole question text (fullLabel) is read; Workable's "SVGs not supported by this browser." option prefix is dropped; Workable's "Individual with a Disability:" definition over Yes/No disability statements is the disability question; and Boston Scientific's veteran options are read without their service note only when the saved answers make the note true.
 *    (Track 233) Pinpoint's "(click link above for full description of classifications)" after "Veteran Status" (IDT) is a list hint, not part of the question.
 * 3. Exactly one offered option matches the saved answer; two matches are
 *    ambiguous and none is no answer.
 * 4. The candidate's race-only rule (2026-11-26): on a race-only question (the
 *    label names race or racial and no ethnicity, Hispanic, or Latino wording)
 *    where no offered option matches the saved race or ethnicity answer and the
 *    list offers exactly one decline option, that decline option is chosen.
 * 5. (Track 134) A military service question (a "serve"/"active member" label, or "veteran or active …", "currently
 *    serving", "have served" options) is settled by the saved U.S. military service answer (eeo_military_service) together
 *    with the saved veteran answer (serviceVerdict); with no military service answer saved, only a saved veteran answer
 *    settles it.
 *
 * The saved values never leave this module except as the chosen option text.
 */
export type SelfIdentificationCategory = "gender" | "hispanic" | "race" | "veteran" | "disability" | "orientation" | "transgender" | "lgbtq";

const KEY: Record<SelfIdentificationCategory, SelfIdentificationKey> = {
  gender: "eeo_gender",
  hispanic: "eeo_race_ethnicity",
  race: "eeo_race_ethnicity",
  veteran: "eeo_veteran_status",
  disability: "eeo_disability_status",
  orientation: "eeo_sexual_orientation",
  transgender: "eeo_transgender",
  // An LGBTQ+ membership question is settled by the saved orientation and transgender answers together (lgbtqVerdict).
  lgbtq: "eeo_sexual_orientation"
};

// A voluntary self-identification question always lets the candidate decline.
// (Track 134) Workday's "No Response (United States of America)" (Samsung) is a decline option.
const DECLINE = /\bdecline[sd]?\b|\b(?:do not|don't|does not) (?:wish|want|care) to\b|\bprefer not\b|\bchoose not\b|\brather not\b|\bnot to (?:answer|disclose|say|self[- ]?identify)\b|\bno answer\b|\bno response\b|\bundisclosed\b/;
// Questions that mention a category but are not the self-identification itself.
const NOT_SELF_ID = /\b(?:pronouns?|assigned at birth|accommodat\w*|why|describe|explain|tell us)\b/;
// A checkbox group is a self-identification list only when it says so (Greenhouse's "mark all that apply"). No leading
// word boundary: Lever concatenates its hint onto the question ("I identify my ethnicity asSelect all that apply", Track 82).
const ALL_THAT_APPLY = /(?:mark|select|check|choose) all that apply\b/;
// Lists that are voluntary without a decline option (Track 82): Lever's U.S. EEO survey (Hermeus), INL's "Sex", Schonfeld's
// "Please identify your race", Workday's "Please indicate if you are Hispanic or Latino". The answer to these is never
// conditional; veteran, disability, orientation, transgender, and LGBTQ+ lists still need a decline option.
const NO_DECLINE_CATEGORIES: ReadonlySet<SelfIdentificationCategory> = new Set(["gender", "race", "hispanic"]);
// An LGBTQ+ membership question (CarGurus' "LGBTQIA+ identity", Toyota Research's "Lesbian, Gay, Bisexual and/or Transgender ...").
const LGBTQ = /\blgbt\w*|\blesbian,? gay,? (?:and\/or |and |or )?bisexual\b/;
// A race question on its own (2026-11-26): it names race and no ethnicity; Hispanic or Latino is an ethnicity.
const RACE_ONLY = /\b(?:race|racial)\b/;
const ETHNICITY_WORDING = /\b(?:ethnic\w*|hispanic|latin\w*)/;

/**
 * Why an option other than the saved answer's own was chosen: the candidate's race-only rule (2026-11-26), a veteran
 * classification left empty (Track 82), or Oracle's single "I am Hispanic or Latino." box checked or left empty (Track 90).
 */
export type SelfIdentificationRule = "race_only_decline" | "veteran_classification_empty" | "hispanic_checkbox_checked" | "hispanic_checkbox_empty";

/** The decision reason for the race-only rule; it never names the saved answer. */
export const RACE_ONLY_DECLINE_REASON = "Answered a race-only self-identification question with its decline option (the candidate's rule, 2026-11-26).";

// (Track 215) Workable's radio labels start with an icon's fallback text (Geoprobe <run id>): not part of the option.
const SVG_FALLBACK = /^\s*svgs not supported by this browser\.\s*/;
function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .replace(SVG_FALLBACK, "")
    .replace(/[‘’`]/g, "'")
    .replace(/&/g, " and ")
    .replace(/\*+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:;,!?]+$/, "");
}

// A list hint a form puts in parentheses at the end of a label; any other parenthetical stays part of the question.
// (Track 233) Pinpoint's equality-monitoring "Veteran Status (click link above for full description of classifications)" (IDT)
// points to the OFCCP definitions above the form, as "(A definition of each group is provided above.)" does.
const HINT_PARENTHETICAL = /\s*\((?:(?:please )?(?:mark|select|check|choose) (?:all|one) that appl(?:y|ies)|(?:please )?(?:select|choose) one|optional|voluntary|required|a definition of each (?:ethnic |racial )?group is provided above\.?|(?:please )?(?:click|see) (?:the )?link above for (?:a |the )?(?:full |complete )?descriptions? of (?:the |each )?classifications\.?)\)\s*$/;
// (Track 215) A form's section name before the question (iCapital's Greenhouse "Voluntary Self-Identification: What is your Gender?").
const SELF_ID_PREFIX = /^(?:voluntary )?self[- ]identification: /;
// (Track 215) The federal (OMB) definition a form appends to "Are you Hispanic or Latino" (KLA's Workday), word for word.
const OMB_HISPANIC_DEFINITION = /\s*(?:-|–|—|:)\s*a person of cuban, mexican, puerto rican, south or central american,? or other spanish culture or origin,? regardless of race$/;
// (Track 215) OFCCP's four protected veteran classifications in parentheses after the question (NVIDIA's Workday): they name
// "disabled" and "active duty" but ask neither a disability nor a service question.
const OFCCP_CLASSIFICATION_LIST = /\s*\(disabled veteran, recently separated veteran, active duty wartime or campaign badge veteran,? (?:and |or )?armed forces service medal veteran\)$/;
// (Track 215) Workable's equal-opportunity preamble before a bare category heading (Geoprobe's "… Race / Ethnicity"), kept only
// in the field's fullLabel: everything to its last sentence end goes, so what is left must still be an identity shape in full.
const EEO_PREAMBLE = /^to help us comply with federal equal opportunity record ?keeping\b.*[.!?]["”']?\s+(?=\S)/;

/**
 * (Track 82, round 3) The question a label asks, without its list hints: a trailing hint parenthetical
 * (HINT_PARENTHETICAL: "(mark all that apply)", "(A definition of each group is provided above.)", "(optional)"), a
 * trailing "please select all that apply" hint (Lever glues it on: "asSelect all that apply"), and trailing punctuation.
 * Any other parenthetical ("(veteran-owned business)") stays, so the label is not an identity shape.
 */
function identityQuestionText(label: string): string {
  let text = normalize(label).replace(/\s*\/\s*/g, "/").replace(EEO_PREAMBLE, "").replace(SELF_ID_PREFIX, "");
  for (let i = 0; i < 4; i += 1) {
    const before = text;
    text = text
      .replace(HINT_PARENTHETICAL, "")
      .replace(OMB_HISPANIC_DEFINITION, "")
      .replace(OFCCP_CLASSIFICATION_LIST, "")
      .replace(/[.?!:;,\s]*(?:please )?(?:mark|select|check|choose) all that apply$/, "")
      .replace(/[.?!:;,\s]+$/, "")
      .trim();
    if (text === before) break;
  }
  return text;
}

// A category as an EEO question names it.
const CAT = String.raw`(?:gender(?: identity)?|sex|race|racial (?:background|category|identity)|race(?: or |\/)ethnicity|ethnicity(?: or |\/)race|race(?: or |\/)ethnic (?:identity|background|origin|category|group)|racial\/ethnic (?:background|identity|category)|ethnicity(?:\(ies\))?|ethnic (?:background|identity|origin)|hispanic(?:\/latin[oaxe]| or latino(?:\/a)?| or latinx)?|latino\/a|(?:protected )?veteran status|veteran self-identification(?: status)?|veteran|disability(?: status)?|sexual orientation|sexuality|transgender(?: identity| status)?|lgbt[a-z]*\+?(?: identity| status)?)`;
// A member of a category, as "are you …", "do you identify as …", "please indicate if you are …" name it.
const MEMBER = String.raw`(?:(?:a |an )?(?:protected )?veteran|transgender|lgbt[a-z]*\+?|hispanic(?:\/latin[oaxe]| or latino(?:\/a)?| or latinx)?|latino|latina|latinx|latine|non-?binary|(?:a )?person with a disability|disabled|of hispanic(?:,| or)? (?:latino|latinx|latine)(?:,? or spanish)? origin|of hispanic(?: or latino)? origin)`;
// Workday's veteran and ethnicity lists: "Please select the race/ethnicity which most accurately describes how you identify yourself."
const WORKDAY_DESCRIBES_SHAPE = new RegExp(`^(?:please )?(?:select|choose) (?:the|your) ${CAT} (?:which|that) (?:most accurately |best )?describes? (?:your status|you|yourself|how you identify(?: yourself)?)$`);
// A bare category: "Gender", "Veteran Status", "LGBTQIA+ identity".
const BARE_CATEGORY_SHAPE = new RegExp(`^(?:your )?${CAT}$`);
const IDENTITY_SHAPES: readonly RegExp[] = [
  BARE_CATEGORY_SHAPE,
  new RegExp(`^(?:what is|what's) your ${CAT}$`), // "What is your gender?"
  new RegExp(`^(?:please )?(?:select|indicate|identify|choose|specify|enter|confirm) your ${CAT}$`), // "Please identify your race", "Please select your Protected Veteran Status.", (Track 188) NCR Voyix's Workday "Please confirm your veteran status:"
  new RegExp(`^how (?:would|do) you (?:best )?(?:describe|identify) your ${CAT}$`), // "How would you describe your gender identity?", "How do you identify your sexual orientation?"
  // "What gender do you identify as?"; (Track 134) Tinder's "What gender do you most closely identify as?", Tanium's "… most closely identify with?"
  new RegExp(`^what ${CAT} do you (?:most closely |currently |best )?identify (?:as|with)$`),
  new RegExp(`^which ${CAT} (?:do you identify (?:as|with)|best describes you)$`), // "Which ethnicity(ies) do you identify with?"
  new RegExp(`^i identify my ${CAT} as$`), // "I identify my ethnicity as" (Lever, Ashby)
  new RegExp(`^(?:are you|do you identify as|do you consider yourself(?: to be)?) ${MEMBER}$`), // "Are you Hispanic/Latino?", "Are you a protected veteran?", "Do you identify as transgender?"
  // "Please indicate if you are Hispanic or Latino"; (Track 95) Workday (Toro): "Please check if you are Hispanic or Latino."
  new RegExp(`^please (?:indicate|check) (?:if|whether) you are ${MEMBER}$`),
  // (Track 95) Workday (Toro): "Which most closely describes your gender?"
  new RegExp(`^which (?:most closely|best|most accurately) describes your ${CAT}$`),
  /^do you have a disability(?: \(or (?:have )?(?:previously )?had one\))?$/, // "Do you have a disability?"
  // (Track 90) Greenhouse's long disability question (EQT, ParetoHealth, SharkNinja, Veeam), word for word
  /^do you have a disability or chronic condition \(physical, visual, auditory, cognitive, mental, emotional, or other\) that substantially limits one or more of your major life activities, including mobility, communication \(seeing, hearing, speaking\), and learning$/,
  // Workday veteran and ethnicity lists
  WORKDAY_DESCRIBES_SHAPE,
  // (Track 95) T-Mobile's Workday veteran question, word for word
  /^in addition to our obligations under section 4212, our company values all forms of military service\. please take the time to self-identify your veterans status with the following questions\. do you currently or have you ever served in the u\.s\. military$/,
  // Toyota Research; (Track 134) Robinhood and Tinder: "Do you identify as part of the LGBTQ(IA)+ community?", SeatGeek: "I consider myself a member of the LGBTQ+ community"
  /^(?:do you consider yourself (?:to be )?|do you identify as |i consider myself (?:to be )?)(?:a member of|part of) the (?:lesbian, gay, bisexual,? (?:and\/or |and |or )?transgender,? queer,? and questioning \(lgbtq\+?\)|lgbt[a-z]*(?:\([a-z]+\))?\+?) community$/,
  // (Track 134) Riot
  new RegExp(`^(?:please )?(?:indicate|select|choose) the (?:option|answer|category) that (?:best|most accurately|most closely) describes your ${CAT}$`),
  // (Track 134) Samsara: "How do you identify? (gender identity)"
  new RegExp(`^how do you (?:self[- ]?)?identify\\? \\(${CAT}\\)$`),
  // (Track 134) Amplify
  new RegExp(`^in accordance with applicable (?:state|federal|state and federal|federal and state) law,? we invite all applicants to voluntarily self-identify their ${CAT}(?: from the classifications below)?$`),
  // (Track 134) CarGurus
  /^i have a disability(?: \((?:physical or non-physical|physical or mental)\))?$/,
  // (Track 134) Samsara
  /^do you have a physical or mental disability, impairment,? or condition that substantially limits (?:a |one or more )?major life activit(?:y|ies)$/,
  // (Track 215) Lockheed Martin's Eightfold "Please indicate the ethnic group with which you identify." (<run id>)
  /^(?:please )?(?:indicate|select|choose|identify) the (?:ethnic|racial|race(?:\/| or )ethnic) group (?:with which you identify|you identify with)$/,
  // (Track 215) NVIDIA's Workday veteran question, its OFCCP classification list removed (OFCCP_CLASSIFICATION_LIST)
  /^do you identify as one (?:or more )?of the following protected veterans$/,
  // (Track 134) Greenhouse (EQT, ParetoHealth, SharkNinja, Veeam, Zipline); (Track 215) Waymo's "Please indicate if you are …"
  /^(?:are you|please indicate (?:if|whether) you are) a veteran or (?:an )?active(?: duty)? member of the (?:united states|u\.s\.?) (?:armed forces|military)$/
];

// (Track 134) Samsara's "If you are based in the US, what is your veteran status?": the condition is not part of the question.
const US_CONDITION = /^if you (?:are|live|reside) (?:based |located )?in the (?:us|u\.s\.?|united states)(?: of america)?,\s*/;
// (Track 134) Tanium's "Gender: What gender do you most closely identify with?": a category heading before the question.
const CATEGORY_PREFIX = new RegExp(`^${CAT}: (.+)$`);

/**
 * (Track 82, round 3) Whether a label is an identity question a protected answer may answer: the question it asks
 * (identityQuestionText) is, in full, one of IDENTITY_SHAPES — a bare category, "what is your …", "please select/identify/confirm
 * your …", "how would you describe/identify your …", "what/which … do you identify as/with", "I identify my … as",
 * "are you / do you identify as / do you consider yourself <a member of the category>", "please indicate/check if you are …",
 * "do you have a disability", Workday's "select the … which most accurately describes …", (Track 95) Workday's "which most
 * closely/best/most accurately describes your …" and T-Mobile's Section 4212 veteran question word for word, and the LGBTQ
 * community consider-yourself question. (Track 134) Also Riot's "indicate the option that best describes your …",
 * Samsara's "How do you identify? (…)", Amplify's state-law invitation, CarGurus' and Samsara's disability wordings,
 * Greenhouse's "veteran or active member of the United States Armed Forces", the LGBTQ+ community question led by "do you
 * identify as" or "I consider myself", a label with a leading "If you are based in the US," (US_CONDITION), and a
 * "Category: <shape>" label (CATEGORY_PREFIX). Any other wording — a group, advocate, affiliation, customers, skills, a noun
 * after the category, a non-hint parenthetical — is not, so the field pauses. Exported for tests.
 */
export function isIdentityQuestion(label: string): boolean {
  const text = identityQuestionText(label).replace(US_CONDITION, "");
  if (IDENTITY_SHAPES.some((shape) => shape.test(text))) return true;
  const prefixed = CATEGORY_PREFIX.exec(text);
  if (!prefixed) return false;
  const question = prefixed[1]!.replace(/[.?!:;,\s]+$/, "");
  return IDENTITY_SHAPES.some((shape) => shape.test(question));
}

// A combined option ("I am not a protected Veteran / I prefer not to answer") is answered by its first part.
const answerPart = (normalized: string) => normalized.split(" / ")[0]!.trim();

const yes = (option: string) => /^yes\b/.test(option);
const no = (option: string) => /^no\b/.test(option);
const isYesNo = (options: string[]) => options.some(yes) && options.some(no);

type Tier = (option: string) => boolean;

/** The one self-identification category a field asks about, or null when it is not a voluntary EEO select, radio, or "mark all that apply" group. */
const CC305_PROMPT = /^please (?:check|select|choose) one of the (?:boxes|options) below$/;

/** (Track 122) The federal CC-305 disability question (Workday's Self Identify step, littelfuse.wd1): "Please check one of the boxes below:" over its Yes/No disability answers; its label names no category. */
export function isCc305DisabilityQuestion(field: BrowserField): boolean {
  if (field.kind !== "checkbox" && field.kind !== "radio" && field.kind !== "select") return false;
  if (!CC305_PROMPT.test(normalize(field.label))) return false;
  const options = (field.options ?? []).map(normalize);
  return options.some((option) => /^yes,? i have (?:a disability|had a disability)\b/.test(option))
    && options.some((option) => /^no,? i (?:do not|don't) have a disability\b/.test(option));
}

// (Track 134) Workday's bare race group label (Samsung's "Race/Ethnicity?" checkbox group); other bare categories are not groups.
const RACE_GROUP_LABEL = /^(?:race|ethnicity|race(?: or |\/)ethnicity|ethnicity(?: or |\/)race|racial\/ethnic (?:background|identity|category)|race\/ethnic (?:background|identity|category))$/;
// A placeholder option ("Select One", "Please select", "--").
const PLACEHOLDER = /^(?:please )?(?:select|choose)(?: one| an option)?$|^-+$/;

/**
 * (Track 134) A bare "Veteran Status" list whose options (placeholders aside) each name a veteran status: OFCCP's form without
 * its decline line (Samsung's Workday select). A veteran list whose options do not all name veteran still needs a decline option.
 */
function veteranStatementList(label: string, answerable: string[], category: SelfIdentificationCategory): boolean {
  if (category !== "veteran" || normalize(label).length > 100 || !BARE_CATEGORY_SHAPE.test(identityQuestionText(label))) return false;
  const statements = answerable.filter((option) => !PLACEHOLDER.test(option));
  return statements.length >= 2 && statements.every((option) => /\bveterans?\b/.test(option));
}

// (Track 215) The whole question text a field kept (fullLabel past the 300-character label), as questionTextOf reads it.
const questionText = (field: BrowserField) => field.fullLabel ?? field.label;
// (Track 215) Workable's disability question is the Minnesota and federal definition alone (Geoprobe <run id>), over Yes/No
// disability statements and a decline option; like CC-305 (isCc305DisabilityQuestion), the label names no question.
const DISABILITY_DEFINITION_LABEL = /^individual with a disability: any person who has a physical, sensory,? or mental impairment\b/;
function isDisabilityDefinitionQuestion(field: BrowserField): boolean {
  if (field.kind !== "radio" && field.kind !== "select") return false;
  if (!DISABILITY_DEFINITION_LABEL.test(normalize(questionText(field)))) return false;
  const options = (field.options ?? []).map(normalize);
  return options.some((o) => /^yes,? i have a disability\b/.test(o)) && options.some((o) => /^no,? i (?:do not|don't) have a disability\b/.test(o)) && options.some((o) => DECLINE.test(o));
}
export function selfIdentificationCategory(field: BrowserField): SelfIdentificationCategory | null {
  if (isCc305DisabilityQuestion(field)) return "disability";
  if (isDisabilityDefinitionQuestion(field)) return "disability";
  // (Track 95) Workday's "Please select the race/ethnicity which most accurately describes how you identify yourself." is drawn
  // as one checkbox per option (danaher.wd1, littelfuse.wd1) and asks for the one option that describes the candidate.
  // (Track 134) So is Samsung's "Race/Ethnicity?" group (RACE_GROUP_LABEL).
  const listGroup =
    field.kind === "checkbox" &&
    (field.options?.length ?? 0) >= 2 &&
    (ALL_THAT_APPLY.test(normalize(questionText(field))) ||
      WORKDAY_DESCRIBES_SHAPE.test(identityQuestionText(questionText(field))) ||
      RACE_GROUP_LABEL.test(identityQuestionText(questionText(field))));
  if (field.kind !== "select" && field.kind !== "radio" && !listGroup) return null;
  const options = (field.options ?? []).map(normalize).filter(Boolean);
  if (options.length < 2) return null;
  const declines = options.some((option) => DECLINE.test(option));
  // "How would you describe your gender identity?" is the standard EEO lead-in, not an open prompt.
  const label = normalize(questionText(field)).replace(EEO_PREAMBLE, "").replace(SELF_ID_PREFIX, "").replace(OFCCP_CLASSIFICATION_LIST, "").replace(/^how (?:would|do) you (?:best )?describe (?:your(?:self)?|you)\b\s*/, "");
  if (NOT_SELF_ID.test(label)) return null;
  if (!isIdentityQuestion(questionText(field))) return null;
  const answerable = options.filter((option) => !DECLINE.test(option));
  const categories: SelfIdentificationCategory[] = [];
  const lgbtq = LGBTQ.test(label);
  if (lgbtq) categories.push("lgbtq");
  if (/\b(?:gender|sex)\b/.test(label)) categories.push("gender");
  if (/\b(?:race|racial|ethnicity|ethnic|hispanic|latin[oaxe]|latino\/a)\b/.test(label)) {
    categories.push(/\b(?:hispanic|latin)/.test(label) && isYesNo(answerable) ? "hispanic" : "race");
  }
  if (/\bveterans?\b/.test(label)) categories.push("veteran");
  if (/\bdisabilit(?:y|ies)\b|\bdisabled\b/.test(label)) categories.push("disability");
  // An LGBTQ+ label names orientation and transgender identity as part of the one membership question.
  if (!lgbtq && /\bsexual orientation\b|\bsexuality\b/.test(label)) categories.push("orientation");
  if (!lgbtq && /\btransgender\b/.test(label)) categories.push("transgender");
  if (categories.length !== 1) return null;
  const category = categories[0]!;
  if (!declines && !(NO_DECLINE_CATEGORIES.has(category) && label.replace(OMB_HISPANIC_DEFINITION, "").length <= 100) && !veteranStatementList(questionText(field), answerable, category)) return null;
  return category;
}

function tiersFor(category: SelfIdentificationCategory, value: string, label: string): Tier[] | null {
  switch (category) {
    case "gender":
      // (Track 95) Workday (Toro) offers sentences: "I identify as female", "I identify as male", "I identify as non-binary".
      if (value === "male") return [(o) => ["male", "man", "m"].includes(o) || /^i (?:identify as|am) (?:a )?(?:male|man)$/.test(o)];
      if (value === "female") return [(o) => ["female", "woman", "f"].includes(o) || /^i (?:identify as|am) (?:a )?(?:female|woman)$/.test(o)];
      if (value === "non_binary") return [(o) => /^(?:i (?:identify as|am) (?:a )?)?non[- ]?binary\b/.test(o) && !/\bnot\b/.test(o)];
      return null;
    case "hispanic":
      // EEO-1 records Hispanic or Latino ahead of race, so any other saved category answers No.
      if (value === "hispanic_or_latino") return [yes];
      return RACE_VALUES.has(value) ? [no] : null;
    case "race":
      switch (value) {
        case "hispanic_or_latino":
          return [(o) => /\b(?:hispanic|latin[oaxe]|latino\/a)\b/.test(o) && !/\bnot\b|\bnon[- ]?hispanic\b/.test(o)];
        case "white":
          return [(o) => /^white\b/.test(o)];
        case "black_or_african_american":
          return [(o) => /^(?:black|african american)\b/.test(o)];
        case "asian":
          return [(o) => /^asian\b/.test(o)];
        case "american_indian_or_alaska_native":
          return [(o) => /^(?:american indian|alaskan? native|native american)\b/.test(o)];
        case "native_hawaiian_or_pacific_islander":
          return [(o) => /^(?:native hawaiian|pacific islander|hawaiian)\b/.test(o)];
        case "two_or_more_races":
          return [(o) => /^(?:two or more|2 or more|multiracial|multi-racial|multiple races|bi-?racial|mixed race)\b/.test(o)];
        default:
          return null;
      }
    case "veteran": {
      const protectedLabel = /\bprotected veteran\b/.test(label);
      // (Track 95) A question about serving now or ever (T-Mobile's "Do you currently or have you ever served in the U.S.
      // Military?") is not settled by "not a veteran"; (Track 134) such service questions are answered by serviceVerdict in
      // matchSelfIdentificationOption and never reach these tiers.
      if (value === "not_veteran") {
        return [
          (o) => /^(?:i am |i'm )?not a veteran$/.test(o),
          (o) => /^(?:i am |i'm )?not a protected veteran$/.test(o),
          (o) => /^no,? (?:i am |i'm )?not a (?:protected )?veteran$/.test(o),
          no
        ];
      }
      if (value === "veteran_not_protected") {
        return [
          (o) => /\bveteran\b.*\b(?:just|but) not a protected veteran\b/.test(o),
          (o) => /^(?:i am |i'm )?not a protected veteran$/.test(o),
          (o) => /^(?:i am |i'm )?a veteran\b/.test(o) && !/\bnot\b/.test(o),
          protectedLabel ? no : yes
        ];
      }
      if (value === "protected_veteran") {
        return [
          // (Track 188) OFCCP's short statement (NCR Voyix's Workday): "I identify as one or more of the classifications listed."
          (o) => (/^i identify as (?:one or more of the classifications of )?(?:a )?protected veteran/.test(o) || /^i identify as one or more of the classifications listed(?: above| below)?$/.test(o)) && !/\bnot\b/.test(o),
          (o) => /^(?:i am |i'm )?a protected veteran$/.test(o),
          (o) => /^(?:i am |i'm )?a veteran\b/.test(o) && !/\bnot\b/.test(o),
          yes
        ];
      }
      return null;
    }
    case "disability":
      if (value === "no_disability") {
        return [
          (o) => /^no,? i (?:do not|don't) have a disability\b/.test(o),
          (o) => /^i (?:do not|don't) have a disability\b/.test(o),
          no
        ];
      }
      if (value === "has_disability") {
        return [
          (o) => /^yes,? i have (?:a disability|had a disability)\b/.test(o),
          (o) => /^i have a disability\b/.test(o),
          yes
        ];
      }
      return null;
    case "orientation": {
      const word = ORIENTATION_WORDS[value];
      if (!word) return null;
      return [(o) => o === value || (value === "heterosexual" && o === "straight"), (o) => word.test(o) && !/\bnot\b/.test(o)];
    }
    case "transgender":
      if (value === "transgender") return [yes, (o) => /^(?:i am |i'm |i identify as )?(?:a )?transgender\b/.test(o) && !/\bnot\b/.test(o)];
      if (value === "not_transgender") {
        return [no, (o) => /^(?:i am |i'm )?not transgender\b|^(?:i am |i'm )?cisgender\b|^i (?:do not|don't) identify as (?:a )?transgender\b/.test(o)];
      }
      return null;
    case "lgbtq":
      // Answered from lgbtqVerdict in matchSelfIdentificationOption, never from one saved value.
      return null;
  }
}

const LGBTQ_ORIENTATIONS = new Set(["gay", "lesbian", "bisexual", "pansexual", "queer"]);

/**
 * (Track 82) Whether the saved orientation and transgender answers settle an LGBTQ+ membership question: Yes when either
 * names an LGBTQ+ identity, No only when the orientation is heterosexual and the candidate is not transgender; otherwise
 * (asexual, one answer missing) null.
 */
function lgbtqVerdict(answers: SelfIdentificationAnswers): { member: boolean; key: SelfIdentificationKey } | null {
  const orientation = answers.eeo_sexual_orientation;
  const transgender = answers.eeo_transgender;
  if (orientation && LGBTQ_ORIENTATIONS.has(orientation)) return { member: true, key: "eeo_sexual_orientation" };
  if (transgender === "transgender") return { member: true, key: "eeo_transgender" };
  if (orientation === "heterosexual" && transgender === "not_transgender") return { member: false, key: "eeo_sexual_orientation" };
  return null;
}

// (Track 134) A military service question: its label asks about serving (T-Mobile's "Do you currently or have you ever served
// in the U.S. Military?", Greenhouse's "veteran or active member of the United States Armed Forces"), or its options say
// "veteran or active military" (CarGurus), "currently serving", "have served", or "never served". Bare "active duty" does not
// count, so OFCCP's "Active Duty Wartime or Campaign Badge Veteran" classification is not a service option.
const SERVICE_LABEL = /\bserv(?:e|es|ed|ing)\b|\bactive (?:duty|military|member)\b/;
const SERVICE_OPTION = /\bveteran or (?:an )?active (?:military|member|duty)\b|\bcurrently serving\b|\bhave served\b|\bnever served\b/;
const VETERAN_VALUES = new Set(["protected_veteran", "veteran_not_protected"]);

/**
 * (Track 134) Whether the saved military service and veteran answers settle a military service question: a member (serving
 * now or a veteran) or not (never served). Served before but not now answers only a "currently or ever served" question
 * (everServed) unless the saved veteran answer is a veteran; never served with a saved veteran answer is a contradiction;
 * with no military service answer saved, only a saved veteran answer settles it (a saved "not a veteran" does not say the
 * candidate never served in the reserves or National Guard, or is not serving now).
 */
function serviceVerdict(answers: SelfIdentificationAnswers, everServed: boolean): { member: boolean; key: SelfIdentificationKey } | null {
  const service = answers.eeo_military_service;
  const isVeteran = VETERAN_VALUES.has(answers.eeo_veteran_status ?? "");
  if (service === "never_served") return isVeteran ? null : { member: false, key: "eeo_military_service" };
  if (service === "serving_now") return { member: true, key: "eeo_military_service" };
  if (service === "served_before") return everServed || isVeteran ? { member: true, key: "eeo_military_service" } : null;
  return isVeteran ? { member: true, key: "eeo_veteran_status" } : null;
}

function serviceTiers(member: boolean): Tier[] {
  return member
    ? [yes, (o) => /^(?:i am |i'm )?(?:a )?veteran or (?:an )?active\b/.test(o) && !/\bnot\b/.test(o)]
    : [no, (o) => /^(?:i am |i'm )?not (?:a )?veteran or (?:an )?active\b/.test(o)];
}

function lgbtqTiers(member: boolean): Tier[] {
  return member
    ? [yes, (o) => /^(?:i am |i'm |i identify as |i consider myself )(?:a member of |part of )?(?:the )?(?:lgbt|lesbian,? gay)/.test(o) && !/\bnot\b/.test(o)]
    : [no, (o) => /^(?:i (?:do not|don't) (?:identify as|consider myself)|i am not|i'm not)\b.*\blgbt/.test(o)];
}

const ORIENTATION_WORDS: Record<string, RegExp> = {
  heterosexual: /\b(?:heterosexual|straight)\b/,
  gay: /\bgay\b/,
  lesbian: /\blesbian\b/,
  bisexual: /\bbi-?sexual\b/,
  pansexual: /\bpan-?sexual\b/,
  asexual: /\ba-?sexual\b/,
  queer: /\bqueer\b/
};

const RACE_VALUES = new Set([
  "hispanic_or_latino",
  "white",
  "black_or_african_american",
  "asian",
  "american_indian_or_alaska_native",
  "native_hawaiian_or_pacific_islander",
  "two_or_more_races"
]);

/**
 * The offered option that the candidate's saved answer selects, or null when
 * the field is not a voluntary EEO question, no answer is saved, or not
 * exactly one option matches. On a race-only question with no matching option
 * and exactly one decline option, that option is chosen with
 * `rule: "race_only_decline"` (the candidate's rule, 2026-11-26).
 */
export function matchSelfIdentificationOption(
  field: BrowserField,
  answers: SelfIdentificationAnswers
): { key: SelfIdentificationKey; option: string; rule?: SelfIdentificationRule } | null {
  const category = selfIdentificationCategory(field);
  if (!category) return null;
  let key = KEY[category];
  let tiers: Tier[] | null;
  const options = (field.options ?? []).map((option) => answerPart(normalize(option)));
  if (category === "lgbtq") {
    const verdict = lgbtqVerdict(answers);
    if (!verdict) return null;
    key = verdict.key;
    tiers = lgbtqTiers(verdict.member);
  } else if (category === "veteran" && (SERVICE_LABEL.test(normalize(questionText(field)).replace(OFCCP_CLASSIFICATION_LIST, "")) || options.some((option) => SERVICE_OPTION.test(option)))) {
    // (Track 134) A military service question is answered from the saved military service and veteran answers together.
    const everServed = /\bever served\b/.test(normalize(questionText(field))) || options.some((option) => /\bhave served\b|\bnever served\b/.test(option));
    const verdict = serviceVerdict(answers, everServed);
    if (!verdict) return null;
    key = verdict.key;
    tiers = serviceTiers(verdict.member);
  } else {
    const value = answers[key];
    if (!value) return null;
    tiers = tiersFor(category, value, normalize(questionText(field)));
  }
  if (!tiers) return null;
  const candidates = (field.options ?? [])
    .map((option) => ({ option, normalized: category === "veteran" ? veteranServiceNote(answerPart(normalize(option)), answers) : answerPart(normalize(option)) }))
    .filter(({ normalized }) => normalized && !DECLINE.test(normalized));
  for (const tier of tiers) {
    const hits = candidates.filter(({ normalized }) => tier(normalized));
    if (hits.length === 1) return { key, option: hits[0]!.option };
    if (hits.length > 1) return null;
  }
  // No offered option matches (one match returned above, several are ambiguous). The candidate's
  // rule (2026-11-26): a race-only list (not a combined race-or-ethnicity or Hispanic/Latino
  // question) takes its one decline option.
  const label = normalize(questionText(field));
  if (category === "race" && RACE_ONLY.test(label) && !ETHNICITY_WORDING.test(label)) {
    const declines = (field.options ?? []).filter((option) => DECLINE.test(normalize(option)));
    if (declines.length === 1) return { key, option: declines[0]!, rule: "race_only_decline" };
  }
  return null;
}

// (Track 215) Boston Scientific's Eightfold veteran options carry a note on military service: "I am not a Veteran (I did not serve in
// the Military)" and "I am not a Protected Veteran (I served in the Military but do not fall into any Veteran category listed
// above)". An option is read without its note only when the saved answers make the note true (never served saved; a veteran,
// not protected, saved and never served not saved); otherwise it keeps the note and matches no anchored tier, so the question stays held.
const NOT_SERVED_NOTE = /^(.+?)\s*\(i (?:did not|have not|never) serve[d]? in the (?:u\.s\. )?military\)$/;
const SERVED_NOTE = /^(.+?)\s*\(i served in the (?:u\.s\. )?military but do not fall into any (?:of the )?veteran categor(?:y|ies)(?: listed(?: above)?)?\)$/;
function veteranServiceNote(option: string, answers: SelfIdentificationAnswers): string {
  const notServed = NOT_SERVED_NOTE.exec(option);
  if (notServed) return answers.eeo_military_service === "never_served" ? notServed[1]! : option;
  const served = SERVED_NOTE.exec(option);
  if (served) return answers.eeo_veteran_status === "veteran_not_protected" && answers.eeo_military_service !== "never_served" ? served[1]! : option;
  return option;
}
// (Track 82, round 3) The exact labels of the OFCCP veteran classifications and the newly separated veteran's discharge date.
// (Track 90) INL's and Corvane's Oracle forms say "Active Duty Wartime or Campaign Badge Veterans", plural.
const VETERAN_CLASSIFICATION_LABEL = /^(?:disabled|recently separated|newly separated|armed forces service medal|active duty wartime(?: or campaign badge)?|campaign badge|protected) veterans?$/;
const DISCHARGE_DATE_LABEL = /^(?:newly|recently) separated veteran discharge date(?: (?:month|day|year))?$/;

/** The decision reason for a veteran classification left empty; it never names the saved answer. */
export const VETERAN_CLASSIFICATION_EMPTY_REASON = "Your saved voluntary self-identification answer leaves this veteran classification empty.";

/**
 * (Track 82) An optional single veteran-classification checkbox ("Disabled Veteran", "Recently Separated Veteran") or a
 * newly separated veteran's discharge date (month, day, year) that a saved "not a veteran" or "veteran, not protected"
 * answer leaves empty. The label must be exactly a classification (VETERAN_CLASSIFICATION_LABEL) or a discharge date
 * (DISCHARGE_DATE_LABEL), round 3. A required field, any other label, any other saved value, or no saved answer: false
 * (it pauses).
 */
export function veteranClassificationLeftEmpty(field: BrowserField, answers: SelfIdentificationAnswers): boolean {
  if (field.required) return false;
  const label = identityQuestionText(field.label);
  const value = answers.eeo_veteran_status;
  if (value !== "not_veteran" && value !== "veteran_not_protected") return false;
  if (field.kind === "checkbox" && (field.options?.length ?? 0) < 2) return VETERAN_CLASSIFICATION_LABEL.test(label);
  return DISCHARGE_DATE_LABEL.test(label) && (field.kind === "text" || field.kind === "select" || field.kind === "date");
}

// (Track 90) Oracle's Ethnicity box under its "Diversity Information" heading (INL, Corvane), exactly; (Track 134) Sundt's
// box under its "Ethnicity" heading reads just "Hispanic or Latino".
const HISPANIC_CHECKBOX_LABEL = /^(?:i am )?hispanic or latino$/;

/** The decision reason for Oracle's Hispanic or Latino box, checked or left empty; it never names the saved answer. */
export const HISPANIC_CHECKBOX_REASON = "Your saved voluntary self-identification answer settles this checkbox.";

/**
 * (Track 90) Oracle's single "I am Hispanic or Latino." checkbox: checked for a saved Hispanic or Latino answer, and,
 * when optional, left empty for any other saved race or ethnicity answer (EEO-1 records Hispanic or Latino ahead of race,
 * as the Hispanic yes-no list does). The label must be exactly that sentence, or (Track 134) "Hispanic or Latino"; a checkbox group, any other label, no
 * saved answer, or a required box the answer leaves empty: null (it pauses).
 */
export function hispanicCheckboxChoice(field: BrowserField, answers: SelfIdentificationAnswers): "check" | "empty" | null {
  if (field.kind !== "checkbox" || (field.options?.length ?? 0) >= 2) return null;
  if (!HISPANIC_CHECKBOX_LABEL.test(identityQuestionText(field.label))) return null;
  const value = answers.eeo_race_ethnicity;
  if (value === "hispanic_or_latino") return "check";
  if (value && RACE_VALUES.has(value) && !field.required) return "empty";
  return null;
}
