import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase,
  findBrowserRunIds,
  getBrowserRun,
  getJobPosting,
  getProfileDatabase,
  listApplicationEvents,
  listBrowserRunIdsByStatus,
  logApplicationEvent,
  openApplicationAuditDatabase,
  recordModelInvocation,
  recordQuestionAlias,
  resolveProfileDataDirectory,
  updateBrowserRun,
  type RecordQuestionAliasInput
} from "@internship-agent/db";
import {
  browserRunStatusSchema,
  manualOnly,
  workspaceProfileSchema,
  type BrowserRun,
  type JobPostingStatus,
  type PauseRecord,
  type WorkspaceProfile
} from "@internship-agent/domain";

import { missingBasisReportLines, rankMissingBasisItems, spanReviewRequest, staleSpanRuns, unreviewedSpanRuns } from "./missing-basis";
import { OpenAiCompatibleProvider } from "./model/openai-compatible-provider";
import type { ModelProvider } from "./model/provider";
import { createPauseReviewer, spanAnswersEnabled, type PauseReviewRequest, type PauseReviewSink } from "./pause-review";
import { acquirePipelineLock } from "./pipeline-lock";
import { citationNames } from "./span-basis";

/**
 * (Track 160) `pnpm questions:span`: span answering over the questions held runs are waiting on. Each held run's open
 * questions go through the AI review of a pause batch with span answering on (one review call per run, plus at most one
 * verifier call), exactly as a new run's stop would. The default dry run takes no lock and writes only the cost rows
 * (model_invocations); `--apply` takes the pipeline lock and writes each run's reviewed questions (derived answers as
 * answered questions with their decision records, which the next continue fills) and their timeline lines, only when
 * the run did not change while it was checked. `--report` reads the decision records already saved (no model call):
 * counts by tier and outcome, refusing checks, verifier verdicts, possible false negatives, revocations, and missing
 * basis items. Prints labels, ids, keys, and counts only, never an answer.
 */

const USAGE = "Usage: pnpm questions:span [--profile real|demo] [--apply] [--limit <n>] [--run <id or 8-char prefix>] [--concurrency <1-8>] | pnpm questions:span [--profile real|demo] --report";
const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QuestionsSpanDeps = {
  /** The dry run's and --apply's handle (migrated); the dry run writes only model_invocations. */
  open(profile: WorkspaceProfile): DatabaseSync;
  close(profile: WorkspaceProfile): void;
  /** --report's handle: read-only, never migrated. */
  openReadOnly(profile: WorkspaceProfile): DatabaseSync;
  closeReadOnly(database: DatabaseSync): void;
  dataDir(profile: WorkspaceProfile): string;
  acquireLock(dataDir: string): () => void;
  log(line: string): void;
  /** The model; null when none is configured. */
  provider(): ModelProvider | null;
  env: Record<string, string | undefined>;
};

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const ref = (id: string) => id.slice(0, 8);

type Flags = { profile: WorkspaceProfile; apply: boolean; report: boolean; limit: number | null; run: string | null; concurrency: number };

function parseFlags(argv: string[]): Flags | null {
  const valued = new Map<string, string>();
  const set = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--apply" || arg === "--report") {
      if (set.has(arg)) return null;
      set.add(arg);
    } else if (["--profile", "--limit", "--run", "--concurrency"].includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined || valued.has(arg)) return null;
      valued.set(arg, value);
      index += 1;
    } else {
      return null;
    }
  }
  const profile = workspaceProfileSchema.safeParse(valued.get("--profile") ?? "real");
  if (!profile.success) return null;
  const whole = (text: string | undefined, min: number, max: number) => text !== undefined && /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max ? Number(text) : null;
  const limitText = valued.get("--limit");
  const concurrencyText = valued.get("--concurrency");
  const limit = limitText === undefined ? null : whole(limitText, 1, 100_000);
  const concurrency = concurrencyText === undefined ? 4 : whole(concurrencyText, 1, 8);
  if ((limitText !== undefined && limit === null) || concurrency === null) return null;
  const report = set.has("--report");
  if (report && (set.has("--apply") || valued.has("--limit") || valued.has("--run") || valued.has("--concurrency"))) return null;
  const run = valued.get("--run")?.trim() ?? null;
  if (valued.has("--run") && !run) return null;
  return { profile: profile.data, apply: set.has("--apply"), report, limit, run, concurrency };
}

type Collected = { events: Array<{ jobId: string; fromStatus: JobPostingStatus | null; toStatus: JobPostingStatus; detail: string }>; aliases: RecordQuestionAliasInput[] };

type RunOutcome = { run: BrowserRun; pauses: PauseRecord[]; collected: Collected; error?: string };

function runLine(database: DatabaseSync, before: BrowserRun, after: PauseRecord[]): { line: string; derived: number; matched: number; left: number } {
  const posting = getJobPosting(database, before.jobId);
  const name = posting ? `${clip(posting.companyName, 120)} — ${clip(posting.title, 120)}` : "Unknown posting";
  const parts: string[] = [];
  let derived = 0;
  let matched = 0;
  let left = 0;
  before.pauses.forEach((pause, index) => {
    const now = after.find((entry) => entry.fieldId === pause.fieldId);
    if (pause.status !== "open" || !now) return;
    if (now.status === "answered" && now.span?.outcome === "derived") {
      derived += 1;
      parts.push(`Q${index + 1} derived (tier B, cites ${citationNames(now.span.citations)})`);
    } else if (now.status === "answered") {
      matched += 1;
      parts.push(`Q${index + 1} matched saved answer`);
    } else if (now.span) {
      left += 1;
      parts.push(`Q${index + 1} left to you (${now.span.check ?? "no check"})`);
    }
  });
  return { line: `Run ${ref(before.id)}: ${name}: ${parts.length > 0 ? parts.join(", ") : "nothing looked at"}`, derived, matched, left };
}

function resolveRunId(database: DatabaseSync, typed: string): string | null {
  if (FULL_ID.test(typed)) return getBrowserRun(database, typed.toLowerCase())?.id ?? null;
  const ids = findBrowserRunIds(database, typed);
  return ids.length === 1 ? ids[0]! : null;
}

/** Reviews each held run's open questions (one review call per run, plus at most one verifier call), `concurrency` at a time; writes only the cost rows. */
async function reviewHeldRuns(
  database: DatabaseSync,
  provider: ModelProvider,
  work: Array<{ run: BrowserRun; request: PauseReviewRequest }>,
  concurrency: number
): Promise<RunOutcome[]> {
  const outcomes: RunOutcome[] = new Array(work.length);
  let next = 0;
  const worker = async () => {
    while (next < work.length) {
      const index = next;
      next += 1;
      const { run, request } = work[index]!;
      const collected: Collected = { events: [], aliases: [] };
      const sink: PauseReviewSink = {
        event: (input) => { collected.events.push(input); },
        alias: (input) => { collected.aliases.push(input); },
        invocation: (row) => { recordModelInvocation(database, row); }
      };
      try {
        const reviewer = createPauseReviewer({ provider, database, sink, maxCalls: 1 });
        const reviewed = await reviewer(request);
        outcomes[index] = { run, pauses: reviewed.pauses, collected };
      } catch (error) {
        outcomes[index] = { run, pauses: run.pauses, collected, error: error instanceof Error ? error.name : "Error" };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, work.length)) }, () => worker()));
  return outcomes;
}

/**
 * Writes one reviewed run (its questions, timeline lines, and recorded wordings) only when it did not change while it
 * was checked; returns false, with nothing written, when it is gone, no longer held, or was updated meanwhile.
 */
function applyRunOutcome(database: DatabaseSync, outcome: RunOutcome): boolean {
  // A continue, answer, or cancellation can change the run while it was checked: then nothing is written for it.
  const now = getBrowserRun(database, outcome.run.id);
  if (!now || now.status !== "paused-needs-input" || now.updatedAt !== outcome.run.updatedAt) return false;
  updateBrowserRun(database, outcome.run.id, { pauses: outcome.pauses });
  for (const event of outcome.collected.events) logApplicationEvent(database, event);
  for (const alias of outcome.collected.aliases) recordQuestionAlias(database, alias);
  return true;
}

export async function runQuestionsSpanCommand(argv: string[], deps: Partial<QuestionsSpanDeps> = {}): Promise<number> {
  const io: QuestionsSpanDeps = {
    open: deps.open ?? getProfileDatabase,
    close: deps.close ?? closeProfileDatabase,
    openReadOnly: deps.openReadOnly ?? openApplicationAuditDatabase,
    closeReadOnly: deps.closeReadOnly ?? ((database) => database.close()),
    dataDir: deps.dataDir ?? resolveProfileDataDirectory,
    acquireLock: deps.acquireLock ?? ((dataDir) => acquirePipelineLock(dataDir)),
    log: deps.log ?? ((line) => console.log(line)),
    provider: deps.provider ?? (() => {
      const provider = new OpenAiCompatibleProvider({ timeoutMs: 90_000 });
      return provider.available ? provider : null;
    }),
    env: deps.env ?? process.env
  };
  const flags = parseFlags(argv);
  if (!flags) {
    io.log(USAGE);
    return 2;
  }
  if (flags.report) {
    const database = io.openReadOnly(flags.profile);
    try {
      printSpanReport(io.log, database);
      return 0;
    } finally {
      io.closeReadOnly(database);
    }
  }
  if (manualOnly(io.env)) {
    io.log("Not run: manual checklist mode is on; browser runs are off.");
    return 1;
  }
  if (io.env.INTERNSHIP_AGENT_PAUSE_REVIEW?.trim() === "0" || !spanAnswersEnabled(io.env)) {
    io.log("Not run: the AI review (INTERNSHIP_AGENT_PAUSE_REVIEW=0) or span answering (INTERNSHIP_AGENT_SPAN_ANSWERS=0) is turned off.");
    return 1;
  }
  const provider = io.provider();
  if (!provider || !provider.available) {
    io.log("Not run: no model is configured (MODEL_API_KEY).");
    return 1;
  }
  let release: (() => void) | null = null;
  if (flags.apply) {
    try {
      release = io.acquireLock(io.dataDir(flags.profile));
    } catch (error) {
      io.log(`Not run: ${clip(error instanceof Error ? error.message : String(error), 300)}`);
      return 1;
    }
  }
  try {
    const database = io.open(flags.profile);
    try {
      let ids = listBrowserRunIdsByStatus(database, "paused-needs-input");
      if (flags.run !== null) {
        const id = resolveRunId(database, flags.run);
        if (!id || !ids.includes(id)) {
          io.log(`No held run matches "${clip(flags.run, 40)}".`);
          return 1;
        }
        ids = [id];
      }
      const work: Array<{ run: BrowserRun; request: PauseReviewRequest }> = [];
      for (const id of ids) {
        const run = getBrowserRun(database, id);
        const request = run ? spanReviewRequest(database, run) : null;
        if (run && request) work.push({ run, request });
        if (flags.limit !== null && work.length >= flags.limit) break;
      }
      const outcomes = await reviewHeldRuns(database, provider, work, flags.concurrency);

      let derived = 0;
      let matched = 0;
      let left = 0;
      let changed = 0;
      let failed = 0;
      let written = 0;
      for (const outcome of outcomes) {
        if (!outcome) continue;
        if (outcome.error) {
          failed += 1;
          io.log(`Run ${ref(outcome.run.id)}: could not be checked (${outcome.error}); left as it is.`);
          continue;
        }
        const summary = runLine(database, outcome.run, outcome.pauses);
        if (flags.apply) {
          if (!applyRunOutcome(database, outcome)) {
            changed += 1;
            io.log(`Run ${ref(outcome.run.id)}: changed while checking; left as it is.`);
            continue;
          }
          written += 1;
        }
        // (Track 166) A run left alone because it changed while it was checked is counted only as changed.
        derived += summary.derived;
        matched += summary.matched;
        left += summary.left;
        io.log(summary.line);
      }
      const verb = flags.apply ? "" : "would be ";
      io.log(`held runs checked: ${work.length}${flags.apply ? `, written: ${written}, changed while checking: ${changed}` : " (dry run: nothing written but the model cost rows)"}; ${verb}derived from your saved information: ${derived}; ${verb}matched saved answers: ${matched}; left to you: ${left}${failed > 0 ? `; could not be checked: ${failed}` : ""}`);
      if (flags.apply && written > 0) {
        io.log("Runs with no open question left are continued by the next pipeline pass when the pipeline started them, or with pnpm run:answer --run <ref> --continue.");
      }
      return 0;
    } finally {
      io.close(flags.profile);
    }
  } finally {
    release?.();
  }
}

/** The saved span decision records: counts, checks, verifier verdicts, possible false negatives, revocations, and missing basis items. Labels and keys only. */
export function printSpanReport(log: (line: string) => void, database: DatabaseSync): void {
  const byOutcome = new Map<string, number>();
  const byCheck = new Map<string, number>();
  const byVerifier = new Map<string, number>();
  const falseNegatives: string[] = [];
  const jobs = new Set<string>();
  let records = 0;
  let runs = 0;
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const status of browserRunStatusSchema.options) {
    for (const id of listBrowserRunIdsByStatus(database, status)) {
      const run = getBrowserRun(database, id);
      if (!run) continue;
      jobs.add(run.jobId);
      let counted = false;
      for (const pause of run.pauses) {
        const span = pause.span;
        if (!span) continue;
        records += 1;
        counted = true;
        bump(byOutcome, `${span.tier} ${span.outcome}`);
        if (span.check) bump(byCheck, span.check);
        bump(byVerifier, span.verifier === "not_run" ? "not run" : span.verifier);
        if (span.candidateAnswered) falseNegatives.push(`"${clip(pause.label, 150)}" (tier ${span.tier}, ${span.check ?? "no check"})`);
      }
      if (counted) runs += 1;
    }
  }
  let revocations = 0;
  for (const jobId of jobs) {
    revocations += listApplicationEvents(database, jobId)
      .filter((event) => event.detail?.startsWith("Derived answer to \"") === true && event.detail.includes("\" revoked by you;")).length;
  }
  const list = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, count]) => `${key} ${count}`).join(", ") || "none";
  log(`Span answering decision records: ${records} on ${runs} run(s).`);
  log(`By tier and outcome: ${list(byOutcome)}`);
  log(`Refusing checks: ${list(byCheck)}`);
  log(`Verifier: ${list(byVerifier)}`);
  log(`Possible false negatives (you answered a question span answering left to you): ${falseNegatives.length}`);
  for (const line of falseNegatives) log(`  ${line}`);
  log(`Revoked derived answers: ${revocations}`);
  log("Missing basis items (key: held questions, applications, example):");
  for (const line of missingBasisReportLines(rankMissingBasisItems(database))) log(line);
}

/**
 * (Track 161) Each pipeline pass (which holds the pipeline lock) reviews, with the same review as `questions:span
 * --apply`, at most `limit` held runs whose open tier B questions span answering left to the candidate against a basis
 * that has since changed (staleSpanRuns). It takes no lock itself and returns one labels-free line of counts, or null
 * when it is off (manual checklist mode, the AI review or span answering turned off) or nothing changed; then no model
 * is called. (Track 166) A run that changed while it was checked is counted only as changed, never as derived or left.
 * (Track 219) It then also reviews held runs with a question the AI review never looked at (unreviewedSpanRuns), such as one
 * first found by a continue, which runs without the review.
 */
export async function passSpanRecheck(database: DatabaseSync, options: {
  env?: Record<string, string | undefined>;
  provider?: () => ModelProvider | null;
  limit?: number;
  concurrency?: number;
  candidateId?: string;
} = {}): Promise<string | null> {
  const env = options.env ?? process.env;
  if (manualOnly(env) || env.INTERNSHIP_AGENT_PAUSE_REVIEW?.trim() === "0" || !spanAnswersEnabled(env)) return null;
  const stale = staleSpanRuns(database, options.candidateId ? { candidateId: options.candidateId } : {});
  // (Track 219) Then held runs with a question the AI review never looked at (first found by a continue, which runs without it).
  const staleIds = new Set(stale.map((entry) => entry.run.id));
  const unreviewed = unreviewedSpanRuns(database).filter((entry) => !staleIds.has(entry.run.id));
  const queued = [...stale, ...unreviewed];
  if (queued.length === 0) return null;
  const why = unreviewed.length === 0 ? "your saved information changed"
    : stale.length === 0 ? "questions span answering never looked at" : "your saved information changed, or questions span answering never looked at";
  const whose = unreviewed.length === 0 ? "whose saved information changed"
    : stale.length === 0 ? "with questions span answering never looked at" : "whose saved information changed or with questions span answering never looked at";
  const provider = (options.provider ?? (() => {
    const configured = new OpenAiCompatibleProvider({ timeoutMs: 90_000 });
    return configured.available ? configured : null;
  }))();
  if (!provider || !provider.available) {
    return `Span answering: ${queued.length} held application(s) wait to be looked at again (${why}), but no model is configured.`;
  }
  const work = queued.slice(0, options.limit ?? 8);
  const outcomes = await reviewHeldRuns(database, provider, work, options.concurrency ?? 4);
  let derived = 0;
  let left = 0;
  let failed = 0;
  let changed = 0;
  for (const outcome of outcomes) {
    if (!outcome) continue;
    if (outcome.error) {
      failed += 1;
      continue;
    }
    const summary = runLine(database, outcome.run, outcome.pauses);
    if (!applyRunOutcome(database, outcome)) {
      changed += 1;
      continue;
    }
    derived += summary.derived;
    left += summary.left;
  }
  return `Span answering: looked again at ${work.length} held application(s) ${whose}: ${derived} question(s) derived from your saved information, ${left} left to you`
    + (failed > 0 ? `, ${failed} could not be checked` : "")
    + (changed > 0 ? `, ${changed} changed while checking` : "")
    + (queued.length > work.length ? `; ${queued.length - work.length} more wait for the next pass` : "")
    + ".";
}
