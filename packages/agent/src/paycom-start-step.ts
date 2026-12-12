import type { DatabaseSync } from "node:sqlite";

import { getJobPosting, logApplicationEvent } from "@internship-agent/db";
import {
  hasPaycomSteps,
  isPaycomGettingStartedStep,
  paycomStartFields,
  recognizeCurrentForm,
  type BrowserPage,
  type PaycomWaitOptions
} from "@internship-agent/browser";
import type { RecognizedForm } from "@internship-agent/domain";

/**
 * Track 229: Paycom's "Getting You Started" step (paycomonline.net), taken in
 * start, continue, and submit right after Oracle's email step. Only the
 * candidate's saved legal first name, legal last name, and email are typed
 * (the email in both email boxes), read back, and "Continue To Application"
 * is clicked once (packages/browser/src/ats/paycom-start.ts); the generic
 * flow then reads and fills the form behind it. A password box (an account
 * with a password) or a verification-code box stops as the candidate's
 * account stop, a CAPTCHA as a site safeguard, and anything else with a fixed
 * reason. Reasons and the timeline entry carry only the host, never the
 * name or the email. Nothing here writes to the console.
 */
export type PaycomStartOutcome = { kind: "not-shown" } | { kind: "passed"; form: RecognizedForm } | { kind: "stopped"; reason: string };

/** The fixed stop reasons (pipeline-scoreboard.ts and application-holds.ts classify the account and code ones as the candidate's). */
export const paycomStopReasons = {
  account: (host: string): string =>
    `Paycom at ${host} asks you to create an account with a password before its application; the agent never creates Paycom accounts or signs in, so nothing else was entered. Apply in your own browser.`,
  code: (host: string): string =>
    `Paycom at ${host} asks for a verification code it emailed you before its application; the agent does not enter Paycom codes, so nothing else was entered. Apply in your own browser.`,
  profile: (host: string, missing: string[]): string =>
    `Paycom at ${host} asks for your legal first and last name and email before its application, and your profile has no ${new Intl.ListFormat("en-US", { type: "conjunction" }).format(missing)}. Add it on the profile page, then start the run again.`,
  captchaBefore: (host: string): string =>
    `Paycom at ${host} shows a CAPTCHA on its Getting You Started step; the agent never solves CAPTCHAs, so nothing was sent. Apply in your own browser.`,
  captchaAfter: (host: string): string =>
    `Paycom at ${host} showed a CAPTCHA after Continue To Application; the agent never solves CAPTCHAs. Apply in your own browser.`,
  unexpected: (host: string): string =>
    `Paycom at ${host}: its Getting You Started step did not show the expected name and email boxes, so nothing was typed. Apply in your own browser.`,
  notTyped: (host: string): string =>
    `Paycom at ${host}: its Getting You Started boxes did not take your saved name and email, so nothing was sent. Apply in your own browser.`,
  noContinue: (host: string): string =>
    `Paycom at ${host}: its Getting You Started step showed no single Continue To Application button that could be clicked, so nothing was sent. Apply in your own browser.`,
  stuck: (host: string): string =>
    `Paycom at ${host} did not move past its Getting You Started step after Continue To Application; nothing else was entered. Apply in your own browser.`
};

/** The timeline line for a passed Getting You Started step (no values). */
export function paycomStartPassedEvent(host: string): string {
  return `Passed Paycom's Getting You Started step at ${host}: typed your saved legal first name, legal last name, and email (in both email boxes) and clicked "Continue To Application" once.`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase() || "the Paycom site";
  } catch {
    return "the Paycom site";
  }
}

/**
 * Takes Paycom's Getting You Started step when the page shows it and has
 * Paycom's steps (page.paycom). Resolves not-shown otherwise (the caller's
 * siteWallReason stop stays), passed with the form behind the step, or
 * stopped with a fixed reason.
 */
export async function passPaycomStartStep(
  database: DatabaseSync,
  page: BrowserPage,
  form: RecognizedForm,
  input: {
    jobId: string;
    candidate: { legalFirstName?: string | null; legalLastName?: string | null; email?: string | null } | null | undefined;
    wait?: PaycomWaitOptions;
  }
): Promise<PaycomStartOutcome> {
  if (!isPaycomGettingStartedStep(page.url(), form.fields) || !hasPaycomSteps(page)) return { kind: "not-shown" };
  const host = hostOf(page.url());
  const stopped = (reason: string): PaycomStartOutcome => ({ kind: "stopped", reason });
  const firstName = input.candidate?.legalFirstName?.trim() ?? "";
  const lastName = input.candidate?.legalLastName?.trim() ?? "";
  const email = input.candidate?.email?.trim() ?? "";
  const missing = [
    ...(firstName ? [] : ["legal first name"]),
    ...(lastName ? [] : ["legal last name"]),
    ...(email ? [] : ["email"])
  ];
  if (missing.length > 0) return stopped(paycomStopReasons.profile(host, missing));

  const screen = await page.paycom.screen();
  if (screen === "captcha") return stopped(paycomStopReasons.captchaBefore(host));
  if (screen === "password") return stopped(paycomStopReasons.account(host));
  if (screen === "code") return stopped(paycomStopReasons.code(host));
  if (screen === "other") return stopped(paycomStopReasons.unexpected(host));

  const fields = paycomStartFields(form.fields);
  if (!fields) return stopped(paycomStopReasons.unexpected(host));
  const values: Array<[string, string, boolean]> = [
    [fields.firstName.id, firstName, false],
    [fields.lastName.id, lastName, false],
    [fields.email.id, email, true],
    [fields.confirmEmail.id, email, true]
  ];
  try {
    await page.fillField(fields.firstName, firstName);
    await page.fillField(fields.lastName, lastName);
    await page.fillField(fields.email, email);
    await page.fillField(fields.confirmEmail, email);
  } catch {
    return stopped(paycomStopReasons.notTyped(host));
  }
  if (page.readFields) {
    let read: Awaited<ReturnType<NonNullable<BrowserPage["readFields"]>>>;
    try {
      read = await page.readFields();
    } catch {
      return stopped(paycomStopReasons.notTyped(host));
    }
    // A box gone from the page, or showing another value, did not take the value. The real page's read-back
    // (collectControlsIn) reports no value for a plain text box, so a box read without a value is not compared.
    const kept = values.every(([id, value, caseless]) => {
      const field = read.find((candidate) => candidate.id === id);
      if (!field) return false;
      const current = field.currentValue?.trim();
      if (current === undefined) return true;
      return caseless ? current.toLowerCase() === value.toLowerCase() : current === value;
    });
    if (!kept) return stopped(paycomStopReasons.notTyped(host));
  }

  const result = await page.paycom.continueToApplication(input.wait);
  switch (result.result) {
    case "captcha":
      return stopped(result.clicked ? paycomStopReasons.captchaAfter(host) : paycomStopReasons.captchaBefore(host));
    case "password":
      return stopped(paycomStopReasons.account(host));
    case "code":
      return stopped(paycomStopReasons.code(host));
    case "no-continue":
      return stopped(paycomStopReasons.noContinue(host));
    case "still-shown":
      return stopped(paycomStopReasons.stuck(host));
    default: {
      const status = getJobPosting(database, input.jobId)?.status ?? "READY_FOR_REVIEW";
      logApplicationEvent(database, { jobId: input.jobId, fromStatus: status, toStatus: status, detail: paycomStartPassedEvent(host) });
      return { kind: "passed", form: await recognizeCurrentForm(page) };
    }
  }
}
