import type { DatabaseSync } from "node:sqlite";

import { listBrowserRuns, listDiscoverySources, listPostingsWithoutStatedLocation } from "@internship-agent/db";
import type { DiscoverySource, JobPostingStatus } from "@internship-agent/domain";

import { automaticRetryBlocker, retryAutomaticRun } from "./automatic-retry";
import { isPublicBoardSource, publicBoardKey, publicBoardKeyOfPostingUrl } from "./board-polling";
import { checkPublicBoards, PROTECTED_POSTING_STATUSES, type FetchBatch } from "./discovery-orchestrator";
import type { DiscoveryTimeBudget } from "./discovery-time-budget";

/**
 * The board-location backfill (Track 73): board-hosted postings stored before
 * Track 68 carry no `Location:` line and no country, and heal only when their
 * board is read again. This plans which boards to re-read now and re-reads
 * them through the normal board check, so the stated location comes only
 * from the board's own fields. Postings past the approval gate are reported,
 * never revised.
 *
 * Track 98: a kept posting whose one open automatic run a retry may cancel
 * (questions the stop re-check answered from saved answers allowed) can be
 * requeued first (planHeldRequeues, requeueHeldPostings), so the re-read
 * that follows under the same pipeline lock reads its stated location.
 */

/** (Track 98) The timeline reason of a run requeued so its board is re-read. */
export const BOARD_LOCATION_REQUEUE_REASON = "Track 98: its board is re-read for the location it states (stored before Track 68 without one).";

export type StaleLocationPosting = { jobId: string; companyName: string; title: string; status: JobPostingStatus; sourceUrl: string };

export type BoardLocationPlan = {
  boards: Array<{ source: DiscoverySource; key: string; reread: StaleLocationPosting[]; kept: StaleLocationPosting[] }>;
  /** Board-hosted postings whose board is not an enabled discovery source. */
  noBoard: StaleLocationPosting[];
};

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** (Track 98) A kept posting and its one open automatic run a retry may cancel (runId), or why it stays (blocker). */
export type HeldRequeue = { posting: StaleLocationPosting; runId: string | null; blocker: string | null };

/** Board-hosted postings without a stated location, grouped by their enabled board source (Track 73). Reads only. */
export function planBoardLocationBackfill(database: DatabaseSync): BoardLocationPlan {
  const sourcesByKey = new Map<string, DiscoverySource>();
  for (const source of listDiscoverySources(database)) {
    if (!source.enabled || !isPublicBoardSource(source)) continue;
    const key = publicBoardKey(source.url);
    if (key !== null && !sourcesByKey.has(key)) sourcesByKey.set(key, source);
  }
  const groups = new Map<string, BoardLocationPlan["boards"][number]>();
  const noBoard: StaleLocationPosting[] = [];
  for (const posting of listPostingsWithoutStatedLocation(database)) {
    const key = publicBoardKeyOfPostingUrl(posting.sourceUrl);
    if (key === null) continue;
    const source = sourcesByKey.get(key);
    if (!source) { noBoard.push(posting); continue; }
    let group = groups.get(key);
    if (!group) { group = { source, key, reread: [], kept: [] }; groups.set(key, group); }
    (PROTECTED_POSTING_STATUSES.has(posting.status) ? group.kept : group.reread).push(posting);
  }
  const boards = [...groups.values()].sort((a, b) =>
    a.source.label.localeCompare(b.source.label) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { boards, noBoard };
}

function describe(posting: StaleLocationPosting): string {
  return `${posting.companyName} — ${posting.title} (${posting.status}, job ${posting.jobId.slice(0, 8)})`;
}

/**
 * (Track 98) For every kept posting, in plan order, its one open automatic
 * run a retry may cancel, or why it stays. Reads only.
 */
export function planHeldRequeues(database: DatabaseSync, plan: BoardLocationPlan): HeldRequeue[] {
  const requeues: HeldRequeue[] = [];
  for (const board of plan.boards) {
    for (const posting of board.kept) {
      const open = listBrowserRuns(database, posting.jobId).filter((run) => run.status !== "cancelled");
      if (open.length === 0) { requeues.push({ posting, runId: null, blocker: "it has no open automatic run to cancel." }); continue; }
      if (open.length > 1) { requeues.push({ posting, runId: null, blocker: "it has more than one open run." }); continue; }
      const blocker = automaticRetryBlocker(database, open[0]!, { savedAnswerPauses: true });
      requeues.push({ posting, runId: blocker === null ? open[0]!.id : null, blocker });
    }
  }
  return requeues;
}

/**
 * (Track 98) Cancels each planned run (the retry re-checks its blocker now)
 * and moves its posting back to ready for review; a refused one is logged
 * and skipped. Returns the requeued job ids.
 */
export function requeueHeldPostings(
  database: DatabaseSync, requeues: readonly HeldRequeue[], options: { reason: string; log: (line: string) => void }
): string[] {
  const requeued: string[] = [];
  for (const entry of requeues) {
    if (entry.runId === null) continue;
    try {
      retryAutomaticRun(database, entry.runId, { reason: options.reason, savedAnswerPauses: true });
      options.log(`requeued ${describe(entry.posting)}: run ${entry.runId.slice(0, 8)} cancelled; it is back to ready for review.`);
      requeued.push(entry.posting.jobId);
    } catch (error) {
      options.log(`skipped ${describe(entry.posting)} (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  return requeued;
}

/** The plan as report lines, ending with one summary line (and, with requeues, Track 98's requeue line). */
export function boardLocationBackfillLines(plan: BoardLocationPlan, requeues?: readonly HeldRequeue[]): string[] {
  const lines: string[] = [];
  const byJob = new Map((requeues ?? []).map((entry) => [entry.posting.jobId, entry]));
  const requeueCount = (kept: StaleLocationPosting[]) => kept.filter((posting) => byJob.get(posting.jobId)?.runId).length;
  const keptLines = (kept: StaleLocationPosting[]) => kept.map((posting) => {
    if (requeues === undefined) {
      return `  kept ${describe(posting)}: past the approval gate, so a board check never revises it; requeue it before re-running this command.`;
    }
    const entry = byJob.get(posting.jobId);
    if (entry?.runId) {
      return `  requeue ${describe(posting)}: its held automatic run ${entry.runId.slice(0, 8)} is cancelled and the posting goes back to ` +
        "ready for review, so its board is re-read for its stated location.";
    }
    return `  kept ${describe(posting)}: past the approval gate and not requeued (${entry?.blocker ?? "it was not planned."})`;
  });
  const first = (board: BoardLocationPlan["boards"][number]) => board.reread.length > 0 || requeueCount(board.kept) > 0;
  for (const board of plan.boards.filter(first)) {
    lines.push(board.reread.length > 0
      ? `Board ${board.source.label} (${board.key}): re-read for ${board.reread.length} posting(s) without a stated location.`
      : `Board ${board.source.label} (${board.key}): re-read after requeueing ${requeueCount(board.kept)} posting(s).`);
    for (const posting of board.reread) lines.push(`  re-read ${describe(posting)}`);
    lines.push(...keptLines(board.kept));
  }
  for (const board of plan.boards.filter((entry) => !first(entry))) {
    lines.push(`Board ${board.source.label} (${board.key}): nothing to re-read.`);
    lines.push(...keptLines(board.kept));
  }
  for (const posting of plan.noBoard) lines.push(`No board source: ${describe(posting)}.`);
  const counts = boardLocationBackfillCounts(plan);
  lines.push(`${counts.boards} board(s) to re-read for ${counts.reread} posting(s); ${counts.kept} kept past the approval gate; ` +
    `${counts.noBoard} with no board source.`);
  if (requeues !== undefined) {
    const held = heldRequeueCounts(requeues);
    lines.push(`${held.requeue} posting(s) past the approval gate to requeue before the re-read; ${held.requeueKept} kept.`);
  }
  return lines;
}

/** (Track 98) How many kept postings are requeued, and how many stay kept. */
export function heldRequeueCounts(requeues: readonly HeldRequeue[]): { requeue: number; requeueKept: number } {
  const requeue = requeues.filter((entry) => entry.runId !== null).length;
  return { requeue, requeueKept: requeues.length - requeue };
}

export function boardLocationBackfillCounts(plan: BoardLocationPlan): { boards: number; reread: number; kept: number; noBoard: number } {
  return {
    boards: plan.boards.filter((board) => board.reread.length > 0).length,
    reread: plan.boards.reduce((total, board) => total + board.reread.length, 0),
    kept: plan.boards.reduce((total, board) => total + board.kept.length, 0),
    noBoard: plan.noBoard.length
  };
}

/** Re-reads, now, the boards of postings that would gain a stated location: the normal board check with no 6-hour interval and no floor; back-off still applies. */
export async function applyBoardLocationBackfill(database: DatabaseSync, plan: BoardLocationPlan, options: {
  log: (line: string) => void; budget: DiscoveryTimeBudget; traceDirectory?: string; fetcher?: Fetcher; fetchBatch?: FetchBatch;
}): Promise<Awaited<ReturnType<typeof checkPublicBoards>> | null> {
  const sources = plan.boards.filter((board) => board.reread.length > 0).map((board) => board.source);
  if (sources.length === 0) return null;
  return checkPublicBoards(database, sources, {
    log: options.log, budget: options.budget, traceDirectory: options.traceDirectory, fetcher: options.fetcher, fetchBatch: options.fetchBatch,
    limit: sources.length, minChecks: sources.length, minIntervalMs: 0
  });
}
