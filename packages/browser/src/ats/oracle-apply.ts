import type { Page } from "playwright-core";

import { createCandidateReads, stillUnsolved, type CandidateReads } from "../candidate-reads";
import { findVisibleChallengeIn } from "../challenge";
import { dismissCookieConsent, rejectCookieConsent } from "../cookie-consent";
import { ensureNameShim } from "../handshake-executor";
import type { StopPartTarget } from "../stop-evidence";

/**
 * Oracle Cloud HCM Candidate Experience's email and one-time-code (PIN)
 * screens, in front of its application form. The markup is derived from
 * Oracle's public Candidate Experience bundle (static.oracle.com
 * oj-hcm-ce 2610.17: the email-verification, legal-disclaimer, pin-code,
 * candidate-verification, and apply-flow-pagination templates) and from a
 * read-only capture of two tenants' email steps on 2026-11-24; the PIN,
 * identity, and already-applied screens were never captured. Deterministic,
 * no model. The step types into nothing but the `primary-email` box and the
 * PIN boxes; it never clicks Resend, Cancel, the terms link, "keep me signed
 * in", the SMS toggle, or anything on an identity or already-applied screen,
 * and it never solves a CAPTCHA. The emailed code is never logged, returned,
 * or put in an error.
 *
 * Track 63: some tenants ask for the email on the job page itself (the
 * body's `data-route` is "job-details.quick-email-verification", "What's
 * your email?"; route and text captured from a run trace on 2026-11-27, the
 * markup modelled), with a Next that may sit outside the email box's form
 * and stay disabled until the email and terms are given. A section page is
 * read only once its form controls are drawn and steady (`formReady`): Oracle
 * draws its blocks after the page loads, and its "Import your profile" box
 * comes first (2026-11-27 stop captures).
 *
 * Track 120: the live quick email step (captured read-only 2026-12-01) sits
 * at `/job/<id>/easy-apply/email`, with its Next as the email form's own
 * footer submit. A Next partly under an accept-only cookie notice is clicked
 * once at a point of it the page shows, never the notice. Oracle's Easy Apply
 * flow (`/job/<id>/easy-apply` and its block pages
 * `/easy-apply/section/N/block/M`) is its own screen, and
 * `/easy-apply/submission-exists` and `.quick-apply-flow-already-applied` are
 * already-applied (routes and templates from Oracle's public CE bundle
 * 2607.26).
 *
 * Track 126: `submitEmail` (after `terms-declined`) and `clickVisible`
 * (when `visiblePointIn` finds no uncovered point on Next or Verify) run
 * reject-first cookie dismissal (`rejectCookieConsent`) so direct-entry or
 * late-rendered cookie banners are rejected before clicking Next or Verify,
 * never clicking Accept.
 *
 * Track 178: under the data-consent setting (the `cookies` argument of
 * `submitEmail` and `enterCode`), a cookie notice that leaves Next or Verify
 * no uncovered point, or still covers it after a refused click, and offers
 * no reject, necessary-only, or close control is accepted once
 * (`dismissCookieConsent` with `acceptOnly`; never a marketing or newsletter
 * opt-in), reported through `onAccepted`, and the click is tried once more.
 * With the setting off nothing is accepted and the step fails as before (the
 * manager's decision of 2026-12-05, Worthington's ACCEPT-only notice).
 *
 * Track 142: the live stop capture of 2026-12-02 (Worthington, job <run id>)
 * showed only the Easy Apply flow's undrawn shell, taken about 10 ms after
 * the address changed. `easyApplyReady` now waits, without clicking, until
 * the flow is drawn, and `openStandardApplication` clicks Oracle's own link
 * from the flow to its standard application once (`a.quick-apply-flow__manually--link`
 * in the `quick-apply-flow-pagination` and `quick-profile-import` templates
 * of Oracle's public CE bundle 2607.26, route "apply-flow" at
 * `/apply/section/1`), chosen by class, never by text. The link step is
 * modelled until a live run confirms it.
 */
export type OracleApplyScreen = "email" | "pin" | "identity" | "already-applied" | "captcha" | "loading" | "form" | "easy-apply" | "other";

/** How long to wait for Oracle's answer to Next or Verify: by default 30 s, checked every 250 ms. */
export type OracleWaitOptions = { timeoutMs?: number; pollMs?: number };

export type OracleInspection = {
  /** Visible `input[id^="primary-email"]` (else visible `input[type=email]`) inside a form. */
  emailInputs: number;
  /** The email box's form has a visible, enabled submit button (or the page's one icon Next/Continue button). */
  emailNext: boolean;
  /** A Next candidate for the email box exists but is disabled (enabled once the email and terms are given). */
  emailNextDisabled: boolean;
  /** The body's `data-route` ("job-details.quick-email-verification"), "" when absent. */
  route: string;
  /** `#legal-disclaimer-checkbox` exists. */
  termsPresent: boolean;
  termsChecked: boolean;
  /** The terms box's label text, collapsed, without a trailing "*", at most 300 characters. */
  termsStatement: string;
  /** `#applyFlowVerifyEmail` is pressed; null when the page shows no verification-method toggles. */
  emailMethodActive: boolean | null;
  /** Visible PIN boxes. */
  pinInputs: number;
  /** The PIN row is marked invalid or its error shows. */
  pinInvalid: boolean;
  /** The PIN form shows only a note (too many attempts), no boxes. */
  pinLocked: boolean;
  /** An "authenticate your identity" screen (last name, date of birth, email, or phone check). */
  identity: boolean;
  /** An already-applied or existing-submission screen. */
  alreadyApplied: boolean;
  unconfirmedSubmission: boolean;
  /** A visible progress bar or spinner. */
  loading: boolean;
};

/** A browser step of Oracle's email or PIN screen failed; the message is fixed and never carries a typed value. */
export class OracleApplyStepError extends Error {}

/** An https Oracle Cloud host (dot-bounded) serving Candidate Experience. Pure. */
export function isOracleCandidateExperienceUrl(url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === "https:" && parsed.hostname.toLowerCase().endsWith(".oraclecloud.com") && parsed.pathname.includes("/hcmUI/CandidateExperience/");
}

/**
 * (Track 209) The resume Oracle Candidate Experience already shows attached on a returning candidate's form: a file
 * name line followed by Oracle's "Remove Resume" button (body innerText shows it as "REMOVE RESUME"). Returns null when
 * no such button shows, `{ name: null }` when the line before it is not a file name. The shape was read from captured
 * stop-evidence text (body innerText) of 2026-11-29, 12-03 and 12-07; the DOM itself was not captured (modelled). Pure.
 */
export function oracleAttachedResumeFromText(text: string): { name: string | null } | null {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line.length > 0);
  const remove = lines.findIndex((line) => /^remove\s+resume$/i.test(line));
  if (remove < 0) return null;
  const before = remove > 0 ? lines[remove - 1] : undefined;
  return { name: before !== undefined && /^[^\n]{1,200}\.(?:pdf|docx?|rtf|odt|txt)$/i.test(before) ? before : null };
}

/**
 * Oracle's Easy Apply application pages: `/job/<id>/easy-apply` and its block
 * pages `/easy-apply/section/N/block/M` (Track 120; routes `quick-apply-flow`
 * and `quick-apply-flow-fixer` from Oracle's public CE bundle 2607.26). Not
 * its email, PIN, or submission-exists pages. Pure.
 */
export function isOracleEasyApplyFormPath(path: string): boolean {
  return /\/easy-apply(?:\/section\/\d+(?:\/block\/\d+)?)?\/?$/.test(path);
}

const MARK = "data-ia-oracle";

/**
 * Runs in the page: reads Oracle's email, terms, PIN, identity, and
 * already-applied markers below `root`, and tags the one email box
 * (`data-ia-oracle="email"`), its form's Next (`"next"`), and the PIN form's
 * Verify (`"verify"`). Self-contained: every helper is declared here.
 */
export function readOracleInspectionIn(root: Element): OracleInspection {
  const mark = "data-ia-oracle";
  const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
  const shown = (element: Element | null): boolean => {
    if (!element || element.getClientRects().length === 0) return false;
    const style = getComputedStyle(element);
    return style.visibility !== "hidden" && style.visibility !== "collapse";
  };
  const enabled = (element: Element) => !(element as HTMLButtonElement).disabled && element.getAttribute("aria-disabled") !== "true";
  const anyShown = (selector: string) => Array.from(root.querySelectorAll(selector)).some(shown);
  for (const tagged of Array.from(root.querySelectorAll(`[${mark}]`))) tagged.removeAttribute(mark);

  const inForm = (element: Element) => element.closest("form") !== null;
  let emails = Array.from(root.querySelectorAll('input[id^="primary-email"]')).filter((element) => shown(element) && inForm(element));
  if (emails.length === 0) emails = Array.from(root.querySelectorAll('input[type="email"]')).filter((element) => shown(element) && inForm(element));
  let emailNext = false;
  let emailNextDisabled = false;
  if (emails.length === 1) {
    const email = emails[0]!;
    email.setAttribute(mark, "email");
    const form = email.closest("form")!;
    const footerFirst = (buttons: Element[]) => buttons.find((button) => button.closest("footer.apply-flow-pagination__buttons")) ?? buttons[0];
    const visibleSubmits = Array.from(form.querySelectorAll('button[type="submit"]')).filter(shown);
    let candidate: Element | undefined;
    if (visibleSubmits.length > 0) {
      const enabledSubmits = visibleSubmits.filter(enabled);
      candidate = footerFirst(enabledSubmits.length > 0 ? enabledSubmits : visibleSubmits);
    } else {
      // No submit in the form (the quick email verification's round icon Next, modelled): the one visible
      // Next or Continue button of the page's main region, outside a cookie notice.
      const scope = email.closest("main") ?? root;
      const name = (element: Element) => collapse(element.getAttribute("aria-label") || element.getAttribute("title") || (element as HTMLElement).innerText || element.textContent || "");
      const named = Array.from(scope.querySelectorAll('button, [role="button"]')).filter((element) => shown(element)
        && !element.closest('[id*="cookie" i], [class*="cookie" i], [aria-label*="cookie" i], #onetrust-consent-sdk')
        && /^(?:next|continue)$/i.test(name(element)));
      if (named.length === 1) candidate = named[0];
    }
    if (candidate) {
      candidate.setAttribute(mark, "next");
      if (enabled(candidate)) emailNext = true;
      else emailNextDisabled = true;
    }
  }
  const route = (root.ownerDocument?.body ?? root).getAttribute("data-route") ?? "";

  const terms = root.querySelector("#legal-disclaimer-checkbox") as HTMLInputElement | null;
  const termsLabel = root.querySelector("#legal-disclaimer-checkbox-label") as HTMLElement | null;
  const rawStatement = termsLabel ? (termsLabel.innerText || termsLabel.textContent || "") : (root.querySelector('label[for="legal-disclaimer-checkbox"]')?.textContent ?? "");
  const termsStatement = collapse(rawStatement).replace(/\s*\*+\s*$/, "").slice(0, 300);

  const method = root.querySelector("#applyFlowVerifyEmail");
  const emailMethodActive = method ? method.getAttribute("aria-pressed") === "true" : null;

  let pins = Array.from(root.querySelectorAll("input.pin-code-input__input")).filter(shown);
  if (pins.length === 0) pins = Array.from(root.querySelectorAll('.pin-code-input input[id^="pin-code-"]')).filter(shown);
  const pinInvalid = anyShown(".input-row--pin-code.input-row--invalid") || anyShown("#pin-code-error") || pins.some((pin) => pin.getAttribute("aria-invalid") === "true");
  const pinLocked = pins.length === 0 && Array.from(root.querySelectorAll("form.pin-code-verification")).some((form) => shown(form) && Array.from(form.querySelectorAll('p[role="note"]')).some(shown));
  if (pins.length > 0) {
    const form = pins[0]!.closest("form");
    const verify = form
      ? Array.from(form.querySelectorAll('button[type="submit"]')).find((button) => shown(button) && enabled(button) && !button.classList.contains("pin-code-form__action-button"))
      : undefined;
    const inline = Array.from(root.querySelectorAll(".inline-pin-code-form__submit")).find((button) => shown(button) && enabled(button));
    const chosen = verify ?? inline;
    if (chosen) chosen.setAttribute(mark, "verify");
  }

  const identity = anyShown(".apply-flow-last-name-check, .apply-flow-date-of-birth-check, .apply-flow-email-check, .apply-flow-phone-check");
  const unconfirmedSubmission = anyShown(".apply-flow-unconfirmed-submission");
  const alreadyApplied = unconfirmedSubmission || anyShown(".apply-flow-already-applied, .apply-flow-confirmed-submission, .quick-apply-flow-already-applied");
  const loading = anyShown("indeterminate-progress-bar, oj-progress-bar, oj-progress-circle, .apply-flow-pagination__spinner, .spinner, .loading-spinner");
  return {
    emailInputs: emails.length,
    emailNext,
    emailNextDisabled,
    route,
    termsPresent: terms !== null,
    termsChecked: terms?.checked === true,
    termsStatement,
    emailMethodActive,
    pinInputs: pins.length,
    pinInvalid,
    pinLocked,
    identity,
    alreadyApplied,
    unconfirmedSubmission,
    loading
  };
}

/** Which Oracle screen the page shows, from its address, its inspection, and a visible CAPTCHA. Pure. */
export function oracleApplyScreenOf(url: string, inspection: OracleInspection, captcha: boolean): OracleApplyScreen {
  let path = "";
  try { path = new URL(url).pathname; } catch { /* unreadable */ }
  if (captcha) return "captcha";
  if (inspection.identity) return "identity";
  if (inspection.alreadyApplied || /\/(?:easy-)?apply\/submission-exists\/?$/.test(path)) return "already-applied";
  if (inspection.pinInputs > 0 || inspection.pinLocked) return "pin";
  if (/\/apply\/section\/\d+(?:\/|$)/.test(path)) return "form";
  if (isOracleEasyApplyFormPath(path)) return "easy-apply";
  if ((/\/(?:easy-)?apply\/email(?:\/|$)/.test(path) || /(?:^|\.)(?:quick-)?email-verification$/.test(inspection.route)) && inspection.emailInputs >= 1) return "email";
  if (inspection.loading) return "loading";
  return "other";
}

export type OracleEmailResult =
  | { result: "next"; screen: OracleApplyScreen; clickedAt: Date; accepted: string | null }
  | { result: "terms-declined"; statement: string }
  | { result: "captcha" }
  /** Not on the email screen, not exactly one email box, or no Next. Nothing was typed. */
  | { result: "unexpected" }
  | { result: "stuck"; detail: string; accepted: string | null };

/** Track 142: what following Oracle's link from its Easy Apply flow to its standard application did. */
export type OracleStandardLinkResult = { result: "form" } | { result: "no-link" } | { result: "not-opened"; screen: OracleApplyScreen };

export type OraclePinResult = { result: "next"; screen: OracleApplyScreen } | { result: "wrong-code" } | { result: "not-entered" } | { result: "stuck" };

/** Track 178: an accepted cookie notice that covered Next ("next") or Verify ("verify"). */
export type OracleCookieAcceptance = { control: "next" | "verify"; text: string; heading: string; notice: string };

/** Track 178: what a cookie notice that blocks Next or Verify may get. */
export type OracleCookieConsent = {
  /** INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT: a notice covering the control with no reject, necessary-only, or close control may be accepted. */
  acceptOnly: boolean;
  /** Called once per accepted notice, right after its click, before the control is clicked. */
  onAccepted?: (accepted: OracleCookieAcceptance) => void;
};

const REJECT_ONLY: OracleCookieConsent = { acceptOnly: false };

export type OracleApplySteps = {
  screen(): Promise<OracleApplyScreen>;
  /**
   * Types the email into Oracle's email step, ticks its terms box only when
   * `accept(statement)` says so (asked before anything is typed), and clicks
   * Next once. `cookies` (Track 178; default reject-only) says whether a
   * cookie notice covering Next that offers only accept may be accepted.
   */
  submitEmail(email: string, accept: (statement: string) => boolean, wait?: OracleWaitOptions, cookies?: OracleCookieConsent): Promise<OracleEmailResult>;
  /**
   * Types the code into the PIN boxes and clicks Verify once; never Resend.
   * `cookies` as in submitEmail (Track 178; default reject-only).
   */
  enterCode(code: string, wait?: OracleWaitOptions, cookies?: OracleCookieConsent): Promise<OraclePinResult>;
  /**
   * Waits until a section page shows its form controls (outside the profile
   * import box and the chatbot), the same count three reads in a row: true;
   * false on another screen or after the timeout. Never clicks or types.
   */
  formReady(wait?: OracleWaitOptions): Promise<boolean>;
  /**
   * Track 142: on the Easy Apply screen, waits until Oracle has drawn it
   * (countOracleEasyApplyDrawnIn above zero, the same count three reads in a
   * row): true; false on another screen (not loading) or after the timeout.
   * Never clicks or types.
   */
  easyApplyReady(wait?: OracleWaitOptions): Promise<boolean>;
  /**
   * Track 142: on the Easy Apply screen, clicks Oracle's own link to its
   * standard application once (never anything else, never twice) and waits
   * for the next screen.
   */
  openStandardApplication(wait?: OracleWaitOptions): Promise<OracleStandardLinkResult>;
};

const EMPTY: OracleInspection = {
  emailInputs: 0, emailNext: false, emailNextDisabled: false, route: "", termsPresent: false, termsChecked: false, termsStatement: "", emailMethodActive: null,
  pinInputs: 0, pinInvalid: false, pinLocked: false, identity: false, alreadyApplied: false, unconfirmedSubmission: false, loading: true
};

async function read(page: Page, reads: CandidateReads): Promise<{ screen: OracleApplyScreen; inspection: OracleInspection }> {
  try {
    await ensureNameShim(page);
    const seen = await page.evaluate(findVisibleChallengeIn);
    // Track 114: inside a dashboard CAPTCHA session a solved widget counts as gone.
    const captcha = (await stillUnsolved(page, seen, reads)) !== null;
    const inspection = await page.locator("body").evaluate(readOracleInspectionIn);
    return { screen: oracleApplyScreenOf(page.url(), inspection, captcha), inspection };
  } catch {
    // A navigation in progress.
    return { screen: "loading", inspection: EMPTY };
  }
}

/**
 * The visible form controls of an Oracle section (inputs other than hidden and
 * file inputs, text areas, lists, and Oracle's pill buttons, Track 106) inside
 * its application form, outside the "Import your profile" box and Oracle
 * Digital Assistant's chatbot. (Track 106) Zero while a visible pill list
 * (`ul.cx-select-pills-container`) holds no button yet: Preact draws the list
 * empty and fills its buttons a moment later, so the section is not drawn
 * until then (a list that never fills only costs formReady its timeout, and
 * then collectControlsIn's unread-question pass pauses on it). Runs in the
 * page; self-contained.
 */
export function countOracleFormControlsIn(root: Element): number {
  const scope = root.querySelector("form.apply-flow__content-form") ?? root.querySelector("form.apply-flow") ?? root.querySelector("main") ?? root;
  const counted = (element: Element): boolean => {
    if (element.closest('.apply-flow-block--profile-import, .apply-flow-profile-import, [id^="oda-"], .oda-chat-wrapper')) return false;
    if (element.getClientRects().length === 0) return false;
    return getComputedStyle(element).visibility !== "hidden";
  };
  const drawing = Array.from(scope.querySelectorAll("ul.cx-select-pills-container")).some((list) => counted(list) && !list.querySelector("button"));
  if (drawing) return 0;
  return Array.from(scope.querySelectorAll('input:not([type="hidden"]):not([type="file"]), textarea, select, ul.cx-select-pills-container button')).filter(counted).length;
}

/**
 * Track 142: how drawn Oracle's Easy Apply flow is. Zero while a busy
 * indicator with a non-empty box shows in the page's main region; otherwise
 * the shown controls (inputs other than hidden ones, text areas, lists,
 * buttons, links) there, outside Oracle Digital Assistant's chatbot and a
 * cookie notice. Runs in the page; self-contained.
 */
export function countOracleEasyApplyDrawnIn(root: Element): number {
  const scope = root.querySelector("main") ?? root;
  const visibilityShown = (element: Element): boolean => {
    const visibility = getComputedStyle(element).visibility;
    return visibility !== "hidden" && visibility !== "collapse";
  };
  const busyShown = (element: Element): boolean => {
    if (element.getClientRects().length === 0) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && visibilityShown(element);
  };
  const busy = Array.from(scope.querySelectorAll(
    "quick-apply-flow-progress-bar, .indeterminate-progress-bar__container, oj-progress-bar, oj-progress-circle, dot-loader, .quick-apply-flow__resume-parsing-inprogress, .apply-flow-pagination__spinner"
  )).some(busyShown);
  if (busy) return 0;
  const outside = (element: Element) => !element.closest('[id^="oda-"], .oda-chat-wrapper, [id*="cookie" i], [class*="cookie" i], #onetrust-consent-sdk');
  return Array.from(scope.querySelectorAll('input:not([type="hidden"]), textarea, select, button, a[href], [role="button"]'))
    .filter((element) => element.getClientRects().length > 0 && visibilityShown(element) && outside(element)).length;
}

/**
 * Track 142: tags Oracle's own link from its Easy Apply flow to its standard
 * application (`data-ia-oracle="standard"`): the one shown
 * `.quick-apply-flow__manually a.quick-apply-flow__manually--link` in the
 * page's main region outside the chatbot and a cookie notice, else the one
 * of those inside `.quick-apply-flow-pagination`. True when one was tagged.
 * Runs in the page; self-contained.
 */
export function tagOracleStandardLinkIn(root: Element): boolean {
  const mark = "data-ia-oracle";
  for (const old of Array.from(root.querySelectorAll(`[${mark}="standard"]`))) old.removeAttribute(mark);
  const scope = root.querySelector("main") ?? root;
  const shown = (element: Element): boolean => {
    if (element.getClientRects().length === 0) return false;
    const visibility = getComputedStyle(element).visibility;
    return visibility !== "hidden" && visibility !== "collapse";
  };
  const links = Array.from(scope.querySelectorAll(".quick-apply-flow__manually a.quick-apply-flow__manually--link"))
    .filter((link) => shown(link) && !link.closest('[id^="oda-"], .oda-chat-wrapper, [id*="cookie" i], [class*="cookie" i], #onetrust-consent-sdk'));
  let chosen: Element | undefined;
  if (links.length === 1) chosen = links[0];
  else {
    const inPagination = links.filter((link) => link.closest(".quick-apply-flow-pagination") !== null);
    if (inPagination.length === 1) chosen = inPagination[0];
  }
  if (!chosen) return false;
  chosen.setAttribute(mark, "standard");
  return true;
}

/**
 * Track 142: the parts of Oracle's Easy Apply flow a stop capture lists
 * (stop-evidence.ts captureStopParts), selectors from the `quick-apply-flow`,
 * `quick-profile-import`, `apply-flow-legal-disclaimer`, and
 * `quick-apply-flow-pagination` templates of Oracle's public CE bundle
 * 2607.26. The whole flow form comes last: it is kept only when nothing
 * inside it was listed.
 */
export const ORACLE_EASY_APPLY_PARTS: ReadonlyArray<StopPartTarget> = [
  { selector: ".apply-flow-profile-import", label: "profile import" },
  { selector: ".apply-flow-full-page-agreement", label: "terms" },
  { selector: ".quick-apply-flow-block__header", label: "header" },
  { selector: ".apply-flow-block", label: "block" },
  { selector: ".quick-apply-flow-pagination", label: "pagination" },
  { selector: "div.quick-apply-flow__content", label: "summary" },
  { selector: ".quick-apply-flow-checklist--fullpage", label: "checklist" },
  { selector: "form.quick-apply-flow__content", label: "flow" }
];

/** The visible validation or alert text inside the email box's form, collapsed. Runs in the page. */
function readEmailFormErrorIn(root: Element): string {
  const email = root.querySelector('[data-ia-oracle="email"]') ?? root.querySelector('input[id^="primary-email"], input[type="email"]');
  const scope = email?.closest("form") ?? root;
  return Array.from(scope.querySelectorAll('.input-row__validation, [role="alert"]'))
    .filter((element) => element.getClientRects().length > 0)
    .map((element) => ((element as HTMLElement).innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
}

const tagged = (page: Page, name: string) => page.locator(`[${MARK}="${name}"]`).first();

/**
 * Runs in the page: a point of `element` the page shows on top (the element
 * or something inside it at `elementFromPoint`), relative to its bounding
 * box's top-left; the centre first, then a 9 x 5 grid inset 3 px from the
 * box's edges, top row first, left to right. Null when no point shows or the
 * box is empty (Track 120: Oracle's quick email Next partly under an
 * accept-only cookie notice). Self-contained.
 */
export function visiblePointIn(element: Element): { x: number; y: number } | null {
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  const hits = (x: number, y: number): boolean => {
    const top = element.ownerDocument.elementFromPoint(box.left + x, box.top + y);
    return top !== null && (top === element || element.contains(top));
  };
  const points: Array<{ x: number; y: number }> = [{ x: box.width / 2, y: box.height / 2 }];
  for (let row = 0; row <= 4; row += 1) {
    for (let column = 0; column <= 8; column += 1) {
      points.push({ x: 3 + ((box.width - 6) * column) / 8, y: 3 + ((box.height - 6) * row) / 4 });
    }
  }
  return points.find((point) => hits(point.x, point.y)) ?? null;
}

/**
 * Runs in the page (Track 178): whether a cookie notice is on top of
 * `element` at any of the points visiblePointIn tries (the centre, then the
 * 9 x 5 grid inset 3 px): the top element there is neither the element nor
 * inside it and sits inside `[id*="cookie" i]`, `[class*="cookie" i]`,
 * `[aria-label*="cookie" i]`, or `#onetrust-consent-sdk`. False for an empty
 * box. Worthington's trace of 2026-12-05 (call@65751) showed
 * `.cookie-consent__pulse` intercepting every click on Next. Self-contained.
 */
export function coveredByCookieNoticeIn(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  const covers = (x: number, y: number): boolean => {
    const top = element.ownerDocument.elementFromPoint(box.left + x, box.top + y);
    if (top === null || top === element || element.contains(top)) return false;
    return top.closest('[id*="cookie" i], [class*="cookie" i], [aria-label*="cookie" i], #onetrust-consent-sdk') !== null;
  };
  const points: Array<{ x: number; y: number }> = [{ x: box.width / 2, y: box.height / 2 }];
  for (let row = 0; row <= 4; row += 1) {
    for (let column = 0; column <= 8; column += 1) {
      points.push({ x: 3 + ((box.width - 6) * column) / 8, y: 3 + ((box.height - 6) * row) / 4 });
    }
  }
  return points.some((point) => covers(point.x, point.y));
}

/**
 * Clicks the element once, at a point of it the page shows when one exists;
 * never another element, and never a cookie notice except the control its
 * dismissal chose. With no uncovered point, a cookie notice is dismissed
 * first (rejected, else, under `consent.acceptOnly` and only when it covers
 * the element, accepted; Track 178). A click refused while a cookie notice
 * covers the element is retried at most once, only after that notice was
 * dismissed.
 */
async function clickVisible(page: Page, locator: ReturnType<typeof tagged>, control: OracleCookieAcceptance["control"] | "standard", consent: OracleCookieConsent = REJECT_ONLY): Promise<void> {
  const look = async () => {
    await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
    await ensureNameShim(page);
    return locator.evaluate(visiblePointIn);
  };
  const covered = async () => {
    await ensureNameShim(page).catch(() => undefined);
    return locator.evaluate(coveredByCookieNoticeIn).catch(() => false);
  };
  const dismiss = async (mayAccept: boolean): Promise<boolean> => {
    const done = await dismissCookieConsent(page, { acceptOnly: consent.acceptOnly && mayAccept });
    if (done && done.kind === "accept" && control !== "standard") consent.onAccepted?.({ control, text: done.text, heading: done.heading, notice: done.notice });
    return done !== null;
  };
  // The check right before the click (Track 126; Track 178 also accepts a covering accept-only notice under the setting).
  let point = await look();
  if (!point && (await dismiss(await covered()))) point = await look();
  try {
    await locator.click({ timeout: 10_000, ...(point ? { position: point } : {}) });
  } catch (error) {
    // Track 178: a click refused while a cookie notice covers the control (Worthington's pulsing notice, 2026-12-05): dismissed once, clicked once more.
    if (!(await covered()) || !(await dismiss(true))) throw error;
    point = await look();
    await locator.click({ timeout: 10_000, ...(point ? { position: point } : {}) });
  }
}

async function step<T>(failure: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch {
    throw new OracleApplyStepError(failure);
  }
}

function redactEmail(text: string, email: string): string {
  const trimmed = email.trim();
  if (!trimmed) return text;
  return text.replace(new RegExp(trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[email]");
}

export function oracleApplySteps(page: Page, reads: CandidateReads = createCandidateReads()): OracleApplySteps {
  const screen = async () => (await read(page, reads)).screen;

  async function settle(from: OracleApplyScreen, wait: OracleWaitOptions, early?: (inspection: OracleInspection, screen: OracleApplyScreen) => boolean): Promise<{ screen: OracleApplyScreen; early: boolean } | null> {
    const timeoutMs = wait.timeoutMs ?? 30_000;
    const pollMs = wait.pollMs ?? 250;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      await page.waitForTimeout(pollMs).catch(() => undefined);
      const current = await read(page, reads);
      if (current.screen !== from && current.screen !== "loading") return { screen: current.screen, early: false };
      if (early && current.screen === from && early(current.inspection, current.screen)) return { screen: current.screen, early: true };
      if (Date.now() >= deadline) return null;
    }
  }

  return {
    screen,
    async submitEmail(email, accept, wait = {}, cookies = REJECT_ONLY) {
      let current = await read(page, reads);
      if (current.screen === "captcha") return { result: "captcha" };
      const hasNext = (inspection: OracleInspection) => inspection.emailNext || inspection.emailNextDisabled;
      if (current.screen !== "email" || current.inspection.emailInputs !== 1 || !hasNext(current.inspection)) return { result: "unexpected" };
      const needsTerms = current.inspection.termsPresent && !current.inspection.termsChecked;
      const statement = current.inspection.termsStatement;
      if (needsTerms && !accept(statement)) return { result: "terms-declined", statement };
      await rejectCookieConsent(page);
      if (current.inspection.emailMethodActive === false) {
        await step("the email verification method could not be chosen", () => page.locator("#applyFlowVerifyEmail").first().click({ timeout: 10_000 }));
        current = await read(page, reads);
        if (current.screen !== "email" || current.inspection.emailMethodActive !== true || current.inspection.emailInputs !== 1 || !hasNext(current.inspection)) {
          return { result: "unexpected" };
        }
      }
      await step("the email box did not take the email", async () => {
        const box = tagged(page, "email");
        await box.fill(email, { timeout: 10_000 });
        await box.dispatchEvent("change");
        await box.dispatchEvent("blur");
        if ((await box.inputValue({ timeout: 10_000 })) !== email) throw new Error("mismatch");
      });
      let accepted: string | null = null;
      if (needsTerms) {
        await step("the terms box could not be checked", async () => {
          const button = page.locator('label[for="legal-disclaimer-checkbox"] .apply-flow-input-checkbox__button').filter({ visible: true });
          if (await button.count() > 0) await button.first().click({ timeout: 10_000 });
          else await page.locator("#legal-disclaimer-checkbox-label").first().click({ timeout: 10_000 });
          if (!(await page.locator("#legal-disclaimer-checkbox").first().isChecked({ timeout: 10_000 }))) throw new Error("unchecked");
        });
        accepted = statement;
      }
      // Re-read so the tags point at the current Next (Knockout may have redrawn the footer); a Next that
      // is enabled only once the email and terms are given gets up to 3 s.
      const pollMs = wait.pollMs ?? 250;
      const readyBy = Date.now() + 3_000;
      for (;;) {
        const ready = await read(page, reads);
        if (ready.screen === "email" && ready.inspection.emailNext) break;
        if (Date.now() >= readyBy) throw new OracleApplyStepError("the email step's Next button did not become clickable");
        await page.waitForTimeout(pollMs).catch(() => undefined);
      }
      const clickedAt = new Date();
      await step("the email step's Next button could not be clicked", () => clickVisible(page, tagged(page, "next"), "next", cookies));
      const settled = await settle("email", wait);
      if (settled) return { result: "next", screen: settled.screen, clickedAt, accepted };
      let detail = "";
      try {
        await ensureNameShim(page);
        detail = redactEmail(await page.locator("body").evaluate(readEmailFormErrorIn), email).slice(0, 200);
      } catch {
        detail = "";
      }
      return { result: "stuck", detail, accepted };
    },
    async enterCode(code, wait = {}, cookies = REJECT_ONLY) {
      const current = await read(page, reads);
      if (current.screen !== "pin" || current.inspection.pinInputs === 0 || current.inspection.pinLocked) return { result: "not-entered" };
      try {
        const ids = await page.locator("body").evaluate((root) => {
          const shown = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
          let pins = Array.from(root.querySelectorAll("input.pin-code-input__input")).filter(shown);
          if (pins.length === 0) pins = Array.from(root.querySelectorAll('.pin-code-input input[id^="pin-code-"]')).filter(shown);
          return pins.map((pin) => pin.id);
        });
        const numbered = ids.map((id) => ({ id, number: /^pin-code-(\d+)$/.exec(id)?.[1] })).filter((entry) => entry.number !== undefined);
        let boxes: string[];
        if (ids.length === 1) boxes = ids;
        else if (numbered.length === ids.length) boxes = numbered.sort((a, b) => Number(a.number) - Number(b.number)).map((entry) => entry.id);
        else return { result: "not-entered" };
        if (boxes.length > 1 && boxes.length !== code.length) return { result: "not-entered" };
        const parts = boxes.length === 1 ? [code] : [...code];
        for (const [index, id] of boxes.entries()) await page.locator(`[id="${id}"]`).first().fill(parts[index]!, { timeout: 10_000 });
        let typed = "";
        for (const id of boxes) typed += await page.locator(`[id="${id}"]`).first().inputValue({ timeout: 10_000 });
        if (typed !== code) return { result: "not-entered" };
        const again = await read(page, reads);
        if (again.screen !== "pin" || (await page.locator(`[${MARK}="verify"]`).count()) === 0) return { result: "not-entered" };
        await clickVisible(page, tagged(page, "verify"), "verify", cookies);
      } catch {
        return { result: "not-entered" };
      }
      const settled = await settle("pin", wait, (inspection) => inspection.pinInvalid || inspection.pinLocked);
      if (!settled) return { result: "stuck" };
      if (settled.early) return { result: "wrong-code" };
      return { result: "next", screen: settled.screen };
    },
    async formReady(wait = {}) {
      const timeoutMs = wait.timeoutMs ?? 30_000;
      const pollMs = wait.pollMs ?? 250;
      const deadline = Date.now() + timeoutMs;
      let last = -1;
      let steady = 0;
      for (;;) {
        const current = await read(page, reads);
        if (current.screen !== "form" && current.screen !== "loading") return false;
        let count = 0;
        if (current.screen === "form") {
          try {
            count = await page.locator("body").evaluate(countOracleFormControlsIn);
          } catch {
            count = 0;
          }
        }
        if (current.screen === "form" && count > 0 && count === last) steady += 1;
        else steady = current.screen === "form" && count > 0 ? 1 : 0;
        last = count;
        if (steady >= 3) return true;
        if (Date.now() >= deadline) return false;
        await page.waitForTimeout(pollMs).catch(() => undefined);
      }
    },
    async easyApplyReady(wait = {}) {
      const timeoutMs = wait.timeoutMs ?? 30_000;
      const pollMs = wait.pollMs ?? 250;
      const deadline = Date.now() + timeoutMs;
      let last = -1;
      let steady = 0;
      for (;;) {
        const current = await read(page, reads);
        if (current.screen !== "easy-apply" && current.screen !== "loading") return false;
        let count = 0;
        if (current.screen === "easy-apply") {
          try {
            await ensureNameShim(page);
            count = await page.locator("body").evaluate(countOracleEasyApplyDrawnIn);
          } catch {
            count = 0;
          }
        }
        if (current.screen === "easy-apply" && count > 0 && count === last) steady += 1;
        else steady = current.screen === "easy-apply" && count > 0 ? 1 : 0;
        last = count;
        if (steady >= 3) return true;
        if (Date.now() >= deadline) return false;
        await page.waitForTimeout(pollMs).catch(() => undefined);
      }
    },
    async openStandardApplication(wait = {}) {
      const current = await read(page, reads);
      if (current.screen !== "easy-apply") return { result: "no-link" };
      // read() clears every data-ia-oracle tag, so the link is tagged right before its one click.
      let found = false;
      try {
        await ensureNameShim(page);
        found = await page.locator("body").evaluate(tagOracleStandardLinkIn);
      } catch {
        found = false;
      }
      if (!found) return { result: "no-link" };
      try {
        await clickVisible(page, tagged(page, "standard"), "standard");
      } catch {
        return { result: "not-opened", screen: await screen() };
      }
      const settled = await settle("easy-apply", wait);
      if (!settled) return { result: "not-opened", screen: "easy-apply" };
      if (settled.screen === "form") return { result: "form" };
      return { result: "not-opened", screen: settled.screen };
    }
  };
}
