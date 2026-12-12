import type {
  AvailabilityWindow,
  BrowserField,
  FillDecision,
  PauseRecord,
  RecognizedForm
} from "@internship-agent/domain";
import { citizenAuthorizationOption, factOption, FACT_OPTION_KEYS, isStandardizedTestTypeQuestion, priorInternshipThreshold, samePlace, savedYesNoOption, OPTIONAL_UPLOAD_SKIPPED_REASON, SITE_VALUE_CONFIRMED_REASON, SITE_VALUE_KEPT_REASON, UNCONFIRMED_SITE_VALUE_PAUSE_REASON } from "@internship-agent/domain";
import { asksForAllSchools, asksForHighSchool, schoolsAttendedLines, type EducationRow, type HighSchoolPlace, type WorkHistoryRow } from "@internship-agent/domain";
import { clipDecisionText, internshipTermAnswer, onSiteRelocationOption, pauseOptions, PAUSE_OPTIONS_MAX, questionTextOf, relocationStatementOption } from "@internship-agent/domain";
import { factDefinitions, formatMultiSelectAnswer, isMultiSelectField, MULTI_SELECT_VALUE_MAX, parseMultiSelectAnswer, SKILL_SET_FACT_KEYS, skillSetOptions, splitMultiSelectAnswer, type CandidateFactKey } from "@internship-agent/domain";
import { isTypedMultiSelectField, typedMultiSelectTerms } from "@internship-agent/domain";
import { bachelorKind, booleanOption, campusOption, checkboxAnswer, chooseDegreeOption, fieldOfStudyCategoryOption, isStandardAnswerKey, matchOfferedOption, namedSchoolRelation, promptSearchTerms, sameNameKey, sameNamedOption, standardAnswerOption, usPersonYesNoOption } from "@internship-agent/domain";
import { exportLicenseOption, neverHeldClearanceOption } from "@internship-agent/domain";
import { educationCompletionQuestion } from "@internship-agent/domain";
import { mentionsProtectedTopic, normalizeAnswerText } from "@internship-agent/domain";
import { sponsorshipListOption } from "@internship-agent/domain";
import { anyEmployerAuthorizationOption, anyEmployerAuthorizationQuestion, applicationChoiceFactKey, otherDegreeGraduationQuestion, permitQualifiedAuthorizationOptions, savedFactOptionHold, statementOptionHold } from "@internship-agent/domain";
import { aiConsentBundled, aiConsentOption, aiConsentTopic, BROWSER_FIELD_FULL_LABEL_MAX, isAiConsentFactKey, isQuestionCutOff } from "@internship-agent/domain";
import { isNotApplicableOption } from "@internship-agent/domain";

import { classifyFieldRole, classifyUploadRole, isOwnPronounsQuestion, isSensitiveRole } from "./ats/field-roles";
import { HISPANIC_CHECKBOX_REASON, RACE_ONLY_DECLINE_REASON, VETERAN_CLASSIFICATION_EMPTY_REASON, type SelfIdentificationRule } from "./ats/self-identification";
import { isHearAboutQuestion, pickHearAboutOption } from "./ats/hear-about";
import { US_STATE_NAMES_BY_CODE, usStateAlternate } from "./ats/us-states";
import { isListSearchBox, isSafeguardField, isSignupField, isUnreadQuestion, stripRequiredMarker } from "./form-recognition";
import { standingFieldDecision, textMessageConsentDecision, type StandingInputs } from "./standing-fields";

export type FieldResolution =
  | {
      status: "RESOLVED";
      key: string;
      scope: string;
      display: string;
      value: boolean | string;
      /** (Track 62) the candidate saved U.S. citizenship as Yes and this is a Yes to U.S. work authorization; it may pick the one option citizenship makes true. */
      usCitizen?: true;
      /** (Track 89) a saved on-site Yes on a U.S. posting with a saved U.S.-wide relocation Yes; it may pick the one "Yes, I will relocate …" option. */
      usRelocation?: true;
      /** (Track 177) the candidate saved No to holding a clearance and No to ever holding one; it may pick the one never-held option. */
      neverHeldClearance?: true;
      /** (Track 180) a U.S. work-authorization Yes whose candidate saved No to U.S. sponsorship; it may pick the one denial of a list whose options are all sponsorship answers. */
      usNoSponsorship?: true;
      /** (Track 205) a saved highest education level whose candidate saved Yes to full-time enrollment; a label telling a current student to select the highest degree received may then decide (fact-options.ts highestEducationOption). */
      currentlyEnrolled?: true;
    }
  | { status: "NEEDS_INPUT"; key: string | null; scope: string | null }
  | {
      status: "UNAVAILABLE";
      /** The catalog recognized the question, but no saved answer settles it (it needs confirmation, is ambiguous, or has no saved fact). */
      held?: true;
    }
  /** A saved voluntary self-identification answer matched exactly one offered option, or the race-only rule chose the list's decline option (ats/self-identification.ts). */
  | { status: "SELF_IDENTIFIED"; key: string; option: string; rule?: SelfIdentificationRule }
  /** A candidate-supplied answer from question memory, read only for questions the catalog does not map. */
  | { status: "REMEMBERED_ANSWER"; answerId: string; answer: string; answerKey: string; answerKind: "text" | "option" };

/** Contact details the candidate entered on the profile page. */
export type ContactProfile = {
  /** The name on the profile, for a single "Name" / "Full name" box. */
  fullName?: string;
  /** The preferred name the candidate entered; never derived from the legal name. */
  preferredName?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  legalFirstName?: string;
  legalLastName?: string;
  addressLine1?: string;
  addressLine2?: string;
  addressCity?: string;
  addressRegion?: string;
  addressPostalCode?: string;
  addressCountry?: string;
  phoneType?: string;
  fieldOfStudy?: string;
  /** The GPA on the profile ("3.691"); filled only into whole-label GPA fields (gpaDecision). */
  gpa?: string;
};

export type PlannerInputs = {
  profile: { email?: string; phone?: string; portfolioUrl?: string } & ContactProfile;
  /** Memory resolution per field id, computed by the orchestrator. */
  resolutions: Map<string, FieldResolution>;
  packageAnswers: Array<{ prompt: string; text: string }>;
  variantId: string | null;
  /** The candidate's stored transcript, uploaded only into transcript fields. */
  transcriptDocumentId?: string | null;
  /** The profile's education, for an education block (School, Degree, start and end month and year). */
  education?: EducationInputs;
  /** The candidate's standing consent and attestation settings; absent, consent boxes pause and signatures wait. */
  standing?: StandingInputs;
  /** The posting's places ("City, Region" or its stated text), for "are you located in or near the city" options. */
  postingLocations?: string[];
  /** The candidate's schools, for questions that name high school or ask for every school attended (the candidate's rule, 2026-11-26). */
  schools?: SchoolInputs;
  /** (Track 158) The candidate's work-history rows (planApplicationHistory().work: approved experience entries added to work history, in resume order), for Greenhouse's employment block. */
  workHistory?: WorkHistoryRow[];
  /** (Track 83, set by planAutofill) Another field on the form asks the city or ZIP/postal code. */
  addressSplit?: boolean;
  /** (Track 89) The saved internship availability window (user-saved start and end dates), for term and availability questions. */
  availability?: AvailabilityWindow;
  /** (Track 194, set by the stop re-check) The answer already given to the question a conditional Yes follow-up names, by the follow-up's field id. */
  conditionalAnswers?: ReadonlyMap<string, string>;
  /** (Track 219) The saved highest level of education completed (highest_education_completed, global, the candidate's own reusable answer), for a graduate GPA list's not-applicable option. */
  highestEducation?: string;
};

export type SchoolInputs = { rows: EducationRow[]; highSchoolPlace?: HighSchoolPlace };

export type EducationInputs = {
  school?: string;
  degree?: string;
  /** YYYY-MM, from the profile. */
  startMonth?: string;
  /** The run profile's graduation date (YYYY-MM-DD) and where it came from; absent when that profile has none. */
  graduation?: { date: string; basis: NonNullable<FillDecision["basis"]> };
  /** (Track 83, set by planAutofill) The form has a "Still Student?" box. */
  stillStudentAsked?: boolean;
  /** (Track 83, set by planAutofill) The form's Ashby education End Date year list has no option for the graduation year. */
  endYearMissing?: boolean;
  /** (Track 123, set by planAutofill) Ids of lists whose next field is an "If you selected Other, please specify" text box. */
  otherWriteIns?: string[];
};

export type AutofillPlan = {
  decisions: FillDecision[];
  pauses: PauseRecord[];
  safeguardHalt: boolean;
};

/**
 * Deterministic autofill planning. Known answers (facts, profile contact,
 * prepared package answers) become fill decisions with their basis recorded;
 * everything else pauses for the candidate or skips when optional. The
 * planner never invents a value and never routes around a safeguard.
 */
export function planAutofill(form: RecognizedForm, planned: PlannerInputs): AutofillPlan {
  const inputs = withAddressFormFlag(form, withEducationFormFlags(form, planned));
  const decisions: FillDecision[] = [];
  const pauses: PauseRecord[] = [];
  let safeguardHalt = false;

  for (const [index, field] of form.fields.entries()) {
    if (isSafeguardField(field)) {
      safeguardHalt = true;
      decisions.push(pauseDecision(field, {
        question: `This application shows a safeguard challenge ("${field.label}"). The run is halted rather than worked around.`,
        key: null,
        scope: null,
        safeguard: true
      }));
      pauses.push(pauseRecord(field, decisions[decisions.length - 1], false));
      continue;
    }
    // (Track 106) A required question the agent could not read the answer control of always pauses, whatever is saved:
    // nothing can be put on the page for it, and a submit past it would be refused by the site.
    if (isUnreadQuestion(field)) {
      decisions.push(pauseDecision(field, { question: unreadQuestionPause(field.label), key: null, scope: null, safeguard: false }));
      pauses.push(pauseRecord(field, decisions[decisions.length - 1], isSensitiveRole(classifyFieldRole(field))));
      continue;
    }
    if (isSignupField(field)) {
      decisions.push(skip(field, "A job-alert or newsletter signup box is not part of the application; it stays empty."));
      continue;
    }
    if (isListSearchBox(field)) {
      decisions.push(skip(field, "A list's search box is not a question; it stays empty."));
      continue;
    }
    const role = classifyFieldRole(field);
    // The candidate's text-message rule (standing-fields.ts) comes before the standing settings, which count every text opt-in as marketing.
    if (!isSensitiveRole(role)) {
      const texts = textMessageConsentDecision(field);
      if (texts) {
        decisions.push(texts);
        if (texts.action === "pause" && texts.pause) pauses.push(pauseRecord(field, texts, false));
        continue;
      }
    }
    // Consent, attestation, and signature fields under the candidate's standing
    // settings (standing-fields.ts). A sensitive list or radio set never reaches
    // them; a single checkbox (an EEO acknowledgment) may.
    if (!isSensitiveRole(role) || field.kind === "checkbox") {
      const standing = standingFieldDecision(field, form, inputs.standing);
      if (standing) {
        decisions.push(standing);
        if (standing.action === "pause" && standing.pause) pauses.push(pauseRecord(field, standing, false));
        continue;
      }
    }
    if (isSensitiveRole(role)) {
      // Demographic and equal-opportunity questions are filled only from the
      // candidate's saved voluntary self-identification answers, and only when
      // exactly one offered option matches (or, under the candidate's race-only
      // rule of 2026-11-26, the list's one decline option); a veteran classification
      // that the saved veteran answer leaves empty stays empty (Track 82); otherwise
      // the candidate answers in-session and nothing is stored.
      const saved = inputs.resolutions.get(field.id);
      if (saved?.status === "SELF_IDENTIFIED" && saved.rule === "veteran_classification_empty") {
        decisions.push(skip(field, VETERAN_CLASSIFICATION_EMPTY_REASON));
        continue;
      }
      // (Track 90) Oracle's single "I am Hispanic or Latino." box, checked or left empty, with one reason for both.
      if (saved?.status === "SELF_IDENTIFIED" && field.kind === "checkbox" && saved.rule === "hispanic_checkbox_empty") {
        decisions.push(skip(field, HISPANIC_CHECKBOX_REASON));
        continue;
      }
      if (saved?.status === "SELF_IDENTIFIED" && field.kind === "checkbox" && saved.rule === "hispanic_checkbox_checked") {
        decisions.push({ fieldId: field.id, action: "check", value: "true", basis: { kind: "fact", key: saved.key, scope: "global" }, reason: HISPANIC_CHECKBOX_REASON, pause: null });
        continue;
      }
      if (saved?.status === "SELF_IDENTIFIED" && (field.kind === "select" || field.kind === "radio" || (field.kind === "checkbox" && (field.options?.length ?? 0) >= 2)) &&
        field.options?.includes(saved.option)) {
        decisions.push({
          fieldId: field.id,
          action: "choose",
          value: saved.option,
          basis: { kind: "fact", key: saved.key, scope: "global" },
          reason: saved.rule === "race_only_decline" ? RACE_ONLY_DECLINE_REASON : "Your saved voluntary self-identification answer matches one of the offered options.",
          pause: null
        });
        continue;
      }
      decisions.push(pauseDecision(field, {
        question: `This looks like a demographic or equal-opportunity question ("${field.label}"). Please answer it yourself; it will not be stored.`,
        key: null,
        scope: null,
        safeguard: false
      }));
      pauses.push(pauseRecord(field, decisions[decisions.length - 1], true));
      continue;
    }
    // (Track 162) A consent box a saved AI consent answers goes to its own rule in decideField (aiConsentDecision).
    if (field.kind === "checkbox" && (field.options?.length ?? 0) < 2 && isConsentCheckbox(field.label) && !savedAiConsent(inputs.resolutions.get(field.id))) {
      // Consent to keep or process the candidate's data is theirs to give, per application: never ticked automatically.
      decisions.push(pauseDecision(field, { question: CONSENT_QUESTION, key: null, scope: null, safeguard: false }));
      pauses.push(pauseRecord(field, decisions[decisions.length - 1]!, false));
      continue;
    }
    const conditional = conditionalFollowUpDecision(field, index, form, decisions, inputs);
    if (conditional) {
      decisions.push(conditional);
      continue;
    }
    const followUp = otherFollowUpDecision(field, index > 0 ? form.fields[index - 1] : undefined, decisions, inputs.education?.school);
    if (followUp) {
      decisions.push(followUp);
      continue;
    }
    const decision = decideField(field, inputs);
    decisions.push(decision);
    if (decision.action === "pause" && decision.pause) {
      pauses.push(pauseRecord(field, decision, false));
    }
  }
  return { decisions, pauses, safeguardHalt };
}

/**
 * (Track 83) The education inputs with what the whole form says: a "Still Student?" box, an Ashby education End
 * Date year list without the graduation year, and (Track 123) the lists followed by an "If you selected other, please
 * specify" box. Unchanged when the run has no education inputs.
 */
function withEducationFormFlags(form: RecognizedForm, inputs: PlannerInputs): PlannerInputs {
  const education = inputs.education;
  if (!education) return inputs;
  const stillStudentAsked = form.fields.some(isStillStudentBox);
  const year = yearMonthOf(education.graduation?.date)?.year;
  const endYearMissing = year !== undefined && form.fields.some((field) => {
    const date = ASHBY_EDUCATION_DATE_LABEL.exec(normalizedLabel(field.label));
    return date?.[1] === "end" && date[2] === "year" && (field.options?.length ?? 0) > 0 && !field.options!.some((option) => option.trim() === year);
  });
  // (Track 123) Lists followed by an "If you selected other, please specify" box: Other plus a write-in.
  const otherWriteIns = form.fields.flatMap((field, index) => {
    const next = form.fields[index + 1];
    return (field.kind === "select" || field.kind === "radio") && next && (next.kind === "text" || next.kind === "textarea") && OTHER_FOLLOW_UP.test(normalizedLabel(next.label)) ? [field.id] : [];
  });
  if (!stillStudentAsked && !endYearMissing && otherWriteIns.length === 0) return inputs;
  return { ...inputs, education: { ...education, stillStudentAsked, endYearMissing, ...(otherWriteIns.length ? { otherWriteIns } : {}) } };
}

/** (Track 88) True when the label asks a city or ZIP/postal code, as withAddressFormFlag reads it, (Track 219) or a permanent-residence city or ZIP question. */
export function isCityOrPostalLabel(label: string): boolean {
  const normalized = normalizedLabel(label).replace(/[\s:?*]+$/, "");
  const part = permanentResidencePart(label);
  return part === "addressCity" || part === "addressPostalCode" ||
    CONTACT_LABELS.some((entry) => (entry.key === "addressCity" || entry.key === "addressPostalCode") && entry.pattern.test(normalized));
}

/** (Track 83) The inputs with `addressSplit`: whether another field on the form is labelled as a city or ZIP/postal code. */
function withAddressFormFlag(form: RecognizedForm, inputs: PlannerInputs): PlannerInputs {
  if (inputs.addressSplit) return inputs;
  const addressSplit = form.fields.some((field) => isCityOrPostalLabel(field.label));
  return addressSplit ? { ...inputs, addressSplit } : inputs;
}

const PREFIXED_ADDRESS = /^(?:permanent|mailing|home|current|residential)(?: street)? address$|^(?:(?:primary|present|permanent|mailing|home|current|residential|physical) ){1,2}address$/;
const WHOLE_ADDRESS = /^(?:full|complete) (?:(?:permanent|mailing|home|current|residential) )?address$|^(?:(?:permanent|mailing|home|current|residential) )?address \((?:street,? )?(?:including )?city,? state,? (?:and )?zip(?: code)?\)$/;
// (Track 88) "What is your address?", "What is your full permanent address?", "Please provide your current mailing address".
const ASKED_ADDRESS = /^(?:what is|please (?:provide|enter)) your (?:(?:full|complete|current|permanent|mailing|home|residential|physical|primary) ){0,3}address$/;
// (Track 88) "What is your current city, state, and ZIP code?".
const CITY_STATE_ZIP = /^(?:what is your )?(?:current )?city, state,? (?:and )?zip(?: code)?$/;

/**
 * (Track 83) An address asked whole ("Full address", "Address (City, State, Zip)", "What is your full permanent address?",
 * or a text area labelled "Address" or "Home Address") gets the profile address on one line, only when street, city,
 * state and ZIP are all on the profile. A bare "Mailing / Home / Permanent / Primary Mailing / Physical Address" or
 * "What is your address?" text box gets the street line when the form asks the city or ZIP separately, and (Track 88)
 * the whole one-line address when it does not. "What is your current city, state, and ZIP code?" gets "City, ST ZIP"
 * (Track 88). "(Home|Mailing|Permanent) Street Address" keeps the existing contact rule. Null otherwise.
 */
function addressDecision(field: BrowserField, inputs: PlannerInputs): FillDecision | null {
  if (field.widget === "autocomplete") return null;
  const label = normalizedLabel(field.label).replace(/[\s:*?]+$/, "");
  const street = / street address$/.test(label);
  const profile = inputs.profile;
  const textBox = TEXT_KINDS.has(field.kind);
  const [line1, line2, city, region, postal, country] = [profile.addressLine1, profile.addressLine2, profile.addressCity, profile.addressRegion, profile.addressPostalCode, profile.addressCountry]
    .map((part) => part?.trim() ?? "");
  const oneLine = () => {
    if (!line1 || !city || !region || !postal) return null;
    const abroad = country && matchCountryOption(country, ["United States"]) === null ? `, ${country}` : "";
    return fill(field, `${line1}${line2 ? `, ${line2}` : ""}, ${city}, ${region} ${postal}${abroad}`, { kind: "profile", field: "address" }, "The address on your profile, on one line.");
  };
  const asked = ASKED_ADDRESS.test(label);
  const whole = WHOLE_ADDRESS.test(label) || (asked && /\b(?:full|complete)\b/.test(label));
  const prefixed = !street && (PREFIXED_ADDRESS.test(label) || (asked && !whole));
  if (whole ? textBox || field.kind === "textarea" : field.kind === "textarea" && !street && (label === "address" || prefixed)) {
    return oneLine();
  }
  if (textBox && prefixed) {
    if (inputs.addressSplit) {
      return line1 ? fill(field, line1, { kind: "profile", field: "addressLine1" }, "The street line of the address on your profile (the form asks city and ZIP separately).") : null;
    }
    // (Track 88) No City or ZIP field on the form: the whole address on one line.
    return oneLine();
  }
  if (textBox && CITY_STATE_ZIP.test(label)) {
    return city && region && postal
      ? fill(field, `${city}, ${region} ${postal}`, { kind: "profile", field: "address" }, "The city, state, and ZIP code on your profile, on one line.")
      : null;
  }
  return null;
}

function decideField(field: BrowserField, inputs: PlannerInputs): FillDecision {
  const resolution = ownPronounsOnly(field, inputs.resolutions.get(field.id));
  // (Track 158) Greenhouse's employment block is answered from the saved work history before any saved-answer rule reads its labels.
  const employment = employmentDecision(field, inputs.workHistory);
  if (employment) return employment;
  // (Track 152) The statement-of-fact rules read the whole question when recognition kept one; pauses still show the label.
  const question = questionTextOf(field);
  const choiceKey = applicationChoiceFactKey(question, field.kind, field.options);
  if (choiceKey) {
    const scope = choiceKey === "conflict_of_interest" ? "global" : "country:US";
    const linked = (resolution?.status === "RESOLVED" || resolution?.status === "NEEDS_INPUT") &&
      resolution.key === choiceKey && resolution.scope === scope;
    return requiredChoicePause(field, "This application-specific choice needs your answer.", linked ? choiceKey : null, linked ? scope : null);
  }
  const aiConsent = aiConsentDecision(field, resolution, question);
  if (aiConsent) return aiConsent;
  const anyEmployer = anyEmployerAuthorizationQuestion(question);
  if (anyEmployer) {
    const linked = anyEmployer === "exact" && (resolution?.status === "RESOLVED" || resolution?.status === "NEEDS_INPUT") &&
      resolution.key === "unrestricted_us_work_authorization" && resolution.scope === "global";
    if (linked && resolution.status === "RESOLVED" && typeof resolution.value === "boolean" &&
        (field.kind === "select" || field.kind === "radio") && !field.multiple) {
      const option = anyEmployerAuthorizationOption(resolution.value, field.options ?? []);
      if (option) {
        return {
          fieldId: field.id, action: "choose", value: option, basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
          reason: "Your saved answers establish the unrestricted work-authorization option.", pause: null
        };
      }
    }
    return requiredChoicePause(field, "This unrestricted authorization question needs a matching saved answer and exactly one matching choice.",
      linked ? "unrestricted_us_work_authorization" : null, linked ? "global" : null);
  }
  if (resolution?.status === "RESOLVED" && resolution.key === "authorized_to_work" &&
      field.options && permitQualifiedAuthorizationOptions(field.options)) {
    const option = resolution.value === false ? savedYesNoOption(resolution.key, false, field.options) : null;
    if (option && (field.kind === "select" || field.kind === "radio") && !field.multiple) {
      return {
        fieldId: field.id, action: "choose", value: option, basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
        reason: "Your saved work authorization answer matches the offered No.", pause: null
      };
    }
    return requiredChoicePause(field, "The offered Yes choices require a current work permit, which your saved answers do not establish.",
      resolution.key, resolution.scope);
  }

  // (Track 111) A saved skill set (programming languages, ML frameworks) answers only a multi-select question.
  if (resolution?.status === "RESOLVED" && SKILL_SET_FACT_KEYS.has(resolution.key) && !isMultiSelectField(field)) {
    return field.required
      ? pauseDecision(field, { question: `How should "${field.label}" be answered?`, key: null, scope: null, safeguard: false })
      : skip(field, "Optional field with no known answer stays empty.");
  }

  // A question that names high school or asks for every school comes first, so the contact and college rules never answer it; it returns null for every other label, so field-of-study and current-location lists still reach profileListDecision below.
  const school = schoolQuestionDecision(field, inputs.schools, resolution, inputs.standing?.today);
  if (school) return school;
  // (Track 195) An education entry's "Did you Graduate?" follows the saved graduation date, whatever the site shows.
  const graduatedEntry = graduatedEntryDecision(field, inputs.education, inputs.standing?.today);
  if (graduatedEntry) return graduatedEntry;
  // (Track 124) A graduation date asked for a master's or doctoral degree is not a bachelor's student's saved graduation date.
  if (resolution?.status === "RESOLVED" && resolution.key === "graduation_date" &&
    otherDegreeGraduationQuestion(question, inputs.education?.degree && bachelorKind(inputs.education.degree) ? "bachelor" : null)) {
    return field.required
      ? pauseDecision(field, { question: `"${field.label}" asks about a degree other than yours, so your saved graduation date is not used for it. How should it be answered?`, key: resolution.key, scope: resolution.scope, safeguard: false, heldByRule: true })
      : skip(field, "An optional graduation question about another degree stays empty.");
  }

  if (isHearAboutQuestion(field.label)) {
    const saved = resolution?.status === "RESOLVED" && resolution.key === "how_heard" ? resolution : null;
    // A list, radio set, or checkbox group (Greenhouse's "LinkedIn / Glassdoor / Indeed / …" boxes) is one question.
    if ((field.kind === "select" || field.kind === "radio" || field.kind === "checkbox") && field.options?.length) {
      const option = pickHearAboutOption(field.options, `${field.id}|${field.options.join("|")}`, saved?.display ?? null);
      if (option) {
        return {
          fieldId: field.id,
          action: "choose",
          value: option,
          basis: saved ? { kind: "fact", key: saved.key, scope: saved.scope } : null,
          reason: "Your rule for “How did you hear about us?”: your saved answer, else a job board, else LinkedIn, else another board, N/A, Other, or any non-referral option.",
          pause: null
        };
      }
      return requiredChoicePause(field, "None of the offered sources matches your application-source rule.", saved?.key ?? null, saved?.scope ?? null);
    } else if (field.currentValue && !field.options?.length) {
      // A Workday prompt that already shows a pick is read without its options: keep it.
      return keepShown(field, resolution);
    }
  }

  const address = addressDecision(field, inputs);
  if (address) return address;
  // (Track 219) A permanent residence asked one part at a time takes that part of the profile address.
  const residence = permanentResidenceDecision(field, inputs.profile);
  if (residence) return residence;
  const surveyCountry = surveyCountryDecision(field, inputs.profile);
  if (surveyCountry) return surveyCountry;

  const contact = contactValue(field.label, inputs.profile);
  // A phone question asked as a number box (an Ashby Number question labelled "Phone", Track 67) takes the profile
  // phone's digits only: a number box takes no "+", spaces, brackets, or dashes. Fewer than 7 or more than 15 digits is no phone.
  if (contact?.key === "phone" && field.kind === "number" && field.widget !== "autocomplete") {
    const digits = contact.value.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      return fill(field, digits, { kind: "profile", field: "phone" }, "The phone number on your profile, digits only (this box takes only numbers).");
    }
  }
  // (Track 79) A profile link, name, or address line asked in a text area ("LinkedIn Profile" as a textarea) is typed like a text box.
  const contactArea = contact !== null && field.kind === "textarea" && field.widget !== "autocomplete" && TEXTAREA_CONTACT_KEYS.has(contact.key) &&
    !(contact.key === "addressLine1" && contact.label === "address");
  if (contact && (TEXT_KINDS.has(field.kind) || contactArea || field.kind === "select" || field.kind === "radio")) {
    // A phone-country picker that already shows the profile's country ("🇺🇸 (+1) United States of America") is
    // kept, never retyped: typing into it first clears the country it shows (Track 37). A bare "+1" names no country.
    if (contact.key === "addressCountry" && field.currentValue && matchCountryOption(contact.value, [field.currentValue])) {
      return keepShown(field, resolution, { kind: "profile", field: "addressCountry" });
    }
    if (field.widget === "autocomplete") {
      // A Country type-ahead searches by the country's name: a "US" / "USA" profile value types "United States".
      // (Track 103) A City list whose rows read "<City>, <County>, <ST>" (Oracle's 500-row geography list, searched by the
      // typed text) is matched with the profile state, so the one row naming both is picked (the executor types only the city);
      // any other City type-ahead types the city alone. (Track 197) So is one whose rows read "<City>, <ST>" (Lazard's tenant).
      const region = inputs.profile.addressRegion?.trim();
      const geographyCity = contact.key === "addressCity" && field.kind === "select" && Boolean(region)
        && Boolean(field.options?.some((option) => option.split(",").length >= 2));
      // (Track 104) A ZIP list whose rows read "<ZIP>, <City>, <County>, <ST>" (Oracle's geography list; some tenants list several
      // places for one ZIP) is matched with the profile city, so the row naming the saved city is picked (the executor types only the ZIP).
      const city = inputs.profile.addressCity?.trim();
      const geographyZip = contact.key === "addressPostalCode" && field.kind === "select" && Boolean(city)
        && Boolean(field.options?.some((option) => option.split(",").length >= 3));
      const typed = contact.key === "addressCountry" && US_COUNTRY_KEYS.has(countryKey(contact.value)) ? "United States"
        : geographyCity ? `${contact.value}, ${region}` : geographyZip ? `${contact.value}, ${city}` : typeAheadText(contact, field.options);
      return suggest(field, typed, { kind: "profile", field: contact.key });
    }
    if (TEXT_KINDS.has(field.kind) || contactArea) return fill(field, contact.value, { kind: "profile", field: contact.key }, "Contact details from your profile.");
    const match = field.options?.find((option) => option.toLocaleLowerCase("en-US") === contact.value.toLocaleLowerCase("en-US"))
      ?? dialCodeOption(contact.value, field.options ?? [])
      ?? (contact.key === "addressCountry" ? matchCountryOption(contact.value, field.options ?? []) ?? undefined : undefined)
      ?? (contact.key === "addressRegion" ? stateOption(contact.value, field.options ?? []) : undefined)
      ?? (contact.key === "phoneType" ? phoneTypeOption(contact.value, field.options ?? []) : undefined)
      ?? (contact.key === "addressPostalCode" ? zipPlaceOption(contact.value, inputs.profile.addressCity, field.options ?? []) : undefined)
      ?? (contact.key === "addressCity" ? cityPlaceOption(contact.value, inputs.profile.addressRegion, field.options ?? []) : undefined);
    if (match) {
      return { fieldId: field.id, action: "choose", value: match, basis: { kind: "profile", field: contact.key }, reason: "Contact details from your profile.", pause: null };
    }
    const listed = profileListDecision(field, contact, inputs.profile);
    if (listed) return listed;
    return pauseDecision(field, {
      question: `Your profile says "${contact.value}" for "${field.label}", which is not one of its options. Which option should be chosen?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }

  const education = educationDecision(field, inputs.education, inputs.standing?.today, inputs.availability);
  if (education) return education;
  const gpa = gpaDecision(field, inputs.profile.gpa);
  if (gpa) return gpa;
  const scale = gpaScaleDecision(field, inputs.profile.gpa);
  if (scale) return scale;
  // (Track 219) A graduate GPA list takes its one not-applicable option when no graduate study is saved.
  const graduateGpa = graduateGpaNotApplicableDecision(field, inputs);
  if (graduateGpa) return graduateGpa;
  const csMajor = csMajorDecision(field, inputs);
  if (csMajor) return csMajor;
  const namedSchool = namedSchoolDecision(field, inputs, resolution);
  if (namedSchool) return namedSchool;
  // (Track 89) A term or availability question answered from the saved availability window.
  const term = internshipTermAnswer(field, inputs.availability);
  if (term) {
    return term.action === "fill"
      ? fill(field, term.value, AVAILABILITY_BASIS, term.reason)
      : { fieldId: field.id, action: term.action, value: term.value, basis: AVAILABILITY_BASIS, reason: term.reason, pause: null };
  }

  if (field.kind === "email") {
    if (inputs.profile.email) {
      return fill(field, inputs.profile.email, { kind: "profile", field: "email" }, "Profile email address.");
    }
    return pauseDecision(field, {
      question: `What email address should be used for "${field.label}"?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  if (field.kind === "tel") {
    if (inputs.profile.phone) {
      return fill(field, inputs.profile.phone, { kind: "profile", field: "phone" }, "Profile phone number.");
    }
    return pauseDecision(field, {
      question: `What phone number should be used for "${field.label}"?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  if (field.widget === "autocomplete" && field.kind !== "select") {
    // A type-ahead takes only a known value typed in and a matching suggestion picked.
    if (resolution?.status === "RESOLVED" && typeof resolution.value === "string") {
      const year = graduationYearDecision(field, resolution) ?? graduationTextDecision(field, resolution);
      if (year) return year;
      // (Track 141) A saved highest education level is never typed into a type-ahead; it waits by its rule.
      const highest = resolution.key === "highest_education_completed" ? factOptionDecision(field, resolution, inputs) : null;
      if (highest) return highest;
      return suggest(field, resolution.display, { kind: "fact", key: resolution.key, scope: resolution.scope });
    }
    if (resolution?.status === "REMEMBERED_ANSWER") return rememberedSuggestion(field, resolution);
    if (!field.required) return skip(field, "Optional field with no known answer stays empty.");
    return pauseDecision(field, {
      question: `How should "${field.label}" be answered?`,
      key: resolution?.status === "NEEDS_INPUT" ? resolution.key : null,
      scope: resolution?.status === "NEEDS_INPUT" ? resolution.scope : null,
      safeguard: false,
      ...(resolution?.status === "NEEDS_INPUT" && resolution.key ? { heldByRule: true as const } : {})
    });
  }
  if (field.kind === "file") {
    const role = classifyUploadRole(field.label, field.id);
    if (role === "resume") {
      if (inputs.variantId) {
        return {
          fieldId: field.id,
          action: "upload",
          value: null,
          basis: { kind: "variant", variantId: inputs.variantId },
          reason: "Uploads the prepared resume variant.",
          pause: null
        };
      }
      return pauseDecision(field, {
        question: `"${field.label}" asks for your resume. Upload it on the profile page, then start the run again.`,
        key: null,
        scope: null,
        safeguard: false
      });
    }
    if (role === "transcript" && inputs.transcriptDocumentId) {
      return {
        fieldId: field.id,
        action: "upload",
        value: null,
        basis: { kind: "candidate_document", documentId: inputs.transcriptDocumentId },
        reason: "Uploads your transcript (PDF, checksum-verified).",
        pause: null
      };
    }
    // An optional cover letter or other document stays empty; only a required one waits for the candidate.
    // A resume is NEVER skipped, whether marked required or optional (handled above).
    if (!field.required && role !== "transcript") {
      return skip(field, OPTIONAL_UPLOAD_SKIPPED_REASON);
    }
    return pauseDecision(field, {
      question: role === "transcript"
        ? `"${field.label}" asks for your transcript. Upload it on the profile page, then start the run again.`
        : `"${field.label}" asks for a document the agent does not upload. Attach it yourself in the application.`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  if (isMultiSelectField(field)) {
    const multi = multiSelectDecision(field, resolution);
    if (multi) return multi;
  }
  if (field.kind === "checkbox" && (field.options?.length ?? 0) >= 2) {
    // (Track 111) A checkbox group takes several options; a saved single answer still picks one, and a saved set (multiSelectDecision, above) picks every matching option.
    if (resolution?.status === "RESOLVED") {
      const wanted = resolution.display.toLocaleLowerCase("en-US");
      const matches = field.options!.filter((option) => option.toLocaleLowerCase("en-US") === wanted);
      // (Track 83) a saved ACT "not taken" never picks a literal "No" option; (Track 141) a saved highest education level answers only by its rule.
      if (matches.length === 1 && resolution.key !== "act_taken" && resolution.key !== "highest_education_completed") {
        return {
          fieldId: field.id,
          action: "choose",
          value: matches[0]!,
          basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
          reason: "A remembered fact matches one of the offered options.",
          pause: null
        };
      }
      // (Track 82) Saved pronouns pick a longer option of a checkbox group ("He/him/his"), as on a list.
      const pronoun = resolution.key === "pronouns" ? matchPronounOption(resolution.display, field.options!) : undefined;
      if (pronoun) {
        return {
          fieldId: field.id,
          action: "choose",
          value: pronoun,
          basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
          reason: "A remembered fact matches one of the offered options.",
          pause: null
        };
      }
      // (Track 79) A checkbox group gets the same option rules as a list: a term, range, or comparison for the
      // graduation date, a standard answer's option, and a sentence Yes/No ("Yes, I am at least 18 years of age.").
      const picked = factOptionDecision(field, resolution, inputs);
      if (picked) return picked;
      const option = standardAnswerOption(resolution.key, resolution.value, field.options!) ?? savedYesNoOption(resolution.key, resolution.value, field.options!);
      if (option) {
        return {
          fieldId: field.id,
          action: "choose",
          value: option,
          basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
          reason: "A remembered fact matches one of the offered options.",
          pause: null
        };
      }
    }
    if (resolution?.status === "REMEMBERED_ANSWER") {
      const option = matchOfferedOption(field.options!, resolution.answer);
      if (option) {
        return {
          fieldId: field.id,
          action: "choose",
          value: option,
          basis: { kind: "question_answer", answerId: resolution.answerId },
          reason: "Your saved answer to this question matches one of the offered options.",
          pause: null
        };
      }
      // The pause never echoes the saved answer.
      return pauseDecision(field, {
        question: `Your saved answer to "${field.label}" is not one of its options. How should it be answered?`.slice(0, 500),
        key: null,
        scope: null,
        safeguard: false
      });
    }
    if (field.currentValue) {
      return keepShown(field, resolution);
    }
    if (!field.required) return skip(field, "Optional choice with no known answer stays untouched.");
    // (Track 140) Why a resolved saved fact deliberately picks none of a checkbox group's options, if a rule says so.
    const held = resolution?.status === "RESOLVED" && field.options
      ? savedFactOptionHold({ key: resolution.key, value: resolution.value, question, options: field.options, window: inputs.availability })
      : null;
    const heldKey = resolution?.status === "RESOLVED" && held ? resolution.key : null;
    const heldScope = resolution?.status === "RESOLVED" && held ? resolution.scope : null;
    return pauseDecision(field, {
      question: `How should "${field.label}" be answered?`,
      key: resolution?.status === "NEEDS_INPUT" ? resolution.key : heldKey,
      scope: resolution?.status === "NEEDS_INPUT" ? resolution.scope : heldScope,
      safeguard: false,
      ...((resolution?.status === "NEEDS_INPUT" && resolution.key) || held ? { heldByRule: true as const } : {})
    });
  }
  if (field.kind === "checkbox") {
    if (resolution?.status === "REMEMBERED_ANSWER" && !field.options?.length) {
      const box = checkboxAnswer(resolution.answer);
      if (box === "Yes") {
        return {
          fieldId: field.id,
          action: "check",
          value: "true",
          basis: { kind: "question_answer", answerId: resolution.answerId },
          reason: "Your saved answer to this question checks this box.",
          pause: null
        };
      }
      if (box === "No") return skip(field, "Your saved answer to this question leaves this box unchecked.");
    }
    if (resolution?.status === "RESOLVED" && resolution.value === true) {
      return {
        fieldId: field.id,
        action: "check",
        value: "true",
        basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
        reason: "A remembered fact affirms this checkbox.",
        pause: null
      };
    }
    if (resolution?.status === "NEEDS_INPUT") {
      return pauseDecision(field, {
        question: `How should "${field.label}" be answered?`,
        key: resolution.key,
        scope: resolution.scope,
        safeguard: false,
        ...(resolution.key ? { heldByRule: true as const } : {})
      });
    }
    if (!field.required) {
      return skip(field, "Optional checkbox with no known answer stays untouched.");
    }
    return pauseDecision(field, {
      question: `How should "${field.label}" be answered?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }

  if (resolution?.status === "RESOLVED") {
    const year = graduationYearDecision(field, resolution) ?? graduationTextDecision(field, resolution);
    if (year) return year;
    const start = startDateDecision(field, resolution);
    if (start) return start;
    const picked = factOptionDecision(field, resolution, inputs);
    if (picked) return picked;
    if (field.widget === "autocomplete" && field.kind === "select") {
      // A searched list whose options were read on opening types the option as the site shows it.
      const offered = field.options?.length
        ? field.options.find((option) => option.toLocaleLowerCase("en-US") === resolution.display.toLocaleLowerCase("en-US"))
          ?? (resolution.key === "pronouns" ? matchPronounOption(resolution.display, field.options) : undefined)
          ?? (standardAnswerOption(resolution.key, resolution.value, field.options) ?? undefined)
        : undefined;
      if (offered === undefined && resolution.key === "county" && typeof resolution.value === "string") {
        // (Track 103) A saved county not among the rows read (Oracle's geography list searched by the typed text) is typed "<County>, <ST>".
        const region = profileRegionCode(inputs.profile.addressRegion);
        const name = resolution.value.trim().replace(/\s+(?:county|parish)$/i, "").trim();
        if (region && name) return suggest(field, `${name}, ${region}`, { kind: "fact", key: resolution.key, scope: resolution.scope });
      }
      if (offered === undefined) {
        const citizen = citizenOption(field, resolution);
        if (citizen) return suggest(field, citizen, CITIZEN_BASIS);
      }
      return suggest(field, offered ?? resolution.display, { kind: "fact", key: resolution.key, scope: resolution.scope });
    }
    if ((field.kind === "select" || field.kind === "radio") && field.options) {
      // (Track 152) A statement-of-fact answer that does not settle the question as asked (export-screening willingness,
      // acknowledgment-only options, a no-conflict option speaking for family) holds before any option is matched.
      const statementHold = statementOptionHold({ key: resolution.key, value: resolution.value, question, options: field.options });
      if (statementHold) {
        return pauseDecision(field, {
          question: `The saved answer does not settle "${field.label}" as asked. How should it be answered?`,
          key: resolution.key,
          scope: resolution.scope,
          safeguard: false,
          heldByRule: true
        });
      }
      const match = field.options.find((option) =>
        option.toLocaleLowerCase("en-US") === resolution.display.toLocaleLowerCase("en-US")
      ) ?? (resolution.key === "pronouns" ? matchPronounOption(resolution.display, field.options) : undefined)
        ?? (standardAnswerOption(resolution.key, resolution.value, field.options) ?? undefined)
        ?? (usPersonYesNoOption(question, resolution.key, resolution.value, field.options) ?? undefined)
        ?? (exportLicenseOption(question, resolution.key, resolution.value, field.options) ?? undefined)
        ?? (resolution.neverHeldClearance && resolution.key === "holds_security_clearance" && resolution.value === false ? (neverHeldClearanceOption(field.options) ?? undefined) : undefined)
        ?? (savedYesNoOption(resolution.key, resolution.value, field.options) ?? undefined);
      if (!match) {
        const citizen = citizenOption(field, resolution);
        if (citizen) return { fieldId: field.id, action: "choose", value: citizen, basis: CITIZEN_BASIS, reason: CITIZEN_OPTION_REASON, pause: null };
      }
      if (!match && resolution.usNoSponsorship && resolution.value === true) {
        const denial = sponsorshipListOption(field.options, resolution.usCitizen === true);
        if (denial) {
          return { fieldId: field.id, action: "choose", value: denial, basis: { kind: "fact", key: "requires_sponsorship", scope: "country:US" }, reason: `Every option is about sponsorship, and your saved sponsorship answer picks "${denial}".`, pause: null };
        }
      }
      if (!match && resolution.usRelocation && resolution.value === true) {
        const moving = onSiteRelocationOption(field.options, inputs.availability);
        if (moving) {
          return { fieldId: field.id, action: "choose", value: moving, basis: { kind: "fact", key: resolution.key, scope: resolution.scope }, reason: "You are open to on-site work and willing to relocate anywhere in the U.S. (your saved answers).", pause: null };
        }
      }
      // (Track 211) A list with no Yes or No option: the one relocation statement for a saved relocation Yes, or for a saved on-site
      // Yes with a saved U.S.-wide relocation Yes; held by rule when a living-nearby option is offered and the candidate may live near.
      if (!match && resolution.value === true && (resolution.key === "willing_to_relocate" || (resolution.key === "work_arrangement" && resolution.usRelocation))) {
        const stated = relocationStatementOption(field.options, { mayLiveNear: mayLiveNearPosting(inputs) });
        if (stated && "option" in stated) {
          return {
            fieldId: field.id,
            action: "choose",
            value: stated.option,
            basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
            reason: resolution.key === "willing_to_relocate"
              ? "You are willing to relocate (your saved answer); the other options say you live nearby, work remotely, or will not relocate, which your saved answers do not say."
              : "You are open to on-site work and willing to relocate anywhere in the U.S. (your saved answers); the other options say you live nearby, work remotely, or will not relocate.",
            pause: null
          };
        }
        if (stated) {
          return pauseDecision(field, {
            question: isStandardAnswerKey(resolution.key)
              ? `The saved answer is not among the options for "${field.label}". How should it be answered?`
              : `The remembered answer is "${resolution.display}", which is not among the options for "${field.label}". How should it be answered?`,
            key: resolution.key,
            scope: resolution.scope,
            safeguard: false,
            heldByRule: true
          });
        }
      }
      // (Track 124) Why the saved fact deliberately picks none of the options, if a rule says so; the board then files the question as the candidate's.
      const held = match ? null : savedFactOptionHold({ key: resolution.key, value: resolution.value, question, options: field.options, window: inputs.availability });
      if (!match && isStandardAnswerKey(resolution.key)) {
        // A legal or background answer is never echoed in the pause.
        return pauseDecision(field, {
          question: `The saved answer is not among the options for "${field.label}". How should it be answered?`,
          key: resolution.key,
          scope: resolution.scope,
          safeguard: false,
          ...(held ? { heldByRule: true as const } : {})
        });
      }
      if (!match) {
        return pauseDecision(field, {
          question: `The remembered answer is "${resolution.display}", which is not among the options for "${field.label}". How should it be answered?`,
          key: resolution.key,
          scope: resolution.scope,
          safeguard: false,
          ...(held ? { heldByRule: true as const } : {})
        });
      }
      return {
        fieldId: field.id,
        action: "choose",
        value: match,
        basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
        reason: "A remembered fact matches one of the offered options.",
        pause: null
      };
    }
    return fill(field, resolution.display, { kind: "fact", key: resolution.key, scope: resolution.scope }, "A remembered fact answers this field.");
  }
  if (resolution?.status === "NEEDS_INPUT") {
    return pauseDecision(field, {
      question: `How should "${field.label}" be answered?`,
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false,
      ...(resolution.key ? { heldByRule: true as const } : {})
    });
  }
  if (resolution?.status === "REMEMBERED_ANSWER") {
    const reused = rememberedAnswerDecision(field, resolution);
    if (reused) return reused;
  }

  const packaged = matchPackageAnswer(field, inputs.packageAnswers);
  if (packaged) {
    return fill(field, packaged.text, { kind: "package-answer", prompt: packaged.prompt }, "The verified application package answers this field.");
  }
  if (field.currentValue) {
    // Nothing known says otherwise: leave what the site shows (a default or a
    // saved draft) exactly as it is; the candidate sees it at review.
    return keepShown(field, resolution);
  }
  if (!field.required) {
    return skip(field, "Optional field with no known answer stays empty.");
  }
  return pauseDecision(field, {
    question: `How should "${field.label}" be answered?`,
    key: null,
    scope: null,
    safeguard: false
  });
}

/** A saved question-memory answer: an exactly matching option, or verbatim text; never a guess. */
function rememberedAnswerDecision(
  field: BrowserField,
  resolution: Extract<FieldResolution, { status: "REMEMBERED_ANSWER" }>
): FillDecision | null {
  const basis = { kind: "question_answer" as const, answerId: resolution.answerId };
  // (Track 174) Workday's skills prompt searches each item of the saved answer.
  if (isTypedMultiSelectField(field)) return typedMultiSelectDecision(field, resolution);
  // A type-ahead (also a react-select list, whose answer is stored as an option) takes the saved answer typed into its suggestions.
  if (field.widget === "autocomplete") return rememberedSuggestion(field, resolution);
  if (field.kind === "select" || field.kind === "radio") {
    if (!field.options?.length) return null;
    const option = matchOfferedOption(field.options, resolution.answer);
    if (option) {
      return {
        fieldId: field.id,
        action: "choose",
        value: option,
        basis,
        reason: "Your saved answer to this question matches one of the offered options.",
        pause: null
      };
    }
    // The pause never echoes the saved answer.
    return pauseDecision(field, {
      question: `Your saved answer to "${field.label}" is not one of its options. How should it be answered?`.slice(0, 500),
      key: null,
      scope: null,
      safeguard: false
    });
  }
  if (resolution.answerKind === "text" && ["text", "textarea", "number", "url", "date"].includes(field.kind)) {
    return fill(field, resolution.answer, basis, "Your saved answer to this question.");
  }
  return null;
}

/** (Track 174) Why a typed multi-select takes, or leaves alone, the saved answer's items. */
export const TYPED_MULTI_SELECT_REASON = "Your saved answer's items, each searched in the site's list; an item the list does not offer is left out.";
export const TYPED_MULTI_SELECT_OPTIONAL_REASON = "Optional search list: your saved answer is entered only where the site requires this field.";

/**
 * (Track 174) Workday's required skills prompt takes the saved question-memory
 * answer's items (typedMultiSelectTerms), each searched and picked by the
 * filler; an optional one stays untouched (one already showing items keeps
 * today's path). An answer that is not a list pauses without echoing it.
 */
function typedMultiSelectDecision(
  field: BrowserField,
  resolution: Extract<FieldResolution, { status: "REMEMBERED_ANSWER" }>
): FillDecision | null {
  if (!field.required) return field.currentValue ? null : skip(field, TYPED_MULTI_SELECT_OPTIONAL_REASON);
  const terms = typedMultiSelectTerms(resolution.answer);
  if (!terms) {
    return pauseDecision(field, {
      question: `Your saved answer to "${field.label}" is not a list of items to search for. How should it be answered?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  return {
    fieldId: field.id,
    action: "choose",
    value: formatMultiSelectAnswer(terms),
    values: terms,
    basis: { kind: "question_answer", answerId: resolution.answerId },
    reason: TYPED_MULTI_SELECT_REASON,
    pause: null
  };
}

/** A saved question-memory answer typed into a type-ahead; the executor picks the matching suggestion (matchSuggestion). */
function rememberedSuggestion(
  field: BrowserField,
  resolution: Extract<FieldResolution, { status: "REMEMBERED_ANSWER" }>
): FillDecision {
  return {
    fieldId: field.id,
    action: "choose",
    value: resolution.answer,
    basis: { kind: "question_answer", answerId: resolution.answerId },
    reason: "Your saved answer, typed into the site's suggestion list.",
    pause: null
  };
}

/** A saved fact whose value picks an offered option by a rule (packages/domain fact-options.ts); the salary rule is never typed or suggested. */
/** (Track 162) A saved AI screening or interview recording consent resolved for this field. */
function savedAiConsent(resolution: FieldResolution | undefined): boolean {
  return resolution?.status === "RESOLVED" && isAiConsentFactKey(resolution.key);
}

const NEGATED_CONSENT_BOX = /\b(?:do not|don'?t|not) (?:consent|agree|wish|want)\b|\bopt[- ]?out\b|\bdecline\b|\bobject\b/i;

/**
 * (Track 162, the candidate's decision 2026-12-05: "I do consent to AI screening and AI interview recording.") A saved
 * ai_screening_consent or ai_interview_recording_consent answers a consent question only about its own topic
 * (aiConsentTopic, read on the whole question): a single box is checked for a Yes (an optional one stays unchecked for a
 * No, a required one pauses), and a list or radio set takes its one consent or decline option (aiConsentOption). The
 * exact question text goes into the decision basis, so the timeline logs it. A cut-off question, a bundled consent
 * (biometrics, training, other jobs), a negated box, an option naming a bundled consent, or any other field kind
 * pauses. Null when no saved AI consent is resolved for the field.
 */
function aiConsentDecision(field: BrowserField, resolution: FieldResolution | undefined, question: string): FillDecision | null {
  if (resolution?.status !== "RESOLVED" || !isAiConsentFactKey(resolution.key) || typeof resolution.value !== "boolean") return null;
  const held = pauseDecision(field, { question: `How should "${field.label}" be answered?`, key: resolution.key, scope: resolution.scope, safeguard: false, heldByRule: true });
  const expected = resolution.key === "ai_screening_consent" ? "ai_screening" : "ai_interview_recording";
  if (isQuestionCutOff(field) || aiConsentTopic(question) !== expected) return held;
  const basis = { kind: "fact" as const, key: resolution.key, scope: resolution.scope, statement: question.slice(0, BROWSER_FIELD_FULL_LABEL_MAX) };
  const what = resolution.key === "ai_screening_consent" ? "AI screening" : "interview recording";
  const reason = resolution.value
    ? `Consented under your saved ${what} answer (your decision, 2026-12-05).`
    : `Declined under your saved ${what} answer.`;
  const options = field.options ?? [];
  if (field.kind === "checkbox" && options.length < 2) {
    if (options.some((option) => aiConsentBundled(option))) return held;
    if (resolution.value) {
      if (NEGATED_CONSENT_BOX.test(question)) return held;
      return { fieldId: field.id, action: "check", value: "true", basis, reason, pause: null };
    }
    return field.required ? held : skip(field, `${reason} The box stays unchecked.`);
  }
  if ((field.kind === "select" || field.kind === "radio") && !field.multiple) {
    const option = aiConsentOption(resolution.value, options);
    if (!option) return held;
    return { fieldId: field.id, action: "choose", value: option, basis, reason, pause: null };
  }
  return held;
}

function factOptionDecision(field: BrowserField, resolution: Extract<FieldResolution, { status: "RESOLVED" }>, inputs: PlannerInputs): FillDecision | null {
  if (!FACT_OPTION_KEYS.has(resolution.key)) return null;
  const basis = { kind: "fact" as const, key: resolution.key, scope: resolution.scope };
  const listed = ((field.kind === "select" || field.kind === "radio") && field.widget !== "autocomplete" && field.options?.length) ||
    (field.kind === "checkbox" && (field.options?.length ?? 0) >= 2) ? field.options! : null;
  // A combined "located near the city, or relocate at your own expense?" list is decided only by its rule:
  // its plain "No" would also deny living near the city, so a saved No never picks it.
  const relocation = resolution.key === "willing_to_relocate_at_own_expense";
  // (Track 83) A saved "did not take the ACT" picks only a "did not take" option; its "No" is never chosen or typed.
  const actTaken = resolution.key === "act_taken";
  // (Track 141) A saved highest education level answers only through its rule (fact-options.ts highestEducationOption).
  const highestEducation = resolution.key === "highest_education_completed";
  const graduationAhead = Boolean(inputs.education?.graduation?.date && inputs.standing?.today && inputs.education.graduation.date > inputs.standing.today);
  const exact = !relocation && !actTaken && !highestEducation && listed?.some((option) => option.toLocaleLowerCase("en-US") === resolution.display.toLocaleLowerCase("en-US"));
  const picked = listed && !exact ? factOption(resolution.key, resolution.value, listed, {
    today: inputs.standing?.today,
    nearPosting: samePlace(contactField("currentLocation", inputs.profile), inputs.postingLocations),
    degreeLevel: inputs.education?.degree && bachelorKind(inputs.education.degree) ? "bachelor" : null,
    question: questionTextOf(field),
    closest: /\b(?:closest|nearest)\b/.test(normalizedLabel(questionTextOf(field))),
    regionCode: profileRegionCode(inputs.profile.addressRegion),
    window: inputs.availability,
    citizen: resolution.usCitizen === true,
    enrolled: resolution.currentlyEnrolled === true,
    graduationAhead
  }) : null;
  if (picked) return { fieldId: field.id, action: "choose", value: picked.option, basis, reason: picked.reason, pause: null };
  // (Track 141) A saved highest education level answers only through its rule: a list's one option naming it while the run's
  // graduation date is ahead, or a text box then; anything else waits for the candidate with heldByRule, never echoing the level.
  if (highestEducation) {
    // (Track 216) An education-completion question ("Do you have a high school diploma or GED?") in a text box is never typed the level.
    if (graduationAhead && !listed && (TEXT_KINDS.has(field.kind) || field.kind === "textarea") && field.widget !== "autocomplete" && !educationCompletionQuestion(questionTextOf(field))) {
      return fill(field, resolution.display, basis, "Your saved highest level of education completed.");
    }
    return pauseDecision(field, {
      question: `Your saved highest level of education does not settle "${field.label}" (another offered option may also fit, or your graduation date has passed). How should it be answered?`,
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false,
      heldByRule: true
    });
  }
  // (Track 87) An "at least one previous internship" Yes/No takes Yes or No from the saved count, never the count itself:
  // a text box gets the word, and a list or other control without its one Yes or No option pauses.
  const threshold = resolution.key === "prior_internships_count" ? priorInternshipThreshold(questionTextOf(field)) : null;
  if (threshold !== null && typeof resolution.value === "string" && /^\d{1,2}$/.test(resolution.value)) {
    if (!listed && (TEXT_KINDS.has(field.kind) || field.kind === "textarea") && field.widget !== "autocomplete") {
      return fill(field, Number(resolution.value) >= threshold ? "Yes" : "No", basis, "Read from your saved number of previous internships.");
    }
    return pauseDecision(field, {
      question: `The saved answer is not among the options for "${field.label}". How should it be answered?`,
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false
    });
  }
  // (Track 79) Which test a saved score is for: only its own "SAT" / "ACT" option, never the score typed or echoed.
  if ((resolution.key === "sat_score" || resolution.key === "act_score") && isStandardizedTestTypeQuestion(questionTextOf(field))) {
    return pauseDecision(field, {
      question: `No single option of "${field.label}" names the test your saved score is for. How should it be answered?`,
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false
    });
  }
  if ((resolution.key === "salary_expectation_rule" || actTaken || (relocation && listed)) && !exact) {
    return pauseDecision(field, {
      question: `The saved answer is not among the options for "${field.label}". How should it be answered?`,
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false
    });
  }
  return null;
}

/** (Track 83) The profile's state as a two-letter code ("CA", or "California" read as CA); undefined otherwise. */
function profileRegionCode(region: string | undefined): string | undefined {
  const text = region?.trim();
  if (!text) return undefined;
  if (/^[a-z]{2}$/i.test(text)) return text.toUpperCase();
  const code = usStateAlternate(text);
  return code && /^[a-z]{2}$/i.test(code) ? code.toUpperCase() : undefined;
}

/** (Track 211) The U.S. state a posting place names ("Mount Laurel, NJ" → NJ, "Boston, Massachusetts, United States" → MA, "Washington, United States" → WA); undefined when its last piece after the country is no U.S. state. */
function postingPlaceRegion(place: string): string | undefined {
  const pieces = place.split(",").map((piece) => piece.trim())
    .filter((piece) => piece && !/^(?:united states(?: of america)?|usa?|u\.s\.a?\.?)$/i.test(piece));
  const code = profileRegionCode(pieces.at(-1));
  return code && US_STATE_NAMES_BY_CODE[code] ? code : undefined;
}

/** (Track 211) Whether the candidate may live near the posting: true unless the saved address's U.S. state is known and every posting place names another U.S. state (also true when the profile's current location is the posting's one place). */
function mayLiveNearPosting(inputs: PlannerInputs): boolean {
  if (samePlace(contactField("currentLocation", inputs.profile), inputs.postingLocations)) return true;
  const home = profileRegionCode(inputs.profile.addressRegion);
  const places = inputs.postingLocations ?? [];
  if (!home || !US_STATE_NAMES_BY_CODE[home] || places.length === 0) return true;
  return places.some((place) => {
    const region = postingPlaceRegion(place);
    return region === undefined || region === home;
  });
}

/** A graduation date asked for as a year only ("Expected graduation year"): the year option, or the year typed. */
function graduationYearDecision(field: BrowserField, resolution: Extract<FieldResolution, { status: "RESOLVED" }>): FillDecision | null {
  if (resolution.key !== "graduation_date" || typeof resolution.value !== "string") return null;
  const date = /^(\d{4})-\d{2}-\d{2}$/.exec(resolution.value);
  const label = normalizedLabel(field.label);
  if (!date || !/\byear\b/.test(label) || /\b(?:month|date|day)\b/.test(label)) return null;
  const year = date[1]!;
  const basis = { kind: "fact" as const, key: resolution.key, scope: resolution.scope };
  if (field.widget === "autocomplete") return suggest(field, year, basis);
  if ((field.kind === "select" || field.kind === "radio") && field.options?.length) {
    const matches = field.options.filter((option) => option.trim() === year);
    if (matches.length === 1) return { fieldId: field.id, action: "choose", value: matches[0]!, basis, reason: "The year of your graduation date.", pause: null };
    return null; // usual rules: the existing "not among the options" pause
  }
  if (field.kind === "text" || field.kind === "number") return fill(field, year, basis, "The year of your graduation date.");
  return null;
}

/**
 * (Track 79) A graduation date typed as a month and year: "MM/YYYY" when the label says so ("When are you expected to
 * graduate? (MM/YYYY)"), "<Month> YYYY" when it asks for the month and year ("What is your anticipated graduation month
 * and year?"). Null otherwise, so the date is typed as saved.
 */
function graduationTextDecision(field: BrowserField, resolution: Extract<FieldResolution, { status: "RESOLVED" }>): FillDecision | null {
  if (resolution.key !== "graduation_date" || typeof resolution.value !== "string" || field.widget === "autocomplete") return null;
  if (field.kind !== "text" && field.kind !== "textarea") return null;
  const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(resolution.value);
  if (!date) return null;
  const month = Number(date[2]);
  if (month < 1 || month > 12) return null;
  const label = normalizedLabel(field.label);
  const basis = { kind: "fact" as const, key: resolution.key, scope: resolution.scope };
  if (label.includes("mm/yyyy")) return fill(field, `${date[2]}/${date[1]}`, basis, "Your graduation date as month and year, in the format this field takes.");
  const monthName = new RegExp(`\\(e\\.?g\\.?,? (?:${MONTH_NAMES.join("|")}) 20\\d\\d\\)`);
  if (/\bmonth (?:and|&) year\b|\bmonth\/year\b/.test(label) || monthName.test(label)) {
    const name = MONTH_NAMES[month - 1]!;
    return fill(field, `${name.charAt(0).toUpperCase()}${name.slice(1)} ${date[1]}`, basis, "Your graduation date as month and year.");
  }
  return null;
}

/** The saved available start date typed in the format the field takes: a date input YYYY-MM-DD; a text box the label's hint (DD/MM/YYYY, YYYY-MM-DD, MM-DD-YYYY), else MM/DD/YYYY. */
function startDateDecision(field: BrowserField, resolution: Extract<FieldResolution, { status: "RESOLVED" }>): FillDecision | null {
  if (resolution.key !== "available_start_date" || typeof resolution.value !== "string" || field.widget === "autocomplete") return null;
  if (field.kind !== "date" && field.kind !== "text" && field.kind !== "textarea") return null;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(resolution.value);
  if (!date) return null;
  const [, year, month, day] = date;
  const label = normalizedLabel(field.label);
  const value = field.kind === "date" ? `${year}-${month}-${day}`
    : label.includes("dd/mm/yyyy") ? `${day}/${month}/${year}`
    : label.includes("yyyy-mm-dd") ? `${year}-${month}-${day}`
    : label.includes("mm-dd-yyyy") ? `${month}-${day}-${year}`
    : `${month}/${day}/${year}`;
  return fill(field, value, { kind: "fact", key: resolution.key, scope: resolution.scope }, "Your saved available start date, in the format this field takes.");
}

const MOBILE_PHONE_TYPE = /^(?:mobile|cell(?:ular)?)(?: phone)?$/i;
const MOBILE_OPTION = /\b(?:mobile|cell|cellular)\b/i;
const NOT_PERSONAL = /\b(?:work|business|corporate|office|company)\b/i;

/** A saved "Mobile" phone type picks the one personal or home mobile option ("Home Mobile", "Personal Mobile Phone", "Mobile - Personal"); never a work or corporate mobile. Undefined otherwise. */
function phoneTypeOption(saved: string, options: readonly string[]): string | undefined {
  if (!MOBILE_PHONE_TYPE.test(saved.trim())) return undefined;
  const matches = options.filter((option) => MOBILE_OPTION.test(option) && !NOT_PERSONAL.test(option));
  return matches.length === 1 ? matches[0] : undefined;
}

const OTHER_FOLLOW_UP = /^if (?:you )?(?:selected|chose|picked|answered) ["“']?other["”']?,? (?:please )?(?:specify|list|enter|name|tell us)\b/;

// (Track 197) A bare "Please specify the details" box right after a single-choice list with an Other option (Lazard's Oracle form,
// 2026-12-07: drawn only once "How did you discover this opportunity?" is answered Other).
const BARE_SPECIFY_FOLLOW_UP = /^(?:please )?specify(?: the)?(?: details| other)?[.:]?$/;

// (Track 194) "If you answered "Yes" to question 1, please provide your major. If you did not answer "Yes", please enter "N/A"." (RTX on Workday, 2026-12-06)
const CONDITIONAL_YES_FOLLOW_UP = /^if you answered "?yes"? to question (\d{1,2}),? (.+?)[.?]? if you did not answer "?yes"?,? (?:please )?(?:enter|select|choose|type|write|put|answer|mark) "?(?:n\/a|na)"?\.?$/;

/**
 * (Track 194) The question number and the core question of a conditional Yes follow-up ("If you answered "Yes" to
 * question 1, please provide your major. If you did not answer "Yes", please enter "N/A"."). Null for any other label,
 * an empty or long core (over 120 characters), a core that asks a question of its own, one naming a protected topic,
 * or question 0. Callers pass the whole question text (questionTextOf).
 */
export function conditionalYesFollowUp(label: string): { question: number; core: string } | null {
  const match = CONDITIONAL_YES_FOLLOW_UP.exec(normalizedLabel(label.replace(/[“”″]/g, '"')));
  if (!match) return null;
  const question = Number(match[1]);
  const core = match[2]!.trim().replace(/[.:?\s]+$/, "").trim();
  if (!core || core.length > 120 || core.includes("?") || mentionsProtectedTopic(core) || question < 1) return null;
  return { question, core };
}

/** The text before the first "::" of a field id (a Workday step's name), or null when the id has none. */
function stepPrefix(id: string): string | null {
  const at = id.indexOf("::");
  return at < 0 ? null : id.slice(0, at);
}

/**
 * (Track 194) A conditional Yes follow-up whose named question was answered Yes: the core question ("please provide
 * your major") planned as its own field, without the follow-up's own resolution, when that plan fills or chooses. The
 * named question is the Nth field on the same Workday step (the text before "::" in the ids), earlier on the form, or the
 * answer the stop re-check passes in `conditionalAnswers`. Only the Yes branch: a No, an unknown answer, a sensitive
 * core, or a core the plan would pause or skip returns null, so the field keeps today's handling.
 */
function conditionalFollowUpDecision(field: BrowserField, index: number, form: RecognizedForm, decisions: FillDecision[], inputs: PlannerInputs): FillDecision | null {
  const parsed = conditionalYesFollowUp(questionTextOf(field));
  if (!parsed) return null;
  let answer = inputs.conditionalAnswers?.get(field.id) ?? null;
  if (answer === null) {
    const prefix = stepPrefix(field.id);
    if (prefix !== null) {
      const stepFields = form.fields.filter((entry) => stepPrefix(entry.id) === prefix);
      const antecedent = stepFields[parsed.question - 1];
      if (antecedent && form.fields.indexOf(antecedent) < index) {
        const decision = decisions.find((entry) => entry.fieldId === antecedent.id);
        answer = decision && (decision.action === "choose" || decision.action === "fill") ? decision.value : null;
      }
    }
  }
  if (normalizeAnswerText(answer ?? "") !== "yes") return null;
  const { fullLabel: _whole, ...rest } = field;
  const coreField: BrowserField = { ...rest, label: parsed.core };
  if (isSensitiveRole(classifyFieldRole(coreField))) return null;
  const resolutions = new Map(inputs.resolutions);
  resolutions.delete(field.id);
  const decision = decideField(coreField, { ...inputs, resolutions });
  if (decision.action === "pause" || decision.action === "skip") return null;
  return { ...decision, reason: `Question ${parsed.question} on this page was answered Yes, so: ${decision.reason}`.slice(0, 500) };
}

/**
 * "If you selected other, please specify" right after a list the plan answered with a listed (non-"Other") option: N/A
 * when required, else left empty. (Track 123) After a school list the plan answered "Other" from the profile, the
 * profile's school. (Track 197) A bare "Please specify" or "Please specify the details" box right after a single-choice
 * list with an Other option is skipped, required or not, when the plan chose a listed option other than Other (the site
 * shows it only for Other); after Other, or with no plan for the list, it is left to the usual rules.
 */
function otherFollowUpDecision(field: BrowserField, previous: BrowserField | undefined, decisions: FillDecision[], school: string | undefined): FillDecision | null {
  if (!previous || previous.widget === "autocomplete" || !(field.kind === "text" || field.kind === "textarea")) return null;
  const label = normalizedLabel(field.label);
  const explicit = OTHER_FOLLOW_UP.test(label);
  // (Track 197) The bare form follows only a single-choice list.
  const bare = !explicit && BARE_SPECIFY_FOLLOW_UP.test(label) && (previous.kind === "select" || previous.kind === "radio") && !previous.multiple;
  if (!explicit && !bare) return null;
  if (!(previous.options ?? []).some((option) => /^other\b/i.test(option.trim()))) return null;
  const chosen = [...decisions].reverse().find((decision) => decision.fieldId === previous.id);
  if (!explicit) {
    // (Track 197) The list was answered with a listed option, not Other: the site shows this box only for Other (Oracle removes it),
    // so it stays empty, required or not; after Other (or no plan for the list) it is left to the usual rules, which wait for the candidate.
    if (chosen?.action !== "choose" || !chosen.value || /^other\b/i.test(chosen.value.trim())) return null;
    return skip(field, "The list before this box was answered with a listed option, not Other, and the site shows this box only for Other, so it stays empty.");
  }
  // (Track 123) A school list answered "Other" from the profile: the write-in takes the profile's school.
  const own = school?.trim();
  if (chosen?.action === "choose" && chosen.value && /^other\b/i.test(chosen.value.trim()) && chosen.basis?.kind === "profile" && chosen.basis.field === "school" && own) {
    return fill(field, own, { kind: "profile", field: "school" }, "The school on your profile, written in for the Other option chosen above.");
  }
  if (chosen?.action !== "choose" || !chosen.value || /^other\b/i.test(chosen.value.trim())) return null;
  if (!field.required) return skip(field, "The list before this question was answered with a listed option, so this follow-up stays empty.");
  return {
    fieldId: field.id,
    action: "fill",
    value: "N/A",
    basis: null,
    reason: "The list before this question was answered with a listed option, so this follow-up does not apply.",
    pause: null
  };
}

type PackageIntent = "interest" | "experience" | "authorization";

/**
 * A package answer fills a text box only when the box asks the same thing as
 * the answer's prompt: the whole label (normalized by `packageQuestionText`)
 * must be one of the phrasings below, never a label that merely contains a
 * word such as "why", "company", "project", or "experience". Anything else
 * (a technical "why" question, "Which company…", "Describe a project where…",
 * "How many years of experience…", "Explain why…") falls through to the
 * usual rules.
 */
function matchPackageAnswer(
  field: BrowserField,
  answers: PlannerInputs["packageAnswers"]
): PlannerInputs["packageAnswers"][number] | null {
  // A package answer is prose: only a text box or text area takes it, never a choice.
  if (field.kind !== "text" && field.kind !== "textarea") return null;
  const intent = packageQuestionIntent(field.label);
  if (!intent) return null;
  return answers.find((answer) => packagePromptIntent(answer.prompt) === intent) ?? null;
}

/** Which package answer a prompt is (the writer's three prompts); null for any other prompt. */
function packagePromptIntent(prompt: string): PackageIntent | null {
  const text = prompt.toLocaleLowerCase("en-US");
  if (text.includes("interested")) return "interest";
  if (text.includes("relevant experience")) return "experience";
  if (text.includes("authorization")) return "authorization";
  return null;
}

/** Lowercase, no required marker or "(optional)", straight apostrophes, no trailing length hint or end punctuation. */
function packageQuestionText(label: string): string {
  return normalizedLabel(label)
    .replace(/[‘’]/g, "'")
    .replace(/\s*\([^()]*\b(?:words?|characters?|chars?)\b[^()]*\)\s*$/, "")
    .replace(/[\s?.!:]+$/, "")
    .trim();
}

// One word of a role description or an employer's name: never a connective or
// question word, so "CPX vs NVL72" or "this role and why" is not a name.
const PACKAGE_WORD = String.raw`(?!(?:and|or|vs|versus|which|what|how|why|that|who|whom|where|when|if|explain|describe|compare|compared)\b)[\p{L}\p{N}][\p{L}\p{N}&.'-]*`;
const PACKAGE_NAME = String.raw`${PACKAGE_WORD}(?: ${PACKAGE_WORD}){0,4}`;
const PACKAGE_ROLE_NOUN = String.raw`(?:role|position|job|internship|opportunity|program|programme|team|company|organization|organisation|firm)`;
const PACKAGE_ROLE = String.raw`(?:this|the|our) (?:${PACKAGE_WORD} ){0,4}?${PACKAGE_ROLE_NOUN}(?: (?:at|with) ${PACKAGE_NAME})?`;
const PACKAGE_PLACE = String.raw`(?:us|${PACKAGE_ROLE}|${PACKAGE_NAME})`;
const packagePattern = (source: string) => new RegExp(`^(?:${source})$`, "u");

/** Whole-label phrasings of "why are you interested in this role / company, what motivates you to apply". */
const PACKAGE_INTEREST: readonly RegExp[] = [
  packagePattern(String.raw`why (?:are|were) you (?:so )?(?:interested in|excited about|drawn to|applying (?:for|to)) ${PACKAGE_ROLE}`),
  packagePattern(String.raw`why (?:are|were) you (?:so )?(?:interested in|excited about) (?:joining|working (?:at|for|with)) ${PACKAGE_PLACE}`),
  packagePattern(String.raw`why (?:do you want|would you like) (?:to apply (?:for|to) )?${PACKAGE_ROLE}`),
  packagePattern(String.raw`why (?:do you want|would you like) to (?:(?:work|intern) (?:here|(?:at|for|with) ${PACKAGE_PLACE})|join ${PACKAGE_PLACE})`),
  packagePattern(String.raw`why (?:this|the|our) ${PACKAGE_ROLE_NOUN}(?: (?:at|with) ${PACKAGE_NAME})?|why us`),
  packagePattern(String.raw`what (?:interests|excites|motivates|attracts|draws) you (?:to|about) (?:${PACKAGE_ROLE}|(?:working (?:at|for|with)|joining) ${PACKAGE_PLACE})`),
  packagePattern(String.raw`what makes you (?:interested in|excited about) ${PACKAGE_ROLE}`),
  packagePattern(String.raw`what (?:motivates|motivated|made|makes|prompted) you (?:to )?(?:want to )?apply(?: (?:for|to) ${PACKAGE_PLACE})?`),
  packagePattern(String.raw`why (?:are you applying|did you apply)(?: (?:for|to) ${PACKAGE_PLACE})?`)
];

const EXPERIENCE_NOUN = String.raw`(?:experience|background|qualifications)`;

/** Whole-label phrasings of "describe your (most) relevant experience / background". */
const PACKAGE_EXPERIENCE: readonly RegExp[] = [
  packagePattern(String.raw`(?:please )?(?:briefly )?(?:describe|summari[sz]e|tell us about|share|walk us through) (?:your|any) (?:most )?(?:relevant )?(?:(?:work|professional|prior|previous|past) )?${EXPERIENCE_NOUN}(?: (?:and|or) (?:${EXPERIENCE_NOUN}|skills))?(?: (?:for|relevant to|related to) ${PACKAGE_ROLE})?`),
  packagePattern(String.raw`what (?:is|are) your (?:most )?relevant ${EXPERIENCE_NOUN}(?: (?:for|to) ${PACKAGE_ROLE})?`),
  packagePattern(String.raw`what (?:relevant )?${EXPERIENCE_NOUN} do you have(?: (?:that (?:is|are) )?(?:relevant to|related to|for) ${PACKAGE_ROLE})?`),
  packagePattern(String.raw`(?:your )?(?:most )?relevant (?:experience|background)`)
];

const AUTHORIZATION_NOUN = String.raw`(?:current )?work (?:authori[sz]ation|eligibility)(?: status)?(?: (?:and|&) (?:availability|start date|sponsorship(?: (?:needs|requirements|status))?))?`;

/** Whole-label work-authorization or availability summary prompts; never a yes/no question, whose scope may differ. */
const PACKAGE_AUTHORIZATION: readonly RegExp[] = [
  packagePattern(String.raw`what (?:is|are) your ${AUTHORIZATION_NOUN}`),
  packagePattern(String.raw`(?:please )?(?:describe|summari[sz]e|state|share) your ${AUTHORIZATION_NOUN}`),
  packagePattern(AUTHORIZATION_NOUN),
  packagePattern(String.raw`what is your availability|(?:please )?(?:describe|state|share) your availability`)
];

/** What a text question asks, when it is exactly one of the package's three questions; otherwise null. */
function packageQuestionIntent(label: string): PackageIntent | null {
  const text = packageQuestionText(label);
  if (!text || text.length > 200) return null;
  if (PACKAGE_INTEREST.some((pattern) => pattern.test(text))) return "interest";
  if (PACKAGE_EXPERIENCE.some((pattern) => pattern.test(text))) return "experience";
  if (PACKAGE_AUTHORIZATION.some((pattern) => pattern.test(text))) return "authorization";
  return null;
}

/** Kinds that take typed text. */
const TEXT_KINDS: ReadonlySet<BrowserField["kind"]> = new Set(["text", "email", "tel", "url"]);

/** (Track 79) Profile details also typed into a text area. */
const TEXTAREA_CONTACT_KEYS: ReadonlySet<ContactKey> = new Set<ContactKey>(["linkedinUrl", "githubUrl", "portfolioUrl", "fullName", "addressLine1"]);

/** Kinds that are choices or uploads: never typed into. */
const CHOICE_KINDS: ReadonlySet<BrowserField["kind"]> = new Set(["radio", "checkbox", "select", "file"]);

/** A type-ahead: the value is typed and the matching suggestion picked by the executor (matchSuggestion). */
const CITIZEN_BASIS = { kind: "fact", key: "us_citizen", scope: "global" } as const;
const AVAILABILITY_BASIS = { kind: "fact", key: "available_start_date", scope: "global" } as const;
const CITIZEN_OPTION_REASON = "Your saved U.S. citizenship answer makes this the one true work-authorization option.";

/** (Track 62) The one work-authorization option the saved U.S. citizenship makes true, for a U.S. authorization Yes marked `usCitizen`; null otherwise. */
function citizenOption(field: BrowserField, resolution: Extract<FieldResolution, { status: "RESOLVED" }>): string | null {
  return resolution.usCitizen && resolution.value === true && field.options?.length ? citizenAuthorizationOption(field.options) : null;
}

function suggest(field: BrowserField, value: string, basis: FillDecision["basis"]): FillDecision {
  return {
    fieldId: field.id,
    action: "choose",
    value,
    basis,
    reason: "Typed into the site's suggestion list and picked the matching suggestion.",
    pause: null
  };
}

function fill(
  field: BrowserField,
  value: string,
  basis: FillDecision["basis"],
  reason: string
): FillDecision {
  // A legal or background answer is never echoed in a pause.
  const hidden = basis?.kind === "fact" && isStandardAnswerKey(basis.key);
  // A radio set, checkbox, list, or upload is a choice: a known answer is never typed into it.
  if (CHOICE_KINDS.has(field.kind)) {
    return pauseDecision(field, {
      question: hidden
        ? `"${field.label}" is a choice, and the saved answer is not one of its options. How should it be answered?`
        : `"${field.label}" is a choice; the known answer "${value.slice(0, 80)}" is not one of its options. How should it be answered?`,
      key: basis?.kind === "fact" ? basis.key : null,
      scope: basis?.kind === "fact" ? basis.scope : null,
      safeguard: false
    });
  }
  // A number box accepts only a number; a recorded date or phrase is never
  // reformatted to fit it, so the candidate answers instead.
  if (field.kind === "number" && !/^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    return pauseDecision(field, {
      question: hidden
        ? `"${field.label}" takes a number, and the saved answer is not one. How should it be answered?`
        : `"${field.label}" takes a number, and the known answer ("${value.slice(0, 80)}") is not one. How should it be answered?`,
      key: basis?.kind === "fact" ? basis.key : null,
      scope: basis?.kind === "fact" ? basis.scope : null,
      safeguard: false,
      ...(basis?.kind === "fact" ? { heldByRule: true as const } : {})
    });
  }
  return { fieldId: field.id, action: "fill", value, basis, reason, pause: null };
}

/**
 * Leaves the value a field already shows, or asks it. A field no saved answer of the candidate's applies to (or "How
 * did you hear about us?", answered by its own rule) is kept as the site's shown value, which does not hold an
 * automatic submission. On a recognized question that nothing saved settles, or one whose saved answer did not fit,
 * (Track 179) a saved value that matches what the site shows (the profile value the caller matched, or a saved
 * question answer that is exactly the shown value) keeps it as confirmed, which does not hold an automatic submission
 * either; otherwise the question is asked (unconfirmedShownPause), never kept silently (submission-mode.ts).
 */
function keepShown(field: BrowserField, resolution: FieldResolution | undefined, confirmedBy?: NonNullable<FillDecision["basis"]>): FillDecision {
  const settledByNothing = resolution === undefined ||
    (resolution.status === "UNAVAILABLE" && !resolution.held) ||
    (resolution.status === "RESOLVED" && resolution.key === "how_heard");
  const value = field.currentValue ?? null;
  if (settledByNothing) return { fieldId: field.id, action: "keep", value, basis: null, reason: SITE_VALUE_KEPT_REASON, pause: null };
  // (Track 179) A saved value that matches what the site shows confirms it: the profile value the caller matched, or a
  // saved question-memory answer that is exactly the shown value (matchOfferedOption, the same one-match rule as options).
  const remembered: NonNullable<FillDecision["basis"]> | null = resolution.status === "REMEMBERED_ANSWER" && value !== null && matchOfferedOption([value], resolution.answer) !== null
    ? { kind: "question_answer", answerId: resolution.answerId }
    : null;
  const confirmed = confirmedBy ?? remembered;
  if (confirmed) return { fieldId: field.id, action: "keep", value, basis: confirmed, reason: SITE_VALUE_CONFIRMED_REASON, pause: null };
  return unconfirmedShownPause(field, resolution);
}

/**
 * (Track 179) A recognized question whose shown value no saved answer confirms is asked, never kept silently: the
 * standard question with the field's options (pauseRecord), and a reason saying the site shows a value none of the
 * saved answers confirms. A resolved or needs-input fact keeps its key and scope as held by rule. Never echoes the
 * shown value or a saved answer.
 */
function unconfirmedShownPause(field: BrowserField, resolution: FieldResolution | undefined): FillDecision {
  const linked = resolution?.status === "RESOLVED" || resolution?.status === "NEEDS_INPUT" ? resolution : null;
  const key = linked?.key ?? null;
  const scope = key !== null ? linked?.scope ?? null : null;
  const decision = pauseDecision(field, {
    question: `How should "${field.label}" be answered?`,
    key,
    scope,
    safeguard: false,
    ...(key !== null ? { heldByRule: true as const } : {})
  });
  return { ...decision, reason: UNCONFIRMED_SITE_VALUE_PAUSE_REASON };
}

/**
 * (Track 111) A multi-select question answered from a saved set: a saved skill set picks every offered option that matches
 * one of its items and nothing else (skillSetOptions; never an exclusive "None" or "Other…" option), and a saved answer
 * to this question naming two or more offered options picks exactly those. No match on a required question pauses (a
 * missing option is not a "None"); an optional one stays untouched. Null leaves the field to the single-option rules.
 */
function multiSelectDecision(field: BrowserField, resolution: FieldResolution | undefined): FillDecision | null {
  const options = field.options ?? [];
  if (resolution?.status === "RESOLVED" && SKILL_SET_FACT_KEYS.has(resolution.key) && typeof resolution.value === "string") {
    const picked = skillSetOptions(splitMultiSelectAnswer(resolution.value), options);
    if (picked.length > 0 && formatMultiSelectAnswer(picked).length <= MULTI_SELECT_VALUE_MAX) {
      const label = factDefinitions[resolution.key as CandidateFactKey].label.toLocaleLowerCase("en-US");
      return {
        fieldId: field.id,
        action: "choose",
        value: formatMultiSelectAnswer(picked),
        values: picked,
        basis: { kind: "fact", key: resolution.key, scope: resolution.scope },
        reason: `Your saved ${label} match these offered options; only those are checked.`,
        pause: null
      };
    }
    if (!field.required) return skip(field, "Optional multi-select question: none of your saved answers is offered, so it stays untouched.");
    return pauseDecision(field, {
      question: clipDecisionText(`None of your saved answers for "${field.label}" is offered here. Choose every option that applies (a missing option is not a "None").`),
      key: resolution.key,
      scope: resolution.scope,
      safeguard: false
    });
  }
  if (resolution?.status === "REMEMBERED_ANSWER") {
    const parsed = parseMultiSelectAnswer(options, resolution.answer);
    if (parsed.ok && parsed.options.length >= 2) {
      return {
        fieldId: field.id,
        action: "choose",
        value: formatMultiSelectAnswer(parsed.options),
        values: parsed.options,
        basis: { kind: "question_answer", answerId: resolution.answerId },
        reason: "Your saved answer to this question matches these offered options.",
        pause: null
      };
    }
  }
  return null;
}

function skip(field: BrowserField, reason: string): FillDecision {
  return { fieldId: field.id, action: "skip", value: null, basis: null, reason, pause: null };
}

function requiredChoicePause(field: BrowserField, question: string, key: string | null, scope: string | null): FillDecision {
  if (!field.required) return skip(field, "An optional choice that needs your answer stays empty.");
  return pauseDecision(field, { question, key, scope, safeguard: false, heldByRule: true });
}

function pauseDecision(field: BrowserField, pause: FillDecision["pause"]): FillDecision {
  // Every planner pause is bounded here (Track 72): a question quoting a long label and a long saved answer (the coursework list) failed the whole run.
  const bounded = pause ? { ...pause, question: clipDecisionText(pause.question) } : null;
  return { fieldId: field.id, action: "pause", value: null, basis: null, reason: bounded?.question ?? "Paused.", pause: bounded };
}

/** "United States" matches exactly one "United States +1" / "United States (+1)" / "+1 (United States)" option of a phone-country list. */
function dialCodeOption(value: string, options: string[]): string | undefined {
  const escaped = value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}\\s*\\(?\\+\\d{1,4}\\)?$`, "i");
  const leading = new RegExp(`^\\(?\\+\\d{1,4}\\)?\\s*\\(\\s*${escaped}\\s*\\)$`, "i");
  const matches = options.filter((option) => pattern.test(option.trim()) || leading.test(option.trim()));
  return matches.length === 1 ? matches[0] : undefined;
}

/** A US state's other form among the options: "IL" picks "Illinois", "Illinois" picks "IL"; exactly one, else undefined. */
function stateOption(value: string, options: string[]): string | undefined {
  const alternate = usStateAlternate(value);
  if (!alternate) return undefined;
  const matches = options.filter((option) => option.trim().toLocaleLowerCase("en-US") === alternate);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * (Track 88) The one "<ZIP>, <place>, <county>, <ST>" option for the profile ZIP: the only row starting with the ZIP,
 * else the only such row that also names the profile city as a whole piece; undefined otherwise.
 */
function zipPlaceOption(zip: string, city: string | undefined, options: string[]): string | undefined {
  const code = zip.trim();
  if (!/^\d{5}$/.test(code)) return undefined;
  const rows = options.filter((option) => option.split(",")[0]!.trim() === code);
  if (rows.length === 1) return rows[0];
  const town = city?.trim().toLocaleLowerCase("en-US");
  if (!town || rows.length === 0) return undefined;
  const named = rows.filter((option) => option.split(",").slice(1).some((piece) => piece.trim().toLocaleLowerCase("en-US") === town));
  return named.length === 1 ? named[0] : undefined;
}

/**
 * (Track 88) The one "<City>, <County>, <ST>" option for the profile city: first piece the city and last piece the
 * profile state (either U.S. form); exactly one, else undefined.
 */
function cityPlaceOption(city: string, region: string | undefined, options: string[]): string | undefined {
  const town = city.trim().toLocaleLowerCase("en-US");
  const state = region?.trim().toLocaleLowerCase("en-US");
  if (!town || !state) return undefined;
  const states = new Set([state, (usStateAlternate(state) ?? state).toLocaleLowerCase("en-US")]);
  const matches = options.filter((option) => {
    const pieces = option.split(",").map((piece) => piece.trim().toLocaleLowerCase("en-US"));
    return pieces.length >= 2 && pieces[0] === town && states.has(pieces[pieces.length - 1]!);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** The ways a country list or a profile spells the United States. */
const US_COUNTRY_KEYS: ReadonlySet<string> = new Set([
  "united states", "united states of america", "us", "usa", "u.s", "u.s.", "u.s.a", "u.s.a."
]);

/**
 * A country name compared loosely: no accents, lowercase, no leading flag or dialing code
 * ("🇺🇸 (+1) United States of America", Eightfold's phone picker), no trailing dialing code ("+1", "(+44)"),
 * no parentheses around what is left ("+1 (United States)", Oracle's phone picker), no leading "the".
 */
function countryKey(text: string): string {
  return text.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/^\s*[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
    .replace(/^\(?\+\d{1,4}\)?\s*/, "").toLocaleLowerCase("en-US")
    .replace(/\s*\(?\+\d{1,4}\)?\s*$/, "").replace(/\s+/g, " ").trim()
    .replace(/^\((.*)\)$/, "$1").trim().replace(/^the /, "");
}

/**
 * The one country option naming the profile's country: the same name
 * (ignoring case, accents, and a dialing code), or any spelling of the
 * United States for a US profile ("USA" picks "United States +1"). Two
 * matches or none: null, and the field pauses.
 */
export function matchCountryOption(value: string, options: string[]): string | null {
  const wanted = countryKey(value);
  if (!wanted) return null;
  const us = US_COUNTRY_KEYS.has(wanted);
  const matches = options.filter((option) => {
    const offered = countryKey(option);
    return offered === wanted || (us && US_COUNTRY_KEYS.has(offered));
  });
  return matches.length === 1 ? matches[0]! : null;
}

// (Track 89) Also "Current school or university:", "What college/university do you attend?", "What is the name of your university?", "Start typing your school's name…".
const SCHOOL_LABEL = /^(?:school|school name|university|college|school or university|college or university|(?:school|college|university) ?\/ ?(?:school|college|university)|(?:which|what) (?:university|college|school) (?:are you (?:currently )?attending|do you (?:currently )?attend|did you attend)\??|current (?:school|university|college)(?: or (?:university|college))?|(?:what|which) (?:college|university|school) ?\/ ?(?:college|university|school) do you (?:currently )?attend\??|what is the name of your (?:university|college|school)\??|please select your current (?:school|university|college)(?: from the list below)?|(?:which|what) (?:university|college|school) are you currently attending(?: or did you last attend)?\??|start typing your school'?s name(?:…|\.\.\.)?)$/;
// (Track 123) "Please list the school or university you will be enrolled in during the internship or co-op?" (CFS on Lever, 2026-11-28).
const SCHOOL_DURING_INTERNSHIP_LABEL = /^(?:please )?(?:list|enter|provide|name)? ?(?:the )?(?:school|college|university|school or university|college or university|(?:school|college|university) ?\/ ?(?:school|college|university)) (?:that )?you(?: will|'ll) (?:be )?(?:enrolled in|enrolled at|attending|attend) during (?:the|your|this) (?:internship|co-?op|internship or co-?op|internship ?\/ ?co-?op)\??$|^(?:which|what) (?:school|college|university) will you be (?:enrolled in|enrolled at|attending) during (?:the|your|this) (?:internship|co-?op|internship or co-?op)\??$/;
// (Track 89) "… Select "Other" if not listed", "Please select "Other (School Not Listed)" if your school is not listed."
const OTHER_IF_UNLISTED = /\s*(?:please )?select ["“]?other(?: \([^)]*\))?["”]? if (?:your school is |it is |it's )?not listed\.?$/;
// (Track 89) Words too common in school names to tell two schools apart.
const SCHOOL_COMMON_WORDS = new Set(["university", "univ", "college", "school", "institute", "institution", "technology", "state", "the", "and", "for", "of", "at", "campus", "main", "community"]);
const DEGREE_LABEL = /^(?:degree|degree type)$/;
/** "What degree level are you currently pursuing, or have you most recently completed?": answered like a Degree list. */
const DEGREE_PURSUING_LABEL = /^(?:what|which) (?:degree|degree level|level of degree|type of degree|degree type) are you (?:currently )?pursuing(?:,? or (?:have (?:you )?)?(?:most )?recently completed)?\??$/;
/**
 * (Track 79) The degree level being studied ("What degree program are you actively enrolled in?", "Current Program
 * Type") or held at graduation ("Level of education completed once you've graduated?").
 */
const DEGREE_LEVEL_LABEL = /^(?:what|which) (?:degree|degree program|program|level of degree|type of degree) are you (?:actively |currently )?(?:enrolled in|pursuing|taking|working towards)(?: currently)?\??$|^if you are (?:currently )?enrolled in (?:a )?(?:university|college)(?: or college)?,? what degree are you currently pursuing\??$|^what degree are you taking currently\??$|^current program type$|^level of education completed once you(?:'|’)?ve graduated\??$/;
const AT_GRADUATION_LABEL = /^level of education completed once you/;
// (Track 194) "What is your Current Degree Program?" (RTX on Workday, 2026-12-06): a degree-level question only when its options name degree levels.
const CURRENT_DEGREE_PROGRAM_LABEL = /^(?:what is )?your current degree program\??$|^current degree program$/;
const DEGREE_LEVEL_WORD = /\b(?:bachelor'?s?|undergrad\w*|associate'?s?|master'?s?|doctor\w*|ph\.?\s?d)\b/i;
// (Track 194) SpaceX on Greenhouse, 2026-12-06: "Please select your enrollment status:" with "I will be enrolled in a bachelor’s degree program by the start of employment".
const ENROLLMENT_STATUS_LABEL = /^(?:please )?(?:select |choose |indicate |confirm )?(?:your )?(?:current |expected |anticipated )?enrol(?:l)?ment status:?$/;
const BACHELOR_ENROLLED_BY_START = /^i will be enrolled in an? (?:bachelor'?s?|undergraduate)(?: degree)? program by (?:the )?start of (?:employment|the internship|my internship|the position)$/;
const BACHELOR_LEVEL_OPTION = /\b(?:bachelor'?s?|undergrad\w*)\b|\bb\.?\s?[as]\.?(?![a-z])/i;
const NOT_BACHELOR_LEVEL_OPTION = /\b(?:master'?s?|m\.?s\.|doctor\w*|ph\.?\s?d|mba|associate'?s?|post-?grad\w*|non-degree|bootcamp|certificate|not (?:currently )?enrolled|jd)\b/i;

/**
 * (Track 79) The one bachelor's-level option for a degree-level question, for a bachelor's degree on the profile whose
 * graduation date is still ahead (a question about the degree held at graduation needs only the degree). Null when the
 * degree is not a bachelor's, the date has passed or is unknown, or no option or several fit.
 */
function degreeLevelOption(label: string, education: EducationInputs, options: readonly string[], today: string | undefined): string | null {
  if (!education.degree || bachelorKind(education.degree) === null) return null;
  if (!AT_GRADUATION_LABEL.test(label)) {
    const graduation = education.graduation?.date;
    if (!graduation || !today || graduation <= today) return null;
  }
  const hits = options.filter((option) => {
    const text = option.replace(/[‘’]/g, "'");
    return BACHELOR_LEVEL_OPTION.test(text) && !NOT_BACHELOR_LEVEL_OPTION.test(text);
  });
  return hits.length === 1 ? hits[0]! : null;
}

const EDUCATION_DATE_LABEL = /^(start|end) date (month|year)$/;
/** (Track 83) Ashby's unlabeled education month and year lists, as the executor labels them ("Education End Date year"). */
const ASHBY_EDUCATION_DATE_LABEL = /^education (start|end) date (month|year)$/;
const STILL_STUDENT_LABEL = /^(?:still (?:a )?student|currently (?:a )?student|currently attending|currently enrolled)\??$/;
/** (Track 195) An education entry's graduated question (Paylocity's "Did you Graduate?"), asked as Yes or No. */
const GRADUATED_LABEL = /^(?:did you graduate|have you graduated|graduated|degree completed|degree complete|completed degree|(?:did|have) you complete(?:d)? (?:the|this|your) degree)\??$/;
/** (Track 195) A field id naming an education entry (Paylocity's `educationHistory.didYouGraduate.0`). */
const EDUCATION_ENTRY_ID = /educat/i;
/** (Track 195) A trailing entry index past the first ("….1", "--2", "_3", "[4]"): the agent fills only the first entry, with the profile's school. */
const LATER_ENTRY_ID = /(?:[._-]|\[)([1-9]\d*)\]?$/;
/** (Track 195) "Did you graduate from high school?", "Are you a high school graduate?". */
const HIGH_SCHOOL_GRADUATED_LABEL = /^(?:(?:did|have) you graduated? (?:from )?(?:a |your )?(?:high|secondary) school|(?:are you a )?(?:high|secondary) school graduate)\??$/;

/** (Track 195) The Yes or No option a graduated question offers for `graduated`, or null unless Yes and No are its only answers. */
function graduatedOption(field: BrowserField, graduated: boolean): string | null {
  if ((field.kind !== "select" && field.kind !== "radio") || field.multiple || field.widget === "autocomplete") return null;
  const answers = (field.options ?? []).filter((option) => /[\p{L}\p{N}]/u.test(option) && !/^(?:select|please select|choose)\b/i.test(option.trim()));
  if (answers.length !== 2) return null;
  const yes = booleanOption(true, answers);
  const no = booleanOption(false, answers);
  if (!yes || !no || yes === no) return null;
  return booleanOption(graduated, answers);
}

/**
 * (Track 195) The first education entry is the profile's university (educationDecision fills its School), so its
 * graduated question ("Did you Graduate?") follows the run profile's graduation date against today: a date still
 * ahead picks No and a date passed picks Yes, never the site's shown value. The same day, a later entry, or a list
 * with answers other than Yes and No returns null and is left to the usual rules.
 */
function graduatedEntryDecision(field: BrowserField, education: EducationInputs | undefined, today: string | undefined): FillDecision | null {
  if (!education?.graduation || !today) return null;
  if (!EDUCATION_ENTRY_ID.test(field.id) || LATER_ENTRY_ID.test(field.id)) return null;
  if (!GRADUATED_LABEL.test(normalizedLabel(field.label))) return null;
  const date = education.graduation.date;
  if (date === today) return null;
  const graduated = date < today;
  const option = graduatedOption(field, graduated);
  if (!option) return null;
  return {
    fieldId: field.id,
    action: "choose",
    value: option,
    basis: education.graduation.basis,
    reason: graduated ? "Your graduation date has passed, so you have graduated." : "Your graduation date is still ahead, so you have not graduated yet.",
    pause: null
  };
}

/** (Track 83) An education block's "Still Student?" box (Ashby's `_systemfield_education_history-isCurrent`). */
function isStillStudentBox(field: BrowserField): boolean {
  if (field.kind !== "checkbox" || (field.options?.length ?? 0) > 1) return false;
  return field.id.includes("education_history-isCurrent") || STILL_STUDENT_LABEL.test(normalizedLabel(field.label));
}
/** Greenhouse's education date ids ("start-month--0"); its employment block uses "start-date-month--0" with the same English labels. */
const EDUCATION_DATE_ID = /^(?:start|end)-(?:month|year)--\d+$/;
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** "2024-08" or "2028-05-15" as a year and month; null otherwise. */
function yearMonthOf(value: string | undefined): { year: string; month: number } | null {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? "");
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? { year: match[1]!, month } : null;
}

/** The one option naming the month: its full English name, its 3-letter abbreviation, or its number ("8" or "08"). */
function monthOption(month: number, options: string[]): string | null {
  const name = MONTH_NAMES[month - 1]!;
  const accepted = new Set([name, name.slice(0, 3), String(month), String(month).padStart(2, "0")]);
  const matches = options.filter((option) => accepted.has(option.toLocaleLowerCase("en-US").trim().replace(/\.$/, "")));
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * (Track 158) Greenhouse's employment block: "company-name-0", "title-0", "start-date-month-0", "start-date-year-0",
 * "end-date-month-0", "end-date-year-0", and the "current-role-0_1" box (ids and labels captured 2026-12-04 on two
 * job-boards.greenhouse.io postings; the modelled fixture's "company-name--0" spelling is read too). Row N takes the
 * N-th saved work-history row; the id and the exact English label must both match.
 */
const EMPLOYMENT_FIELD_ID = /^(company-name|title|start-date-month|start-date-year|end-date-month|end-date-year)--?(\d+)$/;
const EMPLOYMENT_CURRENT_ID = /^current-role--?(\d+)_1$/;
const EMPLOYMENT_LABELS: Readonly<Record<string, string>> = {
  "company-name": "company name", title: "title", "start-date-month": "start date month", "start-date-year": "start date year",
  "end-date-month": "end date month", "end-date-year": "end date year"
};
const WORK_HISTORY_BASIS = { kind: "profile" as const, field: "workHistory" };

/** (Track 158) A Greenhouse employment field answered from the saved work history; null leaves it to the usual rules. */
function employmentDecision(field: BrowserField, rows: WorkHistoryRow[] | undefined): FillDecision | null {
  if (!rows?.length) return null;
  const reasonFor = (index: number): string => `Your saved work history (row ${index + 1}: an experience entry you added to work history).`;
  const current = EMPLOYMENT_CURRENT_ID.exec(field.id);
  if (current) {
    if (field.kind !== "checkbox" || (field.options?.length ?? 0) > 1 || normalizedLabel(field.label) !== "current role") return null;
    const index = Number(current[1]);
    const row = rows[index];
    if (!row) return null;
    if (row.current) {
      return { fieldId: field.id, action: "check", value: "true", basis: WORK_HISTORY_BASIS, reason: reasonFor(index), pause: null };
    }
    return skip(field, "This saved work-history role has ended, so Current role stays empty.");
  }
  const match = EMPLOYMENT_FIELD_ID.exec(field.id);
  if (!match) return null;
  const part = match[1]!;
  if (EMPLOYMENT_LABELS[part] !== normalizedLabel(field.label)) return null;
  const index = Number(match[2]);
  const row = rows[index];
  if (!row) return null;
  const reason = reasonFor(index);
  if (part === "company-name" || part === "title") {
    const value = (part === "company-name" ? row.company : row.title).trim();
    if (!value || !TEXT_KINDS.has(field.kind) || field.widget === "autocomplete") return null;
    return fill(field, value, WORK_HISTORY_BASIS, reason);
  }
  // A current role's end date is never invented.
  const date = part.startsWith("start") ? row.start : (row.current ? null : row.end);
  if (!date) return null;
  if (part.endsWith("month")) {
    if (field.kind !== "select" && field.kind !== "radio") return null;
    const option = monthOption(date.month, field.options ?? []);
    return option ? { fieldId: field.id, action: "choose", value: option, basis: WORK_HISTORY_BASIS, reason, pause: null } : null;
  }
  const year = String(date.year);
  if ((field.kind === "number" || TEXT_KINDS.has(field.kind)) && field.widget !== "autocomplete") {
    return fill(field, year, WORK_HISTORY_BASIS, reason);
  }
  if (field.kind === "select" || field.kind === "radio") {
    const options = (field.options ?? []).filter((option) => option.trim() === year);
    return options.length === 1 ? { fieldId: field.id, action: "choose", value: options[0]!, basis: WORK_HISTORY_BASIS, reason, pause: null } : null;
  }
  return null;
}

/**
 * (Track 89) For a list that asks for "Other" when the school is not listed (or, Track 123, is followed by an "If you
 * selected other, please specify" box): its one "Other" option, only when the list has fewer than 500 options and no
 * other option shares a distinctive word with the profile's school (it might be the school under another name). Null
 * otherwise.
 */
function unlistedSchoolOption(school: string, options: readonly string[]): string | null {
  // A list of 500 or more options may have been cut short (lists read before Track 123, and every stored pause record,
  // keep at most 500), so "Other" is never chosen on one.
  if (options.length >= PAUSE_OPTIONS_MAX) return null;
  const words = (text: string) => new Set((text.toLocaleLowerCase("en-US").match(/[a-z0-9]+/g) ?? []).filter((word) => word.length >= 3 && !SCHOOL_COMMON_WORDS.has(word)));
  const own = words(school);
  const others = options.filter((option) => /^other\b/i.test(option.trim()));
  if (others.length !== 1) return null;
  const shared = options.some((option) => !/^other\b/i.test(option.trim()) && [...words(option)].some((word) => own.has(word)));
  return shared ? null : others[0]!;
}

/** (Track 123) Whether the run profile's graduation date is after today and after the saved internship window (its end, else its start). */
function enrolledThroughInternship(education: EducationInputs, today: string | undefined, availability: AvailabilityWindow | undefined): boolean {
  const graduation = education.graduation?.date;
  if (!graduation || !today || graduation <= today) return false;
  const until = availability?.end ?? availability?.start ?? null;
  return until === null || graduation > until;
}

/** The one option naming the school with a trailing US state code ("University of Example--Springfield (IL)"); null for none or several. */
function stateSuffixedOption(school: string, options: string[]): string | null {
  const wanted = sameNameKey(school);
  if (!wanted) return null;
  const matches = options.filter((option) => {
    const suffixed = /^(.*\S)\s*\(([A-Za-z]{2})\)\s*$/.exec(option.trim());
    return Boolean(suffixed && usStateAlternate(suffixed[2]!) && sameNameKey(suffixed[1]!) === wanted);
  });
  return matches.length === 1 ? matches[0]! : null;
}

/**
 * An education block's field (School, Degree, Start/End date month and year),
 * answered from the profile: the school, the degree (chooseDegreeOption,
 * never a B.S. for a B.A.), the education start month, and the run profile's
 * graduation date. Null when the label is not one of these or the value is
 * not on the profile, so the field falls through to the usual rules (an
 * optional field stays empty, a required one pauses). Nothing is derived:
 * no field of study from the degree, no default graduation date on another
 * profile. The dates also need Greenhouse's education ids, because its
 * employment block repeats the same "Start date month" labels and must never
 * take education dates. Ashby's education lists are read by their executor
 * label ("Education Start Date month"); its "Still Student?" box is ticked
 * while the graduation date is ahead, and then an End Date whose year list
 * stops before the graduation year stays empty, month and year (Track 83).
 */
function educationDecision(field: BrowserField, education: EducationInputs | undefined, today?: string, availability?: AvailabilityWindow): FillDecision | null {
  if (!education) return null;
  const label = normalizedLabel(field.label);
  const options = (field.kind === "select" || field.kind === "radio") ? field.options ?? [] : [];
  // (Track 79) A degree-level question may also be a checkbox group of two or more options.
  const levelOptions = field.kind === "checkbox" && (field.options?.length ?? 0) >= 2 ? field.options! : options;
  const schoolLabel = label.replace(OTHER_IF_UNLISTED, "").replace(/[\s:]+$/, "").trim();
  const duringInternship = SCHOOL_DURING_INTERNSHIP_LABEL.test(schoolLabel);
  if (SCHOOL_LABEL.test(schoolLabel) || duringInternship) {
    // (Track 123) The school during the internship is the profile's only while the graduation date is after today and after the saved availability window.
    if (duringInternship && !enrolledThroughInternship(education, today, availability)) return null;
    const school = education.school?.trim();
    if (!school) return null;
    const basis = { kind: "profile" as const, field: "school" };
    // A searched list: the full name is typed ("UC Berkeley" as "University of California, Berkeley").
    if (field.widget === "autocomplete") return suggest(field, promptSearchTerms(school)[0] ?? school, basis);
    if (options.length) {
      // The same words, else the one option naming only the campus ("Springfield" for "University of Example, Springfield").
      // Also the one option naming it with a trailing US state code ("University of Example--Springfield (IL)").
      const option = sameNamedOption(school, options) ?? campusOption(school, options) ?? stateSuffixedOption(school, options);
      if (option) return { fieldId: field.id, action: "choose", value: option, basis, reason: "The school on your profile.", pause: null };
      const asksOther = OTHER_IF_UNLISTED.test(label);
      // (Track 123) A list followed by an "If you selected other, please specify" box takes Other and the school is written in.
      const writeIn = education.otherWriteIns?.includes(field.id) ?? false;
      const other = asksOther || writeIn ? unlistedSchoolOption(school, options) : null;
      if (other) {
        const reason = asksOther
          ? "The school on your profile is not on this list, and the question asks for Other then."
          : "The school on your profile is not on this list; Other is chosen and the school is written in the next box.";
        return { fieldId: field.id, action: "choose", value: other, basis, reason, pause: null };
      }
      return pauseDecision(field, {
        question: `Your profile says "${school}" for "${field.label}", which is not one of its options. Which option should be chosen?`.slice(0, 500),
        key: null,
        scope: null,
        safeguard: false
      });
    }
    return TEXT_KINDS.has(field.kind) || (duringInternship && field.kind === "textarea") ? fill(field, school, basis, "The school on your profile.") : null;
  }
  // (Track 194) Enrollment by the start of employment: the one bachelor's-enrollment option, for a bachelor's degree on the
  // profile whose graduation date is after today and after the saved availability window; otherwise today's handling.
  if (ENROLLMENT_STATUS_LABEL.test(label) && options.length) {
    const saved = availability !== undefined && (availability.end !== null || availability.start !== null);
    if (bachelorKind(education.degree ?? "") === null || !saved || !enrolledThroughInternship(education, today, availability)) return null;
    const hits = options.filter((option) => BACHELOR_ENROLLED_BY_START.test(option.normalize("NFKC").replace(/[‘’]/g, "'").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim().replace(/[.!]+$/, "")));
    return hits.length === 1
      ? { fieldId: field.id, action: "choose", value: hits[0]!, basis: { kind: "profile", field: "degree" }, reason: "The bachelor's degree on your profile, with your graduation date after your saved availability, so you are enrolled at the start.", pause: null }
      : null;
  }
  const currentProgram = CURRENT_DEGREE_PROGRAM_LABEL.test(label) && levelOptions.some((option) => DEGREE_LEVEL_WORD.test(option.replace(/[‘’]/g, "'")));
  const levelLabel = DEGREE_LEVEL_LABEL.test(label) || currentProgram;
  if (DEGREE_LABEL.test(label) || DEGREE_PURSUING_LABEL.test(label) || levelLabel) {
    const degree = education.degree?.trim();
    if (!degree) return null;
    const basis = { kind: "profile" as const, field: "degree" };
    const listed = levelLabel || label === "degree type" ? levelOptions : options;
    // A degree-level wording asked as a text box keeps its usual rules (the degree is typed only for "Degree" labels).
    const levelOnly = levelLabel && !DEGREE_LABEL.test(label) && !DEGREE_PURSUING_LABEL.test(label);
    if (levelOnly && !listed.length) return null;
    // A question about the degree being studied now needs the graduation date still ahead.
    if (levelOnly && !AT_GRADUATION_LABEL.test(label) && !(education.graduation?.date && today && education.graduation.date > today)) return null;
    if (listed.length) {
      const option = chooseDegreeOption({
        key: "college", school: education.school ?? "", level: bachelorKind(degree) ? "bachelor" : "other",
        degree, fieldOfStudy: null, gpa: null, startYear: null, endYear: null
      }, [...listed]);
      if (option) return { fieldId: field.id, action: "choose", value: option, basis, reason: "The degree on your profile.", pause: null };
      const level = levelLabel || label === "degree type" ? degreeLevelOption(label, education, listed, today) : null;
      if (level) return { fieldId: field.id, action: "choose", value: level, basis, reason: "The degree level on your profile.", pause: null };
      return pauseDecision(field, {
        question: `Your profile degree "${degree}" matches none of the options for "${field.label}". Which option should be chosen?`.slice(0, 500),
        key: null,
        scope: null,
        safeguard: false
      });
    }
    return TEXT_KINDS.has(field.kind) && field.widget !== "autocomplete" ? fill(field, degree, basis, "The degree on your profile.") : null;
  }
  const ahead = Boolean(education.graduation?.date && today && education.graduation.date > today);
  if (isStillStudentBox(field)) {
    if (!ahead) return null;
    return {
      fieldId: field.id,
      action: "check",
      value: "true",
      basis: education.graduation!.basis,
      reason: "Your graduation date is still ahead, so you are still a student.",
      pause: null
    };
  }
  const ashby = ASHBY_EDUCATION_DATE_LABEL.exec(label);
  const date = (EDUCATION_DATE_ID.test(field.id) ? EDUCATION_DATE_LABEL.exec(label) : null) ?? ashby;
  if (!date) return null;
  if (ashby && ashby[1] === "end" && education.endYearMissing && education.stillStudentAsked && ahead) {
    return skip(field, "You are still a student: the end date stays empty and Still Student? is ticked.");
  }
  const start = date[1] === "start";
  const value = start ? yearMonthOf(education.startMonth) : yearMonthOf(education.graduation?.date);
  if (!value) return null;
  const basis: NonNullable<FillDecision["basis"]> = start
    ? { kind: "profile", field: "educationStartMonth" }
    : education.graduation!.basis;
  const reason = start ? "The education start month on your profile." : "The graduation date this application uses.";
  if (date[2] === "month") {
    if (!options.length) return null;
    const option = monthOption(value.month, options);
    if (option) return { fieldId: field.id, action: "choose", value: option, basis, reason, pause: null };
    const name = MONTH_NAMES[value.month - 1]!;
    return pauseDecision(field, {
      question: `"${field.label}" has no option for ${name.charAt(0).toUpperCase()}${name.slice(1)}. Which option should be chosen?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  if (field.widget === "autocomplete") return suggest(field, value.year, basis);
  if (field.kind === "number" || TEXT_KINDS.has(field.kind)) return fill(field, value.year, basis, reason);
  if (options.length) {
    const option = options.find((entry) => entry.trim() === value.year);
    if (option) return { fieldId: field.id, action: "choose", value: option, basis, reason, pause: null };
    return pauseDecision(field, {
      question: `"${field.label}" has no option for ${value.year}. Which option should be chosen?`,
      key: null,
      scope: null,
      safeguard: false
    });
  }
  return null;
}

type HighSchoolDetail = "name" | "startYear" | "endYear" | "city" | "region" | "postalCode" | "place";

const HIGH_SCHOOL_BASIS: Record<HighSchoolDetail, string> = {
  name: "highSchoolName",
  startYear: "highSchoolStartYear",
  endYear: "highSchoolEndYear",
  city: "highSchoolCity",
  region: "highSchoolRegion",
  postalCode: "highSchoolPostalCode",
  place: "highSchoolPlace"
};

const HIGH_SCHOOL_DETAIL_WORDS: Record<HighSchoolDetail, string> = {
  name: "name",
  startYear: "start year",
  endYear: "graduation year",
  city: "city",
  region: "state",
  postalCode: "ZIP code",
  place: "city and state"
};

const WHEN_WORDS = /\b(?:year|date|when)\b/;
const HIGH_SCHOOL_NAME_LABEL = /^(?:(?:name of (?:your |the )?)?(?:high|secondary) school(?: name| attended)?|(?:what|which) (?:high|secondary) school did you (?:attend|graduate from)\??|(?:high|secondary) school(?: name)? ?(?:\/|or) ?ged(?: name)?)$/;

/** Which high-school detail a label that names high school asks for, or null when it asks for none this rule answers. */
function highSchoolDetailOf(label: string): HighSchoolDetail | null {
  if (/\b(?:graduat\w*|completion|completed|finished|end)\b/.test(label) && WHEN_WORDS.test(label)) return "endYear";
  if (/\b(?:start|started|began|entered)\b/.test(label) && WHEN_WORDS.test(label)) return "startYear";
  if (/\b(?:zip|postal)\b/.test(label)) return "postalCode";
  if (/\blocation\b|\bcity(?:,| and| ?\/) ?state\b/.test(label)) return "place";
  if (/\bcity\b/.test(label)) return "city";
  if (/\b(?:state|province)\b/.test(label)) return "region";
  if (HIGH_SCHOOL_NAME_LABEL.test(label)) return "name";
  return null;
}

/** The one option equal to `value`, ignoring case, or undefined. */
function exactOption(value: string, options: string[]): string | undefined {
  const wanted = value.trim().toLocaleLowerCase("en-US");
  const matches = options.filter((option) => option.trim().toLocaleLowerCase("en-US") === wanted);
  return matches.length === 1 ? matches[0] : undefined;
}

/** (Track 195) "Did you graduate from high school?" as Yes or No: the saved high school's graduation year against today's year; the same year (month unknown) returns null. */
function highSchoolGraduatedDecision(field: BrowserField, label: string, rows: EducationRow[], today: string | undefined): FillDecision | null {
  if (!HIGH_SCHOOL_GRADUATED_LABEL.test(label) || !today) return null;
  const endYear = rows.find((row) => row.key === "high_school")?.endYear;
  if (endYear === null || endYear === undefined) return null;
  const year = Number(today.slice(0, 4));
  if (endYear === year) return null;
  const graduated = endYear < year;
  const option = graduatedOption(field, graduated);
  if (!option) return null;
  return {
    fieldId: field.id,
    action: "choose",
    value: option,
    basis: { kind: "profile", field: HIGH_SCHOOL_BASIS.endYear },
    reason: graduated
      ? "Your high school's saved graduation year has passed, so you graduated (asked for by name; your rule of 2026-11-26)."
      : "Your high school's saved graduation year is still ahead, so you have not graduated yet.",
    pause: null
  };
}

/**
 * The candidate's rule (2026-11-26) for questions about schools: a question
 * asking for every school attended gets one line per school (the college,
 * then the high school), and a question naming high school, secondary school,
 * or GED gets the high school's saved name, start or graduation year, city,
 * state, ZIP code, or "City, State" — typed, searched, or the one option that
 * fits. Nothing saved, or no fitting option, pauses when required and skips
 * when optional; a high-school question never takes the college's graduation
 * date; (Track 195) a "Did you graduate from high school?" Yes/No takes the saved high-school graduation year
 * against today's year. Null leaves the field to the other rules.
 */
function schoolQuestionDecision(field: BrowserField, schools: SchoolInputs | undefined, resolution: FieldResolution | undefined, today?: string): FillDecision | null {
  const label = normalizedLabel(field.label);
  const rows = schools?.rows ?? [];
  const place = schools?.highSchoolPlace ?? {};
  if (asksForAllSchools(label)) {
    if (field.kind !== "text" && field.kind !== "textarea") return null;
    const lines = schoolsAttendedLines(rows, place);
    if (!lines) return null;
    return fill(field, lines.join(field.kind === "textarea" ? "\n" : "; "), { kind: "profile", field: "education" },
      "Every school on your profile: the college, then the high school (your rule of 2026-11-26).");
  }
  if (!asksForHighSchool(label)) return null;
  const graduated = highSchoolGraduatedDecision(field, label, rows, today);
  if (graduated) return graduated;
  const detail = highSchoolDetailOf(label);
  const pause = (question: string) => pauseDecision(field, { question: question.slice(0, 500), key: null, scope: null, safeguard: false });
  if (!detail) {
    if (resolution?.status === "RESOLVED" && resolution.key === "graduation_date") {
      return field.required
        ? pause(`“${field.label}” asks about your high school; the saved graduation date is your college's, so it is not used here. What should it say?`)
        : skip(field, `“${field.label}” asks about your high school; the saved graduation date is your college's, so it stays empty.`);
    }
    return null;
  }
  const highSchool = rows.find((row) => row.key === "high_school");
  const year = (value: number | null | undefined) => (value === null || value === undefined ? undefined : String(value));
  const city = place.city?.trim() || undefined;
  const region = place.region?.trim() || undefined;
  const values: Record<HighSchoolDetail, string | undefined> = {
    name: highSchool?.school.trim() || undefined,
    startYear: year(highSchool?.startYear),
    endYear: year(highSchool?.endYear),
    city,
    region,
    postalCode: place.postalCode?.trim() || undefined,
    place: city && region ? `${city}, ${region}` : undefined
  };
  const yearDetail = detail === "startYear" || detail === "endYear";
  if (yearDetail && ((/\bdate\b/.test(label) && !/\b(?:year|when)\b/.test(label)) || field.kind === "date")) {
    return field.required
      ? pause(`Only your high school's ${detail === "startYear" ? "start" : "end"} year is saved; enter the date yourself.`)
      : skip(field, `Only your high school's ${detail === "startYear" ? "start" : "end"} year is saved, so this optional date stays empty.`);
  }
  const value = values[detail];
  if (!value) {
    return field.required
      ? pause(`Nothing saved states your high school's ${HIGH_SCHOOL_DETAIL_WORDS[detail]} for “${field.label}”. What should it say?`)
      : skip(field, "An optional high-school field with nothing saved stays empty.");
  }
  const basis = { kind: "profile" as const, field: HIGH_SCHOOL_BASIS[detail] };
  const reason = "Your high school on your profile (asked for by name; your rule of 2026-11-26).";
  if (field.widget === "autocomplete") return suggest(field, value, basis);
  if ((field.kind === "select" || field.kind === "radio") && field.options?.length) {
    const options = field.options;
    const option = detail === "name" ? sameNamedOption(value, options) ?? undefined
      : yearDetail ? options.find((entry) => entry.trim() === value)
      : detail === "region" ? stateOption(value, options) ?? exactOption(value, options)
      : exactOption(value, options);
    if (option) return { fieldId: field.id, action: "choose", value: option, basis, reason, pause: null };
    return pause(`Your profile says “${value}” for “${field.label}”, which is not one of its options. Which option should be chosen?`);
  }
  if (TEXT_KINDS.has(field.kind) || field.kind === "textarea" || (field.kind === "number" && yearDetail)) return fill(field, value, basis, reason);
  return null;
}

/**
 * A whole GPA label on a 4.0 scale ("GPA", "Undergraduate GPA", "Cumulative GPA",
 * "What is your GPA?", "GPA (out of 4.0)"), or a sentence asking for it
 * (GPA_SENTENCE_LABEL). A major, departmental, high-school, weighted, term, or
 * other-scale GPA never matches, so it is never answered with the profile GPA.
 */
const GPA_LABEL = /^(?:(?:what is|what's|whats|what was|what is\/was) your )?(?:(?:undergraduate|cumulative|current|overall|college|university|most current|most recent|college\/university|university\/college|current or final|current or most recent|final)\s+)*(?:gpa|grade point average)(?:\s*\(?(?:out of|on a|normalized to a)\s+4(?:\.0+)?(?:\s+scale)?\)?)?(?:\s*\((?:undergraduate|undergrad)\))?(?:\s*\(?(?:if applicable)\)?)?\??$/;
/** "Please specify the overall average grade (GPA) for your last/current degree:" (Veeva on Lever, 2026-11-26), "Please enter your GPA". */
const GPA_SENTENCE_LABEL = /^(?:please )?(?:specify|enter|select|provide|indicate|state)(?: your| the)?(?: overall| cumulative| current)?(?: average)?(?: grade(?: point average)?)? \(?gpa\)?(?: for your (?:last\/current|current\/last|current|most recent|last or current|current or most recent) degree)?[:?.]?$/;
const PROFILE_GPA = /^[0-4]\.\d{1,3}$/;
const GPA_NUMBER = String.raw`(\d(?:\.\d+)?)`;

/** "3.691" as "3.69": truncated, never rounded up, so it never overstates. */
function twoDecimalGpa(gpa: string): string {
  const [whole, fraction = ""] = gpa.split(".");
  return `${whole}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}

/** The most decimals any number in the option has ("3.3 - 3.69" is 2); null when it names no number. */
function optionDecimals(option: string): number | null {
  const numbers = option.match(/\d+(?:\.\d+)?/g);
  if (!numbers) return null;
  return Math.max(...numbers.map((number) => number.split(".")[1]?.length ?? 0));
}

/** "3.695" truncated to `decimals` places as a number (never rounded up). */
function truncatedGpa(gpa: string, decimals: number): number {
  const [whole, fraction = ""] = gpa.split(".");
  return decimals > 0 ? Number(`${whole}.${fraction.slice(0, decimals) || "0"}`) : Number(whole);
}

/** Whether a GPA list option's range holds the GPA; null when the option names no range it can read. */
/** (Track 79) "3.5+", "3.5 and above", "at least 3.5": the threshold of an at-least option; null for any other option. */
function gpaAtLeastThreshold(option: string): number | null {
  const text = option.toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
  const match = new RegExp(`^${GPA_NUMBER}\\s*(?:\\+|and above|or higher)$|^(?:above|at least)\\s+${GPA_NUMBER}$`).exec(text);
  return match ? Number(match[1] ?? match[2]) : null;
}

function gpaOptionContains(option: string, gpa: number, twoDecimals: string): boolean | null {
  const text = option.toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
  const between = new RegExp(`${GPA_NUMBER}\\s*(?:-|–|—|to)\\s*${GPA_NUMBER}`).exec(text);
  if (between) return gpa >= Number(between[1]) && gpa <= Number(between[2]);
  const below = new RegExp(`\\b(?:below|under|less than)\\s+${GPA_NUMBER}`).exec(text);
  if (below) return gpa < Number(below[1]);
  const atLeast = new RegExp(`${GPA_NUMBER}\\s*\\+|${GPA_NUMBER}\\s+(?:and above|or higher)\\b|\\b(?:above|at least)\\s+${GPA_NUMBER}`).exec(text);
  if (atLeast) return gpa >= Number(atLeast[1] ?? atLeast[2] ?? atLeast[3]) && gpa <= 4;
  // (Track 79) "3.6 out of 4.0" is the plain "3.6"; a plain option also equals the GPA read to its own decimals (the truncated pass).
  const plain = new RegExp(`^${GPA_NUMBER}$`).exec(text.replace(/\s*(?:out of|\/)\s*4(?:\.0+)?\.?$/, ""));
  if (plain) return Number(plain[1]) === Number(twoDecimals) || Number(plain[1]) === gpa;
  return null;
}

/**
 * A GPA field answered from the profile's GPA: a text or number box takes it
 * with two decimals (truncated; the saved precision only when the label asks
 * for three decimals), and a list or radio set takes the one option whose
 * range holds it. Null when the label is not a whole 4.0-scale GPA label or
 * no valid GPA is saved, so the usual rules apply (a required field pauses).
 */
function gpaDecision(field: BrowserField, gpa: string | undefined): FillDecision | null {
  const label = normalizedLabel(field.label).replace(/[‘’]/g, "'");
  // (Track 79) "What is your most current GPA? (If recently graduated, provide your GPA at graduation)": the trailing "(if …)" note is not part of the label.
  const bare = label.replace(/\s*\(if [^)]*\)\s*$/, "");
  // (Track 89) "If you are … within the past 24 months, what is your current or final GPA?", "For your most recent degree, what is/was your GPA …?"
  const core = bare.replace(/^(?:if you (?:are|were|have)\b[^,?]{0,120}|for your (?:most recent|current|last) degree),\s*/, "");
  const isGpa = (text: string) => GPA_LABEL.test(text) || GPA_SENTENCE_LABEL.test(text);
  if (!(isGpa(label) || isGpa(bare) || isGpa(core)) || field.widget === "autocomplete") return null;
  const saved = gpa?.trim();
  if (!saved || !PROFILE_GPA.test(saved)) return null;
  const basis = { kind: "profile" as const, field: "gpa" };
  const twoDecimals = twoDecimalGpa(saved);
  if (field.kind === "text" || field.kind === "number") {
    return fill(field, /\b(?:three|3) decimal/.test(label) ? saved : twoDecimals, basis, "The GPA on your profile.");
  }
  if ((field.kind === "select" || field.kind === "radio") && field.options?.length) {
    const value = Number(saved);
    const matches = field.options.filter((option) => gpaOptionContains(option, value, twoDecimals) === true);
    if (matches.length === 1) {
      return { fieldId: field.id, action: "choose", value: matches[0]!, basis, reason: "The GPA on your profile falls in this option's range.", pause: null };
    }
    // (Track 79) Several "at least" options hold the GPA (">4.0 | 4.0+ | 3.7+ | 3.5+ | 3.2+"): the highest threshold met, which never overstates.
    if (matches.length > 1) {
      const thresholds = matches.map((option) => ({ option, threshold: gpaAtLeastThreshold(option) }));
      if (thresholds.every((entry) => entry.threshold !== null)) {
        const highest = Math.max(...thresholds.map((entry) => entry.threshold!));
        const top = thresholds.filter((entry) => entry.threshold === highest);
        if (top.length === 1) {
          return { fieldId: field.id, action: "choose", value: top[0]!.option, basis, reason: "The highest GPA threshold on this list that the GPA on your profile meets.", pause: null };
        }
      }
    }
    if (matches.length === 0) {
      // Ranges written to two decimals ("3.0 - 3.29", "3.3 - 3.69") leave a three-decimal GPA between them:
      // read it truncated to each option's own decimals, which never moves it up a range.
      const truncated = field.options.filter((option) => {
        const decimals = optionDecimals(option);
        return decimals !== null && gpaOptionContains(option, truncatedGpa(saved, decimals), twoDecimals) === true;
      });
      if (truncated.length === 1) {
        return { fieldId: field.id, action: "choose", value: truncated[0]!, basis, reason: "The GPA on your profile, read to this option's decimals, falls in its range.", pause: null };
      }
    }
    return pauseDecision(field, {
      question: `Your profile GPA fits none or several of the options for "${field.label}". Which option should be chosen?`.slice(0, 500),
      key: null,
      scope: null,
      safeguard: false
    });
  }
  return null;
}

// (Track 89) "Please specify the grading scale used by your current school.", "Please select the corresponding GPA scale:".
const GPA_SCALE_LABEL = /^(?:please )?(?:select|specify|indicate|choose)(?: the| your)?(?: corresponding)? (?:gpa|grading|grade) scale(?: used by your (?:current )?(?:school|university|college))?[:?.]?$|^(?:gpa|grading) scale[:?]?$/;
const FOUR_POINT = /^(?:0(?:\.0+)?\s*-\s*)?4(?:\.0+)?(?:\s*(?:point|pt))?(?:\s+scale)?$|^(?:out of|on a)\s+4(?:\.0+)?(?:\s+scale)?$/;

/**
 * (Track 89) A GPA scale list answered with its one 4.0-scale option, for a valid profile GPA of at most 4.0 (a
 * profile GPA above 4.0 is not on a 4.0 scale). Null otherwise, so the usual rules apply.
 */
function gpaScaleDecision(field: BrowserField, gpa: string | undefined): FillDecision | null {
  if ((field.kind !== "select" && field.kind !== "radio") || field.widget === "autocomplete" || !field.options?.length) return null;
  if (!GPA_SCALE_LABEL.test(normalizedLabel(field.label))) return null;
  const saved = gpa?.trim();
  if (!saved || !PROFILE_GPA.test(saved) || Number(saved) > 4.0) return null;
  const hits = field.options.filter((option) => FOUR_POINT.test(option.toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim()));
  return hits.length === 1
    ? { fieldId: field.id, action: "choose", value: hits[0]!, basis: { kind: "profile", field: "gpa" }, reason: "The GPA on your profile is on a 4.0 scale.", pause: null }
    : null;
}

// (Track 219) A graduate or doctorate GPA list (Rocket Lab on Greenhouse, 2026-12-05: "Graduate GPA: Please convert your GPA to a 4.0
// scale. Select "Not Applicable" if you do not have a doctorate GPA"; SpaceX's "GPA (Graduate)"). Never an undergraduate GPA.
const GRADUATE_GPA_LABEL = /^(?:graduate|graduate school|master'?s|doctorate|doctoral|ph\.? ?d\.?)(?: degree)? (?:gpa|grade point average)(?:\s*\([^)]*\))?(?:\s*[:.?-].*)?$|^(?:gpa|grade point average) \((?:graduate|master'?s|doctorate|doctoral|ph\.? ?d\.?)\)(?:\s*[:.?-].*)?$/;
const UNDERGRADUATE_WORD = /\b(?:undergrad\w*|bachelor'?s?)\b/;
/** (Track 219) Saved highest levels below a bachelor's degree: with a bachelor's degree still in progress, no graduate study. */
const BELOW_BACHELOR_LEVELS: ReadonlySet<string> = new Set(["High School Diploma", "Associate's Degree"]);

/**
 * (Track 219) A graduate or doctorate GPA list or radio set takes its one not-applicable option ("Not Applicable", "Other/Not
 * Applicable", "N/A") when the candidate has no graduate study: a bachelor's degree on the profile whose graduation date is still
 * ahead, and a saved highest level of education completed below a bachelor's degree. Null otherwise (no saved level, another
 * degree, a passed or unknown graduation date, a text box, an undergraduate or bachelor's wording anywhere in the question, or not
 * exactly one not-applicable option), so the usual rules apply.
 */
function graduateGpaNotApplicableDecision(field: BrowserField, inputs: PlannerInputs): FillDecision | null {
  if ((field.kind !== "select" && field.kind !== "radio") || field.widget === "autocomplete" || field.multiple || !field.options?.length) return null;
  const straight = (text: string) => normalizedLabel(text).replace(/[‘’]/g, "'");
  if (!GRADUATE_GPA_LABEL.test(straight(field.label)) || UNDERGRADUATE_WORD.test(straight(questionTextOf(field)))) return null;
  const education = inputs.education;
  const today = inputs.standing?.today;
  const graduation = education?.graduation?.date;
  if (!education?.degree || bachelorKind(education.degree) === null || !graduation || !today || graduation <= today) return null;
  if (!inputs.highestEducation || !BELOW_BACHELOR_LEVELS.has(inputs.highestEducation)) return null;
  const hits = field.options.filter((option) => isNotApplicableOption(option));
  if (hits.length !== 1) return null;
  return {
    fieldId: field.id, action: "choose", value: hits[0]!,
    basis: { kind: "fact", key: "highest_education_completed", scope: "global" },
    reason: "You have no graduate study: your saved highest level of education completed is below a bachelor's degree and your bachelor's degree is still in progress, so this graduate GPA question takes its one Not Applicable option.",
    pause: null
  };
}

/** "Are you a current college student majoring in computer science (or a related field)?" */
const CS_MAJOR_LABEL = /^are you (?:a |an )?(?:current(?:ly)? )?(?:enrolled )?(?:college |university |undergraduate )?(?:student )?(?:majoring|studying|enrolled) in computer science(,? (?:or|and\/or) (?:a |an )?(?:related|similar|relevant)(?: technical)? (?:field|discipline|major|area)(?: of study)?)?\??$/;

/**
 * "Yes" to a current-computer-science-student question when the profile's
 * field of study is computer science and the graduation date is still ahead
 * of the run's local date. Only "Yes" is ever derived; otherwise null, so the
 * usual rules apply (a required field pauses).
 */
function csMajorDecision(field: BrowserField, inputs: PlannerInputs): FillDecision | null {
  if (field.kind !== "select" && field.kind !== "radio") return null;
  const match = CS_MAJOR_LABEL.exec(normalizedLabel(field.label));
  if (!match) return null;
  const study = inputs.profile.fieldOfStudy?.trim().toLocaleLowerCase("en-US") ?? "";
  const named = study === "computer science" || (Boolean(match[1]) && /\bcomputer sciences?\b/.test(study));
  const graduation = inputs.education?.graduation?.date;
  const today = inputs.standing?.today;
  if (!named || !graduation || !today || graduation <= today) return null;
  const yes = (field.options ?? []).filter((option) => /^yes\b/i.test(option.trim()));
  if (yes.length !== 1) return null;
  return {
    fieldId: field.id,
    action: "choose",
    value: yes[0]!,
    basis: { kind: "profile", field: "fieldOfStudy" },
    reason: "Your profile's field of study is computer science and your graduation date is still ahead.",
    pause: null
  };
}

/** "Are you currently enrolled at <School>?", "Are you an undergrad, masters or PhD student from <School>?", "Do you currently attend <School>?" */
const NAMED_SCHOOL_QUESTION = /^(?:are you\b(.{0,80}?)\b(?:(?:students?|undergrad(?:uate)?s?|enrolled)\s+(?:at|from|of|in)|attending(?:\s+at)?)|do you (?:currently |presently )?attend)\s+(.+?)[\s?.!:]*$/i;
/** Past, future, alumni, staff, transfer, and high-school wordings are not current study at the school; they wait for the candidate. */
const NOT_CURRENT_STUDY = /\b(?:ever|previously|formerly|former|alumn\w*|graduated|graduate of|attended|employ\w*|work(?:ed|ing|s)?|faculty|staff|affiliat\w*|transfer\w*|admitted|accepted|applied|applying|plan(?:ning)? to|intend\w*|incoming|future|prospective|high school|secondary school|exchange|visiting|study abroad)\b/i;
/** Wordings that ask more than current study at the school; only a different school's No may answer them. */
const STUDY_QUALIFIER = /\b(?:full[- ]?time|part[- ]?time|online|evening|honou?rs)\b/i;
const STUDY_LEVEL = /\b(?:undergrad(?:uate)?s?|bachelor'?s?|master'?s|masters|ph\.?\s?d\.?|doctoral|doctorate|graduate|mba)\b/gi;
const UNDERGRADUATE_LEVEL = /^(?:undergrad(?:uate)?s?|bachelor'?s?)$/i;

/**
 * A Yes/No question whether the candidate studies at one named school (Track 57), compared with the profile's school
 * (namedSchoolRelation): another institution is No; the profile's own school is Yes only while the graduation date is
 * still ahead, with no full-time/part-time-style qualifier, and, when the question names levels, with an undergraduate
 * level among them for a bachelor's profile; anything ambiguous returns null so the usual rules apply (a required field
 * pauses). A saved answer for the question (fact, question memory, or recorded wording) comes first.
 */
function namedSchoolDecision(field: BrowserField, inputs: PlannerInputs, resolution: FieldResolution | undefined): FillDecision | null {
  if (field.kind !== "select" && field.kind !== "radio") return null;
  if (field.widget === "autocomplete") return null;
  if (resolution?.status === "RESOLVED" || resolution?.status === "REMEMBERED_ANSWER") return null;
  const label = stripRequiredMarker(field.label.replace(/\(optional\)/gi, "")).label.replace(/\s+/g, " ").trim();
  if (NOT_CURRENT_STUDY.test(label)) return null;
  const match = NAMED_SCHOOL_QUESTION.exec(label);
  if (!match) return null;
  const named = match[2]!
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/\s+(?:this|next|for|during|as of|currently|right now|starting|beginning|in (?:the )?(?:fall|spring|summer|winter|autumn|\d{4}))\b.*$/i, "")
    .replace(/^the\s+/i, "")
    .trim();
  if (!named || /\b(?:or|nor)\b|and\/or|\//i.test(named)) return null;
  if (/^(?:a|an|any|some|your|this|that|our|one|another|accredited|four-year|two-year|2-year|4-year)\b/i.test(named)) return null;
  if (!/\b(?:university|college|institute|polytechnic)\b/i.test(named)) return null;
  const school = inputs.education?.school?.trim();
  if (!school) return null;
  const options = field.options ?? [];
  const pick = (pattern: RegExp): string | null => {
    const found = options.filter((option) => pattern.test(option.trim()));
    return found.length === 1 ? found[0]! : null;
  };
  const relation = namedSchoolRelation(named, school);
  const basis = { kind: "profile" as const, field: "school" };
  if (relation === "different") {
    const no = pick(/^no\b/i);
    return no
      ? { fieldId: field.id, action: "choose", value: no, basis, reason: "The school this question names is a different institution from the school on your profile.", pause: null }
      : null;
  }
  if (relation !== "same" || STUDY_QUALIFIER.test(label)) return null;
  const graduation = inputs.education?.graduation?.date;
  const today = inputs.standing?.today;
  if (!graduation || !today || graduation <= today) return null;
  const levels = label.match(STUDY_LEVEL) ?? [];
  if (levels.length > 0 && !(inputs.education?.degree && bachelorKind(inputs.education.degree) && levels.some((level) => UNDERGRADUATE_LEVEL.test(level)))) return null;
  const yes = pick(/^yes\b/i);
  return yes
    ? { fieldId: field.id, action: "choose", value: yes, basis, reason: "The school this question names is the school on your profile, and your graduation date is still ahead.", pause: null }
    : null;
}

/**
 * (Track 92b) Saved pronouns answer only the candidate's own pronoun question (isOwnPronounsQuestion, ats/field-roles.ts).
 * On any other label a `pronouns` resolution is dropped and the field is held like a recognized question nothing saved
 * settles (required: it pauses; optional: it stays empty). The question mapper already refuses such a label; this keeps
 * the planner safe on its own. (Track 179) One that already shows a value is asked as a question (it pauses), because
 * nothing saved confirms the shown value.
 */
function ownPronounsOnly(field: BrowserField, resolution: FieldResolution | undefined): FieldResolution | undefined {
  return (resolution?.status === "RESOLVED" || resolution?.status === "NEEDS_INPUT") && resolution.key === "pronouns" && !isOwnPronounsQuestion(field.label)
    ? { status: "UNAVAILABLE", held: true }
    : resolution;
}

/**
 * "he/him" matches "He/Him/His": the saved pronouns are a prefix of exactly one option's. When saved
 * pronouns naming one set also start a combined option (Rippling's "She/her/hers, they/them/theirs" beside
 * "She/her/hers"), only the options naming one set count.
 */
function matchPronounOption(saved: string, options: string[]): string | undefined {
  const tokens = (text: string) => text.split("/").map((token) => token.trim().toLocaleLowerCase("en-US")).filter(Boolean);
  const wanted = tokens(saved);
  if (wanted.length === 0) return undefined;
  const matches = options.filter((option) => {
    const offered = tokens(option);
    return wanted.length <= offered.length && wanted.every((token, index) => offered[index] === token);
  });
  if (matches.length === 1) return matches[0];
  const oneSet = (text: string) => !/[,;&]| and | or /i.test(text);
  if (matches.length > 1 && oneSet(saved)) {
    const single = matches.filter(oneSet);
    if (single.length === 1) return single[0];
  }
  return undefined;
}

function pauseRecord(field: BrowserField, decision: FillDecision, sensitive: boolean): PauseRecord {
  return {
    fieldId: field.id,
    label: field.label,
    ...(field.fullLabel ? { fullLabel: field.fullLabel } : {}),
    question: decision.pause?.question ?? `How should "${field.label}" be answered?`,
    suggestedKey: decision.pause?.key ?? null,
    suggestedScope: decision.pause?.scope ?? null,
    safeguard: decision.pause?.safeguard ?? false,
    sensitive,
    upload: field.kind === "file",
    status: "open",
    answer: null,
    draft: null,
    fieldKind: field.kind,
    ...pauseOptions(field.options),
    ...(field.multiple ? { multiple: true } : {}),
    ...(decision.pause?.heldByRule ? { heldByRule: true as const } : {})
  };
}

export type { RecognizedForm };

/** (Track 106) The pause of a required question whose answer control the agent could not read (isUnreadQuestion). */
export function unreadQuestionPause(label: string): string {
  return `The agent could not fill "${label}": it could not read this required question's answer choices on the page, so the run is held rather than submitted. Fill it in the browser.`;
}

/** The plain reason a data-retention or processing consent checkbox waits for the candidate. */
export const CONSENT_QUESTION = "consent checkbox: needs your OK";

const CONSENT_PATTERN = /\b(?:consent|agree|authori[sz]e)\b[^.]{0,120}\b(?:retain|retention|store|storing|process|processing|keep)\b[^.]{0,80}\b(?:data|information|details)\b|\bretain my (?:data|information)\b/i;

/** A checkbox asking the candidate's consent to keep or process their data ("… has my consent to retain my data … for up to 3 years"). */
export function isConsentCheckbox(label: string): boolean {
  return CONSENT_PATTERN.test(label);
}

/** NFKD, no combining marks, lowercase, single spaces, no trailing punctuation. */
function normalizeSuggestion(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("en-US")
    .replace(/\s+/g, " ").trim().replace(/[\s.,;:!?]+$/, "");
}

/**
 * The suggestion a type-ahead should take for a saved value, or null: the
 * one that equals it; else the only one with the same words, ignoring
 * punctuation, case, accents, and the words of/the/at/and/in ("University of
 * California, Davis" takes "University of California - Davis"); else the
 * only one that starts with it; else, for a
 * "City, Region" value, the only "City, …" suggestion that names the region
 * as a whole word, trying a US state's other form next ("Springfield, IL"
 * takes "Springfield, Illinois, United States"; "Springfield, Illinois" takes
 * "Springfield, IL, USA"). Never a guess between several.
 */
export function matchSuggestion(value: string, options: string[]): string | null {
  const wanted = normalizeSuggestion(value);
  if (!wanted) return null;
  const normalized = options.map((option) => ({ option, text: normalizeSuggestion(option) })).filter((entry) => entry.text);
  const exact = normalized.find((entry) => entry.text === wanted);
  if (exact) return exact.option;
  const key = sameNameKey(value);
  if (key) {
    const named = options.filter((option) => sameNameKey(option) === key);
    if (named.length === 1) return named[0]!;
    if (named.length > 1) return null;
  }
  // A whole-word prefix: "Berkeley, CA" does not start "Berkeley, California".
  const prefixed = normalized.filter((entry) => entry.text.startsWith(wanted) && !/[a-z0-9]/.test(entry.text.charAt(wanted.length)));
  if (prefixed.length === 1) return prefixed[0]!.option;
  if (prefixed.length > 1) return null;
  const comma = wanted.indexOf(",");
  if (comma > 0) {
    const city = wanted.slice(0, comma).trim();
    const region = wanted.slice(comma + 1).trim();
    if (city && region) {
      const alternate = usStateAlternate(region);
      for (const form of alternate ? [region, alternate] : [region]) {
        const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const word = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`);
        const regional = normalized.filter((entry) => entry.text.startsWith(`${city},`) && word.test(entry.text.slice(city.length + 1)));
        if (regional.length === 1) return regional[0]!.option;
        if (regional.length > 1) return null;
      }
    }
  }
  // A phone-country list ("+1 (United States)", "United States +1"): the one option naming the country, any US spelling.
  const dialing = options.filter((option) => DIALING_CODE_OPTION.some((pattern) => pattern.test(option.replace(/\s+/g, " ").trim())));
  if (dialing.length > 0) return matchCountryOption(value, dialing);
  return null;
}

/** A phone-country option: "+1 (United States)", "+1 United States", or "United States (+1)". */
const DIALING_CODE_OPTION = [/^\(?\+\d{1,4}\)?\s*\((.+)\)$/, /^\(?\+\d{1,4}\)?\s+(.+)$/, /^(.+?)\s*\(?\+\d{1,4}\)?$/];

type ContactKey = keyof ContactProfile | "email" | "phone" | "portfolioUrl" | "currentLocation";

/**
 * Standard contact labels only, matched against the whole label, so a
 * question like "Which city would you prefer to work in?" never receives the
 * mailing city.
 */
const CONTACT_LABELS: Array<{ key: ContactKey; pattern: RegExp }> = [
  { key: "fullName", pattern: /^(?:full |legal |your )?name$|^full legal name$|^your full name$|^first (?:&|and) last name$|^what is your (?:full |legal |full legal )?name\??$/ },
  { key: "email", pattern: /^e-?mail(?: address)?$/ },
  { key: "phone", pattern: /^(?:phone|mobile|cell|telephone)(?: phone)?(?: number)?$/ },
  { key: "linkedinUrl", pattern: /^linked ?in(?: profile)?(?: url| link)?$|^linked ?in (?:profile|profle)(?: url| link)?$|^(?:please )?(?:(?:provide|share|enter|include|add|paste) )?(?:a |the |your )?(?:link|url) (?:to|for|of) (?:your )?linked ?in(?: profile| page)?\.?$/ },
  { key: "githubUrl", pattern: /^git ?hub(?: profile)?(?: url| link)?$|^(?:please )?(?:link|share|provide|enter) (?:to )?(?:a link to )?your git ?hub(?: profile)?$|^git ?hub or (?:personal )?(?:website|portfolio)$/ },
  { key: "portfolioUrl", pattern: /^(?:portfolio|personal website|website|personal site)(?: url| link)?$|^portfolio(?: website)?$/ },
  { key: "currentLocation", pattern: /^(?:current )?location$|^location \(city\)$|^where are you (?:currently )?(?:located|based)\??$|^location ?- ?city and state of residence$|^city and state of residence$|^current city and state$/ },
  { key: "preferredName", pattern: /^preferred(?: first)? name(?: \((?:if )?(?:different|applicable)[^)]*\))?\??$|^what is your preferred (?:first )?name\??$|^(?:what )?name (?:do you|would you like to) (?:prefer to )?(?:go by|be called)\??$/ },
  { key: "legalFirstName", pattern: /^(legal )?(first|given|first\/given) name$/ },
  { key: "legalLastName", pattern: /^(legal )?(last|family|last\/family) name$|^surname$/ },
  { key: "addressLine1", pattern: /^(street )?address( line)? ?1$|^street address$|^address$|^home address(?: line)? ?1$|^(?:home|mailing|permanent) street address$/ },
  { key: "addressLine2", pattern: /^address( line)? ?2$|^(apartment|apt|suite|unit)(,? (suite|unit|etc\.?))*$/ },
  { key: "addressCity", pattern: /^city$|^town\/city$|^city\/town$|^(?:what|which) city do you (?:currently )?(?:reside|live) in\??$|^(?:current )?city of residence$/ },
  { key: "addressRegion", pattern: /^(state|province|region)$|^state\/province$|^state or province$|^(?:what|which) (?:u\.?s\.? )?state(?: or (?:canadian )?province)? do you (?:currently )?(?:reside|live) in\??$|^(?:current )?state of residence$|^state abbreviation$|^state\/territory$|^state or territory$|^residing state$|^state\/province of residence$/ },
  { key: "addressPostalCode", pattern: /^(postal|zip)( code)?$|^zip\/postal code$|^postal\/zip code$|^(?:(?:what is|please (?:enter|provide)) )?(?:the |your )?(?:zip|postal)(?: code)? (?:of|for) your (?:(?:primary|current|permanent|home) )?(?:residence|home|address)(?: in the united states)?\.?$/ },
  { key: "addressCountry", pattern: /^country$|^country \/ territory$|^country\/territory$|^(?:phone )?country(?: phone| dialing)? code(?: picker)?$|^(?:current )?country of residence$|^residing country$|^(?:please )?select the country (?:where|in which) you (?:currently )?(?:reside|live)\.?$|^(?:what|which) country do you (?:currently )?(?:reside|live) in\??$/ },
  { key: "phoneType", pattern: /^phone (device )?type$|^type of phone$|^phone number type$/ },
  { key: "fieldOfStudy", pattern: /^(field|area) of study$|^major$|^major\(s\)$|^discipline$|^major or field of study$|^field of study or major$|^major ?\/ ?field of study$|^field of study ?\/ ?major$|^what is your major\??$|^(?:please )?(?:select|choose|enter|indicate|specify|provide) your major:?$|^(?:please )?(?:select|choose|enter|indicate|specify|provide) your (?:field|area) of study:?$|^what is your (?:field|area) of study\??$|^what is your (?:field|area) of study ?\/ ?(?:degree program|program|major)\??$|^start typing your discipline'?s name(?:…|\.\.\.)?$/ }
];

// (Track 219) A permanent residence asked one part at a time (Nintendo on Greenhouse, 2026-12-05: "What is your permanent residence home
// city?", "… home state?" as a list, "What is your permanent residence zip code?"; Minitab on Greenhouse, 2026-12-05: "Please list the
// state that you permanently reside in" as a text area). The profile address is the permanent address (10-candidate-memory-policy 014,
// 119). "residence"/"reside" only, never a "permanent resident" status question.
const PERMANENT_RESIDENCE_PARTS: ReadonlyArray<{ key: "addressCity" | "addressRegion" | "addressPostalCode"; pattern: RegExp }> = [
  { key: "addressCity", pattern: /^(?:what is )?your permanent (?:residence|home)(?: home)? city$|^(?:please (?:list|enter|provide) )?the city (?:that |where |in which )?you permanently (?:reside|live)(?: in)?$/ },
  { key: "addressRegion", pattern: /^(?:what is )?your permanent (?:residence|home)(?: home)? state$|^(?:please (?:list|enter|provide) )?the state (?:that |where |in which )?you permanently (?:reside|live)(?: in)?$/ },
  { key: "addressPostalCode", pattern: /^(?:what is )?your permanent (?:residence|home)(?: home)? (?:zip|postal)(?: code)?$/ }
];

/** (Track 219) The profile address part a permanent-residence question asks, or null. */
function permanentResidencePart(label: string): "addressCity" | "addressRegion" | "addressPostalCode" | null {
  const normalized = normalizedLabel(label).replace(/[\s:?*.]+$/, "");
  return PERMANENT_RESIDENCE_PARTS.find((entry) => entry.pattern.test(normalized))?.key ?? null;
}

/**
 * (Track 219) A permanent-residence city, state, or ZIP question answered from the profile address: typed into a text box or text
 * area, or the one matching option of a list (a state list by the saved name or its USPS code). Null otherwise, so the usual rules apply.
 */
function permanentResidenceDecision(field: BrowserField, profile: PlannerInputs["profile"]): FillDecision | null {
  if (field.widget === "autocomplete") return null;
  const key = permanentResidencePart(field.label);
  if (!key) return null;
  const value = profile[key]?.trim();
  if (!value) return null;
  const basis = { kind: "profile" as const, field: key };
  const reason = "The address on your profile, which is your permanent address.";
  if (TEXT_KINDS.has(field.kind) || field.kind === "textarea") return fill(field, value, basis, reason);
  if ((field.kind === "select" || field.kind === "radio") && field.options?.length) {
    const option = exactOption(value, field.options) ?? (key === "addressRegion" ? stateOption(value, field.options) : undefined);
    return option ? { fieldId: field.id, action: "choose", value: option, basis, reason, pause: null } : null;
  }
  return null;
}

// (Track 90) Lever's demographic survey opens with "What is your location?" over a list of every country, and shows its
// questions (the ethnicity boxes among them) only once a country is chosen.
const SURVEY_LOCATION_LABEL = /^what is your location$/;
const COUNTRY_LIST_MIN_OPTIONS = 50;

/**
 * (Track 90) "What is your location?" asked as a list of countries (at least COUNTRY_LIST_MIN_OPTIONS options, Lever's
 * demographic survey) takes the one option naming the profile address's country. Any other label, a shorter list (an
 * office list), a text box, or no single matching country: null, so the field is planned as before.
 */
function surveyCountryDecision(field: BrowserField, profile: PlannerInputs["profile"]): FillDecision | null {
  if (field.kind !== "select" || field.widget === "autocomplete" || (field.options?.length ?? 0) < COUNTRY_LIST_MIN_OPTIONS) return null;
  if (!SURVEY_LOCATION_LABEL.test(normalizedLabel(field.label).replace(/[\s:?*]+$/, ""))) return null;
  const country = profile.addressCountry?.trim();
  const option = country ? matchCountryOption(country, field.options ?? []) : null;
  return option
    ? { fieldId: field.id, action: "choose", value: option, basis: { kind: "profile", field: "addressCountry" }, reason: "This list asks only for a country: the country of the address on your profile.", pause: null }
    : null;
}

/**
 * A profile value on a list whose options name it differently: the category
 * naming the field of study, or the country of the profile address for a
 * "Where are you currently located?" list of countries. Null otherwise.
 */
function profileListDecision(field: BrowserField, contact: { key: ContactKey; value: string }, profile: PlannerInputs["profile"]): FillDecision | null {
  if (contact.key === "fieldOfStudy") {
    const option = fieldOfStudyCategoryOption(contact.value, field.options ?? []);
    return option
      ? { fieldId: field.id, action: "choose", value: option, basis: { kind: "profile", field: "fieldOfStudy" }, reason: "The option on this list that names the field of study on your profile.", pause: null }
      : null;
  }
  if (contact.key === "currentLocation") {
    const country = profile.addressCountry?.trim();
    const option = country ? matchCountryOption(country, field.options ?? []) : null;
    return option
      ? { fieldId: field.id, action: "choose", value: option, basis: { kind: "profile", field: "addressCountry" }, reason: "This list asks only for a country: the country of the address on your profile.", pause: null }
      : null;
  }
  return null;
}

/**
 * (Track 83) What a type-ahead is typed for a profile value its suggestions name differently: a two-letter U.S. state
 * code types the state's name ("CA" types "California", so "California, United States" is picked), except in a
 * "State Abbreviation" box; a field of study types the one read option naming its category ("Engineering - Computer
 * Science / Software"). Otherwise the profile value.
 */
function typeAheadText(contact: { key: ContactKey; value: string; label: string }, options: string[] | undefined): string {
  if (contact.key === "addressRegion" && /^[a-z]{2}$/i.test(contact.value) && !/abbreviation/.test(contact.label)) {
    return US_STATE_NAMES_BY_CODE[contact.value.toUpperCase()] ?? contact.value;
  }
  if (contact.key === "fieldOfStudy" && options?.length) return fieldOfStudyCategoryOption(contact.value, options) ?? contact.value;
  return contact.value;
}

/** A label compared whole: lowercase, no "(optional)", no required marker, single spaces. */
function normalizedLabel(label: string): string {
  return stripRequiredMarker(label.toLocaleLowerCase("en-US").replace(/\(optional\)/g, "")).label
    .replace(/\s+/g, " ").trim();
}

function contactValue(label: string, profile: PlannerInputs["profile"]): { key: ContactKey; value: string; label: string } | null {
  const whole = normalizedLabel(label);
  // Oracle's "First/Given Name (Please enter with letters a-z, …)": the instruction after the label is not part of it.
  const plain = whole.replace(/\s*\(please [^)]*\)\s*$/, "");
  // (Track 79) "LinkedIn Profile URL:": a trailing colon, question mark, or asterisk is not part of the label.
  const forms = [...new Set([whole, plain, ...[whole, plain].map((form) => form.replace(/[\s:?*]+$/, ""))])].filter(Boolean);
  for (const normalized of forms) {
    for (const { key, pattern } of CONTACT_LABELS) {
      if (!pattern.test(normalized)) continue;
      const value = contactField(key, profile)?.trim();
      if (!value) return null;
      // (Track 88) "… ZIP code of your primary residence in the United States." takes the ZIP only of a U.S. address.
      if (/in the united states\.?$/.test(normalized) && !US_COUNTRY_KEYS.has(countryKey(profile.addressCountry ?? ""))) return null;
      // "State Abbreviation" takes the two-letter USPS code; a region that is no US state is not this field's answer.
      if (normalized === "state abbreviation") {
        const code = /^[a-z]{2}$/i.test(value) ? value : usStateAlternate(value);
        return code && /^[a-z]{2}$/i.test(code) && usStateAlternate(code) ? { key, value: code.toUpperCase(), label: normalized } : null;
      }
      return { key, value, label: normalized };
    }
  }
  return null;
}

function contactField(key: ContactKey, profile: PlannerInputs["profile"]): string | undefined {
  if (key === "currentLocation") {
    // "City, Region" only when both are on the profile.
    const city = profile.addressCity?.trim();
    const region = profile.addressRegion?.trim();
    return city && region ? `${city}, ${region}` : undefined;
  }
  return profile[key];
}
