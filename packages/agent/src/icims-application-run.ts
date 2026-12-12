import type { DatabaseSync } from "node:sqlite";

import {
  challengePause,
  hasIcimsApplication,
  hasIcimsSteps,
  icimsChallengeHandOff,
  icimsHostOf,
  icimsPostingPage,
  SubmissionChallenged,
  SubmissionHeld,
  walkIcimsApplication,
  type BrowserPage
} from "@internship-agent/browser";
import type { FillDecision, PauseRecord, StandingConsentSettings } from "@internship-agent/domain";

import { ensureIcimsAccount, type IcimsAccountRuntime } from "./icims-account-service";
import { getIcimsAccount } from "./icims-account-store";
import { IcimsAccountHeld } from "./run-errors";
import type { SteppedSite, SteppedSiteHold } from "./stepped-form-run";

/**
 * Track 115: iCIMS's application behind the account step, run with the
 * several-page machinery (stepped-form-run.ts) and iCIMS's own walk
 * (packages/browser/src/ats/icims-application.ts). Start walks right after
 * the account step (browser-orchestrator.ts runIcimsAccountStep); continue
 * and submit reopen the run's saved address, sign in again only with the
 * account the agent itself created and saved for the host (`signInOnly`:
 * never creating one there), enter iCIMS's content frame, and walk again. No
 * iCIMS confirmation page was captured, so the auto-submit policy's submit
 * there clicks only a control reading as the final submit and is held as a
 * possible submission until a receipt check (submission-mode.ts
 * uncapturedSiteRun).
 */

export type IcimsSiteInput = {
  database: DatabaseSync;
  jobId: string;
  company: string;
  applicationUrl: string;
  candidate: {
    email?: string | null; legalFirstName?: string | null; legalLastName?: string | null; phone?: string | null;
    addressRegion?: string | null; addressCountry?: string | null;
  } | null;
  runtime: IcimsAccountRuntime | null;
  standing: StandingConsentSettings;
  mode: "start" | "continue" | "submit";
};

export const ICIMS_SIGN_IN_FIELD = "icims-sign-in";

/** The safeguard pause a run gets when iCIMS asks to sign in again and the agent may not (modelled on submitTargetPause). */
export function icimsSignInPause(question: string): { decision: FillDecision; pause: PauseRecord } {
  const text = question.slice(0, 500);
  return {
    decision: { fieldId: ICIMS_SIGN_IN_FIELD, action: "pause", value: null, basis: null, reason: text, pause: { question: text, key: null, scope: null, safeguard: true } },
    pause: {
      fieldId: ICIMS_SIGN_IN_FIELD, label: "iCIMS sign-in", question: text, suggestedKey: null, suggestedScope: null,
      safeguard: true, sensitive: false, upload: false, status: "open", answer: null, draft: null
    }
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase() || url;
  } catch {
    return url;
  }
}

const NEEDS_ADAPTER = "An iCIMS run needs the application page adapter.";

/** iCIMS's rules for the several-page machinery (see the header). */
export function icimsSteppedSite(input: IcimsSiteInput): SteppedSite {
  const siteHost = icimsHostOf(input.applicationUrl) ?? "the iCIMS site";
  return {
    walk: (page, planStep, options) => (hasIcimsApplication(page) ? walkIcimsApplication(page, planStep, options) : Promise.reject(new Error(NEEDS_ADAPTER))),
    stepButtons: async (page) => {
      if (!hasIcimsApplication(page)) return { submit: false, next: null };
      const buttons = await page.icimsApplication.buttons();
      return { submit: buttons.submit !== null, next: buttons.next };
    },
    stopNote: ` \`pnpm icims:account --site ${siteHost}\` prints the saved password.`,
    prelude: async (page: BrowserPage): Promise<SteppedSiteHold | null> => {
      if (!hasIcimsSteps(page) || !hasIcimsApplication(page)) return { error: new Error(NEEDS_ADAPTER) };
      const host = icimsHostOf(page.url());
      if (!host) {
        return { error: new Error(`The run's saved address no longer opens an iCIMS page (${hostOf(page.url())}); nothing was filled. Finish this application in your own browser.`) };
      }
      if (icimsPostingPage(page.url()) && page.followApplyEntry) await page.followApplyEntry();
      const screen = await page.icims.screen().catch(() => "other" as const);
      if (screen !== "application") {
        const next = input.mode === "submit" ? "approve the run again" : "continue the run";
        const yourself = `Sign in at ${host} in the agent's browser (\`pnpm icims:account --site ${host}\` prints the saved password), then ${next}.`;
        const runtime = input.runtime;
        if (!runtime) {
          // No pause: the run is left as it is.
          return { error: new Error(`iCIMS ${host}: the application asks you to sign in again, and this ${input.mode} runs without the iCIMS account settings. ${yourself}`) };
        }
        let entry: ReturnType<typeof getIcimsAccount> = null;
        try {
          entry = getIcimsAccount(runtime.file, host);
        } catch {
          entry = null;
        }
        if (!(entry?.account === "created" && entry.password)) {
          const text = `iCIMS ${host}: the application asks you to sign in again, and no account the agent created is saved for ${host}; the agent signs in again only with its own saved account. ${yourself}`;
          if (input.mode === "submit") return { error: new SubmissionHeld(text), held: icimsSignInPause(text) };
          return { error: new IcimsAccountHeld(text) };
        }
        try {
          await ensureIcimsAccount(page, {
            database: input.database, jobId: input.jobId, applicationUrl: input.applicationUrl, company: input.company,
            candidate: {
              email: input.candidate?.email, legalFirstName: input.candidate?.legalFirstName,
              legalLastName: input.candidate?.legalLastName, phone: input.candidate?.phone,
              addressRegion: input.candidate?.addressRegion, addressCountry: input.candidate?.addressCountry
            },
            runtime, acceptDataConsent: input.standing.acceptDataConsent, signAttestations: input.standing.signAttestations,
            handOff: icimsChallengeHandOff(page), signInOnly: true
          });
        } catch (error) {
          if (!(error instanceof IcimsAccountHeld)) throw error;
          let captcha = false;
          try {
            captcha = getIcimsAccount(runtime.file, host)?.hold?.kind === "captcha";
          } catch {
            captcha = false;
          }
          const held = captcha ? challengePause({ kind: "hcaptcha", detail: `iCIMS's CAPTCHA on its sign-in at ${host}` }) : icimsSignInPause(error.message);
          if (input.mode !== "submit") return { error, ...(captcha ? { held } : {}) };
          return {
            error: captcha
              ? new SubmissionChallenged(`Before the walk iCIMS showed its CAPTCHA on the sign-in at ${host}. The agent never solves CAPTCHAs; solve it in the dashboard's CAPTCHAs tab, or finish this application in your own browser. The run is not marked submitted.`)
              : new SubmissionHeld(error.message),
            held
          };
        }
      }
      const entered = await page.icimsApplication.enter();
      if (entered === "foreign") {
        return { error: new Error(`iCIMS ${host}: iCIMS's application frame is on another host, which the agent never drives; nothing was filled. Finish this application in your own browser.`) };
      }
      return null;
    }
  };
}
