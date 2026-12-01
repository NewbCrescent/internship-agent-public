import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  getBrowserRun,
  getJobPosting,
  getSemanticFit,
  listApplicationEvents,
  listBrowserRuns,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  saveDiscoverySkip,
  setJobStatus
} from "@internship-agent/db";
import { CHALLENGE_FIELD_ID, SubmissionHeld, SubmissionUnverified } from "@internship-agent/browser";
import {
  autoSubmitBlockers, combineTargetDecisions, companyCapReason, DEFAULT_COMPANY_CAP, manualOnly, POSSIBLE_SUBMISSION_NOTE, QUICK_SKIP_REASONS,
  type BrowserRun, type CaptchaHoldKind, type CaptchaInput, type CaptchaPhase
} from "@internship-agent/domain";

import { mayHaveSubmitted, refreshApplicationHolds } from "./application-holds";
import type { ApplicationRecordWriter } from "./application-record";
import { fitTargetDecision, postingTargetDecision } from "./application-target";
import { reopenForCandidateCaptcha } from "./automatic-retry";
import {
  applicationUrlFor, approveRunSubmissionAutomatically, AutomaticRunStopped, cancelBrowserRun, IcimsAccountHeld, PostingClosed, SiteUnavailable,
  startBrowserRun, submitBrowserRun, WorkdayAccountHeld, type PageFactory, type PdfRenderer
} from "./browser-orchestrator";
import { captchaHoldFor } from "./captcha-holds";
import { createHandoffController, type CaptchaFrame, type CaptchaInputResult, type HandoffController } from "./captcha-handoff";
import { companyStanding } from "./company-policy";
import { profileMismatchReason } from "./continued-auto-submit";
import { unverifiedRequirements } from "./fit-pursuit";
import { gmailMailSessionFactory } from "./gmail-mailbox";
import type { GreenhouseEmbedLookup } from "./greenhouse-embed-board";
import type { MailSessionFactory } from "./mail-watch";
import type { PauseReviewer } from "./pause-review";
import { acquirePipelineLock } from "./pipeline-lock";
import { automaticSubmissionsSince, pipelineSettings, type PipelineSettings } from "./pipeline-orchestrator";
import { resolveIcimsAccounts } from "./icims-account-service";
import { readJobEvidence } from "./submit-evidence";
import { challengeNotSent } from "./unsubmitted-evidence";
import type { VoiceDrafter } from "./voice-drafting";
import { resolveWorkdayAccounts } from "./workday-account-service";
import { browserProfileBusy } from "./workday-session-service";
import type { VerificationMailboxFactory } from "./workday-verification-mail";

/**
 * Track 113: a candidate-assisted CAPTCHA session started from the
 * dashboard's CAPTCHAs tab. One session at a time per process. It waits for
 * the agent's browser (the pipeline lock), reopens or cancels the held run as
 * its kind needs, then starts a fresh automatic run with the same calls a
 * pipeline pass makes; when the site shows a CAPTCHA the run hands it to the
 * candidate (captcha-handoff.ts) and continues once it is gone. The agent
 * never solves or touches a challenge. After a CAPTCHA the candidate solved
 * after the submit click it clicks Submit at most once more, under the
 * policy's approval and only while the page still shows the filled form
 * unsent (Track 116, submitAndConfirm); otherwise the tab asks the candidate
 * to click it. A turn without the candidate's input ends after 10 minutes
 * and the application is held as before.
 * Track 114: account-step and pre-form step CAPTCHAs (iCIMS's account step, Oracle's email step, Jobvite's data-consent step) are handed over by the adapters' own steps.
 */
export const CAPTCHA_SESSION_STARTED = "CAPTCHA session started from the dashboard: the agent fills the application in its own browser and hands the CAPTCHA to you.";
export const CANDIDATE_SOLVED_PREFIX = "CAPTCHA solved by you in the dashboard";
export const CAPTCHA_WENT_AWAY_PREFIX = "The CAPTCHA went away by itself while the dashboard waited for you";
export const CAPTCHA_SESSION_ENDED_PREFIX = "CAPTCHA session ended: ";

// The same literals as pipeline-orchestrator.ts's private constants (AUTOMATIC_CLOSED, AUTOMATIC_WAIT, AUTOMATIC_STOP,
// AUTOMATIC_FAILURE, AUTO_SUBMIT_FAILURE), so the hold observation and the pass read a session's events as theirs.
const AUTOMATIC_CLOSED = "Automatic browser run found the posting closed: ";
const AUTOMATIC_WAIT = "Automatic browser run waiting: ";
const AUTOMATIC_STOP = "Automatic browser run needs you: ";
const AUTOMATIC_FAILURE = "Automatic browser run failed: ";
const AUTO_SUBMIT_FAILURE = "Automatic submission failed: ";

const POLICY_OFF = "The auto-submit policy is off, so it waits for your approval on the Applications page.";
const MANUAL_TEXT = "Manual checklist mode is on; nothing runs automatically.";

export class CaptchaSessionRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptchaSessionRefused";
  }
}

export type CaptchaSessionOutcome = {
  result: "submitted" | "possible-submission" | "held" | "stopped" | "timed-out" | "cancelled" | "refused" | "failed";
  text: string;
};

/** What the tab shows: no frames, no cookies, no field values. */
export type CaptchaSessionView = {
  id: string;
  jobId: string;
  company: string;
  title: string;
  kind: CaptchaHoldKind;
  phase: CaptchaPhase;
  message: string;
  challenge: string | null;
  afterSubmitClick: boolean;
  /** Track 116: the status line after the candidate solved a CAPTCHA shown after the submit click; null otherwise. */
  step: string | null;
  keyboard: boolean;
  idleDeadline: string | null;
  startedAt: string;
  finishedAt: string | null;
  outcome: CaptchaSessionOutcome | null;
  frameSeq: number;
};

export type CaptchaSessionOptions = {
  database: DatabaseSync;
  dataDir: string;
  candidateId?: string;
  settings?: PipelineSettings;
  /** The receipt mailbox for an after-submit hold's fresh receipt check; default from INTERNSHIP_AGENT_GMAIL_*. */
  receiptMailbox?: MailSessionFactory | null;
  openPage?: PageFactory;
  renderPdf?: PdfRenderer;
  voiceDrafter?: VoiceDrafter | null;
  pauseReviewer?: PauseReviewer | null;
  greenhouseEmbeds?: GreenhouseEmbedLookup | null;
  /** Tests only: the submit's waits (submitBrowserRun's submitWait). */
  submitWait?: { timeoutMs?: number; pollMs?: number; afterCandidateTurnMs?: number; resubmitSettleMs?: number };
  securityCodeMailbox?: VerificationMailboxFactory | null;
  applicationRecord?: ApplicationRecordWriter | null;
  env?: Record<string, string | undefined>;
  timing?: { idleMs?: number; pollMs?: number; clearedReads?: number; lockWaitMs?: number; lockPollMs?: number };
};

type SessionState = {
  id: string;
  jobId: string;
  company: string;
  title: string;
  kind: CaptchaHoldKind;
  phase: "waiting-for-lock" | "preparing" | "running" | "finished";
  controller: HandoffController | null;
  lastChallenge: string | null;
  turnEnded: "timed-out" | "cancelled" | null;
  cancelled: boolean;
  startedAt: string;
  finishedAt: string | null;
  outcome: CaptchaSessionOutcome | null;
  done: Promise<CaptchaSessionView>;
};

type Registry = { current: SessionState | null };
const REGISTRY_KEY = Symbol.for("internship-agent.captcha-session.v1");

/** Shared by the dashboard's server actions and route handlers, which run in one Node process. */
function registry(): Registry {
  const shared = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Registry };
  shared[REGISTRY_KEY] ??= { current: null };
  return shared[REGISTRY_KEY];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sentence(text: string): string {
  const trimmed = text.trim();
  return trimmed ? trimmed[0]!.toLocaleUpperCase("en-US") + trimmed.slice(1) : trimmed;
}

function liveView(state: SessionState): CaptchaSessionView {
  const controllerPhase = state.controller?.phase() ?? "running";
  const phase: CaptchaPhase = state.phase === "running" ? controllerPhase : state.phase;
  const challenge = state.controller?.challenge() ?? null;
  const widget = challenge !== null && challenge.kind !== "challenge-page";
  const message = phase === "waiting-for-lock" ? "A pipeline pass is using the agent's browser; the session starts when it finishes."
    : phase === "preparing" ? "Checking the application before the browser opens."
      : phase === "running" ? (state.kind === "account"
        ? "The agent is taking the site's account step and then filling the application in its browser. The CAPTCHA appears here when the site shows it."
        : "The agent is filling the application in its browser. The CAPTCHA appears here when the site shows it.")
        : phase === "challenge" ? `Solve the CAPTCHA below. Only your clicks reach the page; the agent waits.${widget ? " Clicks outside the CAPTCHA are not sent." : ""}`
          : phase === "watching" ? "The agent clicked Submit before the CAPTCHA appeared and is reading the site's answer; the picture stays live until it has it."
            : state.outcome?.text ?? "The session ended.";
  const resubmit = phase === "watching" ? state.controller?.resubmit() ?? null : null;
  const step = phase !== "watching" || resubmit === null ? null
    : resubmit === "deciding" ? "CAPTCHA done — checking whether the site sent the form…"
      : resubmit.by === "agent" ? "CAPTCHA done — submitting… The agent clicked the site's Submit button once and is reading the answer."
        : `Click the site's Submit button now: click '${resubmit.label ?? "Submit application"}' in the page below.`;
  const deadline = phase === "challenge" ? state.controller?.idleDeadline() ?? null : null;
  return {
    id: state.id, jobId: state.jobId, company: state.company, title: state.title, kind: state.kind, phase, message,
    challenge: challenge?.detail ?? state.lastChallenge,
    afterSubmitClick: state.controller?.afterSubmitClick() ?? false,
    step,
    keyboard: phase === "challenge" && challenge?.kind === "challenge-page",
    idleDeadline: deadline === null ? null : new Date(deadline).toISOString(),
    startedAt: state.startedAt, finishedAt: state.finishedAt, outcome: state.outcome,
    frameSeq: phase === "challenge" || phase === "watching" ? state.controller?.frame()?.seq ?? 0 : 0
  };
}

/**
 * Why the auto-submit policy would hold a filled run at the submit step, or [] when it would submit it: the checks of
 * the pipeline's submitAutomatically (pipeline-orchestrator.ts) with its exported building blocks.
 */
export function policyHoldReasons(
  database: DatabaseSync, run: BrowserRun, options: { settings: PipelineSettings; candidateId?: string; now?: Date }
): string[] {
  const { settings } = options;
  const target = settings.target ?? null;
  const policy = target ? settings.autoSubmit ?? null : null;
  if (!target || !policy) return [POLICY_OFF];
  const decision = combineTargetDecisions(postingTargetDecision(database, run.jobId, target), fitTargetDecision(database, run.jobId, policy.minFit));
  const reasons = [...(decision.outcome === "apply" ? [] : decision.reasons), ...autoSubmitBlockers(run)];
  const standing = companyStanding(database, run.jobId, { term: target });
  const cap = settings.companyCap ?? DEFAULT_COMPANY_CAP;
  if (standing && standing.applications >= cap) reasons.push(companyCapReason(standing.company, standing.applications));
  const mismatch = profileMismatchReason(database, options.candidateId ?? LOCAL_CANDIDATE_ID, run, standing);
  if (mismatch) reasons.push(mismatch);
  if (reasons.length === 0 && policy.dailyCap !== null) {
    const midnight = new Date(options.now ?? new Date());
    midnight.setHours(0, 0, 0, 0);
    if (automaticSubmissionsSince(database, midnight.toISOString()) >= policy.dailyCap) {
      reasons.push(`Today's ${policy.dailyCap} automatic submissions are used up.`);
    }
  }
  if (manualOnly()) reasons.push(MANUAL_TEXT);
  return reasons;
}

/** The pipeline's approval basis (pipeline-orchestrator.ts submitAutomatically), word for word. */
function approvalBasis(database: DatabaseSync, run: BrowserRun, settings: PipelineSettings): string[] {
  const target = settings.target!;
  const policy = settings.autoSubmit!;
  const fit = getSemanticFit(database, run.jobId);
  const ai = fit && !fit.stale && fit.assessment.version === 2
    ? `, AI fit ${fit.assessment.score} (${fit.assessment.rating.toLocaleLowerCase("en-US")}, ${fit.assessment.confidence.toLocaleLowerCase("en-US")} confidence) at or above your bar of ${policy.minFit}` : "";
  const standingClause = run.decisions.some((entry) => entry.basis?.kind === "standing_consent")
    ? ["consent and attestation statements were accepted under your standing settings (each is on the timeline);"]
    : [];
  const unverified = unverifiedRequirements(database, run.jobId);
  return [
    `${target.season} ${target.year} term, software or adjacent role, US location${ai};`,
    ...standingClause,
    ...(unverified.length ? [`pursued on the AI fit with requirements your evidence and resume do not verify (your approval of 2026-11-24): ${unverified.join("; ").slice(0, 300)};`] : []),
    run.pauses.some((pause) => pause.status === "answered")
      ? "every answer came from your saved facts and materials or from your own answers to this run's questions."
      : "every answer came from your saved facts and materials."
  ];
}

/**
 * Starts a CAPTCHA session for a held application and returns its first view; the session then runs in the
 * background. Throws CaptchaSessionRefused when one is already open, the application is not (or no longer) held by a
 * CAPTCHA, its hold cannot be solved in the dashboard, or the service has no display for the browser.
 */
export function startCaptchaSession(jobId: string, options: CaptchaSessionOptions): CaptchaSessionView {
  const shared = registry();
  if (shared.current && shared.current.phase !== "finished") {
    throw new CaptchaSessionRefused("A CAPTCHA session is already open; finish or cancel it first.");
  }
  const env = options.env ?? process.env;
  const settings = options.settings ?? pipelineSettings(env);
  const mailbox = options.receiptMailbox !== undefined ? options.receiptMailbox : gmailMailSessionFactory(env);
  const hold = captchaHoldFor(options.database, options.dataDir, jobId, { settings, receiptMailbox: mailbox !== null });
  if (!hold) throw new CaptchaSessionRefused("This application is not held by a CAPTCHA any more.");
  if (!hold.solvable) throw new CaptchaSessionRefused(hold.blocker ?? "This CAPTCHA cannot be solved in the dashboard yet.");
  if (!options.openPage && process.platform === "linux" && env.HEADLESS !== "1" && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    throw new CaptchaSessionRefused("The dashboard service has no display for the agent's browser. Reinstall it with pnpm dashboard:schedule install --origin <tailnet host> (it then runs on an Xvfb virtual screen) and restart it.");
  }
  const state: SessionState = {
    id: randomUUID(), jobId, company: hold.company, title: hold.title, kind: hold.kind, phase: "waiting-for-lock", controller: null,
    lastChallenge: hold.challenge, turnEnded: null, cancelled: false, startedAt: new Date().toISOString(), finishedAt: null, outcome: null,
    done: Promise.resolve(null as unknown as CaptchaSessionView)
  };
  shared.current = state;
  state.done = drive(state, { ...options, settings, receiptMailbox: mailbox, env }, hold.runId)
    .catch((error: unknown) => {
      finish(state, { result: "failed", text: `The session failed: ${messageOf(error).split("\n")[0]!.slice(0, 300)}` });
    })
    .then(() => liveView(state));
  return liveView(state);
}

function finish(state: SessionState, outcome: CaptchaSessionOutcome): void {
  if (state.phase === "finished") return;
  state.outcome = outcome;
  state.finishedAt = new Date().toISOString();
  state.phase = "finished";
}

type DriveOptions = CaptchaSessionOptions & { settings: PipelineSettings; receiptMailbox: MailSessionFactory | null; env: Record<string, string | undefined> };

async function drive(state: SessionState, options: DriveOptions, heldRunId: string | null): Promise<void> {
  const { database, dataDir } = options;
  const timing = options.timing ?? {};
  const lockWaitMs = timing.lockWaitMs ?? 30 * 60_000;
  const lockPollMs = timing.lockPollMs ?? 3_000;
  const log = (detail: string): void => {
    const status = getJobPosting(database, state.jobId)?.status ?? "READY_FOR_REVIEW";
    logApplicationEvent(database, { jobId: state.jobId, fromStatus: status, toStatus: status, detail: detail.slice(0, 1_000) });
  };

  // One browser at a time: wait for a pipeline pass (or a sign-in window) to finish, then hold the lock like a pass.
  let release: (() => void) | null = null;
  const lockDeadline = Date.now() + lockWaitMs;
  while (!release) {
    if (state.cancelled) {
      finish(state, { result: "cancelled", text: "Cancelled before the browser opened; nothing changed." });
      return;
    }
    if (!browserProfileBusy(dataDir)) {
      try {
        release = acquirePipelineLock(dataDir);
        break;
      } catch {
        // Taken in between: keep waiting.
      }
    }
    if (Date.now() >= lockDeadline) {
      finish(state, { result: "refused", text: "A pipeline pass kept the agent's browser busy for 30 minutes; try again later." });
      return;
    }
    await sleep(lockPollMs);
  }

  try {
    state.phase = "preparing";
    const outcome = await runSession(state, options, heldRunId, log);
    finish(state, outcome);
  } catch (error) {
    finish(state, { result: "failed", text: `The session failed: ${messageOf(error).split("\n")[0]!.slice(0, 300)}` });
  } finally {
    release();
    await state.controller?.close().catch(() => undefined);
    try {
      log(CAPTCHA_SESSION_ENDED_PREFIX + (state.outcome?.text ?? "the session ended."));
    } catch {
      // The session's own record; the hold refresh below still runs.
    }
    try {
      refreshApplicationHolds(database, dataDir);
    } catch {
      // The next pass refreshes the holds.
    }
  }
}

async function runSession(
  state: SessionState, options: DriveOptions, heldRunId: string | null, log: (detail: string) => void
): Promise<CaptchaSessionOutcome> {
  const { database, dataDir, settings } = options;
  const candidateId = options.candidateId ?? LOCAL_CANDIDATE_ID;
  const hold = captchaHoldFor(database, dataDir, state.jobId, { settings, receiptMailbox: options.receiptMailbox !== null });
  if (!hold || hold.kind !== state.kind || hold.runId !== heldRunId) return { result: "refused", text: "This application is not held by a CAPTCHA any more." };
  if (!hold.solvable) return { result: "refused", text: hold.blocker ?? "This CAPTCHA cannot be solved in the dashboard yet." };
  if (state.cancelled) return { result: "cancelled", text: "Cancelled before the browser opened; the application is held as before." };

  if (hold.kind === "after-submit") {
    const reopened = await reopenForCandidateCaptcha(database, dataDir, heldRunId!, { mailbox: options.receiptMailbox });
    if (reopened.kind === "receipt-found") return { result: "refused", text: "A receipt shows this application was already submitted; it is recorded as submitted." };
    if (reopened.kind === "refused") return { result: "refused", text: sentence(reopened.reason) };
  } else if (hold.kind === "on-form") {
    const run = getBrowserRun(database, heldRunId!);
    const evidence = readJobEvidence(dataDir, state.jobId).filter((entry) => entry.runId === heldRunId);
    const open = run?.pauses.filter((pause) => pause.status === "open") ?? [];
    if (!run || run.status !== "paused-needs-input" || run.submissionApprovedAt !== null || open.some((pause) => pause.fieldId !== CHALLENGE_FIELD_ID)
      || mayHaveSubmitted(run, evidence)) {
      return { result: "refused", text: "This application is not held by a CAPTCHA any more." };
    }
    cancelBrowserRun(run.id, database);
    setJobStatus(database, state.jobId, "APPLYING", "READY_FOR_REVIEW",
      "CAPTCHA session: the run held by a CAPTCHA was cancelled so a fresh run can start with you solving the CAPTCHA; nothing was sent.");
  }
  log(CAPTCHA_SESSION_STARTED);

  state.phase = "running";
  const timing = options.timing ?? {};
  const controller = createHandoffController({
    idleMs: timing.idleMs, pollMs: timing.pollMs, clearedReads: timing.clearedReads,
    onCleared: (detail, byCandidate) => {
      state.lastChallenge = detail;
      log(byCandidate ? `${CANDIDATE_SOLVED_PREFIX} (${detail}).` : `${CAPTCHA_WENT_AWAY_PREFIX} (${detail}).`);
    },
    // The session's end event says how the turn ended.
    onEnded: (outcome, detail) => {
      state.lastChallenge = detail;
      state.turnEnded = outcome;
    }
  });
  state.controller = controller;
  if (state.cancelled) controller.cancel();

  const turnEndedOutcome = (): CaptchaSessionOutcome | null => state.turnEnded === "timed-out"
    ? { result: "timed-out", text: "The CAPTCHA was not solved within 10 minutes of your last input; the application is held as before." }
    : state.turnEnded === "cancelled"
      ? { result: "cancelled", text: "You cancelled the session; the application is held as before." }
      : null;

  const posting = getJobPosting(database, state.jobId);
  const url = posting ? applicationUrlFor(posting.source) : null;
  if (!url) return { result: "failed", text: "The posting has no application address." };
  const accounts = settings.workdayAccounts ? resolveWorkdayAccounts(settings.workdayAccounts, dataDir) : null;
  const runtime = accounts && "runtime" in accounts ? accounts.runtime : null;
  // As the pipeline resolves it (pipeline-orchestrator.ts), so a session takes iCIMS's account step with the saved account rules.
  const icims = settings.icimsAccounts ? resolveIcimsAccounts(settings.icimsAccounts, dataDir, options.env) : null;
  const icimsRuntime = icims && "runtime" in icims ? icims.runtime : null;
  const standing = companyStanding(database, state.jobId, { term: settings.target ?? null });

  let run: BrowserRun;
  try {
    ({ run } = await startBrowserRun(state.jobId, url, {
      database, candidateId, dataDir, openPage: options.openPage, renderPdf: options.renderPdf, voiceDrafter: options.voiceDrafter,
      pauseReviewer: options.pauseReviewer, greenhouseEmbeds: options.greenhouseEmbeds, automatic: true, workdayAccounts: runtime,
      companyProfile: standing?.profile ?? null, icimsAccounts: icimsRuntime, challengeHandoff: controller
    }));
  } catch (error) {
    // As advancePipeline records a failed automatic start (pipeline-orchestrator.ts).
    const reason = messageOf(error);
    const closed = error instanceof PostingClosed;
    const waiting = error instanceof WorkdayAccountHeld || error instanceof IcimsAccountHeld || error instanceof SiteUnavailable;
    const detail = closed
      ? (AUTOMATIC_CLOSED + reason.replace(/\s+/g, " ").trim() + ' It is skipped as "Posting closed" and not retried.').slice(0, 600)
      : (waiting ? AUTOMATIC_WAIT : error instanceof AutomaticRunStopped ? AUTOMATIC_STOP : AUTOMATIC_FAILURE) + reason.replace(/\s+/g, " ").trim().slice(0, 500);
    const status = getJobPosting(database, state.jobId)?.status;
    if (status === "APPLYING" && listBrowserRuns(database, state.jobId).every((entry) => entry.status === "cancelled")) {
      setJobStatus(database, state.jobId, "APPLYING", "READY_FOR_REVIEW", detail);
    } else {
      log(detail);
    }
    if (closed) saveDiscoverySkip(database, { jobId: state.jobId, reason: QUICK_SKIP_REASONS.closed, preferenceNote: null });
    return turnEndedOutcome() ?? { result: "stopped", text: `The run stopped: ${reason.replace(/\s+/g, " ").trim().slice(0, 400)}` };
  }

  if (run.status === "paused-needs-input") {
    const ended = turnEndedOutcome();
    if (ended) return ended;
    const open = run.pauses.filter((pause) => pause.status === "open");
    if (open.length > 0 && open.every((pause) => pause.fieldId === CHALLENGE_FIELD_ID)) {
      return { result: "held", text: `The new run is held by the CAPTCHA again (${state.lastChallenge ?? "a CAPTCHA"}).` };
    }
    return { result: "held", text: `The new run waits for your answers to ${open.length} question(s) in the Answer inbox.` };
  }
  if (run.status !== "awaiting-approval") return turnEndedOutcome() ?? { result: "failed", text: `The new run ended ${run.status}.` };

  const reasons = policyHoldReasons(database, run, { settings, candidateId });
  if (reasons.length > 0) return { result: "held", text: "The run is filled and waits at the submit step: " + reasons.join(" ") };
  approveRunSubmissionAutomatically(run.id, approvalBasis(database, run, settings), { database });
  try {
    await submitBrowserRun(run.id, {
      database, dataDir, openPage: options.openPage, renderPdf: options.renderPdf, workdayAccounts: runtime,
      companyProfile: standing?.profile ?? null, submitWait: options.submitWait, securityCodeMailbox: options.securityCodeMailbox,
      applicationRecord: options.applicationRecord, policyApproval: true, challengeHandoff: controller, icimsAccounts: icimsRuntime
    });
    await controller.endWatching();
    return { result: "submitted", text: "Submitted; the site confirmed it." };
  } catch (error) {
    await controller.endWatching();
    const reason = messageOf(error).replace(/\s+/g, " ");
    const status = getJobPosting(database, state.jobId)?.status ?? "APPLYING";
    if (error instanceof SubmissionUnverified) {
      logApplicationEvent(database, { jobId: state.jobId, fromStatus: status, toStatus: status, detail: (POSSIBLE_SUBMISSION_NOTE + reason).slice(0, 600) });
      return { result: "possible-submission", text: "The site's answer was not recognized, so it is held as a possible submission until a receipt check finds the employer's email; it is never sent again." };
    }
    logApplicationEvent(database, { jobId: state.jobId, fromStatus: status, toStatus: status, detail: (AUTO_SUBMIT_FAILURE + reason).slice(0, 600) });
    const ended = turnEndedOutcome();
    if (ended) return ended;
    // Track 116: the unchanged form after the candidate's solve shows nothing was sent; the tab lists it again.
    const failed = getBrowserRun(database, run.id);
    const timeline = listApplicationEvents(database, state.jobId);
    if (failed?.status === "failed" && challengeNotSent(failed, readJobEvidence(dataDir, state.jobId).filter((entry) => entry.runId === failed.id), timeline)) {
      return { result: "held", text: "The site did not take the form after the CAPTCHA, so nothing was sent; the application is listed here again so you can try once more." };
    }
    return error instanceof SubmissionHeld
      ? { result: "held", text: reason.trim().slice(0, 500) }
      : { result: "failed", text: `The submit failed: ${reason.trim().slice(0, 400)}` };
  }
}

/** The open (or last finished) session's view, or null when none was started in this process. */
export function currentCaptchaSession(): CaptchaSessionView | null {
  const state = registry().current;
  return state ? liveView(state) : null;
}

/** Cancels the active session with this id; false when it is not the active one. */
export function cancelCaptchaSession(id: string): boolean {
  const state = registry().current;
  if (!state || state.id !== id || state.phase === "finished") return false;
  state.cancelled = true;
  state.controller?.cancel();
  return true;
}

function liveController(id: string): HandoffController | null {
  const state = registry().current;
  if (!state || state.id !== id || state.phase !== "running" || !state.controller) return null;
  const phase = state.controller.phase();
  return phase === "challenge" || phase === "watching" ? state.controller : null;
}

/** Relays the candidate's input to the active session's page; null when the id is not the active session or the agent has the page. */
export async function relayCaptchaInput(id: string, events: CaptchaInput[]): Promise<CaptchaInputResult | null> {
  const controller = liveController(id);
  return controller ? controller.relay(events) : null;
}

/** The active session's newest frame after `after`, waiting up to waitMs (at most 2 s); null when none. */
export async function captchaSessionFrame(id: string, after: number, waitMs: number): Promise<CaptchaFrame | null> {
  const controller = liveController(id);
  return controller ? controller.waitForFrame(after, Math.min(Math.max(waitMs, 0), 2_000)) : null;
}

/** Tests: resolves with the session's final view. */
export async function waitForCaptchaSession(id: string): Promise<CaptchaSessionView> {
  const state = registry().current;
  if (!state || state.id !== id) throw new Error("No such CAPTCHA session.");
  return state.done;
}

/** Tests: forgets the session (a finished one; an open one keeps running unseen). */
export function resetCaptchaSessionForTests(): void {
  registry().current = null;
}
