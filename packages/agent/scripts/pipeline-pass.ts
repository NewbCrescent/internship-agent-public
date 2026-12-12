import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import type { DatabaseSync } from "node:sqlite";

import { closeProfileDatabase, getJobPosting, getProfileDatabase, listBrowserRuns, listDiscoverySources, resolveProfileDataDirectory } from "@internship-agent/db";
import { applicationRecordPdfPath } from "@internship-agent/browser";
import type { WorkspaceProfile } from "@internship-agent/domain";

import { checkPublicBoards, fetchCompanySource, resumeDeferredAnalysis, type FetchBatch } from "../src/discovery-orchestrator";
import { discoveryTimeBudgetLine, discoveryTimeBudgetMs, startDiscoveryTimeBudget } from "../src/discovery-time-budget";
import { isPublicBoardSource } from "../src/board-polling";
import { advancePipeline, pipelineSettings, reopenedWorkdayWaits, type PipelineReport } from "../src/pipeline-orchestrator";
import { unverifiedRequirements } from "../src/fit-pursuit";
import { readDoorbellState, ringListDoorbell, writeDoorbellState } from "../src/list-doorbell";
import { acquirePipelineLock, readPipelineLock } from "../src/pipeline-lock";
import { discordFailureStatus, discordSettings, type DiscordTransport } from "../src/discord-notify";
import { notifyPass, passNoticeItems, type NoticeItem } from "../src/pass-notice";
import { recordApplicationHoldFailures, refreshApplicationHolds } from "../src/application-holds";
import { dailyDigestTick, type DigestTickOptions } from "../src/daily-digest";
import { passBoardLine, refreshScoreboardSnapshot } from "../src/pipeline-scoreboard";
import { checkPendingSubmissionReceipts, workspaceReceiptScanState, type PendingReceiptCheck } from "../src/submission-receipts";
import { gmailMailSessionFactory, gmailSettings } from "../src/gmail-mailbox";
import { passSpanRecheck } from "../src/span-recheck";

export type PassLog = (line: string) => void;

/**
 * One pass: check the chosen discovery sources ("all", or the ids the list
 * doorbell rang for), then advance every eligible posting. It holds the
 * workspace's pipeline lock throughout and writes pipeline-status.json, the
 * summary `pnpm pipeline:status` prints. With the Discord settings, it DMs
 * the candidate what is new after releasing the lock.
 */
export async function runPipelinePass(options: {
  profile: WorkspaceProfile; sourceIds: "all" | string[]; retryStopped?: boolean; log: PassLog;
  /** This process already holds the workspace's pipeline lock (`pnpm pipeline:retry --start`); the pass neither takes nor releases it. */
  lockHeld?: boolean;
  /** Tests inject the source fetch; production fetches each source. */
  fetchBatch?: FetchBatch;
  /** Tests inject the public boards' fetch. */
  boardFetcher?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Tests replace the advance step; production runs advancePipeline. */
  advance?: typeof advancePipeline;
  /** Tests inject the Discord transport (fetch, the 429 wait, the timeout). */
  notify?: DiscordTransport;
  /** Tests inject the discovery time budget's clock; production uses Date.now. */
  discoveryClock?: () => number;
  /** Tests replace the end-of-pass board refresh; production runs refreshScoreboardSnapshot. */
  scoreboard?: typeof refreshScoreboardSnapshot;
  /** Tests replace the receipt check; production runs checkPendingSubmissionReceipts with the Gmail mailbox (none when unset). */
  receipts?: (input: { database: DatabaseSync; dataDir: string }) => Promise<PendingReceiptCheck>;
  /** Tests replace the span re-check of held runs whose saved information changed (Track 161); production runs passSpanRecheck. */
  spanRecheck?: (input: { database: DatabaseSync }) => Promise<string | null>;
  /** Tests inject the per-phase timing clock (milliseconds) for the Timing line (Track 221); production uses performance.now. */
  phaseClock?: () => number;
}): Promise<PipelineReport> {
  const { profile, log } = options;
  const dataDir = resolveProfileDataDirectory(profile);
  if (options.lockHeld && readPipelineLock(dataDir)?.pid !== process.pid) {
    throw new Error("The pipeline lock is not held by this process.");
  }
  const release = options.lockHeld ? () => {} : acquirePipelineLock(dataDir);
  const onSignal = () => { release(); process.exit(130); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const discord = discordSettings();
  const safeLog: PassLog = (line) => { try { log(line); } catch { /* a failing log never stops the notice */ } };
  let result: PipelineReport | undefined;
  let notice: NoticeItem[] = [];
  let failure: { error: unknown } | undefined;
  // Everything after the lock is taken sits inside the try, so the lock is released on every path.
  try {
    const clock = options.phaseClock ?? (() => performance.now());
    const passStart = clock();
    const database = getProfileDatabase(profile);
    const settings = pipelineSettings();
    const startedAt = new Date().toISOString();
    const autoSubmit = settings.autoSubmit;
    const dailyCapLabel = autoSubmit?.dailyCap == null ? "no daily cap" : `${autoSubmit.dailyCap}/day`;
    log(`Workspace ${profile}; model ${process.env.MODEL_API_KEY ? "configured" : "not configured"}; min fit ${settings.minFit}; ` +
      `auto-apply ${settings.autoApply ? "on" : "off"}; target ${settings.target ? `${settings.target.season} ${settings.target.year}` : "none"}; ` +
      `auto-submit ${autoSubmit ? `on (AI ${autoSubmit.minFit}+, ${dailyCapLabel})` : "off"}.`);
    const budget = startDiscoveryTimeBudget(discoveryTimeBudgetMs(), options.discoveryClock);
    const enabled = listDiscoverySources(database).filter((entry) => entry.enabled && entry.url);
    const checksSources = options.sourceIds === "all" || options.sourceIds.length > 0;
    // Lists are checked one after another: every list, or the ones the doorbell rang for.
    const lists = enabled.filter((source) => !isPublicBoardSource(source) && (options.sourceIds === "all" || options.sourceIds.includes(source.id)));
    // Every pass that checks sources also checks the public boards that are due, a few at a time, so the watcher's passes read them too (Track 73).
    const boards = checksSources ? enabled.filter(isPublicBoardSource) : [];
    let checked: string[] = [];
    // Track 221: per-phase timing for the pass's Timing line and pipeline-status.json.
    const discoveryStart = clock();
    let recentlyUnavailableLinksSkipped = 0;
    // A pass that checks sources first resumes the postings earlier passes left unanalyzed, oldest first, within the budget.
    if (checksSources) {
      try {
        const resumed = await resumeDeferredAnalysis(database, { budget });
        if (resumed.waiting) {
          log(`Deferred postings: ${resumed.waiting} from earlier passes; analyzed ${resumed.analyzed}, prepared ${resumed.prepared}, still waiting ${resumed.deferred}.` +
            (resumed.errors.length ? ` ${resumed.errors.length} error(s).` : ""));
        }
      } catch (error) {
        log(`Deferred postings: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const listsStart = clock();
    for (const source of lists) {
      try {
        const { run, sourceNotes, errors, traceError, deferredJobIds, cachedSkips } = await fetchCompanySource(source.id, {
          database, fetchBatch: options.fetchBatch, traceDirectory: dataDir, budget
        });
        recentlyUnavailableLinksSkipped += cachedSkips ?? 0;
        log(`${source.label}: fetched ${run.fetched}, duplicates ${run.deduped}, new ${run.ingested}, prepared ${run.promoted}.` +
          (deferredJobIds.length ? ` ${deferredJobIds.length} left for the next pass (budget).` : "") +
          (sourceNotes.length ? " " + sourceNotes.join(" ") : "") + (errors.length ? ` ${errors.length} error(s).` : ""));
        if (traceError) log(`${source.label}: discovery trace not written (${traceError}).`);
      } catch (error) {
        log(`${source.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const boardsStart = clock();
    if (boards.length) {
      checked = (await checkPublicBoards(database, boards, {
        log, traceDirectory: dataDir, fetchBatch: options.fetchBatch, fetcher: options.boardFetcher, budget
      })).checked;
    }
    const deferredLine = discoveryTimeBudgetLine(budget);
    if (deferredLine) log(deferredLine);
    const discoveryEnd = clock();
    const spanStart = clock();
    // Track 161: held runs whose saved information changed since span answering left them questions are looked at again
    // (bounded model calls) before the advance step, so a pipeline-started run whose every question is now answered can be continued by this pass's advance step.
    try {
      const spanLine = await (options.spanRecheck ?? ((input) => passSpanRecheck(input.database)))({ database });
      if (spanLine) log(spanLine);
    } catch (error) {
      log(`Span answering: held runs not looked at again (${(error instanceof Error ? error.name : "unexpected error").slice(0, 40)}); the pass is unaffected.`);
    }
    const spanEnd = clock();
    const runsStart = clock();
    const report = await (options.advance ?? advancePipeline)({ database, dataDir, settings, retryStopped: options.retryStopped, analyzeLeftovers: false });
    const runsEnd = clock();
    const name = (jobId: string) => describe(database, jobId);
    // Track 85: every pass checks the open possible submissions for the employer's receipt (read-only); a failure is one line.
    // Track 221: the mailbox's saved state lets a pass with no new mail skip the read (checkPendingSubmissionReceipts).
    const receiptsStart = clock();
    let receiptsLabel = "failed";
    try {
      const check = await (options.receipts ?? ((input) => {
        const gmail = gmailSettings();
        return checkPendingSubmissionReceipts({
          ...input, connect: gmailMailSessionFactory(), scanState: gmail ? workspaceReceiptScanState(input.database, gmail.address) : null
        });
      }))({ database, dataDir });
      receiptsLabel = receiptTimingLabel(check);
      const confirmedRuns = new Set(check.confirmed.map((entry) => entry.runId));
      for (const entry of check.confirmed) {
        if (!report.submitted.some((submitted) => submitted.jobId === entry.jobId)) report.submitted.push({ jobId: entry.jobId, confirmation: entry.confirmation });
      }
      if (report.possibleSubmissions) report.possibleSubmissions = report.possibleSubmissions.filter((entry) => !confirmedRuns.has(entry.runId));
      const line = receiptCheckLine(check);
      if (line) log(line);
      for (const entry of check.incomplete ?? []) log(`  receipt check incomplete ${name(entry.jobId)}: ${entry.reason}`);
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : error instanceof Error ? error.name : "unexpected error";
      log(`Receipts: not checked (${code.slice(0, 40)}); the pass is unaffected.`);
    }
    const receiptsEnd = clock();
    const timing = {
      discoveryMs: Math.round(discoveryEnd - discoveryStart), deferredAnalysisMs: Math.round(listsStart - discoveryStart),
      listsMs: Math.round(boardsStart - listsStart), boardsMs: Math.round(discoveryEnd - boardsStart),
      recentlyUnavailableLinksSkipped, spanRecheckMs: Math.round(spanEnd - spanStart), runsMs: Math.round(runsEnd - runsStart),
      receiptsMs: Math.round(receiptsEnd - receiptsStart), receipts: receiptsLabel
    };
    log(`Analyzed ${report.analyzed.length} left over; prepared ${report.prepared.length}; browser runs started ${report.started.length}; ` +
      `submitted ${report.submitted.length}; held for you ${report.held.length}; ruled out ${report.skipped.length}; stopped ${report.stopped.length}.`);
    for (const entry of report.submitted) log(`  SUBMITTED ${name(entry.jobId)}: ${entry.confirmation.replace(/\s+/g, " ").slice(0, 160)}`);
    for (const entry of report.prepared) {
      if (entry.pursuedOnFit) log(`  pursued on AI fit ${entry.pursuedOnFit.score} ${name(entry.jobId)}: unverified ${entry.pursuedOnFit.unverified.join("; ").slice(0, 300)}`);
    }
    for (const entry of report.held) log(`  waiting for you ${name(entry.jobId)}: ${entry.reasons.join(" ")}`);
    for (const entry of report.skipped) log(`  ruled out ${name(entry.jobId)}: ${entry.reasons.join(" ")}`);
    for (const entry of report.notStarted ?? []) log(`  not started ${name(entry.jobId)}: ${entry.reason.replace(/\s+/g, " ").slice(0, 300)}`);
    // Track 190: eligible needs-review postings newly noted as left in analysis; a first pass may note hundreds, so at most 20 lines.
    const notPursued = report.notPursued ?? [];
    for (const entry of notPursued.slice(0, 20)) log(`  not pursued on AI fit ${name(entry.jobId)}: ${entry.reason.replace(/\s+/g, " ").slice(0, 300)}`);
    if (notPursued.length > 20) log(`  … and ${notPursued.length - 20} more needs-review posting(s) not pursued on AI fit; each is noted on its timeline.`);
    for (const entry of report.started) log(`  run ${name(entry.jobId)}: ${entry.runStatus}`);
    for (const entry of report.continued ?? []) log(`  continued ${name(entry.jobId)}: ${entry.runStatus}`);
    for (const entry of report.stopped) log(`  stopped ${name(entry.jobId)}: ${entry.reason.replace(/\s+/g, " ").slice(0, 300)}`);
    for (const entry of report.possibleSubmissions ?? []) log(`  sent, waiting for its receipt ${name(entry.jobId)}: ${entry.reason.replace(/\s+/g, " ").slice(0, 300)}`);
    const workdayWaiting = report.waiting.filter((entry) => entry.reason.startsWith("workday"));
    const icimsWaiting = report.waiting.filter((entry) => entry.reason === "icims-account");
    if (workdayWaiting.length) {
      log(`Workday: ${workdayWaiting.length} applications wait for sign-in on ${new Set(workdayWaiting.map((entry) => entry.siteKey)).size} sites.`);
    }
    if (icimsWaiting.length) {
      log(`iCIMS: ${icimsWaiting.length} applications wait on ${new Set(icimsWaiting.map((entry) => entry.siteKey)).size} sites.`);
    }
    const signInWaiting = report.waiting.filter((entry) => entry.reason === "sign-in");
    if (signInWaiting.length) {
      log(`Sign-ins: ${signInWaiting.length} applications wait for your sign-in on ${new Set(signInWaiting.map((entry) => entry.siteKey)).size} sites (the dashboard's Sign-ins page).`);
    }
    for (const entry of report.waiting) if (entry.reason === "site-unavailable") log(`  waiting ${name(entry.jobId)}: ${(entry.detail ?? "").replace(/\s+/g, " ").slice(0, 300)}`);
    for (const error of report.errors) log(`  ${error}`);
    writeStatus(dataDir, {
      startedAt, finishedAt: new Date().toISOString(), sources: [...lists.map((source) => source.label), ...checked],
      submitted: report.submitted.map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, confirmation: entry.confirmation.slice(0, 300) })),
      held: report.held.map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, reasons: entry.reasons })),
      ruledOut: report.skipped.map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, reasons: entry.reasons })),
      stopped: report.stopped.map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, reason: entry.reason.slice(0, 500) })),
      possibleSubmissions: (report.possibleSubmissions ?? []).map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, runId: entry.runId, reason: entry.reason.slice(0, 500) })),
      waitingForSignIn: report.waiting.filter((entry) => entry.reason !== "site-unavailable").map((entry) => ({ job: name(entry.jobId), jobId: entry.jobId, site: entry.siteKey })),
      pursuedOnFit: report.prepared.flatMap((entry) => entry.pursuedOnFit
        ? [{ job: name(entry.jobId), jobId: entry.jobId, fit: entry.pursuedOnFit.score, unverified: entry.pursuedOnFit.unverified }]
        : []),
      errors: report.errors.map((error) => error.slice(0, 500)),
      timing
    });
    result = report;
    try {
      recordApplicationHoldFailures(database, report.errors);
      const holds = refreshApplicationHolds(database, dataDir);
      if (discord) {
        notice = passNoticeItems(report, {
          holds,
          posting: (jobId) => getJobPosting(database, jobId),
          latestRun: (jobId) => {
            const run = listBrowserRuns(database, jobId)[0];
            return run ? {
              id: run.id, status: run.status,
              // (Track 122) The question is passed only to tell a Workday required-field error pause from a fault; it is never shown.
              pauses: run.pauses.map(({ label, status, safeguard, sensitive, upload, fieldId, question }) => ({ label, status, safeguard, sensitive, upload, fieldId, question }))
            } : null;
          },
          recordSaved: (jobId) => existsSync(applicationRecordPdfPath(dataDir, jobId)),
          unverified: (jobId) => unverifiedRequirements(database, jobId)
        });
      }
    } catch (error) {
      safeLog(`Hold refresh failed: ${discordFailureStatus(error)}`);
    }
    // The blocker board and its snapshot, refreshed after every pass; a board failure is one line and never fails the pass.
    const boardStart = clock();
    try {
      const { board, saveError } = (options.scoreboard ?? refreshScoreboardSnapshot)({ database, dataDir, now: new Date() });
      safeLog(passBoardLine(board, saveError));
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : error instanceof Error ? error.name : "unexpected error";
      safeLog(`Board: not refreshed (${code.slice(0, 40)}); the pass is unaffected.`);
    }
    const passEnd = clock();
    const seconds = (ms: number) => `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
    safeLog(`Timing: discovery ${seconds(timing.discoveryMs)} (deferred analysis ${seconds(timing.deferredAnalysisMs)}, lists ${seconds(timing.listsMs)}, ` +
      `boards ${seconds(timing.boardsMs)}; ${recentlyUnavailableLinksSkipped} recently unavailable list link(s) skipped), ` +
      `span re-check ${seconds(timing.spanRecheckMs)}, runs ${seconds(timing.runsMs)}, receipts ${seconds(timing.receiptsMs)} (${receiptsLabel}), ` +
      `board ${seconds(passEnd - boardStart)}; pass ${seconds(passEnd - passStart)}.`);
  } catch (error) {
    failure = { error };
  } finally {
    try {
      // Closes and forgets the cached handle, so a later pass in this process opens a fresh one.
      closeProfileDatabase(profile);
    } finally {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      release();
    }
  }
  // Sent after the lock is released, so a slow or failing Discord call never holds the lock or fails the pass.
  await notifyPass({ dataDir, profile, items: notice, settings: discord, transport: options.notify, log: safeLog });
  if (failure) throw failure.error;
  if (!result) throw new Error("Pipeline pass finished without a report.");
  return result;
}

/**
 * One doorbell check (what `pnpm pipeline:watch` runs each tick): ring the
 * enabled GitHub lists and run a pass for those with a new commit; that
 * pass also checks the public boards that are due; a quiet tick runs a pass
 * with no discovery when a held Workday application's account gate reopened
 * since the last pass began (Track 108). Tests inject `fetcher` (the GitHub
 * check) and `fetchBatch` (the pass's source fetch).
 */
export async function runWatchTick(options: {
  profile: WorkspaceProfile; log: PassLog; fetcher?: (url: string, init?: RequestInit) => Promise<Response>; fetchBatch?: FetchBatch;
  /** Tests inject the daily digest's clock, Discord transport, and reads. */
  digest?: DigestTickOptions;
  /** Tests replace the reopened Workday gate check; production runs reopenedWorkdayWaits with pipelineSettings(). */
  reopened?: (input: { database: DatabaseSync; dataDir: string; since: string | null }) => string[];
  /** Tests replace the advance step of a pass this tick runs. */
  advance?: typeof advancePipeline;
}): Promise<void> {
  const { profile, log } = options;
  const dataDir = resolveProfileDataDirectory(profile);
  // A pass from the previous tick may still be filling forms; this tick then does nothing.
  const lock = readPipelineLock(dataDir);
  if (lock) { log(`A pass is still running (process ${lock.pid}); skipping this check.`); return; }
  let sources: Array<{ id: string; url: string; label: string }>;
  try {
    sources = listDiscoverySources(getProfileDatabase(profile)).filter((source) => source.enabled && source.url)
      .map((source) => ({ id: source.id, url: source.url!, label: source.label }));
  } finally {
    // Closes and forgets the shared cached handle, so the pass below opens a fresh one.
    closeProfileDatabase(profile);
  }
  const state = readDoorbellState(dataDir);
  const rung = await ringListDoorbell(sources, state, { token: process.env.GITHUB_TOKEN?.trim() || null, fetcher: options.fetcher });
  for (const error of rung.errors) log(`Doorbell: ${error}`);
  if (rung.changed.length === 0) {
    writeDoorbellState(dataDir, rung.state);
    // Track 108: a held Workday application whose account gate reopened since the last pass began gets a pass with no
    // discovery, so a reset or verification that came due runs without a new list commit or a manual retry.
    let reopened: string[] = [];
    try {
      const database = getProfileDatabase(profile);
      const check = options.reopened
        ?? ((input: { database: DatabaseSync; dataDir: string; since: string | null }) =>
          reopenedWorkdayWaits(input.database, { settings: pipelineSettings(), dataDir: input.dataDir, since: input.since }));
      reopened = check({ database, dataDir, since: lastPassStartedAt(dataDir) });
    } catch (error) {
      log(`Workday: reopened account gates not checked (${error instanceof Error ? error.message : String(error)}).`);
    } finally {
      closeProfileDatabase(profile);
    }
    if (reopened.length > 0) {
      log(`Workday: the account gate reopened for ${reopened.length} held application(s); running a pass without discovery.`);
      try {
        await runPipelinePass({ profile, sourceIds: [], log, fetchBatch: options.fetchBatch, advance: options.advance });
      } catch (error) {
        log(`Pass failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await dailyDigestTick(profile, log, options.digest);
    return; // Quiet: nothing new on any list.
  }
  log(`Doorbell: new commits on ${sources.filter((source) => rung.changed.includes(source.id)).map((source) => source.label).join(", ")}.`);
  try {
    await runPipelinePass({ profile, sourceIds: rung.changed, log, fetchBatch: options.fetchBatch, advance: options.advance });
    // Saved only after the pass, so a crash mid-pass rings again next tick.
    writeDoorbellState(dataDir, rung.state);
  } catch (error) {
    log(`Pass failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  // The once-a-day digest; it never throws, so it never fails the tick.
  await dailyDigestTick(profile, log, options.digest);
}

function describe(database: DatabaseSync, jobId: string): string {
  const posting = getJobPosting(database, jobId);
  return posting ? `${posting.companyName} — ${posting.title}` : jobId;
}

export function statusPath(dataDir: string): string {
  return join(dataDir, "pipeline-status.json");
}

/** The `startedAt` of the last pass that wrote pipeline-status.json, or null when there is none or it cannot be read. */
function lastPassStartedAt(dataDir: string): string | null {
  try {
    const status = JSON.parse(readFileSync(statusPath(dataDir), "utf8")) as { startedAt?: unknown };
    return typeof status.startedAt === "string" ? status.startedAt : null;
  } catch {
    return null;
  }
}

/** Track 221: what the receipt step did, for the Timing line and pipeline-status.json. */
function receiptTimingLabel(check: PendingReceiptCheck): string {
  if (check.mailbox === "checked") return check.scan === "new-mail" ? "new mail only" : "full scan";
  if (check.mailbox === "unchanged") return "skipped: no new mail";
  if (check.mailbox === "none-pending") return "none pending";
  if (check.mailbox === "not-set-up") return "mailbox not set up";
  return "mailbox unavailable";
}

/** The pass log's receipt-check line, or null when nothing was pending and nothing was marked submitted. */
function receiptCheckLine(check: PendingReceiptCheck): string | null {
  if (check.mailbox === "checked" && check.scan === "new-mail") {
    const incomplete = check.incomplete?.length ?? 0;
    return `Receipts: checked ${check.pending} possible submission(s) for an employer receipt in the mail that arrived since the last check; ` +
      `${check.confirmed.length} marked submitted${incomplete > 0 ? `; ${incomplete} not checked completely` : ""}.`;
  }
  if (check.mailbox === "unchanged") {
    return `Receipts: no new mail since the last check at ${check.lastCheckAt ?? "an earlier pass"}; ${check.pending} possible submission(s) keep their result (no receipt found)` +
      `${check.confirmed.length > 0 ? `; ${check.confirmed.length} with a trusted receipt marked submitted` : ""}.`;
  }
  if (check.mailbox === "checked") {
    const incomplete = check.incomplete?.length ?? 0;
    return `Receipts: checked ${check.pending} possible submission(s) for an employer receipt; ${check.confirmed.length} marked submitted` +
      `${incomplete > 0 ? `; ${incomplete} not checked completely` : ""}.`;
  }
  if (check.mailbox === "not-set-up") return `Receipts: ${check.pending} possible submission(s) wait for a receipt check; the Gmail mailbox is not set up.`;
  if (check.mailbox === "unavailable") {
    return `Receipts: ${check.pending} possible submission(s) wait for a receipt check; the mailbox could not be read${check.reason ? ` (${check.reason})` : ""}.`;
  }
  return check.confirmed.length > 0 ? `Receipts: ${check.confirmed.length} application(s) with a trusted receipt marked submitted.` : null;
}

function writeStatus(dataDir: string, status: unknown): void {
  mkdirSync(dataDir, { recursive: true });
  const path = statusPath(dataDir);
  writeFileSync(path + ".tmp", JSON.stringify(status, null, 2) + "\n", { mode: 0o600 });
  renameSync(path + ".tmp", path);
}
