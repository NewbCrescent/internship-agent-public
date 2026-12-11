import type { DatabaseSync } from "node:sqlite";

import { getCandidate, getCurrentFact, getCurrentFacts, listResumeEntries } from "@internship-agent/db";
import {
  anyEmployerAuthorizationQuestion,
  availabilityCoversProgram,
  candidateFactSchema,
  currentEmploymentQuestion,
  degreeLevelOf,
  employerRelationshipQuestion,
  enteringYearAtSummer,
  experienceNamesEmployer,
  exportControlCategory,
  factDefinitions,
  formatFactValue,
  fullDurationQuestion,
  graduationInWindow,
  mentionsCompany,
  outsideActivitiesQuestion,
  planApplicationHistory,
  postingGraduationWindowQuestion,
  postingPayAnswer,
  restrictiveCovenantActive,
  SAN_FRANCISCO,
  savedCurrentRole,
  scopeKey,
  termStandingQuestion,
  termStandingValue,
  tierAEntailment,
  type CandidateFact,
  type CandidateFactKey,
  type CandidateFactValue,
  type CurrentRoleEntry,
  type ExportControlCategory,
  type FactScope,
  type MappedQuestion,
  type QuestionContext,
  type QuestionResolution,
  type StandardAnswersFile,
  type WorkHistoryEntry,
  workHistoryCurrentEmployment,
  workHistoryPreviousEmployment
} from "@internship-agent/domain";

import type { FactFile } from "./profile-facts";

/**
 * Resolve-time rules for the candidate's standard legal and background
 * answers: the seven answers built from saved facts (U.S. person, U.S. citizen
 * or national, U.S. citizen or permanent resident, F-1 OPT (only ever No, from
 * a saved U.S. citizenship or citizen/national or permanent-resident status),
 * the unrestricted right to work in the United States (Yes from a saved U.S.
 * citizenship or citizen/national or permanent-resident status, No from a saved
 * No to U.S. work authorization, never from work authorization alone), and the
 * salary rule; Track 162: government employment counting military service,
 * Yes from either saved Yes and No only from both saved Nos; Track 165:
 * government employment counting military service and government-owned
 * companies, Yes from any saved Yes and No only from all three saved Nos, and
 * current employment from the saved complete work history), the
 * non-solicitation agreement's end date (after it, the agreement answers No
 * and its explanation is not used), and the guard that never lets the
 * explanation name a former employer. Every answer comes from the
 * candidate's saved facts; a missing one asks the candidate. Reasons never
 * contain saved values or employer names. (Track 169) Also current employment, employer and job title from a saved
 * current employer and its one approved current experience entry, class standing at the start of the posting's stated
 * summer term from the application's graduation date, and the saved relationship and outside-activity answers ("None"
 * for a list wording when the answer is No). (Track 208) Also graduation within the posting's stated window (by
 * month) and availability for the posting's stated internship dates, answered only Yes; a comparison that would give
 * No holds.
 */

const NOTE = "Standard legal and background answers given by the candidate (pnpm profile:facts).";

type Lookup = {
  question: string;
  mapping: MappedQuestion;
};

function needs(lookup: Lookup, reason: string): QuestionResolution {
  return { status: "NEEDS_INPUT", question: lookup.question, mapping: lookup.mapping, reason };
}

function resolved(lookup: Lookup, fact: CandidateFact): QuestionResolution {
  return { status: "RESOLVED", question: lookup.question, mapping: lookup.mapping, fact, displayAnswer: formatFactValue(fact.value) };
}

function withValue(fact: CandidateFact, value: CandidateFactValue): CandidateFact {
  return candidateFactSchema.parse({ ...fact, value });
}

/** A schema-valid fact built from saved facts; never a candidate_facts row. */
function derived(candidateId: string, key: CandidateFactKey, value: CandidateFactValue, base: Pick<CandidateFact, "rememberedAt" | "createdAt">, note: string): CandidateFact {
  const definition = factDefinitions[key];
  return candidateFactSchema.parse({
    id: `derived:${key}`,
    candidateId,
    key,
    scope: { kind: "global" },
    value,
    valueType: definition.valueType,
    source: "user",
    sourceDetail: { kind: "profile", question: note },
    confidence: 1,
    sensitivity: definition.sensitivity,
    reusePolicy: definition.reusePolicy,
    rememberedAt: base.rememberedAt,
    createdAt: base.createdAt,
    supersededAt: null,
    supersededById: null,
    revokedAt: null
  });
}

/** True when the text names a company a current saved fact says the candidate worked at. */
export function formerEmployerNamed(database: DatabaseSync, candidateId: string, text: string): boolean {
  return getCurrentFacts(database, candidateId).some((fact) =>
    fact.key === "previously_worked_here" && fact.value === true && fact.scope.kind === "company" && mentionsCompany(text, fact.scope.name)
  );
}

/**
 * (Track 165) The saved experience entries (not archived), each with whether it is a work-history row
 * (planApplicationHistory: in work history, approved, not archived).
 */
export function savedExperience(database: DatabaseSync, candidateId: string): WorkHistoryEntry[] {
  const listed = listResumeEntries(database, candidateId);
  const workIds = new Set(planApplicationHistory({ entries: listed, candidate: null, graduationDate: null }).work.map((row) => row.entryId));
  return listed
    .filter((entry) => entry.section === "experience" && !entry.archivedAt)
    .map((entry) => ({ company: entry.current.title, current: entry.current.isCurrent, workRow: workIds.has(entry.id) }));
}

/** (Track 169) The saved experience entries (not archived) as current-role candidates for the saved current employer. */
function currentExperience(database: DatabaseSync, candidateId: string): CurrentRoleEntry[] {
  return listResumeEntries(database, candidateId)
    .filter((entry) => entry.section === "experience" && !entry.archivedAt)
    .map((entry) => ({ company: entry.current.title, role: entry.current.role, current: entry.current.isCurrent, approved: entry.current.reviewStatus === "APPROVED" }));
}

/**
 * (Track 169, the candidate's decision 2026-12-05) A short current-employer or current-job-title question, answered only
 * once the candidate saved a current employer: the employer itself, or the role on the one approved current experience
 * entry naming it. Null (today's handling continues) when the question is not one of these or no current employer is saved.
 */
export function resolveCurrentEmploymentQuestion(
  database: DatabaseSync,
  candidateId: string,
  question: string,
  context: QuestionContext
): QuestionResolution | null {
  const which = currentEmploymentQuestion(question, context.fieldKind);
  if (!which) return null;
  const saved = getCurrentFact(database, candidateId, "current_employer", { kind: "global" });
  if (!saved || saved.source !== "user" || typeof saved.value !== "string") return null;
  const mapping: MappedQuestion = {
    status: "MAPPED",
    key: which === "employer" ? "current_employer" : "current_job_title",
    scope: { kind: "global" },
    confidence: 0.9,
    method: "deterministic",
    explanation: "(Track 169) Current employer or job title, from your saved current employer and its current experience entry."
  };
  if (saved.reusePolicy !== "auto") {
    return { status: "REQUIRES_CONFIRMATION", question, reason: "This fact's reuse policy requires direct confirmation.", policy: "fact_policy", fact: saved };
  }
  const lookup: Lookup = { question, mapping };
  const role = savedCurrentRole(saved.value, currentExperience(database, candidateId));
  if ("hold" in role) return needs(lookup, role.hold);
  if (which === "employer") return resolved(lookup, saved);
  if (!role.role) return needs(lookup, "Your current experience entry has no role; answer it directly.");
  return resolved(lookup, derived(candidateId, "current_job_title", role.role, saved, "Built from the role on your current experience entry for your saved current employer."));
}

/** (Track 165) True when a saved experience entry names the posting's company or the employer site's tenant, or the question names the entry's company (strict). */
export function experienceNamesPostingEmployer(database: DatabaseSync, candidateId: string, question: string, context: QuestionContext): boolean {
  return experienceNamesEmployer(savedExperience(database, candidateId), {
    companyName: context.companyName ?? null,
    employerSite: context.employerSite ?? null,
    question,
    loose: false
  });
}

/**
 * (Track 165) With no saved previous-employment answer: a saved complete work history with no role at the posting's
 * company gives a built No (WORK_HISTORY_ENTAILMENTS). Null when the work history is not saved as complete (the caller
 * keeps asking); a reason when it is but cannot settle the question.
 */
export function workHistoryPreviousEmploymentFact(
  database: DatabaseSync,
  candidateId: string,
  question: string,
  context: QuestionContext
): { fact: CandidateFact } | { reason: string } | null {
  const complete = getCurrentFact(database, candidateId, "work_history_complete", { kind: "global" });
  if (!complete || complete.value !== true || complete.source !== "user") return null;
  if (complete.reusePolicy !== "auto") return { reason: "This fact's reuse policy requires direct confirmation." };
  const result = workHistoryPreviousEmployment({
    complete: true,
    entries: savedExperience(database, candidateId),
    companyName: context.companyName ?? null,
    employerSite: context.employerSite ?? null,
    question
  });
  if ("hold" in result) return { reason: result.hold };
  return { fact: derived(candidateId, "previously_worked_here", false, complete, "Built from your saved complete work history: no role in it is at this company.") };
}

/**
 * The answer for a standard key that needs a rule beyond the saved fact's own
 * value, or null for keys the normal lookup answers.
 */
export function resolveStandardAnswer(
  database: DatabaseSync,
  candidateId: string,
  question: string,
  mapping: MappedQuestion,
  context: QuestionContext,
  today: string
): QuestionResolution | null {
  const lookup: Lookup = { question, mapping };
  const read = new Map<string, CandidateFact | null>();
  const get = (key: CandidateFactKey, scope: FactScope = { kind: "global" }): CandidateFact | null => {
    const id = `${key}|${scopeKey(scope)}`;
    if (!read.has(id)) read.set(id, getCurrentFact(database, candidateId, key, scope));
    return read.get(id) ?? null;
  };
  const result = resolveRule(database, candidateId, lookup, context, today, get);
  if (!result) return null;
  // Mirrors the normal lookup: a fact whose reuse policy is not "auto" is confirmed directly.
  const confirm = [...read.values()].find((fact) => fact && fact.reusePolicy !== "auto");
  if (confirm) {
    return {
      status: "REQUIRES_CONFIRMATION",
      question,
      reason: "This fact's reuse policy requires direct confirmation.",
      policy: "fact_policy",
      fact: confirm
    };
  }
  return result;
}

function exportCategoryOf(fact: CandidateFact | null): ExportControlCategory | null {
  return fact && typeof fact.value === "string" ? exportControlCategory(fact.value) : null;
}

function affirmedUnrestrictedStatus(fact: CandidateFact | null): boolean {
  if (fact?.source !== "user" || typeof fact.value !== "string") return false;
  const status = fact.value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();
  return /^(?:i am )?(?:a )?(?:u\.s\. (?:citizen(?: or national)?|national|lawful permanent resident)|lawful permanent resident of the united states)\.?$/.test(status);
}

function resolveRule(
  database: DatabaseSync,
  candidateId: string,
  lookup: Lookup,
  context: QuestionContext,
  today: string,
  get: (key: CandidateFactKey, scope?: FactScope) => CandidateFact | null
): QuestionResolution | null {
  const key = lookup.mapping.key;
  const make = (value: CandidateFactValue, base: Pick<CandidateFact, "rememberedAt" | "createdAt">, note: string) => resolved(lookup, derived(candidateId, key, value, base, note));
  const noExport = "No export-control status is saved; the candidate adds it with pnpm profile:facts.";

  if (key === "us_person") {
    const status = get("us_person_export_controls");
    const category = exportCategoryOf(status);
    if (status && category) return make(category !== "none", status, "Built from your saved export-control status.");
    // (Track 160) Tier A of span answering: only a hand-written entailment answers a statement of fact.
    const entailed = tierAEntailment("us_person", (from) => get(from));
    if (entailed) {
      return make(entailed.rule.answer, entailed.from, "Built from your saved U.S. citizenship answer: a U.S. citizen is a U.S. person under the export control rules.");
    }
    return needs(lookup, noExport);
  }

  if (key === "us_citizen_or_national") {
    const citizen = get("us_citizen");
    if (citizen?.value === true) return make(true, citizen, "Built from your saved U.S. citizenship answer.");
    const status = get("us_person_export_controls");
    const category = exportCategoryOf(status);
    if (!status || !category) return needs(lookup, noExport);
    return make(category === "citizen_or_national", status, "Built from your saved export-control status.");
  }

  if (key === "us_citizen_or_permanent_resident") {
    const citizen = get("us_citizen");
    if (citizen?.value === true) return make(true, citizen, "Built from your saved U.S. citizenship answer.");
    const status = get("us_person_export_controls");
    const category = exportCategoryOf(status);
    if (!status || !category) return needs(lookup, noExport);
    if (category === "permanent_resident") return make(true, status, "Built from your saved export-control status.");
    if (category === "citizen_or_national") {
      // A U.S. national who is not a citizen is neither; without the citizenship answer it is unknown.
      if (citizen?.value === false) return make(false, status, "Built from your saved citizenship answer and export-control status.");
      return needs(lookup, "No U.S. citizenship answer is saved; the candidate adds it with pnpm profile:facts.");
    }
    return make(false, status, "Built from your saved export-control status.");
  }

  if (key === "f1_optional_practical_training") {
    // OPT and its STEM extension exist only for F-1 students; a U.S. citizen, national, or permanent resident has neither.
    const citizen = get("us_citizen");
    if (citizen?.value === true) return make(false, citizen, "Built from your saved U.S. citizenship answer (OPT is for F-1 students).");
    const status = get("us_person_export_controls");
    const category = exportCategoryOf(status);
    if (status && (category === "citizen_or_national" || category === "permanent_resident")) {
      return make(false, status, "Built from your saved export-control status (OPT is for F-1 students).");
    }
    return needs(lookup, "Your saved answers do not say whether you are on or eligible for F-1 OPT; answer it directly.");
  }

  if (key === "unrestricted_us_work_authorization") {
    // Citizens, nationals, and permanent residents may work in the United States without restriction; a saved No to U.S. work authorization is a No.
    const citizen = get("us_citizen");
    const status = get("us_person_export_controls");
    const strict = anyEmployerAuthorizationQuestion(lookup.question) === "exact";
    const category = strict ? null : exportCategoryOf(status);
    const citizenshipBasis = citizen?.value === true && (!strict || citizen.source === "user");
    const statusBasis = strict ? affirmedUnrestrictedStatus(status)
      : category === "citizen_or_national" || category === "permanent_resident";
    const unrestricted = citizenshipBasis ? citizen : statusBasis ? status : null;
    const authorized = get("authorized_to_work", { kind: "country", code: "US" });
    if (authorized?.value === false && (!strict || authorized.source === "user")) {
      return unrestricted
        ? needs(lookup, "Your saved answers disagree about working in the United States; answer it directly.")
        : make(false, authorized, "Built from your saved U.S. work authorization answer.");
    }
    if (unrestricted) {
      return make(true, unrestricted, unrestricted === citizen ? "Built from your saved U.S. citizenship answer." : "Built from your saved export-control status.");
    }
    return needs(lookup, "Your saved answers do not say whether your right to work in the United States is unrestricted; answer it directly.");
  }

  if (key === "salary_expectation") {
    const rule = get("salary_expectation_rule");
    if (!rule) return needs(lookup, "No salary rule is saved.");
    const answer = postingPayAnswer(context.postingPay, { fieldKind: context.fieldKind, question: lookup.question });
    if (answer.kind === "hold") return needs(lookup, answer.reason);
    return make(answer.text, rule, "Your salary rule: the posting's stated pay as an hourly figure.");
  }

  if (key === "non_solicitation") {
    const agreement = get("non_solicitation");
    if (!agreement) return needs(lookup, "No non-solicitation answer is saved.");
    if (agreement.value !== true) return resolved(lookup, agreement);
    const ends = get("non_solicitation_ends");
    if (!ends || typeof ends.value !== "string") return needs(lookup, "The non-solicitation agreement's end date is not saved.");
    return resolved(lookup, restrictiveCovenantActive(ends.value, today) ? agreement : withValue(agreement, false));
  }

  if (key === "non_solicitation_explanation") {
    const agreement = get("non_solicitation");
    const ends = get("non_solicitation_ends");
    const active = agreement?.value === true && typeof ends?.value === "string" && restrictiveCovenantActive(ends.value, today);
    if (!active) return needs(lookup, "The saved non-solicitation agreement has ended or is not saved; its explanation is not used.");
    const explanation = get("non_solicitation_explanation");
    if (!explanation || typeof explanation.value !== "string") return needs(lookup, "No non-solicitation explanation is saved.");
    if (formerEmployerNamed(database, candidateId, explanation.value)) {
      return needs(lookup, "The saved explanation names a former employer; answer it directly.");
    }
    return resolved(lookup, explanation);
  }

  if (key === "non_compete_or_non_solicitation") {
    const agreement = get("non_solicitation");
    const combined = get("non_compete_or_non_solicitation");
    if (agreement?.value === true) {
      const ends = get("non_solicitation_ends");
      if (!ends || typeof ends.value !== "string") return needs(lookup, "The non-solicitation agreement's end date is not saved.");
      if (restrictiveCovenantActive(ends.value, today)) {
        return combined ? resolved(lookup, combined) : needs(lookup, "No answer for a combined non-compete or non-solicitation question is saved.");
      }
      // After the end date only the non-compete answer is left.
      const nonCompete = get("non_compete");
      return nonCompete ? resolved(lookup, nonCompete) : needs(lookup, "No non-compete answer is saved.");
    }
    return combined ? resolved(lookup, combined) : needs(lookup, "No answer for a combined non-compete or non-solicitation question is saved.");
  }

  if (key === "non_solicitation_restricts_this_job") {
    const agreement = get("non_solicitation");
    if (!agreement) return needs(lookup, "No non-solicitation answer is saved.");
    const restricts = get("non_solicitation_restricts_this_job");
    if (agreement.value === true) {
      const ends = get("non_solicitation_ends");
      if (!ends || typeof ends.value !== "string") return needs(lookup, "The non-solicitation agreement's end date is not saved.");
      if (restrictiveCovenantActive(ends.value, today)) {
        return restricts ? resolved(lookup, restricts) : needs(lookup, "No answer to whether the agreement restricts this role is saved.");
      }
      return resolved(lookup, withValue(restricts ?? agreement, false));
    }
    return resolved(lookup, restricts ?? withValue(agreement, false));
  }

  // (Track 162) Government employment counting military service: Yes from either saved Yes, No only from both saved Nos.
  if (key === "government_or_military_service_ever") {
    const government = get("government_employment_ever");
    const military = get("military_service_ever");
    if (government?.value === true) return make(true, government, "Built from your saved government employment answer.");
    if (military?.value === true) return make(true, military, "Built from your saved military service answer.");
    if (government?.value === false && military?.value === false) {
      return make(false, government, "Built from your saved government employment and military service answers.");
    }
    return needs(lookup, "Your saved answers do not say both whether you held a government job and whether you served in the military; answer it directly.");
  }

  // (Track 165) Government employment counting military service and government-owned companies: Yes from any saved Yes,
  // No only from all three saved Nos.
  if (key === "government_service_or_owned_entity_ever") {
    const government = get("government_employment_ever");
    const military = get("military_service_ever");
    const owned = get("government_owned_company_employment_ever");
    if (government?.value === true) return make(true, government, "Built from your saved government employment answer.");
    if (military?.value === true) return make(true, military, "Built from your saved military service answer.");
    if (owned?.value === true) return make(true, owned, "Built from your saved government-owned company answer.");
    if (government?.value === false && military?.value === false && owned?.value === false) {
      return make(false, government, "Built from your saved government employment, military service, and government-owned company answers.");
    }
    return needs(lookup, "Your saved answers do not say whether you held a government job, served in the military, and worked for a government-owned company; answer it directly.");
  }

  // (Track 165) Current employment from the saved complete work history (WORK_HISTORY_ENTAILMENTS).
  if (key === "currently_employed") {
    // (Track 169) A saved current employer answers Yes, only while one approved current experience entry names it.
    const employer = get("current_employer");
    if (employer && employer.source === "user" && typeof employer.value === "string") {
      const role = savedCurrentRole(employer.value, currentExperience(database, candidateId));
      if ("hold" in role) return needs(lookup, role.hold);
      return make(true, employer, "Built from your saved current employer: an approved experience entry for it is marked current.");
    }
    const complete = get("work_history_complete");
    if (complete?.value !== true || complete.source !== "user") {
      return needs(lookup, "Your saved answers do not say that your work history is complete; answer it directly.");
    }
    const result = workHistoryCurrentEmployment({ complete: true, entries: savedExperience(database, candidateId) });
    if ("hold" in result) return needs(lookup, result.hold);
    return make(result.answer, complete, result.answer
      ? "Built from your saved work history: a job in it is marked current."
      : "Built from your saved complete work history: no job in it is marked current.");
  }

  // (Track 169) Class standing at the start of the posting's stated summer term, from this application's graduation date.
  if (key === "term_class_standing" || key === "term_class_standing_matches") {
    const unsettled = "The question does not ask your class standing at the start of the internship in a way the rule settles; answer it directly.";
    const term = context.postingTerm;
    if (!term) return needs(lookup, "The posting does not state its term, so your class standing at its start is not worked out; answer it directly.");
    if (term.season !== "summer") return needs(lookup, "Only a summer term's class standing is worked out from your graduation date; answer it directly.");
    const asked = termStandingQuestion(lookup.question, term);
    if (!asked) return needs(lookup, unsettled);
    const graduation = applicationGraduation(database, candidateId, context, get);
    if (!graduation) return needs(lookup, "No graduation date is saved for this application's profile; answer it directly.");
    const entering = enteringYearAtSummer(graduation.date, term);
    if (entering === null) return needs(lookup, "Your graduation date does not place you in a four-year bachelor's program during this summer term; answer it directly.");
    const value = termStandingValue(asked, entering);
    if ((key === "term_class_standing") !== (typeof value === "string")) return needs(lookup, unsettled);
    return make(value, graduation.base, "Built from this application's graduation date and the posting's stated summer term.");
  }

  // (Track 208) Graduation within the posting's stated window, by month; only a Yes is ever answered.
  if (key === "graduation_in_posting_window") {
    const asked = postingGraduationWindowQuestion(lookup.question);
    if (!asked) return needs(lookup, "The question does not ask about the posting's graduation window in a way the rule settles; answer it directly.");
    const window = context.postingGraduationWindow;
    if (!window) return needs(lookup, "The posting does not state one graduation window by month, so your graduation date is not compared with it; answer it directly.");
    if (asked.levels.length > 0) {
      const level = degreeLevelOf(getCandidate(database, candidateId)?.degree);
      if (!level || !asked.levels.includes(level)) return needs(lookup, "The question names a degree level your saved degree does not show; answer it directly.");
    }
    const graduation = applicationGraduation(database, candidateId, context, get);
    if (!graduation) return needs(lookup, "No graduation date is saved for this application's profile; answer it directly.");
    if (graduation.date.slice(0, 7) < today.slice(0, 7)) return needs(lookup, "Your saved graduation date is not ahead of today, so an expected graduation is not worked out; answer it directly.");
    if (!graduationInWindow(graduation.date, window)) return needs(lookup, "Your saved graduation date falls outside the window the posting states; the agent never answers No for you here, so answer it directly.");
    return make(true, graduation.base, "Built from this application's graduation date and the graduation window the posting states.");
  }

  // (Track 208) Availability for the posting's stated internship dates (and its stated length); only a Yes is ever answered.
  if (key === "available_for_posting_dates") {
    if (!fullDurationQuestion(lookup.question)) return needs(lookup, "The question does not ask about the whole internship in a way the rule settles; answer it directly.");
    const program = context.postingProgramDates;
    if (!program) return needs(lookup, "The posting does not state one set of internship start and end dates, so your availability is not compared with them; answer it directly.");
    const start = get("available_start_date");
    const end = get("available_end_date");
    if (!start || !end || start.source !== "user" || end.source !== "user" || typeof start.value !== "string" || typeof end.value !== "string") {
      return needs(lookup, "Your availability start and end dates are not both saved; answer it directly.");
    }
    if (!availabilityCoversProgram({ start: start.value, end: end.value }, program)) return needs(lookup, "Your saved availability does not cover the internship dates the posting states; the agent never answers No for you here, so answer it directly.");
    return make(true, start, "Built from your saved availability dates and the internship dates the posting states.");
  }

  // (Track 169) Relationships with the company applied to, and outside activities while employed by it.
  if (key === "relationships_with_employer" || key === "outside_activities_during_employment") {
    const own = key === "relationships_with_employer" && lookup.mapping.scope.kind === "company" ? get(key, lookup.mapping.scope) : null;
    const fact = own ?? get(key);
    if (!fact || fact.source !== "user") {
      return needs(lookup, key === "relationships_with_employer"
        ? "No answer about relationships with the companies you apply to is saved; answer it directly."
        : "No answer about outside activities while employed is saved; answer it directly.");
    }
    const kind = key === "relationships_with_employer"
      ? employerRelationshipQuestion(lookup.question, { companyName: context.companyName ?? null, employerSite: context.employerSite ?? null, fieldKind: context.fieldKind })
      : outsideActivitiesQuestion(lookup.question, context.fieldKind);
    if (fact.value === true) return kind === "list" ? needs(lookup, "Your saved answer is Yes; describe it directly.") : resolved(lookup, fact);
    return kind === "list" ? { ...resolved(lookup, fact), displayAnswer: "None" } as QuestionResolution : resolved(lookup, fact);
  }

  return null;
}

/**
 * (Track 169) The graduation date this application's resume prints, in the run's own order (runGraduation): a
 * channel application reads only the channel's saved date; any other the global saved date, else the profile's.
 */
function applicationGraduation(
  database: DatabaseSync,
  candidateId: string,
  context: QuestionContext,
  get: (key: CandidateFactKey, scope?: FactScope) => CandidateFact | null
): { date: string; base: Pick<CandidateFact, "rememberedAt" | "createdAt"> } | null {
  const dated = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}/.test(value);
  if (context.applicationChannel) {
    const fact = get("graduation_date", { kind: "application_channel", channel: context.applicationChannel });
    return fact && dated(fact.value) ? { date: fact.value, base: fact } : null;
  }
  const fact = get("graduation_date");
  if (fact && dated(fact.value)) return { date: fact.value, base: fact };
  const candidate = getCandidate(database, candidateId);
  return candidate && dated(candidate.graduationDate) ? { date: candidate.graduationDate, base: { rememberedAt: null, createdAt: candidate.updatedAt } } : null;
}

/** The standard answers file as profile:facts entries (source "user", provenance notes); preferred_first_name goes to the profile instead. */
export function standardAnswerFactFile(file: StandardAnswersFile): FactFile {
  const nonSolicitation = file.non_solicitation;
  const agreementNote = `${NOTE} Confirmed: ${nonSolicitation.confirmed}`.slice(0, 500);
  const global = { kind: "global" } as const;
  const fact = (key: FactFile["facts"][number]["key"], value: CandidateFactValue, note = NOTE) => ({ key, scope: global, value, note });
  return {
    facts: [
      fact("us_citizen", file.us_citizen),
      fact("us_person_export_controls", file.us_person_export_controls),
      fact("security_clearance_eligible", file.security_clearance_eligible),
      fact("holds_security_clearance", file.holds_security_clearance),
      fact("criminal_conviction", file.criminal_conviction),
      fact("government_debarment_or_exclusion", file.government_debarment_or_exclusion),
      fact("non_compete", file.non_compete),
      fact("non_solicitation", nonSolicitation.answer, agreementNote),
      ...(nonSolicitation.answer
        ? [
          fact("non_solicitation_ends", nonSolicitation.ends, agreementNote),
          fact("non_solicitation_explanation", nonSolicitation.explanation, agreementNote),
          fact("non_solicitation_restricts_this_job", nonSolicitation.agreement_restricts_this_job, agreementNote)
        ]
        : []),
      fact("non_compete_or_non_solicitation", nonSolicitation.combined_non_compete_or_non_solicit_question, agreementNote),
      fact("conflict_of_interest", file.conflict_of_interest),
      fact("relative_government_official", file.relative_government_official),
      fact("immediate_family_health_care_professional", file.immediate_family_health_care_professional),
      { key: "lives_within_50_miles", scope: { kind: "location", name: SAN_FRANCISCO }, value: file.lives_within_50_miles_of_san_francisco, note: NOTE },
      fact("salary_expectation_rule", "posting_pay_hourly"),
      fact("concerns_working_on_dod_projects", file.concerns_working_on_dod_projects)
    ],
    revoke: []
  };
}
