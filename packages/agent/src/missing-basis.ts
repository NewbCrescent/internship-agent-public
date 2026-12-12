import type { DatabaseSync } from "node:sqlite";

import { getBrowserRun, getJobPosting, listApplicationEvents, listBrowserRunIdsByStatus, LOCAL_CANDIDATE_ID } from "@internship-agent/db";
import {
  candidateFactKeySchema,
  factDefinitions,
  isWorkdayErrorPauseId,
  mentionsProtectedTopic,
  normalizeQuestionText,
  type BrowserField,
  type BrowserRun,
  type FillDecision,
  type PauseRecord,
  type QuestionContext,
  type SpanDecision
} from "@internship-agent/domain";

import { listAnswerInbox, type AnswerInboxQuestion } from "./answer-inbox";
import { classifyOpenPauses } from "./application-holds";
import { runQuestionContext } from "./browser-orchestrator";
import { eligiblePauses, type PauseReviewRequest } from "./pause-review";
import { stopEligible } from "./pause-recheck";
import { postingLocationNames } from "./saved-answers";
import { buildSpanBasis } from "./span-basis";

/**
 * (Track 161) Missing basis items: what saved information the questions held runs wait on would need, ranked for
 * `pnpm questions:span --report` and the dashboard's Missing info tab; and which held runs span answering should look at
 * again because their saved information changed. Read-only; no model call; never reads or returns an answer value.
 * Protected and sensitive questions (and protected catalog keys) are never listed, only counted. (Track 166) So is a
 * question whose stored model-written missing item, or slug key, names a protected topic: never listed or ranked by its
 * content, counted with the self-identification questions.
 */

export type MissingBasisMember = { runId: string; jobId: string; fieldId: string; number: number; label: string };

export type MissingBasisItem = {
  /** "key:<missingItemKey>" or "text:<normalizeQuestionText(missingItem)>". */
  id: string;
  /** span.missingItemKey; null for a text group. */
  key: string | null;
  /** factDefinitions[key].label when candidateFactKeySchema accepts the key. */
  catalogLabel: string | null;
  /** catalogLabel, else the first non-null missingItem, else the key with "_" read as spaces. */
  title: string;
  /** The first non-null cleaned missingItem seen in the group. */
  missingItem: string | null;
  /** Open held questions in the group. */
  questions: number;
  /** Distinct applications (job ids). */
  applications: number;
  /** Distinct applications with a held run whose every open question is in this group. */
  fullyUnblocked: number;
  /** applications - fullyUnblocked. */
  partlyUnblocked: number;
  /** Distinct posting company names, sorted. */
  companies: string[];
  /** Up to 3 distinct question labels, in member order. */
  examples: string[];
  members: MissingBasisMember[];
};

export type MissingBasisRanking = {
  items: MissingBasisItem[];
  /** Open protected or sensitive questions on held runs, as counts only; null when there are none. */
  selfIdentification: { questions: number; applications: number } | null;
  /** Span-eligible open questions on held runs that have no span record yet. */
  unmeasuredQuestions: number;
  /** Asked open questions whose record names neither a key nor a missing item. */
  unattributedQuestions: number;
  /** Distinct applications of paused-needs-input runs. */
  heldApplications: number;
  /** Held runs span answering would look at again (staleSpanRuns' count). */
  staleRuns: number;
};

export type MissingInfoAnswer = { runId: string; jobId: string; companyName: string; title: string; question: AnswerInboxQuestion };
export type MissingInfoRow = Omit<MissingBasisItem, "members"> & { answer: MissingInfoAnswer | null };
export type MissingInfoPage = Omit<MissingBasisRanking, "items"> & { rows: MissingInfoRow[] };

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** The held run's open questions as one-field form fields, as the stop re-check plans them; null when it has none to look at. */
export function spanReviewRequest(database: DatabaseSync, run: BrowserRun): PauseReviewRequest | null {
  const posting = getJobPosting(database, run.jobId);
  const fields: BrowserField[] = [];
  const decisions: FillDecision[] = [];
  for (const pause of run.pauses) {
    if (pause.status !== "open" || !pause.fieldKind || isWorkdayErrorPauseId(pause.fieldId) || !stopEligible(pause)) continue;
    fields.push({
      id: pause.fieldId, label: pause.label, kind: pause.fieldKind, required: true,
      ...(pause.fullLabel ? { fullLabel: pause.fullLabel } : {}),
      ...(pause.options?.length ? { options: pause.options } : {}),
      ...(pause.multiple ? { multiple: true } : {})
    });
    decisions.push({
      fieldId: pause.fieldId, action: "pause", value: null, basis: null, reason: pause.question,
      pause: { question: pause.question, key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: false }
    });
  }
  if (fields.length === 0) return null;
  const request: PauseReviewRequest = {
    jobId: run.jobId, atsKind: run.atsKind,
    posting: { companyName: posting?.companyName ?? "", title: posting?.title ?? "", locations: postingLocationNames(posting) },
    context: runQuestionContext(database, run),
    form: { url: run.applicationUrl, title: "", fields },
    decisions, pauses: run.pauses, sourceRunId: run.id
  };
  return eligiblePauses(request).length > 0 ? request : null;
}

// Refusals that depend only on the question, never on the basis: a changed basis cannot change them.
const QUESTION_ONLY_CHECKS = new Set([
  "revoked", "protected", "cut off", "statement of fact", "open-ended", "mapped question", "never derived", "standard answer",
  "negated wording", "compound question", "time-relative standing", "field kind"
]);

function basisDependent(span: SpanDecision): boolean {
  return span.outcome === "asked" && span.tier === "B" && !QUESTION_ONLY_CHECKS.has(span.check ?? "");
}

/** A protected catalog key (voluntary self-identification) on the span record. */
function protectedKey(key: string | null | undefined): boolean {
  if (!key) return false;
  const parsed = candidateFactKeySchema.safeParse(key);
  return parsed.success && factDefinitions[parsed.data].sensitivity === "protected";
}

/** (Track 166) A stored model-written missing item, or a slug key, that names a protected topic: never listed or ranked by its content. */
function protectedMissingItem(span: SpanDecision | undefined): boolean {
  if (!span) return false;
  return (typeof span.missingItem === "string" && mentionsProtectedTopic(span.missingItem))
    || (typeof span.missingItemKey === "string" && mentionsProtectedTopic(span.missingItemKey.replace(/_/g, " ")));
}

function isProtectedPause(pause: PauseRecord): boolean {
  return pause.sensitive
    || mentionsProtectedTopic(pause.label, pause.options ?? [])
    || (pause.fullLabel !== undefined && mentionsProtectedTopic(pause.fullLabel))
    || protectedKey(pause.span?.missingItemKey)
    || protectedMissingItem(pause.span);
}

type Group = { id: string; key: string | null; text: string | null };

function groupOf(pause: PauseRecord): Group | null {
  if (pause.status !== "open" || pause.span?.outcome !== "asked" || isProtectedPause(pause)) return null;
  const { missingItemKey, missingItem } = pause.span;
  if (missingItemKey) return { id: `key:${missingItemKey}`, key: missingItemKey, text: missingItem ?? null };
  if (missingItem) return { id: `text:${normalizeQuestionText(missingItem)}`, key: null, text: missingItem };
  return null;
}

type VersionOf = (context: QuestionContext) => string;

/** One basis version per context for one call (the basis reads only the company and the posting's country). */
function versionCache(database: DatabaseSync, candidateId: string): VersionOf {
  const cache = new Map<string, string>();
  return (context) => {
    const key = `${context.companyName ?? ""}\u0000${context.postingCountryCode ?? ""}`;
    let version = cache.get(key);
    if (version === undefined) {
      version = buildSpanBasis(database, candidateId, context).version;
      cache.set(key, version);
    }
    return version;
  };
}

function spanRunState(database: DatabaseSync, run: BrowserRun, versionOf: VersionOf): { request: PauseReviewRequest | null; unmeasured: number; stale: boolean } {
  const request = spanReviewRequest(database, run);
  if (!request) return { request: null, unmeasured: 0, stale: false };
  const eligible = eligiblePauses(request);
  const unmeasured = eligible.filter((entry) => !entry.pause.span).length;
  const records = eligible.flatMap((entry) => (entry.pause.span && basisDependent(entry.pause.span) ? [entry.pause.span] : []));
  // A record without a basis version is never stale: it would otherwise be looked at again on every pass.
  const stale = records.some((record) => record.basisVersion !== null && record.basisVersion !== versionOf(request.context));
  return { request, unmeasured, stale };
}

function heldRuns(database: DatabaseSync): BrowserRun[] {
  const runs: BrowserRun[] = [];
  for (const id of listBrowserRunIdsByStatus(database, "paused-needs-input")) {
    try {
      const run = getBrowserRun(database, id);
      if (run && run.status === "paused-needs-input") runs.push(run);
    } catch {
      // An unreadable run is left out.
    }
  }
  return runs;
}

/**
 * Held runs whose open tier B questions span answering left to the candidate against a basis that has since changed
 * (their records' basisVersion differs from the current basis version for the run's context). Fewest open questions
 * first, then most recently updated, then by id.
 */
export function staleSpanRuns(database: DatabaseSync, options: { candidateId?: string } = {}): Array<{ run: BrowserRun; request: PauseReviewRequest }> {
  const versionOf = versionCache(database, options.candidateId ?? LOCAL_CANDIDATE_ID);
  const found: Array<{ run: BrowserRun; request: PauseReviewRequest; open: number }> = [];
  for (const run of heldRuns(database)) {
    try {
      const state = spanRunState(database, run, versionOf);
      if (state.request && state.stale) found.push({ run, request: state.request, open: classifyOpenPauses(run.pauses).length });
    } catch {
      // A run that cannot be planned is left out.
    }
  }
  found.sort((a, b) => a.open - b.open
    || (a.run.updatedAt === b.run.updatedAt ? 0 : a.run.updatedAt < b.run.updatedAt ? 1 : -1)
    || (a.run.id < b.run.id ? -1 : a.run.id > b.run.id ? 1 : 0));
  return found.map(({ run, request }) => ({ run, request }));
}

// (Track 219) The timeline lines a pause review writes when it ran (createPauseReviewer).
const REVIEW_RAN_LINE = /^AI review (?:looked at |could not run)/;

/**
 * (Track 219) Held runs with an open question the AI review never looked at: an eligible question (eligiblePauses) with no span
 * record and no "AI review:" note, such as one a continue found on a later Workday step (a continue started by pnpm run:answer or
 * by the pipeline for an answered run runs without the review, 117). A run whose job timeline has an "AI review looked at" or "AI
 * review could not run" line at or after the run's last update is left out, so a review that recorded nothing for a question is
 * not repeated until the run changes. Fewest open questions first, then most recently updated, then by id.
 */
export function unreviewedSpanRuns(database: DatabaseSync): Array<{ run: BrowserRun; request: PauseReviewRequest }> {
  const found: Array<{ run: BrowserRun; request: PauseReviewRequest; open: number }> = [];
  for (const run of heldRuns(database)) {
    try {
      const request = spanReviewRequest(database, run);
      if (!request) continue;
      const fresh = eligiblePauses(request).some(({ pause }) => !pause.span && !pause.question.includes(" AI review: "));
      if (!fresh) continue;
      const reviewedSince = listApplicationEvents(database, run.jobId)
        .some((event) => event.createdAt >= run.updatedAt && REVIEW_RAN_LINE.test(event.detail ?? ""));
      if (!reviewedSince) found.push({ run, request, open: classifyOpenPauses(run.pauses).length });
    } catch {
      // A run that cannot be planned is left out.
    }
  }
  found.sort((a, b) => a.open - b.open
    || (a.run.updatedAt === b.run.updatedAt ? 0 : a.run.updatedAt < b.run.updatedAt ? 1 : -1)
    || (a.run.id < b.run.id ? -1 : a.run.id > b.run.id ? 1 : 0));
  return found.map(({ run, request }) => ({ run, request }));
}

type Building = {
  id: string; key: string | null; missingItem: string | null; questions: number; jobs: Set<string>; fully: Set<string>;
  companies: Set<string>; examples: string[]; exampleKeys: Set<string>; members: MissingBasisMember[];
};

/** The missing basis items the open questions of held runs wait on, ranked by applications fully unblocked, then questions. */
export function rankMissingBasisItems(database: DatabaseSync, options: { candidateId?: string } = {}): MissingBasisRanking {
  const versionOf = versionCache(database, options.candidateId ?? LOCAL_CANDIDATE_ID);
  const companies = new Map<string, string>();
  const companyOf = (jobId: string): string => {
    let name = companies.get(jobId);
    if (name === undefined) {
      const posting = getJobPosting(database, jobId);
      name = posting ? clip(posting.companyName, 120) : "Unknown posting";
      companies.set(jobId, name);
    }
    return name;
  };
  const groups = new Map<string, Building>();
  const selfJobs = new Set<string>();
  const heldJobs = new Set<string>();
  let selfQuestions = 0;
  let unmeasured = 0;
  let unattributed = 0;
  let staleRuns = 0;
  for (const run of heldRuns(database)) {
    try {
      const open = classifyOpenPauses(run.pauses);
      heldJobs.add(run.jobId);
      const ids: Array<string | null> = [];
      for (const { pause, index } of open) {
        if (isProtectedPause(pause)) {
          selfQuestions += 1;
          selfJobs.add(run.jobId);
          ids.push(null);
          continue;
        }
        const group = groupOf(pause);
        ids.push(group?.id ?? null);
        if (!group) {
          if (pause.span?.outcome === "asked") unattributed += 1;
          continue;
        }
        let entry = groups.get(group.id);
        if (!entry) {
          entry = {
            id: group.id, key: group.key, missingItem: null, questions: 0, jobs: new Set(), fully: new Set(),
            companies: new Set(), examples: [], exampleKeys: new Set(), members: []
          };
          groups.set(group.id, entry);
        }
        entry.questions += 1;
        entry.jobs.add(run.jobId);
        entry.companies.add(companyOf(run.jobId));
        entry.missingItem ??= group.text;
        const label = clip(pause.label, 150);
        const exampleKey = normalizeQuestionText(pause.label);
        if (entry.examples.length < 3 && !entry.exampleKeys.has(exampleKey)) {
          entry.examples.push(label);
          entry.exampleKeys.add(exampleKey);
        }
        entry.members.push({ runId: run.id, jobId: run.jobId, fieldId: pause.fieldId, number: index + 1, label });
      }
      const first = ids[0];
      if (open.length > 0 && first && ids.every((id) => id === first)) groups.get(first)?.fully.add(run.jobId);
      const state = spanRunState(database, run, versionOf);
      unmeasured += state.unmeasured;
      if (state.stale) staleRuns += 1;
    } catch {
      // A run that cannot be read further is left out of the ranking.
    }
  }
  const items: MissingBasisItem[] = [...groups.values()].map((entry) => {
    const parsed = candidateFactKeySchema.safeParse(entry.key ?? "");
    const catalogLabel = entry.key && parsed.success ? factDefinitions[parsed.data].label : null;
    const title = catalogLabel ?? entry.missingItem ?? (entry.key ? entry.key.replace(/_/g, " ") : entry.id);
    return {
      id: entry.id,
      key: entry.key,
      catalogLabel,
      title,
      missingItem: entry.missingItem,
      questions: entry.questions,
      applications: entry.jobs.size,
      fullyUnblocked: entry.fully.size,
      partlyUnblocked: entry.jobs.size - entry.fully.size,
      companies: [...entry.companies].sort((a, b) => a.localeCompare(b)),
      examples: entry.examples,
      members: entry.members
    };
  });
  items.sort((a, b) => b.fullyUnblocked - a.fullyUnblocked
    || b.questions - a.questions
    || b.applications - a.applications
    || a.title.localeCompare(b.title)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    items,
    selfIdentification: selfQuestions > 0 ? { questions: selfQuestions, applications: selfJobs.size } : null,
    unmeasuredQuestions: unmeasured,
    unattributedQuestions: unattributed,
    heldApplications: heldJobs.size,
    staleRuns
  };
}

/** The `questions:span --report` section's lines under its "Missing basis items" header. */
export function missingBasisReportLines(ranking: MissingBasisRanking): string[] {
  if (ranking.items.length === 0) return ["  none"];
  return ranking.items.flatMap((item) => [
    `  ${item.key ?? "(no key)"}: ${item.questions} held question(s), ${item.applications} application(s)${item.missingItem ? `, e.g. "${clip(item.missingItem, 160)}"` : ""}`,
    `    fully unblocks ${item.fullyUnblocked} application(s), partly ${item.partlyUnblocked}`
  ]);
}

/**
 * The Missing info tab's rows: the ranking without its members, each with one representative answer inbox question
 * (a reusable one when there is one, never a sensitive one, never with an AI suggestion). Plain JSON only.
 */
export async function listMissingInfo(database: DatabaseSync, options: { candidateId?: string } = {}): Promise<MissingInfoPage> {
  const ranking = rankMissingBasisItems(database, options);
  const inbox = await listAnswerInbox(database);
  const questions = new Map<string, MissingInfoAnswer>();
  for (const application of inbox.applications) {
    for (const question of application.questions) {
      questions.set(`${application.runId}\u0000${question.fieldId}`, {
        runId: application.runId, jobId: application.jobId, companyName: application.companyName, title: application.title, question
      });
    }
  }
  const rows: MissingInfoRow[] = ranking.items.map(({ members, ...item }) => {
    const candidates = members
      .map((member) => questions.get(`${member.runId}\u0000${member.fieldId}`))
      .filter((found): found is MissingInfoAnswer => found !== undefined && !found.question.sensitive);
    const chosen = candidates.find((found) => found.question.memory === "fact" || found.question.memory === "question") ?? candidates[0] ?? null;
    const answer: MissingInfoAnswer | null = chosen
      ? { ...chosen, question: { ...chosen.question, options: [...chosen.question.options], exclusive: [...chosen.question.exclusive], suggestion: null } }
      : null;
    return { ...item, companies: [...item.companies], examples: [...item.examples], answer };
  });
  return {
    selfIdentification: ranking.selfIdentification ? { ...ranking.selfIdentification } : null,
    unmeasuredQuestions: ranking.unmeasuredQuestions,
    unattributedQuestions: ranking.unattributedQuestions,
    heldApplications: ranking.heldApplications,
    staleRuns: ranking.staleRuns,
    rows
  };
}
