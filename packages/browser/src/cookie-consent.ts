import type { Page } from "playwright-core";

/**
 * Cookie consent, rejected first. One deterministic choice shared by every
 * path that meets a cookie banner (the posting's Apply entry in
 * handshake-executor.ts, the bounded navigation in site-navigation.ts, and
 * Oracle's email/PIN steps in ats/oracle-apply.ts): a reject control first
 * ("Reject All", "Decline", "I Decline", "I Reject", "I Do Not Consent",
 * OneTrust's #onetrust-reject-all-handler), then a necessary-only control
 * ("Necessary only", or "Confirm My Choices" when every optional group is
 * off), then a close or dismiss control. Never "Accept all", "Allow all",
 * "Got it", or a settings link. A banner that offers only accept gets no
 * click and stays as it is.
 *
 * Track 178: `dismissCookieConsent` with `acceptOnly` (only Oracle's email
 * and code steps pass it, under INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT, and
 * only when the notice covers the control the step must click) accepts a
 * notice whose controls offer no reject, necessary-only, or close choice;
 * never a marketing or newsletter opt-in (the manager's decision of
 * 2026-12-05).
 */

/**
 * Containers of cookie-consent managers (OneTrust, Cookiebot, TrustArc,
 * Usercentrics, Didomi, Cookie Consent, CookieScript, Complianz, CookieYes
 * (its legacy `#cookie-law-info-bar`, and its current banner
 * `.cky-consent-container`, opt-out center `.cky-modal`, and revisit button
 * `.cky-btn-revisit-wrapper`, captured 2026-11-28, Track 102)) and cookie
 * dialogs named as such. Cookie-specific on purpose: never a generic
 * `[id*="consent"]`, which would also match Jobvite's data-consent step and
 * an application's data-retention consent checkbox. The control reader in
 * handshake-executor.ts (collectControlsIn) and its submit finder
 * (findSubmitIndex), the navigation entry reader in site-navigation.ts,
 * stepped-form.ts, announcement-dialog.ts, and standing-dialog.ts keep
 * in-page copies of this list. A fast test (ats-classification.test.ts)
 * keeps every in-page copy equal to this list.
 */
export const COOKIE_CONSENT_ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i]';

/** A visible control inside a cookie-consent container, tagged `data-ia-consent="<index>"`. */
export type ConsentCandidate = {
  index: number;
  id: string;
  className: string;
  /** The control's innerText, aria-label, value, and title. */
  texts: string[];
  /** Whether every enabled checkbox of its container that is not a strictly-necessary group is unchecked. */
  optionalGroupsOff: boolean;
};

export type ConsentChoice = { index: number; kind: "reject" | "necessary" | "close"; text: string };

/** Track 178: an accept control on a notice that offers nothing else. */
export type AcceptChoice = { index: number; kind: "accept"; text: string };

/** Track 178: an accepted notice: the control clicked, the notice's heading, and its text. */
export type CookieAcceptance = AcceptChoice & { heading: string; notice: string };

export type CookieConsentOptions = { acceptOnly?: boolean };

/**
 * The visible controls of every cookie-consent container on the page, in
 * page order. Runs in the page, so every helper is declared here; the
 * roots string is the same list as COOKIE_CONSENT_ROOTS.
 */
export function collectConsentControlsIn(): ConsentCandidate[] {
  const ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i]';
  const NECESSARY_GROUP = /necessary|essential|required|strictly|C0001/i;
  for (const tagged of Array.from(document.querySelectorAll("[data-ia-consent]"))) tagged.removeAttribute("data-ia-consent");
  const shown = (element: Element): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const collapse = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  /** The outermost consent container holding the element: OneTrust's banner and preference center share #onetrust-consent-sdk. */
  const outermost = (element: Element): Element => {
    let top = element;
    for (let node: Element | null = element.parentElement; node; node = node.parentElement) {
      if (node.matches(ROOTS)) top = node;
    }
    return top;
  };
  const checkboxText = (box: HTMLInputElement): string => {
    const owner = box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : null;
    const labelledBy = (box.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    return [box.id, box.name, box.getAttribute("aria-label") ?? "", owner?.textContent ?? "", box.closest("label")?.textContent ?? "", labelledBy].join(" ");
  };
  const groupsOff = new Map<Element, boolean>();
  const optionalOff = (root: Element): boolean => {
    const known = groupsOff.get(root);
    if (known !== undefined) return known;
    const boxes = Array.from(root.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    const off = boxes.filter((box) => !box.disabled && !NECESSARY_GROUP.test(checkboxText(box))).every((box) => !box.checked);
    groupsOff.set(root, off);
    return off;
  };
  const seen = new Set<Element>();
  const candidates: ConsentCandidate[] = [];
  for (const root of Array.from(document.querySelectorAll(ROOTS))) {
    for (const element of Array.from(root.querySelectorAll('button, a[href], [role="button"], input[type="button"], input[type="submit"]'))) {
      if (seen.has(element)) continue;
      seen.add(element);
      if (!shown(element)) continue;
      if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
      const texts = [
        (element as HTMLElement).innerText ?? "",
        element.getAttribute("aria-label") ?? "",
        element instanceof HTMLInputElement ? element.value : "",
        element.getAttribute("title") ?? ""
      ].map(collapse).filter(Boolean);
      const index = candidates.length;
      element.setAttribute("data-ia-consent", String(index));
      candidates.push({
        index,
        id: element.id ?? "",
        className: typeof element.className === "string" ? element.className : element.getAttribute("class") ?? "",
        texts,
        optionalGroupsOff: optionalOff(outermost(element))
      });
    }
  }
  return candidates;
}

const NECESSARY = /^(?:(?:use|allow|accept)\s+)?(?:only\s+)?(?:strictly\s+)?(?:necessary|essential|required)(?:\s+cookies)?(?:\s+only)?$|^(?:only|strictly)\s+(?:necessary|essential|required)(?:\s+cookies)?$|^(?:necessary|essential|required)\s+only$/;
const REJECT = /^(?:i\s+)?(?:reject|decline|deny|refuse)(?:\s+all)?(?:\s+(?:optional|non-essential|additional|unnecessary))?(?:\s+cookies)?$|^(?:i\s+)?(?:do not|don't)\s+(?:accept|agree|consent)$|^continue without accepting$/;
const REJECT_IDS = new Set(["onetrust-reject-all-handler", "cybotcookiebotdialogbodybuttondecline"]);
const CONFIRM = /^(?:confirm my choices|save (?:my )?(?:preferences|choices|settings))$/;
const ACCEPT = /\b(?:accept|allow|agree|consent|i understand|got it|ok(?:ay)?)\b/;
const CLOSE = /^(?:close|dismiss|no thanks|×|✕|x)$/;
const ACCEPT_ONLY = /^(?:i\s+)?(?:accept|agree|consent|allow)(?:\s+all)?(?:\s+cookies)?$|^(?:ok(?:ay)?|got it|i understand)$/;
/** Wording of a marketing, newsletter, or messaging opt-in; "marketing cookies" alone is not one. */
const COOKIE_OPT_IN = /newsletter|subscri(?:be|ption)|mailing list|marketing (?:e-?mails?|communications?|messages?|offers?)|promotional|special offers|sign me up|text messages?|\bsms\b|opt[ -]?in/i;

function normalized(text: string): string {
  return text.replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The one consent control to click, or null: the first reject control in
 * page order, else the first necessary-only control (or "Confirm My Choices"
 * with every optional group off), else the first close or dismiss control
 * that does not accept. Never an accept, allow, settings, or preferences
 * control. Pure and deterministic.
 */
export function chooseConsentControl(candidates: ConsentCandidate[]): ConsentChoice | null {
  const ordered = [...candidates].sort((a, b) => a.index - b.index);
  let necessary: ConsentChoice | null = null;
  let close: ConsentChoice | null = null;
  for (const candidate of ordered) {
    const texts = candidate.texts.map(normalized).filter(Boolean);
    const id = candidate.id.toLowerCase();
    const cls = candidate.className.toLowerCase();
    const text = candidate.texts[0] ?? candidate.id;
    if (REJECT_IDS.has(id) || cls.includes("ot-pc-refuse-all-handler") || texts.some((entry) => REJECT.test(entry))) {
      return { index: candidate.index, kind: "reject", text };
    }
    if (id === "truste-consent-required" || texts.some((entry) => NECESSARY.test(entry))) {
      necessary ??= { index: candidate.index, kind: "necessary", text };
      continue;
    }
    // Checked only after reject and necessary-only matched nothing for this control.
    const accepts = texts.some((entry) => ACCEPT.test(entry)) || /accept|allow|agree/.test(id) || /accept|allow|agree/.test(cls);
    if (accepts) continue;
    if (candidate.optionalGroupsOff && texts.some((entry) => CONFIRM.test(entry))) {
      necessary ??= { index: candidate.index, kind: "necessary", text };
      continue;
    }
    if (id === "onetrust-close-btn-handler" || /(?:^|\s)banner-close-button(?:\s|$)/.test(cls)
      || texts.some((entry) => CLOSE.test(entry) || /\bclose\b/.test(entry))) {
      close ??= { index: candidate.index, kind: "close", text };
    }
  }
  return necessary ?? close;
}

/** Track 178: whether a cookie notice's text reads as a marketing, newsletter, or messaging opt-in. Pure. */
export function cookieNoticeOffersOptIn(text: string): boolean {
  return COOKIE_OPT_IN.test(text);
}

/**
 * Track 178: the accept control of a notice that offers nothing else, or
 * null. Only when chooseConsentControl found no reject, necessary-only, or
 * close control: the first control in page order whose text is a plain
 * accept ("Accept", "Accept all cookies", "I agree", "Allow all", "Got it",
 * "OK"), never a settings link, "Learn more", or a control whose text reads
 * as an opt-in. Pure and deterministic.
 */
export function chooseAcceptOnlyControl(candidates: ConsentCandidate[]): AcceptChoice | null {
  if (candidates.length === 0 || chooseConsentControl(candidates) !== null) return null;
  const ordered = [...candidates].sort((a, b) => a.index - b.index);
  for (const candidate of ordered) {
    const texts = candidate.texts.map(normalized).filter(Boolean);
    if (texts.some((entry) => ACCEPT_ONLY.test(entry)) && !texts.some((entry) => COOKIE_OPT_IN.test(entry))) {
      return { index: candidate.index, kind: "accept", text: candidate.texts[0] ?? "" };
    }
  }
  return null;
}

/**
 * Track 178: runs in the page. The heading and text of the outermost cookie
 * container (matching `input.roots`) holding the control tagged
 * `data-ia-consent="<index>"`: the first shown heading inside it, else its
 * aria-label, else the nearest dialog or region's aria-label; heading at most
 * 200 and text at most 300 characters. Empty strings when the control is
 * gone. Self-contained.
 */
export function readConsentNoticeIn(input: { index: number; roots: string }): { heading: string; notice: string } {
  const collapse = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  const control = document.querySelector(`[data-ia-consent="${input.index}"]`);
  if (!control) return { heading: "", notice: "" };
  let container: Element = control;
  for (let node: Element | null = control.parentElement; node; node = node.parentElement) {
    if (node.matches(input.roots)) container = node;
  }
  const shown = (element: Element): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const headingElement = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).find(shown);
  let heading = headingElement ? collapse((headingElement as HTMLElement).innerText ?? headingElement.textContent) : "";
  if (!heading) heading = collapse(container.getAttribute("aria-label"));
  if (!heading) heading = collapse(control.closest('[role="dialog"], [role="alertdialog"], [role="region"]')?.getAttribute("aria-label"));
  const notice = collapse((container as HTMLElement).innerText ?? container.textContent);
  return { heading: heading.slice(0, 200), notice: notice.slice(0, 300) };
}

/** esbuild's keepNames helper stand-in (see handshake-executor.ts ensureNameShim); copied so this file imports no executor code. */
const NAME_SHIM = "globalThis.__name = globalThis.__name || ((target) => target);";

/**
 * Rejects the page's cookie banner (main frame only) with the control
 * chooseConsentControl picks, clicked with a trusted click. Returns the
 * choice when the click went through; null when there is no banner, only
 * accept is offered, or the click failed. Never throws.
 */
export async function rejectCookieConsent(page: Page): Promise<ConsentChoice | null> {
  try {
    await page.evaluate(NAME_SHIM).catch(() => undefined);
    const candidates = await page.evaluate(collectConsentControlsIn).catch((): ConsentCandidate[] => []);
    const choice = chooseConsentControl(candidates);
    if (!choice) return null;
    await page.locator(`[data-ia-consent="${choice.index}"]`).first().click({ timeout: 3_000 });
    await page.waitForTimeout(300).catch(() => undefined);
    return choice;
  } catch {
    return null;
  }
}

/**
 * Track 178: rejectCookieConsent, and with `acceptOnly` (only Oracle's email
 * and code steps, under the data-consent setting, when the notice covers the
 * control they must click) the accept control of a notice that offers no
 * reject, necessary-only, or close choice, unless the notice's heading or
 * text reads as an opt-in. Returns the choice or the acceptance when its
 * click went through; null otherwise. Never throws.
 */
export async function dismissCookieConsent(page: Page, options: CookieConsentOptions = {}): Promise<ConsentChoice | CookieAcceptance | null> {
  const rejected = await rejectCookieConsent(page);
  if (rejected || !options.acceptOnly) return rejected;
  try {
    await page.evaluate(NAME_SHIM).catch(() => undefined);
    const candidates = await page.evaluate(collectConsentControlsIn).catch((): ConsentCandidate[] => []);
    const choice = chooseAcceptOnlyControl(candidates);
    if (!choice) return null;
    const { heading, notice } = await page.evaluate(readConsentNoticeIn, { index: choice.index, roots: COOKIE_CONSENT_ROOTS })
      .catch(() => ({ heading: "", notice: "" }));
    if (cookieNoticeOffersOptIn(`${heading} ${notice}`)) return null;
    await page.locator(`[data-ia-consent="${choice.index}"]`).first().click({ timeout: 3_000 });
    await page.waitForTimeout(300).catch(() => undefined);
    return { ...choice, heading, notice };
  } catch {
    return null;
  }
}
