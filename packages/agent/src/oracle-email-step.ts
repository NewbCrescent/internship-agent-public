import type { DatabaseSync } from "node:sqlite";

import { getJobPosting, logApplicationEvent } from "@internship-agent/db";
import {
  hasOracleSteps,
  isOracleCandidateExperienceUrl,
  isOracleEasyApplyFormPath,
  OracleApplyStepError,
  recognizeCurrentForm,
  siteWallReason,
  type BrowserPage,
  type OracleApplyScreen,
  type OracleCookieAcceptance,
  type OracleCookieConsent,
  type OracleWaitOptions
} from "@internship-agent/browser";
import { standingStatementDecision, type RecognizedForm, type StandingBasisSetting, type StandingConsentSettings } from "@internship-agent/domain";

import { gmailMailboxFactory, gmailSettings } from "./gmail-mailbox";
import { companyMailDomains, ORACLE_CODE_TIMEOUT_MS, pollOracleVerificationCode, type OracleCodeResult } from "./oracle-verification-mail";
import { MailboxUnavailable, type VerificationMailboxFactory } from "./workday-verification-mail";

/**
 * Oracle Cloud HCM Candidate Experience's email step, taken in start,
 * continue, and submit: the saved email is typed, the terms box is accepted
 * only under the standing settings (logged with its exact text), and a
 * one-time code Oracle emails is read from the candidate's own mailbox
 * (oracle-verification-mail.ts) and typed once, never resent. Every stop
 * names what happened in a fixed sentence carrying only the host, the terms
 * statement, a fixed mailbox phrase, or a path; never the email or the code.
 * Nothing here writes to the console. An application section page
 * (`/apply/section/N`) is read only once Oracle has drawn its form
 * (`oracle.formReady`), whether the email step led there or the run opened
 * it (Track 63: Oracle draws its blocks after the page loads).
 * Track 114: in a dashboard CAPTCHA session a CAPTCHA on the email step goes to the candidate and the step continues; Next is never clicked again.
 * Track 120: Oracle's Easy Apply application (`/job/<id>/easy-apply`) is recognized after the email (and any code) step, or when the run opens there.
 * Track 142: the flow is awaited until drawn, then Oracle's own link to its standard application is followed once and the standard form returned; with no link, or a link that does not open the form, the step stops with a fixed reason (captured).
 * Track 178: a cookie notice covering Next or Verify that offers only accept is accepted under the data-consent setting (never in manual checklist mode or with the setting off), each acceptance logged with its button, heading, and notice text (oracleCookieAcceptedEvent).
 */
export type OracleEmailStepSettings = {
  mailbox: VerificationMailboxFactory | null;
  /** The address the mailbox reads (INTERNSHIP_AGENT_GMAIL_ADDRESS). */
  mailboxAddress: string | null;
  codeWait?: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> };
  stepWait?: OracleWaitOptions;
};

/** The Gmail mailbox from INTERNSHIP_AGENT_GMAIL_* and its address (both null when unset). */
export function oracleEmailStepSettings(env: Record<string, string | undefined> = process.env): OracleEmailStepSettings {
  return { mailbox: gmailMailboxFactory(env), mailboxAddress: gmailSettings(env)?.address ?? null };
}

export type OracleEmailStepOutcome = { kind: "not-shown" } | { kind: "passed"; form: RecognizedForm } | { kind: "stopped"; reason: string };

const SETTING_WORDS: Record<StandingBasisSetting, string> = {
  accept_data_consent: "Accepted data consent",
  sign_attestations: "Accepted attestation",
  both: "Accepted data consent and attestation"
};

function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return "the Oracle site"; }
}

/** (Track 178) The timeline line for a cookie notice accepted under the data-consent setting on Oracle's email or code step. */
export function oracleCookieAcceptedEvent(host: string, accepted: OracleCookieAcceptance): string {
  const control = accepted.control === "verify" ? "code step's Verify" : "email step's Next";
  const step = accepted.control === "verify" ? "code step" : "email step";
  return `Accepted data consent: '${accepted.text}' on the cookie notice "${accepted.heading || "without a heading"}" covering the ${control} (Oracle Cloud HCM ${step} at ${host}; the notice offered no reject, necessary-only, or close choice). Notice text: '${accepted.notice}'`.slice(0, 1_000);
}

function pathOf(url: string): string {
  try { return new URL(url).pathname; } catch { return "an unreadable address"; }
}

const alreadyAppliedReason = (host: string): string =>
  `Oracle Cloud HCM at ${host} says you already applied to this job; nothing was submitted. Check the application on the site.`;

/**
 * Track 142: Oracle's Easy Apply application. Waits (without clicking) until
 * the flow is drawn, then follows Oracle's own link to its standard
 * application once and returns the standard form once drawn. Nothing is
 * typed, uploaded, or accepted inside the flow. With no link the step stops
 * with `stopReason()`; a link that does not open the form stops with its own
 * fixed reason; an already-applied screen stops as already applied.
 */
async function passOracleEasyApply(
  database: DatabaseSync,
  page: BrowserPage,
  input: { jobId: string; wait: OracleWaitOptions | undefined; stopReason: () => string }
): Promise<OracleEmailStepOutcome> {
  if (!hasOracleSteps(page)) return { kind: "stopped", reason: input.stopReason() };
  const host = hostOf(page.url());
  const ready = await page.oracle.easyApplyReady(input.wait);
  if (!ready) {
    const screen = await page.oracle.screen();
    if (screen === "already-applied") return { kind: "stopped", reason: alreadyAppliedReason(host) };
    return { kind: "stopped", reason: input.stopReason() };
  }
  const opened = await page.oracle.openStandardApplication(input.wait);
  if (opened.result === "no-link") return { kind: "stopped", reason: input.stopReason() };
  if (opened.result === "not-opened") {
    if (opened.screen === "already-applied") return { kind: "stopped", reason: alreadyAppliedReason(host) };
    return {
      kind: "stopped",
      reason: `Oracle Cloud HCM at ${host}: the link from its Easy Apply application to its standard application did not open the application form (at ${pathOf(page.url())}); nothing was entered. Apply in your own browser.`
    };
  }
  const status = getJobPosting(database, input.jobId)?.status ?? "READY_FOR_REVIEW";
  logApplicationEvent(database, {
    jobId: input.jobId, fromStatus: status, toStatus: status,
    detail: `Opened the standard application from Oracle's Easy Apply application (Oracle Cloud HCM at ${host})`.slice(0, 1_000)
  });
  await page.oracle.formReady(input.wait);
  return { kind: "passed", form: await recognizeCurrentForm(page) };
}

/**
 * Takes Oracle's email step when the page shows it (siteWallReason) and has
 * Oracle's steps. Resolves not-shown otherwise (the caller's email-step stop
 * stays), passed with the form behind the step, or stopped with the reason.
 * Track 120: only on an Oracle Candidate Experience address, so another
 * site's wall (Paycom's Getting You Started step) keeps its own stop.
 */
export async function passOracleEmailStep(
  database: DatabaseSync,
  page: BrowserPage,
  form: RecognizedForm,
  input: {
    jobId: string;
    company: string;
    candidateEmail: string | null | undefined;
    standing: StandingConsentSettings;
    settings: OracleEmailStepSettings | null | undefined;
    /** The posting's own URLs (its careers page): their domains may send the code (companyMailDomains). */
    companySites?: ReadonlyArray<string | null | undefined>;
  }
): Promise<OracleEmailStepOutcome> {
  // Already at a section page (a signed-in Oracle session skips the email step): its form is read once drawn.
  if (hasOracleSteps(page) && isOracleCandidateExperienceUrl(page.url()) && /\/apply\/section\/\d+(?:\/|$)/.test(pathOf(page.url()))) {
    await page.oracle.formReady(input.settings?.stepWait);
    return { kind: "passed", form: await recognizeCurrentForm(page) };
  }
  // Track 120: Oracle's Easy Apply application (a signed-in session may open it directly); Track 142: its standard-application link is followed, nothing is typed in the flow.
  if (isOracleCandidateExperienceUrl(page.url()) && isOracleEasyApplyFormPath(pathOf(page.url()))) {
    return passOracleEasyApply(database, page, {
      jobId: input.jobId,
      wait: input.settings?.stepWait,
      stopReason: () => `Oracle Cloud HCM at ${hostOf(page.url())} shows its Easy Apply application (at ${pathOf(page.url())}), which the agent does not fill yet, so nothing was entered. Apply in your own browser.`
    });
  }
  // Track 120: only on an Oracle Candidate Experience address; siteWallReason also names Paycom's Getting You Started
  // step, which the orchestrator stops on with its own reason.
  if (!isOracleCandidateExperienceUrl(page.url()) || siteWallReason(page.url(), form.fields) === null || !hasOracleSteps(page) || input.settings === null) return { kind: "not-shown" };
  const settings = input.settings ?? oracleEmailStepSettings(process.env);
  const host = hostOf(page.url());
  const stopped = (reason: string): OracleEmailStepOutcome => ({ kind: "stopped", reason });
  const email = input.candidateEmail?.trim() ?? "";
  if (!email) {
    return stopped(`Oracle Cloud HCM at ${host} asks for your email first, and your profile has no email. Add it on the profile page, then start the run again.`);
  }
  if (!settings.mailbox || !settings.mailboxAddress) {
    return stopped(`Oracle Cloud HCM at ${host} asks for your email and may email you a one-time code, and the agent has no mailbox to read it from (INTERNSHIP_AGENT_GMAIL_ADDRESS and INTERNSHIP_AGENT_GMAIL_APP_PASSWORD). Nothing was typed. Apply in your own browser, or set up the mailbox.`);
  }
  if (settings.mailboxAddress.trim().toLowerCase() !== email.toLowerCase()) {
    return stopped(`Oracle Cloud HCM at ${host} would email its one-time code to your profile email, which is not the mailbox the agent reads (INTERNSHIP_AGENT_GMAIL_ADDRESS). Nothing was typed. Apply in your own browser.`);
  }

  // Track 178: a cookie notice covering Next or Verify that offers only accept is accepted under the data-consent setting (the manager's decision of 2026-12-05), each acceptance logged with its exact text.
  const cookies: OracleCookieConsent = {
    acceptOnly: input.standing.acceptDataConsent,
    onAccepted: (accepted) => {
      const status = getJobPosting(database, input.jobId)?.status ?? "READY_FOR_REVIEW";
      logApplicationEvent(database, { jobId: input.jobId, fromStatus: status, toStatus: status, detail: oracleCookieAcceptedEvent(host, accepted) });
    }
  };
  // The setting that covered the terms statement, for the timeline entry.
  const covered: { setting: StandingBasisSetting | null } = { setting: null };
  const accept = (statement: string): boolean => {
    const decision = standingStatementDecision(statement, input.standing);
    if (decision.verdict === "accept") {
      covered.setting = decision.setting;
      return true;
    }
    return false;
  };
  // Track 114: a CAPTCHA handed to the candidate in a dashboard session (at most two turns); the agent never touches it.
  let handoffs = 0;
  const solved = async (): Promise<boolean> => {
    if (!page.handOffChallenge || handoffs >= 2) return false;
    handoffs += 1;
    return (await page.handOffChallenge().catch(() => "cancelled" as const)) === "cleared";
  };
  /** The screen once Oracle has answered after the candidate's turn; clicks nothing. */
  const settledScreen = async (): Promise<OracleApplyScreen> => {
    const pollMs = settings.stepWait?.pollMs ?? 250;
    const deadline = Date.now() + (settings.stepWait?.timeoutMs ?? 30_000);
    for (;;) {
      const screen = await page.oracle.screen();
      if ((screen !== "loading" && screen !== "captcha") || Date.now() >= deadline) return screen;
      await new Promise<void>((resolve) => setTimeout(resolve, pollMs));
    }
  };
  type EmailResult = Awaited<ReturnType<typeof page.oracle.submitEmail>>;
  const submit = async (): Promise<EmailResult | OracleEmailStepOutcome> => {
    try {
      return await page.oracle.submitEmail(email, accept, settings.stepWait, cookies);
    } catch (error) {
      if (error instanceof OracleApplyStepError) return stopped(`Oracle Cloud HCM at ${host}: ${error.message}; nothing was submitted. Apply in your own browser.`);
      return stopped(`Oracle Cloud HCM at ${host}: its email step could not be completed; nothing was submitted. Apply in your own browser.`);
    }
  };
  let submitted = await submit();
  // The CAPTCHA showed on the email step before anything was typed, so taking the step again is the normal flow.
  while (!("kind" in submitted) && submitted.result === "captcha" && (await solved())) submitted = await submit();
  if ("kind" in submitted) return submitted;
  const result: EmailResult = submitted;
  if (result.result === "terms-declined") {
    return stopped(`Oracle Cloud HCM at ${host} asks you to accept "${result.statement || "its terms box"}" before applying, and your standing data-consent setting does not cover it, so nothing was typed. Apply in your own browser.`);
  }
  if (result.result === "captcha") {
    return stopped(`Oracle Cloud HCM at ${host} shows a CAPTCHA on its email step; the agent never solves CAPTCHAs, so nothing was typed. Apply in your own browser.`);
  }
  if (result.result === "unexpected") {
    return stopped(`Oracle Cloud HCM at ${host}: its email step did not show the expected email box and Next button, so nothing was typed. Apply in your own browser.`);
  }
  if (result.accepted !== null && covered.setting !== null) {
    const status = getJobPosting(database, input.jobId)?.status ?? "READY_FOR_REVIEW";
    logApplicationEvent(database, {
      jobId: input.jobId, fromStatus: status, toStatus: status,
      detail: `${SETTING_WORDS[covered.setting]}: '${result.accepted}' (Oracle Cloud HCM email step at ${host})`.slice(0, 1_000)
    });
  }
  if (result.result === "stuck") {
    return stopped(`Oracle Cloud HCM at ${host} did not move past its email step after Next${result.detail ? ` ("${result.detail}")` : ""}; nothing else was entered. Apply in your own browser.`);
  }

  const afterStep = async (screen: OracleApplyScreen): Promise<OracleEmailStepOutcome> => {
    switch (screen) {
      case "form":
        await page.oracle.formReady(settings.stepWait);
        return { kind: "passed", form: await recognizeCurrentForm(page) };
      case "identity":
        return stopped(`Oracle Cloud HCM at ${host} asks you to confirm your identity for this email (last name, date of birth, email, or phone) before the application; the agent does not answer that step. Apply in your own browser.`);
      case "already-applied":
        return stopped(alreadyAppliedReason(host));
      case "captcha":
        return stopped(`Oracle Cloud HCM at ${host} showed a CAPTCHA after its email step; the agent never solves CAPTCHAs. Apply in your own browser.`);
      case "easy-apply":
        return passOracleEasyApply(database, page, {
          jobId: input.jobId,
          wait: settings.stepWait,
          stopReason: () => `Oracle Cloud HCM at ${host} opened its Easy Apply application after the email step (at ${pathOf(page.url())}), which the agent does not fill yet; nothing else was entered. Apply in your own browser.`
        });
      default:
        return stopped(`Oracle Cloud HCM at ${host} showed a step after its email step that the agent does not recognize (at ${pathOf(page.url())}); nothing else was entered. Apply in your own browser.`);
    }
  };

  let screen = result.screen;
  if (screen === "captcha" && (await solved())) screen = await settledScreen();
  if (screen !== "pin") return afterStep(screen);

  let found: OracleCodeResult;
  try {
    found = await pollOracleVerificationCode(settings.mailbox, { host, company: input.company, companyDomains: companyMailDomains(input.companySites ?? []), since: result.clickedAt }, settings.codeWait ?? {});
  } catch (error) {
    const phrase = error instanceof MailboxUnavailable ? error.message : "the mailbox could not be read";
    return stopped(`Oracle Cloud HCM at ${host} emailed you a one-time code, and the mailbox could not be read (${phrase}), so none was entered. Start the run again later, or apply in your own browser.`);
  }
  if (found.kind === "none") {
    const minutes = Math.max(1, Math.round((settings.codeWait?.timeoutMs ?? ORACLE_CODE_TIMEOUT_MS) / 60_000));
    return stopped(`Oracle Cloud HCM at ${host} emailed you a one-time code, and none arrived in your mailbox within ${minutes} minutes, so none was entered. Start the run again later, or apply in your own browser.`);
  }
  if (found.kind === "ambiguous") {
    return stopped(`Oracle Cloud HCM at ${host} emailed you a one-time code, and more than one code arrived, so none was entered. Apply in your own browser.`);
  }
  const entered = await page.oracle.enterCode(found.code, settings.stepWait, cookies);
  switch (entered.result) {
    case "wrong-code":
      return stopped(`Oracle Cloud HCM at ${host} did not accept the emailed code. The agent does not try again (Oracle locks the email after repeated wrong codes); apply in your own browser.`);
    case "not-entered":
      return stopped(`Oracle Cloud HCM at ${host}: its code boxes did not take the emailed code, so nothing was verified. Apply in your own browser.`);
    case "stuck":
      return stopped(`Oracle Cloud HCM at ${host} did not move past its code step after Verify; nothing else was entered. Apply in your own browser.`);
    default: {
      let next = entered.screen;
      if (next === "captcha" && (await solved())) next = await settledScreen();
      return afterStep(next);
    }
  }
}
