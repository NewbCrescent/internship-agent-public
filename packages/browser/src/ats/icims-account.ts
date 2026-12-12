import type { Frame, Locator, Page } from "playwright-core";

import { icimsConsentTypeChoice, type IcimsListOption } from "@internship-agent/domain";

import { createCandidateReads, stillUnsolved, type CandidateReads } from "../candidate-reads";
import { findVisibleChallengeIn, type VisibleChallenge } from "../challenge";
import { ensureNameShim } from "../handshake-executor";
import { classifyWorkdayAccountMessage, WORKDAY_ACCOUNT_PATTERNS, type WorkdayAccountResult } from "./workday-account";

/**
 * iCIMS's candidate-account screens, mirroring workday-account.ts: the
 * email-first step, the create-profile form, the password screen of an
 * existing account, an email-verification notice or code, a CAPTCHA, and the
 * application behind them. Only visible controls are touched, and nothing is
 * typed until the whole screen is understood. The screens are read and
 * driven in iCIMS's same-host content frame when the page draws one (career-site
 * wrappers), else in the page; a frame on another host is never driven. This
 * module stores nothing and logs nothing; credentials pass through only.
 * Track 114: inside a dashboard CAPTCHA session (a session's reads) a solved widget counts as gone, and afterChallenge waits for iCIMS's answer after the candidate's turn without clicking anything.
 * Track 117: each box carries its own label and whether its statement is its whole own block, so the agent can read a bare "I accept" as agreement to the notice in that block.
 * Track 119: at the email step a required box in iCIMS's #gdpr_container also carries its container's visible text and its accessible description (aria-describedby), so the agent can read a bare "I accept" described only by iCIMS's consent-to-processing sentence.
 * Track 133: such a box may also sit beside iCIMS's notice (#gdpr_legal_text) and its data-retention preference list (#gdpr_consent_type), which the email step answers with its one this-job-only option before submitting; a box's own block over 600 characters is carried as `longBlock` so the agent can veto it; the nearest-text fallback skips empty paragraphs (iCIMS's stray `</p>`).
 * Track 164: a page showing no iCIMS content (no same-host content frame, no visible control in the top document) is read again for up to 15 s (`waitForIcimsContent`), since a career-site wrapper can draw iCIMS's frame late.
 * Track 213: the email step's iCIMS residency box (`#eu_resident`) is decided by the caller from the saved address (checked or left unchecked, never treated as consent); a checked box reveals iCIMS's consent block, which is read again and decided as before; a box the saved address does not settle stops the step before anything is typed (`residency-unknown`).
 */
export type IcimsAccountScreen = "email" | "sign-in" | "create" | "verify-email" | "code" | "captcha" | "application" | "other";

/** How long to wait for iCIMS's answer to a submit: by default 30 s after a create, 20 s otherwise, checked every 500 ms. */
export type IcimsWaitOptions = { timeoutMs?: number; pollMs?: number };

/** Track 164: how long the account step reads a page showing no iCIMS content again before stopping (every 500 ms by default). */
export const ICIMS_CONTENT_WAIT_MS = 15_000;

/**
 * `accepted` holds the statements of the boxes the step ticked. `message` is
 * the site's own error text (collapsed, at most 300 characters); callers
 * redact it. `detail` is a fixed agent-written phrase. `declined` holds the
 * option chosen in iCIMS's data-retention preference list, which declines
 * being contacted for further positions (Track 133). `residency` lists the
 * residency boxes the email step answered (Track 213).
 */
export type IcimsStepResult = { accepted: string[]; declined?: string[]; residency?: Array<{ label: string; checked: boolean }> } & (
  | { result: "next"; screen: IcimsAccountScreen }
  | { result: "consent-needed"; statement: string }
  | { result: "error"; kind: WorkdayAccountResult | null; message: string }
  | { result: "no-answer" }
  | { result: "submit-disabled" }
  | { result: "other"; detail: string }
  | { result: "residency-unknown"; label: string }
);

/** Track 117: a box's own label (required markers dropped) and whether its statement is the box's whole own block (iCIMS's #gdpr_container), not nearby text. */
export type IcimsBoxContext = {
  label: string;
  wholeBlock: boolean;
  /** Track 119: set only at the email step, for a required box in iCIMS's #gdpr_container with an accessible description; null otherwise. */
  described?: IcimsDescribedBox | null;
  /**
   * Track 133: the box's whole own block when over 600 characters (collapsed, descriptions removed, at most 20,000
   * characters); read only to veto the box, never as its statement.
   */
  longBlock?: string | null;
};
/** Track 119: the visible text of a box's #gdpr_container (its descriptions removed) and the box's accessible description. */
export type IcimsDescribedBox = {
  blockText: string;
  description: string;
  /** Track 133: iCIMS's #gdpr_legal_text beside a data-retention preference list. */
  notice?: string;
};
/** Track 213: iCIMS's residency box (#eu_resident) on the email step: its own label (required markers dropped) and accessible description. */
export type IcimsResidencyBox = { label: string; description: string };
/** Track 213: "check", "leave", or null when the saved address does not settle the box. */
export type IcimsResidencyDecision = (box: IcimsResidencyBox) => "check" | "leave" | null;
/** Decides one box; this module's steps always pass `box`. */
export type IcimsAcceptBox = (statement: string, box?: IcimsBoxContext) => boolean;

/** A browser step of the iCIMS account flow failed; the message is fixed and never carries a typed value. */
export class IcimsAccountStepError extends Error {}

export type IcimsProfileInput = { email: string; password: string; firstName: string; lastName: string; phone?: string };

const MARK = "data-ia-icims";
const OTHER_CAPTCHA = 'iframe[src*="hcaptcha"], iframe[src*="turnstile"]';
const ERRORS = '[role="alert"], .iCIMS_Error, .iCIMS_ErrorMessage, .error, .errorMessage, .field-error';
const CHECK_EMAIL = /check your (?:e-?mail|inbox)/i;

type InspectedBox = {
  ref: string;
  statement: string;
  label: string;
  wholeBlock: boolean;
  longBlock: string | null;
  required: boolean;
  checked: boolean;
  described: { blockText: string; description: string; notice?: string } | null;
  /** Track 213: set only for iCIMS's residency box (#eu_resident). */
  residency: IcimsResidencyBox | null;
};
type InspectedField = { ref: string; label: string; tag: string; type: string; required: boolean; value: string };
type Inspection = {
  email: string | null;
  passwords: string[];
  code: boolean;
  submits: string[];
  boxes: InspectedBox[];
  fields: InspectedField[];
  controls: number;
  text: string;
  /** Track 133: iCIMS's data-retention preference list in #gdpr_container (#gdpr_consent_type), when shown. */
  consentType: { ref: string; value: string; options: Array<{ value: string; text: string }> } | null;
};

/**
 * Runs inside the page: tags the visible controls of the form holding the
 * email or password inputs (else the page) with `data-ia-icims` handles and
 * describes them. Self-contained.
 */
function inspectIcimsIn(mark: string): Inspection {
  const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
  const shown = (element: Element): boolean => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    }
    return true;
  };
  for (const element of Array.from(document.querySelectorAll(`[${mark}]`))) element.removeAttribute(mark);
  const visibleInputs = Array.from(document.querySelectorAll("input, select, textarea")).filter(shown) as Array<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>;
  const isPassword = (element: Element) => element instanceof HTMLInputElement && element.type === "password";
  const isEmail = (element: Element) => element instanceof HTMLInputElement && (element.type === "email" || element.name === "loginName" || element.id === "email");
  const anchor = visibleInputs.find(isPassword) ?? visibleInputs.find(isEmail) ?? null;
  const scope: Element = anchor?.closest("form") ?? document.body;
  const inScope = visibleInputs.filter((element) => scope.contains(element));
  let counter = 0;
  const tag = (element: Element, name: string) => {
    const ref = `${name}-${counter++}`;
    element.setAttribute(mark, ref);
    return ref;
  };
  const labelOf = (element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => collapse(
    Array.from(element.labels ?? []).map((label) => label.textContent ?? "").join(" ")
    || element.getAttribute("aria-label") || element.closest("label")?.textContent || element.getAttribute("placeholder") || element.name || ""
  );
  const marker = /\s*(?:[*∗✱＊]+|\(required\))\s*$/i;
  const requiredOf = (element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, label: string) =>
    element.required || element.getAttribute("aria-required") === "true" || marker.test(label);
  const statementOf = (box: HTMLInputElement): { statement: string; wholeBlock: boolean; longBlock: string | null } => {
    const own = labelOf(box).replace(marker, "");
    if (own.length >= 40 && !/^(?:i agree|i accept|yes|agree|accept)\.?$/i.test(own)) return { statement: own.slice(0, 600), wholeBlock: false, longBlock: null };
    // Track 133: a whole own block over 600 characters is kept only to veto the box, never as its statement.
    let longBlock: string | null = null;
    // The box's own block: its highest ancestor below the form that holds no other control (iCIMS's
    // #gdpr_container, whose legal text sits beside the box's row). Screen-reader-only descriptions are
    // not the statement the candidate sees, and a block of more than 600 characters is not read as one.
    let block: Element | null = box.parentElement;
    while (block && block.parentElement && block.parentElement !== scope && !inScope.some((other) => other !== box && block!.parentElement!.contains(other))) {
      block = block.parentElement;
    }
    if (block && block !== scope && !inScope.some((other) => other !== box && block!.contains(other))) {
      let text = collapse((block as HTMLElement).innerText ?? block.textContent ?? "");
      const described = (box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)).filter((element): element is HTMLElement => element !== null);
      const hidden = Array.from(block.querySelectorAll(".sr-only, .visually-hidden, .screen-reader-text"));
      for (const element of [...described, ...hidden]) {
        const words = collapse((element as HTMLElement).innerText ?? element.textContent ?? "");
        const quiet = collapse(element.textContent ?? "");
        for (const remove of [words, quiet]) if (remove) text = text.split(remove).join(" ");
      }
      text = collapse(text);
      if (text.length > own.length && text.includes(own) && text.length <= 600) return { statement: text, wholeBlock: true, longBlock: null };
      if (text.length > 600 && text.includes(own)) longBlock = text.slice(0, 20_000);
    }
    const parts: string[] = [];
    // The text of the box's row's previous siblings (at most 3, stopping at another control).
    let row: Element = box;
    while (row.parentElement && row.parentElement !== scope) row = row.parentElement;
    let sibling = row.previousElementSibling;
    for (let taken = 0; sibling && taken < 3; sibling = sibling.previousElementSibling) {
      if (sibling.querySelector("input, select, textarea") || sibling.matches("input, select, textarea")) break;
      const text = collapse((sibling as HTMLElement).innerText ?? sibling.textContent ?? "");
      if (text) {
        parts.unshift(text);
        taken += 1;
      }
    }
    if (parts.length === 0) {
      // Else the nearest preceding paragraph, division, or span with no other control between it and the box.
      // Track 128: legal text in div/span containers, not only paragraphs. A container holding the box itself is
      // never its preceding block (that text is the whole-block path's, already refused above), so Track 117/119
      // paths keep their statements and a block over 600 characters is never excerpted here.
      let paragraph: string | null = null;
      for (const element of Array.from(scope.querySelectorAll("p, div, span, input, select, textarea"))) {
        if (element === box) break;
        if (element.tagName === "P" || element.tagName === "DIV" || element.tagName === "SPAN") {
          // Track 133: an empty paragraph, such as the one the HTML parser makes from iCIMS's stray `</p>` after
          // `<p><p>…</p></p>` (TRC and Keysight, captured 2026-12-02), is skipped, not read as the nearest text.
          if (!element.contains(box)) {
            const text = collapse((element as HTMLElement).innerText ?? element.textContent ?? "");
            if (text) paragraph = text;
          }
        } else paragraph = null;
      }
      if (paragraph) parts.push(paragraph);
    }
    parts.push(own);
    return { statement: collapse(parts.join(" ")).slice(0, 600), wholeBlock: false, longBlock };
  };
  const isConsentType = (element: Element) =>
    element instanceof HTMLSelectElement && (element.id === "gdpr_consent_type" || element.name === "gdpr_consent_type");
  // Track 119: a required box in iCIMS's #gdpr_container (no other control in it) whose aria-describedby targets all sit
  // inside that container and hold its only screen-reader text: the container's visible text (descriptions removed) and
  // the description. Null otherwise.
  // Track 133: the container may also hold iCIMS's data-retention preference list (#gdpr_consent_type) and nothing else;
  // then the box's own block, iCIMS's notice (#gdpr_legal_text), and the list's options must be all the container shows,
  // and the box carries its own block's text and the notice.
  const describedOf = (box: HTMLInputElement, required: boolean): { blockText: string; description: string; notice?: string } | null => {
    if (!required) return null;
    const container = box.closest("#gdpr_container");
    if (!container || container === scope || !scope.contains(container)) return null;
    const others = inScope.filter((other) => other !== box && container.contains(other));
    if (others.length > 1 || others.some((other) => !isConsentType(other))) return null;
    const ids = (box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
    if (ids.length === 0) return null;
    const described: Element[] = [];
    for (const id of ids) {
      const element = document.getElementById(id);
      if (!element || !container.contains(element)) return null;
      described.push(element);
    }
    const description = collapse(described.map((element) => element.textContent ?? "").join(" "));
    if (!description || description.length > 400) return null;
    for (const element of Array.from(container.querySelectorAll(".sr-only, .visually-hidden, .screen-reader-text"))) {
      if (!described.includes(element) && collapse(element.textContent ?? "")) return null;
    }
    const withoutDescriptions = (raw: string) => {
      let text = collapse(raw);
      for (const element of described) {
        const words = collapse((element as HTMLElement).innerText ?? element.textContent ?? "");
        const quiet = collapse(element.textContent ?? "");
        for (const remove of [words, quiet]) if (remove) text = text.split(remove).join(" ");
      }
      return collapse(text);
    };
    const blockText = withoutDescriptions((container as HTMLElement).innerText ?? container.textContent ?? "");
    if (others.length === 0) {
      if (blockText.length > 600) return null;
      return { blockText, description };
    }
    const legal = container.querySelector("#gdpr_legal_text");
    if (!legal) return null;
    const notice = collapse((legal as HTMLElement).innerText ?? legal.textContent ?? "");
    let own: Element = box;
    while (own.parentElement && own.parentElement !== container && !others.some((other) => own.parentElement!.contains(other))) own = own.parentElement;
    const ownText = withoutDescriptions((own as HTMLElement).innerText ?? own.textContent ?? "");
    let rest = blockText;
    const options = Array.from((others[0] as HTMLSelectElement).options).map((option) => collapse(option.textContent ?? ""));
    for (const remove of [notice, ...options, ownText]) if (remove) rest = rest.split(remove).join(" ");
    if (collapse(rest)) return null;
    if (notice.length > 600) return null;
    return { blockText: ownText, description, notice };
  };
  // Track 213: iCIMS's residency box (#eu_resident, gdpr.new.js's id): its label and the text of its aria-describedby targets.
  const residencyOf = (box: HTMLInputElement, label: string): { label: string; description: string } | null => {
    if (box.id !== "eu_resident" && box.name !== "eu_resident") return null;
    const description = collapse((box.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? "").filter(Boolean).join(" ")).slice(0, 400);
    return { label: label.replace(marker, ""), description };
  };
  const inspection: Inspection = { email: null, passwords: [], code: false, submits: [], boxes: [], fields: [], controls: 0, text: "", consentType: null };
  for (const element of inScope) {
    const type = element instanceof HTMLInputElement ? element.type.toLowerCase() : element.tagName.toLowerCase();
    if (element instanceof HTMLInputElement && ["hidden", "submit", "button", "image", "reset"].includes(type)) continue;
    inspection.controls += 1;
    if (isPassword(element)) {
      inspection.passwords.push(tag(element, "password"));
      continue;
    }
    if (element instanceof HTMLInputElement && type === "checkbox") {
      const label = labelOf(element);
      const read = statementOf(element);
      const required = requiredOf(element, label);
      inspection.boxes.push({
        ref: tag(element, "box"),
        statement: read.statement,
        label: label.replace(marker, ""),
        wholeBlock: read.wholeBlock,
        longBlock: read.longBlock,
        required,
        checked: element.checked,
        described: describedOf(element, required),
        residency: residencyOf(element, label)
      });
      continue;
    }
    const label = labelOf(element);
    const idText = `${element.getAttribute("autocomplete") ?? ""} ${element.name} ${element.id} ${label}`;
    if (element instanceof HTMLInputElement && (element.getAttribute("autocomplete") === "one-time-code" || /verification code|one[- ]time|security code/i.test(idText))) {
      inspection.code = true;
    }
    const ref = tag(element, "field");
    if (inspection.consentType === null && isConsentType(element) && element.closest("#gdpr_container")) {
      inspection.consentType = {
        ref,
        value: element.value,
        options: Array.from((element as HTMLSelectElement).options).map((option) => ({ value: option.value, text: collapse(option.textContent ?? "") }))
      };
    }
    if (isEmail(element) && inspection.email === null) inspection.email = ref;
    inspection.fields.push({ ref, label: label.replace(marker, ""), tag: element.tagName.toLowerCase(), type, required: requiredOf(element, label), value: element.value ?? "" });
  }
  const submitText = /^(?:next|continue|submit|log ?in|sign ?in|submit profile|create (?:profile|account)|register)$/i;
  for (const control of Array.from(scope.querySelectorAll("input[type=submit], button[type=submit], button:not([type])"))) {
    if (!shown(control)) continue;
    const text = collapse(control instanceof HTMLInputElement ? control.value : (control as HTMLElement).innerText ?? control.textContent ?? "");
    if (submitText.test(text)) inspection.submits.push(tag(control, "submit"));
  }
  inspection.text = collapse(document.body?.innerText ?? "").slice(0, 5_000);
  return inspection;
}

const visible = (scope: Page | Frame, selector: string): Locator => scope.locator(selector).filter({ visible: true });
const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
const NAME_SHIM = "globalThis.__name = globalThis.__name || ((target) => target);";

const hostOf = (page: Page) => {
  try { return new URL(page.url()).hostname; } catch { return ""; }
};

const CONTENT_FRAME = "icims_content_iframe";

/** iCIMS's content frame: a direct, same-host child of the top document named icims_content_iframe or loaded with in_iframe=1. */
function contentFrameState(frame: Frame, main: Frame, pageHost: string): "yes" | "no" | "loading" {
  if (frame === main || frame.parentFrame() !== main || frame.isDetached()) return "no";
  const named = frame.name() === CONTENT_FRAME;
  let url: URL;
  try { url = new URL(frame.url()); } catch { return named ? "loading" : "no"; }
  if (url.protocol === "about:") return named ? "loading" : "no";
  if (url.hostname.toLowerCase() !== pageHost) return "no";
  return named || url.searchParams.get("in_iframe") === "1" ? "yes" : "no";
}

/**
 * The frame holding iCIMS's account screens. iCIMS career sites draw the
 * email step, sign-in, and create-profile forms inside a same-host content
 * frame (`icims_content_iframe`, `?in_iframe=1`); a page without one is read
 * itself. A frame on another host is never chosen.
 */
export async function icimsAccountFrame(page: Page): Promise<Frame> {
  const main = page.mainFrame();
  const pageHost = hostOf(page).toLowerCase();
  if (!pageHost) return main;
  const content = page.frames().find((frame) => contentFrameState(frame, main, pageHost) !== "no");
  if (!content) return main;
  await content.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => undefined);
  return contentFrameState(content, main, pageHost) === "yes" ? content : main;
}

async function inspect(page: Page, frame: Frame): Promise<Inspection> {
  await ensureNameShim(page);
  if (frame !== page.mainFrame()) await frame.evaluate(NAME_SHIM);
  return frame.evaluate(inspectIcimsIn, MARK);
}

const byRef = (frame: Frame, ref: string) => frame.locator(`[${MARK}="${ref}"]`).first();

/** The challenge the page or iCIMS's content frame shows (the top document first); inside a session a solved widget counts as gone. */
async function readIcimsChallenge(page: Page, frame: Frame, reads: CandidateReads): Promise<VisibleChallenge | null> {
  try {
    await ensureNameShim(page);
    const seen = await stillUnsolved(page, await page.evaluate(findVisibleChallengeIn), reads);
    if (seen) return seen;
  } catch {
    // A read during a navigation.
  }
  if (frame === page.mainFrame()) return null;
  try {
    await frame.evaluate(NAME_SHIM);
    return await stillUnsolved(frame, await frame.evaluate(findVisibleChallengeIn), reads);
  } catch {
    return null;
  }
}

function screenOf(url: string, inspection: Inspection, captcha: boolean): IcimsAccountScreen {
  if (captcha || WORKDAY_ACCOUNT_PATTERNS.ROBOT.test(inspection.text)) return "captcha";
  if (inspection.passwords.length >= 2) return "create";
  if (inspection.passwords.length === 1) return "sign-in";
  if (inspection.code) return "code";
  if (WORKDAY_ACCOUNT_PATTERNS.VERIFY.test(inspection.text) || CHECK_EMAIL.test(inspection.text)) return "verify-email";
  if (inspection.email && inspection.submits.length > 0) return "email";
  let path = "";
  try { path = new URL(url).pathname; } catch { /* unreadable */ }
  if (!/\/login\/?$/.test(path) && inspection.controls > 0) return "application";
  return "other";
}

/**
 * Which iCIMS account screen (or the application behind it) the page shows.
 * Inside a session (reads.solvedWidgetsClear) only the challenge read decides
 * "captcha", so a solved widget's frame Playwright still calls visible does not keep the screen there.
 */
export async function readIcimsAccountScreen(page: Page, reads: CandidateReads = createCandidateReads()): Promise<IcimsAccountScreen> {
  return (await readScreenAndContent(page, reads)).screen;
}

/** Track 164: the screen, and whether the page shows no iCIMS content: no same-host content frame and no visible control in the top document. */
async function readScreenAndContent(page: Page, reads: CandidateReads): Promise<{ screen: IcimsAccountScreen; bare: boolean }> {
  const frame = await icimsAccountFrame(page);
  const seen = await readIcimsChallenge(page, frame, reads);
  const captcha = seen !== null
    || (!reads.solvedWidgetsClear && (
      (await visible(page, OTHER_CAPTCHA).count().catch(() => 0)) > 0
      || (frame !== page.mainFrame() && (await visible(frame, OTHER_CAPTCHA).count().catch(() => 0)) > 0)
    ));
  const inspection = await inspect(page, frame);
  const screen = screenOf(frame.url(), inspection, captcha);
  return { screen, bare: screen === "other" && frame === page.mainFrame() && inspection.controls === 0 };
}

/**
 * Track 164: while the page shows no iCIMS content (a career-site wrapper whose content frame is not drawn yet;
 * careers-reyescocacola.icims.com on 2026-12-04 showed only its header and footer), reads the screen again every `pollMs`
 * (500 ms) up to `timeoutMs` (ICIMS_CONTENT_WAIT_MS): "content" once any other screen shows, "bare" when the time runs out on
 * a page still showing no iCIMS content, and "other" at once for an unrecognized page that has a content frame or a visible
 * control. Reads only; never clicks or types.
 */
export async function waitForIcimsContent(
  page: Page,
  reads: CandidateReads = createCandidateReads(),
  wait: IcimsWaitOptions = {}
): Promise<"content" | "bare" | "other"> {
  const timeoutMs = wait.timeoutMs ?? ICIMS_CONTENT_WAIT_MS;
  const pollMs = wait.pollMs ?? 500;
  const deadline = Date.now() + timeoutMs;
  let bare = false;
  for (;;) {
    try {
      const read = await readScreenAndContent(page, reads);
      if (read.screen !== "other") return "content";
      if (!read.bare) return "other";
      bare = true;
    } catch {
      // A read during a navigation: read again.
    }
    if (Date.now() >= deadline) return bare ? "bare" : "other";
    await page.waitForTimeout(pollMs);
  }
}

function onHost(page: Page, host: string): boolean {
  try { return new URL(page.url()).hostname === host; } catch { return false; }
}

/** Types a value and checks the field holds it; failures never carry the value or Playwright's text. */
async function typeInto(field: Locator, value: string, failure: string): Promise<void> {
  try {
    await field.fill(value, { timeout: 10_000 });
    if ((await field.inputValue({ timeout: 10_000 })) !== value) throw new Error("mismatch");
  } catch {
    throw new IcimsAccountStepError(failure);
  }
}

async function check(frame: Frame, ref: string): Promise<void> {
  const box = byRef(frame, ref);
  try {
    await box.check({ timeout: 10_000 });
  } catch {
    try {
      await box.check({ force: true, timeout: 10_000 });
    } catch {
      throw new IcimsAccountStepError("a consent checkbox could not be checked");
    }
  }
}

/** Track 213: unchecks iCIMS's residency box when the saved address is in none of its regions. */
async function uncheck(frame: Frame, ref: string): Promise<void> {
  const box = byRef(frame, ref);
  try {
    await box.uncheck({ timeout: 10_000 });
  } catch {
    try {
      await box.uncheck({ force: true, timeout: 10_000 });
    } catch {
      throw new IcimsAccountStepError("a residency checkbox could not be unchecked");
    }
  }
}

async function click(frame: Frame, ref: string, failure: string): Promise<void> {
  try {
    await byRef(frame, ref).click({ timeout: 10_000 });
  } catch {
    throw new IcimsAccountStepError(failure);
  }
}

async function isControlDisabled(locator: Locator): Promise<boolean> {
  try {
    return await locator.evaluate(
      (element) =>
        (element as HTMLButtonElement | HTMLInputElement).disabled === true ||
        element.matches(":disabled") ||
        element.getAttribute("aria-disabled") === "true",
      undefined,
      { timeout: 1_000 }
    );
  } catch {
    return false;
  }
}

async function clickSubmit(frame: Frame, ref: string, wait: IcimsWaitOptions | undefined, failure: string): Promise<"clicked" | "disabled"> {
  const control = byRef(frame, ref);
  try {
    await control.click({ timeout: Math.min(wait?.timeoutMs ?? 10_000, 10_000) });
    return "clicked";
  } catch {
    if (await isControlDisabled(control)) return "disabled";
    throw new IcimsAccountStepError(failure);
  }
}

async function errorText(scope: Frame): Promise<string> {
  const texts = await visible(scope, ERRORS).allInnerTexts().catch(() => [] as string[]);
  return [...new Set(texts.map(collapse).filter(Boolean))].join(" ");
}

/**
 * Which boxes to tick; a required box the candidate's settings do not accept stops the step before anything is typed.
 * Track 119: only the email step passes `described`, so only there does a box carry its accessible description.
 */
function boxPlan(boxes: InspectedBox[], accept: IcimsAcceptBox, described: boolean): { tick: InspectedBox[]; refused: InspectedBox | null } {
  const tick: InspectedBox[] = [];
  for (const box of boxes) {
    if (box.checked) continue;
    if (accept(box.statement, { label: box.label, wholeBlock: box.wholeBlock, described: described ? box.described : null, longBlock: box.longBlock })) tick.push(box);
    else if (box.required) return { tick, refused: box };
  }
  return { tick, refused: null };
}

/**
 * Waits for iCIMS's answer to a submit: a different screen, a CAPTCHA, visible
 * error text, leaving the host, or the deadline.
 */
async function settle(
  page: Page,
  after: "sign-in" | "create",
  from: IcimsAccountScreen,
  host: string,
  accepted: string[],
  wait: IcimsWaitOptions = {},
  reads: CandidateReads = createCandidateReads()
): Promise<IcimsStepResult> {
  const timeoutMs = wait.timeoutMs ?? (after === "create" ? 30_000 : 20_000);
  const pollMs = wait.pollMs ?? 500;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(pollMs);
    if (!onHost(page, host)) return { accepted, result: "other", detail: "the page left the iCIMS site" };
    let screen: IcimsAccountScreen;
    let errors: string;
    try {
      screen = await readIcimsAccountScreen(page, reads);
      if (screen === "captcha") return { accepted, result: "next", screen };
      errors = await errorText(await icimsAccountFrame(page));
    } catch {
      continue; // A navigation is under way.
    }
    if (errors) return { accepted, result: "error", kind: classifyWorkdayAccountMessage(after, errors), message: errors.slice(0, 300) };
    if (screen !== from) return { accepted, result: "next", screen };
  }
  return { accepted, result: "no-answer" };
}

const FIRST_NAME = /^(?:legal )?first name$|^given name$/i;
const LAST_NAME = /^(?:legal )?last name$|^family name$|^surname$/i;
const EMAIL_LABEL = /^e-?mail(?: address)?$/i;
const LOGIN_LABEL = /^(?:login|log ?in name|user ?name|user ?id|login id)$/i;
const PHONE_LABEL = /^(?:phone|mobile|cell)(?: phone)?(?: number)?$/i;

/**
 * Enters the email on the email-first step, ticks the boxes `accept` allows, and submits it.
 * Track 213: iCIMS's residency box is answered first with `residency` (the saved address); without a decision the step stops before anything is typed.
 */
export async function submitIcimsEmail(
  page: Page,
  email: string,
  accept: IcimsAcceptBox,
  host: string,
  wait?: IcimsWaitOptions,
  reads: CandidateReads = createCandidateReads(),
  residency?: IcimsResidencyDecision
): Promise<IcimsStepResult> {
  if (!onHost(page, host)) return { accepted: [], result: "other", detail: "the page is not on the iCIMS site" };
  const frame = await icimsAccountFrame(page);
  let inspection = await inspect(page, frame);
  if (!inspection.email) return { accepted: [], result: "other", detail: "the email step has no email field" };
  if (inspection.submits.length !== 1) return { accepted: [], result: "other", detail: "no single submit control" };
  // Track 213: the residency box is a statement of fact from the saved address, never a consent; it is decided before anything else.
  const answered: Array<{ label: string; checked: boolean }> = [];
  const toCheck: string[] = [];
  const toUncheck: string[] = [];
  for (const box of inspection.boxes) {
    if (!box.residency) continue;
    const decision = residency ? residency(box.residency) : null;
    if (decision === null) return { accepted: [], result: "residency-unknown", label: box.residency.label || box.statement };
    if (decision === "check" && !box.checked) toCheck.push(box.ref);
    if (decision === "leave" && box.checked) toUncheck.push(box.ref);
    answered.push({ label: box.residency.label, checked: decision === "check" });
  }
  if (toCheck.length > 0 || toUncheck.length > 0) {
    for (const ref of toCheck) await check(frame, ref);
    for (const ref of toUncheck) await uncheck(frame, ref);
    // iCIMS shows or hides its consent block (#gdpr_container) on the box's change, so the step is read again.
    inspection = await inspect(page, frame);
    if (!inspection.email || inspection.submits.length !== 1) {
      return { accepted: [], result: "other", detail: "the email step changed after its residency box was answered" };
    }
  }
  // A refusal below may leave the residency box checked, but nothing is typed or submitted.
  const { tick, refused } = boxPlan(inspection.boxes.filter((box) => !box.residency), accept, true);
  if (refused) return { accepted: [], result: "consent-needed", statement: refused.statement };
  // Track 133: iCIMS's data-retention preference list is answered with its one this-job-only option, never an opt-in.
  let choice: { ref: string; option: IcimsListOption } | null = null;
  if (inspection.consentType) {
    const option = icimsConsentTypeChoice(inspection.consentType.options);
    if (!option) return { accepted: [], result: "other", detail: "the email step asks for a data-retention preference the agent does not recognize" };
    if (inspection.consentType.value !== option.value) choice = { ref: inspection.consentType.ref, option };
  }
  await typeInto(byRef(frame, inspection.email), email, "the email field could not be filled");
  const accepted: string[] = [];
  for (const box of tick) {
    await check(frame, box.ref);
    accepted.push(box.statement);
  }
  if (choice) await chooseOption(frame, choice.ref, choice.option.value);
  const declined = choice ? [choice.option.text] : undefined;
  const extra = { ...(declined ? { declined } : {}), ...(answered.length > 0 ? { residency: answered } : {}) };
  if ((await clickSubmit(frame, inspection.submits[0]!, wait, "the email step's submit control could not be clicked")) === "disabled") {
    return { accepted, ...extra, result: "submit-disabled" };
  }
  const result = await settle(page, "sign-in", "email", host, accepted, wait, reads);
  return { ...result, ...extra };
}

/** Track 133: chooses an option of a list by its value and checks the list holds it. */
async function chooseOption(frame: Frame, ref: string, value: string): Promise<void> {
  try {
    const list = byRef(frame, ref);
    await list.selectOption({ value }, { timeout: 10_000 });
    if ((await list.inputValue({ timeout: 10_000 })) !== value) throw new Error("mismatch");
  } catch {
    throw new IcimsAccountStepError("the data-retention preference could not be chosen");
  }
}

/**
 * Fills iCIMS's create-profile form (name, email, login, phone when given,
 * password and its confirmation), ticks the boxes `accept` allows, calls
 * `beforeSubmit`, and submits it. Any other required field stops the step
 * before anything is typed.
 */
export async function createIcimsProfile(
  page: Page,
  input: IcimsProfileInput,
  accept: IcimsAcceptBox,
  beforeSubmit: () => void,
  host: string,
  wait?: IcimsWaitOptions,
  reads: CandidateReads = createCandidateReads()
): Promise<IcimsStepResult> {
  if (!onHost(page, host)) return { accepted: [], result: "other", detail: "the page is not on the iCIMS site" };
  const frame = await icimsAccountFrame(page);
  const inspection = await inspect(page, frame);
  if (inspection.passwords.length !== 2) return { accepted: [], result: "other", detail: "the create-profile form has unexpected password fields" };
  if (inspection.submits.length !== 1) return { accepted: [], result: "other", detail: "no single submit control" };
  const typed: Array<{ ref: string; value: string; failure: string }> = [];
  for (const field of inspection.fields) {
    if (FIRST_NAME.test(field.label)) typed.push({ ref: field.ref, value: input.firstName, failure: "the first-name field could not be filled" });
    else if (LAST_NAME.test(field.label)) typed.push({ ref: field.ref, value: input.lastName, failure: "the last-name field could not be filled" });
    else if (EMAIL_LABEL.test(field.label) || field.type === "email") {
      if (field.value.trim().toLocaleLowerCase("en-US") !== input.email.toLocaleLowerCase("en-US")) {
        typed.push({ ref: field.ref, value: input.email, failure: "the email field could not be filled" });
      }
    } else if (LOGIN_LABEL.test(field.label)) typed.push({ ref: field.ref, value: input.email, failure: "the login field could not be filled" });
    else if (PHONE_LABEL.test(field.label) || field.type === "tel") {
      if (input.phone) typed.push({ ref: field.ref, value: input.phone, failure: "the phone field could not be filled" });
      else if (field.required) return { accepted: [], result: "other", detail: `the create-profile form asks for "${field.label.slice(0, 80)}"` };
    } else if (field.required) {
      return { accepted: [], result: "other", detail: `the create-profile form asks for "${(field.label || "an unlabeled field").slice(0, 80)}"` };
    }
  }
  const { tick, refused } = boxPlan(inspection.boxes, accept, false);
  if (refused) return { accepted: [], result: "consent-needed", statement: refused.statement };
  for (const entry of typed) await typeInto(byRef(frame, entry.ref), entry.value, entry.failure);
  await typeInto(byRef(frame, inspection.passwords[0]!), input.password, "the password field could not be filled");
  await typeInto(byRef(frame, inspection.passwords[1]!), input.password, "the confirm-password field could not be filled");
  const accepted: string[] = [];
  for (const box of tick) {
    await check(frame, box.ref);
    accepted.push(box.statement);
  }
  beforeSubmit();
  await click(frame, inspection.submits[0]!, "the create-profile submit control could not be clicked");
  return settle(page, "create", "create", host, accepted, wait, reads);
}

/** Signs in with the saved password on the password screen of an existing account. */
export async function signInToIcims(
  page: Page,
  input: { email: string; password: string },
  host: string,
  wait?: IcimsWaitOptions,
  reads: CandidateReads = createCandidateReads()
): Promise<IcimsStepResult> {
  if (!onHost(page, host)) return { accepted: [], result: "other", detail: "the page is not on the iCIMS site" };
  const frame = await icimsAccountFrame(page);
  const inspection = await inspect(page, frame);
  if (inspection.passwords.length !== 1) return { accepted: [], result: "other", detail: "the sign-in form has unexpected fields" };
  if (inspection.submits.length !== 1) return { accepted: [], result: "other", detail: "no single submit control" };
  const login = inspection.fields.find((field) => field.ref === inspection.email) ?? inspection.fields.find((field) => LOGIN_LABEL.test(field.label));
  if (login && !login.value.trim()) await typeInto(byRef(frame, login.ref), input.email, "the email field could not be filled");
  await typeInto(byRef(frame, inspection.passwords[0]!), input.password, "the password field could not be filled");
  if ((await clickSubmit(frame, inspection.submits[0]!, wait, "the sign-in submit control could not be clicked")) === "disabled") {
    return { accepted: [], result: "submit-disabled" };
  }
  return settle(page, "sign-in", "sign-in", host, [], wait, reads);
}

export type IcimsAccountSteps = {
  screen(): Promise<IcimsAccountScreen>;
  /** Track 213: `residency` answers iCIMS's residency box from the saved address; without it such a box stops the step (`residency-unknown`). */
  submitEmail(email: string, accept: IcimsAcceptBox, wait?: IcimsWaitOptions, residency?: IcimsResidencyDecision): Promise<IcimsStepResult>;
  createProfile(input: IcimsProfileInput, accept: IcimsAcceptBox, beforeSubmit: () => void, wait?: IcimsWaitOptions): Promise<IcimsStepResult>;
  signIn(input: { email: string; password: string }, wait?: IcimsWaitOptions): Promise<IcimsStepResult>;
  /** Opens a link (an emailed verification link) in a new tab of the same browser context, then closes it. */
  openInNewTab(url: string): Promise<void>;
  goto(url: string): Promise<void>;
  /** Track 114: the CAPTCHA the page or iCIMS's content frame shows (inside a session a solved widget counts as gone); null when none. */
  challenge?(): Promise<VisibleChallenge | null>;
  /** Track 114: waits for iCIMS's answer to the agent's submit (`from`'s) after the candidate's turn on a CAPTCHA, without clicking anything. */
  afterChallenge?(from: IcimsAccountScreen, after: "sign-in" | "create", wait?: IcimsWaitOptions): Promise<IcimsStepResult>;
  /** Track 114: the text of iCIMS's content frame (collapsed, at most 20,000 characters); "" when the page has no content frame or on any error. Read only. */
  contentText?(): Promise<string>;
  /** Track 164: reads the screen again while the page shows no iCIMS content, up to 15 s by default (`waitForIcimsContent`). Read only. */
  waitForContent?(wait?: IcimsWaitOptions): Promise<"content" | "bare" | "other">;
};

/** iCIMS's account steps on a Playwright page; the host is read from the page when each step runs. */
export function icimsAccountSteps(page: Page, reads: CandidateReads = createCandidateReads()): IcimsAccountSteps {
  return {
    screen: () => readIcimsAccountScreen(page, reads),
    submitEmail: (email, accept, wait, residency) => submitIcimsEmail(page, email, accept, hostOf(page), wait, reads, residency),
    createProfile: (input, accept, beforeSubmit, wait) => createIcimsProfile(page, input, accept, beforeSubmit, hostOf(page), wait, reads),
    signIn: (input, wait) => signInToIcims(page, input, hostOf(page), wait, reads),
    challenge: async () => readIcimsChallenge(page, await icimsAccountFrame(page), reads),
    afterChallenge: async (from, after, wait) => {
      const host = hostOf(page);
      if (!onHost(page, host)) return { accepted: [], result: "other", detail: "the page is not on the iCIMS site" };
      return settle(page, after, from, host, [], wait, reads);
    },
    contentText: async () => {
      try {
        const frame = await icimsAccountFrame(page);
        if (frame === page.mainFrame()) return "";
        return collapse(await frame.locator("body").innerText({ timeout: 5_000 })).slice(0, 20_000);
      } catch {
        return "";
      }
    },
    waitForContent: (wait) => waitForIcimsContent(page, reads, wait),
    openInNewTab: async (url) => {
      const tab = await page.context().newPage();
      try {
        await tab.goto(url, { waitUntil: "load" });
      } finally {
        await tab.close();
      }
    },
    goto: async (url) => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    }
  };
}
