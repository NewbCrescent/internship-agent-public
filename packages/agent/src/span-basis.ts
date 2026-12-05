import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { getCandidate, getCoursework, getCurrentFacts, listCurrentQuestionAnswers, listResumeEntries } from "@internship-agent/db";
import {
  candidateFactKeySchema,
  COURSEWORK_FACT_KEY,
  factDefinitions,
  formatFactValue,
  mentionsProtectedTopic,
  namesIdOrSecret,
  scopeKey,
  STANDARD_ANSWER_KEYS,
  type QuestionContext,
  type SpanBasisKind,
  type SpanDerivable
} from "@internship-agent/domain";

/**
 * (Track 160) The basis span answering derives from: numbered items built from the candidate's saved information.
 * Profile education, place, and link fields; reusable standard-sensitivity facts in a scope compatible with the posting
 * (global, its one country, or its company); saved question answers that name no protected topic, ID, or secret;
 * approved resume entries and their bullets; and coursework. Never the name, contact details, address lines, postal
 * code, high school, any ID, sensitive or protected values, secrets, or browser state; never preferences ("Preferences
 * are not application answers"). Each item has a stable id and a citation ref `<stable id>#<sha256 of its text, first
 * 16 hex>`, so a derivation whose cited item changed or vanished is caught. (Track 166) Any item whose text or values name
 * a protected self-identification topic is left out; its values are kept only to keep them out of missing-item text.
 */

export type SpanBasisItem = {
  /** `<stableId>#<hash>`: what a derivation cites. */
  ref: string;
  stableId: string;
  kind: SpanBasisKind;
  /** The text the model and verifier see. */
  text: string;
  /** The atomic values a free-text answer may copy (normalized equality). */
  values: string[];
  /** What the whitelisted transforms may read. */
  derive?: SpanDerivable;
};

export type SpanBasis = {
  items: SpanBasisItem[];
  version: string;
  /** (Track 166) The values of items left out because they name a protected self-identification topic: never sent to a model; only kept out of missing-item text. */
  withheldValues: string[];
};

const REF_MAX = 160;

function hash16(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** The basis for a question context; pure apart from reading the saved information. */
export function buildSpanBasis(database: DatabaseSync, candidateId: string, context: QuestionContext): SpanBasis {
  const items: SpanBasisItem[] = [];
  const withheld: string[] = [];
  const add = (stableId: string, kind: SpanBasisKind, text: string, values: Array<string | null | undefined>, derive?: SpanDerivable) => {
    const flat = text.replace(/\s+/g, " ").trim();
    const ref = `${stableId}#${hash16(flat)}`;
    // A ref over the schema's length is never cited: the item is left out.
    if (ref.length > REF_MAX || !flat) return;
    const kept = [...new Set(values.map((value) => value?.trim() ?? "").filter((value) => value !== ""))];
    // (Track 166) An item whose text or values name a protected self-identification topic (a bullet about a veterans'
    // group, an entry at a disability organization, a course title naming gender) never enters the basis.
    if (mentionsProtectedTopic(flat) || kept.some((value) => mentionsProtectedTopic(value))) {
      withheld.push(...kept);
      return;
    }
    items.push({ ref, stableId, kind, text: flat, values: kept, ...(derive ? { derive } : {}) });
  };

  const candidate = getCandidate(database, candidateId);
  if (candidate) {
    if (candidate.school) add("profile:school", "profile", `School: ${candidate.school}`, [candidate.school]);
    if (candidate.degree) add("profile:degree", "profile", `Degree: ${candidate.degree}`, [candidate.degree]);
    if (candidate.fieldOfStudy) add("profile:fieldOfStudy", "profile", `Field of study: ${candidate.fieldOfStudy}`, [candidate.fieldOfStudy]);
    if (candidate.gpa) add("profile:gpa", "profile", `GPA: ${candidate.gpa}`, [candidate.gpa], { gpa: candidate.gpa });
    if (candidate.graduationDate) {
      add("profile:graduationDate", "profile", `Expected graduation date: ${candidate.graduationDate}`, [candidate.graduationDate],
        { dates: [candidate.graduationDate], graduationDate: candidate.graduationDate });
    }
    if (candidate.educationStartMonth) {
      add("profile:educationStartMonth", "profile", `Education start month: ${candidate.educationStartMonth}`, [candidate.educationStartMonth],
        { dates: [candidate.educationStartMonth] });
    }
    const place = [candidate.addressCity, candidate.addressRegion, candidate.addressCountry].filter((part): part is string => Boolean(part?.trim()));
    if (place.length > 0) {
      const cityRegion = candidate.addressCity && candidate.addressRegion ? `${candidate.addressCity}, ${candidate.addressRegion}` : null;
      add("profile:place", "profile", `Lives in ${place.join(", ")}`, [candidate.addressCity, candidate.addressRegion, candidate.addressCountry, cityRegion]);
    }
    if (candidate.linkedinUrl) add("profile:linkedinUrl", "profile", `LinkedIn: ${candidate.linkedinUrl}`, [candidate.linkedinUrl]);
    if (candidate.githubUrl) add("profile:githubUrl", "profile", `GitHub: ${candidate.githubUrl}`, [candidate.githubUrl]);
    if (candidate.portfolioUrl) add("profile:portfolioUrl", "profile", `Portfolio: ${candidate.portfolioUrl}`, [candidate.portfolioUrl]);
  }

  const allowedScopes = new Set(["global"]);
  if (context.postingCountryCode) allowedScopes.add(scopeKey({ kind: "country", code: context.postingCountryCode }));
  if (context.companyName) allowedScopes.add(scopeKey({ kind: "company", name: context.companyName }));
  for (const fact of getCurrentFacts(database, candidateId)) {
    const definition = factDefinitions[fact.key];
    if (fact.reusePolicy !== "auto" || definition.sensitivity !== "standard") continue;
    if (fact.key === COURSEWORK_FACT_KEY || STANDARD_ANSWER_KEYS.has(fact.key)) continue;
    const scope = scopeKey(fact.scope);
    if (!allowedScopes.has(scope)) continue;
    if (namesIdOrSecret(definition.label) || mentionsProtectedTopic(definition.label)) continue;
    const shown = formatFactValue(fact.value);
    add(`fact:${fact.key}:${scope}`, "fact", `${definition.label} (${scope}): ${shown}`, [shown],
      definition.valueType === "date" && typeof fact.value === "string" ? { dates: [fact.value] } : undefined);
  }

  for (const saved of listCurrentQuestionAnswers(database, candidateId)) {
    if (mentionsProtectedTopic(saved.question) || mentionsProtectedTopic(saved.answer) || namesIdOrSecret(saved.question, saved.answer)) continue;
    add(`answer:${saved.id}`, "saved_answer", `Saved answer to "${saved.question}": ${saved.answer}`, [saved.answer]);
  }

  for (const entry of listResumeEntries(database, candidateId)) {
    const current = entry.current;
    if (entry.archivedAt !== null || current.reviewStatus !== "APPROVED") continue;
    const months = current.startMonth ? `${current.startMonth} to ${current.isCurrent ? "present" : current.endMonth ?? "unknown"}` : null;
    const head = current.role ? `${current.role} at ${current.title}` : current.title;
    const text = [`${entry.section}: ${head}`, current.location, current.dateText, months].filter((part): part is string => Boolean(part)).join("; ");
    const duration = current.startMonth && (current.isCurrent || current.endMonth)
      ? { start: current.startMonth, end: current.isCurrent ? null : current.endMonth }
      : undefined;
    const dates = [current.startMonth, current.endMonth].filter((month): month is string => Boolean(month));
    add(`entry:${entry.id}`, "resume_entry", text,
      [current.title, current.role, current.location, current.dateText, current.startMonth, current.endMonth, current.linkUrl],
      dates.length > 0 || duration ? { ...(dates.length > 0 ? { dates } : {}), ...(duration ? { duration } : {}) } : undefined);
    current.bullets.forEach((bullet, index) => {
      // A skills line ("Python, TypeScript, Go") is a list of values; any other bullet is one value, never cut into fragments.
      const parts = entry.section === "skills" ? bullet.split(/[;,]/).map((part) => part.trim()) : [];
      add(`bullet:${entry.id}:${index}`, "resume_bullet", `${current.title}: ${bullet}`, [bullet, ...parts]);
    });
  }

  const coursework = getCoursework(database, candidateId);
  for (const course of coursework?.courses ?? []) {
    add(`course:${course.code}`, "course", `Course ${course.code} ${course.title} (${course.term}, ${course.status})`,
      [course.code, course.title, `${course.code} ${course.title}`]);
  }

  const version = hash16(items.map((item) => `${item.stableId}\u0000${item.text}`).sort().join("\n"));
  return { items, version, withheldValues: [...new Set(withheld)] };
}

/** Whether every cited ref is still in the basis with the same text (same stable id and hash), and at least one is cited. */
export function verifyCitationRefs(basis: SpanBasis, refs: readonly string[]): boolean {
  if (refs.length === 0) return false;
  const live = new Set(basis.items.map((item) => item.ref));
  return refs.every((ref) => live.has(ref));
}

/** How the timeline names cited items: ids, catalog labels, and course codes only, never a value. */
export function citationNames(refs: readonly string[]): string {
  return refs.map((ref) => {
    const stableId = ref.split("#")[0] ?? ref;
    const [kind, ...rest] = stableId.split(":");
    const tail = rest.join(":");
    switch (kind) {
      case "profile": return `profile ${tail.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLocaleLowerCase("en-US")}`;
      case "fact": {
        const at = tail.indexOf(":");
        const key = at < 0 ? tail : tail.slice(0, at);
        const scope = at < 0 ? "" : tail.slice(at + 1);
        const parsed = candidateFactKeySchema.safeParse(key);
        const label = parsed.success ? factDefinitions[parsed.data].label.toLocaleLowerCase("en-US") : key;
        return `saved fact ${label}${scope ? ` (${scope})` : ""}`;
      }
      case "answer": return `saved answer ${tail.slice(0, 8)}`;
      case "entry": return `resume entry ${tail.slice(0, 8)}`;
      case "bullet": {
        const at = tail.lastIndexOf(":");
        return `resume bullet ${tail.slice(0, 8)} #${Number(tail.slice(at + 1)) + 1}`;
      }
      case "course": return `course ${tail.slice(0, 20)}`;
      default: return "saved item";
    }
  }).join(", ");
}
