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
