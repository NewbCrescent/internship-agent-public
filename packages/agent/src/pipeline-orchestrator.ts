import type { ModelProvider } from "./model/provider";
import { automaticallyAnalyzeFit } from "./model/semantic-fit";
import type { DatabaseSync } from "node:sqlite";

import {
  getApplicationHold,
  getBrowserSession,
  getCandidate,
  getCurrentPackage,
  getDatabase,
  getDiscoverySkip,
  getJobMatch,
  getSemanticFit,
  getJobPosting,
  getRequirementLabelHold,
  listApplicationEvents,
  listBrowserRuns,
  listJobSummaries,
  LOCAL_CANDIDATE_ID,
  listApplicationEventsSince,
  logApplicationEvent,
  saveDiscoverySkip,
  setJobStatus
} from "@internship-agent/db";

import { prepareApplication } from "./application-orchestrator";
import {
  applicationClaims, describeApplicationKey, DUPLICATE_SKIP_PREFIX, duplicateApplication, duplicateApplicationNote, noteApplicationClaim,
  recordDuplicateClose, type ApplicationClaim, type ApplicationClaims
} from "./application-identity";
import { NOT_PURSUED_ON_FIT_PREFIX, unverifiedRequirements, type PursuedOnFit } from "./fit-pursuit";
import { FIT_ATTEMPTS_PER_PASS, fitAttemptNeed, fitAttemptOrder } from "./fit-refresh";
import { relabelHeldPostings } from "./requirement-relabel";
import { getMatchReport, evaluateAndPersistMatch } from "./match-orchestrator";
import { applicationUrlFor, approveRunSubmissionAutomatically, AutomaticRunStopped, cancelBrowserRun, continueBrowserRun, IcimsAccountHeld, PostingClosed, SiteUnavailable, startBrowserRun, submitBrowserRun,
  WorkdayAccountHeld, WorkdaySignInRequired, type PageFactory, type PdfRenderer } from "./browser-orchestrator";
import { resolveWorkdayAccounts, workdayAccountGateOpenedAt, workdayAccountSettings, workdayAccountWait, type WorkdayAccountSettings } from "./workday-account-service";
import { icimsAccountSettings, icimsAccountWait, resolveIcimsAccounts, type IcimsAccountSettings } from "./icims-account-service";
import { signInStopHost, signInWaitHosts, signInWaitNote, type SignInWait } from "./sign-in-holds";
import { fitTargetDecision, postingTargetDecision, targetTerm } from "./application-target";
import { companyStanding } from "./company-policy";
import { ANSWERED_CONTINUE_FAILURE, answeredHeldRuns, continuedAutoSubmitSweep, profileMismatchReason } from "./continued-auto-submit";
import type { VoiceDrafter } from "./voice-drafting";
import type { VerificationMailboxFactory } from "./workday-verification-mail";
import { AUTO_SUBMIT_EVENT, autoSubmitBlockers, autoSubmitSettings, combineTargetDecisions, isSteppedRun, manualOnly, parseWorkdayUrl,
  signInSiteKey, workdaySiteKey, type AutoSubmitSettings, type BrowserRun, type TargetDecision, type TargetTerm } from "@internship-agent/domain";
import { COMPANY_CAP_PREFIX, companyCapSetting, companyStartBlock, companySubmitCapReason, DEFAULT_COMPANY_CAP, POSSIBLE_SUBMISSION_NOTE, QUICK_SKIP_REASONS, standingConsentSettings } from "@internship-agent/domain";
import { icimsHostOf, resolveDataDir, SubmissionHeld, SubmissionUnverified } from "@internship-agent/browser";
import { reviewPursuit } from "@internship-agent/matching";

export type PipelineSettings = {
  /** Qualified postings at or above this fit score are prepared. */
  minFit: number;
  /** Whether verified packages start browser runs without a package approval. */
  autoApply: boolean;
  /** Pursue only postings the target does not skip (INTERNSHIP_AGENT_TARGET_TERM). */
  target?: TargetTerm | null;
  /** Submit clean "apply" runs without the candidate (INTERNSHIP_AGENT_AUTO_SUBMIT=1; needs a target). */
  autoSubmit?: AutoSubmitSettings | null;
  /** Create and sign in to Workday accounts with this email (INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL; needs auto-apply). */
  workdayAccounts?: WorkdayAccountSettings | null;
  /** Create and sign in to iCIMS accounts (INTERNSHIP_AGENT_ICIMS_ACCOUNTS=1 with the account email; needs auto-apply). */
  icimsAccounts?: IcimsAccountSettings | null;
  /** Most automatic applications per company per target term (INTERNSHIP_AGENT_COMPANY_CAP, default 2): runs the pipeline started that were submitted, are submitting, were approved, or may have been sent; unsent runs use no slot, and a company may have at most its open slots plus COMPANY_EXTRA_RUNS of them (Track 217). */
  companyCap?: number;
};

/** Logged once when the target rules a posting out, so it is not reported on every pass. */
const TARGET_SKIP = "Not pursued for your target: ";
const AUTO_SUBMIT_FAILURE = "Automatic submission failed: ";

/** A stop only the candidate can resolve (sign-in, no form): recorded once, never retried. */
const AUTOMATIC_STOP = "Automatic browser run needs you: ";
/** A posting the site shows closed: skipped as "Posting closed", never retried. */
const AUTOMATIC_CLOSED = "Automatic browser run found the posting closed: ";
/** An unexpected failure (a bug, a network error): recorded and retried on the next pass. */
const AUTOMATIC_FAILURE = "Automatic browser run failed: ";
/** An account step held for the candidate or a later pass: retried when the hold allows. */
const AUTOMATIC_WAIT = "Automatic browser run waiting: ";
/** Logged by retryAutomaticRun (automatic-retry.ts) when a held run is retried after a fix; stops logged before it no longer block. */
export const AUTOMATIC_RETRY_PREFIX = "Automatic run retried after a fix: ";
/** Logged by reopenUnsubmittedRun (automatic-retry.ts): a failed submit the site is known not to have completed. */
export const REOPENED_UNSUBMITTED_PREFIX = AUTOMATIC_RETRY_PREFIX + "reopened as not submitted (";
/** Logged by reopenOnCandidateVerdict (automatic-retry.ts, Track 66): a possible submission the candidate says was not submitted, after a fresh receipt check found no receipt. Stops logged before it no longer block. */
export const CANDIDATE_VERDICT_REOPEN_PREFIX = "Reopened on the candidate's verdict that it was not submitted: ";

/**
 * The last sentence of an automatic approval's basis: where the run's answers came from. (Track 160) A run with an
 * answer span answering derived says so, and that each derived answer and its sources are on the timeline; a derived
 * answer is never counted as the candidate's own answer. Shared by the pipeline and the CAPTCHA session.
 */
export function answerSourceSentence(run: Pick<BrowserRun, "decisions" | "pauses">): string {
  if (run.decisions.some((decision) => decision.basis?.kind === "derived")) {
    return "every answer came from your saved facts and materials, from your own answers to this run's questions, or was derived from your saved information (each derived answer and its sources are on the timeline).";
  }
  return run.pauses.some((pause) => pause.status === "answered" && pause.span?.outcome !== "derived")
    ? "every answer came from your saved facts and materials or from your own answers to this run's questions."
    : "every answer came from your saved facts and materials.";
}

/**
 * Automatic approvals logged at or after `sinceIso` that use the daily
 * auto-submit cap. Each approval belongs to the job's latest run created at
 * or before it. It is released only when that run is known not to have
 * reached the site: the approval was withdrawn (the run went back to the
 * candidate after field errors, a challenge, or a missing security code), or
 * the failed submit was reopened as not submitted before the job's next run
 * began. Anything else counts, conservatively: a submitted, submitting, or
 * failed run, an approval still standing, or an approval with no run found.
 */
export function automaticSubmissionsSince(database: DatabaseSync, sinceIso: string): number {
  let used = 0;
  for (const approval of listApplicationEventsSince(database, AUTO_SUBMIT_EVENT, sinceIso)) {
    const runs = listBrowserRuns(database, approval.jobId);
    const run = runs.filter((entry) => entry.createdAt <= approval.createdAt)
      .reduce<BrowserRun | null>((latest, entry) => (!latest || entry.createdAt > latest.createdAt ? entry : latest), null);
    if (!run || !approvalReleased(database, run, approval.createdAt, runs)) used += 1;
  }
  return used;
}

function approvalReleased(database: DatabaseSync, run: BrowserRun, approvedAt: string, runs: BrowserRun[]): boolean {
  if (run.status === "submitted" || run.status === "submitting") return false;
  // Every path that clears the approval sent nothing (submitBrowserRun withdraws it only then).
  if (run.submissionApprovedAt === null) return true;
  if (run.status !== "cancelled") return false;
  // The reopen cancels this run; any later run on the job starts only after it.
  const next = runs.filter((entry) => entry.createdAt > run.createdAt).map((entry) => entry.createdAt).sort()[0];
  return listApplicationEvents(database, run.jobId).some((event) =>
    event.detail?.startsWith(REOPENED_UNSUBMITTED_PREFIX) && event.createdAt >= approvedAt && (next === undefined || event.createdAt <= next));
}

/** Whether an automatic stop was logged after the job's latest retry (events oldest first). */
export function stoppedSinceRetry(events: ReadonlyArray<{ detail: string | null }>): boolean {
  let stopped = false;
  for (const event of events) {
    if (event.detail?.startsWith(AUTOMATIC_RETRY_PREFIX) || event.detail?.startsWith(CANDIDATE_VERDICT_REOPEN_PREFIX)) stopped = false;
    else if (event.detail?.startsWith(AUTOMATIC_STOP)) stopped = true;
  }
  return stopped;
}

/** The prefix every automatic-run outcome event starts with (stop, closed, failure, wait). */
const AUTOMATIC_RUN_EVENT = "Automatic browser run ";
/** Logged on a ready package the start step passes over, once per reason change (Track 112). */
export const NOT_STARTED_PREFIX = "Not started automatically: ";

/**
 * The reason the job's newest start-relevant event gives (events oldest first): a status change, a target skip, a
 * company cap, an automatic-run outcome, a retry or verdict reopen, or a not-started note; the "Not started
 * automatically: " and "Automatic browser run waiting: " prefixes are removed, so a wait the run itself logged and the
 * same wait noted later read alike. Null when there is none.
 */
export function latestStartReason(events: ReadonlyArray<{ fromStatus: string | null; toStatus: string; detail: string | null }>): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const { fromStatus, toStatus, detail } = events[index]!;
    const text = detail ?? "";
    if (text.startsWith(NOT_STARTED_PREFIX)) return text.slice(NOT_STARTED_PREFIX.length);
    if (text.startsWith(AUTOMATIC_WAIT)) return text.slice(AUTOMATIC_WAIT.length);
    if (fromStatus !== toStatus || text.startsWith(TARGET_SKIP) || text.startsWith(COMPANY_CAP_PREFIX) || text.startsWith(AUTOMATIC_RUN_EVENT)
      || text.startsWith(AUTOMATIC_RETRY_PREFIX) || text.startsWith(CANDIDATE_VERDICT_REOPEN_PREFIX)) return text;
  }
  return null;
}

const startReasonOf = (detail: string) => (detail.startsWith(NOT_STARTED_PREFIX) ? detail.slice(NOT_STARTED_PREFIX.length) : detail);

/**
 * Ready Workday jobs a quiet watcher tick should start a pass for (Track 108): status READY_FOR_REVIEW, not skipped or
 * label-held, a verified unblocked package, no run other than cancelled ones, no automatic stop since the latest retry,
 * no active candidate-owned job hold, a Workday application link, and a latest automatic-run event that is a Workday
 * account wait ("Automatic browser run waiting: Workday <host>: …") for that host, whose account gate is open again
 * (workdayAccountGateOpenedAt) and opened after that wait (an unconfirmed reset opens as it is held, before its wait is
 * logged) and after `since`, the last pass's start. Empty when auto-apply, the account opt-in, or manual mode say no.
 */
export function reopenedWorkdayWaits(
  database: DatabaseSync,
  options: { settings: PipelineSettings; dataDir?: string; since: string | null; now?: Date; candidateId?: string }
): string[] {
  if (!options.settings.autoApply || manualOnly() || !options.settings.workdayAccounts) return [];
  const accounts = resolveWorkdayAccounts(options.settings.workdayAccounts, options.dataDir);
  if ("disabled" in accounts) return [];
  const now = options.now ?? new Date();
  const email = getCandidate(database, options.candidateId ?? LOCAL_CANDIDATE_ID)?.email;
  const reopened: string[] = [];
  for (const job of listJobSummaries(database)) {
    if (job.status !== "READY_FOR_REVIEW" || getDiscoverySkip(database, job.id) || getRequirementLabelHold(database, job.id)) continue;
    const current = getCurrentPackage(database, job.id);
    if (!current?.verification || current.verification.blocked) continue;
    if (listBrowserRuns(database, job.id).some((run) => run.status !== "cancelled")) continue;
    const events = listApplicationEvents(database, job.id);
    if (stoppedSinceRetry(events)) continue;
    const hold = getApplicationHold(database, job.id, null);
    if (hold?.active && hold.owner === "candidate") continue;
    const posting = getJobPosting(database, job.id);
    const url = posting ? applicationUrlFor(posting.source) : null;
    const workday = url ? parseWorkdayUrl(url) : null;
    if (!workday) continue;
    const last = [...events].reverse().find((event) => event.detail?.startsWith(AUTOMATIC_RUN_EVENT));
    if (!last?.detail?.startsWith(`${AUTOMATIC_WAIT}Workday ${workday.host}:`)) continue;
    const opened = workdayAccountGateOpenedAt(accounts, workday.host, email, now);
    if (!opened) continue;
    const at = Date.parse(opened.at);
    if (at > now.getTime()) continue;
    if (opened.kind !== "reset-unconfirmed" && at <= Date.parse(last.createdAt)) continue;
    if (options.since && at <= Date.parse(options.since)) continue;
    reopened.push(job.id);
  }
  return reopened;
}

/** "Automatic browser run waiting: iCIMS <host>: …", logged when an iCIMS account step held its host. */
const ICIMS_WAIT = /^Automatic browser run waiting: iCIMS ([a-z0-9-]+(?:\.[a-z0-9-]+)*\.icims\.com):/i;

/**
 * The iCIMS host the job's newest iCIMS wait named (events oldest first), or null: a posting on the employer's own
 * careers site whose Apply leads to iCIMS is held with that host, so a held host opens no browser for it either.
 */
export function lastIcimsWaitHost(events: ReadonlyArray<{ detail: string | null }>): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const match = ICIMS_WAIT.exec(events[index]!.detail ?? "");
    if (match) return icimsHostOf(`https://${match[1]}/`);
  }
  return null;
}

export function pipelineSettings(env: Record<string, string | undefined> = process.env): PipelineSettings {
  const raw = env.INTERNSHIP_AGENT_PREPARE_MIN_FIT?.trim();
  const minFit = raw && /^\d+$/.test(raw) ? Math.min(100, Number.parseInt(raw, 10)) : 0;
  const settings: PipelineSettings = { minFit, autoApply: env.INTERNSHIP_AGENT_AUTO_APPLY?.trim() === "1" };
  const target = targetTerm(env);
  const autoSubmit = autoSubmitSettings(env);
  if (target) settings.target = target;
  if (target && autoSubmit) settings.autoSubmit = autoSubmit;
  const accounts = workdayAccountSettings(env);
  if (accounts) settings.workdayAccounts = accounts;
  const icims = icimsAccountSettings(env);
  if (icims) settings.icimsAccounts = icims;
  const cap = companyCapSetting(env);
  if (cap !== null) settings.companyCap = cap;
  return settings;
}

export type PipelineReport = {
  /** Postings ingested earlier but never analyzed (for example, an interrupted run). */
  analyzed: string[];
  prepared: Array<{
    jobId: string;
    status: string;
    /** Set when a needs-review posting was pursued on its AI fit. */
    pursuedOnFit?: PursuedOnFit;
  }>;
  started: Array<{ jobId: string; runStatus: string }>;
  /** Held runs whose every question was answered, continued to the submit step or the next pause (Track 78). */
  continued?: Array<{ jobId: string; runStatus: string }>;
  stopped: Array<{ jobId: string; reason: string }>;
  /**
   * Workday applications held without opening a browser until the candidate
   * signs in to that site, or held by an account step (`detail` says why);
   * answered held Workday runs held the same way before or during their continue (Track 93);
   * iCIMS applications held by their account step (siteKey `icims:<host>`);
   * postings at a host whose apply page showed only sign-in choices, until the candidate signs in there (siteKey `signin:<host>`, Track 155).
   */
  waiting: Array<{ jobId: string; siteKey: string; reason: "workday-sign-in" | "workday-account" | "icims-account" | "site-unavailable" | "sign-in"; detail?: string }>;
  /**
   * Submitted by the auto-submit policy with the confirmation the site showed, or (added by the pass, Track 85)
   * confirmed by the employer's receipt email.
   */
  submitted: Array<{ jobId: string; confirmation: string }>;
  /**
   * Policy submits held as a possible submission (`SubmissionUnverified`) until a receipt check finds the employer's
   * receipt (Track 85). They are not errors and are never submitted again automatically.
   */
  possibleSubmissions?: Array<{ jobId: string; runId: string; reason: string }>;
  /** Filled runs left at the submit step for the candidate, and why, including runs the auto-submit sweep did not take (Track 176). */
  held: Array<{ jobId: string; reasons: string[] }>;
  /** Postings the target or a company cap ruled out on this pass (each is reported once). */
  skipped: Array<{ jobId: string; reasons: string[] }>;
  /** Ready packages the start step passed over whose reason changed this pass (Track 112); each was noted on its timeline. */
  notStarted?: Array<{ jobId: string; reason: string }>;
  /** Eligible needs-review postings left in analysis whose reason changed this pass (Track 190); each was noted on its timeline. */
  notPursued?: Array<{ jobId: string; reason: string }>;
  errors: string[];
};

export type ReadyGate =
  | { kind: "start"; url: string; withFit: TargetDecision | null; standing: ReturnType<typeof companyStanding>; workday: ReturnType<typeof parseWorkdayUrl>; icimsHost: string | null }
  /** Not the start step's to explain: not ready, skipped by the candidate, a live run, or an automatic stop since the latest retry (their own events say why). */
  | { kind: "quiet"; reason: string }
  | { kind: "target"; decision: TargetDecision }
  | { kind: "cap"; reason: string }
  | { kind: "wait"; wait: { siteKey: string; reason: "workday-sign-in" | "workday-account" | "icims-account" | "sign-in"; detail?: string }; note: string }
  | { kind: "hold"; note: string; error?: string }
  /** Track 167: another record of the same ATS application was submitted, may have been submitted, or is running. */
  | { kind: "duplicate"; claim: ApplicationClaim; note: string };

export type ReadyGateContext = {
  candidateId: string;
  target: TargetTerm | null;
  fitFloor: number;
  cap: number;
  retryStopped: boolean;
  /** resolveWorkdayAccounts(...) or null without the Workday account opt-in. */
  workdayAccounts: ReturnType<typeof resolveWorkdayAccounts> | null;
  /** resolveIcimsAccounts(...) or null without the iCIMS account opt-in. */
  icimsAccounts: ReturnType<typeof resolveIcimsAccounts> | null;
  acceptDataConsent: boolean;
  signAttestations: boolean;
  /** Hosts whose apply page showed only sign-in choices and that the candidate has not signed in to since (signInWaitHosts, Track 155). */
  signInWaits: ReadonlyMap<string, SignInWait>;
  /** The workspace directory (saved evidence) the application identity reads (Track 167). */
  dataDir: string;
  /** applicationClaims(...): the application keys other records submitted, may have submitted, or are running (Track 167). */
  claims: ApplicationClaims;
};

/** A posting address's lower-cased host name, or "" when it does not parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Why an eligible needs-review posting (reviewPursuit allows it; no package and no run) is not prepared on its AI fit, or
 * null when it is (candidate approval, 2026-11-24; Track 190). The target may say apply or review, never skip: a review
 * posting is prepared and run like a qualified one and held at the submit step, since auto-submit still needs apply. The
 * AI fit must be current and judgeFit at the auto-submit bar must say apply; the minimum fit applies as for qualified postings.
 */
export function onFitLeaveReason(
  database: DatabaseSync,
  jobId: string,
  context: { target: TargetTerm; fitFloor: number; minFit: number }
): string | null {
  const decision = postingTargetDecision(database, jobId, context.target);
  if (decision.outcome === "skip") return ("the target rules it out: " + decision.reasons.join(" ")).trim();
  const fit = getSemanticFit(database, jobId);
  if (!fit || fit.stale) return "it has no current AI fit yet; the fit step gives it one.";
  const fitDecision = fitTargetDecision(database, jobId, context.fitFloor);
  if (fitDecision.outcome !== "apply") {
    return (`its AI fit does not meet your auto-submit bar of ${context.fitFloor}: ` + fitDecision.reasons.join(" ")).trim();
  }
  if (fit.assessment.score < context.minFit) return `its AI fit ${fit.assessment.score} is below your minimum fit of ${context.minFit}.`;
  return null;
}

/**
 * What the start step does with one READY_FOR_REVIEW job (Track 112): start it, or why not. The order of the checks is
 * the start loop's: candidate skip, label hold, verified package, target and AI fit, needs-review AI fit, live run,
 * automatic stop since the latest retry, AI labels, application link, another record of the same ATS application
 * submitted, possibly submitted, or running (Track 167), company cap and the company's limit on unsent automatic runs (Track 217), a sign-in-choices host wait (Track 155),
 * Workday sign-in or account wait, iCIMS account wait. Reads only; the loop and pnpm pipeline:ready act on the result.
 */
export function readyStartGate(database: DatabaseSync, job: { id: string; status: string }, context: ReadyGateContext): ReadyGate {
  if (job.status !== "READY_FOR_REVIEW") return { kind: "quiet", reason: "not ready to apply" };
  const skip = getDiscoverySkip(database, job.id);
  if (skip) return { kind: "quiet", reason: `skipped by you (${skip.reason})` };
  if (getRequirementLabelHold(database, job.id)) {
    return { kind: "hold", note: NOT_STARTED_PREFIX + "its requirement labels are held for another AI labelling attempt." };
  }
  const current = getCurrentPackage(database, job.id);
  if (!current?.verification) return { kind: "hold", note: NOT_STARTED_PREFIX + "its package is not verified." };
  if (current.verification.blocked) return { kind: "hold", note: NOT_STARTED_PREFIX + "verification blocked its package." };
  const decision = context.target ? postingTargetDecision(database, job.id, context.target) : null;
  const fitDecision = decision ? fitTargetDecision(database, job.id, context.fitFloor) : null;
  const withFit = decision && fitDecision ? combineTargetDecisions(decision, fitDecision) : null;
  if (withFit?.outcome === "skip") return { kind: "target", decision: withFit };
  // A needs-review posting runs only while a target is set and its current AI fit still says apply (candidate approval,
  // 2026-11-24); a target "review" runs like a qualified posting and is held at the submit step (Track 190).
  if (getJobMatch(database, job.id)?.verdict === "NEEDS_REVIEW" && fitDecision?.outcome !== "apply") {
    const now = fitDecision
      ? (fitDecision.reasons.length ? `now ${fitDecision.outcome}: ${fitDecision.reasons.join(" ")}` : `now ${fitDecision.outcome}`)
      : "no target term is set";
    return { kind: "hold", note: (NOT_STARTED_PREFIX + "a needs-review posting starts only while its current AI fit meets your auto-submit bar; " + now).trim() };
  }
  // Runs cancelled (for example by a resume refresh) do not block a new
  // automatic run; any other run, including a failed submit, does.
  const live = listBrowserRuns(database, job.id).find((run) => run.status !== "cancelled");
  if (live) return { kind: "quiet", reason: `has a live run (${live.status})` };
  // One automatic attempt per package; after a stop the candidate takes over (a retry after a fix clears earlier stops).
  if (!context.retryStopped && stoppedSinceRetry(listApplicationEvents(database, job.id))) {
    return { kind: "quiet", reason: "an automatic stop needs you (pnpm pipeline:retry retries it after a fix)" };
  }
  const posting = getJobPosting(database, job.id);
  // Automatic runs (and so auto-submit) act only on AI requirement labels.
  if (posting && posting.requirements.some((requirement) => requirement.extraction !== "MODEL")) {
    return {
      kind: "hold",
      note: NOT_STARTED_PREFIX + "its requirement labels came from rules, not the AI.",
      error: `Automatic run not started for ${posting.companyName} — ${posting.title}: its requirement labels came from rules, not the AI.`
    };
  }
  const url = posting ? applicationUrlFor(posting.source) : null;
  if (!url) return { kind: "hold", note: NOT_STARTED_PREFIX + "no application link is stored for it." };
  // Track 167: one application per ATS application, whatever the record's address or company name.
  const duplicate = duplicateApplication(database, context.dataDir, posting!, context.claims);
  if (duplicate) return { kind: "duplicate", claim: duplicate, note: duplicateApplicationNote(duplicate) };
  const standing = companyStanding(database, job.id, { term: context.target });
  // Track 217: the cap counts sent or possibly sent applications; runs waiting on the candidate only count toward the unsent-run limit.
  const block = standing ? companyStartBlock(standing, context.cap) : null;
  if (block?.kind === "cap") return { kind: "cap", reason: block.reason };
  if (block) return { kind: "hold", note: NOT_STARTED_PREFIX + block.reason };
  // Track 155: another posting at this host showed only sign-in choices and the candidate has not signed in there since,
  // so this one waits for the same sign-in instead of spending a run.
  const signIn = context.signInWaits.get(hostOf(url));
  if (signIn) return { kind: "wait", wait: { siteKey: signIn.siteKey, reason: "sign-in" }, note: NOT_STARTED_PREFIX + signInWaitNote(signIn.host) };
  // Workday applications need the candidate's own sign-in for that site;
  // until it is connected no window opens for them.
  const workday = parseWorkdayUrl(url);
  if (workday && getBrowserSession(database, workdaySiteKey(workday))?.status !== "connected") {
    if (!context.workdayAccounts) {
      return {
        kind: "wait",
        wait: { siteKey: workdaySiteKey(workday), reason: "workday-sign-in" },
        note: NOT_STARTED_PREFIX + `Workday ${workday.host}: waiting for you to sign in to this site (the agent has no Workday account settings).`
      };
    }
    // With the account opt-in the agent signs in itself, unless this host is held.
    const held = workdayAccountWait(context.workdayAccounts, workday.host, getCandidate(database, context.candidateId)?.email);
    if (held) return { kind: "wait", wait: { siteKey: workdaySiteKey(workday), reason: "workday-account", detail: held }, note: NOT_STARTED_PREFIX + held };
  }
  // With the iCIMS account opt-in, a held iCIMS host waits without opening a browser.
  const icimsHost = icimsHostOf(url) ?? lastIcimsWaitHost(listApplicationEvents(database, job.id));
  if (icimsHost && context.icimsAccounts) {
    const held = icimsAccountWait(context.icimsAccounts, icimsHost, getCandidate(database, context.candidateId)?.email, new Date(),
      context.acceptDataConsent, context.signAttestations);
    if (held) return { kind: "wait", wait: { siteKey: `icims:${icimsHost}`, reason: "icims-account", detail: held }, note: NOT_STARTED_PREFIX + held };
  }
  return { kind: "start", url, withFit, standing, workday, icimsHost };
}

/** READY_FOR_REVIEW jobs, higher current AI fit first (a stable sort keeps import order on ties; no fit sorts last). */
function readyInFitOrder(database: DatabaseSync) {
  // Postings at one company compete for its cap: the higher current AI fit runs first (a stable sort keeps import order on ties).
  const fitScore = new Map<string, number>();
  const ready = listJobSummaries(database).filter((job) => job.status === "READY_FOR_REVIEW");
  for (const job of ready) {
    const fit = getSemanticFit(database, job.id);
    fitScore.set(job.id, fit && !fit.stale ? fit.assessment.score : -1);
  }
  ready.sort((a, b) => (fitScore.get(b.id) ?? -1) - (fitScore.get(a.id) ?? -1));
  return ready;
}

export type ReadyExplanation = {
  /** Why no browser run starts at all, or null. */
  off: string | null;
  entries: Array<{ jobId: string; companyName: string; title: string; kind: ReadyGate["kind"]; reason: string }>;
};

/**
 * Read-only (pnpm pipeline:ready, Track 112): every READY_FOR_REVIEW job in the start step's order with what the next
 * pass's start step would do with it. Writes nothing; the company cap is recounted as runs start, so "would start" is
 * an upper bound per company.
 */
export function explainReadyPackages(
  database: DatabaseSync,
  options: { settings: PipelineSettings; dataDir?: string; candidateId?: string; retryStopped?: boolean }
): ReadyExplanation {
  const { settings } = options;
  const off = manualOnly()
    ? "Manual checklist mode is on, so no browser run starts."
    : !settings.autoApply ? "Auto-apply is off (INTERNSHIP_AGENT_AUTO_APPLY=1 turns it on), so no browser run starts." : null;
  const target = settings.target ?? null;
  const autoSubmit = target ? settings.autoSubmit ?? null : null;
  const standingSettings = standingConsentSettings();
  const workspaceDir = resolveDataDir(options.dataDir);
  const context: ReadyGateContext = {
    candidateId: options.candidateId ?? LOCAL_CANDIDATE_ID,
    target,
    fitFloor: autoSubmit?.minFit ?? 80,
    cap: settings.companyCap ?? DEFAULT_COMPANY_CAP,
    retryStopped: options.retryStopped ?? false,
    workdayAccounts: settings.workdayAccounts ? resolveWorkdayAccounts(settings.workdayAccounts, options.dataDir) : null,
    icimsAccounts: settings.icimsAccounts ? resolveIcimsAccounts(settings.icimsAccounts, options.dataDir) : null,
    acceptDataConsent: standingSettings.acceptDataConsent,
    signAttestations: standingSettings.signAttestations,
    signInWaits: signInWaitHosts(database),
    dataDir: workspaceDir,
    claims: applicationClaims(database, workspaceDir)
  };
  const entries: ReadyExplanation["entries"] = [];
  for (const job of readyInFitOrder(database)) {
    const gate = readyStartGate(database, job, context);
    const reason = gate.kind === "start" ? "would start"
      : gate.kind === "quiet" ? gate.reason
        : gate.kind === "target" ? TARGET_SKIP + gate.decision.reasons.join(" ")
          : gate.kind === "cap" ? gate.reason
            : gate.kind === "duplicate" ? "would close as a duplicate of job " + gate.claim.jobId.slice(0, 8) + ": " + gate.note
              : startReasonOf(gate.note);
    entries.push({ jobId: job.id, companyName: job.companyName, title: job.title, kind: gate.kind, reason });
  }
  return { off, entries };
}

/** The lines pnpm pipeline:ready prints for an explanation (Track 112). */
export function readyReportLines(explanation: ReadyExplanation): string[] {
  const count = (kind: ReadyGate["kind"]) => explanation.entries.filter((entry) => entry.kind === kind).length;
  return [
    ...(explanation.off ? [explanation.off] : []),
    `Ready to apply: ${explanation.entries.length} package(s); ${count("start")} would start on the next pass.`,
    ...explanation.entries.map((entry) =>
      `  ${entry.jobId.slice(0, 8)} ${entry.companyName} — ${entry.title}: ${entry.reason.replace(/\s+/g, " ").trim().slice(0, 300)}`),
    `By outcome: would start ${count("start")}, target ${count("target")}, company cap ${count("cap")}, waiting ${count("wait")}, held ${count("hold")}, other ${count("quiet") + count("duplicate")}.`
  ];
}

/**
 * Advances every eligible posting as far as it may go without the
 * candidate: prepare qualified postings (and, with a target, needs-review
 * postings whose current AI fit meets the auto-submit bar and whose target
 * decision is not skip; a target review is held at the submit step), then (with auto-apply on) fill
 * verified applications in a browser and stop at the submit approval.
 * With the auto-submit policy, clean runs are submitted through submitAutomatically: right after the fill, and on later passes for runs the pipeline started that became clean since (answered, or held earlier only by the target, the AI fit, or a cap).
 * Answered held runs the pipeline started (every question answered, nobody continued them) are continued first (Track 78), Workday ones with the Workday account runtime, behind the same account gate as a start (Track 93).
 * Per company: at most the company cap of applications per target term, and one graduation profile.
 */
export async function advancePipeline(options: {
  database?: DatabaseSync;
  candidateId?: string;
  dataDir?: string;
  settings?: PipelineSettings;
  openPage?: PageFactory;
  renderPdf?: PdfRenderer;
  voiceDrafter?: VoiceDrafter | null;
  /** Retry applications stopped earlier for the candidate (for example after a fix). */
  retryStopped?: boolean;
  fitProvider?: ModelProvider;
  /** Model for retrying held requirement labels; defaults to the configured provider. */
  labelProvider?: ModelProvider;
  /** Tests only: how long an automatic submit waits for a confirmation (default 30 s, polling every 500 ms). */
  submitWait?: { timeoutMs?: number; pollMs?: number };
  /** Reads Greenhouse's emailed security code after an automatic submit click; default as submitBrowserRun's (the Gmail mailbox, none when unset). */
  securityCodeMailbox?: VerificationMailboxFactory | null;
  /** Tests only: how the security code is polled (default every 10 s for up to 3 minutes). */
  securityCodeWait?: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> };
  /** false leaves DISCOVERED postings with no match to discovery's resume step (runPipelinePass), so none is prepared or run before its AI fit; default true. */
  analyzeLeftovers?: boolean;
} = {}): Promise<PipelineReport> {
  const database = options.database ?? getDatabase();
  const candidateId = options.candidateId ?? LOCAL_CANDIDATE_ID;
  const settings = options.settings ?? pipelineSettings();
  const report: PipelineReport = { analyzed: [], prepared: [], started: [], continued: [], stopped: [], waiting: [], submitted: [], possibleSubmissions: [], held: [], skipped: [], notStarted: [], notPursued: [], errors: [] };
  const target = settings.target ?? null;
  const autoSubmit = target ? settings.autoSubmit ?? null : null;
  const fitFloor = autoSubmit?.minFit ?? 80;
  /** null when no target narrows the pipeline. */
  const pursued = (jobId: string): TargetDecision | null => {
    if (!target) return null;
    return postingTargetDecision(database, jobId, target);
  };
  /** Logged once per posting (true when it logged); a ready package prepared again since is noted again by the start step. */
  const ruledOut = (jobId: string, decision: TargetDecision): boolean => {
    if (listApplicationEvents(database, jobId).some((event) => event.detail?.startsWith(TARGET_SKIP))) return false;
    const status = getJobPosting(database, jobId)?.status ?? "QUALIFIED";
    logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail: (TARGET_SKIP + decision.reasons.join(" ")).slice(0, 1_000) });
    report.skipped.push({ jobId, reasons: decision.reasons });
    return true;
  };
  const cap = settings.companyCap ?? DEFAULT_COMPANY_CAP;
  /** Logged once per posting, like the target skip (true when it logged); the count is recomputed every pass. */
  const capped = (jobId: string, reason: string): boolean => {
    if (listApplicationEvents(database, jobId).some((event) => event.detail?.startsWith(COMPANY_CAP_PREFIX))) return false;
    const status = getJobPosting(database, jobId)?.status ?? "READY_FOR_REVIEW";
    logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail: reason.slice(0, 1_000) });
    report.skipped.push({ jobId, reasons: [reason] });
    return true;
  };
  /** Logs why a ready package is not started, unless its newest start-relevant event already says so (Track 112). */
  const noteNotStarted = (jobId: string, detail: string, same?: (latest: string) => boolean): boolean => {
    const text = detail.slice(0, 1_000);
    const latest = latestStartReason(listApplicationEvents(database, jobId));
    if (latest !== null && (same ? same(latest) : latest === startReasonOf(text))) return false;
    const status = getJobPosting(database, jobId)?.status ?? "READY_FOR_REVIEW";
    logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail: text });
    report.notStarted!.push({ jobId, reason: startReasonOf(text) });
    return true;
  };
  /** Logs why an eligible needs-review posting stays in analysis, once per reason change (Track 190). */
  const notPursuedOnFit = (jobId: string, reason: string): boolean => {
    const detail = (NOT_PURSUED_ON_FIT_PREFIX + reason).slice(0, 1_000);
    const latest = [...listApplicationEvents(database, jobId)].reverse().find((event) => event.detail?.startsWith(NOT_PURSUED_ON_FIT_PREFIX));
    if (latest?.detail === detail) return false;
    const status = getJobPosting(database, jobId)?.status ?? "ANALYZING";
    logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail });
    report.notPursued!.push({ jobId, reason });
    return true;
  };

  // Postings held for AI requirement labels get another labelling attempt
  // first; until it succeeds they are not analyzed, prepared, or run.
  const relabel = await relabelHeldPostings(database, { provider: options.labelProvider, candidateId });
  report.analyzed.push(...relabel.reevaluated);
  report.errors.push(...relabel.errors);

  if (options.analyzeLeftovers !== false) {
    for (const job of listJobSummaries(database)) {
      if (job.status !== "DISCOVERED" || getJobMatch(database, job.id) || getDiscoverySkip(database, job.id) ||
        getRequirementLabelHold(database, job.id)) continue;
      try {
        evaluateAndPersistMatch(job.id, { database, candidateId });
        report.analyzed.push(job.id);
      } catch (error) {
        report.errors.push(`Analysis failed for ${job.id}: ${messageOf(error)}`);
      }
    }
  }

  let fitAttempts = 0;
  // Track 173: postings nearest to an application first (a run at the submit step, another application in progress,
  // a ready package, a qualified or under-review posting), newest first within each; same rules and per-pass limit as before.
  for (const { job } of fitAttemptOrder(database, listJobSummaries(database))) {
    if (fitAttempts >= FIT_ATTEMPTS_PER_PASS) break;
    if (!fitAttemptNeed(database, job, target)) continue;
    fitAttempts += 1;
    await automaticallyAnalyzeFit(job.id, database, options.fitProvider);
  }

  for (const job of listJobSummaries(database)) {
    const onFit = job.status === "ANALYZING";
    if ((job.status !== "QUALIFIED" && !onFit) || getDiscoverySkip(database, job.id) || getRequirementLabelHold(database, job.id)) continue;
    const match = getMatchReport(job.id, database);
    if (!match) continue;
    let pursuit: PursuedOnFit | null = null;
    if (onFit) {
      // A needs-review posting goes ahead only on a current AI fit at the auto-submit bar with the target not ruling it out
      // (candidate approval, 2026-11-24); a target "review" is prepared and run like a qualified posting and held at the
      // submit step (Track 190). A posting that was prepared or run before is never moved back.
      if (match.verdict !== "NEEDS_REVIEW" || !target) continue;
      if (getCurrentPackage(database, job.id) || listBrowserRuns(database, job.id).length > 0) continue;
      const posting = getJobPosting(database, job.id);
      const open = posting ? reviewPursuit(match, posting) : null;
      if (!open?.pursue) continue;
      const left = onFitLeaveReason(database, job.id, { target, fitFloor, minFit: settings.minFit });
      if (left) { notPursuedOnFit(job.id, left); continue; }
      pursuit = { score: getSemanticFit(database, job.id)!.assessment.score, unverified: open.unverified };
    } else {
      if (match.displayFitScore < settings.minFit) continue;
      if (match.verdict !== "QUALIFIED") continue;
      const decision = pursued(job.id);
      if (decision) {
        const withFit = combineTargetDecisions(decision, fitTargetDecision(database, job.id, fitFloor));
        if (withFit.outcome === "skip") { ruledOut(job.id, withFit); continue; }
      }
    }
    try {
      prepareApplication(job.id, { database, candidateId, ...(pursuit ? { pursuedOnFit: pursuit } : {}) });
      report.prepared.push({ jobId: job.id, status: getJobPosting(database, job.id)?.status ?? "UNKNOWN", ...(pursuit ? { pursuedOnFit: pursuit } : {}) });
    } catch (error) {
      report.errors.push(`Preparation failed for ${job.id}: ${messageOf(error)}`);
    }
  }

  // Manual checklist mode never starts browser runs, even with auto-apply on.
  if (!settings.autoApply || manualOnly()) return report;
  // Track 167: declared before any submitAutomatically call; refreshed after each start and submit attempt in this pass.
  const workspaceDir = resolveDataDir(options.dataDir);
  const claims = applicationClaims(database, workspaceDir);
  const accounts = settings.workdayAccounts ? resolveWorkdayAccounts(settings.workdayAccounts, options.dataDir) : null;
  const runtime = accounts && "runtime" in accounts ? accounts.runtime : null;
  const icimsAccounts = settings.icimsAccounts ? resolveIcimsAccounts(settings.icimsAccounts, options.dataDir) : null;
  const icimsRuntime = icimsAccounts && "runtime" in icimsAccounts ? icimsAccounts.runtime : null;
  const standingSettings = standingConsentSettings();
  const acceptDataConsent = standingSettings.acceptDataConsent;
  // Held runs whose every question is now answered (the stop re-check, or an answer saved without a continue) are filled
  // again and taken to the submit step (Track 78); the sweep below may then submit them under the policy.
  for (const run of answeredHeldRuns(database, resolveDataDir(options.dataDir))) {
    // Track 93: a Workday run opens a browser only when its site is signed in or the account step may run, as a start does.
    const workday = parseWorkdayUrl(run.applicationUrl);
    if (workday && getBrowserSession(database, workdaySiteKey(workday))?.status !== "connected") {
      if (!accounts) {
        report.waiting.push({ jobId: run.jobId, siteKey: workdaySiteKey(workday), reason: "workday-sign-in" });
        continue;
      }
      const held = workdayAccountWait(accounts, workday.host, getCandidate(database, candidateId)?.email);
      if (held) {
        report.waiting.push({ jobId: run.jobId, siteKey: workdaySiteKey(workday), reason: "workday-account", detail: held });
        continue;
      }
    }
    // Track 115: an iCIMS run opens a browser only when the agent may sign in with its saved account there, as a start does.
    const icimsHost = isSteppedRun(run) ? icimsHostOf(run.applicationUrl) : null;
    if (icimsHost) {
      if (!icimsAccounts) {
        report.waiting.push({ jobId: run.jobId, siteKey: `icims:${icimsHost}`, reason: "icims-account", detail: "iCIMS accounts are off, so the agent cannot sign in to continue this iCIMS application." });
        continue;
      }
      const held = icimsAccountWait(icimsAccounts, icimsHost, getCandidate(database, candidateId)?.email, new Date(), acceptDataConsent, standingSettings.signAttestations);
      if (held) {
        report.waiting.push({ jobId: run.jobId, siteKey: `icims:${icimsHost}`, reason: "icims-account", detail: held });
        continue;
      }
    }
    try {
      const { run: continued } = await continueBrowserRun(run.id, {
        database, dataDir: options.dataDir, openPage: options.openPage, renderPdf: options.renderPdf, voiceDrafter: null, pauseReviewer: null,
        workdayAccounts: runtime, companyProfile: companyStanding(database, run.jobId, { term: target })?.profile ?? null, icimsAccounts: icimsRuntime
      });
      report.continued!.push({ jobId: run.jobId, runStatus: continued.status });
    } catch (error) {
      const reason = messageOf(error).replace(/\s+/g, " ").trim();
      // Track 132: the site says the posting closed while the run waited for its answers (Ashby's "Job not found",
      // Workday's closed-posting page): closed as a start closes it, the run cancelled and the job skipped as
      // "Posting closed", never retried. The run had no submit approval and no possible submission (answeredContinueBlocker).
      if (error instanceof PostingClosed) {
        const detail = (AUTOMATIC_CLOSED + reason + ' It is skipped as "Posting closed" and not retried.').slice(0, 600);
        cancelBrowserRun(run.id, database);
        if (getJobPosting(database, run.jobId)?.status === "APPLYING"
          && listBrowserRuns(database, run.jobId).every((entry) => entry.status === "cancelled")) {
          setJobStatus(database, run.jobId, "APPLYING", "READY_FOR_REVIEW", detail);
        } else {
          logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail });
        }
        saveDiscoverySkip(database, { jobId: run.jobId, reason: QUICK_SKIP_REASONS.closed, preferenceNote: null });
        report.skipped.push({ jobId: run.jobId, reasons: [`${QUICK_SKIP_REASONS.closed}: ${reason}`] });
        continue;
      }
      // Track 93: an account hold or a sign-in wall is a wait, not a failed continue: the hold lives in the accounts file or the
      // site's session, the next pass's gate above waits without a browser, and the run is continued once the hold allows.
      // Track 97: Workday's planned maintenance is a wait, not a failed continue; the next pass continues the run again.
      if (workday && error instanceof SiteUnavailable) {
        report.waiting.push({ jobId: run.jobId, siteKey: workdaySiteKey(workday), reason: "site-unavailable", detail: reason });
        logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTOMATIC_WAIT + reason.slice(0, 500) });
        continue;
      }
      if (workday && error instanceof WorkdaySignInRequired) {
        const accountHeld = error instanceof WorkdayAccountHeld;
        report.waiting.push({ jobId: run.jobId, siteKey: workdaySiteKey(workday), reason: accountHeld ? "workday-account" : "workday-sign-in", ...(accountHeld ? { detail: reason } : {}) });
        logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTOMATIC_WAIT + reason.slice(0, 500) });
        continue;
      }
      // Track 115: an iCIMS sign-in hold is a wait too; the next pass's gate above waits without a browser while the host is held.
      if (icimsHost && error instanceof IcimsAccountHeld) {
        report.waiting.push({ jobId: run.jobId, siteKey: `icims:${icimsHost}`, reason: "icims-account", detail: reason });
        logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: AUTOMATIC_WAIT + reason.slice(0, 500) });
        continue;
      }
      logApplicationEvent(database, { jobId: run.jobId, fromStatus: "APPLYING", toStatus: "APPLYING", detail: (ANSWERED_CONTINUE_FAILURE + reason).slice(0, 600) });
      report.stopped.push({ jobId: run.jobId, reason: `The answered run could not be continued: ${reason}` });
    }
  }
  // Runs the pipeline started that reached the submit step clean since their start pass (answered, or held only by the
  // target, the AI fit, or a cap) go through the same policy check (candidate decision, 2026-11-21), including runs the
  // auto-submit sweep did not take (Track 176), which are reported as held.
  if (autoSubmit) {
    const sweep = continuedAutoSubmitSweep(database, resolveDataDir(options.dataDir));
    // Track 176: a run at the submit step the sweep does not take is reported with its reason, never skipped silently.
    for (const entry of sweep.held) report.held.push({ jobId: entry.jobId, reasons: entry.reasons });
    for (const run of sweep.runs) {
      try {
        await submitAutomatically(run, combineTargetDecisions(pursued(run.jobId)!, fitTargetDecision(database, run.jobId, fitFloor)), autoSubmit);
      } catch (error) {
        report.errors.push(`Automatic submission failed for ${run.jobId}: ${messageOf(error)}`);
      }
    }
  }
  const signInWaits = signInWaitHosts(database);
  const gateContext: ReadyGateContext = {
    candidateId, target, fitFloor, cap, retryStopped: options.retryStopped ?? false,
    workdayAccounts: accounts, icimsAccounts, acceptDataConsent, signAttestations: standingSettings.signAttestations, signInWaits,
    dataDir: workspaceDir, claims
  };
  // Every ready package with no live run, higher current AI fit first (one company's postings compete for its cap); no per-pass limit.
  for (const job of readyInFitOrder(database)) {
    const gate = readyStartGate(database, job, gateContext);
    if (gate.kind === "quiet") continue;
    if (gate.kind === "target") {
      const detail = (TARGET_SKIP + gate.decision.reasons.join(" ")).slice(0, 1_000);
      if (!ruledOut(job.id, gate.decision)) noteNotStarted(job.id, detail);
      continue;
    }
    if (gate.kind === "cap") {
      if (!capped(job.id, gate.reason)) noteNotStarted(job.id, gate.reason, (latest) => latest.startsWith(COMPANY_CAP_PREFIX));
      continue;
    }
    if (gate.kind === "wait") {
      report.waiting.push({ jobId: job.id, ...gate.wait });
      noteNotStarted(job.id, gate.note);
      continue;
    }
    if (gate.kind === "hold") {
      if (gate.error) report.errors.push(gate.error);
      noteNotStarted(job.id, gate.note);
      continue;
    }
    if (gate.kind === "duplicate") {
      // Track 167: closed with the "Duplicate posting" skip before any browser opens, so the application is not sent twice.
      recordDuplicateClose(database, job.id, { id: gate.claim.jobId, companyName: gate.claim.companyName, title: gate.claim.title }, gate.note);
      report.skipped.push({ jobId: job.id, reasons: [DUPLICATE_SKIP_PREFIX + gate.claim.jobId.slice(0, 8) + ": " + gate.note] });
      continue;
    }
    const { url, withFit, standing, workday, icimsHost } = gate;
    try {
      const { run } = await startBrowserRun(job.id, url, {
        database, candidateId, dataDir: options.dataDir, openPage: options.openPage, renderPdf: options.renderPdf,
        voiceDrafter: options.voiceDrafter, automatic: true, workdayAccounts: runtime, companyProfile: standing?.profile ?? null,
        icimsAccounts: icimsRuntime
      });
      noteApplicationClaim(claims, database, workspaceDir, job);
      report.started.push({ jobId: job.id, runStatus: run.status });
      if (autoSubmit && withFit) {
        await submitAutomatically(run, withFit, autoSubmit);
      }
    } catch (error) {
      noteApplicationClaim(claims, database, workspaceDir, job);
      const reason = messageOf(error);
      const closed = error instanceof PostingClosed;
      const icimsHeld = error instanceof IcimsAccountHeld;
      const unavailable = error instanceof SiteUnavailable;
      const waiting = error instanceof WorkdayAccountHeld || icimsHeld || unavailable;
      if (closed) {
        // The site says the posting is closed: the candidate's "Posting closed" Quick Skip, reported as ruled out, never retried.
        const detail = (AUTOMATIC_CLOSED + reason.replace(/\s+/g, " ").trim() + ' It is skipped as "Posting closed" and not retried.').slice(0, 600);
        const status = getJobPosting(database, job.id)?.status;
        if (status === "APPLYING" && listBrowserRuns(database, job.id).length === 0) {
          setJobStatus(database, job.id, "APPLYING", "READY_FOR_REVIEW", detail);
        } else {
          logApplicationEvent(database, { jobId: job.id, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail });
        }
        saveDiscoverySkip(database, { jobId: job.id, reason: QUICK_SKIP_REASONS.closed, preferenceNote: null });
        report.skipped.push({ jobId: job.id, reasons: [`${QUICK_SKIP_REASONS.closed}: ${reason}`] });
        continue;
      }
      if (unavailable) report.waiting.push({ jobId: job.id, siteKey: workday ? workdaySiteKey(workday) : url, reason: "site-unavailable", detail: reason });
      else if (waiting && workday && !icimsHeld) report.waiting.push({ jobId: job.id, siteKey: workdaySiteKey(workday), reason: "workday-account", detail: reason });
      else if (icimsHeld) report.waiting.push({ jobId: job.id, siteKey: `icims:${icimsHost ?? lastIcimsWaitHost([{ detail: AUTOMATIC_WAIT + reason }]) ?? "unknown"}`, reason: "icims-account", detail: reason });
      else report.stopped.push({ jobId: job.id, reason });
      // Keep enough of the error to diagnose it (validation errors span lines).
      const prefix = waiting ? AUTOMATIC_WAIT : error instanceof AutomaticRunStopped ? AUTOMATIC_STOP : AUTOMATIC_FAILURE;
      const detail = prefix + reason.replace(/\s+/g, " ").trim().slice(0, 500);
      // Track 155: later postings at the same host in this pass wait for the candidate's sign-in instead of each spending a run.
      const signIn = error instanceof AutomaticRunStopped ? signInStopHost(detail) : null;
      if (signIn) {
        signInWaits.set(signIn.host, { host: signIn.host, siteKey: signInSiteKey(signIn.host), jobs: (signInWaits.get(signIn.host)?.jobs ?? 0) + 1 });
      }
      // A failure after the run began must not strand the job in APPLYING.
      const status = getJobPosting(database, job.id)?.status;
      if (status === "APPLYING" && listBrowserRuns(database, job.id).length === 0) {
        setJobStatus(database, job.id, "APPLYING", "READY_FOR_REVIEW", detail);
      } else {
        logApplicationEvent(database, { jobId: job.id, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW", detail });
      }
    }
  }
  return report;

  async function submitAutomatically(run: Awaited<ReturnType<typeof startBrowserRun>>["run"], decision: TargetDecision, policy: AutoSubmitSettings) {
    const reasons = [...(decision.outcome === "apply" ? [] : decision.reasons), ...autoSubmitBlockers(run)];
    const standing = companyStanding(database, run.jobId, { term: target });
    if (standing && standing.applications >= cap) reasons.push(companySubmitCapReason(standing.company, standing.applications));
    const mismatch = profileMismatchReason(database, candidateId, run, standing);
    if (mismatch) reasons.push(mismatch);
    // Track 167: another record of the same ATS application holds this one's submit.
    const posting = getJobPosting(database, run.jobId);
    const duplicate = posting ? duplicateApplication(database, workspaceDir, posting, claims) : null;
    if (duplicate) {
      reasons.push(`Another record of the same application (${describeApplicationKey(duplicate.key)}) is ${duplicate.state} (job ${duplicate.jobId.slice(0, 8)}, ${duplicate.companyName}); this one is not submitted, so the application is not sent twice.`);
    }
    if (reasons.length === 0 && policy.dailyCap !== null) {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      if (automaticSubmissionsSince(database, midnight.toISOString()) >= policy.dailyCap) {
        reasons.push(`Today's ${policy.dailyCap} automatic submissions are used up.`);
      }
    }
    if (reasons.length > 0) { report.held.push({ jobId: run.jobId, reasons }); return; }
    const fit = getSemanticFit(database, run.jobId);
    const ai = fit && !fit.stale && fit.assessment.version === 2
      ? `, AI fit ${fit.assessment.score} (${fit.assessment.rating.toLocaleLowerCase("en-US")}, ${fit.assessment.confidence.toLocaleLowerCase("en-US")} confidence) at or above your bar of ${policy.minFit}` : "";
    const standingClause = run.decisions.some((entry) => entry.basis?.kind === "standing_consent")
      ? ["consent and attestation statements were accepted under your standing settings (each is on the timeline);"]
      : [];
    const unverified = unverifiedRequirements(database, run.jobId);
    approveRunSubmissionAutomatically(run.id, [
      `${target!.season} ${target!.year} term, software or adjacent role, US location${ai};`,
      ...standingClause,
      ...(unverified.length ? [`pursued on the AI fit with requirements your evidence and resume do not verify (your approval of 2026-11-24): ${unverified.join("; ").slice(0, 300)};`] : []),
      answerSourceSentence(run)
    ], { database, dataDir: options.dataDir });
    try {
      const submitted = await submitBrowserRun(run.id, {
        database, dataDir: options.dataDir, openPage: options.openPage, renderPdf: options.renderPdf, workdayAccounts: runtime,
        companyProfile: standing?.profile ?? null, submitWait: options.submitWait,
        securityCodeMailbox: options.securityCodeMailbox, securityCodeWait: options.securityCodeWait, policyApproval: true, icimsAccounts: icimsRuntime
      });
      report.submitted.push({ jobId: run.jobId, confirmation: submitted.confirmationText ?? "" });
    } catch (error) {
      // A failed submit may still have reached the site; it is never retried automatically.
      const reason = messageOf(error);
      const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
      // Track 85: a policy submit on a site whose confirmation page is not captured is a held possible submission, not an error.
      if (error instanceof SubmissionUnverified) {
        logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: (POSSIBLE_SUBMISSION_NOTE + reason.replace(/\s+/g, " ")).slice(0, 600) });
        report.possibleSubmissions?.push({ jobId: run.jobId, runId: run.id, reason });
        return;
      }
      logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: (AUTO_SUBMIT_FAILURE + reason.replace(/\s+/g, " ")).slice(0, 600) });
      // A visible challenge or a refusal around the submit is held for the candidate, not an error.
      if (error instanceof SubmissionHeld) report.held.push({ jobId: run.jobId, reasons: [reason] });
      else report.errors.push(`Automatic submission failed for ${run.jobId}: ${reason}`);
    } finally {
      // Track 167: later records of the same application in this pass see this one as submitted or possibly submitted.
      if (posting) noteApplicationClaim(claims, database, workspaceDir, { id: run.jobId, companyName: posting.companyName, title: posting.title });
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
