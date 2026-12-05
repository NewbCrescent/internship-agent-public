import type { BrowserFieldKind } from "./browser";
import { mentionsCompany, mentionsCompanyLead, mentionsSiteTenant, normalizeCompanyName } from "./company-name";

/**
 * (Track 169) Current employment, relationships with the company applied to, and outside activities while employed.
 * The candidate, 2026-12-05: "lmaooo say yes then for [current venture]", "for employment if that was the standard", "dont' put
 * co-founder", "put what I put in my resume", "as the title"; and, answering relationship and outside-activity
 * questions: "no relationships with any company, [current venture] answer is no". The current employer is the candidate's saved
 * statement; the title is always the role on the one approved current experience entry naming it, never a guess. The
 * saved current job stays out of the work history, so past-employment rules are unchanged.
 */

function normalized(question: string): string {
  return question
    .toLocaleLowerCase("en-US")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\((?:optional|required)\)\s*$/, "")
    .replace(/[\s*:]+$/, "")
    .trim();
}

const CURRENT_EMPLOYER = /^(?:(?:what is|what's|who is|enter|please (?:enter|provide)|name of)\s+)?(?:your\s+|the\s+)?(?:current|present)(?:\s+or\s+(?:most\s+recent|previous|last|former|past|prior))?\s+(?:company|employer|organi[sz]ation)(?:\s+name)?\s*\??$/;
const CURRENT_TITLE = /^(?:(?:what is|what's|enter|please (?:enter|provide))\s+)?(?:your\s+|the\s+)?(?:current|present)(?:\s+or\s+(?:most\s+recent|previous|last|former|past|prior))?\s+(?:job\s+title|title|position(?:\s+title)?)\s*\??$/;

/**
 * "employer" for a short current-employer question ("Current company", "Current or most recent employer"), "title" for
 * a short current-title question ("What is your current or previous job title?"), else null. Checkboxes ("Current
 * role", "I currently work here") and anything longer or different ("Current location", "Most recent employer" alone,
 * "Current employer phone number") are never mapped.
 */
export function currentEmploymentQuestion(question: string, fieldKind?: BrowserFieldKind): "employer" | "title" | null {
  if (fieldKind === "checkbox") return null;
  const n = normalized(question);
  if (CURRENT_EMPLOYER.test(n)) return "employer";
  if (CURRENT_TITLE.test(n)) return "title";
  return null;
}

export type CurrentRoleEntry = { company: string; role: string | null; current: boolean; approved: boolean };

/**
 * The one approved current experience entry naming the saved current employer (exact company identity), or why the
 * question holds. Hold reasons never contain values.
 */
export function savedCurrentRole(employer: string, entries: readonly CurrentRoleEntry[]): { company: string; role: string | null } | { hold: string } {
  const wanted = normalizeCompanyName(employer);
  const hits = wanted.length === 0 ? [] : entries.filter((entry) => entry.current && entry.approved && normalizeCompanyName(entry.company) === wanted);
  if (hits.length === 0) return { hold: "Your saved current employer is not an approved experience entry marked current; answer it directly." };
  if (hits.length > 1) return { hold: "Several current experience entries name your saved current employer; answer it directly." };
  const hit = hits[0]!;
  return { company: hit.company, role: hit.role?.trim() || null };
}

const NEGATED = /\bnot\b|n't\b|\bnever\b|\bno longer\b|\bunless\b|\bexcept\b/;
const RELATIVES = /\brelatives?\b|\bfamily\b|\bspouse\b|\bhousehold\b|\brelated to\b/;
const GOVERNMENT = /\bgovernment\b|\bpublic officials?\b|\bofficials?\b|\bpolitic\w*/;
const CONFLICT = /\bconflicts? of interest\b/;
const REFERRAL = /\brefer\w*/;
const PRIOR_EMPLOYMENT = /\b(?:worked|employed|employment|intern(?:ed|ship))\b/;
const PEOPLE = /\b(?:employees?|staff|personnel|individuals?|persons?|people|recruiters?|hiring managers?|anyone|someone|dating|romantic|intimate)\b/;
const RELATIONSHIP = /\brelationships?\b[^?.]{0,40}\b(?:with|to|involving)\b/;
const GENERIC_COMPANY = /\b(?:this|our|the) (?:company|firm|organi[sz]ation|employer)\b|\bwith us\b|\bwith (?:any of )?our\b/;
const YES_NO_LEAD = /^(?:are|is|do|does|did|have|has|had|will|would|can|could|were|was)\b/;

function answerKind(n: string, fieldKind?: BrowserFieldKind): "yes_no" | "list" {
  return (fieldKind === "text" || fieldKind === "textarea") && !YES_NO_LEAD.test(n) ? "list" : "yes_no";
}

/**
 * "yes_no" or "list" for a question about the candidate's own business, client, investor, vendor or other
 * relationships with the company applied to ("Are you involved in any active or potential relationships with <Company>?"),
 * else null. Relatives, government officials, conflicts of interest, referrals, prior employment, relationships with
 * people (employees, recruiters, romantic) and negated wordings keep their own handling.
 */
export function employerRelationshipQuestion(
  question: string,
  input: { companyName?: string | null; employerSite?: string | null; fieldKind?: BrowserFieldKind }
): "yes_no" | "list" | null {
  const n = normalized(question);
  if (!RELATIONSHIP.test(n)) return null;
  const namesCompany =
    Boolean(input.companyName && mentionsCompany(question, input.companyName)) ||
    Boolean(input.companyName && mentionsCompanyLead(question, input.companyName)) ||
    Boolean(input.employerSite && mentionsSiteTenant(question, input.employerSite)) ||
    GENERIC_COMPANY.test(n);
  if (!namesCompany) return null;
  if ([RELATIVES, GOVERNMENT, CONFLICT, REFERRAL, PRIOR_EMPLOYMENT, PEOPLE, NEGATED].some((veto) => veto.test(n))) return null;
  return answerKind(n, input.fieldKind);
}

const OUTSIDE = /\boutside (?:business |employment |work )?(?:activit(?:y|ies)|employment|business(?:es)?|work|jobs?|interests?)\b|\b(?:other|additional|another|second(?:ary)?) (?:outside )?(?:employment|jobs?|business activit(?:y|ies)|employers?)\b|\bmoonlight\w*/;
const FORWARD = /\b(?:once|after|while|when) (?:you are |you're |you become |being )?(?:employed|hired|working|an employee)\b|\bduring (?:the|your|this) (?:internship|employment|term of employment)\b|\bwhile (?:interning|employed)\b|\bexpect to (?:be )?(?:engag\w*|continu\w*|work\w*|hold)\b|\bplan to (?:continue|engage|keep)\b|\bwill you (?:continue|be engaged|engage|keep|maintain)\b|\bintend to (?:continue|engage)\b/;

/**
 * "yes_no" or "list" for a forward-looking question about outside business activities or other employment while
 * employed by the company ("… once employed by <Company>?", "during the internship"), else null. A present-only
 * wording ("Are you currently engaged in outside business activities?") is never mapped, so the saved current
 * employment is never contradicted.
 */
export function outsideActivitiesQuestion(question: string, fieldKind?: BrowserFieldKind): "yes_no" | "list" | null {
  const n = normalized(question);
  if (!OUTSIDE.test(n) || !FORWARD.test(n)) return null;
  if ([RELATIVES, GOVERNMENT, CONFLICT, NEGATED].some((veto) => veto.test(n))) return null;
  return answerKind(n, fieldKind);
}
