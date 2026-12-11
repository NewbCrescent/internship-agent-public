import {
  challengePause,
  hasSmartRecruitersOneClick,
  isSmartRecruitersOneClickUrl,
  SubmissionChallenged,
  walkSmartRecruitersOneClick,
  type BrowserPage
} from "@internship-agent/browser";

import type { SteppedSite, SteppedSiteHold } from "./stepped-form-run";

/**
 * Track 210: SmartRecruiters' one-click application, run with the
 * several-page machinery (stepped-form-run.ts) and SmartRecruiters' own walk
 * (packages/browser/src/ats/smartrecruiters-oneclick.ts). Start walks from
 * startBrowserRun once the page shows a one-click field the agent reads;
 * continue and submit reopen the run's saved one-click address, wait for its
 * fields, and walk again. The saved run's suggested site type
 * (smartrecruiters) keeps it out of the auto-submit policy: the candidate
 * approves every SmartRecruiters submit. The fixture is modelled.
 */

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase() || url;
  } catch {
    return url;
  }
}

const NEEDS_ADAPTER = "A SmartRecruiters one-click run needs the application page adapter.";

/** SmartRecruiters' one-click rules for the several-page machinery (see the header). */
export function smartRecruitersSteppedSite(input: { mode: "start" | "continue" | "submit" }): SteppedSite {
  return {
    walk: (page, planStep, options) => (hasSmartRecruitersOneClick(page) ? walkSmartRecruitersOneClick(page, planStep, options) : Promise.reject(new Error(NEEDS_ADAPTER))),
    stepButtons: async (page) => {
      if (!hasSmartRecruitersOneClick(page)) return { submit: false, next: null };
      const buttons = await page.smartRecruitersOneClick.buttons();
      return { submit: buttons.submit !== null, next: buttons.next };
    },
    stopNote: " SmartRecruiters applications are never sent automatically.",
    prelude: async (page: BrowserPage): Promise<SteppedSiteHold | null> => {
      if (!hasSmartRecruitersOneClick(page)) return { error: new Error(NEEDS_ADAPTER) };
      if (!isSmartRecruitersOneClickUrl(page.url())) {
        return { error: new Error(`The run's saved address no longer opens SmartRecruiters' one-click application (${hostOf(page.url())}); nothing was filled. Finish this application in your own browser.`) };
      }
      const challenge = page.visibleChallenge ? await page.visibleChallenge().catch(() => null) : null;
      if (challenge) {
        const text = `Before the walk SmartRecruiters showed ${challenge.detail} at jobs.smartrecruiters.com. The agent never solves CAPTCHAs; finish this application in your own browser. The run is not marked submitted.`;
        return input.mode === "submit"
          ? { error: new SubmissionChallenged(text), held: challengePause(challenge) }
          : { error: new Error(text), held: challengePause(challenge) };
      }
      if (!(await page.smartRecruitersOneClick.waitForFields())) {
        return { error: new Error("SmartRecruiters' one-click application showed no field the agent reads; nothing was filled. Finish this application in your own browser.") };
      }
      page.smartRecruitersOneClick.enter();
      return null;
    }
  };
}
