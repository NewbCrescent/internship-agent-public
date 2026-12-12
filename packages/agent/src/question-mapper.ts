import { isHearAboutQuestion, isOwnPronounsQuestion, mentionsPronouns } from "@internship-agent/browser";
import { aiConsentTopic, anyEmployerAuthorizationQuestion, fullDurationQuestion, postingGraduationWindowQuestion, plainWorkAuthorizationWording, employerRelationshipQuestion, outsideActivitiesQuestion, termStandingQuestion, isHighestEducationCompletedQuestion, isPriorInternshipCountQuestion, isStandardizedTestTypeQuestion, mentionsCompany, priorInternshipThreshold, statedDateRange, statedLengthDays, mentionsCompanyLead, mentionsSiteTenant, normalizeCompanyName, relocationQuestionParts, type CandidateFactKey, type FactScope, type QuestionContext, type QuestionMapping } from "@internship-agent/domain";
import { mentionsSiteTenantAbbreviation } from "@internship-agent/domain";
import { anyEmployerPostingCountryQuestion } from "@internship-agent/domain";
import { educationCompletionQuestion } from "@internship-agent/domain";
import { readPlace, readWellKnownCity } from "@internship-agent/jobs";

import { mapStandardQuestion, namesClearanceWords, questionAfterRequirement } from "./standard-question-mapper";
import { withProofAndConditionHolds } from "./proof-and-condition-holds";
import { track214WorkAuthorizationReading } from "./work-authorization-wordings";

export interface SemanticQuestionMapper {
  map(question: string, context?: QuestionContext): Promise<QuestionMapping>;
}

const protectedPattern = /\b(race|ethnicity|ethnic|gender|sex|sexual orientation|transgender|disability|disabled|veteran|religion|marital status)\b/i;
const attestationPattern = /\b(certify|attest|under penalty|declare that|signature confirms|information (?:is|provided is) true)\b/i;
const END_DATE = /\blatest\s+(?:possible\s+)?(?:end|finish|available)\b|\bavailable\s+until\b|\bavailability\s+end\b|\blast\s+day\s+of\s+(?:availability|the internship)\b|\b(?:end|finish)\s+date\b.{0,40}\b(?:internship|availability|available)\b|\b(?:internship|availability|available)\b.{0,40}\b(?:end|finish)\s+date\b|\bwhen\s+(?:can|could|would)\s+you\s+(?:end|finish)\b|\bwhen do you (?:plan|intend|expect) (?:on|to) (?:end|finish)(?:ing)?\b/i;
const PREVIOUS_EMPLOYMENT = /\b(?:(?:have|had)\s+you\s+(?:ever\s+)?(?:previously\s+|formerly\s+)?(?:been\s+)?(?:directly\s+)?(?:work(?:ed)?|employed|intern(?:ed)?)|(?:previously|formerly|ever|before)\s+(?:been\s+)?(?:directly\s+)?(?:work(?:ed)?|employed|intern(?:ed)?)|(?:current\s+or\s+)?former\s+(?:employee|intern|worker|contractor)|previous(?:ly)?\s+(?:employee|worker|intern)|did\s+you\s+(?:ever\s+|previously\s+)?(?:work(?:ed)?|intern(?:ed)?))\b/i;
// (Track 88) "Are you a returning team member?", "Are you a former associate?", "Are you a rehire?".
const RETURNING = /\bare you an? (?:returning|former|past) (?:team member|employee|associate|intern|worker)\b|\bare you an? (?:rehire|re-hire|boomerang)\b/;
// (Track 88) Current employment: "Are you currently an active Fixture employee?", "Are you currently an employee of this company?".
const CURRENT_EMPLOYEE = /\bare you (?:a |an )?(?:currently|presently|now) (?:a |an )?(?:active |current )?(?:[\w.&'’-]+ ){0,3}?(?:employee|team member|associate)s?\b|\bare you (?:currently|presently|now) (?:employed|working) (?:by|with|at|for)\b|\bare you an? (?:active|current) (?:[\w.&'’-]+ ){0,3}?(?:employee|team member|associate)s?\b/;
// (Track 165) "Are you currently employed?" and "Are you currently employed? If yes, may we speak to your present employer?": current
// employment anywhere, built from the saved complete work history. A follow-up ("If yes, …") makes it narrower: only a No answers it.
// Employment by a named organization, a client, full or part time, or a time window is another question.
const CURRENTLY_EMPLOYED = /^are you (?:currently|presently|now) employed\s*\??\s*(if (?:yes|so)\b[^?]*\?)?\s*\*?$/;
// (Track 95) A relocation question that asks which places ("What locations are you open to relocating to?"), not whether, also
// inside the planner's pause wrapper (`How should "…" be answered?`), which is what answering the pause maps.
const WHICH_PLACES = /^(?:how should ")?(?:(?:what|which)\b[^?]{0,40}\b(?:locations?|cit(?:y|ies)|places?|states?|regions?|areas?|offices?|sites?|countr(?:y|ies))\b|where\b)/i;
// (Track 88) Employment by the company's clients, partners, or competitors is not the candidate's own previous employment.
const NOT_OWN_EMPLOYMENT = /\b(?:clients?|customers?|partners?|competitors?|vendors?|suppliers?)\b/;
// (Track 88) A returning wording that also names an organization (original case: "employed by FXBank Fixtureville",
// "a FIXTUREGROUP employee") may mean another company; it stays with the candidate.
const OTHER_ORGANIZATION = [
  /\b(?:(?:employed|employee)\s+(?:directly\s+)?(?:by|with|at|of)|(?:work(?:ed)?|intern(?:ed)?)\s+(?:directly\s+)?(?:for|at))\s+(?:any\s+(?:of\s+)?)?(?:the\s+)?(?!(?:U\.?S\.?A?\.?|US|USA|United States|State|States|Federal|Government|Department|DoD|Military|Armed|Agency)(?![A-Za-z]))[A-Z0-9][\w.&'’-]*/,
  /\b(?:an?|any)\s+(?:active\s+|current\s+|former\s+)?(?!(?:U\.?S\.?A?\.?|US|Federal|State|Government)(?![A-Za-z]))[A-Z][A-Za-z0-9.&'’-]*\s+(?:employee|team member|associate)s?\b/
];
const COURSEWORK = /\b(?:relevant|related|completed|applicable)\s+(?:course\s*work|courses|classes)\b|\bcourse\s*work\b|\b(?:courses|classes)\s+(?:that\s+)?(?:you(?:'ve|\s+have)?\s+)?(?:taken|completed)\b|\b(?:which|what|list(?:\s+any)?)\s+(?:relevant\s+)?(?:courses|classes)\b/i;
// Grades, GPA, transcripts, credit counts, amounts ("what amount", "how many"), courses tutored or taught (Track 203), and non-academic courses are never answered with the course list.
const NOT_COURSEWORK = /\b(?:gpa|grade|grades|graded|grading|grade\s+point|marks?|scores?|transcripts?|credits?|units|honou?rs|online|certifications?|certificates?|bootcamps?|training|amount|how many|tutor\w*|ta['’]?d|teaching assistan\w*|taught|teach(?:ing)?)\b/i;
// (Track 203) relevant_coursework is the list of courses: a Yes/No question that only mentions coursework ("Have you used a backend language …? Experience
// through coursework … qualifies.") does not ask for it, unless it also asks to list or name courses ("… If so, please list the courses.").
const COURSE_LIST_REQUEST = /\b(?:list|name|which|what|specify|provide|share)\b/;
// (Track 203) A Yes/No question about having completed an amount of study ("Have you completed at least 2 years of undergraduate coursework?",
// "… four semesters of college?", "… at least 60 credit hours?"). It is never the course list, and no saved fact settles it: time since the start of
// study is not completed study (a leave, part-time terms), and too little time is not a No (transfer, AP, or dual-enrollment credit). Track 169's
// term-standing rule, earlier in map(), still answers "completed N years" when the posting states a summer term.
const STUDY_COUNT = String.raw`(?:\d{1,3}|one|two|three|four|five|six|seven|eight)\s*\+?\s*(?:or more\s+)?`;
const STUDY_AMOUNT = new RegExp([
  String.raw`\b${STUDY_COUNT}(?:full[- ]time\s+|full\s+|academic\s+)?(?:years?|semesters?|quarters?|terms?|units?)\s+(?:of|at|in)\s+(?:(?!experience\b|work\b|employment\b)[a-z'’-]+\s+){0,2}?(?:course\s*work|courses|classes|college|university|undergraduate|undergrad|study|studies|school(?:ing)?|education|degree|program|academics?)\b`,
  String.raw`\b${STUDY_COUNT}(?:college|university|undergraduate|academic)\s+(?:years?|semesters?|quarters?|terms?)\b`,
  String.raw`\b${STUDY_COUNT}(?:(?:college|university|undergraduate|academic|transferable|semester|quarter)\s+)?(?:credits?|credit[- ]hours?|semester[- ]hours?|quarter[- ]hours?)\b`
].join("|"));
// Study still ahead ("one semester of school remaining after the internship", "returning to school") is another question.
const STUDY_AHEAD = /\b(?:remaining|remain|left|return\w*|continu\w*|(?:after|following) (?:the|this|your) internship|post[- ]internship)\b/;
const STUDY_AMOUNT_HOLD = "(Track 203) The question asks whether you completed an amount of study (years, semesters, or credits); your saved course list does not answer it and no saved answer settles it, so answer it directly.";
// (Track 203) The question inside the planner's pause wrapper ('How should "…" be answered? AI review: …'), which is what answering a pause maps.
const PAUSE_WRAPPER = /^how should "(.+?)" be answered\?/;
// (Track 234) The AI pause review appends its note after the planner's pause wrapper ('How should "…" be answered? AI review: …',
// pause-review.ts). The note is model-written text about the question, never the question, so no rule ever reads it.
const PAUSE_REVIEW_NOTE = '" be answered? AI review: ';
const PAUSE_WRAPPER_END = '" be answered?';
/** (Track 234) The planner's pause question without the AI pause review's note; any other text is returned unchanged. */
export function withoutPauseReviewNote(question: string): string {
  if (!/^\s*how should "/i.test(question)) return question;
  const at = question.indexOf(PAUSE_REVIEW_NOTE);
  return at < 0 ? question : question.slice(0, at + PAUSE_WRAPPER_END.length);
}
// "Are you legally eligible for employment in the United States?" (Track 62) is work authorization; eligibility for work-study is not.
// (Track 141) "Are you legally entitled to work in the country the job is located in ?" (Member Solutions, Workday).
const ELIGIBLE_TO_WORK = /\b(?:legally )?eligible (?:to work|for (?:employment|work(?![- ]?study)))\b|\blegally (?:able|permitted) to work\b|\b(?:legally )?entitled to work\b/i;
// "Eligible to work" also opens government, export-control, and clearance questions, which only their own saved answers decide.
const NOT_WORK_AUTHORIZATION = /\b(?:government|federal|public sector|dod|department of defense|defen[cs]e|export\w*|itar|ear|citizen\w*|u\.?\s?s\.? (?:person|national)|clearances?|security|contracts?|contractors?|projects?)\b/i;
const AUTHORIZED_TO_WORK = /\b(?:legally )?authori[sz]ed to work\b|\bwork authori[sz]ation\b/i;
// (Track 141) "Do you have current authorization to work in the United States?" (Invitation Homes, Workday); read like ELIGIBLE_TO_WORK, only when NOT_WORK_AUTHORIZATION does not veto.
const AUTHORIZATION_TO_WORK = /\bauthori[sz]ation to work\b/i;
// (Track 201) Work authorization in a place ("eligible to work in the United States"), not eligibility to work on a project or contract, which NOT_WORK_AUTHORIZATION vetoes.
const WORK_IN_PLACE = /\b(?:eligible (?:to work|for (?:employment|work))|(?:able|permitted|entitled) to work|authori[sz]ation to work)\s+(?:in|within)\b/i;
// (Track 201) The clearance facts a question naming a clearance may read instead of a work-authorization fact.
const CLEARANCE_FACT_KEYS: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>(["holds_security_clearance", "security_clearance_eligible", "security_clearance_ever_held", "security_clearance_ever_denied_or_revoked"]);
// (Track 202) Citizenship or residence status: U.S. citizenship, permanent residence or a green card, a U.S. national, or a U.S. person.
const CITIZENSHIP_STATUS = /\bcitizen(?:s|ship)?\b|\bpermanent residen(?:t|ts|ce|cy)\b|\bgreen card\b|\bu\.?\s?s\.? (?:persons?|nationals?)\b/;
const CITIZENSHIP_STATUS_ALL = new RegExp(CITIZENSHIP_STATUS.source, "g");
// (Track 202) The short heading the collector puts in front of a question (a Greenhouse label over its description), as `anyEmployerAuthorizationQuestion` reads it.
const SHORT_HEADING = /^[^:?]{1,60}:\s+/;
// (Track 202) A Yes/No question about the candidate, at the start or after a sentence, heading, or list number.
const ASKS_YES_NO = /(?:^|[.?!:;)]\s*)(?:\d+[.)]\s*)?(?:are|is|do|does|did|have|has|had|can|could|will|would|should|were|was)\s+you\b/;
// (Track 202) The reviewed disjunction "Are you a U.S. citizen or otherwise authorized to work …" (question-mapper.test.ts): what lies between the citizenship words and the authorization wording.
const OR_OTHERWISE = /^\s*,?\s*or\s+(?:(?:are|be)\s+(?:you\s+)?)?(?:otherwise\s+|else\s+)?$/;
const CITIZENSHIP_AND_WORK_HOLD = "(Track 202) The question asks about U.S. citizenship or residence status and work authorization together; one saved answer does not settle both, so answer it directly.";
const CITIZENSHIP_AND_SPONSORSHIP_HOLD = "(Track 202) The question asks about U.S. citizenship or residence status and sponsorship together; a saved sponsorship answer is phrased the other way and does not settle citizenship, so answer it directly.";
const CITIZENSHIP_REFERS_BACK_HOLD = "(Track 202) The question refers back to a heading or requirement that names U.S. citizenship or residence status and work authorization or sponsorship together; answer it directly.";
// An export-control list that also asks for "work authorization" status (Muon Space, 2026-11-26) is the export-control question: the candidate's saved export-control status decides it, never work authorization.
const EXPORT_CONTROL = /\bexport[- ]?control\w*|\bitar\b|\bu\.?\s?s\.? persons?\b/i;
// Ashby's short-titled form: "Visa Support: Do you require any visa support to work in the U.S.?" (Track 22).
// Workday's "… require our company to file a petition or application for employment-based immigration status on your behalf"
// and "Will you need to be sponsored for a work visa …?" (Track 79).
// (Track 89) PTC: "… require, or will you in the future require, employment-based immigration sponsorship?"
// (Track 141) NVIDIA (Workday): "Will you require employer support to obtain or maintain authorization to work in that country? e.g. (work permit)".
// (Track 145) Worthington Enterprises (Oracle): "… be filing a petition or application for employment authorizations with USCIS that could require employer support?".
const SPONSORSHIP = /\b(?:require|need).{0,30}(?:sponsor|sponsorship|sponsored)\b|\bvisa sponsorship\b|\b(?:require|need)\b.{0,30}\bvisa support\b|\b(?:require|need)\b.{0,60}\b(?:file|submit)\b.{0,30}\bpetition\b|\b(?:require|need)\b.{0,60}\bimmigration sponsorship\b|\b(?:require|need)\b.{0,40}\b(?:employer|company|employment)[- ](?:support|assistance|help)\b.{0,60}\b(?:work (?:authori[sz]ation|permits?|visas?)|authori[sz]ation to work|visas?)\b|\b(?:petition|application)s?\b.{0,40}\b(?:employment|work) authori[sz]ations?\b.{0,60}\b(?:require|need)s?\b.{0,20}\b(?:employer|company)[- ](?:support|assistance|help)\b/i;
// Start-date questions in other words ("earliest date you can start", "when can you start", "timeline for starting",
// "When would you be available if an offer was accepted?" (micron.wd1, 2026-11-25), "When would you be available?");
// availability for an interview or to work a schedule ("to work weekends"), a full-time or after-graduation start, and
// a yes/no question ("Are you able to start …?") are not the internship start date.
const START_WORDING = /\b(?:earliest|soonest)\b.{0,40}\b(?:start|begin)\w*|\bwhen (?:can|could|would|will) you (?:be (?:able|available) to )?(?:start|begin)\b|\btimeline for (?:starting|beginning)\b|\bwhen (?:can|could|would|will) you be available\b(?:\s+(?:to (?:join|commence)\b|(?:if|after|once|upon) (?:an |the |you )?(?:accept\w* )?(?:an |the |our |this )?offer\b|for (?:employment|this (?:role|position|internship|job))\b)|\s*\?\s*\*?$)|\bwhen are you (?:able|available) to (?:start|begin|join)\b|\bon what date (?:would|could|can|will) you (?:be available|start|begin)\b/i;
const NOT_INTERNSHIP_START = /\bfull[- ]?time\b|\bafter (?:you )?graduat\w*|\bpost[- ]?graduat\w*/i;
// (Track 194) The month an internship starts ("Please select the month you will be able to start your internship.", SpaceX on Greenhouse, 2026-12-06).
const START_MONTH = /\b(?:the )?month (?:that )?you (?:will|would|can|could|are able to|are available to)(?: be (?:able|available) to)? (?:start|begin) (?:your |the |this )?internship\b|\b(?:what|which) month (?:can|could|would|will) you (?:start|begin) (?:your |the |this )?internship\b/i;
// Availability for a full-time role after graduation is not the internship start date (Track 83).
const NOT_FULL_TIME_START = /\bfull[- ]?time (?:offer|role|position|job|employment|opportunit\w*)\b|\bafter (?:you )?graduat\w*|\bupon graduation\b|\bpost[- ]?graduat\w*/i;
const YES_NO_LEAD = /^(?:are|is|do|does|did|have|has|had|can|could|will|would|should)\b/i;
// Relocation the candidate pays for is its own answer (willing_to_relocate_at_own_expense).
// A note that the employer pays nothing for the move makes it the own-expense question (Track 83).
const OWN_EXPENSE = /\b(?:at )?(?:my|your) own (?:expense|cost)\b|\bown expense\b|\bwithout (?:relocation )?(?:assistance|support|reimbursement)\b|\bself[- ]funded\b|\b(?:do|does|will|can) not (?:offer|provide|cover|include|pay for|reimburse)\b[^.?!]{0,40}?\b(?:relocation|relocating|housing|moving)\b|\b(?:no|without) (?:relocation|housing|moving) (?:assistance|support|stipends?|packages?|reimbursement|benefits?)\b|\b(?:relocation|housing) (?:assistance|support|stipends?|packages?|reimbursements?) (?:is|are|will) not\b|\brelocate on (?:my|your) own\b/i;
// Willingness to undergo a background check: never a criminal-history answer or a consent or authorization.
const BACKGROUND_CHECK = /\bbackground (?:check|screening|investigation)s?\b/i;
const WILLING_TO_UNDERGO = /\b(?:willing|prepared|open)\b[^?]{0,40}\b(?:undergo|submit to|complete|go through|participate in|take)\b|\bwould you (?:undergo|submit to|complete)\b/i;
const NOT_WILLINGNESS = /\bpass\w*|\bclear(?:ed)?\b|\bconvict\w*|\barrest\w*|\bfelon\w*|\bdrug\w*|\bcredit\b|\bfingerprint\w*|\bclearances?\b|\bresults?\b|\bconsent\w*|\bauthori[sz]\w*|\bagree\w*|\bpermit\b|\ballow\w*|\bdisclos\w*|\bexplain\b|\bdescribe\b/i;
// "Do you have the unrestricted right to work in the United States?" (Veeva on Lever, 2026-11-26): built from saved citizenship or export-control status, never from work authorization alone.
const UNRESTRICTED_WORK = /\bunrestricted\s+(?:right|authori[sz]ation|eligibility|permission)\s+to\s+work\b|\bunrestricted\s+(?:work|employment)\s+authori[sz]ation\b/i;
// "Are you a current student enrolled in a college/university program or have graduated within the past 12 months?" (OpenSesame, 2026-11-26).
// "Are you currently enrolled in a degree program at a registered college or university?" (TELUS Digital on Ashby, 2026-11-27).
// (Track 194) "Are you currently enrolled in a degree seeking program?" (RTX on Workday, 2026-12-06).
const CURRENT_STUDENT = /\bare you (?:a |an )?(?:current(?:ly)?|presently) (?:a |an )?(?:enrolled )?(?:college |university |undergraduate )?student\b|\bare you (?:currently|presently) enrolled (?:as a student )?(?:in|at) (?:a|an|any) (?:(?:degree|academic) program (?:at|in|with) (?:a|an|any) )?(?:registered |accredited )?(?:college|university|accredited)\b|\bare you (?:currently|presently) enrolled in (?:a|an|any) degree[- ]seeking (?:program|programme)\b/i;
// A level, major, country, schedule, or timing narrows the question beyond enrollment; it stays with the candidate.
const NOT_CURRENT_STUDENT = /\b(?:master'?s|ph\.?\s?d|doctoral|mba|graduate (?:student|program|degree|school)|law school|medical school|high school|bootcamp|part[- ]?time|major\w*|studying|degree in|pursuing|returning|remaining|graduating|semesters?|quarters?|international|f-?1|visa|united states|america\w*|canada|in-state|after the internship)\b|\bu\.s\./i;
// A student question naming one school ("… a current student at Fictional University?") is compared with the profile's school by the planner (Track 57), never answered from enrollment.
const NAMED_SCHOOL = /\b(?:at|from|of|attending|attend)\s+(?!(?:a|an|any|your|this|that|our)\b)(?:the\s+)?(?:[a-z0-9][\w.'&-]*\s+){0,6}?(?:university|college|institute|polytechnic)\b/i;
// "Are you 16 years or older?" (Lockheed Martin, 2026-11-25); inclusive wordings only ("over 16" and "older than 16" ask for more).
const AGE_16 = /\bat\s+least\s+(?:the\s+age\s+of\s+)?(?:16|sixteen)\b|\b(?:16|sixteen)\s*(?:\+|(?:years?(?:\s+of\s+age|\s+old)?\s+)?(?:or|and)\s+(?:older|over|above)\b)/i;
const EMPLOYER_REFERENCE = /\b(?:here|for us|with us|(?:this|our|the)\s+(?:company|organization|organisation|firm|employer))\b/i;
// (Track 79) Graduation wordings the date rule below misses: "When are you graduating?", "What semester are you on track
// to graduate?", "What is your anticipated graduation year?", "What year do you graduate?", "What is your expected date
// of graduation?", "Will you be graduating before September 2027?". (Track 89) "When do you graduate?", "What year are you
// expected to graduate?", "the year you anticipate graduating", "When do you expect to complete your current degree program?".
// (Track 238) "What is your year of graduation?".
const GRADUATION_WORDING = new RegExp([
  String.raw`\bwhen (?:are|will) you (?:be )?graduat(?:e|ing)\b`,
  String.raw`\bwhen (?:do|will) you (?:expect|plan|anticipate|intend) to graduate\b`,
  String.raw`\bwhen are you expected to graduate\b`,
  String.raw`\b(?:what|which) (?:semester|term|season|year|month) (?:are you on track to|do you (?:expect|plan|anticipate) to|will you) graduate\b`,
  String.raw`\bwhat year do you graduate\b`,
  String.raw`\b(?:anticipated|ancitipated|expected|projected|estimated|planned) graduation (?:year|season|semester|term|month)\b`,
  String.raw`\bgraduation (?:year|season|semester|term|month and year|month\/year)\b`,
  String.raw`\b(?:date|year|month and year|month\/year) of graduation\b`,
  String.raw`\bgraduat(?:e|ing) (?:before|after|by|prior to|no later than|no earlier than) (?:the )?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? |spring |summer |fall |autumn |winter )?20\d\d\b`,
  String.raw`\bgraduation date (?:is )?in 20\d\d or (?:later|after|earlier|before)\b`,
  String.raw`\bwhen do you graduate\b`,
  String.raw`\b(?:what|which) (?:semester|term|season|year|month) are you (?:expected|expecting|scheduled|projected|anticipated|planning) to graduate\b`,
  String.raw`\b(?:year|semester|term|month|date) (?:that )?you (?:anticipate|expect|plan on|plan to) (?:graduating|graduate)\b`,
  String.raw`\bwhen do you (?:expect|plan|anticipate|intend) to (?:complete|finish) your (?:current )?(?:degree|degree program|program|studies)\b`
].join("|"), "i");
// Only for labels that match through GRADUATION_WORDING: high school is the planner's, and a full-time, relocation, or
// offer question after graduating, or whether the candidate already graduated, is not the graduation date.
const GRADUATION_WORDING_NOT = /\bhigh school|secondary school|\bged\b|\bhave you graduated\b|\brecently graduated\b|\bgraduated within\b/i;
// (Track 236) A high-school, secondary-school, or GED graduation or completion date ("Please provide your high school graduation
// date.", "When did you graduate from high school?", "Secondary school completion date", "GED date", "Year of high school
// graduation") is never graduation_date, the college's date; only the high school's years are saved (profile columns the planner's
// school rule reads), so the question holds: its answer is never saved as a fact, and the AI review and span answering refuse it.
const HIGH_SCHOOL_NAMED = /\bhigh[\s-]?school\b|(?<!\bpost[\s-]?)\bsecondary[\s-]school\b|\bg\.?e\.?d\b/;
const HIGH_SCHOOL_GED = /\bg\.?e\.?d\b/;
const HIGH_SCHOOL_COMPLETION = /\bgraduat\w*|\bcomplet\w*|\bfinish\w*|\bend(?:ed)?\b|\bdiploma\b|\b(?:received|earned|obtained|awarded|attained)\b/;
const HIGH_SCHOOL_WHEN = /\b(?:date|year|month|when)\b/;
const HIGH_SCHOOL_DATE_REASON = "(Track 236) A high-school, secondary-school, or GED graduation or completion date is not your saved graduation date, which is your college's; answer it directly.";
/** (Track 236) Whether a lower-cased question asks when the candidate graduated from or completed high school, secondary school, or a GED. */
function asksHighSchoolCompletionDate(normalized: string): boolean {
  return HIGH_SCHOOL_NAMED.test(normalized) && HIGH_SCHOOL_WHEN.test(normalized) &&
    (HIGH_SCHOOL_COMPLETION.test(normalized) || HIGH_SCHOOL_GED.test(normalized));
}
const AFTER_GRADUATING = /\b(?:after|upon|once) (?:you )?graduat\w*/i;
const AFTER_GRADUATING_ASKS = /full[- ]?time|relocat|offer|permanent/i;
// (Track 96) "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment
// (not internship employment)?": a full-time start date, not the graduation date, so it waits for the candidate.
const FULL_TIME_START = /\b(?:begin|start|commenc)\w*\b[^?]{0,40}\bfull[- ]?time (?:employment|work|role|position|job)\b/i;
// (Track 79) "Are you currently enrolled in an undergraduate or graduate degree program?": only a saved Yes answers it.
const UNDERGRADUATE_PROGRAM = /\bare you (?:currently|presently) enrolled in an? undergraduate(?: or graduate)?(?: degree)? program\b/i;
// (Track 79) "Are you open to working out of our Torrance (LA) Office 5 Days a Week?", "If hired, can you work from our office in Lehi, Utah …?"
const OFFICE_WORK = /\bwork(?:ing)? (?:out of|from|at) (?:our|the) (?:[\w.'()-]+\s+){0,4}(?:office|offices|headquarters|hq)\b|\bwork(?:ing)? from our (?:office|offices|headquarters|hq) in\b/i;
// (Track 79) A score of one named test; a section score ("SAT Math score") is not the total.
const SAT_WORD = /\bsat\b/i;
const ACT_WORD = /\bact\b/i;
const SAT_SCORE = /\bsat (?:total |composite )?(?:score|scores|result|results)\b|\b(?:score|result)s? (?:on|for|from) (?:the )?sat\b/i;
const ACT_SCORE = /\bact (?:total |composite )?(?:score|scores|result|results)\b|\b(?:score|result)s? (?:on|for|from) (?:the )?act\b/i;
// (Track 83) Full-time WORK availability for the internship ("able to commit to a full-time internship (40 hours per
// week) from <dates>", "available to work full-time"), never a full-time role, offer, or later start, a student status,
// or a question that also asks where the work is done (on site, in the office, hybrid, remote).
const FULL_TIME_WORK = /\b(?:work|working|commit|committing|available|availability|able)\b[^?]{0,40}\bfull[- ]?time\b|\bfull[- ]?time\b[^?]{0,30}\b(?:internship|basis|schedule|hours)\b/i;
const NOT_FULL_TIME_WORK = /\bfull[- ]?time (?:offer|role|position|job|employment|opportunit\w*|student)\b|\b(?:after|following|upon|once)\b[^?]{0,30}\b(?:internship|graduat\w*|degree)\b|\bimmediately after\b|\bpost[- ]?graduat\w*|\bpart[- ]?time\b|\b(?:fall|spring|winter|autumn|semester|school year|academic year)\b|\bsenior\b|\bstudent\b|\benroll\w*|\b(?:on[- ]?site|in[- ]office|in[- ]person|hybrid|remote(?:ly)?|office)\b/i;
// (Track 83) The county of the current address ("County", "County of residence", "What county do you live in?").
const COUNTY = /^(?:(?:current|home|residential|your) )?county(?: of residence)?$|^(?:what|which) county do you (?:currently )?(?:live|reside) in\??$|^county \/ parish$/i;
// (Track 87) Outstanding or competing offers, or offer deadlines, asked as a Yes/No about the candidate ("Do you have any
// outstanding job offers or deadlines right now?", "Are you currently considering other offers?"). An offer the employer
// makes ("accept an offer", "if offered", "return offer"), or a deadline asked with timing or other considerations, is not it.
const OFFERS_LEAD = /^(?:do you (?:currently )?have|are you (?:currently )?(?:considering|holding|weighing|entertaining)|have you (?:received|gotten|got)|are there|is there)\b/;
const OUTSTANDING_OFFERS = /\b(?:outstanding|other|competing|pending|existing|current|active|exploding)\s+(?:(?:job|internship|employment)\s+)?offers?\b|\bconsidering (?:any )?(?:other |competing )?(?:(?:job|internship) )?offers?\b|\bhave (?:an?|any) (?:(?:active|current|other) )?(?:(?:job|internship) )?offers?\b|\boffers? (?:or|and|\/) deadlines?\b|\b(?:any|other) (?:(?:upcoming|time[- ]sensitive|pressing|offer) )?deadlines?\b/;
const NOT_OUTSTANDING_OFFERS = /\b(?:accept\w*|if (?:you are |you're )?offered|return offers?|offer letter|this offer|our offer|contingent|relocation|sponsor\w*|timeline|timing|consideration\w*|constraints?|application deadlines?|project\w*|school|academic|exam\w*)\b/;
// (Track 87) A Yes/No that also asks to name the offers or their deadlines: only a saved No answers it.
const NAME_THE_OFFERS = /\bif (?:yes|so)\b|\bplease (?:list|name|describe|explain|share|provide|specify|include|indicate)\b|\b(?:list|name) (?:them|the|any|all|your)\b|\bwhich (?:compan\w*|employers?|firms?|organi[sz]ations?)\b|\bwhat (?:compan\w*|is the deadline|are the deadlines|are they)\b|\bwhen (?:is|are|do) (?:the|they|it|your)\b/;
// (Track 162) "Were you referred to this position by a Fixture employee?", "Did an employee refer you to this position?", "Have you
// been referred to this job?": passive only, so "Have you referred anyone?" never matches. A source, a follow-up, or a name asked
// makes it narrower: only a saved No answers it.
const REFERRED = /\b(?:were|was|are|is)\s+(?:you\s+)?(?:being\s+)?referred\b|\b(?:have|has)\s+(?:you\s+)?been\s+referred\b|\brefer(?:red)?\s+you\b/i;
const REFERRAL_LEAD = /^(?:are|is|do|does|did|have|has|had|can|could|will|would|should|were|was)\b/;
const REFERRAL_NARROWER = /\b(?:employee|staff|team member|associate|agency|recruiter|program|leader|decision[- ]maker|client|partner|vendor|friend|colleague|current|campus|university|school|professor|organization|society|club)\b|\bif (?:so|yes)\b|\bname\b/i;
const TEST_SECTION = /\b(?:math\w*|verbal|reading|writing|ebrw|evidence|english|science|section|sections|subject|essay)\b/i;

export class DeterministicQuestionMapper implements SemanticQuestionMapper {
  async map(question: string, context: QuestionContext = {}): Promise<QuestionMapping> {
    // (Track 234) The question without the AI pause review's note; (Track 222) proof, Yes-condition, and conjoined-citizenship holds over what the rules below mapped (proof-and-condition-holds.ts).
    const asked = withoutPauseReviewNote(question);
    return withProofAndConditionHolds(asked, await this.mapRules(asked, context));
  }

  private async mapRules(question: string, context: QuestionContext): Promise<QuestionMapping> {
    // (Track 203) "authorized to legally work" reads as "legally authorized to work" in every rule below (and in the recursive reading of a question after a heading).
    const trimmed = plainWorkAuthorizationWording(question.trim());
    const normalized = trimmed.toLocaleLowerCase("en-US").replace(/\s+/g, " ");
    const wrapped = PAUSE_WRAPPER.exec(normalized);
    const asked = wrapped ? wrapped[1]! : normalized;

    // (Track 92b) A label naming pronouns takes the saved pronouns only when it is the candidate's own pronoun question
    // (isOwnPronounsQuestion's anchored allow-list, "gender pronouns" wordings included); any other (another person's,
    // "Gender identity and pronouns") is refused as protected: it waits for the candidate, and its answer is used once.
    if (mentionsPronouns(trimmed)) {
      return isOwnPronounsQuestion(trimmed)
        ? { status: "MAPPED", key: "pronouns", scope: { kind: "global" }, confidence: 0.97, method: "deterministic", explanation: "The candidate's own pronouns question." }
        : { status: "BLOCKED", policy: "protected", reason: "A pronoun question that is not the candidate's own pronouns question is never answered from saved answers; it is answered for this run only." };
    }

    if (protectedPattern.test(normalized)) {
      return {
        status: "BLOCKED",
        policy: "protected",
        reason: "Protected demographic questions are never answered from remembered answers; saved voluntary self-identification answers fill only matching options in EEO questions during browser runs."
      };
    }
    if (attestationPattern.test(normalized)) {
      return {
        status: "BLOCKED",
        policy: "attestation",
        reason: "Application-specific attestations must be reviewed and answered directly each time."
      };
    }

    // (Track 162, the candidate's decision 2026-12-05) A consent only about AI screening or only about recording or transcribing
    // interviews maps to its saved consent fact; one that also covers biometrics, training, other jobs, or both topics holds.
    const aiConsent = aiConsentTopic(trimmed);
    if (aiConsent === "held") {
      return { status: "AMBIGUOUS", reason: "(Track 162) This AI or interview-recording consent also covers biometric processing, model training, keeping your application for other jobs, another consent, or both AI screening and recording; answer it directly." };
    }
    if (aiConsent) {
      return {
        status: "MAPPED",
        key: aiConsent === "ai_screening" ? "ai_screening_consent" : "ai_interview_recording_consent",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: aiConsent === "ai_screening" ? "(Track 162) AI screening consent." : "(Track 162) Interview recording or AI notetaker consent."
      };
    }

    // (Track 169, the candidate's decision 2026-12-05) Class standing at the start of the posting's stated summer term, built
    // from this application's graduation date. Without a stated term nothing maps here, so span answering keeps refusing
    // model-derived time-relative standing (Track 166).
    if (context.postingTerm) {
      const standing = termStandingQuestion(trimmed, context.postingTerm);
      if (standing) {
        return {
          status: "MAPPED",
          key: standing.kind === "standing" ? "term_class_standing" : "term_class_standing_matches",
          scope: context.applicationChannel ? { kind: "application_channel", channel: context.applicationChannel } : { kind: "global" },
          confidence: 0.9,
          method: "deterministic",
          explanation: "(Track 169) Class standing at the start of the posting's stated summer term, built from this application's graduation date."
        };
      }
    }

    // (Track 208) Yes/No questions about the posting's own graduation window or internship dates, mapped whether or not the
    // posting states them, so the resolver answers Yes or holds with a reason (never span answering, never question memory).
    // The question inside the planner's pause wrapper is read, so an answer to the pause is used once too.
    const plainQuestion = wrapped ? asked : trimmed;
    if (postingGraduationWindowQuestion(plainQuestion)) {
      return {
        status: "MAPPED",
        key: "graduation_in_posting_window",
        scope: context.applicationChannel ? { kind: "application_channel", channel: context.applicationChannel } : { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 208) Graduation within the window the posting states, from this application's graduation date."
      };
    }
    if (fullDurationQuestion(plainQuestion)) {
      return {
        status: "MAPPED",
        key: "available_for_posting_dates",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 208) Availability for the internship dates the posting states, from the saved availability dates."
      };
    }

    // (Track 203) A Yes/No question about a completed amount of study waits for the candidate (never the course list, never derived).
    if (STUDY_AMOUNT.test(asked) && ASKS_YES_NO.test(asked) && !STUDY_AHEAD.test(asked)) {
      return { status: "AMBIGUOUS", reason: STUDY_AMOUNT_HOLD };
    }

    // (Track 169, the candidate's decision 2026-12-05: "no relationships with any company, [current venture] answer is no") Relationships
    // with the company applied to, and outside activities or employment while employed by it.
    const relationship = employerRelationshipQuestion(trimmed, { companyName: context.companyName ?? null, employerSite: context.employerSite ?? null, fieldKind: context.fieldKind });
    const outside = outsideActivitiesQuestion(trimmed, context.fieldKind);
    if (relationship && outside) {
      return { status: "AMBIGUOUS", reason: "(Track 169) The question asks about relationships with the company and outside activities together; answer it directly." };
    }
    if (relationship) {
      return {
        status: "MAPPED",
        key: "relationships_with_employer",
        scope: companyScope(context),
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 169) Relationships with the company you apply to."
      };
    }
    if (outside) {
      return {
        status: "MAPPED",
        key: "outside_activities_during_employment",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 169) Outside business activities or other employment while employed by the company."
      };
    }

    const anyEmployer = anyEmployerAuthorizationQuestion(trimmed);
    if (anyEmployer) {
      // (Track 201) A clearance, level, or polygraph named anywhere (a heading included) is never answered from unrestricted authorization.
      if (namesClearanceWords(trimmed)) return clearanceInsteadOfWorkAuthorization(trimmed, context);
      const countries = [context.countryCode, context.postingCountryCode].filter((code) => code !== undefined);
      if (anyEmployer !== "exact" || countries.some((code) => code.trim().toUpperCase() !== "US")) {
        return { status: "AMBIGUOUS", reason: "The unrestricted work authorization wording or country scope requires a direct answer." };
      }
      // (Track 204) "… for any employer in the country to which you are applying?" names the posting's country without naming it:
      // only the posting's one stated country (the U.S., checked above) scopes it, so none known, or several, holds.
      const postingCountry = anyEmployerPostingCountryQuestion(trimmed);
      if (postingCountry && context.postingCountryCode === undefined) {
        return { status: "AMBIGUOUS", reason: "(Track 204) The question names the posting's country without naming it, and the posting states no one country; answer it directly." };
      }
      return {
        status: "MAPPED",
        key: "unrestricted_us_work_authorization",
        scope: { kind: "global" },
        confidence: 0.99,
        method: "deterministic",
        explanation: postingCountry ? "Unrestricted work authorization for any employer in the posting's country, the United States." : "Unrestricted U.S. work authorization for any employer."
      };
    }

    // (Track 214) Work-authorization and citizenship wordings the saved answers settle (work-authorization-wordings.ts).
    const track214 = track214WorkAuthorizationReading(trimmed, context);
    if (track214?.kind === "asked") return this.map(track214.question, context);
    if (track214) return track214.mapping;

    if (isHearAboutQuestion(trimmed)) {
      return {
        status: "MAPPED",
        key: "how_heard",
        scope: { kind: "global" },
        confidence: 0.95,
        method: "deterministic",
        explanation: "How-did-you-hear question."
      };
    }

    // Relocation is recorded per country: a named place readable as a country,
    // else the question's own country words, else the posting's one country.
    // The named destination is cleaned of what follows it ("for the Summer
    // internship", "(June-August)") and dropped when it is a purpose ("meet this
    // requirement") or an unnamed site ("the site location"); a stored pause's
    // `context.location` is cleaned the same way (Track 62). A plain relocation
    // question that also asks about on-site work, living nearby, or another part
    // (relocationQuestionParts) is broader: only a saved Yes answers it. An
    // own-expense question gets the same part check, without the who-pays part
    // its answer settles (Track 83).
    if (/\b(relocat(?:e|ion|ing)|move)\b/i.test(normalized)) {
      // (Track 95) "What locations are you open to relocating to?" (UMB, Workday) asks which places, not whether: a saved relocation
      // Yes or No does not answer it (the planner would type "Yes" into the box). Unmapped, so the candidate's own answer is kept in
      // question memory and reused, and a list offering their saved answer's option can take it.
      if (WHICH_PLACES.test(normalized)) {
        return { status: "UNMAPPED", reason: "The question asks which places the candidate would relocate to, not whether; a saved relocation answer does not answer it." };
      }
      const ownExpense = OWN_EXPENSE.test(normalized);
      const relocationKey: CandidateFactKey = ownExpense ? "willing_to_relocate_at_own_expense" : "willing_to_relocate";
      const suffix = ownExpense ? " (at own expense)" : "";
      const parts = relocationQuestionParts(trimmed, { ownExpense });
      const broader = parts !== null && (parts.onSite || parts.local || parts.held !== null);
      const broaderFields = broader ? { broader: true } : {};
      const broaderNote = broader ? " Asks more than relocation; only a saved Yes answers it." : "";
      const named = relocationPlace(context.location ?? extractRelocationLocation(trimmed));
      if (named) {
        const country = countryOfPlace(named);
        if (country) {
          return {
            status: "MAPPED",
            key: relocationKey,
            scope: { kind: "country", code: country },
            confidence: 0.96,
            method: "deterministic",
            explanation: `Relocation question naming ${named}, a place in ${country}${suffix}.${broaderNote}`,
            ...broaderFields
          };
        }
        return {
          status: "MAPPED",
          key: relocationKey,
          scope: { kind: "location", name: named },
          confidence: 0.98,
          method: "deterministic",
          explanation: `Relocation question scoped to ${named}${suffix}.${broaderNote}`,
          ...broaderFields
        };
      }
      const country = relocationCountry(trimmed, context);
      if (!country) {
        return { status: "AMBIGUOUS", reason: "Relocation willingness is recorded per country, and neither the question nor the posting names one." };
      }
      return {
        status: "MAPPED",
        key: relocationKey,
        scope: { kind: "country", code: country },
        confidence: 0.95,
        method: "deterministic",
        explanation: `General relocation question for ${country}${suffix}.${broaderNote}`,
        ...broaderFields
      };
    }

    if (UNRESTRICTED_WORK.test(normalized)) {
      // (Track 201) A clearance, level, or polygraph named anywhere (a heading included) is never answered from unrestricted authorization.
      if (namesClearanceWords(trimmed)) return clearanceInsteadOfWorkAuthorization(trimmed, context);
      if (SPONSORSHIP.test(normalized) || NOT_WORK_AUTHORIZATION.test(normalized)) {
        return { status: "AMBIGUOUS", reason: "The unrestricted right-to-work question also asks about sponsorship, citizenship, government, or export-control matters; answer it directly." };
      }
      const country = inferCountryCode(normalized, context, trimmed);
      // The posting's country stands in only when the question names no place of its own
      // ("… to work in the United Kingdom?" must not become a United States question).
      const namesOwnPlace = /\bto work\s+(?:in|within|inside)\b/.test(normalized);
      if (country?.code !== "US" || (country.fromPosting && namesOwnPlace)) {
        return { status: "AMBIGUOUS", reason: "An unrestricted right to work is built from saved answers only for the United States, and the question or posting names no other country it can be scoped to." };
      }
      return {
        status: "MAPPED",
        key: "unrestricted_us_work_authorization",
        scope: { kind: "global" },
        confidence: 0.95,
        method: "deterministic",
        explanation: `Unrestricted right to work in the United States${country.fromPosting ? " (the posting's country)" : ""}; built from your saved citizenship or export-control status.`
      };
    }

    // (Track 202) "Are you a U.S. citizen and authorized to work in the United States?": citizenship or residence status beside work
    // authorization or sponsorship is never answered from one saved fact; the question asked after a short heading or a requirement
    // sentence decides when it names only one of them (Track 199's reading).
    const citizenshipReading = citizenshipBesideWorkAuthorization(trimmed);
    if (citizenshipReading?.kind === "hold") return { status: "AMBIGUOUS", reason: citizenshipReading.reason };
    if (citizenshipReading?.kind === "asked") return this.map(citizenshipReading.question, context);

    if (EXPORT_CONTROL.test(normalized) && (AUTHORIZED_TO_WORK.test(normalized) || ELIGIBLE_TO_WORK.test(normalized))) {
      const standard = mapStandardQuestion(trimmed, context);
      if (standard?.status === "MAPPED") return standard;
    }

    // (Track 201) "Are you authorized to work in the U.S. and do you hold an active security clearance?": work authorization or sponsorship
    // beside a clearance, a clearance level, or a polygraph is never answered from a work-authorization fact, and never from a clearance fact alone.
    if (namesClearanceWords(trimmed) && namesWorkAuthorization(trimmed)) return clearanceInsteadOfWorkAuthorization(trimmed, context);

    const authorization = AUTHORIZED_TO_WORK.exec(normalized) ?? (!NOT_WORK_AUTHORIZATION.test(normalized) ? (ELIGIBLE_TO_WORK.exec(normalized) ?? AUTHORIZATION_TO_WORK.exec(normalized)) : null);
    const sponsorship = SPONSORSHIP.exec(normalized);
    // "Will you require sponsorship … or any immigration work authorization requiring …?" asks about sponsorship:
    // when both appear, the one asked first decides (an authorization question "… without the need for sponsorship" stays authorization).
    const sponsorshipFirst = sponsorship !== null && (authorization === null || sponsorship.index < authorization.index);
    if (authorization && !sponsorshipFirst) {
      const country = inferCountryCode(normalized, context, trimmed);
      if (!country) {
        return { status: "AMBIGUOUS", reason: "Work authorization requires an explicit country scope, and neither the question nor the posting names one country." };
      }
      return {
        status: "MAPPED",
        key: "authorized_to_work",
        scope: { kind: "country", code: country.code },
        confidence: 0.99,
        method: "deterministic",
        explanation: `Work-authorization question scoped to ${country.code}${country.fromPosting ? " (the posting's country)" : ""}.`
      };
    }

    if (sponsorship) {
      const country = inferCountryCode(normalized, context, trimmed);
      if (!country) {
        return { status: "AMBIGUOUS", reason: "Sponsorship requirements require an explicit country scope, and neither the question nor the posting names one country." };
      }
      return {
        status: "MAPPED",
        key: "requires_sponsorship",
        scope: { kind: "country", code: country.code },
        confidence: 0.98,
        method: "deterministic",
        explanation: `Employment-sponsorship question scoped to ${country.code}${country.fromPosting ? " (the posting's country)" : ""}.`
      };
    }

    // Before the start date: "latest end date" asks when the internship can end.
    if (END_DATE.test(normalized) && !/\b(?:year|month|day)\b/i.test(normalized.replace(/\blast day of\b/, ""))) {
      if (/\b(?:start|begin)\b/i.test(normalized)) {
        return { status: "AMBIGUOUS", reason: "The question asks for both a start and an end date; answer it directly." };
      }
      return {
        status: "MAPPED",
        key: "available_end_date",
        scope: { kind: "global" },
        confidence: 0.94,
        method: "deterministic",
        explanation: "Latest internship end-date question."
      };
    }

    // (Track 194) "Please select the month you will be able to start your internship." (SpaceX on Greenhouse, 2026-12-06).
    if (START_MONTH.test(normalized) && !NOT_INTERNSHIP_START.test(normalized) && !YES_NO_LEAD.test(normalized)) {
      return {
        status: "MAPPED",
        key: "available_start_date",
        scope: { kind: "global" },
        confidence: 0.96,
        method: "deterministic",
        explanation: "Internship start-month question."
      };
    }

    // A single year/month/day box ("Start date year") belongs to a date on
    // the form itself, such as education history, not to internship availability.
    if (!/\b(?:year|month|day)\b/i.test(normalized) && (
      (/\b(?:available|availability).{0,24}(?:start|begin)|\bstart date\b/i.test(normalized) && !NOT_FULL_TIME_START.test(normalized)) ||
      (START_WORDING.test(normalized) && !NOT_INTERNSHIP_START.test(normalized) && !YES_NO_LEAD.test(normalized)))) {
      return {
        status: "MAPPED",
        key: "available_start_date",
        scope: { kind: "global" },
        confidence: 0.96,
        method: "deterministic",
        explanation: "Candidate availability-date question."
      };
    }

    // Before graduation: "Are you a full-time student graduating in 2028?" asks about enrollment.
    if (/\bfull[- ]?time\b.{0,30}\b(?:student|enrolled|enrollment|undergraduate)\b|\b(?:student|enrolled|enrollment)\b.{0,30}\bfull[- ]?time\b/i.test(normalized) && !NAMED_SCHOOL.test(normalized)) {
      return {
        status: "MAPPED",
        key: "enrolled_full_time",
        scope: { kind: "global" },
        confidence: 0.95,
        method: "deterministic",
        explanation: "Full-time student enrollment question."
      };
    }

    // (Track 79) An undergraduate-program enrollment question names "graduate" only as the other level.
    const undergraduateProgram = UNDERGRADUATE_PROGRAM.exec(normalized);
    if (undergraduateProgram && !NOT_CURRENT_STUDENT.test(normalized.replace(undergraduateProgram[0], " ")) && !NAMED_SCHOOL.test(normalized)) {
      return {
        status: "MAPPED",
        key: "enrolled_full_time",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "Undergraduate-program enrollment question; only a saved Yes to full-time enrollment answers it.",
        broader: true
      };
    }

    // Less than full-time enrollment: only a saved Yes answers it (broader); a saved No could be part-time study.
    if (CURRENT_STUDENT.test(normalized) && !NOT_CURRENT_STUDENT.test(normalized) && !NAMED_SCHOOL.test(normalized)) {
      return {
        status: "MAPPED",
        key: "enrolled_full_time",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "Current-student question; only a saved Yes to full-time enrollment answers it.",
        broader: true
      };
    }

    // (Track 83) After the enrollment branches, so "full-time student" stays enrollment. A question stating dates or a
    // length is broader: only a saved Yes inside the saved availability window answers it (candidate-service.ts).
    if (FULL_TIME_WORK.test(normalized) && !NOT_FULL_TIME_WORK.test(normalized)) {
      const dated = statedDateRange(normalized) !== null || statedLengthDays(normalized) !== null || /\b20\d\d\b/.test(normalized);
      return {
        status: "MAPPED",
        key: "available_full_time",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 83) Full-time work availability for the internship window.",
        ...(dated ? { broader: true } : {})
      };
    }

    // (Track 141) "What is your highest level of education completed?" (Idaho National Laboratory, Mom's Meals), "Please share
    // your highest level of education completed" (Amplify), "What is the highest level of education you've received?" (Granite):
    // the saved highest_education_completed fact, never the degree in progress.
    if (isHighestEducationCompletedQuestion(trimmed)) {
      return {
        status: "MAPPED",
        key: "highest_education_completed",
        scope: { kind: "global" },
        confidence: 0.92,
        method: "deterministic",
        explanation: "(Track 141) Highest level of education completed or received."
      };
    }

    // (Track 216) "Do you have a high school diploma or GED?" and "Have you completed your undergraduate or graduate degree?": the saved
    // highest_education_completed fact, read only through educationCompletionOption (packages/domain/src/education-completion.ts).
    const completion = educationCompletionQuestion(trimmed);
    if (completion) {
      return {
        status: "MAPPED",
        key: "highest_education_completed",
        scope: { kind: "global" },
        confidence: 0.92,
        method: "deterministic",
        explanation: completion === "high_school"
          ? "(Track 216) Whether you hold a high-school diploma or equivalent, from your saved highest level of education completed."
          : "(Track 216) Whether you completed an undergraduate or graduate degree, from your saved highest level of education completed and your degree in progress."
      };
    }

    // (Track 236) A high-school, secondary-school, or GED graduation or completion date holds; it is never the saved graduation date.
    if (asksHighSchoolCompletionDate(normalized)) return { status: "AMBIGUOUS", reason: HIGH_SCHOOL_DATE_REASON };

    const highestEducation = /\bhighest\s+(?:level\s+of\s+)?(?:education|degree|diploma)\b/i.test(normalized);
    const notGraduation = highestEducation || FULL_TIME_START.test(normalized);
    const graduationDate = /\b(?:graduate|graduation|degree completion).{0,24}(?:date|when|expected)|\bexpected graduation\b/i.test(normalized) && !notGraduation;
    const graduationWording = !graduationDate && !notGraduation && GRADUATION_WORDING.test(normalized) &&
      !GRADUATION_WORDING_NOT.test(normalized) && !(AFTER_GRADUATING.test(normalized) && AFTER_GRADUATING_ASKS.test(normalized));
    if (graduationDate || graduationWording) {
      // A channel-specific application asks for the channel's answer; the
      // resolver falls back to the global answer only inside that channel.
      return {
        status: "MAPPED",
        key: "graduation_date",
        scope: context.applicationChannel
          ? { kind: "application_channel", channel: context.applicationChannel }
          : { kind: "global" },
        confidence: 0.96,
        method: "deterministic",
        explanation: context.applicationChannel
          ? "Candidate graduation-date question on a Handshake Quick Apply / Apply application."
          : "Candidate graduation-date question."
      };
    }

    // (Track 165) Current employment anywhere, from the saved complete work history (WORK_HISTORY_ENTAILMENTS).
    const currentlyEmployed = CURRENTLY_EMPLOYED.exec(normalized);
    if (currentlyEmployed) {
      return {
        status: "MAPPED",
        key: "currently_employed",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 165) Whether you are currently employed, from your saved complete work history.",
        ...(currentlyEmployed[1] ? { narrower: true } : {})
      };
    }

    // Previous employment only for this employer: "here", "this company", the
    // posting's company by name or by its leading word(s) ("Constellation" for
    // Example Brands), or the employer that runs the Workday site (its
    // tenant, e.g. Highmark Health for an enGen posting on highmarkhealth.wd1).
    // (Track 88) "directly employed", returning, and current-employment wordings about this employer map to its scope
    // (current employment narrower: only a saved No answers it); a question naming another organization (a parent
    // group, an abbreviation, another company) stays unmapped and with the candidate (Track 32's rule; the manager,
    // 2026-11-28: the saved answer was given for "have you worked here before").
    // (Track 180) or the tenant shortened by the employer's leading letters (arkbluecross for Arkansas Blue Cross).
    const pastEmployment = PREVIOUS_EMPLOYMENT.test(normalized) || RETURNING.test(normalized);
    const currentEmployment = !pastEmployment && CURRENT_EMPLOYEE.test(normalized);
    if ((pastEmployment || currentEmployment) && !NOT_OWN_EMPLOYMENT.test(normalized)) {
      const namesOrganization = OTHER_ORGANIZATION.some((pattern) => pattern.test(trimmed));
      const thisEmployer = EMPLOYER_REFERENCE.test(normalized) ||
        Boolean(context.companyName && mentionsCompany(trimmed, context.companyName)) ||
        Boolean(context.companyName && mentionsCompanyLead(trimmed, context.companyName)) ||
        Boolean(context.employerSite && (mentionsSiteTenant(trimmed, context.employerSite) || mentionsSiteTenantAbbreviation(trimmed, context.employerSite))) ||
        (RETURNING.test(normalized) && !namesOrganization);
      if (thisEmployer) {
        return {
          status: "MAPPED",
          key: "previously_worked_here",
          scope: companyScope(context),
          confidence: 0.95,
          method: "deterministic",
          explanation: currentEmployment ? "(Track 88) Current employment at this company; only a saved No answers it." : "Previous employment or internship at this company.",
          ...(currentEmployment ? { narrower: true } : {})
        };
      }
    }

    if (/\b(?:relatives?|family\s+members?|immediate\s+family|related\s+to)\b/i.test(normalized) &&
      (/\b(?:work(?:s|ing)?|employ(?:ed|ee|ees)|director|officer|board)\b/i.test(normalized) ||
        EMPLOYER_REFERENCE.test(normalized) ||
        Boolean(context.companyName && mentionsCompany(trimmed, context.companyName))) &&
      !/\b(?:competitor|government|public\s+official|official|politic\w*|public\s+(?:schools?|agenc\w*|institutions?|sector|employees?)|civil\s+service)\b/i.test(normalized) &&
      // Family who buy from, sell to, or practice health care with the company is a different question.
      !/\b(?:products?|purchas\w*|customers?|clients?|vendors?|suppliers?|health\s*care|practic\w*)\b/i.test(normalized)) {
      return {
        status: "MAPPED",
        key: "relatives_at_company",
        scope: companyScope(context),
        confidence: 0.93,
        method: "deterministic",
        explanation: "Relatives working at this company."
      };
    }

    if (BACKGROUND_CHECK.test(normalized) && WILLING_TO_UNDERGO.test(normalized) && !NOT_WILLINGNESS.test(normalized)) {
      return {
        status: "MAPPED",
        key: "willing_background_check",
        scope: { kind: "global" },
        confidence: 0.94,
        method: "deterministic",
        explanation: "Willingness to undergo a background check (not criminal history, not an authorization)."
      };
    }

    const referralQuestion = normalized.replace(/^to your knowledge,?\s+/, "");
    if (REFERRED.test(normalized) && REFERRAL_LEAD.test(referralQuestion)) {
      const narrower = REFERRAL_NARROWER.test(normalized);
      return {
        status: "MAPPED",
        key: "referred_to_job",
        scope: companyScope(context),
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 162) Whether you were referred to this job.",
        ...(narrower ? { narrower: true } : {})
      };
    }

    const standard = mapStandardQuestion(trimmed, context);
    if (standard) return standard;

    if (AGE_16.test(normalized) && !/\b(?:under|younger|below|less\s+than|not\s+yet)\b/i.test(normalized)) {
      if (/\b(?:18|eighteen)\b/.test(normalized)) return { status: "AMBIGUOUS", reason: "The question names two age thresholds; answer it directly." };
      return {
        status: "MAPPED",
        key: "age_16_or_older",
        scope: { kind: "global" },
        confidence: 0.96,
        method: "deterministic",
        explanation: "Age 16 or older question; a saved 18-or-older Yes also answers it."
      };
    }

    if (/\b(?:at\s+least|over|older\s+than|above)\s+(?:the\s+age\s+of\s+)?(?:18|eighteen)\b|\b(?:18|eighteen)\s*(?:\+|years?(?:\s+of\s+age|\s+old)?\s+or\s+older|or\s+older)|\blegal(?:\s+working)?\s+age\b/i.test(normalized) &&
      !/\b(?:under|younger|below|less\s+than|not\s+yet)\b/i.test(normalized)) {
      return {
        status: "MAPPED",
        key: "age_18_or_older",
        scope: { kind: "global" },
        confidence: 0.96,
        method: "deterministic",
        explanation: "Age 18 or older question."
      };
    }

    if (COUNTY.test(normalized.replace(/[\s*:?]+$/, "").trim())) {
      return {
        status: "MAPPED",
        key: "county",
        scope: { kind: "global" },
        confidence: 0.93,
        method: "deterministic",
        explanation: "(Track 83) County of the current address."
      };
    }

    // (Track 87) The number of internships completed before, asked as a count or as an "at least one" Yes/No.
    if (isPriorInternshipCountQuestion(trimmed) || priorInternshipThreshold(trimmed) !== null) {
      return {
        status: "MAPPED",
        key: "prior_internships_count",
        scope: { kind: "global" },
        confidence: 0.92,
        method: "deterministic",
        explanation: "(Track 87) Number of internships completed before."
      };
    }

    // (Track 87) Outstanding offers or deadlines; a question also asking to name them is narrower (only a saved No answers it).
    if (OFFERS_LEAD.test(normalized) && OUTSTANDING_OFFERS.test(normalized) && !NOT_OUTSTANDING_OFFERS.test(normalized)) {
      return {
        status: "MAPPED",
        key: "has_outstanding_offers",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "(Track 87) Outstanding offers or offer deadlines.",
        ...(NAME_THE_OFFERS.test(normalized) ? { narrower: true } : {})
      };
    }

    if (/^on-?site availability[\s?:*]*$/i.test(normalized)) {
      return {
        status: "MAPPED",
        key: "work_arrangement",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "On-site availability question."
      };
    }

    if ((/\b(?:on[- ]?site|in[- ]office|in[- ]person|in\s+the\s+office|in\s+(?:the|our)\s+(?:[a-z][\w.'-]*\s+){0,3}office|hybrid)\b/i.test(normalized) || OFFICE_WORK.test(normalized)) &&
      /\b(?:open|willing|able|comfortable|ok(?:ay)?|agree|available|excited)\b|\bcan\s+you\b|\bwould\s+you\b/i.test(normalized) &&
      !/\b(?:prefer\w*|unable|not\s+able|cannot|can't|remote\s+only|fully\s+remote)\b/i.test(normalized) &&
      // Whether the candidate can work "from this location" depends on where they live or would
      // relocate, which the on-site answer does not say; it pauses.
      !/\bthis\s+location\b/i.test(normalized) &&
      // (Track 149) "Which onsite location would you like to apply to?" asks which place (a preference), as Track 95's which-places relocation questions do; unmapped so the candidate's answer is kept in question memory.
      !WHICH_PLACES.test(normalized)) {
      return {
        status: "MAPPED",
        key: "work_arrangement",
        scope: { kind: "global" },
        confidence: 0.92,
        method: "deterministic",
        explanation: "Open to on-site or hybrid work question."
      };
    }

    if (COURSEWORK.test(normalized) && !NOT_COURSEWORK.test(normalized) && !(ASKS_YES_NO.test(asked) && !COURSE_LIST_REQUEST.test(asked))) {
      return {
        status: "MAPPED",
        key: "relevant_coursework",
        scope: { kind: "global" },
        confidence: 0.93,
        method: "deterministic",
        explanation: "Relevant coursework question; answered from the candidate's saved courses."
      };
    }

    // (Track 79) One test's total score, or which test a score is for; a label naming both tests ("SAT or ACT Score")
    // stays unmapped so its saved question-memory answer keeps answering it.
    const sat = SAT_WORD.test(normalized);
    const act = ACT_WORD.test(normalized);
    if (sat !== act && (sat ? SAT_SCORE : ACT_SCORE).test(normalized) && !TEST_SECTION.test(normalized)) {
      return {
        status: "MAPPED",
        key: sat ? "sat_score" : "act_score",
        scope: { kind: "global" },
        confidence: 0.93,
        method: "deterministic",
        explanation: sat ? "SAT total score question." : "ACT composite score question."
      };
    }
    if (!sat && !act && isStandardizedTestTypeQuestion(normalized)) {
      return {
        status: "MAPPED",
        key: "sat_score",
        scope: { kind: "global" },
        confidence: 0.9,
        method: "deterministic",
        explanation: "Which standardized test a score is for; only a saved SAT score picks the SAT option."
      };
    }

    return {
      status: "UNMAPPED",
      reason: "The question does not match a reviewed fact definition."
    };
  }
}

/** The posting's employer as a company scope; global when no usable company name is known. */
function companyScope(context: QuestionContext): FactScope {
  const name = context.companyName ? normalizeCompanyName(context.companyName) : "";
  return name.length >= 1 && name.length <= 120 ? { kind: "company", name } : { kind: "global" };
}

/** (Track 201) Whether the text asks about work authorization, unrestricted or any-employer authorization, or sponsorship; eligibility or authorization to work that NOT_WORK_AUTHORIZATION vetoes (a project, a contract, a clearance) counts only when it names a place. */
function namesWorkAuthorization(question: string): boolean {
  const n = question.toLocaleLowerCase("en-US").replace(/\s+/g, " ");
  if (anyEmployerAuthorizationQuestion(question) !== null || UNRESTRICTED_WORK.test(n) || AUTHORIZED_TO_WORK.test(n) || SPONSORSHIP.test(n)) return true;
  return (ELIGIBLE_TO_WORK.test(n) || AUTHORIZATION_TO_WORK.test(n)) && (!NOT_WORK_AUTHORIZATION.test(n) || WORK_IN_PLACE.test(n));
}

/**
 * (Track 201) A work-authorization, unrestricted or any-employer authorization, or sponsorship question that also names a clearance,
 * a clearance level, or a polygraph. When a requirement sentence comes first and the question asked after it names no work
 * authorization or sponsorship (Track 199's shape), the standard mapper reads that question, and only a clearance fact it maps to is
 * kept ("This position requires U.S. work authorization and an active clearance. Do you hold an active clearance?"); anything else holds.
 */
function clearanceInsteadOfWorkAuthorization(question: string, context: QuestionContext): QuestionMapping {
  const asked = questionAfterRequirement(question);
  if (asked !== null && !namesWorkAuthorization(asked)) {
    const mapping = mapStandardQuestion(asked, context);
    if (mapping?.status === "MAPPED" && CLEARANCE_FACT_KEYS.has(mapping.key)) return mapping;
  }
  return { status: "AMBIGUOUS", reason: "(Track 201) The question asks about work authorization or sponsorship and also names a security clearance, a clearance level, or a polygraph, which work authorization alone does not settle; answer it directly." };
}

type CitizenshipReading = { kind: "hold"; reason: string } | { kind: "asked"; question: string };

/** (Track 202) Lowercased text with straight apostrophes and single spaces, as the mapper's own normalized text. */
function lowered(text: string): string {
  return text.replace(/’/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
}

/** (Track 202) Work authorization or sponsorship (`namesWorkAuthorization`), also counting eligibility or authorization to work that only a citizenship word vetoes ("Are you a U.S. citizen and eligible to work?"). */
function namesWorkAuthorizationBesideCitizenship(n: string): boolean {
  if (namesWorkAuthorization(n)) return true;
  const withoutCitizenship = n.replace(CITIZENSHIP_STATUS_ALL, " ");
  return (ELIGIBLE_TO_WORK.test(withoutCitizenship) || AUTHORIZATION_TO_WORK.test(withoutCitizenship)) && !NOT_WORK_AUTHORIZATION.test(withoutCitizenship);
}

/** (Track 202) The question after a short heading or a requirement sentence (Track 199's shape), or null when the text has neither. */
function askedAfterHeadingOrRequirement(question: string): string | null {
  const text = question.trim();
  const heading = SHORT_HEADING.exec(text);
  const rest = heading ? text.slice(heading[0].length) : text;
  return questionAfterRequirement(rest) ?? (heading ? rest : null);
}

/** (Track 202) "Are you a U.S. citizen or otherwise authorized to work in the United States?": the citizenship words, then "or", then the authorization wording, with no export-control or U.S.-person words (which the export-control block would read instead). */
function reviewedDisjunction(n: string): boolean {
  if (EXPORT_CONTROL.test(n)) return false;
  const authorization = AUTHORIZED_TO_WORK.exec(n);
  if (!authorization) return false;
  const last = [...n.matchAll(CITIZENSHIP_STATUS_ALL)].at(-1);
  if (!last) return false;
  const end = (last.index ?? 0) + last[0].length;
  return end <= authorization.index && OR_OTHERWISE.test(n.slice(end, authorization.index));
}

/**
 * (Track 202) A Yes/No question that names U.S. citizenship or residence status (`CITIZENSHIP_STATUS`) and work authorization or
 * sponsorship. A short heading or a requirement sentence is a title, not a condition: the question after it decides when it names
 * only one of the two ("Citizenship: Are you legally eligible to work in the United States?" is read as that question), and a
 * question after it that names neither refers back to it ("… Do you meet these requirements?") and holds. Otherwise only the
 * reviewed disjunction ("… a U.S. citizen or otherwise authorized to work …") keeps its reading; a conjunction, citizenship beside
 * sponsorship (opposite polarity), or any other combination holds, because the mapper answers from one saved fact and never composes
 * two. Clearance wordings are left to Tracks 200 and 201, and a text that is not a Yes/No question to the other rules (null).
 */
function citizenshipBesideWorkAuthorization(question: string): CitizenshipReading | null {
  const full = lowered(question);
  if (namesClearanceWords(question) || !CITIZENSHIP_STATUS.test(full)) return null;
  let asked = askedAfterHeadingOrRequirement(question);
  if (asked !== null && (asked.trim() === question.trim() || !ASKS_YES_NO.test(lowered(asked)))) asked = null;
  const askedText = asked === null ? null : lowered(asked);
  if (!namesWorkAuthorizationBesideCitizenship(full) && !(askedText !== null && namesWorkAuthorizationBesideCitizenship(askedText))) return null;
  const text = askedText ?? full;
  if (!ASKS_YES_NO.test(text)) return null;
  if (asked !== null && askedText !== null) {
    const citizenship = CITIZENSHIP_STATUS.test(askedText);
    const authorization = namesWorkAuthorizationBesideCitizenship(askedText);
    if (citizenship !== authorization) return { kind: "asked", question: asked };
    if (!citizenship) return { kind: "hold", reason: CITIZENSHIP_REFERS_BACK_HOLD };
  }
  if (SPONSORSHIP.test(text)) return { kind: "hold", reason: CITIZENSHIP_AND_SPONSORSHIP_HOLD };
  if (reviewedDisjunction(text)) return asked === null ? null : { kind: "asked", question: asked };
  return { kind: "hold", reason: CITIZENSHIP_AND_WORK_HOLD };
}

/** "Austin, TX" is US; "London, UK" is GB; a bare city ("Seattle") names no country. */
function countryOfPlace(place: string): string | null {
  const codes = new Set<string>();
  for (const piece of place.split(/,|\s+-\s+/)) {
    const reading = readPlace(piece);
    if (reading?.kind === "us-state") codes.add("US");
    else if (reading?.kind === "ca-province") codes.add("CA");
    else if (reading?.kind === "country") codes.add(reading.code);
  }
  return codes.size === 1 ? [...codes][0]! : null;
}

const PLACE_TAIL = /\s*\(.*$|\s+(?:for|during|starting|beginning|from|by|within|until|through)\b.*$|\s+if\b.*$|\s+(?:following|after|upon|once)\b.*$/i;
// What a relocation question names in the place slot without naming a place ("do so", "for this position",
// "any of the locations below", "state/cities where there is an office") (Track 83).
const NOT_A_PLACE = /^(?:do so|for\b|any\b|all\b|wherever\b|where\b|(?:state|states|city|cities)(?:\s*\/\s*(?:state|states|city|cities))?\s+where\b|one of\b|either\b)/i;
// A destination that is a purpose ("meet this requirement"), not a place.
const PLACE_PURPOSE = /^(?:meet|fulfil+|satisfy|comply|accommodate|work|join|start|begin|attend|support|complete|perform|participate|be)\b/i;
// An unnamed site ("the site location", "the role's primary site location", "our office").
const GENERIC_PLACE = /^(?:the|our|your|this|that|a|an)\s+(?:(?:role|job|position|company|team|internship)(?:'s|’s)?\s+)?(?:(?:primary|main|nearest|assigned|work)\s+)?(?:site|office|worksite|work site|location|headquarters|hq|campus|facility)\b/i;

/**
 * A relocation destination without what follows it ("Fixture Bay for the Summer internship (June-August)" is
 * "Fixture Bay"); null when nothing usable is left, it is a purpose ("meet this requirement"), or an unnamed site
 * ("the site location") (Track 62). A conditional or "following …" tail is cut too, and "do so", "for this position",
 * "any of …" and "state/cities where …" are not places (Track 83).
 */
function relocationPlace(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const place = raw.replace(PLACE_TAIL, "").trim().replace(/[,;:]+$/, "").trim();
  if (place.length < 2 || place.length > 120) return null;
  if (PLACE_PURPOSE.test(place) || GENERIC_PLACE.test(place) || NOT_A_PLACE.test(place)) return null;
  return place;
}

/**
 * Whether a relocation question's named place is inside the United States (Track 62): a place readable as the
 * U.S. ("Austin, TX"); else, when posting places share its city name, only when every one of them is in the U.S.;
 * else a well-known U.S. city ("Denver"). A same-name posting place in another country refuses.
 */
export function placeInUnitedStates(name: string, context: QuestionContext): boolean {
  const key = cityKey(name);
  if (!key) return false;
  if (countryOfPlace(name) === "US") return true;
  const same = (context.postingPlaces ?? []).filter((place) => cityKey(place.city) === key);
  if (same.length > 0) return same.every((place) => place.countryCode.toUpperCase() === "US");
  return readWellKnownCity(name)?.code === "US";
}

function cityKey(name: string): string {
  return name.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim().replace(/[.,;:!?]+$/, "").trim();
}

/** A pause answer's country, then the question's own country words, then the posting's one stated country. */
function relocationCountry(question: string, context: QuestionContext): string | null {
  if (context.countryCode) return context.countryCode.toUpperCase();
  if (/\b(?:united states|usa)\b|\bu\.s\.(?:a\.)?/i.test(question) || /\bUS\b/.test(question)) return "US";
  if (/\bcanada\b/i.test(question)) return "CA";
  const other = otherCountryCode(question);
  if (other) return other;
  return context.postingCountryCode?.toUpperCase() ?? null;
}

/**
 * The country an authorization or sponsorship question is about: a pause
 * answer's country, then the question's own country words, then the posting's
 * one stated country (postingQuestionContext sets it only when the posting
 * states exactly one). Null when none of them names one.
 */
function inferCountryCode(question: string, context: QuestionContext, original: string = question): { code: string; fromPosting: boolean } | null {
  if (context.countryCode) return { code: context.countryCode.toUpperCase(), fromPosting: false };
  // (Track 145) USCIS (U.S. Citizenship and Immigration Services) names the United States.
  if (/\b(?:united states|u\.?s\.?(?:a\.)?|uscis)\b/i.test(question)) return { code: "US", fromPosting: false };
  if (/\bcanada\b/i.test(question)) return { code: "CA", fromPosting: false };
  const other = otherCountryCode(original);
  if (other) return { code: other, fromPosting: false };
  const posting = context.postingCountryCode?.toUpperCase();
  return posting ? { code: posting, fromPosting: true } : null;
}

/**
 * (Track 79) The United Kingdom ("United Kingdom", "Great Britain", "Britain", or the capital abbreviation "UK" /
 * "U.K.", matched case-sensitively so "uk" in other words never counts) or Hong Kong, from the question as asked.
 */
function otherCountryCode(original: string): string | null {
  if (/\b(?:united kingdom|great britain|britain)\b/i.test(original) || /\bUK\b|\bU\.K\.(?=\W|$)/.test(original)) return "GB";
  if (/\bhong kong\b/i.test(original)) return "HK";
  return null;
}

function extractRelocationLocation(question: string): string | null {
  const match = question.match(/(?:relocat(?:e|ing)|move)\s+to\s+(.+?)(?:\s+for\s+(?:this|the)\s+(?:role|job|position)|[?.!]|$)/i);
  if (!match?.[1]) return null;
  const location = match[1].trim().replace(/,$/, "");
  return location.length >= 2 && location.length <= 120 ? location : null;
}
