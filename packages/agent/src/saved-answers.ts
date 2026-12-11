import type { DatabaseSync } from "node:sqlite";

import { getCurrentFact } from "@internship-agent/db";
import {
  selfIdentificationKeys,
  statedGraduationWindow,
  statedPostingTerm,
  statedProgramDates,
  type CandidateFact,
  type JobLocation,
  type JobPosting,
  type QuestionContext,
  type SelfIdentificationAnswers
} from "@internship-agent/domain";
import { readPlace } from "@internship-agent/jobs";

/**
 * The posting's employer, its one stated country, its cities with their
 * countries, and its stated pay, for company- and country-scoped answers,
 * U.S.-wide relocation (Track 62: a named city is inside the United States
 * only when the posting's place of that name is), and the salary rule. A
 * location's country is its stored code, else the one country its region or
 * location text names ("Fixture City, FL" is US). When no location gives a
 * country, the title's one exact country word does (Track 79: "Software
 * Engineering Intern (US) - Summer 2027"). A posting in several countries, or
 * none known, gives no country, so authorization and sponsorship questions
 * without a country keep pausing. (Track 169) Also the one season and year the
 * posting states (title first, then the snapshot text), for the term-standing
 * rule; none or several give no term. (Track 208) Also the one graduation window and the one set of internship dates
 * the snapshot text states, for the posting graduation-window and full-duration rules; none, several, or an unclear
 * reading give neither.
 */
export function postingQuestionContext(
  posting: Pick<JobPosting, "companyName" | "locations"> & Partial<Pick<JobPosting, "compensation" | "title" | "snapshot">> | null | undefined
): QuestionContext {
  if (!posting) return {};
  const located = [...new Set(posting.locations.map(locationCountry).filter((code): code is string => Boolean(code)))];
  const titled = located.length === 0 && posting.title ? titleCountry(posting.title) : null;
  const countries = titled ? [titled] : located;
  const pay = posting.compensation;
  const places = posting.locations.flatMap((location) => {
    const city = location.city?.trim();
    const countryCode = locationCountry(location);
    return city && countryCode ? [{ city, countryCode }] : [];
  }).slice(0, 50);
  const term = posting.title !== undefined ? statedPostingTerm(posting.title, posting.snapshot?.normalizedText ?? "") : null;
  const text = posting.snapshot?.normalizedText ?? "";
  const graduationWindow = text ? statedGraduationWindow(text) : null;
  const programDates = text ? statedProgramDates(text) : null;
  return {
    companyName: posting.companyName,
    ...(countries.length === 1 ? { postingCountryCode: countries[0]! } : {}),
    ...(places.length > 0 ? { postingPlaces: places } : {}),
    ...(pay ? { postingPay: { minimum: pay.minimum, maximum: pay.maximum, currency: pay.currency, period: pay.period } } : {}),
    ...(term ? { postingTerm: term } : {}),
    ...(graduationWindow ? { postingGraduationWindow: graduationWindow } : {}),
    ...(programDates ? { postingProgramDates: programDates } : {})
  };
}

/** The posting's places as "City, Region" (else the stated text), for "are you located in or near the city" options. */
export function postingLocationNames(posting: Pick<JobPosting, "locations"> | null | undefined): string[] {
  return (posting?.locations ?? []).map((location) => location.city && location.region ? `${location.city}, ${location.region}` : location.raw);
}

const TITLE_COUNTRIES: ReadonlyMap<string, string> = new Map([
  ["us", "US"], ["usa", "US"], ["u.s.", "US"], ["u.s", "US"], ["u.s.a.", "US"], ["u.s.a", "US"], ["united states", "US"],
  ["canada", "CA"],
  ["uk", "GB"], ["united kingdom", "GB"]
]);

/** (Track 79) The one country a posting title names as a whole piece ("Intern (US) - Summer 2027"); null for none or several. */
function titleCountry(title: string): string | null {
  const codes = new Set<string>();
  for (const piece of title.split(/[(),|/]|\s+[-–—]\s+/)) {
    const code = TITLE_COUNTRIES.get(piece.trim().toLocaleLowerCase("en-US"));
    if (code) codes.add(code);
  }
  return codes.size === 1 ? [...codes][0]! : null;
}

/** A location's country: the stored code, else the single country its region or text names; null otherwise. */
function locationCountry(location: Pick<JobLocation, "countryCode" | "region" | "raw">): string | null {
  if (location.countryCode) return location.countryCode.toUpperCase();
  const codes = new Set<string>();
  const pieces = [location.region ?? "", ...location.raw.split(/,|\s+-\s+|\s+\|\s+/)];
  for (const piece of pieces) {
    if (!piece.trim()) continue;
    const reading = readPlace(piece);
    if (reading?.kind === "us-state") codes.add("US");
    else if (reading?.kind === "ca-province") codes.add("CA");
    else if (reading?.kind === "country") codes.add(reading.code);
  }
  return codes.size === 1 ? [...codes][0]! : null;
}

/**
 * The candidate's saved voluntary self-identification answers; only the EEO
 * option matcher reads them. Never logged, never sent to a model.
 */
export function savedSelfIdentification(database: DatabaseSync, candidateId: string): SelfIdentificationAnswers {
  const answers: SelfIdentificationAnswers = {};
  for (const key of selfIdentificationKeys) {
    const fact = getCurrentFact(database, candidateId, key, { kind: "global" });
    if (fact && fact.source === "user" && fact.reusePolicy === "auto" && typeof fact.value === "string") answers[key] = fact.value;
  }
  return answers;
}

/**
 * Whether the candidate's saved U.S. citizenship settles a work-authorization Yes (Track 62; the candidate's
 * statement, 2026-11-27: "I am a citizen"): the fact is a Yes to U.S. work authorization (or the derived unrestricted
 * U.S. right to work), and the current global `us_citizen` fact is a Yes the candidate saved for automatic reuse.
 * Only then may the planner pick the one option citizenship makes true.
 */
export function usCitizenSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact): boolean {
  if (fact.value !== true) return false;
  const authorization = (fact.key === "authorized_to_work" && fact.scope.kind === "country" && fact.scope.code.toUpperCase() === "US")
    || fact.key === "unrestricted_us_work_authorization";
  if (!authorization) return false;
  const citizen = getCurrentFact(database, candidateId, "us_citizen", { kind: "global" });
  return citizen !== null && citizen.value === true && citizen.source === "user" && citizen.reusePolicy === "auto";
}

/**
 * (Track 177) Whether the candidate's saved No to ever holding a security clearance settles which No option a saved No to holding
 * one picks ("No, Never have held a Security Clearance" beside "No, Currently Inactive …"): the fact is a No to holding a
 * clearance, and the current global `security_clearance_ever_held` fact is a No the candidate saved for automatic reuse.
 * A narrow mirror of `usCitizenSettles`.
 */
export function clearanceNeverHeldSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact): boolean {
  if (fact.key !== "holds_security_clearance" || fact.value !== false) return false;
  const ever = getCurrentFact(database, candidateId, "security_clearance_ever_held", { kind: "global" });
  return ever !== null && ever.value === false && ever.source === "user" && ever.reusePolicy === "auto";
}

/**
 * (Track 140) Whether the candidate's saved U.S. citizenship settles a combined sponsorship denial (Podium, Aquatic):
 * the fact is a No to employment sponsorship, and the current global `us_citizen` fact is a Yes the candidate saved
 * for automatic reuse. Only then may the planner pick the one option that affirms citizenship while denying
 * sponsorship. A narrow mirror of `usCitizenSettles`.
 */
export function sponsorshipCitizenSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact): boolean {
  if (fact.key !== "requires_sponsorship" || fact.value !== false) return false;
  const citizen = getCurrentFact(database, candidateId, "us_citizen", { kind: "global" });
  return citizen !== null && citizen.value === true && citizen.source === "user" && citizen.reusePolicy === "auto";
}

/**
 * (Track 180) Whether the candidate's saved No to U.S. sponsorship settles a U.S. work-authorization Yes asked with
 * sponsorship-only options ("I do not need any sponsorship | I do need sponsorship"): the fact is a Yes to U.S. work
 * authorization, and the current `requires_sponsorship` fact for the United States is a No the candidate saved for
 * automatic reuse. A narrow mirror of `usCitizenSettles`.
 */
export function usNoSponsorshipSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact): boolean {
  if (fact.key !== "authorized_to_work" || fact.value !== true || fact.scope.kind !== "country" || fact.scope.code.toUpperCase() !== "US") return false;
  const sponsorship = getCurrentFact(database, candidateId, "requires_sponsorship", { kind: "country", code: "US" });
  return sponsorship !== null && sponsorship.value === false && sponsorship.source === "user" && sponsorship.reusePolicy === "auto";
}

/**
 * (Track 205) Whether the candidate's saved Yes to full-time enrollment settles a highest-education label's own rule for a current
 * student ("If currently enrolled, please select the highest degree received."): the fact is the saved highest_education_completed,
 * and the current global `enrolled_full_time` fact is a Yes the candidate saved for automatic reuse. A narrow mirror of `usCitizenSettles`.
 */
export function currentlyEnrolledSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact): boolean {
  if (fact.key !== "highest_education_completed") return false;
  const enrolled = getCurrentFact(database, candidateId, "enrolled_full_time", { kind: "global" });
  return enrolled !== null && enrolled.value === true && enrolled.source === "user" && enrolled.reusePolicy === "auto";
}

/** (Track 89) Whether a saved on-site Yes may pick a "Yes, I will relocate …" option: the posting's one stated country is the U.S. and the candidate saved a U.S.-wide relocation Yes for automatic reuse. */
export function usRelocationSettles(database: DatabaseSync, candidateId: string, fact: CandidateFact, context: QuestionContext): boolean {
  if (fact.key !== "work_arrangement" || fact.value !== true) return false;
  if (context.postingCountryCode?.toUpperCase() !== "US") return false;
  const relocation = getCurrentFact(database, candidateId, "willing_to_relocate", { kind: "country", code: "US" });
  return relocation !== null && relocation.value === true && relocation.source === "user" && relocation.reusePolicy === "auto";
}
