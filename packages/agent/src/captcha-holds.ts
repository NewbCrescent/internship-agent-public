import type { DatabaseSync } from "node:sqlite";

import {
  getBrowserRun,
  getCandidate,
  getCurrentPackage,
  getDiscoverySkip,
  getJobMatch,
  getJobPosting,
  getRequirementLabelHold,
  listApplicationEvents,
  listBrowserRuns,
  LOCAL_CANDIDATE_ID,
  type HoldObservation
} from "@internship-agent/db";
import { CHALLENGE_FIELD_ID, icimsHostOf } from "@internship-agent/browser";
import {
  combineTargetDecisions, companyCapReason, DEFAULT_COMPANY_CAP, manualOnly, parseWorkdayUrl, standingConsentSettings, type BrowserRun, type CaptchaHoldKind
} from "@internship-agent/domain";

import { mayHaveSubmitted, observeApplicationHolds } from "./application-holds";
import { fitTargetDecision, postingTargetDecision } from "./application-target";
import { reopenUnsubmittedBlocker, unsubmittedEvidence } from "./automatic-retry";
import { applicationUrlFor } from "./browser-orchestrator";
import { companyStanding } from "./company-policy";
import { gmailMailSessionFactory } from "./gmail-mailbox";
import { icimsAccountWait, resolveIcimsAccounts } from "./icims-account-service";
import { getIcimsAccount } from "./icims-account-store";
import { pipelineSettings, type PipelineSettings } from "./pipeline-orchestrator";
import { readJobEvidence } from "./submit-evidence";
import { CHALLENGE_NOT_SENT_KINDS, type NeverTakenKind } from "./unsubmitted-evidence";

/**
 * Track 113: the applications a CAPTCHA holds, for the dashboard's CAPTCHAs
 * tab, read from the hold observation without writing anything. Five kinds:
 * a CAPTCHA after the submit click that the evidence shows blocked the form
 * (Track 100, after-submit), a challenge seen at the start or before the
 * click that paused the run (on-form), a challenge page shown instead of the
 * application (page), a CAPTCHA on a step before the form (step: Oracle's
 * email step, Jobvite's data-consent step; Track 114), and a site's account
 * step (account). Each says why it cannot be solved in the dashboard now,
 * when it cannot.
 * Track 114: an iCIMS account step is solvable while iCIMS accounts are on, the host's saved state allows a run, and no account exists on the host yet.
 * Workday account steps (read inside the Workday adapter), Workday's security check page (nothing to solve), and SmartRecruiters (never sent automatically) are not.
 */
export type CaptchaHold = {
  jobId: string;
  runId: string | null;
  company: string;
  title: string;
  site: string;
  kind: CaptchaHoldKind;
  challenge: string;
  heldAt: string;
  solvable: boolean;
  blocker: string | null;
};

export type CaptchaHoldOptions = { settings?: PipelineSettings; receiptMailbox?: boolean; now?: Date };

/** The stop browser-orchestrator.ts logs when the application page itself showed a CAPTCHA (the only page stop the dashboard hands over). */
const PAGE_STOP = /^Automatic browser run needs you: The application page at \S+ showed (.+?); the agent never solves CAPTCHAs, so start this application yourself\./;
const NEEDS_YOU = "Automatic browser run needs you: ";
const OTHER_CAPTCHA_STOP = /captcha|human-verification|datadome|turnstile|recaptcha|hcaptcha|verify you are human/i;
const ACCOUNT_CAPTCHA = /^Automatic browser run waiting: (iCIMS|Workday) (\S+):.*captcha/i;
/** Track 114: Workday's security check page (workday-run.ts), which shows only a Support ID. */
const WORKDAY_SECURITY = /^Automatic browser run needs you: .+?'s Workday showed a security check instead of the application at /;
/** Track 114: CAPTCHA stops on a step before the form that the step's own adapter hands over. */
const STEP_CAPTCHAS: ReadonlyArray<[RegExp, string]> = [
  [/^Automatic browser run needs you: Oracle Cloud HCM at \S+ (?:shows a CAPTCHA on its email step|showed a CAPTCHA after its email step)/, "Oracle's CAPTCHA on its email step"],
  [/^Automatic browser run needs you: Jobvite at \S+ shows a CAPTCHA on its data-consent step/, "Jobvite's CAPTCHA on its data-consent step"]
];
const ICIMS_WAIT_PREFIX = "Automatic browser run waiting: iCIMS ";
const PAUSE_CHALLENGE = /^The application shows (.+?)\. The agent never solves/;

export const CAPTCHA_OTHER_STEP_BLOCKER = "This CAPTCHA is on a step the dashboard does not hand over yet (for example an email or consent step); finish it in your own browser.";
export const CAPTCHA_ICIMS_BLOCKER = "The agent does not fill iCIMS applications yet, so solving iCIMS's CAPTCHA here would only create the account; finish it in your own browser.";
export const CAPTCHA_WORKDAY_BLOCKER = "Workday's CAPTCHAs are not handled in the dashboard yet; finish it in your own browser.";
export const CAPTCHA_SMARTRECRUITERS_BLOCKER = "SmartRecruiters applications are never sent automatically; apply in your own browser.";
export const CAPTCHA_ICIMS_ACCOUNTS_OFF_BLOCKER = "iCIMS accounts are off (INTERNSHIP_AGENT_ICIMS_ACCOUNTS), so the agent takes no iCIMS account step; finish it in your own browser.";
export const CAPTCHA_ICIMS_ACCOUNT_EXISTS_BLOCKER = "Your iCIMS account on this site already exists, and the agent does not fill iCIMS applications yet, so solving this CAPTCHA would not move the application on; finish it in your own browser.";
export const CAPTCHA_WORKDAY_SECURITY_BLOCKER = "Workday showed its security check page, which has no challenge to solve (only a Support ID), so there is nothing to hand you here; apply in your own browser.";
export const CAPTCHA_MAY_HAVE_SUBMITTED_BLOCKER = "It may have been submitted, so it stays held.";
export const CAPTCHA_NO_MAILBOX_BLOCKER = "The receipt mailbox is not set up (INTERNSHIP_AGENT_GMAIL_*), so the agent cannot rule out that you already finished it by hand.";
export const CAPTCHA_NOT_CHALLENGE_BLOCKER = "Its evidence does not show a CAPTCHA that blocked the submit.";

function sentence(text: string): string {
  const trimmed = text.trim();
  return trimmed ? trimmed[0]!.toLocaleUpperCase("en-US") + trimmed.slice(1) : trimmed;
}

function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

type Listed = Omit<CaptchaHold, "solvable" | "blocker"> & {
  run: BrowserRun | null;
  url: string | null;
  /** A reason that wins over every other check. */
  fixed: string | null;
  accountSite: "iCIMS" | "Workday" | null;
  /** The account step's host (lower case), from the hold's text. */
  accountHost: string | null;
};

function listedHold(database: DatabaseSync, dataDir: string, observation: HoldObservation): Listed | null {
  const posting = getJobPosting(database, observation.jobId);
  if (!posting) return null;
  const base = { jobId: observation.jobId, company: posting.companyName, title: posting.title };
  const postingUrl = applicationUrlFor(posting.source);
  if (observation.runId) {
    if (observation.reason !== "manual-challenge") return null;
    const run = getBrowserRun(database, observation.runId);
    if (!run) return null;
    const common = { ...base, runId: run.id, site: hostOf(run.applicationUrl), heldAt: run.updatedAt, run, url: run.applicationUrl, fixed: null, accountSite: null, accountHost: null };
    if (run.status === "failed") {
      const evidence = readJobEvidence(dataDir, observation.jobId).find((entry) => entry.runId === run.id && entry.challenge !== null);
      return { ...common, kind: "after-submit", challenge: evidence?.challenge ?? "a CAPTCHA after the submit click" };
    }
    const pause = run.pauses.find((entry) => entry.status === "open" && entry.fieldId === CHALLENGE_FIELD_ID);
    if (!pause) return null;
    return { ...common, kind: "on-form", challenge: PAUSE_CHALLENGE.exec(pause.question)?.[1] ?? "a CAPTCHA on the form" };
  }
  const source = observation.sourceEventId
    ? listApplicationEvents(database, observation.jobId).find((event) => event.id === observation.sourceEventId)
    : undefined;
  const detail = source?.detail ?? "";
  const common = { ...base, runId: null, site: hostOf(postingUrl), heldAt: source?.createdAt ?? "", run: null, url: postingUrl };
  if (observation.reason === "automation-fault") {
    const none = { accountSite: null, accountHost: null };
    const page = PAGE_STOP.exec(detail);
    if (page) return { ...common, ...none, kind: "page", challenge: page[1]!, fixed: null };
    if (WORKDAY_SECURITY.test(detail)) {
      return { ...common, ...none, kind: "page", challenge: "Workday's security check page", fixed: CAPTCHA_WORKDAY_SECURITY_BLOCKER };
    }
    for (const [pattern, challenge] of STEP_CAPTCHAS) {
      if (pattern.test(detail)) return { ...common, ...none, kind: "step", challenge, fixed: null };
    }
    if (detail.startsWith(NEEDS_YOU) && OTHER_CAPTCHA_STOP.test(detail)) {
      return { ...common, ...none, kind: "page", challenge: "a CAPTCHA on a step the dashboard does not hand over", fixed: CAPTCHA_OTHER_STEP_BLOCKER };
    }
    return null;
  }
  if (observation.reason === "account-stop") {
    const account = ACCOUNT_CAPTCHA.exec(detail);
    if (!account) return null;
    const site = account[1]!.toLowerCase() === "icims" ? "iCIMS" : "Workday";
    return {
      ...common, kind: "account", challenge: `${site}'s CAPTCHA on its account step`, fixed: null, accountSite: site, accountHost: account[2]!.toLowerCase()
    };
  }
  return null;
}

/**
 * Track 114: why a session may not take this iCIMS host's account step, or null when it may: iCIMS accounts must be on,
 * no account may exist on the host yet (solving would only reach the application the agent does not fill), and the
 * host's saved state must allow a run, a CAPTCHA hold aside (the candidate is the one who solves it).
 */
function icimsAccountBlocker(database: DatabaseSync, dataDir: string, host: string | null, settings: PipelineSettings, now: Date): string | null {
  if (!settings.icimsAccounts) return CAPTCHA_ICIMS_ACCOUNTS_OFF_BLOCKER;
  if (!host) return CAPTCHA_ICIMS_BLOCKER;
  const resolved = resolveIcimsAccounts(settings.icimsAccounts, dataDir);
  if ("runtime" in resolved) {
    try {
      if (getIcimsAccount(resolved.runtime.file, host)?.account === "created") return CAPTCHA_ICIMS_ACCOUNT_EXISTS_BLOCKER;
    } catch {
      // An unreadable file is left to icimsAccountWait's own text.
    }
  }
  const standing = standingConsentSettings(process.env);
  const wait = icimsAccountWait(resolved, host, getCandidate(database, LOCAL_CANDIDATE_ID)?.email, now, standing.acceptDataConsent, standing.signAttestations, {
    captchaHoldPasses: true
  });
  // Every icimsAccountWait text already starts a sentence with "iCIMS", which sentence() would turn into "ICIMS".
  return wait;
}

function blockerOf(database: DatabaseSync, dataDir: string, hold: Listed, settings: PipelineSettings, receiptMailbox: boolean, now: Date): string | null {
  // Item-specific reasons first.
  if (hold.fixed) return hold.fixed;
  if (hold.accountSite === "iCIMS") {
    const blocker = icimsAccountBlocker(database, dataDir, hold.accountHost, settings, now);
    if (blocker) return blocker;
  }
  if (hold.accountSite === "Workday") return CAPTCHA_WORKDAY_BLOCKER;
  const urls = [hold.url, applicationUrlFor(getJobPosting(database, hold.jobId)?.source ?? {})].filter((url): url is string => !!url);
  if (hold.kind !== "account") {
    if (urls.some((url) => parseWorkdayUrl(url))) return CAPTCHA_WORKDAY_BLOCKER;
    const events = listApplicationEvents(database, hold.jobId);
    if (urls.some((url) => icimsHostOf(url)) || events.some((event) => (event.detail ?? "").startsWith(ICIMS_WAIT_PREFIX))) return CAPTCHA_ICIMS_BLOCKER;
  }
  if (urls.some((url) => hostOf(url) === "smartrecruiters.com" || hostOf(url).endsWith(".smartrecruiters.com"))) return CAPTCHA_SMARTRECRUITERS_BLOCKER;
  const run = hold.run;
  if (hold.kind === "on-form" && run) {
    const others = run.pauses.filter((pause) => pause.status === "open" && pause.fieldId !== CHALLENGE_FIELD_ID).length;
    if (others > 0) return `It also waits for your answers to ${others} question(s); answer them in the Answer inbox first.`;
    const evidence = readJobEvidence(dataDir, hold.jobId).filter((entry) => entry.runId === run.id);
    if (mayHaveSubmitted(run, evidence) || run.submissionApprovedAt) return CAPTCHA_MAY_HAVE_SUBMITTED_BLOCKER;
  }
  if (hold.kind === "after-submit" && run) {
    const blocker = reopenUnsubmittedBlocker(database, dataDir, run, { skipReceiptCheck: true, candidateSolving: true });
    if (blocker) return sentence(blocker);
    const evidence = unsubmittedEvidence(database, dataDir, run);
    if (!evidence || !CHALLENGE_NOT_SENT_KINDS.has(evidence.kind as NeverTakenKind)) return CAPTCHA_NOT_CHALLENGE_BLOCKER;
    if (!receiptMailbox) return CAPTCHA_NO_MAILBOX_BLOCKER;
  }
  // What any automatic run of the job needs.
  if (listBrowserRuns(database, hold.jobId).some((entry) => entry.status === "submitted" || entry.status === "submitting")) return "It already has a submitted run.";
  if (getDiscoverySkip(database, hold.jobId)) return "It was skipped.";
  if (getRequirementLabelHold(database, hold.jobId)) return "It waits for AI requirement labels.";
  const posting = getJobPosting(database, hold.jobId);
  if (posting && posting.requirements.some((requirement) => requirement.extraction !== "MODEL")) return "Its requirement labels came from rules, not the AI.";
  let current: ReturnType<typeof getCurrentPackage> = null;
  try {
    current = getCurrentPackage(database, hold.jobId);
  } catch {
    // An unreadable package counts as not verified.
  }
  if (!current?.verification || current.verification.blocked) return "Its application package is not verified.";
  const target = settings.target ?? null;
  if (target) {
    const decision = combineTargetDecisions(postingTargetDecision(database, hold.jobId, target), fitTargetDecision(database, hold.jobId, settings.autoSubmit?.minFit ?? 80));
    if (decision.outcome === "skip") return "Not pursued for your target: " + decision.reasons.join(" ");
    if (getJobMatch(database, hold.jobId)?.verdict === "NEEDS_REVIEW" && decision.outcome !== "apply") return "Its AI fit and the target no longer say apply.";
  }
  const standing = companyStanding(database, hold.jobId, { term: target });
  if (standing && standing.applications >= (settings.companyCap ?? DEFAULT_COMPANY_CAP)) return companyCapReason(standing.company, standing.applications);
  // Global switches last.
  if (manualOnly()) return "Manual checklist mode is on; nothing runs automatically.";
  if (!settings.autoApply) return "Auto-apply is off (INTERNSHIP_AGENT_AUTO_APPLY), so the agent does not start runs.";
  return null;
}

function holdsFor(database: DatabaseSync, dataDir: string, jobId: string | null, options: CaptchaHoldOptions): CaptchaHold[] {
  const settings = options.settings ?? pipelineSettings(process.env);
  const receiptMailbox = options.receiptMailbox ?? gmailMailSessionFactory(process.env) !== null;
  const holds: CaptchaHold[] = [];
  for (const observation of observeApplicationHolds(database, dataDir).observations) {
    if (jobId !== null && observation.jobId !== jobId) continue;
    const listed = listedHold(database, dataDir, observation);
    if (!listed) continue;
    const blocker = blockerOf(database, dataDir, listed, settings, receiptMailbox, options.now ?? new Date());
    holds.push({
      jobId: listed.jobId, runId: listed.runId, company: listed.company, title: listed.title, site: listed.site, kind: listed.kind,
      challenge: listed.challenge, heldAt: listed.heldAt, blocker, solvable: blocker === null
    });
  }
  return holds.sort((a, b) => (a.heldAt < b.heldAt ? 1 : a.heldAt > b.heldAt ? -1 : a.company.localeCompare(b.company)));
}

/** Every application a CAPTCHA holds, newest first (ties by company). Read-only. */
export function listCaptchaHolds(database: DatabaseSync, dataDir: string, options: CaptchaHoldOptions = {}): CaptchaHold[] {
  return holdsFor(database, dataDir, null, options);
}

/** The CAPTCHA hold of one application, or null when a CAPTCHA does not hold it. Read-only. */
export function captchaHoldFor(database: DatabaseSync, dataDir: string, jobId: string, options: CaptchaHoldOptions = {}): CaptchaHold | null {
  return holdsFor(database, dataDir, jobId, options)[0] ?? null;
}
