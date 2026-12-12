import type { Page } from "playwright-core";

import { createCandidateReads, stillUnsolved, type CandidateReads } from "../candidate-reads";
import { findVisibleChallengeIn } from "../challenge";
import { ensureNameShim } from "../handshake-executor";

/**
 * Track 229: Paycom's "Getting You Started" step in front of its application
 * (a dialog opened by the posting's Apply on paycomonline.net; its heading,
 * labels, field ids, Confirm Email markup, and "Continue To Application"
 * button captured from Roto's run <run id> on 2026-11-28; every page after
 * Continue To Application never captured). Deterministic, no model. The
 * agent types the saved legal name and email through the generic filler
 * (packages/agent/src/paycom-start-step.ts); this file only reads which
 * screen shows and clicks "Continue To Application" once. It never clicks
 * Sign In, Create Account, the dialog's close, or a cookie notice, never
 * types, never resends, and never solves a CAPTCHA. Nothing here logs or
 * returns page text or typed values. A password box is read only by
 * type="password": Paycom's text boxes carry autocomplete="new-password".
 */
export type PaycomStartScreen = "getting-started" | "password" | "code" | "captcha" | "other";

export type PaycomContinueResult =
  | { result: "moved" }
  | { result: "captcha"; clicked: boolean }
  | { result: "password" }
  | { result: "code" }
  | { result: "no-continue" }
  | { result: "still-shown" };

export type PaycomWaitOptions = { timeoutMs?: number; pollMs?: number };

export const PAYCOM_CONTINUE_MARK = "data-ia-paycom-continue";

/**
 * Runs in the page: "password" when a visible password box shows, "code"
 * when a visible box asks for a verification code, "getting-started" when
 * the page says "Getting You Started" and shows the Confirm Email box, and
 * "other" otherwise. Every helper is declared here.
 */
export function readPaycomScreenIn(root: Element): "getting-started" | "password" | "code" | "other" {
  const shown = (element: Element): boolean => {
    if (element.getClientRects().length === 0) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
  };
  const CODE = /\b(?:verification|security|one[- ]time|confirmation|access)[ _-]?code\b|\bpasscode\b/i;
  const CONFIRM = /^confirm e-?mail(?: address)?$/i;
  const labelText = (element: HTMLInputElement | HTMLTextAreaElement): string =>
    Array.from(element.labels ?? []).map((label) => label.textContent ?? "").join(" ");
  const boxes = Array.from(root.querySelectorAll("input, textarea"))
    .filter((element): element is HTMLInputElement | HTMLTextAreaElement => element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
    .filter((element) => !(element instanceof HTMLInputElement && element.type === "hidden") && shown(element));
  if (boxes.some((element) => element instanceof HTMLInputElement && element.type === "password")) return "password";
  const asksCode = boxes.some((element) => {
    if (element.getAttribute("autocomplete") === "one-time-code") return true;
    const words = [labelText(element), element.getAttribute("aria-label") ?? "", element.name, element.id, element.getAttribute("placeholder") ?? ""].join(" ");
    return CODE.test(words);
  });
  if (asksCode) return "code";
  const text = (root as HTMLElement).innerText ?? root.textContent ?? "";
  if (/\bGetting You Started\b/i.test(text)) {
    const confirm = boxes.some((element) => element.id === "confirmEmail" || element.name === "confirmEmail"
      || Array.from(element.labels ?? []).some((label) => CONFIRM.test((label.textContent ?? "").replace(/\s+/g, " ").trim().replace(/\s*\*$/, "").trim())));
    if (confirm) return "getting-started";
  }
  return "other";
}

/**
 * Runs in the page: tags the one visible, enabled control outside
 * cookie-consent containers that reads exactly "Continue To Application";
 * clears earlier tags. False when none or more than one matches. Every
 * helper is declared here.
 */
export function tagPaycomContinueIn(root: Element): boolean {
  // Same list as cookie-consent.ts COOKIE_CONSENT_ROOTS; copied because this runs in the page.
  const CONSENT_ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i]';
  // Same value as PAYCOM_CONTINUE_MARK; copied because this runs in the page.
  const MARK = "data-ia-paycom-continue";
  for (const tagged of Array.from(root.querySelectorAll(`[${MARK}]`))) tagged.removeAttribute(MARK);
  const matches: Element[] = [];
  for (const element of Array.from(root.querySelectorAll('button, input[type="submit"], [role="button"]'))) {
    if (element.closest(CONSENT_ROOTS)) continue;
    if (element.getClientRects().length === 0) continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") continue;
    if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
    const text = ((element as HTMLElement).innerText || (element instanceof HTMLInputElement ? element.value : "") || element.getAttribute("aria-label") || "")
      .replace(/\s+/g, " ").trim();
    if (/^continue to application$/i.test(text)) matches.push(element);
  }
  if (matches.length !== 1) return false;
  matches[0]!.setAttribute(MARK, "1");
  return true;
}

export type PaycomStartSteps = {
  /** Which screen shows: the Getting You Started step, a password or code box, a visible unsolved CAPTCHA, or something else. */
  screen(): Promise<PaycomStartScreen>;
  /** Clicks "Continue To Application" once and waits for what follows; never clicks anything else, never types. */
  continueToApplication(wait?: PaycomWaitOptions): Promise<PaycomContinueResult>;
};

export function paycomStartSteps(page: Page, reads: CandidateReads = createCandidateReads()): PaycomStartSteps {
  const challenge = async (): Promise<boolean> => {
    const seen = await page.evaluate(findVisibleChallengeIn).catch(() => null);
    return (await stillUnsolved(page, seen, reads).catch(() => null)) !== null;
  };
  const readScreen = (): Promise<"getting-started" | "password" | "code" | "other" | null> =>
    page.locator("body").evaluate(readPaycomScreenIn).catch(() => null);
  return {
    screen: async () => {
      await ensureNameShim(page).catch(() => undefined);
      if (await challenge()) return "captcha";
      return (await readScreen()) ?? "other";
    },
    continueToApplication: async (wait) => {
      const timeoutMs = wait?.timeoutMs ?? 20_000;
      const pollMs = wait?.pollMs ?? 250;
      await ensureNameShim(page).catch(() => undefined);
      if (await challenge()) return { result: "captcha", clicked: false };
      const tagged = await page.locator("body").evaluate(tagPaycomContinueIn).catch(() => false);
      if (!tagged) return { result: "no-continue" };
      try {
        await page.locator(`[${PAYCOM_CONTINUE_MARK}]`).first().click({ timeout: 10_000 });
      } catch {
        return { result: "no-continue" };
      }
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        await page.waitForLoadState("domcontentloaded").catch(() => undefined);
        await ensureNameShim(page).catch(() => undefined);
        if (await challenge()) return { result: "captcha", clicked: true };
        const screen = await readScreen();
        if (screen === "password") return { result: "password" };
        if (screen === "code") return { result: "code" };
        if (screen === "other") return { result: "moved" };
        if (Date.now() >= deadline) return { result: "still-shown" };
        await page.waitForTimeout(pollMs).catch(() => undefined);
      }
    }
  };
}
