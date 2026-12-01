import type { Frame, Locator, Page } from "playwright-core";

import { steppedFieldId, type FillDecision, type PauseRecord, type RecognizedForm } from "@internship-agent/domain";

import { recognizeForm } from "../form-recognition";
import { applyDecisions, ensureNameShim, type BrowserPage, type SubmitMark } from "../handshake-executor";
import {
  currentFieldFingerprint,
  fieldFingerprint,
  hasSteppedWalk,
  pauseUnfilledStepFields,
  readInvalidFieldsSafely,
  showsStrongConfirmation,
  STEP_INVALID_AFTER_MS,
  steppedFieldKey,
  type SteppedPage,
  type SteppedStepPlan,
  type SteppedWalkResult
} from "../stepped-form";
import { invalidFieldKey, invalidFieldPauses, type InvalidField } from "../submission-outcome";
import { icimsAccountFrame } from "./icims-account";

/**
 * Track 115: iCIMS's application behind the account step, read in iCIMS's
 * same-host content frame (`icims_content_iframe`) when the career site draws
 * one, else in the page itself. Each page is read, planned by the caller with
 * the existing planner, filled, and left only with the page's own forward
 * control (Next, Continue, Save & Continue, Next Step, Proceed, Update
 * Profile); the walk ends on the page that shows the final Submit, where
 * nothing is clicked. It is MODELLED, never captured: its shape comes from
 * iCIMS's public candidate guide (community.icims.com) and open-source
 * autofill reports (github.com/Jamalfox85/application-autofiller PRs 92, 105,
 * 122; github.com/enricai/barnacle issues 737, 742, 743), so it is
 * fail-closed: anything it cannot tell is safe holds the run. It never clicks
 * "Finish Later", "Save as Draft", "Withdraw", "Back"/"Previous", "Cancel",
 * an upload-source button ("My Computer", "Google Drive", "Dropbox",
 * "OneDrive"), "Submit Profile", or any submit; it never drives a frame on
 * another host (iCIMS's forms packet in a nested `icims_formFrame` holds the
 * run); it never types into a password field; no model participates.
 * Round 2: a page that shows the final Submit beside another submit control
 * (such as "Submit Profile") is held, since the agent does not choose between
 * submit controls, and the submit click goes only to the control this module
 * read as the final submit (`ICIMS_SUBMIT_MARK`, set through the adapter's
 * `setSubmitMark` when the walk enters the application), never to the generic
 * first submit-word pick.
 */

export type IcimsStepButtons = { next: string | null; submit: string | null; otherSubmit: string | null };

export const ICIMS_NEXT_MARK = "data-ia-icims-next";
/** Track 115 (round 2): the page's one final submit control, tagged only when the page shows no forward control and no other submit control. */
export const ICIMS_SUBMIT_MARK = "data-ia-icims-submit";

const ICIMS_NEXT = /^(?:next|continue|save (?:and|&) continue|next step|proceed|update profile)$/i;
const ICIMS_FINAL = /^submit(?: (?:my |your )?application)?$/i;
const ANY_SUBMIT = /\bsubmit\b/i;

/** How a control's text reads on an iCIMS application page: its forward control, its final submit, another submit word, or a control the walk ignores. Pure. */
export function classifyIcimsButtonText(text: string): "next" | "submit" | "other-submit" | "ignored" {
  const shown = text.replace(/\s+/g, " ").trim();
  if (ICIMS_NEXT.test(shown)) return "next";
  if (ICIMS_FINAL.test(shown)) return "submit";
  if (ANY_SUBMIT.test(shown)) return "other-submit";
  return "ignored";
}

/**
 * Runs in the page: the visible, enabled controls under `root` outside cookie-consent containers, read as
 * classifyIcimsButtonText reads them. The first forward control is tagged `data-ia-icims-next="1"`, and the first final
 * submit `data-ia-icims-submit="1"` only when the page shows no forward control and no other submit control (earlier
 * tags are cleared). Every helper is declared here.
 */
export function readIcimsStepButtonsIn(root: Element): IcimsStepButtons {
  // Same list as cookie-consent.ts COOKIE_CONSENT_ROOTS (as site-navigation.ts readStepButtonsIn); copied because this runs in the page.
  const CONSENT_ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i]';
  // Same values as ICIMS_NEXT_MARK and ICIMS_SUBMIT_MARK; copied because this runs in the page.
  const MARK = "data-ia-icims-next";
  const SUBMIT_MARK = "data-ia-icims-submit";
  // Same patterns as classifyIcimsButtonText; copied because this runs in the page.
  const NEXT = /^(?:next|continue|save (?:and|&) continue|next step|proceed|update profile)$/i;
  const FINAL = /^submit(?: (?:my |your )?application)?$/i;
  const ANY_SUBMIT = /\bsubmit\b/i;
  for (const tagged of Array.from(root.querySelectorAll(`[${MARK}]`))) tagged.removeAttribute(MARK);
  for (const tagged of Array.from(root.querySelectorAll(`[${SUBMIT_MARK}]`))) tagged.removeAttribute(SUBMIT_MARK);
  let finalControl: Element | null = null;
  const found: { next: string | null; submit: string | null; otherSubmit: string | null } = { next: null, submit: null, otherSubmit: null };
  for (const element of Array.from(root.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]'))) {
    if (element.closest(CONSENT_ROOTS)) continue;
    if (element.getClientRects().length === 0 || getComputedStyle(element).visibility === "hidden") continue;
    if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
    const text = ((element as HTMLElement).innerText || (element instanceof HTMLInputElement ? element.value : "") || element.getAttribute("aria-label") || "")
      .replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (NEXT.test(text)) {
      if (found.next === null) {
        found.next = text;
        element.setAttribute(MARK, "1");
      }
    } else if (FINAL.test(text)) {
      if (found.submit === null) {
        found.submit = text;
        finalControl = element;
      }
    } else if (ANY_SUBMIT.test(text)) {
      if (found.otherSubmit === null) found.otherSubmit = text;
    }
  }
  // Only a lone final submit is ever clickable: beside a forward or another submit control nothing is tagged.
  if (finalControl && found.next === null && found.otherSubmit === null) finalControl.setAttribute(SUBMIT_MARK, "1");
  return found;
}

/**
 * Runs in the page: the hosts of the forms iCIMS draws in a nested frame under `root` (its forms packet,
 * `#icims_formFrame`, or any other visible frame of at least 100 by 100 pixels that is not a CAPTCHA). Every helper is
 * declared here.
 */
export function readIcimsNestedFormsIn(root: Element): string[] {
  const CAPTCHA = /hcaptcha|recaptcha|turnstile|challenges\.cloudflare/i;
  const hosts: string[] = [];
  for (const element of Array.from(root.querySelectorAll("iframe"))) {
    const frame = element as HTMLIFrameElement;
    if (frame.getClientRects().length === 0 || getComputedStyle(frame).visibility === "hidden") continue;
    const src = frame.getAttribute("src") ?? "";
    const packet = frame.id === "icims_formFrame" || frame.getAttribute("name") === "icims_formFrame";
    if (!packet) {
      const box = frame.getBoundingClientRect();
      if (box.width < 100 || box.height < 100 || CAPTCHA.test(src)) continue;
    }
    let host = "an unnamed frame";
    try {
      if (src) host = new URL(src, location.href).hostname || host;
    } catch {
      // An unreadable address keeps the unnamed label.
    }
    hosts.push(host);
  }
  return hosts;
}

/** iCIMS's notice that the candidate already applied to this job. */
export const ICIMS_ALREADY_APPLIED = /\byou(?: have|'ve|’ve) already (?:applied|submitted)\b|\balready applied (?:for|to) this\b/i;

export type IcimsApplicationSteps = {
  /** Scopes the page to iCIMS's same-host content frame ("frame"), reads the page itself when it has none ("page"), or reports a content frame the agent may not drive ("foreign"). */
  enter(): Promise<"frame" | "page" | "foreign">;
  /** The page's forward control, final submit, and other submit control (readIcimsStepButtonsIn); all null when unreadable. */
  buttons(): Promise<IcimsStepButtons>;
  /** Clicks the forward control readIcimsStepButtonsIn tagged, when its text is still `text`; false otherwise or when the click failed. */
  clickNext(text: string): Promise<boolean>;
  /** The address of the document the application shows in (the content frame's, else the page's). */
  documentUrl(): string;
  /** The hosts of forms drawn in a nested frame (readIcimsNestedFormsIn); [] when none or unreadable. */
  nestedForms(): Promise<string[]>;
};

const CONTENT_FRAME = "icims_content_iframe";
const TAGGED_FRAME = 'iframe[data-ia-content-frame="1"]';
const NAME_SHIM = "globalThis.__name = globalThis.__name || ((target) => target);";
const NO_BUTTONS: IcimsStepButtons = { next: null, submit: null, otherSubmit: null };

/**
 * iCIMS's application steps on a Playwright page; `scopeToFrame` scopes the generic adapter (createPlaywrightPage's
 * scopeToContentFrame), and `setSubmitMark` (its setSubmitMark) points the adapter's submit click at the control
 * readIcimsStepButtonsIn tags as the final submit, once the walk entered the application.
 */
export function icimsApplicationSteps(
  page: Page,
  scopeToFrame: (selector: string) => Promise<boolean>,
  setSubmitMark: (mark: SubmitMark) => void = () => undefined
): IcimsApplicationSteps {
  const enterAs = (where: "frame" | "page"): "frame" | "page" => {
    setSubmitMark({ selector: `[${ICIMS_SUBMIT_MARK}]`, pick: readIcimsStepButtonsIn });
    return where;
  };
  let frame: Frame | null = null;
  const body = (): Locator => (frame ? page.frameLocator(TAGGED_FRAME).first().locator("body") : page.locator("body"));
  const shim = async (): Promise<void> => {
    await ensureNameShim(page);
    if (frame && !frame.isDetached()) await frame.evaluate(NAME_SHIM).catch(() => undefined);
  };
  const buttons = async (): Promise<IcimsStepButtons> => {
    try {
      await shim();
      return await body().evaluate(readIcimsStepButtonsIn);
    } catch {
      return NO_BUTTONS;
    }
  };
  return {
    enter: async () => {
      const found = await icimsAccountFrame(page);
      if (found === page.mainFrame()) {
        const main = page.mainFrame();
        return page.frames().some((child) => child !== main && child.parentFrame() === main && child.name() === CONTENT_FRAME) ? "foreign" : enterAs("page");
      }
      const element = await found.frameElement().catch(() => null);
      if (!element) return "foreign";
      try {
        await element.evaluate((node) => (node as Element).setAttribute("data-ia-content-frame", "1"));
      } catch {
        return "foreign";
      } finally {
        await element.dispose().catch(() => undefined);
      }
      if (!(await scopeToFrame(TAGGED_FRAME))) return "foreign";
      frame = found;
      return enterAs("frame");
    },
    buttons,
    clickNext: async (text) => {
      const shown = await buttons();
      if (shown.next === null || shown.next !== text) return false;
      try {
        await body().locator(`[${ICIMS_NEXT_MARK}]`).first().click({ timeout: 10_000 });
        return true;
      } catch {
        return false;
      }
    },
    documentUrl: () => (frame && !frame.isDetached() ? frame.url() : page.url()),
    nestedForms: async () => {
      try {
        await shim();
        return await body().evaluate(readIcimsNestedFormsIn);
      } catch {
        return [];
      }
    }
  };
}

export type IcimsApplicationPage = SteppedPage & { icimsApplication: IcimsApplicationSteps };

export function hasIcimsApplication(page: BrowserPage): page is IcimsApplicationPage {
  return "icimsApplication" in page && hasSteppedWalk(page);
}

const PASSWORD = /\bpassword\b/i;

type PageMove = { kind: "moved" } | { kind: "invalid"; invalid: InvalidField[] } | { kind: "stuck" };

/** Polls until the page moved on (the document's address or its fields changed), the site marked a new field invalid, or the time ran out. */
async function waitForIcimsMove(
  page: IcimsApplicationPage,
  before: { url: string; fingerprint: string; invalid: Set<string> },
  settle: { timeoutMs: number; pollMs: number }
): Promise<PageMove> {
  const clickedAt = Date.now();
  const deadline = clickedAt + settle.timeoutMs;
  for (;;) {
    if (page.icimsApplication.documentUrl() !== before.url) return { kind: "moved" };
    const fingerprint = await currentFieldFingerprint(page);
    if (fingerprint !== null && fingerprint !== before.fingerprint) return { kind: "moved" };
    if (Date.now() - clickedAt >= STEP_INVALID_AFTER_MS) {
      const invalid = (await readInvalidFieldsSafely(page)).filter((field) => !before.invalid.has(invalidFieldKey(field)));
      if (invalid.length > 0) return { kind: "invalid", invalid };
    }
    if (Date.now() >= deadline) return { kind: "stuck" };
    await new Promise((resolve) => setTimeout(resolve, settle.pollMs));
  }
}

/**
 * Walks iCIMS's application from the page it shows (see the header). `planStep` plans one page's form (fields already
 * filled on an earlier page of this walk are left out); pages are numbered in visit order. Same result shape as
 * walkSteppedForm. It never calls `page.clickSubmit()`, `page.clickStepNext()`, or `page.stepButtons()`.
 */
export async function walkIcimsApplication(
  page: IcimsApplicationPage,
  planStep: (step: number, form: RecognizedForm) => Promise<SteppedStepPlan>,
  options: { runId?: string; maxPages?: number; settle?: { timeoutMs?: number; pollMs?: number } } = {}
): Promise<SteppedWalkResult> {
  const maxPages = options.maxPages ?? 12;
  const settle = { timeoutMs: options.settle?.timeoutMs ?? 20_000, pollMs: options.settle?.pollMs ?? 250 };
  const result: SteppedWalkResult = { outcome: "held", steps: [], decisions: [], pauses: [], fieldLabels: {}, hold: null, challenge: null, last: null };
  const held = (reason: string): SteppedWalkResult => {
    result.outcome = "held";
    result.hold = reason;
    return result;
  };
  // This page's records replace any it had (page numbers only rise within one walk).
  const record = (step: number, decisions: FillDecision[], pauses: PauseRecord[]): void => {
    const prefix = `step-${step}::`;
    result.decisions = [
      ...result.decisions.filter((decision) => !decision.fieldId.startsWith(prefix)),
      ...decisions.map((decision) => ({ ...decision, fieldId: steppedFieldId(step, decision.fieldId) }))
    ];
    result.pauses = [
      ...result.pauses.filter((pause) => !pause.fieldId.startsWith(prefix)),
      ...pauses.map((pause) => ({ ...pause, fieldId: steppedFieldId(step, pause.fieldId) }))
    ];
  };
  const seen = new Set<string>();
  for (let step = 1; step <= maxPages; step += 1) {
    await page.waitForFormReady?.();
    const url = page.icimsApplication.documentUrl();
    const body = await page.bodyText().catch(() => "");
    // Fixed texts only: page text never reaches a hold.
    if (ICIMS_ALREADY_APPLIED.test(body)) return held("iCIMS says this application was already submitted, so nothing was filled or clicked; check it on the site");
    if (showsStrongConfirmation(body)) {
      return held(`page ${step} looks like a confirmation before anything was submitted; check the application on the site before anything else (the run is not marked submitted)`);
    }
    const nested = await page.icimsApplication.nestedForms();
    if (nested.length > 0) {
      return held(`page ${step} shows a form inside a nested frame from ${nested[0]} (iCIMS's forms packet, such as a self-identification or acknowledgement form), which the agent does not fill yet`);
    }
    const pageForm = recognizeForm(url, await page.title(), await page.collectControls());
    if (pageForm.fields.some((field) => PASSWORD.test(field.label))) {
      return held(`page ${step} asks for a password (a sign-in or account step), which the agent never types into here`);
    }
    const form: RecognizedForm = { ...pageForm, fields: pageForm.fields.filter((field) => !seen.has(steppedFieldKey(field))) };
    const plan = await planStep(step, form);
    result.steps.push(step);
    for (const field of form.fields) result.fieldLabels[steppedFieldId(step, field.id)] = field.label;
    record(step, plan.decisions, plan.pauses);
    if (plan.safeguardHalt) {
      result.outcome = "challenge";
      result.challenge = page.visibleChallenge ? await page.visibleChallenge().catch(() => null) : null;
      result.last = { step, form, decisions: plan.decisions, pauses: plan.pauses, unfilled: [] };
      return result;
    }
    const open = plan.pauses.filter((pause) => pause.status === "open");
    const { unfilled } = await applyDecisions(page, form, plan.decisions, plan.uploadPathFor, plan.applyOptions);
    const filled = pauseUnfilledStepFields(form, plan.decisions, plan.pauses, unfilled, options.runId);
    record(step, filled.decisions, filled.pauses);
    result.last = { step, form, decisions: filled.decisions, pauses: filled.pauses, unfilled };
    if (open.length > 0 || unfilled.length > 0) {
      result.outcome = "paused";
      return result;
    }
    for (const field of form.fields) seen.add(steppedFieldKey(field));
    const challenge = page.visibleChallenge ? await page.visibleChallenge().catch(() => null) : null;
    if (challenge) {
      result.outcome = "challenge";
      result.challenge = challenge;
      return result;
    }
    // Read after filling: sites enable their controls late.
    const buttons = await page.icimsApplication.buttons();
    if (buttons.submit && buttons.next) return held(`page ${step} shows both "${buttons.next}" and "${buttons.submit}"`);
    // Round 2: the final submit beside another submit control (such as "Submit Profile") is not chosen between.
    if (buttons.submit && buttons.otherSubmit) {
      return held(`page ${step}: iCIMS shows both "${buttons.submit}" and "${buttons.otherSubmit}"; the agent does not choose between submit controls`);
    }
    if (buttons.submit) {
      result.outcome = "last-page";
      return result;
    }
    if (buttons.otherSubmit) return held(`page ${step} shows "${buttons.otherSubmit}", which the agent does not click`);
    if (!buttons.next) return held(`page ${step} shows neither a "Next" nor a "Submit" control`);
    const invalidBefore = new Set((await readInvalidFieldsSafely(page)).map(invalidFieldKey));
    // The fields as they show after filling (a choice may draw a follow-up question), so only the page's own move counts.
    const fingerprint = (await currentFieldFingerprint(page)) ?? fieldFingerprint(pageForm.fields);
    if (!(await page.icimsApplication.clickNext(buttons.next))) return held(`"${buttons.next}" on page ${step} could not be clicked`);
    const moved = await waitForIcimsMove(page, { url, fingerprint, invalid: invalidBefore }, settle);
    if (moved.kind === "invalid") {
      const refused = invalidFieldPauses(form, filled.decisions, filled.pauses, moved.invalid);
      record(step, refused.decisions, refused.pauses);
      result.last = { step, form, decisions: refused.decisions, pauses: refused.pauses, unfilled };
      result.outcome = "paused";
      return result;
    }
    if (moved.kind === "stuck") return held(`page ${step} did not move on after "${buttons.next}" and showed no field error`);
    const after = await page.bodyText().catch(() => "");
    if (showsStrongConfirmation(after) && !showsStrongConfirmation(body)) {
      return held(`after "${buttons.next}" on page ${step} iCIMS showed what looks like a confirmation; check the application on the site before anything else (the run is not marked submitted)`);
    }
    await page.waitForFormReady?.();
  }
  return held(`the application had more than ${maxPages} pages`);
}
