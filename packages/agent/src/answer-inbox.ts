import type { DatabaseSync } from "node:sqlite";

import { getBrowserRun, getJobPosting, listBrowserRunIdsByStatus, listFitScores } from "@internship-agent/db";
import {
  COURSEWORK_FACT_KEY,
  factDefinitions,
  isExclusiveOption,
  isMultiSelectPause,
  manualOnly,
  normalizeQuestionText,
  notSavedReasonText,
  scopeKey,
  SKILL_SET_FACT_KEYS,
  STANDARD_ANSWER_KEYS,
  workdayRequiredFieldLabel,
  type AnswerInboxAnswer,
  type AnswerInboxSort,
  type BrowserRun,
  type CandidateFactKey,
  type PauseRecord
} from "@internship-agent/domain";
import { ZodError } from "zod";

import { classifyOpenPauses, FORM_CHANGED_FIELD_ID, type ClassifiedPause } from "./application-holds";
import { ATTACHED_RESUME_FIELD, answerRunPause, pauseContext } from "./browser-orchestrator";
import { answeredContinueBlocker } from "./continued-auto-submit";
import { redactNoticeText } from "./pass-notice";
import { acquirePipelineLock } from "./pipeline-lock";
import { planPauseMemory } from "./question-answers";
import { DeterministicQuestionMapper, type SemanticQuestionMapper } from "./question-mapper";
import { postingQuestionContext } from "./saved-answers";

/**
 * (Track 110) The dashboard's answer inbox: every held run's open questions
 * the candidate can answer, listed per application, and one submission that
 * answers them all through `answerRunPause` (the call `pnpm run:answer`
 * makes) under the pipeline lock. Fully deterministic: no model is called.
 * Answer values are never logged and never appear in anything returned here.
 * (Track 218) The listing also orders applications fewest questions left
 * first, counts how many applications each question releases, and groups
 * identical reusable questions so one answer is typed once.
 */

type Posting = ReturnType<typeof getJobPosting>;

export type OpenPauseRoute =
  | { answerable: false; hint: string }
  | { answerable: true; memory: "confirm" | "fact" | "question" | "once"; factKey: CandidateFactKey | null; hint: string };

/** (Track 144) The hint for the submit-time form-changed hold: the manager reopens it, so the candidate answers nothing. */
export const FORM_CHANGED_HINT = "no candidate answer requested; the agent starts the application again";

/**
 * How an open pause is answered and the hint `pnpm run:questions` prints for
 * it ("would be saved for reuse", "this run only (…)", "cannot be answered
 * here; …"). The inbox and run:questions share it so both say the same thing.
 */
export async function openPauseRoute(
  pause: PauseRecord,
  routing: ClassifiedPause<PauseRecord>["kind"],
  posting: Posting,
  mapper?: SemanticQuestionMapper
): Promise<OpenPauseRoute> {
  if (pause.fieldId === ATTACHED_RESUME_FIELD) return { answerable: true, memory: "confirm", factKey: null, hint: "answer yes to keep it" };
  if (pause.fieldId === "site-security-code") return { answerable: false, hint: "no candidate answer requested" };
  if (pause.fieldId === FORM_CHANGED_FIELD_ID) return { answerable: false, hint: FORM_CHANGED_HINT };
  if (routing === "correction") return { answerable: false, hint: "cannot be answered here; fix the field in the browser" };
  if (pause.safeguard) return { answerable: false, hint: "cannot be answered here; solve it in the browser" };
  if (pause.upload) return { answerable: false, hint: "cannot be answered here; attach it in the browser" };
  const plan = await planPauseMemory(pause, {
    companyName: posting?.companyName ?? null,
    context: { ...postingQuestionContext(posting), ...(pauseContext(pause.suggestedScope) ?? {}) },
    ...(mapper ? { mapper } : {})
  });
  if (plan.path === "fact") {
    return { answerable: true, memory: "fact", factKey: plan.key, hint: `would be saved as ${factDefinitions[plan.key].label.toLocaleLowerCase("en-US")}` };
  }
  if (plan.path === "question") return { answerable: true, memory: "question", factKey: null, hint: "would be saved for reuse" };
  return { answerable: true, memory: "once", factKey: null, hint: `this run only (${notSavedReasonText(plan.reason)})` };
}

/** (Track 111) "choices": a check-all-that-apply question, answered with several options joined by "; ". */
export type AnswerInboxInput = "confirm" | "choice" | "choices" | "yesno" | "text" | "textarea";

export type AnswerInboxQuestion = {
  fieldId: string;
  number: number;
  label: string;
  /** (Track 152) The whole question text the run kept beside its clipped label; absent otherwise. */
  fullQuestion?: string;
  input: AnswerInboxInput;
  options: string[];
  /** (Track 111) For "choices": the options that exclude every other ("None of the Above"); [] otherwise. */
  exclusive: string[];
  memory: "confirm" | "fact" | "question" | "once";
  hint: string;
  heldBecause: string;
  sensitive: boolean;
  suggestion: string | null;
  shareKey: string | null;
  sharedWith: number;
  /** (Track 218) Held applications answering this question (or, for a group, its one answer) would leave with no question and no browser step on this page; for a group an upper bound, since the saved answer's re-check may leave some open. */
  releases: number;
};

export type AnswerInboxBrowserItem = { number: number; label: string; hint: string };

export type AnswerInboxApplication = {
  runId: string;
  runRef: string;
  jobId: string;
  companyName: string;
  title: string;
  atsKind: string;
  recentAt: string;
  recentLabel: string;
  fitScore: number | null;
  questions: AnswerInboxQuestion[];
  browserOnly: AnswerInboxBrowserItem[];
};

export type AnswerInboxGroupMember = { runId: string; fieldId: string };

/** (Track 218) One reusable question asked on two or more held applications: typed once, submitted once for members[0]-first representative. */
export type AnswerInboxGroup = {
  shareKey: string;
  label: string;
  memory: "fact" | "question";
  hint: string;
  applications: number;
  releases: number;
  members: AnswerInboxGroupMember[];
};

export type AnswerInboxOrderEntry = { runId: string; recentAt: string; fitScore: number | null; questionsLeft: number; browserSteps: number; mostReleased: number };

export type AnswerInbox = {
  applications: AnswerInboxApplication[];
  order: Record<AnswerInboxSort, string[]>;
  groups: AnswerInboxGroup[];
  browserOnlyRuns: number;
  unreadableRuns: number;
};

const SENSITIVE_HELD = "A demographic or self-identification question: never answered from memory, and your answer is used for this application only.";
const NO_SAVED_ANSWER = "No saved answer covers this question yet.";

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function byRecentThenId(a: Pick<AnswerInboxApplication, "runId" | "recentAt">, b: Pick<AnswerInboxApplication, "runId" | "recentAt">): number {
  if (a.recentAt !== b.recentAt) return a.recentAt < b.recentAt ? 1 : -1;
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

function byFit(a: AnswerInboxOrderEntry, b: AnswerInboxOrderEntry): number {
  if (a.fitScore !== b.fitScore) {
    if (a.fitScore === null) return 1;
    if (b.fitScore === null) return -1;
    return b.fitScore - a.fitScore;
  }
  return 0;
}

/**
 * The sidebar's three orders: fewest questions left first (Track 218: then no
 * browser step, then the question that releases the most applications, then AI
 * fit with unknown last, then recent), most recently updated first, and
 * current AI fit (unknown last, ties by recent).
 */
export function answerInboxOrder(applications: ReadonlyArray<AnswerInboxOrderEntry>): Record<AnswerInboxSort, string[]> {
  const recent = [...applications].sort(byRecentThenId);
  const fit = [...applications].sort((a, b) => byFit(a, b) || byRecentThenId(a, b));
  const release = [...applications].sort((a, b) => {
    if (a.questionsLeft !== b.questionsLeft) return a.questionsLeft - b.questionsLeft;
    const aBrowser = a.browserSteps > 0 ? 1 : 0;
    const bBrowser = b.browserSteps > 0 ? 1 : 0;
    if (aBrowser !== bBrowser) return aBrowser - bBrowser;
    if (a.mostReleased !== b.mostReleased) return b.mostReleased - a.mostReleased;
    return byFit(a, b) || byRecentThenId(a, b);
  });
  return {
    release: release.map((entry) => entry.runId),
    recent: recent.map((entry) => entry.runId),
    fit: fit.map((entry) => entry.runId)
  };
}

function inputFor(pause: PauseRecord, memory: AnswerInboxQuestion["memory"]): AnswerInboxInput {
  if (memory === "confirm") return "confirm";
  if (isMultiSelectPause(pause)) return "choices";
  const offered = (pause.options?.length ?? 0) > 0;
  if ((pause.fieldKind === "select" || pause.fieldKind === "radio") && offered) return "choice";
  if (pause.fieldKind === "checkbox") return offered ? "choice" : "yesno";
  if (pause.fieldKind === "textarea") return "textarea";
  return "text";
}

function heldBecause(run: BrowserRun, pause: PauseRecord): string {
  if (pause.sensitive) return SENSITIVE_HELD;
  const reason = run.decisions.find((decision) => decision.fieldId === pause.fieldId && decision.action === "pause")?.reason;
  const chosen = [reason, pause.question].find((text): text is string => typeof text === "string" && text.trim() !== "" && !text.startsWith('How should "'));
  return clip(chosen ?? NO_SAVED_ANSWER, 300);
}

/** (Track 218) The fact scope a fact-route answer is saved under: the mapper's scope when it maps the question to this fact, else global (pronouns, skill sets). */
async function factScopeKey(pause: PauseRecord, factKey: CandidateFactKey, posting: Posting, mapper: SemanticQuestionMapper): Promise<string> {
  const context = { ...postingQuestionContext(posting), ...(pauseContext(pause.suggestedScope) ?? {}) };
  const mapping = await mapper.map(pause.question, context);
  return mapping.status === "MAPPED" && mapping.key === factKey ? scopeKey(mapping.scope) : "global";
}

/** (Track 218) A yes on these is used once unless it is scoped to the company (candidate-service.ts). */
const COMPANY_SCOPED_ONLY: ReadonlySet<CandidateFactKey> = new Set<CandidateFactKey>(["previously_worked_here", "relatives_at_company", "referred_to_job"]);

/**
 * The key identical reusable questions share, or null when the question is
 * never grouped (Track 218): sensitive and check-all-that-apply questions, and
 * fact questions whose inbox answer is not saved for reuse (standard answers,
 * coursework, skill sets, protected facts, and company-only facts without a
 * company scope). The key holds the fact scope, so the saved answer's re-check
 * can carry one answer to every member.
 */
function shareKeyFor(pause: PauseRecord, route: Extract<OpenPauseRoute, { answerable: true }>, input: AnswerInboxInput, scope: string | null): string | null {
  if (pause.sensitive || input === "choices" || (route.memory !== "fact" && route.memory !== "question")) return null;
  if (route.memory === "fact") {
    const key = route.factKey;
    if (key === null || STANDARD_ANSWER_KEYS.has(key) || key === COURSEWORK_FACT_KEY || SKILL_SET_FACT_KEYS.has(key)) return null;
    if (factDefinitions[key].sensitivity === "protected") return null;
    if (COMPANY_SCOPED_ONLY.has(key) && !(scope ?? "").startsWith("company:")) return null;
  }
  return [
    route.memory,
    route.factKey ?? "",
    scope ?? "",
    normalizeQuestionText(pause.label),
    pause.fieldKind ?? "",
    (pause.options ?? []).map((option) => normalizeQuestionText(option)).join("\u0001")
  ].join("|");
}

/** Every held run with at least one question the candidate can answer here. Read-only: never writes, never takes the lock. */
export async function listAnswerInbox(database: DatabaseSync): Promise<AnswerInbox> {
  const mapper = new DeterministicQuestionMapper();
  const fits = listFitScores(database);
  const postings = new Map<string, Posting>();
  const posting = (jobId: string): Posting => {
    if (!postings.has(jobId)) postings.set(jobId, getJobPosting(database, jobId));
    return postings.get(jobId) ?? null;
  };
  const applications: AnswerInboxApplication[] = [];
  let browserOnlyRuns = 0;
  let unreadableRuns = 0;
  for (const id of listBrowserRunIdsByStatus(database, "paused-needs-input")) {
    try {
      const run = getBrowserRun(database, id);
      if (!run || run.status !== "paused-needs-input") continue;
      const found = posting(run.jobId);
      const questions: AnswerInboxQuestion[] = [];
      const browserOnly: AnswerInboxBrowserItem[] = [];
      const open = classifyOpenPauses(run.pauses);
      for (const { index, pause, kind } of open) {
        const route = await openPauseRoute(pause, kind, found, mapper);
        if (!route.answerable) {
          // (Track 122) A Workday required-field error pause is shown by the field's own label.
          browserOnly.push({ number: index + 1, label: workdayRequiredFieldLabel(pause) ?? pause.label, hint: route.hint });
          continue;
        }
        const input = inputFor(pause, route.memory);
        const suggestion = pause.draft?.source === "pause_review" && pause.draft.text.trim() ? pause.draft.text.trim() : null;
        const scope = route.memory === "fact" && route.factKey ? await factScopeKey(pause, route.factKey, found, mapper) : null;
        questions.push({
          fieldId: pause.fieldId,
          number: index + 1,
          label: workdayRequiredFieldLabel(pause) ?? pause.label,
          ...(pause.fullLabel ? { fullQuestion: pause.fullLabel } : {}),
          input,
          options: input === "choice" || input === "choices" ? [...(pause.options ?? [])] : [],
          exclusive: input === "choices" ? (pause.options ?? []).filter(isExclusiveOption) : [],
          memory: route.memory,
          hint: route.hint,
          heldBecause: heldBecause(run, pause),
          sensitive: pause.sensitive,
          suggestion,
          shareKey: shareKeyFor(pause, route, input, scope),
          sharedWith: 0,
          releases: 0
        });
      }
      if (questions.length === 0) {
        if (open.length > 0) browserOnlyRuns += 1;
        continue;
      }
      applications.push({
        runId: run.id,
        runRef: run.id.slice(0, 8),
        jobId: run.jobId,
        companyName: found ? clip(found.companyName, 120) : "Unknown posting",
        title: found ? clip(found.title, 120) : "",
        atsKind: run.atsKind,
        recentAt: run.updatedAt,
        recentLabel: `${run.updatedAt.slice(0, 10)} ${run.updatedAt.slice(11, 16)} UTC`,
        fitScore: fits.get(run.jobId) ?? null,
        questions,
        browserOnly
      });
    } catch {
      unreadableRuns += 1;
    }
  }
  // How many OTHER applications ask the same reusable question.
  const holders = new Map<string, Set<string>>();
  for (const application of applications) {
    for (const question of application.questions) {
      if (!question.shareKey) continue;
      const set = holders.get(question.shareKey) ?? new Set<string>();
      set.add(application.runId);
      holders.set(question.shareKey, set);
    }
  }
  for (const application of applications) {
    for (const question of application.questions) {
      if (!question.shareKey) continue;
      const set = holders.get(question.shareKey);
      question.sharedWith = set ? set.size - (set.has(application.runId) ? 1 : 0) : 0;
    }
  }
  // (Track 218) How many applications answering each question releases: no question and no browser step left here.
  const byRun = new Map(applications.map((application) => [application.runId, application]));
  for (const application of applications) {
    for (const question of application.questions) {
      const key = question.shareKey;
      if (key) {
        let released = 0;
        for (const runId of holders.get(key) ?? []) {
          const holder = byRun.get(runId);
          if (holder && holder.browserOnly.length === 0 && holder.questions.every((other) => other.shareKey === key)) released += 1;
        }
        question.releases = released;
      } else {
        question.releases = application.browserOnly.length === 0 && application.questions.length === 1 ? 1 : 0;
      }
    }
  }
  const order = answerInboxOrder(applications.map((application) => ({
    runId: application.runId,
    recentAt: application.recentAt,
    fitScore: application.fitScore,
    questionsLeft: application.questions.length,
    browserSteps: application.browserOnly.length,
    mostReleased: Math.max(0, ...application.questions.map((question) => question.releases))
  })));
  // (Track 218) One group per reusable question asked on two or more applications, members in the fewest-left order.
  const position = new Map(order.release.map((runId, index) => [runId, index]));
  const groups: AnswerInboxGroup[] = [];
  for (const [shareKey, runIds] of holders) {
    if (runIds.size < 2) continue;
    const entries: Array<{ runId: string; question: AnswerInboxQuestion }> = [];
    for (const application of applications) {
      for (const question of application.questions) {
        if (question.shareKey === shareKey) entries.push({ runId: application.runId, question });
      }
    }
    entries.sort((a, b) => (position.get(a.runId) ?? 0) - (position.get(b.runId) ?? 0) || a.question.number - b.question.number);
    const first = entries[0];
    if (!first || (first.question.memory !== "fact" && first.question.memory !== "question")) continue;
    groups.push({
      shareKey,
      label: first.question.label,
      memory: first.question.memory,
      hint: first.question.hint,
      applications: runIds.size,
      releases: first.question.releases,
      members: entries.map((entry) => ({ runId: entry.runId, fieldId: entry.question.fieldId }))
    });
  }
  groups.sort((a, b) => {
    if (a.releases !== b.releases) return b.releases - a.releases;
    if (a.applications !== b.applications) return b.applications - a.applications;
    if (a.label !== b.label) return a.label < b.label ? -1 : 1;
    return a.shareKey < b.shareKey ? -1 : a.shareKey > b.shareKey ? 1 : 0;
  });
  return { applications, order, groups, browserOnlyRuns, unreadableRuns };
}

export type AnswerInboxAnswerOutcome = "saved" | "used-once" | "already-answered" | "refused";

export type AnswerInboxAnswerResult = { fieldId: string; number: number | null; label: string; outcome: AnswerInboxAnswerOutcome; detail: string };

export type AnswerInboxRunResult = {
  runId: string;
  runRef: string;
  companyName: string;
  title: string;
  answers: AnswerInboxAnswerResult[];
  stillOpen: number;
  next: string;
};

export type AnswerInboxSubmitResult =
  | { status: "done"; runs: AnswerInboxRunResult[]; rechecked: number; message: string }
  | { status: "busy" | "refused" | "error"; message: string };

export type AnswerInboxSubmitDeps = {
  acquireLock?: (dataDir: string) => () => void;
  lockWaitMs?: number;
  lockPollMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const BUSY_MESSAGE = "A pipeline pass is running (it holds the pipeline lock), so nothing was submitted. Your answers are still on this page; submit again in a few minutes.";

function errorText(error: unknown): string {
  return clip(redactNoticeText(error instanceof Error ? error.message : String(error)), 300);
}

/**
 * Answers a batch from the inbox: each answer goes through `answerRunPause`
 * (remember = !once), exactly as `pnpm run:answer` does, under the pipeline
 * lock (waits up to a minute for a running pass, then returns busy with
 * nothing written). Used-once answers go first, so a saved answer's re-check
 * never pre-empts an answer the candidate typed for another application. It
 * never continues a run in the browser: the next pipeline pass does that.
 */
export async function submitInboxAnswers(
  answers: ReadonlyArray<AnswerInboxAnswer>,
  options: { database: DatabaseSync; dataDir: string } & AnswerInboxSubmitDeps
): Promise<AnswerInboxSubmitResult> {
  if (manualOnly()) return { status: "refused", message: "Not submitted: manual checklist mode is on; browser runs are off." };
  const { database, dataDir } = options;
  // One answer per question: the last one typed wins (a Map keeps the first position).
  const latest = new Map<string, AnswerInboxAnswer>();
  for (const entry of answers) latest.set(`${entry.runId}\u0000${entry.fieldId}`, entry);
  const deduped = [...latest.values()];
  const ordered = [...deduped.filter((entry) => entry.once), ...deduped.filter((entry) => !entry.once)];

  const acquire = options.acquireLock ?? ((directory: string) => acquirePipelineLock(directory));
  const waitMs = options.lockWaitMs ?? 60_000;
  const pollMs = options.lockPollMs ?? 2_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + waitMs;
  let release: () => void;
  for (;;) {
    try {
      release = acquire(dataDir);
      break;
    } catch {
      if (Date.now() >= deadline) return { status: "busy", message: BUSY_MESSAGE };
      await sleep(pollMs);
    }
  }

  try {
    const postings = new Map<string, Posting>();
    const posting = (jobId: string): Posting => {
      if (!postings.has(jobId)) postings.set(jobId, getJobPosting(database, jobId));
      return postings.get(jobId) ?? null;
    };
    const results = new Map<string, AnswerInboxRunResult>();
    const resultFor = (runId: string, run: BrowserRun | null): AnswerInboxRunResult => {
      let result = results.get(runId);
      if (!result) {
        const found = run ? posting(run.jobId) : null;
        result = {
          runId,
          runRef: runId.slice(0, 8),
          companyName: found ? clip(found.companyName, 120) : "Unknown posting",
          title: found ? clip(found.title, 120) : "",
          answers: [],
          stillOpen: 0,
          next: ""
        };
        results.set(runId, result);
      }
      return result;
    };
    let rechecked = 0;
    for (const entry of ordered) {
      const run = getBrowserRun(database, entry.runId);
      const result = resultFor(entry.runId, run);
      const refuse = (detail: string, number: number | null = null, label = "") => {
        result.answers.push({ fieldId: entry.fieldId, number, label, outcome: "refused", detail });
      };
      if (!run) {
        refuse("This application's run no longer exists.");
        continue;
      }
      if (run.status !== "paused-needs-input") {
        refuse(`The run is ${run.status}; only paused runs take answers.`);
        continue;
      }
      const index = run.pauses.findIndex((pause) => pause.fieldId === entry.fieldId);
      const pause = run.pauses[index];
      if (index < 0 || !pause) {
        refuse("That question is no longer on this run.");
        continue;
      }
      const number = index + 1;
      const label = clip(pause.label, 200);
      if (pause.status === "answered") {
        result.answers.push({
          fieldId: entry.fieldId, number, label, outcome: "already-answered",
          // (Track 160) A derived answer is named as such, with how to revoke it; never its value.
          detail: pause.span?.outcome === "derived"
            ? `Already answered from your saved information (derived, not your own words); to answer it yourself, revoke it with pnpm run:answer --run ${run.id.slice(0, 8)} --q ${number} --revoke-derived.`
            : "Already answered by one of your saved answers; the answer typed here was not used."
        });
        continue;
      }
      let answered: Awaited<ReturnType<typeof answerRunPause>>;
      try {
        answered = await answerRunPause(run.id, entry.fieldId, entry.answer, !entry.once, { database });
      } catch (error) {
        refuse(error instanceof ZodError ? "That answer is not valid for this question." : errorText(error), number, label);
        continue;
      }
      rechecked += answered.rechecked;
      const { outcome } = answered;
      if (outcome.saved && outcome.store === "question") {
        const note = outcome.status === "unchanged" ? " (unchanged)" : outcome.status === "replaced" ? " (replaces the earlier answer)" : "";
        result.answers.push({ fieldId: entry.fieldId, number, label, outcome: "saved", detail: `Saved for reuse${note}.` });
      } else if (outcome.saved) {
        result.answers.push({
          fieldId: entry.fieldId, number, label, outcome: "saved",
          detail: `Saved for reuse as ${factDefinitions[outcome.factKey].label.toLocaleLowerCase("en-US")}.`
        });
      } else {
        result.answers.push({
          fieldId: entry.fieldId, number, label, outcome: "used-once",
          detail: `Used for this application only (${outcome.detail.replace(/[.\s]+$/, "")}).`
        });
      }
    }

    const mapper = new DeterministicQuestionMapper();
    for (const result of results.values()) {
      const now = getBrowserRun(database, result.runId);
      if (!now) {
        result.next = "The run no longer exists.";
        continue;
      }
      if (now.status !== "paused-needs-input") {
        result.next = `The run is ${now.status}.`;
        continue;
      }
      let stillOpen = 0;
      let browserOnly = 0;
      for (const { pause, kind } of classifyOpenPauses(now.pauses)) {
        const route = await openPauseRoute(pause, kind, posting(now.jobId), mapper);
        if (route.answerable) stillOpen += 1;
        else browserOnly += 1;
      }
      result.stillOpen = stillOpen;
      if (stillOpen > 0) result.next = `${stillOpen} question(s) still open here.`;
      else if (browserOnly > 0) result.next = "Every question you can answer here is answered; the rest needs the browser (see the application page).";
      else {
        const blocker = answeredContinueBlocker(database, dataDir, now);
        result.next = blocker === null
          ? "Every question is answered; the next pipeline pass continues this application."
          : `Every question is answered, but the pipeline will not continue it: ${blocker}`;
      }
    }

    const runs = [...results.values()];
    const all = runs.flatMap((run) => run.answers);
    const count = (outcome: AnswerInboxAnswerOutcome) => all.filter((answer) => answer.outcome === outcome).length;
    const message = `Submitted ${all.length} answer(s) on ${runs.length} application(s): ${count("saved")} saved for reuse, ${count("used-once")} used once, ${count("already-answered")} already answered, ${count("refused")} not accepted.`
      + (rechecked > 0 ? ` Your saved answers also answered ${rechecked} question(s) on other held applications.` : "");
    return { status: "done", runs, rechecked, message };
  } finally {
    release();
  }
}
