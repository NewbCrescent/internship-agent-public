import type { DatabaseSync } from "node:sqlite";

import {
  applicationReceiptConfirmed,
  getJobPosting,
  getJobStatus,
  listApplicationEvents,
  listApplicationEventsSince,
  listBrowserRuns,
  listCurrentPostingIdentities,
  listJobSummaries,
  listOutcomeEvents,
  logApplicationEvent,
  readApplicationReceiptCheck,
  saveDiscoverySkip
} from "@internship-agent/db";
import { isPossibleSubmissionNote, type JobPostingStatus } from "@internship-agent/domain";

import { applicationKeyOf, postingLinkKey } from "./github-job-list-source";
import { identifyPageSource } from "./posting-page-sources";
import { readJobEvidence, readStopEvidence } from "./submit-evidence";

/**
 * Track 167: one application per ATS application. A job record resolves to
 * the canonical key of the ATS application it applies to (applicationKeyOf),
 * computed on demand from stored data, in three tiers: its stored addresses
 * (the application address and the source address), the application address
 * its career-site wrapper page named at discovery (a timeline note), and, only
 * when neither gives a key and its address is a generic employer page, the
 * addresses of its saved submit and stop evidence. The run-start guard and
 * the auto-submit hold close or hold a record whose key another record has
 * submitted, may have submitted, or is running; `pnpm pipeline:settle`
 * accepts a duplicate with the same key whatever its company name or title.
 * This module imports neither pipeline-orchestrator nor automatic-retry, so
 * both may use it without an import cycle.
 */

/** The duplicate-close note; application-holds.ts mirrors it (CLOSED_AS_DUPLICATE) as a hold source that outranks the stop. */
export const DUPLICATE_CLOSE_PREFIX = "Closed as a duplicate of job ";
/** The duplicate's discovery skip reason. */
export const DUPLICATE_SKIP_PREFIX = "Duplicate posting: same application as job ";
/** The timeline note discovery writes when a career-site wrapper page names its ATS application address. */
export const POSTING_PAGE_APPLY_PREFIX = "Application address from the posting page: ";

const MAX_NOTED_URL = 900;
const CLAIM_STATUSES: ReadonlySet<JobPostingStatus> = new Set([
  "READY_FOR_REVIEW", "APPROVED", "APPLYING", "SUBMITTED", "INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"
]);
const SUBMITTED_STATUSES: ReadonlySet<JobPostingStatus> = new Set(["SUBMITTED", "INTERVIEW", "OFFER"]);
const RUNNING_RUN_STATUSES: ReadonlySet<string> = new Set(["started", "paused-needs-input", "awaiting-approval"]);

/** The address a posting-page note records, or null when the detail is not one. */
export function postingPageApplyUrl(detail: string | null): string | null {
  return detail?.startsWith(POSTING_PAGE_APPLY_PREFIX) ? detail.slice(POSTING_PAGE_APPLY_PREFIX.length) : null;
}

/**
 * Records the ATS application address the job's posting page names, once:
 * only an address applicationKeyOf reads, at most 900 characters, on a job
 * that exists. Returns whether it logged.
 */
export function notePostingPageApplyUrl(database: DatabaseSync, jobId: string, url: string): boolean {
  if (url.length > MAX_NOTED_URL || applicationKeyOf(url) === null) return false;
  const status = getJobStatus(database, jobId);
  if (status === null) return false;
  const detail = POSTING_PAGE_APPLY_PREFIX + url;
  if (listApplicationEvents(database, jobId).some((event) => event.detail === detail)) return false;
  logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail });
  return true;
}

/**
 * Track 225: the ATS application a run opens in place of its career-site wrapper page. Only when the run's address
 * is a generic employer page (identifyPageSource kind "page") that names no application itself, and the record's
 * posting-page notes name exactly one application key, an iCIMS one: the latest such note's address, the address
 * the page's own Apply leads to. Null otherwise. Read-only.
 */
export function postingPageStartUrl(database: DatabaseSync, jobId: string, applicationUrl: string): string | null {
  let url: URL;
  try { url = new URL(applicationUrl); } catch { return null; }
  if (identifyPageSource(url)?.kind !== "page" || applicationKeyOf(applicationUrl) !== null) return null;
  const noted = listApplicationEvents(database, jobId)
    .map((event) => postingPageApplyUrl(event.detail ?? null))
    .filter((address): address is string => address !== null && applicationKeyOf(address) !== null);
  const keys = new Set(noted.map((address) => applicationKeyOf(address)));
  const [only] = [...keys];
  if (keys.size !== 1 || !only?.startsWith("icims:")) return null;
  return noted[noted.length - 1] ?? null;
}

/**
 * The link keys discovery treats as already in the workspace: each current
 * posting's postingLinkKey and application key, and the application key of
 * every posting-page note. The two key families never collide.
 */
export function knownPostingLinkKeys(database: DatabaseSync): Set<string> {
  const keys = new Set<string>();
  for (const posting of listCurrentPostingIdentities(database)) {
    const link = postingLinkKey(posting.sourceUrl);
    if (link) keys.add(link);
    const application = applicationKeyOf(posting.sourceUrl);
    if (application) keys.add(application);
  }
  for (const event of listApplicationEventsSince(database, POSTING_PAGE_APPLY_PREFIX, "1970-01-01T00:00:00.000Z")) {
    const url = postingPageApplyUrl(event.detail ?? null);
    const application = url ? applicationKeyOf(url) : null;
    if (application) keys.add(application);
  }
  return keys;
}

export type ApplicationIdentity = { keys: string[]; basis: "address" | "posting page" | "evidence" | null };

type IdentityPosting = { id: string; source: { sourceUrl: string | null; externalApplicationUrl?: string | null } };

function keysOf(urls: ReadonlyArray<string | null | undefined>): Set<string> {
  const keys = new Set<string>();
  for (const url of urls) {
    const key = url ? applicationKeyOf(url) : null;
    if (key) keys.add(key);
  }
  return keys;
}

function isGenericEmployerPage(posting: IdentityPosting): boolean {
  const raw = posting.source.externalApplicationUrl ?? posting.source.sourceUrl;
  if (!raw) return false;
  try { return identifyPageSource(new URL(raw))?.kind === "page"; } catch { return false; }
}

/**
 * The ATS application keys a job record resolves to, sorted and unique, with
 * the tier that gave them: its addresses ("address"), else its posting-page
 * notes ("posting page"; the two are unioned, basis "address" when the
 * addresses gave any key), else, only when its address is a generic employer
 * page, its saved submit and stop evidence ("evidence"). More than one key is
 * ambiguous. Read-only.
 */
export function applicationIdentity(database: DatabaseSync, dataDir: string, posting: IdentityPosting): ApplicationIdentity {
  const fromAddress = keysOf([posting.source.externalApplicationUrl, posting.source.sourceUrl]);
  const fromPage = keysOf(listApplicationEvents(database, posting.id).map((event) => postingPageApplyUrl(event.detail ?? null)));
  const union = new Set([...fromAddress, ...fromPage]);
  if (union.size > 0) return { keys: [...union].sort(), basis: fromAddress.size > 0 ? "address" : "posting page" };
  if (!isGenericEmployerPage(posting)) return { keys: [], basis: null };
  const fromEvidence = keysOf([
    ...readJobEvidence(dataDir, posting.id).map((entry) => entry.url),
    ...readStopEvidence(dataDir, posting.id).map((entry) => entry.url)
  ]);
  return fromEvidence.size > 0 ? { keys: [...fromEvidence].sort(), basis: "evidence" } : { keys: [], basis: null };
}

/** A key in words, for notes and command output. */
export function describeApplicationKey(key: string): string {
  const colon = key.indexOf(":");
  const kind = key.slice(0, colon);
  const rest = key.slice(colon + 1);
  const lastColon = rest.lastIndexOf(":");
  const slash = rest.indexOf("/");
  const hostAndId = lastColon > 0 ? [rest.slice(0, lastColon), rest.slice(lastColon + 1)] as const : null;
  const nameAndId = slash > 0 ? [rest.slice(0, slash), rest.slice(slash + 1)] as const : null;
  if (kind === "icims" && hostAndId) return `iCIMS job ${hostAndId[1]} at ${hostAndId[0]}`;
  if (kind === "workday" && hostAndId) return `Workday requisition ${hostAndId[1]} at ${hostAndId[0]}`;
  if (kind === "greenhouse" && nameAndId) return `Greenhouse job ${nameAndId[1]} (${nameAndId[0]})`;
  if (kind === "lever" && nameAndId) return `Lever posting ${nameAndId[1]} (${nameAndId[0]})`;
  if (kind === "ashby" && nameAndId) return `Ashby job ${nameAndId[1]} (${nameAndId[0]})`;
  if (kind === "smartrecruiters" && nameAndId) return `SmartRecruiters posting ${nameAndId[1]} (${nameAndId[0]})`;
  if (kind === "oracle" && hostAndId) return `Oracle job ${hostAndId[1]} at ${hostAndId[0]}`;
  return key;
}

/**
 * How far the job's application went, from the database only: "submitted"
 * (a submitted status, a SUBMITTED event, an employer outcome, or a submitted,
 * confirmed, or receipt-confirmed run), else "possibly submitted and awaiting
 * a receipt check" (a submitting or failed run, an approved submit, a receipt
 * check, or a possible-submission note), else "running (<status>)" for a run
 * that is started, paused, or awaiting approval, else null. More conservative
 * than jobSubmitAttempt: a reopened record still counts.
 */
export function applicationClaimState(database: DatabaseSync, jobId: string): string | null {
  const status = getJobStatus(database, jobId);
  const events = listApplicationEvents(database, jobId);
  const runs = listBrowserRuns(database, jobId);
  if ((status !== null && SUBMITTED_STATUSES.has(status)) || events.some((event) => event.toStatus === "SUBMITTED")
    || listOutcomeEvents(database, jobId).length > 0
    || runs.some((run) => run.status === "submitted" || (run.confirmationText ?? "").trim() !== "" || applicationReceiptConfirmed(database, run.id))) {
    return "submitted";
  }
  if (runs.some((run) => run.status === "submitting" || run.status === "failed" || run.submissionApprovedAt !== null
    || readApplicationReceiptCheck(database, run.id) !== null) || events.some((event) => isPossibleSubmissionNote(event.detail))) {
    return "possibly submitted and awaiting a receipt check";
  }
  const running = runs.find((run) => RUNNING_RUN_STATUSES.has(run.status));
  return running ? `running (${running.status})` : null;
}

export type ApplicationClaim = { jobId: string; companyName: string; title: string; key: string; state: string };
/** Claims by application key. */
export type ApplicationClaims = Map<string, ApplicationClaim[]>;

function addClaims(claims: ApplicationClaims, database: DatabaseSync, dataDir: string, job: { id: string; companyName: string; title: string }): void {
  const state = applicationClaimState(database, job.id);
  if (state === null) return;
  const posting = getJobPosting(database, job.id);
  if (!posting) return;
  for (const key of applicationIdentity(database, dataDir, posting).keys) {
    const list = claims.get(key) ?? [];
    list.push({ jobId: job.id, companyName: job.companyName, title: job.title, key, state });
    claims.set(key, list);
  }
}

/** Every application key a record in the workspace has submitted, may have submitted, or is running. Read-only. */
export function applicationClaims(database: DatabaseSync, dataDir: string): ApplicationClaims {
  const claims: ApplicationClaims = new Map();
  for (const job of listJobSummaries(database)) {
    if (CLAIM_STATUSES.has(job.status)) addClaims(claims, database, dataDir, job);
  }
  return claims;
}

/** Refreshes one job's claims from its current state (after a run starts or a submit is attempted in a pass). */
export function noteApplicationClaim(
  claims: ApplicationClaims, database: DatabaseSync, dataDir: string, job: { id: string; companyName: string; title: string }
): void {
  for (const [key, list] of claims) {
    const kept = list.filter((claim) => claim.jobId !== job.id);
    if (kept.length === 0) claims.delete(key);
    else if (kept.length !== list.length) claims.set(key, kept);
  }
  addClaims(claims, database, dataDir, job);
}

function claimRank(state: string): number {
  return state === "submitted" ? 0 : state.startsWith("possibly submitted") ? 1 : 2;
}

/**
 * The other record's claim on any of this posting's application keys,
 * submitted first, then possibly submitted, then running; null when none.
 * Read-only.
 */
export function duplicateApplication(
  database: DatabaseSync, dataDir: string, posting: IdentityPosting, claims: ApplicationClaims
): ApplicationClaim | null {
  let best: ApplicationClaim | null = null;
  for (const key of applicationIdentity(database, dataDir, posting).keys) {
    for (const claim of claims.get(key) ?? []) {
      if (claim.jobId === posting.id) continue;
      if (!best || claimRank(claim.state) < claimRank(best.state)) best = claim;
    }
  }
  return best;
}

/** The close note's reason for a duplicate the run-start guard closes. */
export function duplicateApplicationNote(claim: ApplicationClaim): string {
  return `the same application (${describeApplicationKey(claim.key)}) as that record, which is ${claim.state}; closed before a browser run so the application is not sent twice.`;
}

/** Closes the job as a duplicate of the kept record: the duplicate-close note and the "Duplicate posting" skip, on the duplicate only. */
export function recordDuplicateClose(
  database: DatabaseSync, jobId: string, kept: { id: string; companyName: string; title: string }, why: string
): void {
  const status = getJobStatus(database, jobId) ?? "READY_FOR_REVIEW";
  logApplicationEvent(database, {
    jobId, fromStatus: status, toStatus: status,
    detail: (DUPLICATE_CLOSE_PREFIX + kept.id.slice(0, 8) + " (" + kept.companyName + " — " + kept.title + "): " + why).slice(0, 1_000)
  });
  saveDiscoverySkip(database, { jobId, reason: (DUPLICATE_SKIP_PREFIX + kept.id.slice(0, 8)).slice(0, 300), preferenceNote: null });
}
