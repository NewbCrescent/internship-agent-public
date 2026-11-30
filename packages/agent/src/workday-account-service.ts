import type { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";

import { z } from "zod";

import { getJobPosting, logApplicationEvent, resolveProfileDataDirectory, saveBrowserSession } from "@internship-agent/db";
import { resolveDataDir, type WorkdayAccountOutcome, type WorkdayPage, type WorkdaySettleOptions } from "@internship-agent/browser";
import { manualOnly, parseWorkdayUrl, workdaySiteKey, type WorkspaceProfile } from "@internship-agent/domain";

import { gmailMailboxFactory } from "./gmail-mailbox";
import { WorkdayAccountHeld } from "./run-errors";
import {
  generateWorkdayPassword,
  getWorkdayAccount,
  putWorkdayAccount,
  workdayAccountsFile,
  WorkdayAccountsFileError,
  type WorkdayAccountEntry,
  type WorkdayAccountHoldKind
} from "./workday-account-store";
import { MailboxUnavailable, pollPasswordResetLink, pollVerificationLink, type VerificationMailboxFactory } from "./workday-verification-mail";

/**
 * Workday candidate accounts created and signed in by the agent, at the
 * candidate's request (INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL). Each Workday
 * host gets one random password, saved before it is typed anywhere. CAPTCHAs,
 * existing accounts, refused passwords, and unknown screens hold the host for
 * the candidate; nothing is solved or bypassed. On automatic runs the agent
 * uses Workday's own resend-verification control and its forgot-password
 * email, each at most once per host per day, as the candidate allowed on
 * 2026-11-27. No event, session detail, error, or return value carries the
 * password, the email, or an emailed link.
 */
export type WorkdayAccountSettings = {
  email: string;
  file: string | null;
  mailbox: VerificationMailboxFactory | null;
  /** Mail polling interval and window; tests shorten them. */
  mailPollMs?: number;
  mailTimeoutMs?: number;
};

export type WorkdayAccountRuntime = {
  email: string;
  file: string;
  mailbox: VerificationMailboxFactory | null;
  mailPollMs?: number;
  mailTimeoutMs?: number;
  now?: () => Date;
  /** How long the account step waits for Workday's answer to a submit; tests only (production uses the defaults). */
  accountWait?: WorkdaySettleOptions;
};

export type ResolvedWorkdayAccounts = { runtime: WorkdayAccountRuntime } | { disabled: string };

const MISMATCH = "Workday accounts: your profile email does not match INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL, so no account was created.";
const UNREADABLE = "Workday accounts: the accounts file cannot be read; fix or move it, then run again.";
const YOURSELF = "Sign in yourself with Open sign-in on the Workday accounts page.";

/** On only with a valid account email, auto-apply on, and manual checklist mode off. */
export function workdayAccountSettings(env: Record<string, string | undefined> = process.env): WorkdayAccountSettings | null {
  const raw = env.INTERNSHIP_AGENT_WORKDAY_ACCOUNT_EMAIL?.trim() ?? "";
  if (!raw || !z.email().safeParse(raw).success) return null;
  if (env.INTERNSHIP_AGENT_AUTO_APPLY?.trim() !== "1" || manualOnly(env)) return null;
  const file = env.INTERNSHIP_AGENT_WORKDAY_ACCOUNTS_FILE?.trim();
  return { email: raw.toLocaleLowerCase("en-US"), file: file ? resolve(file) : null, mailbox: gmailMailboxFactory(env) };
}

/** Picks the accounts file; a data directory that is neither profile's needs an explicit file. */
export function resolveWorkdayAccounts(
  settings: WorkdayAccountSettings,
  dataDir?: string,
  env: Record<string, string | undefined> = process.env
): ResolvedWorkdayAccounts {
  const runtime = (file: string): ResolvedWorkdayAccounts => ({
    runtime: { email: settings.email, file, mailbox: settings.mailbox, mailPollMs: settings.mailPollMs, mailTimeoutMs: settings.mailTimeoutMs }
  });
  if (settings.file) return runtime(settings.file);
  if (env.INTERNSHIP_AGENT_DATA_DIR?.trim()) {
    return { disabled: "Workday accounts: set INTERNSHIP_AGENT_WORKDAY_ACCOUNTS_FILE when INTERNSHIP_AGENT_DATA_DIR is set." };
  }
  const current = resolve(resolveDataDir(dataDir));
  const profile = (["real", "demo"] as WorkspaceProfile[]).find((entry) => resolve(resolveProfileDataDirectory(entry)) === current);
  const file = profile ? workdayAccountsFile(profile, env) : null;
  if (!file) return { disabled: "Workday accounts: this data directory has no default accounts file; set INTERNSHIP_AGENT_WORKDAY_ACCOUNTS_FILE." };
  return runtime(file);
}

const emailMatches = (candidateEmail: string | null | undefined, email: string) =>
  Boolean(candidateEmail) && candidateEmail!.trim().toLocaleLowerCase("en-US") === email.trim().toLocaleLowerCase("en-US");

/** Mailbox reads in a row that find no verification email before the host stops (Workday's real emails arrive within seconds of the create, 2026-11-26). */
const EMPTY_VERIFY_READS = 3;

/** Workday's emailed candidate links are one-time links that expire after about two hours (reset links; an employer's recruiting team, public forum, 2025-11-06). */
const LINK_FRESH_MS = 2 * 3_600_000;

/** At most one resend and one password-reset request per host per day (Workday allows five reset requests a day). */
const RECOVERY_INTERVAL_MS = 86_400_000;

/**
 * A refused password whose reset waited only for the daily limit: account "refused", a "wrong-password" hold, and a
 * reset asked for 24 hours or more ago. An automatic run with a mailbox then asks Workday for a password-reset email
 * again without typing the refused password (five hosts sat on such a hold for good, 2026-11-28, Track 99).
 */
function resetWaitDue(entry: WorkdayAccountEntry, now: Date): boolean {
  return entry.account === "refused" && entry.hold?.kind === "wrong-password" && Boolean(entry.resetAt)
    && now.getTime() - Date.parse(entry.resetAt!) >= RECOVERY_INTERVAL_MS;
}

const NO_RESET = "the agent resets a password only through Workday's Forgot your password? email, at most once a day";

/** Retried email-verification holds wait 1 h, doubling per attempt, at most 24 h. */
function verifyWaitMs(attempts: number): number {
  return Math.min(86_400_000, 3_600_000 * 2 ** (attempts - 1));
}

function verifyDue(at: string, attempts: number, now: Date): boolean {
  return now.getTime() - Date.parse(at) >= verifyWaitMs(attempts);
}

/**
 * Why the pipeline must not open a signed-out Workday host yet, or null when it may (a verify-email hold past its
 * backoff, a refused password whose daily reset is due, or an unconfirmed reset).
 */
export function workdayAccountWait(
  resolved: ResolvedWorkdayAccounts,
  host: string,
  candidateEmail: string | null | undefined,
  now: Date = new Date()
): string | null {
  if ("disabled" in resolved) return resolved.disabled;
  if (!emailMatches(candidateEmail, resolved.runtime.email)) return MISMATCH;
  let entry: WorkdayAccountEntry | null;
  try {
    entry = getWorkdayAccount(resolved.runtime.file, host);
  } catch (error) {
    if (error instanceof WorkdayAccountsFileError) return UNREADABLE;
    throw error;
  }
  const hold = entry?.hold;
  if (!hold) return null;
  if (hold.kind === "verify-email") return verifyDue(hold.at, hold.attempts, now) ? null : hold.reason;
  // A reset-page submit Workday did not answer may have set the new password: the next pass signs in with it once (Track 108).
  if (hold.kind === "reset-unconfirmed") return null;
  // A refused password waiting only for the next day's reset request opens again once that request is due.
  if (resolved.runtime.mailbox && entry && resetWaitDue(entry, now)) return null;
  return hold.reason;
}

/**
 * When this host's account gate last opened, for the watcher's quiet ticks (Track 108): null while the gate holds
 * (workdayAccountWait) or the host has no entry; otherwise the moment it opened and the hold kind that opened it
 * (null kind when the host has no hold: cleared, or signed in, at `updatedAt`): a verify-email hold at `at` plus its
 * backoff, an unconfirmed reset at `at`, a refused password's reset wait at `resetAt` plus 24 hours.
 */
export function workdayAccountGateOpenedAt(
  resolved: ResolvedWorkdayAccounts,
  host: string,
  candidateEmail: string | null | undefined,
  now: Date = new Date()
): { at: string; kind: WorkdayAccountHoldKind | null } | null {
  if (workdayAccountWait(resolved, host, candidateEmail, now) !== null || "disabled" in resolved) return null;
  let entry: WorkdayAccountEntry | null;
  try {
    entry = getWorkdayAccount(resolved.runtime.file, host);
  } catch {
    return null;
  }
  if (!entry) return null;
  const hold = entry.hold;
  if (!hold) return { at: entry.updatedAt, kind: null };
  if (hold.kind === "verify-email") return { at: new Date(Date.parse(hold.at) + verifyWaitMs(hold.attempts)).toISOString(), kind: hold.kind };
  if (hold.kind === "reset-unconfirmed") return { at: hold.at, kind: hold.kind };
  if (entry.resetAt && resetWaitDue(entry, now)) return { at: new Date(Date.parse(entry.resetAt) + RECOVERY_INTERVAL_MS).toISOString(), kind: hold.kind };
  return null;
}

/**
 * Kinds that leave no password the agent may type again. An unconfirmed reset ("reset-unconfirmed") is not one: its
 * account stays "created", so the next pass signs in once with the new saved password (Track 108).
 */
const NO_RETRY: WorkdayAccountHoldKind[] = ["wrong-password", "interrupted", "locked"];

/**
 * Signs in with the saved account for this Workday host, or (mode `create`)
 * creates one, verifying the email through the mailbox when Workday asks.
 * Throws `WorkdayAccountHeld` for every hold.
 */
export async function ensureWorkdayAccount(
  page: WorkdayPage,
  input: {
    database: DatabaseSync;
    jobId: string;
    applicationUrl: string;
    company: string;
    candidateEmail: string | null | undefined;
    runtime: WorkdayAccountRuntime;
    mode: "create" | "sign-in";
  }
): Promise<"signed-in" | "created"> {
  const { database, jobId, applicationUrl, company, runtime, mode } = input;
  const now = runtime.now ?? (() => new Date());
  const location = parseWorkdayUrl(applicationUrl);
  if (!location) throw new WorkdayAccountHeld("Workday: the application link is not a Workday career site, so no account step ran.");
  const { host, tenant } = location;
  const siteKey = workdaySiteKey(location);

  const session = (status: "connected" | "signed_out", detail: string) => {
    saveBrowserSession(database, { site: siteKey, status, detail: detail.slice(0, 500), checkedAt: now().toISOString() });
  };
  const event = (detail: string) => {
    const status = getJobPosting(database, jobId)?.status ?? "READY_FOR_REVIEW";
    logApplicationEvent(database, { jobId, fromStatus: status, toStatus: status, detail: detail.slice(0, 1_000) });
  };

  if (!emailMatches(input.candidateEmail, runtime.email)) {
    session("signed_out", MISMATCH);
    throw new WorkdayAccountHeld(MISMATCH);
  }

  let current: WorkdayAccountEntry | null;
  try {
    current = getWorkdayAccount(runtime.file, host);
  } catch (error) {
    if (error instanceof WorkdayAccountsFileError) {
      session("signed_out", UNREADABLE);
      throw new WorkdayAccountHeld(UNREADABLE);
    }
    throw error;
  }

  const save = (changes: Partial<WorkdayAccountEntry>) => {
    const stamp = now().toISOString();
    const next: WorkdayAccountEntry = {
      host,
      email: current?.email ?? runtime.email,
      password: current?.password ?? null,
      account: current?.account ?? null,
      hold: current?.hold ?? null,
      resentAt: current?.resentAt,
      resetAt: current?.resetAt,
      createdAt: current?.createdAt ?? stamp,
      ...changes,
      updatedAt: stamp
    };
    putWorkdayAccount(runtime.file, next);
    current = next;
  };
  const hold = (kind: WorkdayAccountHoldKind, reason: string, changes: Partial<WorkdayAccountEntry> = {}): never => {
    const previous = current?.hold;
    const text = reason.slice(0, 500);
    save({ ...changes, hold: { kind, reason: text, at: now().toISOString(), attempts: previous?.kind === kind ? previous.attempts + 1 : 1 } });
    session("signed_out", text);
    throw new WorkdayAccountHeld(text);
  };
  const unexpected = (detail: string | undefined): never =>
    hold("unexpected", `Workday ${host}: the account step stopped (${detail ?? "a page the agent does not recognize"}). ${YOURSELF}`);
  const redact = (text: string) => {
    let result = text;
    for (const secret of [current?.password, current?.email, runtime.email]) {
      if (!secret) continue;
      result = result.replace(new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[redacted]");
    }
    return result;
  };
  const safely = async <T>(step: () => Promise<T>): Promise<T> => {
    try {
      return await step();
    } catch (error) {
      if (error instanceof WorkdayAccountHeld) throw error;
      const first = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
      return hold("unexpected", `Workday ${host}: the account step failed in the browser (${redact(first).slice(0, 150)}).`);
    }
  };
  /** Workday's own error text, redacted, in an "unexpected" hold. */
  const workdayError = (after: string, outcome: WorkdayAccountOutcome): never =>
    hold("unexpected", `Workday ${host}: Workday showed an error after ${after}: "${redact(outcome.message ?? "").slice(0, 300)}". ${YOURSELF}`);
  const connected = (detail: string, eventText: string) => {
    save({ account: "created", hold: null });
    session("connected", detail);
    event(eventText);
  };
  const created = `Workday ${host}: account created with your email; the password is saved locally.`;

  const accountScreen = page.accountScreen?.bind(page);
  const signInToAccount = page.signInToAccount?.bind(page);
  const createAccount = page.createAccount?.bind(page);
  const openInNewTab = page.openInNewTab?.bind(page);
  const goto = page.goto?.bind(page);
  if (!accountScreen || !signInToAccount || !createAccount || !openInNewTab || !goto) {
    return unexpected("the browser page cannot run account steps");
  }

  // Each recovery runs at most once per call and once per host per day.
  let resentThisCall = false;
  let resetThisCall = false;
  const openedLinks: string[] = [];
  const recoveryDue = (at?: string) => !at || now().getTime() - Date.parse(at) >= RECOVERY_INTERVAL_MS;
  const minutes = (ms: number) => {
    const count = Math.max(1, Math.round(ms / 60_000));
    return `${count} minute${count === 1 ? "" : "s"}`;
  };

  // Never type a password Workday already refused, and never retry a lockout. An account saved as refused whose
  // hold was cleared goes, on an automatic run, to Workday's forgot-password email instead; a refused password whose
  // reset waited for the daily limit goes there too once a day has passed (resetWaitDue). An unconfirmed reset signs
  // in once with the new saved password (signInFlow), never with the refused one.
  const refusedWithoutHold = mode === "create" && current?.account === "refused" && !current.hold;
  // A refused password whose reset waited for the daily limit goes, once due, straight to the reset (Track 99).
  const resetDue = mode === "create" && Boolean(runtime.mailbox) && current !== null && resetWaitDue(current, now());
  if (current && !refusedWithoutHold && !resetDue && (current.account === "refused" || (current.hold && NO_RETRY.includes(current.hold.kind)))) {
    const reason = current.hold?.reason ?? `Workday ${host}: Workday refused the saved account. ${YOURSELF}`;
    session("signed_out", reason);
    throw new WorkdayAccountHeld(reason);
  }

  /**
   * `unconfirmedFallback`: the account was never confirmed as created, so a single mailbox read anchored to its
   * creation time must find exactly one link on the tenant's own origin; otherwise this runs instead (an unexpected
   * hold after a silent create, or the one create submit for a pending account).
   */
  const verifyFlow = async (unconfirmedFallback?: () => Promise<"signed-in" | "created">, signInAfter = true): Promise<"signed-in" | "created"> => {
    if (!runtime.mailbox) {
      return hold("verify-email", `Workday ${host}: verify the account email Workday sent you; the agent signs in again on a later pass.`);
    }
    const timeoutMs = runtime.mailTimeoutMs ?? 180_000;
    let result: Awaited<ReturnType<typeof pollVerificationLink>>;
    try {
      result = await pollVerificationLink(runtime.mailbox, { host, tenant, company, since: new Date(current!.createdAt) }, {
        ...(unconfirmedFallback ? { timeoutMs: 0 } : { pollMs: runtime.mailPollMs, timeoutMs })
      });
    } catch (error) {
      if (error instanceof MailboxUnavailable) {
        if (unconfirmedFallback) return unconfirmedFallback();
        return hold("verify-email", `Workday ${host}: the verification email could not be read (${error.message}).`);
      }
      throw error;
    }
    // A timeout alone does not establish account creation. Require the exact
    // tenant origin as well as the normal mailbox checks before opening a link.
    if (unconfirmedFallback && (result.kind !== "found" || new URL(result.link).origin !== `https://${host}`)) {
      return unconfirmedFallback();
    }
    if (result.kind === "none") {
      const previous = current?.hold;
      if (previous?.kind === "verify-email" && previous.attempts + 1 >= EMPTY_VERIFY_READS) {
        const checks = previous.attempts + 1;
        return resetFlow(() => hold("interrupted", `Workday ${host}: the agent found no verification email from Workday on ${checks} checks since the account step (Workday's emails arrive within seconds), and Workday still does not let it sign in; the account may already exist with another password, or was never created. The agent stops trying; ${NO_RESET}. ${YOURSELF}`));
      }
      return hold("verify-email", `Workday ${host}: verification email not found within ${minutes(timeoutMs)}; the agent checks again on a later pass.`);
    }
    if (result.kind === "ambiguous") {
      return hold("verify-email", `Workday ${host}: several verification links arrived; open the newest one yourself, and the agent signs in on a later pass.`);
    }
    const found = `Workday ${host}: verification email found and opened.`;
    // Workday's emailed links expire: a link from an account created (or last resent) two hours or more ago is not
    // opened first; the agent asks Workday to resend the email, and opens the old link only when it cannot.
    const old = now().getTime() - Math.max(Date.parse(current!.createdAt), current!.resentAt ? Date.parse(current!.resentAt) : 0) >= LINK_FRESH_MS;
    if (!unconfirmedFallback && old) {
      const link = result.link;
      return resendFlow([link], () => openLink(link, signInAfter, found), signInAfter);
    }
    return openLink(result.link, signInAfter, found);
  };

  /** Opens a verification link in a new tab, then signs in (`signInAfter`) or holds the host for a later pass. */
  const openLink = async (link: string, signInAfter: boolean, foundText: string): Promise<"signed-in" | "created"> => {
    // Navigation errors can include the full URL, including its activation token.
    try {
      await openInNewTab(link);
    } catch {
      return unexpected("the verification page could not be opened");
    }
    openedLinks.push(link);
    event(foundText);
    // The email shows Workday created the account, even when the agent never read the create's answer.
    if (current?.account === "pending") save({ account: "created" });
    await safely(() => goto(applicationUrl));
    const entered = await safely(() => page.enterApplication());
    if (entered === "flow" && !(await safely(() => page.signInRequired()))) {
      connected(`The agent signed in to ${company}'s Workday with the saved account.`, `Workday ${host}: signed in with the saved account.`);
      return "signed-in";
    }
    if (!signInAfter) {
      return hold("verify-email", `Workday ${host}: the verification email was opened; the agent signs in on a later pass, since it signs in at most once per pass.`);
    }
    return signInFlow(true);
  };

  /**
   * Clicks the sign-in page's own resend-verification control once (automatic runs with a mailbox, once per host per
   * day), then opens the new verification email's link: one that arrived after the click and is not in `previous` or
   * already opened in this call. `fallback` runs when no resend can be made: `unavailable` (no control, no mailbox, or
   * the auto-submit path), `budget` (resent in the last day), or `after-resend` (already resent in this call).
   */
  const resendFlow = async (
    previous: string[],
    fallback: (why: "unavailable" | "budget" | "after-resend") => Promise<"signed-in" | "created">,
    signInAfter = true
  ): Promise<"signed-in" | "created"> => {
    if (resentThisCall) return fallback("after-resend");
    const resend = page.resendVerification?.bind(page);
    const mailbox = runtime.mailbox;
    if (mode !== "create" || !mailbox || !resend) return fallback("unavailable");
    if (!recoveryDue(current?.resentAt)) return fallback("budget");
    // Saved before the click, so a browser failure after it still counts against the day's budget.
    const prior = current?.resentAt;
    const clickAt = now();
    resentThisCall = true;
    save({ resentAt: clickAt.toISOString() });
    const outcome = await safely(() => resend(current!.email, host, runtime.accountWait));
    if (outcome.result === "missing") {
      resentThisCall = false;
      save({ resentAt: prior });
      return fallback("unavailable");
    }
    if (outcome.result === "captcha") {
      return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA after the resend request, and the agent never solves CAPTCHAs. ${YOURSELF}`);
    }
    if (outcome.result === "other") {
      return hold("interrupted", `Workday ${host}: Workday asked for a text-message, phone, or security-question step after the resend request; the agent stops there. ${YOURSELF}`);
    }
    if (outcome.result === "error") {
      return hold("interrupted", `Workday ${host}: Workday showed an error after the resend request: "${redact(outcome.message ?? "").slice(0, 300)}". ${YOURSELF}`);
    }
    event(`Workday ${host}: resent the verification email at Workday's request.`);
    const timeoutMs = runtime.mailTimeoutMs ?? 180_000;
    let result: Awaited<ReturnType<typeof pollVerificationLink>>;
    try {
      result = await pollVerificationLink(mailbox, { host, tenant, company, since: clickAt, exclude: [...previous, ...openedLinks] }, { pollMs: runtime.mailPollMs, timeoutMs });
    } catch (error) {
      if (error instanceof MailboxUnavailable) {
        return hold("interrupted", `Workday ${host}: the agent asked Workday to resend the verification email, but the mailbox could not be read (${error.message}). ${YOURSELF}`);
      }
      throw error;
    }
    if (result.kind === "none") {
      return hold("interrupted", `Workday ${host}: the agent asked Workday to resend the verification email, and no new email arrived within ${minutes(timeoutMs)}; it asks at most once a day. ${YOURSELF}`);
    }
    if (result.kind === "ambiguous") {
      return hold("interrupted", `Workday ${host}: several new verification links arrived after the agent asked Workday to resend the email; open the newest one yourself. ${YOURSELF}`);
    }
    return openLink(result.link, signInAfter, `Workday ${host}: the new verification email was found and opened.`);
  };

  /**
   * Workday does not let the agent sign in with the saved password: on automatic runs with a mailbox, once per call
   * and once per host per day, the agent asks for a password-reset email with Workday's "Forgot your password?"
   * control, opens the emailed link, sets a new generated password (saved only once the reset form shows, right
   * before it is typed), and signs in. `fallback` (the earlier hold) runs when no reset can be asked for (no control,
   * no mailbox, the auto-submit path, or a reset already made in this call); a reset made in the last 24 hours holds
   * as wrong-password with the account marked refused, released when due. A request
   * Workday shows no answer to ("no-answer") still reads the mailbox and, with no email, holds with a reason that says so.
   * A request Workday answers (including its neutral "…if an account exists for this email address" notice) that brings
   * no email holds the same way as the 24-hour wait: wrong-password, account refused, released when due.
   * A reset-page submit Workday shows no answer to holds as `reset-unconfirmed`, which the gate opens at once: the next
   * pass signs in once with the new saved password.
   */
  const resetFlow = async (fallback: () => Promise<"signed-in" | "created">): Promise<"signed-in" | "created"> => {
    const request = page.requestPasswordReset?.bind(page);
    const complete = page.completePasswordReset?.bind(page);
    const mailbox = runtime.mailbox;
    if (resetThisCall || mode !== "create" || !mailbox || !request || !complete) return fallback();
    // A reset asked for in the last 24 hours: hold until it is due again, with the password marked refused so the
    // next due pass asks for the reset without typing it (resetWaitDue), instead of the fallback's hold for good.
    if (!recoveryDue(current?.resetAt)) {
      const next = new Date(Date.parse(current!.resetAt!) + RECOVERY_INTERVAL_MS).toISOString().slice(0, 16);
      return hold("wrong-password", `Workday ${host}: Workday does not let the agent sign in with the saved password, and the agent asked Workday for a password-reset email less than 24 hours ago; it asks again on the first pass after ${next}Z and does not type the refused password again. ${YOURSELF}`, { account: "refused" });
    }
    const entry = current!;
    // Saved before the click, so a browser failure after it still counts against the day's budget.
    const prior = entry.resetAt;
    const clickAt = now();
    resetThisCall = true;
    save({ resetAt: clickAt.toISOString() });
    const asked = await safely(() => request(entry.email, host, runtime.accountWait));
    if (asked.result === "missing") {
      resetThisCall = false;
      save({ resetAt: prior });
      return fallback();
    }
    switch (asked.result) {
      case "captcha":
        return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA on its Forgot your password? form, and the agent never solves CAPTCHAs. ${YOURSELF}`);
      case "other":
        return hold("interrupted", `Workday ${host}: Workday's Forgot your password? form asked for a text-message, phone, or security-question step, or showed a form the agent does not recognize (${asked.detail ?? "unknown"}); the agent stops there. ${YOURSELF}`);
      case "refused":
        return hold("interrupted", `Workday ${host}: Workday refused the password-reset request ("${redact(asked.message ?? "").slice(0, 300)}"); the agent does not ask again. ${YOURSELF}`);
      case "error":
        return hold("interrupted", `Workday ${host}: Workday showed an error after the password-reset request: "${redact(asked.message ?? "").slice(0, 300)}". ${YOURSELF}`);
      default:
        break;
    }
    const unanswered = asked.result === "no-answer";
    event(`Workday ${host}: Workday does not let the agent sign in with the saved password, so the agent asked for a password-reset email with Workday's Forgot your password? control, as you allowed on 2026-11-27.`);
    const timeoutMs = runtime.mailTimeoutMs ?? 180_000;
    let result: Awaited<ReturnType<typeof pollPasswordResetLink>>;
    try {
      result = await pollPasswordResetLink(mailbox, { host, tenant, company, since: clickAt }, { pollMs: runtime.mailPollMs, timeoutMs });
    } catch (error) {
      if (error instanceof MailboxUnavailable) {
        return hold("interrupted", `Workday ${host}: the agent asked Workday for a password-reset email, but the mailbox could not be read (${error.message}). ${YOURSELF}`);
      }
      throw error;
    }
    if (result.kind === "none") {
      if (unanswered) {
        return hold("interrupted", `Workday ${host}: the agent asked Workday for a password-reset email, but Workday showed no answer: its Forgot your password? form stayed on screen with no message, and no email arrived within ${minutes(timeoutMs)}; it asks at most once a day. ${YOURSELF}`);
      }
      // Workday may answer "…if an account exists for this email address" and send nothing: held as a refused password
      // waiting for the next day's reset (resetWaitDue), so the gate opens again by itself instead of holding for good.
      const next = new Date(clickAt.getTime() + RECOVERY_INTERVAL_MS).toISOString().slice(0, 16);
      return hold("wrong-password", `Workday ${host}: the agent asked Workday for a password-reset email, and none arrived within ${minutes(timeoutMs)}; Workday may have no account for this email at this site. It asks again on the first pass after ${next}Z and does not type the refused password again. ${YOURSELF}`, { account: "refused" });
    }
    if (result.kind === "ambiguous") {
      return hold("interrupted", `Workday ${host}: several password-reset links arrived; the agent opened none. ${YOURSELF}`);
    }
    const link = result.link;
    const outcome = await safely(() => complete(link, {
      email: entry.email,
      password: () => {
        // Saved before it is typed anywhere, as the create step does.
        const password = generateWorkdayPassword();
        save({ password, account: "created" });
        return password;
      }
    }, host, runtime.accountWait));
    switch (outcome.result) {
      case "reset": {
        event(`Workday ${host}: the password was reset through Workday's emailed link; the new password is saved locally.`);
        save({ hold: null });
        await safely(() => goto(applicationUrl));
        const entered = await safely(() => page.enterApplication());
        if (entered === "flow" && !(await safely(() => page.signInRequired()))) {
          connected(`The agent signed in to ${company}'s Workday with the saved account.`, `Workday ${host}: signed in with the saved account.`);
          return "signed-in";
        }
        return signInFlow(false, false, true);
      }
      case "expired":
        return hold("interrupted", `Workday ${host}: Workday says the password-reset link has expired or was already used; the agent does not ask again today. ${YOURSELF}`);
      case "captcha":
        return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA on the password-reset page, and the agent never solves CAPTCHAs. ${YOURSELF}`);
      case "other":
        return hold("interrupted", `Workday ${host}: the password-reset page asked for a text-message, phone, or security-question step, or showed a page the agent does not recognize (${outcome.detail ?? "unknown"}); the agent stops there. ${YOURSELF}`);
      case "password-refused":
        return hold("password-refused", `Workday ${host}: Workday refused the generated password on its password-reset page; the agent does not try another. ${YOURSELF}`);
      case "error":
        return hold("interrupted", `Workday ${host}: Workday showed an error after the password-reset submit: "${redact(outcome.message ?? "").slice(0, 300)}". ${YOURSELF}`);
      case "no-answer":
        // Track 108: the new password was saved before it was typed and may already be set; the next pass signs in with it once.
        if (outcome.page) event(`Workday ${host}: after the password-reset submit, ${redact(outcome.page).slice(0, 700)}.`);
        return hold("reset-unconfirmed", `Workday ${host}: ${outcome.detail ?? "Workday did not answer the password-reset submit"}; the new password is saved locally and may already be set, so the agent signs in with it once on the next pass, never with the refused password, before it asks for another reset. ${YOURSELF}`);
      default:
        return hold("interrupted", `Workday ${host}: ${outcome.detail ?? "Workday did not answer the password-reset submit"}; the new password is saved locally but may not be set. ${YOURSELF}`);
    }
  };

  /**
   * `afterCreate`: this call just created the account. A sign-in Workday does
   * not answer then may be one it ignores until the email is verified, so with
   * a mailbox the agent looks for the verification email instead of holding.
   */
  const signInFlow = async (afterVerify = false, afterCreate = false, afterReset = false): Promise<"signed-in" | "created"> => {
    const entry = current!;
    const outcome: WorkdayAccountOutcome = await safely(() => signInToAccount({ email: entry.email, password: entry.password! }, host, runtime.accountWait));
    switch (outcome.result) {
      case "signed-in":
        if (entry.hold?.kind === "reset-unconfirmed") event(`Workday ${host}: the new password the agent set on Workday's password-reset page works, so the reset took.`);
        connected(`The agent signed in to ${company}'s Workday with the saved account.`, `Workday ${host}: signed in with the saved account.`);
        return "signed-in";
      case "verify-email":
        if (afterVerify) {
          return resendFlow([], (why) => hold("interrupted", why === "budget"
            ? `Workday ${host}: Workday still asks to verify the email after the agent opened the verification link, and the agent already asked Workday to resend it in the last 24 hours, so it stops here. ${YOURSELF}`
            : why === "after-resend"
              ? `Workday ${host}: Workday still asks to verify the email after the agent opened the new verification link it asked Workday to resend, so it stops here. ${YOURSELF}`
              : `Workday ${host}: Workday still asks to verify the email after the agent opened the verification link, so the link may have expired; the agent does not open it again. Ask Workday for a new verification email on its sign-in page, then sign in yourself with Open sign-in on the Workday accounts page.`));
        }
        return verifyFlow();
      case "wrong-password":
      case "no-account": {
        if (afterReset) {
          return hold("wrong-password", `Workday ${host}: Workday refused the new password right after the agent reset it through Workday's emailed link; the agent does not try it again. ${YOURSELF}`);
        }
        // Track 108: the one sign-in with the new password after an unconfirmed reset; refused, the reset did not take.
        if (entry.hold?.kind === "reset-unconfirmed") {
          event(`Workday ${host}: Workday did not accept the new password the agent set on its password-reset page, so the reset did not take; the agent does not type it again.`);
          return resetFlow(() => hold("wrong-password", `Workday ${host}: Workday refused the new password the agent set on its password-reset page; the agent does not type it again. ${YOURSELF}`, { account: "refused" }));
        }
        // A tenant that verifies emails refuses sign-ins with Workday's generic failure until the email is
        // verified (nvidia.wd5, 2026-11-25): right after this call created the account, or on a pass that
        // retries a verify-email hold, the agent looks for the verification email instead of holding.
        if (!afterVerify && (afterCreate || entry.hold?.kind === "verify-email")) {
          event(afterCreate
            ? `Workday ${host}: Workday refused the sign-in right after the account was created; the agent looks for the verification email.`
            : `Workday ${host}: Workday refused the sign-in while the account waits for email verification; the agent looks for the verification email.`);
          return verifyFlow();
        }
        if (entry.account === "pending") {
          // Never confirmed as created. An earlier create may have succeeded on a tenant that verifies emails, so
          // with a mailbox the agent first reads it once for that account's verification email (tenant origin only);
          // otherwise, as when Workday dropped the earlier submit (see the one-second wait), on an automatic run it
          // submits the create form once with the saved password, and does not sign in again.
          if (mode === "create" && !afterVerify && !afterCreate) {
            if (!runtime.mailbox) return createAfterRefusedSignIn();
            event(`Workday ${host}: Workday did not accept the saved password for the account an earlier run started to create; the agent looks for that account's verification email first.`);
            return verifyFlow(createAfterRefusedSignIn, false);
          }
          return hold("interrupted", `Workday ${host}: an earlier account creation did not finish, and Workday does not accept the saved password. ${YOURSELF}`);
        }
        if (afterVerify) {
          return resendFlow([], () => hold("wrong-password", `Workday ${host}: Workday refused the saved password after the agent opened the verification link (the link may have expired, or the account was not created with this password); the agent does not try it again. ${YOURSELF}`));
        }
        const refused = () => hold("wrong-password", `Workday ${host}: Workday refused the saved password; the agent does not try it again. ${YOURSELF}`);
        return outcome.result === "wrong-password" ? resetFlow(refused) : refused();
      }
      case "locked":
        return hold("locked", `Workday ${host}: Workday says the account is locked or disabled; the agent does not try again. ${YOURSELF}`);
      case "captcha":
        return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA, and the agent never solves CAPTCHAs. ${YOURSELF}`);
      case "error":
        return workdayError("the sign-in", outcome);
      default:
        if (afterCreate && outcome.result === "no-answer" && runtime.mailbox) {
          event(`Workday ${host}: Workday did not answer the sign-in after the account was created; the agent looks for the verification email.`);
          return verifyFlow();
        }
        return unexpected(outcome.detail);
    }
  };

  /** A pending account's saved password was refused at sign-in: one create submit with it, and no second sign-in in this call. */
  const createAfterRefusedSignIn = async (): Promise<"signed-in" | "created"> => {
    const entry = current!;
    const password = entry.password!;
    event(`Workday ${host}: Workday did not accept the saved password for the account an earlier run started to create, so the agent submits the create-account form once with it.`);
    const { outcome, termsLabel } = await safely(() => createAccount({ email: entry.email, password }, host, runtime.accountWait));
    if (termsLabel) {
      event(`Workday ${host}: checked "${termsLabel}" on the create-account form, as part of your request that the agent create the account.`);
    }
    const later = "the agent signs in on a later pass, since it signs in at most once per pass";
    switch (outcome.result) {
      case "signed-in":
        connected(`The agent created a Workday account for ${host} and signed in.`, created);
        return "created";
      case "created":
        save({ account: "created" });
        event(created);
        return hold("verify-email", `Workday ${host}: account created with the saved password; ${later}.`);
      case "verify-email":
        save({ account: "created" });
        event(`Workday ${host}: account created; Workday asks to verify the email.`);
        return verifyFlow(undefined, false);
      case "exists":
        return resetFlow(() => hold("exists", `Workday ${host}: Workday did not accept the saved password and says an account already exists for this email; ${NO_RESET}. ${YOURSELF}`, { account: "refused" }));
      case "no-answer":
        return hold("interrupted", `Workday ${host}: Workday did not accept the saved password, and ${outcome.detail ?? "the create-account submit got no answer"}, so the account was probably not created. ${YOURSELF}`);
      case "error":
        return workdayError("the create-account submit", outcome);
      case "password-refused":
        return hold("password-refused", `Workday ${host}: Workday refused the generated password; the agent does not try another. Create the account yourself with Open sign-in on the Workday accounts page.`, { account: "refused" });
      case "captcha":
        return hold("captcha", `Workday ${host}: after the create-account submit Workday shows a CAPTCHA, and the agent never solves CAPTCHAs. ${YOURSELF}`);
      default:
        return unexpected(outcome.detail);
    }
  };

  const screen = await safely(() => accountScreen());
  if (screen === "captcha") return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA, and the agent never solves CAPTCHAs. ${YOURSELF}`);
  if (screen === "other-method") return unexpected("a text-message, app or other sign-in method");
  if (screen === "other") return unexpected("a page the agent does not recognize");
  // The application is already showing: there is nothing to sign in to, and nothing is recorded.
  if (screen === "application" || screen === "job") return "signed-in";
  if (screen === "verify-email") {
    if (current?.password) return verifyFlow();
    return hold("verify-email", `Workday ${host}: verify the account email Workday sent you; the agent signs in again on a later pass.`);
  }

  if (refusedWithoutHold || resetDue) return resetFlow(() => hold("exists", `Workday ${host}: Workday refused the saved account; ${NO_RESET}. ${YOURSELF}`));
  if (current?.password && (current.account === "pending" || current.account === "created")) return signInFlow();
  if (mode === "sign-in") return unexpected("no saved password for this Workday site");

  // Create: the password is saved before it is typed anywhere.
  const password = generateWorkdayPassword();
  const stamp = now().toISOString();
  save({ email: runtime.email, password, account: "pending", hold: null, createdAt: stamp });
  const { outcome, termsLabel } = await safely(() => createAccount({ email: runtime.email, password }, host, runtime.accountWait));
  if (termsLabel) {
    event(`Workday ${host}: checked "${termsLabel}" on the create-account form, as part of your request that the agent create the account.`);
  }
  // "Already exists" or no answer: the account may exist with the password
  // just saved, so the agent signs in once with it (it resets one only
  // through Workday's forgot-password email and never submits the create
  // form again).
  const signInOnce = async (
    after: "exists" | "no-answer",
    createTimeout = "Workday did not answer the create-account submit within 60 seconds"
  ): Promise<"signed-in" | "created"> => {
    const exists = after === "exists";
    const signedIn: WorkdayAccountOutcome = await safely(() => signInToAccount({ email: runtime.email, password }, host, runtime.accountWait));
    switch (signedIn.result) {
      case "signed-in":
        connected(`The agent signed in to ${company}'s Workday with the saved account.`, exists
          ? `Workday ${host}: Workday said an account already exists for your email; the agent signed in with the saved password.`
          : `Workday ${host}: ${createTimeout}; the agent then signed in with the saved password, so the account exists.`);
        return "created";
      case "verify-email":
        save({ account: "created" });
        event(exists
          ? `Workday ${host}: Workday said an account already exists; signing in asks to verify the email.`
          : `Workday ${host}: ${createTimeout}; signing in shows the account exists and asks to verify the email.`);
        return verifyFlow();
      case "wrong-password":
      case "no-account":
        if (exists) {
          return resetFlow(() => hold("exists", `Workday ${host}: Workday says an account already exists for this email, and signing in once with the saved password did not work; ${NO_RESET}. ${YOURSELF}`, { account: "refused" }));
        }
        return hold("interrupted", `Workday ${host}: ${createTimeout}, and signing in once with the saved password did not work, so the account was probably not created. ${YOURSELF}`);
      case "locked":
        return hold("locked", `Workday ${host}: Workday says the account is locked or disabled; the agent does not try again. ${YOURSELF}`);
      case "captcha":
        return hold("captcha", `Workday ${host}: Workday shows a CAPTCHA, and the agent never solves CAPTCHAs. ${YOURSELF}`);
      case "error":
        return workdayError("the sign-in", signedIn);
      default: {
        const stopped = () => unexpected(`${exists ? "Workday said an account already exists" : createTimeout}, and the sign-in after it stopped (${signedIn.detail ?? "a page the agent does not recognize"})`);
        if (!exists && signedIn.result === "no-answer" && runtime.mailbox) return verifyFlow(stopped);
        return stopped();
      }
    }
  };
  switch (outcome.result) {
    case "signed-in":
      connected(`The agent created a Workday account for ${host} and signed in.`, created);
      return "created";
    case "created":
      save({ account: "created" });
      event(created);
      return signInFlow(false, true);
    case "verify-email":
      save({ account: "created" });
      event(`Workday ${host}: account created; Workday asks to verify the email.`);
      return verifyFlow();
    case "exists":
      return signInOnce("exists");
    case "no-answer":
      return signInOnce("no-answer", outcome.detail);
    case "error":
      return workdayError("the create-account submit", outcome);
    case "password-refused":
      return hold("password-refused", `Workday ${host}: Workday refused the generated password; the agent does not try another. Create the account yourself with Open sign-in on the Workday accounts page.`, { account: "refused" });
    case "captcha":
      return hold("captcha", `Workday ${host}: after the create-account submit Workday shows a CAPTCHA, and the agent never solves CAPTCHAs. ${YOURSELF}`);
    default:
      return unexpected(outcome.detail);
  }
}
