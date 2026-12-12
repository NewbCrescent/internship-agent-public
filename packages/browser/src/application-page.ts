import type { Page } from "playwright-core";

import { icimsAccountSteps, type IcimsAccountSteps } from "./ats/icims-account";
import { icimsApplicationSteps, type IcimsApplicationSteps } from "./ats/icims-application";
import { passJobviteConsent, type JobviteConsentOutcome } from "./ats/jobvite-consent";
import { oracleApplySteps, type OracleApplySteps } from "./ats/oracle-apply";
import { paycomStartSteps, type PaycomStartSteps } from "./ats/paycom-start";
import { smartRecruitersOneClickSteps, type SmartRecruitersOneClickSteps } from "./ats/smartrecruiters-oneclick";
import { createCandidateReads } from "./candidate-reads";
import { rejectCookieConsent } from "./cookie-consent";
import { createPlaywrightPage, ensureNameShim, type BrowserPage } from "./handshake-executor";
import { advanceToApplicationForm, readClosedPostingNotice, readStepButtonsIn, type NavigationOutcome, type StepButtons } from "./site-navigation";
import { STEP_NEXT_MARK, tagStepNextIn } from "./stepped-form";

/**
 * The page adapter generic (non-Workday) runs open: the Playwright page plus
 * iCIMS's account steps and Jobvite's data-consent step, which the
 * orchestrator takes only when the candidate's settings allow it, Oracle
 * Cloud HCM's email and one-time-code step (ats/oracle-apply.ts), which the
 * orchestrator takes with the saved email and the candidate's own mailbox,
 * the bounded navigation toward an unrecognized site's form
 * (site-navigation.ts), and the page's step buttons and its several-page
 * steps (stepped-form.ts), (Track 115) iCIMS's application behind the
 * account step, read in its content frame (ats/icims-application.ts), and
 * (Track 210) SmartRecruiters' one-click application
 * (ats/smartrecruiters-oneclick.ts), and (Track 229) Paycom's "Getting You
 * Started" step (ats/paycom-start.ts).
 */
export type ApplicationPage = BrowserPage & {
  icims: IcimsAccountSteps;
  /** Track 115: iCIMS's application behind the account step (ats/icims-application.ts). */
  icimsApplication: IcimsApplicationSteps;
  /** Track 210: SmartRecruiters' one-click application (ats/smartrecruiters-oneclick.ts). */
  smartRecruitersOneClick: SmartRecruitersOneClickSteps;
  oracle: OracleApplySteps;
  /** Track 229: Paycom's Getting You Started step (ats/paycom-start.ts). */
  paycom: PaycomStartSteps;
  jobviteConsent(choose: (options: string[]) => string | null): Promise<JobviteConsentOutcome>;
  /** Walks toward the application form (reject cookies, guest, Apply, manual, continue; at most four entries). */
  advanceToApplicationForm(): Promise<NavigationOutcome>;
  /** Whether the page shows a submit control, and its "Next" control if any. */
  stepButtons(): Promise<StepButtons>;
  /** Clicks the step's own Next control (stepped-form.ts tagStepNextIn); false when none matched or the click failed. Never a submit control. */
  clickStepNext(text: string): Promise<boolean>;
  /** Rejects or takes necessary-only on a cookie banner (cookie-consent.ts). */
  rejectCookies(): Promise<unknown>;
  /** The closed-posting words on the page and its same-host frames (site-navigation.ts readClosedPostingNotice), or null. */
  postingClosedNotice(): Promise<string | null>;
  /** Track 114: inside a dashboard CAPTCHA session, the iCIMS, Oracle, and Jobvite adapters count a widget whose token control holds a value as gone (candidate-reads.ts). */
  useCandidateReads(): void;
};

export function createApplicationPage(page: Page): ApplicationPage {
  const reads = createCandidateReads();
  const base = createPlaywrightPage(page);
  return {
    ...base,
    icims: icimsAccountSteps(page, reads),
    // The spread copies closures over the same adapter state, so scoping through `base` scopes this adapter too.
    icimsApplication: icimsApplicationSteps(
      page,
      (selector) => (base.scopeToContentFrame ? base.scopeToContentFrame(selector) : Promise.resolve(false)),
      (mark) => base.setSubmitMark?.(mark)
    ),
    smartRecruitersOneClick: smartRecruitersOneClickSteps(page, (mark) => base.setSubmitMark?.(mark)),
    oracle: oracleApplySteps(page, reads),
    paycom: paycomStartSteps(page, reads),
    jobviteConsent: (choose) => passJobviteConsent(page, choose, { reads }),
    useCandidateReads: () => {
      reads.solvedWidgetsClear = true;
    },
    advanceToApplicationForm: () => advanceToApplicationForm(page),
    postingClosedNotice: () => readClosedPostingNotice(page),
    rejectCookies: () => rejectCookieConsent(page).catch(() => null),
    clickStepNext: async (text) => {
      try {
        await ensureNameShim(page);
        if (!(await page.locator("body").evaluate(tagStepNextIn, text))) return false;
        await page.locator(`[${STEP_NEXT_MARK}]`).first().click({ timeout: 10_000 });
        return true;
      } catch {
        return false;
      }
    },
    stepButtons: async () => {
      try {
        await ensureNameShim(page);
        return await page.locator("body").evaluate(readStepButtonsIn);
      } catch {
        // Unreadable: treated as a page with a submit control, so nothing stops on it.
        return { submit: true, next: null };
      }
    }
  };
}

/** Track 114: on a page in a dashboard CAPTCHA session, hands iCIMS's account-step CAPTCHA (read in the page and its content frame) to the candidate; null on any other page. */
export function icimsChallengeHandOff(page: BrowserPage & { icims: IcimsAccountSteps }): (() => Promise<"cleared" | "timed-out" | "cancelled" | "none">) | null {
  const read = page.icims.challenge;
  if (!page.handOffChallenge || !read) return null;
  return () => page.handOffChallenge!(() => read());
}

export function hasIcimsSteps(page: BrowserPage): page is BrowserPage & { icims: IcimsAccountSteps } {
  return "icims" in page;
}

export function hasOracleSteps(page: BrowserPage): page is BrowserPage & { oracle: OracleApplySteps } {
  return "oracle" in page;
}

export function hasPaycomSteps(page: BrowserPage): page is BrowserPage & { paycom: PaycomStartSteps } {
  return "paycom" in page;
}

export function hasJobviteConsent(page: BrowserPage): page is BrowserPage & { jobviteConsent(choose: (options: string[]) => string | null): Promise<JobviteConsentOutcome> } {
  return "jobviteConsent" in page;
}

export function hasSiteNavigation(page: BrowserPage): page is BrowserPage & { advanceToApplicationForm(): Promise<NavigationOutcome> } {
  return "advanceToApplicationForm" in page;
}

export function hasPostingClosedNotice(page: BrowserPage): page is BrowserPage & { postingClosedNotice(): Promise<string | null> } {
  return "postingClosedNotice" in page;
}

export function hasStepButtons(page: BrowserPage): page is BrowserPage & { stepButtons(): Promise<StepButtons> } {
  return "stepButtons" in page;
}
