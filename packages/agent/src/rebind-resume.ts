import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase,
  getBrowserRun,
  getProfileDatabase,
  listBrowserRunIdsByStatus,
  openApplicationAuditDatabase,
  resolveProfileDataDirectory
} from "@internship-agent/db";
import { workspaceProfileSchema, type BrowserRun, type WorkspaceProfile } from "@internship-agent/domain";

import { planBaseResumeRebind, rebindSupersededBaseResume, type BaseResumeSwap } from "./base-resume-service";
import { acquirePipelineLock } from "./pipeline-lock";

export type RebindResumeDeps = {
  /** The dry run's handle: read-only, never migrated. */
  openReadOnly(profile: WorkspaceProfile): DatabaseSync;
  closeReadOnly(database: DatabaseSync): void;
  /** `--apply`'s handle (migrated). */
  open(profile: WorkspaceProfile): DatabaseSync;
  close(profile: WorkspaceProfile): void;
  dataDir(profile: WorkspaceProfile): string;
  acquireLock(dataDir: string): () => void;
  log(line: string): void;
  env: Record<string, string | undefined>;
};

export const REBIND_RESUME_USAGE = "Usage: pnpm pipeline:rebind-resume --profile real|demo [--dry-run | --apply]";

const HELD_STATUSES: ReadonlyArray<BrowserRun["status"]> = ["paused-needs-input", "awaiting-approval"];

/**
 * (Track 170) `pnpm pipeline:rebind-resume --profile real|demo [--dry-run | --apply]`: lists held runs (paused for
 * input or awaiting approval) whose uploaded resume was replaced on the same channel. The default dry run opens the
 * database read-only and writes nothing; `--apply` swaps in each channel's current upload under the pipeline lock
 * with rebindSupersededBaseResume, the same function the continue and submit paths use. Prints run ids (8
 * characters), labels, short hashes, statuses, and counts only.
 */
export async function runRebindResumeCommand(argv: string[], deps: Partial<RebindResumeDeps> = {}): Promise<number> {
  const io: RebindResumeDeps = {
    openReadOnly: deps.openReadOnly ?? openApplicationAuditDatabase,
    closeReadOnly: deps.closeReadOnly ?? ((database) => database.close()),
    open: deps.open ?? getProfileDatabase,
    close: deps.close ?? closeProfileDatabase,
    dataDir: deps.dataDir ?? resolveProfileDataDirectory,
    acquireLock: deps.acquireLock ?? ((dataDir) => acquirePipelineLock(dataDir)),
    log: deps.log ?? ((line) => console.log(line)),
    env: deps.env ?? process.env
  };
  const parsed = parseArguments(argv);
  if (!parsed) {
    io.log(REBIND_RESUME_USAGE);
    return 2;
  }
  const { profile, apply } = parsed;
  const dataDir = io.dataDir(profile);
  if (!apply) {
    const database = io.openReadOnly(profile);
    try {
      return sweep(io, database, dataDir, false);
    } finally {
      io.closeReadOnly(database);
    }
  }
  let release: () => void;
  try {
    release = io.acquireLock(dataDir);
  } catch (error) {
    io.log(`Not changed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  try {
    const database = io.open(profile);
    return sweep(io, database, dataDir, true);
  } finally {
    io.close(profile);
    release();
  }
}

function parseArguments(argv: string[]): { profile: WorkspaceProfile; apply: boolean } | null {
  let profile: WorkspaceProfile | null = null;
  let apply = false;
  let dryRun = false;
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
    } else {
      return null;
    }
  }
  if (!profile || (apply && dryRun)) return null;
  return { profile, apply };
}

function swapText(swaps: BaseResumeSwap[]): string {
  return swaps
    .map(({ from, to }) => `"${from.label}" ${from.sha256.slice(0, 8)} -> "${to.label}" ${to.sha256.slice(0, 8)}`)
    .join("; ");
}

function sweep(io: RebindResumeDeps, database: DatabaseSync, dataDir: string, apply: boolean): number {
  const counts = { paused: 0, awaiting: 0, withdrawn: 0, kept: 0, noSwap: 0, failed: 0 };
  const verb = apply ? "rebound" : "would rebind";
  for (const status of HELD_STATUSES) {
    for (const id of listBrowserRunIdsByStatus(database, status)) {
      const run = getBrowserRun(database, id);
      if (!run) continue;
      const short = run.id.slice(0, 8);
      const plan = planBaseResumeRebind(database, run, { dataDir, env: io.env });
      if (plan.kind === "current") {
        counts.noSwap += 1;
        continue;
      }
      if (plan.kind === "kept") {
        io.log(`kept ${short} (${status}): ${plan.reason}`);
        counts.kept += 1;
        continue;
      }
      let swaps = plan.swaps;
      let withdrew = plan.withdrawsApproval;
      if (apply) {
        try {
          const result = rebindSupersededBaseResume(database, run, { dataDir, env: io.env });
          swaps = result.swaps;
          withdrew = result.withdrewApproval;
        } catch (error) {
          io.log(`failed ${short}: ${error instanceof Error ? error.message : String(error)}`);
          counts.failed += 1;
          continue;
        }
      }
      const answered = run.pauses.filter((pause) => pause.status === "answered").length;
      io.log(`${verb} ${short} (${status}): ${swapText(swaps)}; ${answered} answered question(s) kept${withdrew ? "; submit approval withdrawn" : ""}`);
      if (status === "paused-needs-input") counts.paused += 1;
      else counts.awaiting += 1;
      if (withdrew) counts.withdrawn += 1;
    }
  }
  const total = counts.paused + counts.awaiting;
  io.log(
    `${verb} ${total} run(s) (${counts.paused} paused, ${counts.awaiting} awaiting approval, ${counts.withdrawn} with a submit approval withdrawn); ` +
    `${counts.kept} kept the stop; ${counts.noSwap} need no swap${counts.failed > 0 ? `; ${counts.failed} failed` : ""}.`
  );
  if (!apply && total > 0) io.log("Dry run: nothing changed. Run again with --apply to swap them in.");
  return counts.failed > 0 ? 1 : 0;
}
