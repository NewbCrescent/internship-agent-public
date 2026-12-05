import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase,
  getBrowserRun,
  getDiscoverySkip,
  getJobMatch,
  getJobPosting,
  getProfileDatabase,
  getRequirementLabelHold,
  getSemanticFit,
  getSemanticFitFailure,
  listBrowserRunIdsByStatus,
  listJobSummaries,
  openProfileDatabaseReadOnly,
  recordSemanticFitFailure,
  resolveProfileDataDirectory
} from "@internship-agent/db";
import { workspaceProfileSchema, type JobSummary, type TargetTerm, type WorkspaceProfile } from "@internship-agent/domain";

import { postingTargetDecision, targetTerm } from "./application-target";
import { mapWithConcurrency, modelConcurrency } from "./concurrency";
import { OpenAiCompatibleProvider } from "./model/openai-compatible-provider";
import type { ModelProvider } from "./model/provider";
import { analyzeSemanticFit } from "./model/semantic-fit";
import { acquirePipelineLock } from "./pipeline-lock";

/** The most AI-fit attempts one pipeline pass makes, in addition to discovery's new postings. */
export const FIT_ATTEMPTS_PER_PASS = 25;

export const FIT_TIER_LABELS = ["at the submit step", "application in progress", "ready to start", "qualified or under review", "other"] as const;
export type FitTier = 0 | 1 | 2 | 3 | 4;

const FAILURE_BACKOFF_MS = 86_400_000;
const FINISHED_STATUSES: ReadonlySet<string> = new Set(["NOT_QUALIFIED", "SUBMITTED", "INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"]);

/** How near a posting is to an application: 0 for a run at the submit step, up to 4 for the rest. */
export function fitAttemptTier(status: string, atSubmitStep: boolean): FitTier {
  if (atSubmitStep) return 0;
  if (status === "APPLYING") return 1;
  if (status === "READY_FOR_REVIEW") return 2;
  if (status === "QUALIFIED" || status === "ANALYZING") return 3;
  return 4;
}

/**
 * (Track 173) The order a pass asks for AI fits in: postings whose AI fit decides an imminent action go first: a run
 * at the submit step (the fit decides the auto-submit), another application in progress, a ready package (the fit
 * decides its start and start order), a qualified or under-review posting (the fit decides preparation and
 * needs-review pursuit), then the rest. Within a tier the incoming order (newest first from listJobSummaries) stays.
 */
export function fitAttemptOrder(database: DatabaseSync, jobs: readonly JobSummary[]): Array<{ job: JobSummary; tier: FitTier }> {
  const atSubmitStep = new Set<string>();
  for (const runId of listBrowserRunIdsByStatus(database, "awaiting-approval")) {
    const jobId = getBrowserRun(database, runId)?.jobId;
    if (jobId) atSubmitStep.add(jobId);
  }
  return jobs
    .map((job, index) => ({ job, index, tier: fitAttemptTier(job.status, atSubmitStep.has(job.id)) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map(({ job, tier }) => ({ job, tier }));
}

export type FitNeed = "missing" | "out of date";

/** The pass's rules for one AI-fit attempt, in the pass's order: why a posting needs one, or why it is skipped. */
export function fitAttemptCheck(
  database: DatabaseSync,
  job: { id: string; status: string },
  target: TargetTerm | null,
  options: { ignoreBackoff?: boolean; nowMs?: number } = {}
): { need: FitNeed } | { skip: string } {
  if (!getJobMatch(database, job.id)) return { skip: "no match yet" };
  if (getDiscoverySkip(database, job.id)) return { skip: "skipped by you" };
  if (getRequirementLabelHold(database, job.id)) return { skip: "waits for AI requirement labels" };
  if (FINISHED_STATUSES.has(job.status)) return { skip: `status ${job.status}` };
  const cached = getSemanticFit(database, job.id);
  if (cached && !cached.stale) return { skip: "has a current AI fit" };
  if (!options.ignoreBackoff) {
    const failure = getSemanticFitFailure(database, job.id);
    if (failure && (options.nowMs ?? Date.now()) - Date.parse(failure) < FAILURE_BACKOFF_MS) {
      return { skip: "the AI fit failed in the last 24 hours" };
    }
  }
  if (!getJobPosting(database, job.id)) return { skip: "the posting is unknown" };
  // Model calls go only to postings the target would pursue.
  if (target && postingTargetDecision(database, job.id, target).outcome === "skip") return { skip: "not pursued for the target term" };
  // A version-1 fit counts as out of date: getSemanticFit marks it stale.
  return { need: cached ? "out of date" : "missing" };
}

/** fitAttemptCheck's need, or null when the posting is skipped. */
export function fitAttemptNeed(
  database: DatabaseSync,
  job: { id: string; status: string },
  target: TargetTerm | null,
  options: { ignoreBackoff?: boolean; nowMs?: number } = {}
): FitNeed | null {
  const check = fitAttemptCheck(database, job, target, options);
  return "need" in check ? check.need : null;
}

export const FIT_REFRESH_USAGE = "Usage: pnpm fit:refresh --profile real|demo [--dry-run | --apply] [--held | --job <id> ...] [--limit N]";

export type FitRefreshDeps = {
  /** The dry run's handle: read-only, never migrated. */
  openReadOnly(profile: WorkspaceProfile): DatabaseSync;
  closeReadOnly(database: DatabaseSync): void;
  /** `--apply`'s handle (migrated). */
  open(profile: WorkspaceProfile): DatabaseSync;
  close(profile: WorkspaceProfile): void;
  dataDir(profile: WorkspaceProfile): string;
  acquireLock(dataDir: string): () => void;
  provider(): ModelProvider;
  log(line: string): void;
  env: Record<string, string | undefined>;
};

type FitRefreshOptions = { profile: WorkspaceProfile; apply: boolean; held: boolean; jobs: string[]; limit: number };
type Selected = { job: JobSummary; tier: FitTier; need: FitNeed };

const JOB_VALUE = /^[0-9a-f-]{8,}$/;

/**
 * (Track 173) `pnpm fit:refresh --profile real|demo [--dry-run | --apply] [--held | --job <id> ...] [--limit N]`:
 * lists, in the pass's order, the postings that need a current AI fit under the pass's rules. The default dry run
 * opens the database read-only, never calls the model, and writes nothing; `--apply` assesses them with the
 * configured provider under the pipeline lock. `--held` keeps only applications in progress (a run at the submit
 * step first); a named `--job` ignores the 24-hour failure backoff. Prints job ids (8 characters), companies,
 * titles, tiers, needs, scores, ratings, and confidences only.
 */
export async function runFitRefreshCommand(argv: string[], deps: Partial<FitRefreshDeps> = {}): Promise<number> {
  const io: FitRefreshDeps = {
    openReadOnly: deps.openReadOnly ?? openProfileDatabaseReadOnly,
    closeReadOnly: deps.closeReadOnly ?? ((database) => database.close()),
    open: deps.open ?? getProfileDatabase,
    close: deps.close ?? closeProfileDatabase,
    dataDir: deps.dataDir ?? resolveProfileDataDirectory,
    acquireLock: deps.acquireLock ?? ((dataDir) => acquirePipelineLock(dataDir)),
    provider: deps.provider ?? (() => new OpenAiCompatibleProvider()),
    log: deps.log ?? ((line) => console.log(line)),
    env: deps.env ?? process.env
  };
  const options = parseArguments(argv);
  if (!options) {
    io.log(FIT_REFRESH_USAGE);
    return 2;
  }
  const target = targetTerm(io.env);
  const { profile } = options;

  if (!options.apply) {
    const database = io.openReadOnly(profile);
    try {
      const selected = selectFitRefresh(database, options, target, io.log);
      if (!selected) return 2;
      for (const entry of selected) io.log(`would assess ${postingLabel(entry.job)} (${FIT_TIER_LABELS[entry.tier]}; ${entry.need})`);
      const atSubmit = selected.filter((entry) => entry.tier === 0).length;
      io.log(`Dry run on ${profile}: ${selected.length} would be assessed (${atSubmit} at the submit step); nothing was written. ` +
        "Run again with --apply to assess them.");
      if (!io.provider().available) io.log("Note: the model provider is not configured, so --apply would assess nothing.");
      return 0;
    } finally {
      io.closeReadOnly(database);
    }
  }

  const provider = io.provider();
  if (!provider.available) {
    io.log("The model provider is not configured; nothing was assessed.");
    return 1;
  }
  let release: () => void;
  try {
    release = io.acquireLock(io.dataDir(profile));
  } catch (error) {
    io.log(`Not changed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    const database = io.open(profile);
    const selected = selectFitRefresh(database, options, target, io.log);
    if (!selected) return 2;
    const outcomes = await mapWithConcurrency(selected, modelConcurrency(io.env), async ({ job }) => {
      const short = job.id.slice(0, 8);
      try {
        const assessment = await analyzeSemanticFit(job.id, { database, provider, term: target });
        const judgment = assessment.version === 2
          ? ` (${assessment.rating.toLowerCase()}, ${assessment.confidence.toLowerCase()} confidence)`
          : "";
        io.log(`assessed ${short} ${job.companyName}: AI fit ${assessment.score}${judgment}`);
        return true;
      } catch {
        recordSemanticFitFailure(database, job.id);
        io.log(`failed ${short} ${job.companyName}: the AI fit failed; the pipeline retries it after 24 hours`);
        return false;
      }
    });
    const failed = outcomes.filter((ok) => !ok).length;
    io.log(`Assessed ${selected.length - failed} of ${selected.length} on ${profile} (${failed} failed).`);
    return failed === 0 ? 0 : 1;
  } finally {
    io.close(profile);
    release();
  }
}

function postingLabel(job: JobSummary): string {
  return `${job.id.slice(0, 8)} ${job.companyName} — ${job.title}`;
}

/** The postings to assess, in the pass's order; null when a named job is unknown or ambiguous. */
function selectFitRefresh(database: DatabaseSync, options: FitRefreshOptions, target: TargetTerm | null, log: (line: string) => void): Selected[] | null {
  const ordered = fitAttemptOrder(database, listJobSummaries(database));
  if (options.jobs.length > 0) {
    const named = new Set<string>();
    let unresolved = false;
    for (const value of options.jobs) {
      const exact = ordered.find(({ job }) => job.id === value);
      const matches = exact ? [exact] : ordered.filter(({ job }) => job.id.startsWith(value));
      if (matches.length === 0) {
        log(`unknown job ${value}`);
        unresolved = true;
      } else if (matches.length > 1) {
        log(`ambiguous job ${value}`);
        unresolved = true;
      } else {
        named.add(matches[0]!.job.id);
      }
    }
    if (unresolved) return null;
    const selected: Selected[] = [];
    for (const { job, tier } of ordered) {
      if (!named.has(job.id)) continue;
      // An explicit request ignores the 24-hour failure backoff, as the dashboard's "Analyze fit with AI" does.
      const check = fitAttemptCheck(database, job, target, { ignoreBackoff: true });
      if ("skip" in check) {
        log(`not needed ${postingLabel(job)}: ${check.skip}`);
        continue;
      }
      if (selected.length < options.limit) selected.push({ job, tier, need: check.need });
    }
    return selected;
  }
  const selected: Selected[] = [];
  for (const { job, tier } of ordered) {
    if (selected.length >= options.limit) break;
    if (options.held && tier > 1) break;
    const need = fitAttemptNeed(database, job, target);
    if (need) selected.push({ job, tier, need });
  }
  return selected;
}

function parseArguments(argv: string[]): FitRefreshOptions | null {
  let profile: WorkspaceProfile | null = null;
  let apply = false;
  let dryRun = false;
  let held = false;
  let limit: number | null = null;
  const jobs: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--profile") {
      const value = workspaceProfileSchema.safeParse(argv[index + 1]);
      if (!value.success || profile) return null;
      profile = value.data;
      index += 1;
    } else if (argument === "--apply" && !apply) {
      apply = true;
    } else if (argument === "--dry-run" && !dryRun) {
      dryRun = true;
    } else if (argument === "--held" && !held) {
      held = true;
    } else if (argument === "--job") {
      const value = argv[index + 1]?.trim().toLowerCase();
      if (!value || !JOB_VALUE.test(value)) return null;
      jobs.push(value);
      index += 1;
    } else if (argument === "--limit" && limit === null) {
      const raw = argv[index + 1];
      if (!raw || !/^\d+$/.test(raw)) return null;
      const value = Number.parseInt(raw, 10);
      if (value < 1 || value > 500) return null;
      limit = value;
      index += 1;
    } else {
      return null;
    }
  }
  if (!profile || (apply && dryRun) || (held && jobs.length > 0)) return null;
  return { profile, apply, held, jobs, limit: limit ?? 25 };
}
