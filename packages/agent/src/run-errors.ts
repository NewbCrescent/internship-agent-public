/** Raised when an automatic run cannot fill anything useful; the job keeps its status and is not retried. */
export class AutomaticRunStopped extends Error {}

/** The site says the posting is closed: an automatic run skips the job as "Posting closed" and never retries it. */
export class PostingClosed extends AutomaticRunStopped {}

/** The Workday application did not open (a security check, or neither the application nor a closed-posting page); evidence is saved. */
export class WorkdayEntryStopped extends AutomaticRunStopped {}

/**
 * The site showed a maintenance or outage page instead of the application (Workday's planned maintenance, Track 97).
 * Not a stop: an automatic run logs a wait, holds nothing, and the next pass tries again.
 */
export class SiteUnavailable extends Error {}

/** Thrown when the site shows a sign-in form: the session is marked signed out and the pipeline waits. */
export class WorkdaySignInRequired extends Error {}

/**
 * A Workday account step (create, sign in, verify the email) is held for the
 * candidate or for a later pass. The job keeps its status and is retried once
 * the hold allows (see `workdayAccountWait`).
 */
export class WorkdayAccountHeld extends WorkdaySignInRequired {}

/**
 * An iCIMS account step (email, create profile, sign in, verify the email) is
 * held for the candidate or for a later pass. The job keeps its status and is
 * retried once the hold allows (see `icimsAccountWait`).
 */
export class IcimsAccountHeld extends Error {}

/**
 * (Track 185) Chromium network errors a page load hits while the machine's network or certificate setup changes (General
 * Motors <run id>, 2026-12-05: net::ERR_CERT_VERIFIER_CHANGED); passing, so the next pass loads the page again.
 */
const TRANSIENT_NETWORK_CODES = "ERR_CERT_VERIFIER_CHANGED|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_IO_SUSPENDED|ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED";
const TRANSIENT_NETWORK_ERROR = new RegExp(`\\bnet::(${TRANSIENT_NETWORK_CODES})\\b`);
const TRANSIENT_PAGE_LOAD_FAILURE = new RegExp(`^page\\.goto: net::(${TRANSIENT_NETWORK_CODES})\\b`);

/** The passing network error a page-load failure names ("net::ERR_…"), or null. */
export function transientNetworkErrorCode(message: string): string | null {
  const found = TRANSIENT_NETWORK_ERROR.exec(message);
  return found ? `net::${found[1]}` : null;
}

/** (Track 185) Whether a logged continue failure's reason is Playwright's own page-load error for a passing network error (the shape logged before Track 185). */
export function isTransientPageLoadFailure(reason: string): boolean {
  return TRANSIENT_PAGE_LOAD_FAILURE.test(reason.trim());
}
