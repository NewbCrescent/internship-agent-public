import { basename } from "node:path";

import type { Locator, Page } from "playwright-core";

import {
  clipDecisionText,
  digitsOnlyPayAnswer,
  isWorkdayRequiredErrorText,
  isWorkdaySkillsFieldId,
  normalizeAnswerText,
  pauseOptions,
  questionTextOf,
  typedSearchPick,
  WORKDAY_REQUIRED_QUESTION_PREFIX,
  type ApplicationHistory,
  type BrowserField,
  type FillDecision,
  type PauseRecord,
  type RecognizedForm
} from "@internship-agent/domain";

import { recognizeFields, recognizeForm, waitForStableControls, type RawControl } from "../form-recognition";
import { applyDecisions, createPlaywrightPage, ensureNameShim, FieldUnfillable, unfilledPause, type BrowserPage, type UnfilledField } from "../handshake-executor";
import { captureStopRegion } from "../stop-evidence";
import { capturePostSubmitEvidence, type InvalidField, type PostSubmitEvidence, type WorkdayFieldRegion } from "../submission-outcome";
import { classifyFieldRole, classifyUploadRole, hasTranscriptField, isSensitiveRole } from "./field-roles";
import { isHearAboutQuestion, pickHearAboutOption } from "./hear-about";
import {
  completeWorkdayPasswordReset,
  createWorkdayAccount,
  isWorkdayAccountStep,
  readWorkdayAccountScreen,
  requestWorkdayPasswordReset,
  workdayAccountStepBlank,
  resendWorkdayVerification,
  signInToWorkday,
  type WorkdayAccountOutcome,
  type WorkdayAccountScreen,
  type WorkdayCredentials,
  type WorkdayFlowOutcome,
  type WorkdayResendResult,
  type WorkdayResetRequestResult,
  type WorkdayResetResult,
  type WorkdaySettleOptions
} from "./workday-account";
import { fillWorkdayHistory, typeIntoDateSection, type HistoryFillResult } from "./workday-history";
import {
  closeWorkdayLists,
  openWorkdayListbox,
  pickWorkdayListboxOption,
  pickWorkdayPromptOption,
  settleWorkdayOptions,
  workdayPromptOptions
} from "./workday-lists";

/**
 * Workday career-site application flow. Markers are Workday's own
 * `data-automation-id` attributes, observed on live sites: the job page's
 * Apply (`adventureButton`), the Apply Manually choice, a multi-step
 * `applyFlowPage` with a `progressBar`, fields in `formField-*` containers,
 * and the footer's next button (Save and Continue, then Submit on Review).
 */
export type WorkdayStep = { index: number; total: number; name: string };

export type WorkdayPage = BrowserPage & {
  /**
   * Opens the application (Apply → Apply Manually, or Continue Application for a saved draft) unless it is already open: `closed` when Workday shows its
   * closed-posting page, `challenge` when a security check shows instead (never solved), `unavailable` when Workday
   * shows its planned-maintenance page, `missing` when neither the application nor any of those pages appeared,
   * `rate-limited` when neither appeared and Workday's own host answered HTTP 429 (too many requests) while the page was open (never worked around),
   * `account-load-failed` when the account step's form never drew while a request to the career site's own host failed at the network level (Track 150; the agent waits and the next pass tries again).
   */
  enterApplication(): Promise<"flow" | "sign-in" | "missing" | "closed" | "challenge" | "unavailable" | "rate-limited" | "account-load-failed">;
  activeStep(): Promise<WorkdayStep | null>;
  /** A sign-in or create-account form is showing instead of the application. */
  signInRequired(): Promise<boolean>;
  /**
   * Clicks the footer's next button and waits for the next step or Workday's
   * errors: `errors` are their distinct texts, `details` each error with the
   * field it sits on (absent when Workday showed no error text).
   */
  nextStep(): Promise<{ moved: boolean; errors: string[]; details?: WorkdayPageError[] }>;
  /** Workday's visible error list (inline field errors, the error banner, alerts); optional so in-memory pages can omit it. */
  workdayErrors?(): Promise<WorkdayPageError[]>;
  /** (Track 95) The ids of the step's visible fields as recognizeForm would give them, read without opening any list; optional so in-memory pages can omit it. */
  visibleFieldIds?(): Promise<string[]>;
  /** The footer button's text (Workday labels it Submit on the Review step). */
  footerAction(): Promise<string | null>;
  /** Fills this step's Work Experience and Education sections; null when it has neither. */
  fillHistory(history: ApplicationHistory, answers: Map<string, string>): Promise<HistoryFillResult | null>;
  /** Clicks Back until the named step is active; false when it cannot get there. */
  backTo(stepName: string): Promise<boolean>;
  /** Which account screen (or the application) is showing. Optional so in-memory pages can omit account steps. */
  accountScreen?(): Promise<WorkdayAccountScreen>;
  /** Signs in with saved credentials on the given Workday host; `options` change how long it waits for Workday's answer. */
  signInToAccount?(credentials: WorkdayCredentials, host: string, options?: WorkdaySettleOptions): Promise<WorkdayAccountOutcome>;
  /** Creates a candidate account on the given Workday host; returns the terms checkbox label it checked. */
  createAccount?(
    credentials: WorkdayCredentials,
    host: string,
    options?: WorkdaySettleOptions
  ): Promise<{ outcome: WorkdayAccountOutcome; termsLabel: string | null }>;
  /** Clicks the sign-in page's own resend-verification control once; "missing" when the page shows none. */
  resendVerification?(email: string, host: string, options?: WorkdaySettleOptions): Promise<WorkdayFlowOutcome<WorkdayResendResult>>;
  /** Asks for a password-reset email with Workday's "Forgot your password?" form; "missing" when the page shows no such control. */
  requestPasswordReset?(email: string, host: string, options?: WorkdaySettleOptions): Promise<WorkdayFlowOutcome<WorkdayResetRequestResult>>;
  /** Opens the emailed password-reset link in a new tab and sets the password `credentials.password()` returns, called once, right before typing. */
  completePasswordReset?(
    link: string,
    credentials: { email: string; password: () => string },
    host: string,
    options?: WorkdaySettleOptions
  ): Promise<WorkdayFlowOutcome<WorkdayResetResult>>;
  /** Opens a link in a new tab of the same browser context (the run's profile), then closes the tab. */
  openInNewTab?(url: string): Promise<void>;
  /** Navigates this tab to a URL. */
  goto?(url: string): Promise<void>;
};

const FIELD = '[data-automation-id^="formField-"]';
const APPLY_FLOW = '[data-automation-id="applyFlowPage"]';
const NEXT = '[data-automation-id="pageFooterNextButton"]';
const ACTIVE_STEP = '[data-automation-id="progressBarActiveStep"]';
const RESUME_UPLOAD = 'input[type="file"][data-automation-id="file-upload-input-ref"]';
const BACK = '[data-automation-id="pageFooterBackButton"]';
const ACCOUNT_BUTTONS = '[data-automation-id="SignInWithEmailButton"], [data-automation-id="createAccountSubmitButton"], [data-automation-id="signInSubmitButton"]';
const APPLY_BUTTON = '[data-automation-id="adventureButton"]';
/** Workday's own page for a job path that no longer exists (seen live 2026-11-25 on five closed postings). */
const CLOSED_PAGE = '[data-automation-id="errorContainer"]';
/** Workday's Cloudflare block page (seen live 2026-11-25 after Apply Manually on employer-a.wd115). */
const SECURITY_CHECK = '[data-automation-id="cloudflare_error"]';
/** Workday's words for a closed posting; the second phrase is not yet seen live. */
export function isWorkdayClosedPostingText(text: string): boolean {
  return /\bthe page you are looking for doesn['’]t exist\b|\bjob posting is no longer available\b/i.test(text.replace(/\s+/g, " "));
}

/** Workday's planned-maintenance page: community.workday.com/maintenance-page, or its words (seen live 2026-11-28 on five tenants during Workday's 07:00–10:00 UTC window, Track 97). Pure. */
export function isWorkdayMaintenancePage(url: string, text: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" && parsed.hostname.toLowerCase() === "community.workday.com" && /^\/maintenance-page\/?$/i.test(parsed.pathname)) return true;
  } catch {
    // Not an address: the words alone decide.
  }
  return /\bworkday is (?:currently unavailable|performing planned maintenance)\b/i.test(text.replace(/\s+/g, " "));
}

/** An address's host name, lower-cased; empty when it is not an address. */
const workdayHostOf = (address: string): string => {
  try { return new URL(address).hostname.toLowerCase(); } catch { return ""; }
};

/**
 * (Track 129) Workday's career site answered "Too many requests": one of `answered429` (addresses that answered HTTP 429)
 * is on the page's own host. Seen live 2026-12-02: employer-a.wd115's job page stayed on its loading dots after its approot
 * request got 429, and walmart.wd504's application stayed blank after Apply Manually when its job and userprofile
 * requests got 429. Another host's 429 (a CDN, LinkedIn's widget) never counts. Pure.
 */
export function isWorkdayRateLimited(pageUrl: string, answered429: ReadonlyArray<string>): boolean {
  const host = workdayHostOf(pageUrl);
  if (!host) return false;
  return answered429.some((address) => workdayHostOf(address) === host);
}

/** A request the browser could not complete: Playwright's Request.failure() text (Chromium's "net::ERR_…"). */
export type WorkdayFailedRequest = { url: string; errorText: string };

/**
 * (Track 150) A request to the career site's own host failed at the network level, neither cancelled (net::ERR_ABORTED)
 * nor blocked (net::ERR_BLOCKED_BY_…). Seen live 2026-12-04: zebra.wd501's sign-in panel request (/wday/calypso/cxs/
 * account/…/authproviders) failed with net::ERR_NETWORK_CHANGED and its Create Account/Sign In step never drew.
 * Another host's failure (a CDN, an analytics tag) never counts. Pure.
 */
export function isWorkdayLoadFailure(pageUrl: string, failed: ReadonlyArray<WorkdayFailedRequest>): boolean {
  const host = workdayHostOf(pageUrl);
  if (!host) return false;
  return failed.some((request) => workdayHostOf(request.url) === host
    && /^net::ERR_[A-Z0-9_]+$/i.test(request.errorText.trim())
    && !/^net::ERR_(?:ABORTED|BLOCKED_BY_[A-Z0-9_]+)$/i.test(request.errorText.trim()));
}

/**
 * Workday's own "Create Account/Sign In" step met inside the walk: the
 * account wall, never questions. A password field is never planned, filled,
 * or paused.
 */
export class WorkdayAccountWall extends Error {}

/**
 * Real Workday sites draw the apply flow (with its "Create Account/Sign In"
 * step) before the account form, so the flow alone does not mean the
 * application is open. Waits only while the active step is not attached yet;
 * a flow already on another step returns at once.
 */
async function onAccountStep(page: Page): Promise<boolean> {
  const step = page.locator(ACTIVE_STEP).first();
  await step.waitFor({ state: "attached", timeout: 10_000 }).catch(() => undefined);
  const text = await step.innerText({ timeout: 2_000 }).catch(() => "");
  return isWorkdayAccountStep(text);
}

/** Waits for the account form Workday draws after the flow (a timeout is tolerated). */
async function waitForAccountForm(page: Page): Promise<void> {
  await Promise.race([
    page.locator('input[type="password"]').first().waitFor({ state: "visible", timeout: 15_000 }),
    page.locator(ACCOUNT_BUTTONS).first().waitFor({ state: "visible", timeout: 15_000 })
  ]).catch(() => undefined);
}

/** Workday's own security-check (Cloudflare) page; read only, never clicked. */
async function workdaySecurityPage(page: Page): Promise<boolean> {
  return (await page.locator(SECURITY_CHECK).filter({ visible: true }).count().catch(() => 0)) > 0;
}

/** On the job page: Workday's security check, or a visible challenge challenge.ts recognizes; read only, never clicked. */
async function workdaySecurityCheck(page: Page, base: BrowserPage): Promise<boolean> {
  if (await workdaySecurityPage(page)) return true;
  return Boolean(await (base.visibleChallenge?.() ?? Promise.resolve(null)).catch(() => null));
}

/** Workday's closed-posting page: its error container showing the closed text. */
async function workdayClosedPage(page: Page): Promise<boolean> {
  const box = page.locator(CLOSED_PAGE).filter({ visible: true }).first();
  if (!(await box.count().catch(() => 0))) return false;
  return isWorkdayClosedPostingText(await box.innerText({ timeout: 1_000 }).catch(() => ""));
}

/** Workday's planned-maintenance page in place of the job page (read only). */
async function workdayMaintenancePage(page: Page): Promise<boolean> {
  return isWorkdayMaintenancePage(page.url(), await page.locator("body").innerText({ timeout: 1_000 }).catch(() => ""));
}

/** Reads one step's fields, in the page, from Workday's field containers. */
function collectWorkdayControlsIn(root: Element): RawControl[] {
  const controls: RawControl[] = [];
  const visible = (element: Element) => (element as HTMLElement).offsetParent !== null || element.getClientRects().length > 0;
  const textOf = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  // (Track 207) Upload tags from an earlier read are cleared; this read writes them again.
  for (const tagged of Array.from(root.querySelectorAll("[data-ia-upload]"))) tagged.removeAttribute("data-ia-upload");
  // (Track 207) A file drop's section heading: the nearest enclosing labelled group, region, section, or fieldset, else the
  // nearest heading before the drop with no form control, button, field container, or history section between them (a heading
  // with something between belongs to an earlier section, such as Certifications with its Add button, and reads as no heading).
  const between = 'input, select, textarea, button, [data-automation-id^="formField-"], [data-ia-section]';
  const sectionOf = (container: Element): string => {
    for (let node = container.parentElement; node !== null && root.contains(node); node = node.parentElement) {
      if (node.matches('[role="group"], [role="region"], section, fieldset')) {
        const named = (node.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)
          .map((labelId) => textOf(root.ownerDocument.getElementById(labelId))).join(" ").trim() ||
          (node.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
        if (named) return named.slice(0, 200);
      }
      const headings = Array.from(node.querySelectorAll("h1, h2, h3, h4, h5, h6, legend")).filter((heading) =>
        !container.contains(heading) && heading.closest('[data-automation-id^="formField-"]') === null &&
        (heading.compareDocumentPosition(container) & 4) !== 0 && textOf(heading) !== "");
      const last = headings[headings.length - 1];
      if (last) {
        const blocked = Array.from(node.querySelectorAll(between)).some((element) =>
          !container.contains(element) && !element.contains(container) && !last.contains(element) &&
          (last.compareDocumentPosition(element) & 4) !== 0 && (element.compareDocumentPosition(container) & 4) !== 0);
        return blocked ? "" : textOf(last).slice(0, 200);
      }
    }
    return "";
  };
  for (const container of Array.from(root.querySelectorAll('[data-automation-id^="formField-"]'))) {
    if (!visible(container)) continue;
    // Work Experience and Education rows are filled by the history filler.
    if (container.closest("[data-ia-section]")) continue;
    const id = container.getAttribute("data-automation-id")!;
    const rawLabel = textOf(container.querySelector("label, legend")) ||
      container.querySelector("[aria-label]")?.getAttribute("aria-label")?.trim() || id;
    const required = rawLabel.endsWith("*") || container.querySelector('[aria-required="true"]') !== null;
    const label = rawLabel.replace(/\*+$/, "").trim();
    const listbox = container.querySelector('button[aria-haspopup="listbox"]');
    const radios = Array.from(container.querySelectorAll('input[type="radio"]'));
    const checkbox = container.querySelectorAll('input[type="checkbox"]');
    const file = container.querySelector('input[type="file"]');
    const textarea = container.querySelector("textarea");
    const prompt = container.querySelector('[data-automation-id="multiselectInputContainer"], [data-automation-id="selectedItemList"]');
    const dateParts = container.querySelector('[data-automation-id^="dateSection"]');
    if (listbox) {
      const shown = textOf(listbox);
      const value = /select one/i.test(shown) ? undefined : shown || undefined;
      controls.push({ tag: "select", id, label, required, value, options: [] });
    } else if (radios.length > 0) {
      const optionLabel = (radio: Element) => textOf(root.ownerDocument.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) ||
        radio.getAttribute("aria-label") || radio.getAttribute("value") || "";
      const checked = radios.find((radio) => (radio as HTMLInputElement).checked);
      controls.push({ tag: "input", type: "radio", id, label, required, options: radios.map(optionLabel).filter(Boolean), value: checked ? optionLabel(checked) : undefined });
    } else if (checkbox.length >= 2) {
      // (Track 95) A checkbox group (danaher.wd1's and littelfuse.wd1's ethnicityMulti; PTC's on-site/hybrid/remote boxes) is
      // one question with one option per box. Before, it fell through to the generic input branch as one checkbox with no
      // options, and checking it checked its first box.
      const boxes = Array.from(checkbox) as HTMLInputElement[];
      const boxLabel = (box: HTMLInputElement) =>
        (box.id ? textOf(root.ownerDocument.querySelector(`label[for="${CSS.escape(box.id)}"]`)) : "") ||
        textOf(box.closest("label")) || box.getAttribute("aria-label")?.trim() || box.getAttribute("value") || "";
      const checked = boxes.filter((box) => box.checked).map(boxLabel).filter(Boolean).join(", ");
      controls.push({ tag: "input", type: "checkbox", id, label, required, options: boxes.map(boxLabel).filter(Boolean), value: checked || undefined });
    } else if (checkbox.length === 1) {
      controls.push({ tag: "input", type: "checkbox", id, label, required, value: (checkbox[0] as HTMLInputElement).checked ? "true" : undefined });
    } else if (file) {
      // (Track 207) A second file drop in a container with the same id (two empty-suffix `formField-` drops on GDIT <run id>)
      // gets `<id>~<n>`, written to the container as data-ia-upload so the adapter finds each drop apart; each drop keeps
      // its section heading for markWorkdayResumeUpload.
      const earlier = controls.filter((control) => control.id === id || (control.id ?? "").startsWith(`${id}~`)).length;
      const fileId = earlier === 0 ? id : `${id}~${earlier + 1}`;
      if (earlier > 0) container.setAttribute("data-ia-upload", fileId);
      const section = sectionOf(container);
      controls.push({ tag: "input", type: "file", id: fileId, label, required, ...(section ? { section } : {}) });
    } else if (textarea) {
      controls.push({ tag: "textarea", id, label, required, value: (textarea as HTMLTextAreaElement).value || undefined });
    } else if (prompt) {
      const selected = Array.from(container.querySelectorAll('[data-automation-id="selectedItem"]')).map(textOf).filter(Boolean).join(", ");
      controls.push({ tag: "select", id, label, required, value: selected || undefined, options: [] });
    } else if (dateParts) {
      // Split month/day/year boxes: a date field the Workday adapter types part by part (fillField).
      controls.push({ tag: "input", type: "workday-date", id, label, required });
    } else {
      const input = container.querySelector('input:not([type="hidden"])') as HTMLInputElement | null;
      if (input) controls.push({ tag: "input", type: input.type || "text", id, label, required, value: input.value || undefined });
    }
  }
  // My Experience's resume upload sits outside a formField container; a hidden one (a step still being replaced) is not a field.
  // Workday's input itself is display:none, so its wrapper (the drop zone) is what shows.
  const upload = Array.from(root.querySelectorAll('input[type="file"][data-automation-id="file-upload-input-ref"]'))
    .find((input) => input.getClientRects().length > 0 || (input.parentElement !== null && input.parentElement.getClientRects().length > 0));
  if (upload && !controls.some((control) => control.type === "file")) {
    controls.push({ tag: "input", type: "file", id: "file-upload-input-ref", label: "Resume/CV", required: false });
  }
  return controls;
}

/**
 * One error Workday shows after Save and Continue: an inline field error
 * (`source: "field"`, with the `formField-*` container's id and label), an
 * item of the error banner, or another alert on the page.
 */
export type WorkdayPageError = { fieldId: string | null; label: string | null; text: string; source: "field" | "banner" | "page" };

/**
 * Reads Workday's visible errors, in the page: `errorMessage`, `inputAlert`,
 * banner items, and alerts, innermost matches only, with a leading "Error:"
 * marker stripped. Identical (field, text) pairs are kept once; at most 20.
 */
function collectWorkdayErrorsIn(root: ParentNode): WorkdayPageError[] {
  const selector = '[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [data-automation-id="errorBanner"] li, [role="alert"]';
  const visible = (element: Element) => (element as HTMLElement).offsetParent !== null || element.getClientRects().length > 0;
  const textOf = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const candidates = Array.from(root.querySelectorAll(selector)).filter(visible);
  const leaves = candidates.filter((node) => !candidates.some((other) => other !== node && node.contains(other)));
  const found: WorkdayPageError[] = [];
  const seen = new Set<string>();
  for (const node of leaves) {
    const text = textOf(node).replace(/^errors?\s*[:\-–—]\s*/i, "").trim();
    if (!text) continue;
    const container = node.closest('[data-automation-id^="formField-"]');
    let entry: WorkdayPageError;
    if (container) {
      const raw = textOf(container.querySelector("label, legend")) || container.querySelector("[aria-label]")?.getAttribute("aria-label")?.trim() || "";
      entry = { fieldId: container.getAttribute("data-ia-upload") ?? container.getAttribute("data-automation-id"), label: raw.replace(/\*+$/, "").trim() || null, text, source: "field" }; // (Track 207) a repeated file drop's own id
    } else {
      entry = { fieldId: null, label: null, text, source: node.closest('[data-automation-id="errorBanner"]') ? "banner" : "page" };
    }
    const key = `${entry.fieldId ?? ""}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(entry);
    if (found.length >= 20) break;
  }
  return found;
}

/** Workday's visible error list; empty when the page cannot be read. */
export async function readWorkdayErrors(page: Page): Promise<WorkdayPageError[]> {
  try {
    await ensureNameShim(page);
    // Workday's upload status line ("<file> loading") sits in an alert; it is never an error.
    return (await page.locator("html").first().evaluate(collectWorkdayErrorsIn)).filter((error) => !isWorkdayUploadStatus(error.text));
  } catch {
    return [];
  }
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max - 1).trimEnd() + "…";
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Workday's upload widget announces "<file> loading" and "<file> successfully uploaded" in an alert; it is never an error (neogen.wd5, itw.wd5, littelfuse.wd1, Activision, zoll.wd5, 2026-11-25).
 * (Track 226) also "<file>.pdf: Successfully Uploaded!" (Arkansas Blue Cross <run id>, 2026-12-12).
 */
const UPLOAD_STATUS = /^(?:\S.*?\.[a-z0-9]{2,5}:?\s+)?(?:loading|uploading|successfully uploaded|uploaded successfully|uploaded|upload complete)[.!]?$/i;
export function isWorkdayUploadStatus(text: string): boolean {
  return UPLOAD_STATUS.test(text.replace(/\s+/g, " ").trim());
}
const UPLOAD_FAILURE = /can['’]?t be uploaded|cannot be uploaded|could(?:n['’]?t| not) be uploaded|upload(?:ing)? (?:has )?failed|failed to upload|unable to upload|too large|exceeds the maximum|file type is not (?:supported|allowed)|not a supported file|invalid file/i;
export type WorkdayUploadReading = { text: string; alerts: string[]; progress: boolean };
export type WorkdayUploadState = { state: "pending" | "loading" | "shown" | "uploaded" | "failed"; detail: string | null };

/** Where Workday's upload of `fileName` stands, from what its area shows. */
export function workdayUploadState(reading: WorkdayUploadReading, fileName: string): WorkdayUploadState {
  const failure = reading.alerts.map((text) => text.replace(/\s+/g, " ").trim())
    .find((text) => text !== "" && !isWorkdayUploadStatus(text) && UPLOAD_FAILURE.test(text));
  if (failure) return { state: "failed", detail: failure };
  const text = reading.text.replace(/\s+/g, " ").toLocaleLowerCase("en-US");
  const name = fileName.trim().toLocaleLowerCase("en-US");
  if (!name || !text.includes(name)) return { state: "pending", detail: null };
  const escaped = escapeRegExp(name);
  if (reading.progress || new RegExp(`${escaped}\\s+(?:loading|uploading)`).test(text)) return { state: "loading", detail: null };
  if (new RegExp(`${escaped}\\s+(?:successfully uploaded|uploaded)`).test(text) || /successfully uploaded/.test(text)) return { state: "uploaded", detail: null };
  return { state: "shown", detail: null };
}

/** In the page: the upload area's visible text, its alerts, and whether a progress bar shows. */
function readWorkdayUploadArea(area: Element): WorkdayUploadReading {
  const visible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const alerts = Array.from(area.querySelectorAll('[data-automation-id="errorMessage"], [data-automation-id="inputAlert"], [role="alert"]'))
    .filter(visible).map((element) => ((element as HTMLElement).innerText ?? element.textContent ?? "").trim());
  const progress = Array.from(area.querySelectorAll('[role="progressbar"]')).some(visible);
  // innerText, not textContent: textContent glues "<file> loading" to the next element's text.
  return { text: (area as HTMLElement).innerText ?? area.textContent ?? "", alerts, progress };
}

const UPLOAD_WAIT_MS = 60_000;
/** (Track 122) Why a Workday text box that dropped a typed answer pauses (Copart <run id> and PTC <run id> were empty after the salary rule's text was typed). */
export const WORKDAY_TEXT_NOT_KEPT_REASON = "the box did not keep the text (it may take only numbers)";
/** (Track 204) Added to a salary decision's reason when its box did not keep the rule's text and took the amount's digits instead. */
export const WORKDAY_DIGITS_ONLY_NOTE = "Typed as digits only: the box did not keep the text, and the question asks for an hourly figure.";
const LETTER = /\p{L}/u;

/**
 * (Track 204) Whether a box kept only the digits of a text with letters ("$25–$30/hour" shown as "2530", "$25/hour" as "25"):
 * the box shows something with no letter that differs from what was typed, so what it holds is no longer the answer.
 */
export function workdayBoxKeptOnlyDigits(typed: string, shown: string): boolean {
  const kept = shown.trim();
  return kept !== "" && LETTER.test(typed) && !LETTER.test(kept) && kept !== typed.trim();
}

/**
 * (Track 204) Fields whose box did not keep the text (WORKDAY_TEXT_NOT_KEPT_REASON), when their fill is the salary fact
 * (basis fact `salary_expectation`) and digitsOnlyPayAnswer gives digits for that text and the field's question, are typed
 * once more as those digits through the same fillField (left and read back). Returns the fields still unfilled, each with its
 * first reason, and the digits typed by field id.
 */
export async function retypeDigitsOnly(
  page: Pick<BrowserPage, "fillField">,
  form: RecognizedForm,
  decisions: FillDecision[],
  unfilled: UnfilledField[]
): Promise<{ unfilled: UnfilledField[]; retyped: Map<string, string> }> {
  const retyped = new Map<string, string>();
  const left: UnfilledField[] = [];
  for (const entry of unfilled) {
    const field = form.fields.find((candidate) => candidate.id === entry.fieldId);
    const decision = decisions.find((candidate) => candidate.fieldId === entry.fieldId && candidate.action === "fill");
    const salary = decision?.basis?.kind === "fact" && decision.basis.key === "salary_expectation";
    const digits = entry.reason === WORKDAY_TEXT_NOT_KEPT_REASON && field && salary && typeof decision?.value === "string"
      ? digitsOnlyPayAnswer(decision.value, questionTextOf(field)) : null;
    if (!field || digits === null) { left.push(entry); continue; }
    try {
      await page.fillField(field, digits);
      retyped.set(field.id, digits);
    } catch {
      left.push(entry);
    }
  }
  return { unfilled: left, retyped };
}
/** (Track 122) How long a Workday text box is given, after it is left, before it is read back. */
const KEPT_WAIT_MS = 300;
/** (Track 135) How long the submit waits for the Review step's footer button to say Submit: Workday draws the Review step's progress marker before the page and its footer (danaher.wd1 <run id>, 2026-12-03). */
const REVIEW_SUBMIT_WAIT_MS = 20_000;
const REVIEW_SUBMIT_POLL_MS = 250;
const UPLOAD_POLL_MS = 500;

/**
 * Waits until Workday lists the uploaded file and no longer shows it loading: "successfully uploaded", or the file
 * listed with no status on two reads 500 ms apart. A failure Workday reports, or no finish within 60 s, is a
 * FieldUnfillable, so the run pauses on the upload with the site's own words.
 */
async function waitForWorkdayUpload(page: Page, area: Locator, fileName: string): Promise<void> {
  await ensureNameShim(page);
  const deadline = Date.now() + UPLOAD_WAIT_MS;
  let shownBefore = false;
  for (;;) {
    const reading = await area.evaluate(readWorkdayUploadArea).catch((): WorkdayUploadReading => ({ text: "", alerts: [], progress: false }));
    const { state, detail } = workdayUploadState(reading, fileName);
    if (state === "failed") throw new FieldUnfillable(`Workday did not take "${fileName}": ${clip((detail ?? "").replace(/[.!\s]+$/, ""), 200)}`);
    if (state === "uploaded" || (state === "shown" && shownBefore)) return;
    shownBefore = state === "shown";
    if (Date.now() >= deadline) throw new FieldUnfillable(`Workday did not finish uploading "${fileName}" within 60 seconds`);
    await page.waitForTimeout(UPLOAD_POLL_MS);
  }
}

/** The one form field whose label appears in the text as a whole phrase; null for none or several. */
function fieldNamedIn(form: RecognizedForm, text: string): BrowserField | null {
  const matches = form.fields.filter((field) => {
    const label = field.label.trim();
    return label !== "" && new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(label)}(?:$|[^\\p{L}\\p{N}])`, "iu").test(text);
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** (Track 122) The form fields Workday's errors name: an error on one of the form's field containers, else a banner or page error whose text names exactly one form field. First-seen order, each once. */
export function workdayErrorFieldIds(form: RecognizedForm, errors: WorkdayPageError[]): string[] {
  const ids: string[] = [];
  for (const error of errors) {
    const field = error.fieldId ? form.fields.find((candidate) => candidate.id === error.fieldId) ?? null
      : error.source === "field" ? null : fieldNamedIn(form, error.text);
    if (field && !ids.includes(field.id)) ids.push(field.id);
  }
  return ids;
}

/**
 * One pause per Workday error on a step that would not save, so the
 * candidate sees the real question: "<field label>: <Workday's error text>".
 * An error is attributed to a form field by its container's id, else (banner
 * and page errors) by the one field its text names; a banner item for a field
 * that already has an inline error, and an unattributed error repeating an
 * attributed one, are dropped. Errors on no known field pause as
 * `workday-error-<n>`. At most 10 pauses; ids are not step-prefixed.
 * The labels carry Workday's text, so their answers never go to generic
 * question memory (isWorkdayErrorPauseId); a required-value error carries
 * the field's own label and Workday's text in its question (Track 122).
 */
export function workdayErrorPauses(stepName: string, form: RecognizedForm, errors: WorkdayPageError[]): PauseRecord[] {
  const entries = errors.map((error) => {
    const text = error.text.trim();
    if (error.fieldId) return { error, field: form.fields.find((field) => field.id === error.fieldId) ?? null, text };
    if (error.source === "field") return { error, field: null, text };
    const field = fieldNamedIn(form, text);
    if (!field) return { error, field: null, text };
    const stripped = text.replace(new RegExp(`^\\s*${escapeRegExp(field.label.trim())}\\s*[:\\-–—]\\s*`, "i"), "").trim();
    return { error, field, text: stripped || text };
  }).filter((entry) => entry.text !== "");
  const withFieldError = new Set(entries.filter((entry) => entry.field && entry.error.source === "field").map((entry) => entry.field!.id));
  const attributed = entries.filter((entry) => entry.field && (entry.error.source === "field" || !withFieldError.has(entry.field.id)));
  const attributedTexts = attributed.map((entry) => entry.text.toLocaleLowerCase("en-US"));
  const pauses: PauseRecord[] = [];
  const paused = new Set<string>();
  let unattributed = 0;
  for (const entry of entries) {
    if (pauses.length >= 10) break;
    const { field, text } = entry;
    if (field) {
      // One pause per field: the first kept error (inline errors win over banner items).
      if (!attributed.includes(entry) || paused.has(field.id)) continue;
      paused.add(field.id);
      // (Track 122) A required-value error is the candidate's question: the field's own label, Workday's text in the question.
      const required = isWorkdayRequiredErrorText(text);
      const label = required ? field.label : `${field.label}: ${text}`;
      const question = required ? `${WORKDAY_REQUIRED_QUESTION_PREFIX}${text}` : label;
      pauses.push({
        fieldId: `workday-error::${field.id}`,
        label: clip(label, 300),
        question: clip(question, 500),
        suggestedKey: null,
        suggestedScope: null,
        safeguard: false,
        sensitive: isSensitiveRole(classifyFieldRole(field)),
        upload: field.kind === "file",
        status: "open",
        answer: null,
        draft: null,
        fieldKind: field.kind,
        ...pauseOptions(field.options),
        ...(field.multiple ? { multiple: true } : {})
      });
      continue;
    }
    const lower = text.toLocaleLowerCase("en-US");
    if (attributedTexts.some((known) => lower === known || lower.endsWith(known))) continue;
    unattributed += 1;
    const pageLabel = entry.error.label?.trim() || null;
    pauses.push({
      fieldId: `workday-error-${unattributed}`,
      label: clip(`${pageLabel ?? stepName}: ${text}`, 300),
      question: clip(`Workday could not save ${stepName}: ${pageLabel ? `${pageLabel}: ` : ""}${text}`, 500),
      suggestedKey: null,
      suggestedScope: null,
      safeguard: false,
      sensitive: false,
      upload: false,
      status: "open",
      answer: null,
      draft: null
    });
  }
  return pauses;
}

const MAX_WORKDAY_FIELD_REGIONS = 10;

/**
 * What the page shows at a Workday stop (the account step, a step Workday
 * would not save, or the application did not open), for the run's local
 * evidence folder: fields with Workday's errors become invalid fields, other
 * errors the alert text. Never throws.
 */
export async function captureWorkdayEvidence(
  page: WorkdayPage,
  outcome: "workday-account" | "workday-errors" | "workday-entry",
  known: { detail: string; errors?: WorkdayPageError[] }
): Promise<PostSubmitEvidence> {
  let errors = known.errors;
  if (errors === undefined) {
    try {
      errors = page.workdayErrors ? await page.workdayErrors() : [];
    } catch {
      errors = [];
    }
  }
  const named = (error: WorkdayPageError) => Boolean(error.fieldId || error.label);
  const invalidFields: InvalidField[] = errors.filter(named).map((error) => ({ ref: error.fieldId, label: error.label ?? "", error: error.text }));
  const alertText = errors.filter((error) => !named(error)).map((error) => error.text).join(" | ").slice(0, 1_000);
  let fieldRegions: WorkdayFieldRegion[] | undefined;
  if (outcome === "workday-errors" && page.stopRegion) {
    const seen = new Set<string>();
    const targets: Array<{ ref: string; label: string }> = [];
    for (const error of errors) {
      const ref = error.fieldId?.trim() ?? "";
      if (!ref || seen.has(ref)) continue;
      seen.add(ref);
      targets.push({ ref, label: error.label ?? "" });
      if (targets.length >= MAX_WORKDAY_FIELD_REGIONS) break;
    }
    if (targets.length > 0) {
      fieldRegions = [];
      for (const target of targets) {
        const region = await captureStopRegion(page, { kind: "field", fieldId: target.ref, label: target.label });
        fieldRegions.push({ ref: target.ref, label: target.label, region });
      }
    }
  }
  return capturePostSubmitEvidence(page, outcome, {
    invalidFields,
    alertText,
    detail: known.detail,
    ...(fieldRegions?.length ? { fieldRegions } : {})
  });
}

export const WORKDAY_RESUME_LABEL = "Resume/CV";
const GENERIC_UPLOAD = /^(?:(?:upload|attach|select|choose|add|browse)(?: (?:a|your|the))? files?|(?:or )?(?:drag (?:and|&) drop|drag|drop) (?:a |your |the )?files? here(?: or (?:select|browse)(?: files?)?)?)(?: here)?$/i;
/** (Track 207) A section heading that names the resume. */
const RESUME_SECTION = /\b(?:resumes?|cvs?|curriculum vitae)\b|r[eé]sum[eé]s?/i;
/** (Track 207) A section heading that names a document other than the resume. */
const OTHER_DOCUMENT_SECTION = /\b(?:cover ?letters?|transcripts?|academic records?|portfolios?|writing samples?|work samples?|letters? of (?:recommendation|reference)|recommendation letters?|references?|certificates?|certifications?|licen[cs]es?|(?:additional|supporting|supplemental|supplementary|other|optional) (?:documents?|documentation|files?|attachments?|materials?))\b/i;

/** An upload label that is only generic upload wording ("Upload a file (5MB max)", and since Track 207 Workday's drop-zone text "or drag files here" and "Select files"); a parenthetical hint and a required marker are ignored. Pure. */
export function isGenericUploadLabel(label: string): boolean {
  return GENERIC_UPLOAD.test(label.replace(/\([^)]*\)/g, "").replace(/\*+$/, "").replace(/\s+/g, " ").trim());
}

/** (Track 207) What a Workday file drop's section heading says the drop is for: the resume, another document, or unknown (no heading, one naming neither, or one naming both). Pure. */
export function workdayUploadSectionRole(heading: string | null | undefined): "resume" | "other" | "unknown" {
  const text = (heading ?? "").replace(/\s+/g, " ").trim();
  const resume = RESUME_SECTION.test(text);
  const other = OTHER_DOCUMENT_SECTION.test(text);
  return resume && !other ? "resume" : other && !resume ? "other" : "unknown";
}

/** (Track 207) Whether a run's decisions so far upload the resume (the tailored variant or the uploaded base resume). Pure. */
export function workdayResumeAttached(decisions: readonly FillDecision[]): boolean {
  return decisions.some((decision) => decision.action === "upload" && (decision.basis?.kind === "variant" || decision.basis?.kind === "base_resume"));
}

/** (Track 207) The section heading of each file drop collectWorkdayControlsIn read, by control id. Pure. */
export function workdayUploadSections(controls: readonly RawControl[]): Map<string, string> {
  const sections = new Map<string, string>();
  for (const control of controls) if (control.type === "file" && control.id && control.section) sections.set(control.id, control.section);
  return sections;
}

/** (Track 207) What markWorkdayResumeUpload knows beyond the form: each file drop's section heading, and whether an earlier step uploaded the resume. */
export type WorkdayResumeUploadContext = { sections?: ReadonlyMap<string, string>; resumeAttached?: boolean };

/**
 * Workday's My Experience step holds one upload, Resume/CV. Some tenants (littelfuse.wd1, zoll.wd5, 2026-11-25) draw it in a
 * formField container labelled only "Upload a file (5MB max)", and some postings add a second drop beside it (GDIT, Proofpoint,
 * Camping World, 2026-11-30 to 2026-12-05, Track 207). When no upload on the step is already labelled as the resume: the first
 * generic drop whose section heading names the resume is the resume upload; otherwise, when no earlier step uploaded the
 * resume, the one generic drop whose section is unknown is. A drop whose section names another document is never the resume,
 * and every drop not chosen is left as read (required pauses, optional stays empty).
 */
export function markWorkdayResumeUpload(stepName: string, form: RecognizedForm, context: WorkdayResumeUploadContext = {}): RecognizedForm {
  if (!/^my experience$/i.test(stepName.trim())) return form;
  const files = form.fields.filter((field) => field.kind === "file");
  if (files.some((field) => classifyUploadRole(field.label, field.id) === "resume")) return form;
  const generic = files.filter((field) => isGenericUploadLabel(field.label));
  const role = (field: BrowserField) => workdayUploadSectionRole(context.sections?.get(field.id));
  const unknown = generic.filter((field) => role(field) === "unknown");
  const chosen = generic.find((field) => role(field) === "resume") ?? (!context.resumeAttached && unknown.length === 1 ? unknown[0] : undefined);
  if (!chosen) return form;
  return { ...form, fields: form.fields.map((field) => (field === chosen ? { ...field, label: WORKDAY_RESUME_LABEL } : field)) };
}

export function createWorkdayPage(page: Page): WorkdayPage {
  const base = createPlaywrightPage(page);
  const root = () => page.locator(`${APPLY_FLOW}, body`).first();
  // A file field's container is the one holding the file input: Workday can draw an upload in a "formField-" container with an empty suffix.
  // (Track 207) A repeated file drop (`<id>~<n>`) is found by the data-ia-upload tag collectWorkdayControlsIn wrote.
  const container = (field: BrowserField): Locator => field.id === "file-upload-input-ref"
    ? page.locator("body")
    : field.kind === "file" && /~\d+$/.test(field.id)
      ? page.locator(`[data-ia-upload="${field.id}"]`).first()
      : field.kind === "file"
        ? page.locator(`[data-automation-id="${field.id}"]:has(input[type="file"])`).first()
        : page.locator(`[data-automation-id="${field.id}"]`).first();
  // (Track 129) Addresses Workday answered with HTTP 429 since this adapter was made; earlier ones come from the page's resource timings.
  const answered429: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 429 && answered429.length < 50) answered429.push(response.url());
  });
  // (Track 150) Requests that failed since this adapter was made (at most 50).
  const failedRequests: WorkdayFailedRequest[] = [];
  page.on("requestfailed", (request) => {
    if (failedRequests.length < 50) failedRequests.push({ url: request.url(), errorText: request.failure()?.errorText ?? "" });
  });
  /** (Track 150) The account step drew no form while a request to Workday's own host failed: its sign-in panel never loaded. */
  const accountLoadFailed = async (): Promise<boolean> =>
    isWorkdayLoadFailure(page.url(), failedRequests) && await workdayAccountStepBlank(page).catch(() => false);
  const rateLimited = async (): Promise<boolean> => {
    await ensureNameShim(page).catch(() => undefined);
    const timed = await page.evaluate(() => [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
      .filter((entry) => (entry as PerformanceEntry & { responseStatus?: number }).responseStatus === 429)
      .map((entry) => entry.name)).catch((): string[] => []);
    return isWorkdayRateLimited(page.url(), [...answered429, ...timed]);
  };

  return {
    ...base,
    collectControls: async () => {
      await ensureNameShim(page);
      const controls = await root().evaluate(collectWorkdayControlsIn);
      // Listbox options only exist once opened; opening one saves nothing. They are
      // read from the list this button opened, after the previous list closed,
      // once they stop changing (workday-lists.ts).
      for (const control of controls) {
        if (control.tag !== "select" || !control.id) continue;
        const button = page.locator(`[data-automation-id="${control.id}"] button[aria-haspopup="listbox"]`).first();
        if (!(await button.count())) {
          // (Track 174) Workday's "Type to Add Skills" prompt takes several items, each searched and picked;
          // only `formField-skills`, never Field of Study, phone code, or how-heard prompts.
          if (isWorkdaySkillsFieldId(control.id)) control.multiple = true;
          // Search-and-pick prompts are opened only for "How did you hear
          // about us?"; others (country lists, phone codes) stay closed.
          if (!control.value && isHearAboutQuestion(control.label ?? "")) {
            control.options = await openPromptOptions(page, control.id);
            await closeWorkdayLists(page, true);
          }
          continue;
        }
        control.options = (await openWorkdayListbox(page, button)).slice(0, 500);
        await closeWorkdayLists(page, true);
      }
      return controls;
    },
    waitForFormReady: async () => {
      // Only visible field containers count: Workday can draw a step's fields hidden while it loads. A resume
      // input counts only while its wrapper shows (the previous step's hidden upload can linger, littelfuse.wd1).
      await ensureNameShim(page);
      await waitForStableControls(async () =>
        (await page.locator(FIELD).filter({ visible: true }).count()) +
        (await page.locator(RESUME_UPLOAD).evaluateAll((inputs) => inputs.filter((input) =>
          input.getClientRects().length > 0 || (input.parentElement?.getClientRects().length ?? 0) > 0).length)));
    },
    fillField: async (field, value) => {
      // Workday's split date boxes (Month, Day, Year sections) are typed part by part.
      const box = container(field);
      const sections = box.locator('[data-automation-id="dateSectionMonth-input"], [data-automation-id="dateSectionDay-input"], [data-automation-id="dateSectionYear-input"]');
      if (await sections.count()) {
        const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
        const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value.trim());
        const parts = iso ? { Month: iso[2]!, Day: iso[3]!, Year: iso[1]! } : us ? { Month: us[1]!.padStart(2, "0"), Day: us[2]!.padStart(2, "0"), Year: us[3]! } : null;
        if (!parts) throw new FieldUnfillable(`"${field.label}" takes a date (YYYY-MM-DD or MM/DD/YYYY)`);
        await typeWorkdayDate(page, box, parts);
        return;
      }
      const input = box.locator('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="file"]), textarea').first();
      // (Track 122) A Workday box can drop what was typed (a numbers-only box, or a value lost before it was committed): the box is
      // left (blur) and read back; an empty box is typed once more; a box still empty pauses the field. An unreadable box counts as kept.
      // (Track 204) a box that kept only the digits of a text with letters counts as not kept and is emptied.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await input.fill(value);
        if (value.trim() === "") return;
        await input.blur().catch(() => undefined);
        await page.waitForTimeout(KEPT_WAIT_MS);
        const shown = await input.inputValue().catch(() => null);
        if (shown === null) return;
        // (Track 204) A box that kept only the digits of a text with letters ("2530" for "$25–$30/hour") holds another answer:
        // it is emptied and left, and the field pauses like a box that kept nothing (retypeDigitsOnly may then type the digits).
        if (workdayBoxKeptOnlyDigits(value, shown)) {
          await input.fill("").catch(() => undefined);
          await input.blur().catch(() => undefined);
          throw new FieldUnfillable(WORKDAY_TEXT_NOT_KEPT_REASON);
        }
        if (shown.trim() !== "") return;
      }
      throw new FieldUnfillable(WORKDAY_TEXT_NOT_KEPT_REASON);
    },
    chooseOption: async (field, option) => {
      const box = container(field);
      if (await box.locator('input[type="radio"]').count()) {
        await chooseWorkdayRadio(page, box, option);
        return;
      }
      if ((await box.locator('input[type="checkbox"]').count()) >= 2) {
        await chooseWorkdayCheckboxes(page, box, [option]);
        return;
      }
      if (!(await box.locator('button[aria-haspopup="listbox"]').count())) {
        await choosePromptOption(page, field, option);
        return;
      }
      const button = box.locator('button[aria-haspopup="listbox"]').first();
      await openWorkdayListbox(page, button);
      if (!(await pickWorkdayListboxOption(page, button, option))) {
        await closeWorkdayLists(page, true);
        // The option is never echoed: it may be a legal answer.
        throw new Error(`Workday's list for "${field.label}" did not offer the planned option.`);
      }
    },
    // (Track 111) A Workday checkbox group left with exactly the given options checked.
    chooseOptions: async (field, options) => {
      const box = container(field);
      if ((await box.locator('input[type="checkbox"]').count()) >= 2) {
        await chooseWorkdayCheckboxes(page, box, options);
        return;
      }
      // (Track 174) A search-and-pick prompt (Workday's "Type to Add Skills") takes each item searched and picked.
      if (!(await box.locator('button[aria-haspopup="listbox"]').count()) &&
        (await box.locator('[data-automation-id="multiselectInputContainer"] input').count())) {
        await chooseWorkdayPromptItems(page, box, options);
        return;
      }
      throw new FieldUnfillable("this question takes one option");
    },
    setChecked: async (field, checked) => {
      await container(field).locator('input[type="checkbox"]').first().setChecked(checked);
    },
    uploadFile: async (field, path) => {
      if (field.id === "file-upload-input-ref" || field.label === WORKDAY_RESUME_LABEL) {
        // A resume already attached (an earlier run, or the 2028 resume before a
        // transcript switched to 2029) is replaced, never kept alongside.
        // (Track 207) With two or more file drops on the page, only this drop's own listed files are deleted, so a document
        // in another drop stays; with one drop, any attached resume on the page is deleted as before.
        const several = field.id !== "file-upload-input-ref" && (await page.locator('input[type="file"]').count()) > 1;
        const attached = (several ? container(field) : page.locator("body")).locator('[data-automation-id="delete-file"]:visible');
        for (let guard = 0; guard < 5 && (await attached.count()) > 0; guard += 1) {
          await attached.first().click();
          await page.waitForTimeout(300);
        }
      }
      const input = container(field).locator('input[type="file"]').first();
      await input.setInputFiles(path);
      // Workday reads the file in the background; Save and Continue before it finishes leaves the upload empty.
      if ((await input.getAttribute("data-automation-id")) === "file-upload-input-ref") await waitForWorkdayUpload(page, container(field), basename(path));
    },
    clickSubmit: async () => {
      // Only the Review step's footer button submits; it must say so. (Track 135) It is read until it does, for up to 20 s,
      // because Workday draws the Review step's progress marker before the page and its footer (danaher.wd1 <run id> read
      // "Next" 2 ms after "Review"). No other button is ever clicked.
      const button = page.locator(NEXT).first();
      const deadline = Date.now() + REVIEW_SUBMIT_WAIT_MS;
      for (;;) {
        const text = await button.innerText({ timeout: 1_000 }).catch(() => "");
        if (/^\s*submit\s*$/i.test(text) && await button.isVisible().catch(() => false)) break;
        if (Date.now() >= deadline) throw new Error("The Workday footer button is not Submit; the run is not on the Review step.");
        await page.waitForTimeout(REVIEW_SUBMIT_POLL_MS);
      }
      await button.click();
    },
    enterApplication: async () => {
      if (await page.locator(APPLY_FLOW).count()) {
        if (await onAccountStep(page)) { await waitForAccountForm(page); return (await accountLoadFailed()) ? "account-load-failed" : "sign-in"; }
        return "flow";
      }
      const apply = page.locator(APPLY_BUTTON).first();
      // A signed-in candidate's saved draft: Workday shows "Continue Application" in Apply's place (employer-d.wd5, rockwellautomation.wd1, 2026-11-26).
      const resume = page.getByRole("button", { name: "Continue Application", exact: true })
        .or(page.getByRole("link", { name: "Continue Application", exact: true }))
        .filter({ visible: true }).first();
      let entry = apply;
      // The job page: Apply (or Continue Application for a saved draft), Workday's closed-posting page (read twice in a row), a security check, or Workday's planned-maintenance page, within 15 s, or, when none appeared, Workday's HTTP 429.
      const landingDeadline = Date.now() + 15_000;
      let closedSightings = 0;
      for (;;) {
        if (await apply.isVisible().catch(() => false)) break;
        if (await resume.isVisible().catch(() => false)) { entry = resume; break; }
        if (await workdaySecurityCheck(page, base)) return "challenge";
        if (await workdayMaintenancePage(page)) return "unavailable";
        if (await workdayClosedPage(page)) {
          closedSightings += 1;
          if (closedSightings >= 2) return "closed";
        } else closedSightings = 0;
        if (Date.now() >= landingDeadline) return (await rateLimited()) ? "rate-limited" : "missing";
        await page.waitForTimeout(500);
      }
      await entry.click();
      const manual = page.locator('[data-automation-id="applyManually"]').first();
      const continueApplication = page.locator('[data-automation-id="continueButton"]').first();
      await Promise.race([
        manual.waitFor({ state: "visible", timeout: 15_000 }),
        page.locator(APPLY_FLOW).waitFor({ state: "visible", timeout: 15_000 }),
        continueApplication.waitFor({ state: "visible", timeout: 15_000 })
      ]).catch(() => undefined);
      if (await continueApplication.isVisible().catch(() => false)) await continueApplication.click();
      else if (await manual.isVisible().catch(() => false)) await manual.click();
      // Only Workday's Cloudflare page counts here: a CAPTCHA on the account form stays the account service's hold.
      let settled = false;
      const securityPage = async (): Promise<"challenge"> => {
        const deadline = Date.now() + 20_000;
        while (!settled && Date.now() < deadline) {
          if (await workdaySecurityPage(page)) return "challenge";
          await page.waitForTimeout(500).catch(() => undefined);
        }
        throw new Error("No Workday security check appeared.");
      };
      const reached = await Promise.race([
        page.locator(APPLY_FLOW).waitFor({ state: "visible", timeout: 20_000 }).then(() => "flow" as const),
        page.locator('input[type="password"]').first().waitFor({ state: "visible", timeout: 20_000 }).then(() => "sign-in" as const),
        page.locator(ACCOUNT_BUTTONS).first().waitFor({ state: "visible", timeout: 20_000 }).then(() => "sign-in" as const),
        securityPage()
      ]).catch(() => "missing" as const);
      settled = true;
      if (reached === "missing" && await rateLimited()) return "rate-limited";
      if (reached === "flow" && await onAccountStep(page)) { await waitForAccountForm(page); return (await accountLoadFailed()) ? "account-load-failed" : "sign-in"; }
      return reached;
    },
    activeStep: async () => {
      const step = page.locator(ACTIVE_STEP).first();
      if (!(await step.count())) return null;
      return parseWorkdayStep(await step.innerText());
    },
    signInRequired: async () => (await page.locator('input[type="password"]:visible').count()) > 0 ||
      (await page.locator(ACCOUNT_BUTTONS).filter({ visible: true }).count()) > 0 ||
      isWorkdayAccountStep(await page.locator(ACTIVE_STEP).first().innerText({ timeout: 1_000 }).catch(() => "")),
    accountScreen: () => readWorkdayAccountScreen(page),
    signInToAccount: (credentials, host, options) => signInToWorkday(page, credentials, host, options),
    createAccount: (credentials, host, options) => createWorkdayAccount(page, credentials, host, options),
    resendVerification: (email, host, options) => resendWorkdayVerification(page, email, host, options),
    requestPasswordReset: (email, host, options) => requestWorkdayPasswordReset(page, email, host, options),
    completePasswordReset: (link, credentials, host, options) => completeWorkdayPasswordReset(page, link, credentials, host, options),
    workdayErrors: () => readWorkdayErrors(page),
    visibleFieldIds: async () => {
      await ensureNameShim(page);
      return recognizeFields(await root().evaluate(collectWorkdayControlsIn)).map((field) => field.id);
    },
    openInNewTab: async (url) => {
      const tab = await page.context().newPage();
      try {
        await tab.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        await tab.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
      } finally {
        await tab.close();
      }
    },
    goto: async (url) => { await page.goto(url, { waitUntil: "domcontentloaded" }); },
    footerAction: async () => {
      const button = page.locator(NEXT).first();
      return (await button.count()) ? (await button.innerText()).trim() : null;
    },
    fillHistory: (history, answers) => fillWorkdayHistory(page, history, answers),
    backTo: async (stepName) => {
      for (let guard = 0; guard < 10; guard += 1) {
        const now = parseWorkdayStep(await page.locator(ACTIVE_STEP).first().innerText().catch(() => ""));
        if (now?.name === stepName) return true;
        const back = page.locator(BACK).first();
        if (!(await back.count())) return false;
        const before = now?.name;
        await back.click();
        for (let attempt = 0; attempt < 40; attempt += 1) {
          await page.waitForTimeout(250);
          const moved = parseWorkdayStep(await page.locator(ACTIVE_STEP).first().innerText().catch(() => ""));
          if (moved && moved.name !== before) break;
        }
      }
      return false;
    },
    nextStep: async () => {
      const before = (await page.locator(ACTIVE_STEP).first().innerText().catch(() => "")).trim();
      await page.locator(NEXT).first().click();
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        await page.waitForTimeout(500);
        const now = (await page.locator(ACTIVE_STEP).first().innerText().catch(() => "")).trim();
        if (now && now !== before) return { moved: true, errors: [] };
        const details = await readWorkdayErrors(page);
        if (details.length) return { moved: false, errors: [...new Set(details.map((error) => error.text))].slice(0, 10), details };
      }
      return { moved: false, errors: ["Workday did not move to the next step within 20 seconds."] };
    }
  };
}

/**
 * Checks the radio whose option label, read as collectWorkdayControlsIn reads it (its label[for] text, else
 * aria-label, else value), is the planned option, so a radio whose accessible name differs from its label
 * (aria-labelledby pointing at the question) is still found. A radio Playwright cannot check is clicked
 * through its label (else a dispatched click) and read back for up to 2 s. Throws FieldUnfillable with a
 * plain reason (the option is never echoed): no or several radios carry the option, or the page did not
 * keep the choice.
 */
async function chooseWorkdayRadio(page: Page, box: Locator, option: string): Promise<void> {
  await ensureNameShim(page);
  const index = await box.evaluate((element, wanted) => {
    const textOf = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
    const labelOf = (radio: Element) => textOf(element.ownerDocument.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) ||
      radio.getAttribute("aria-label") || radio.getAttribute("value") || "";
    const matches = Array.from(element.querySelectorAll('input[type="radio"]'))
      .map((radio, position) => ({ position, label: labelOf(radio) }))
      .filter((entry) => entry.label === wanted);
    return matches.length === 1 ? matches[0]!.position : matches.length === 0 ? -1 : -2;
  }, option);
  if (index === -1) throw new FieldUnfillable("the option was not found");
  if (index === -2) throw new FieldUnfillable("more than one option matched");
  const radio = box.locator('input[type="radio"]').nth(index);
  if (await radio.isChecked().catch(() => false)) return;
  try {
    await radio.check({ timeout: 10_000 });
  } catch {
    const id = await radio.getAttribute("id").catch(() => null);
    const label = id ? page.locator(`label[for="${id.replace(/["\\]/g, "\\$&")}"]`) : null;
    if (label && (await label.count().catch(() => 0)) > 0) await label.first().click({ timeout: 10_000 }).catch(() => undefined);
    else await radio.dispatchEvent("click").catch(() => undefined);
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (await radio.isChecked().catch(() => false)) return;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the choice");
}

const DATE_SECTIONS = ["Month", "Day", "Year"] as const;

/** (Track 143) How long a Workday split date is read back for the digits just typed or emptied: the widget draws each digit
 * tens of milliseconds after its key and commits its date only when focus leaves the box (Member Solutions <run id> and
 * Samsung <run id>, 2026-12-03: the box was left while its year still read 0002 / 0202, and Workday saved no date). */
const DATE_SETTLE_MS = 3_000;
const DATE_SETTLE_POLL_MS = 50;

type DatePart = (typeof DATE_SECTIONS)[number];
/** What a Workday split date box shows: each section's digits (its `dateSection…-display`, else its input; null when the
 * section is absent) and the date in its "current value is M/D/YYYY" text, when it has one. */
type WorkdayDateShown = { sections: Record<DatePart, string | null>; current: { month: number; day: number; year: number } | null };

/** (Track 143) Reads what a Workday split date box shows; null when the box cannot be read. Never logs or throws a value. */
async function readWorkdayDate(page: Page, box: Locator): Promise<WorkdayDateShown | null> {
  await ensureNameShim(page);
  return box.evaluate((element): WorkdayDateShown => {
    const sectionOf = (part: "Month" | "Day" | "Year"): string | null => {
      const input = element.querySelector(`[data-automation-id="dateSection${part}-input"]`);
      if (!input) return null;
      const display = element.querySelector(`[data-automation-id="dateSection${part}-display"]`);
      const text = display ? display.textContent : (input as HTMLInputElement).value;
      return (text ?? "").replace(/\D/g, "");
    };
    // The "current value is" text is read from its own text node: the box's whole textContent runs it into the digits drawn after it.
    let current: WorkdayDateShown["current"] = null;
    const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && !current; node = walker.nextNode()) {
      const match = /current value is\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i.exec(node.textContent ?? "");
      if (match) current = { month: Number(match[1]), day: Number(match[2]), year: Number(match[3]) };
    }
    return { sections: { Month: sectionOf("Month"), Day: sectionOf("Day"), Year: sectionOf("Year") }, current };
  }, undefined, { timeout: 5_000 }).catch(() => null);
}

function sectionShows(shown: WorkdayDateShown, part: DatePart, value: string): boolean {
  const digits = shown.sections[part];
  return digits !== null && digits !== "" && Number(digits) === Number(value);
}

function dateShows(shown: WorkdayDateShown, present: DatePart[], parts: Record<DatePart, string>): boolean {
  if (!present.every((part) => sectionShows(shown, part, parts[part]))) return false;
  if (present.length < DATE_SECTIONS.length || shown.current === null) return true;
  return shown.current.month === Number(parts.Month) && shown.current.day === Number(parts.Day) && shown.current.year === Number(parts.Year);
}

/** (Track 143) Reads a Workday split date box back until `done` holds, for up to DATE_SETTLE_MS; false when it never does or
 * the box cannot be read (an unreadable box is never waited on). */
async function waitForWorkdayDate(page: Page, box: Locator, done: (shown: WorkdayDateShown) => boolean): Promise<boolean> {
  const deadline = Date.now() + DATE_SETTLE_MS;
  for (;;) {
    const shown = await readWorkdayDate(page, box);
    if (shown === null) return false;
    if (done(shown)) return true;
    if (Date.now() >= deadline) return false;
    await page.waitForTimeout(DATE_SETTLE_POLL_MS);
  }
}

/**
 * (Track 135) Types a Workday split date (Month, Day, Year sections). A box that already shows digits (a recovery round
 * after Workday refused the step: Samsung <run id>'s revisited CC-305 Date, 2026-12-03, refused twice while showing the
 * typed date) is emptied section by section and left first, so Workday's widget registers an empty date before the date
 * is typed again; the box is left after typing too.
 * (Track 143) Workday's widget draws each typed digit tens of milliseconds after its key and commits its date only when
 * focus leaves the box (<run id> and <run id> left it while the year still read 0002 / 0202), so each section is read back
 * until it shows what was typed (or emptied), and the box is left only once it shows the whole date and any "current value
 * is" text agrees; a read-back that times out does not throw, so Workday's own Save and Continue decides.
 */
async function typeWorkdayDate(page: Page, box: Locator, parts: Record<DatePart, string>): Promise<void> {
  const present: { part: DatePart; input: Locator }[] = [];
  for (const part of DATE_SECTIONS) {
    const input = box.locator(`[data-automation-id="dateSection${part}-input"]`).first();
    if (await input.count()) present.push({ part, input });
  }
  const last = present[present.length - 1];
  if (!last) return;
  const values: string[] = [];
  for (const { input } of present) values.push(await input.inputValue({ timeout: 5_000 }).catch(() => ""));
  if (values.some((value) => value !== "")) {
    for (const [index, { part, input }] of present.entries()) {
      await input.focus();
      if (values[index] !== "") {
        await page.keyboard.press("ControlOrMeta+A");
        await page.keyboard.press("Backspace");
        await waitForWorkdayDate(page, box, (shown) => shown.sections[part] === "");
      }
    }
    await last.input.blur().catch(() => undefined);
    await page.waitForTimeout(KEPT_WAIT_MS);
  }
  for (const { part, input } of present) {
    await typeIntoDateSection(page, input, parts[part]);
    await waitForWorkdayDate(page, box, (shown) => sectionShows(shown, part, parts[part]));
  }
  await waitForWorkdayDate(page, box, (shown) => dateShows(shown, present.map((entry) => entry.part), parts));
  await last.input.blur().catch(() => undefined);
  await page.waitForTimeout(KEPT_WAIT_MS);
}

/**
 * (Track 95) Checks the boxes of a Workday checkbox group whose option labels, read as collectWorkdayControlsIn reads them
 * (its label[for] text, else its wrapping label, else aria-label, else value), are the planned options, and unchecks every
 * other box (a saved draft's earlier choice), so the group ends with exactly those options ((Track 111) one option, as
 * before, or several for a check-all-that-apply question). A box Playwright cannot check or uncheck is clicked through its
 * label (else a dispatched click), and the group is read back for up to 2 s. Throws FieldUnfillable with a plain reason
 * (the options are never echoed): no or several boxes carry an option, or the page did not keep the choices.
 */
async function chooseWorkdayCheckboxes(page: Page, box: Locator, options: string[]): Promise<void> {
  await ensureNameShim(page);
  const read = () => box.evaluate((element, wanted) => {
    const textOf = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
    const labelOf = (input: HTMLInputElement) =>
      (input.id ? textOf(element.ownerDocument.querySelector(`label[for="${CSS.escape(input.id)}"]`)) : "") ||
      textOf(input.closest("label")) || input.getAttribute("aria-label")?.trim() || input.getAttribute("value") || "";
    const boxes = Array.from(element.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    const labels = boxes.map(labelOf);
    const targets = wanted.map((option) => {
      const matches = labels.flatMap((label, position) => (label === option ? [position] : []));
      return matches.length === 1 ? matches[0]! : matches.length === 0 ? -1 : -2;
    });
    return { targets, checked: boxes.map((input, position) => (input.checked ? position : -1)).filter((position) => position >= 0) };
  }, options);
  const first = await read();
  if (first.targets.includes(-1)) throw new FieldUnfillable("the option was not found");
  if (first.targets.includes(-2)) throw new FieldUnfillable("more than one option matched");
  const wanted = new Set(first.targets);
  const boxes = box.locator('input[type="checkbox"]');
  const viaLabel = async (input: Locator): Promise<boolean> => {
    const id = await input.getAttribute("id").catch(() => null);
    const label = id ? page.locator(`label[for="${id.replace(/["\\]/g, "\\$&")}"]`) : null;
    if (label && (await label.count().catch(() => 0)) > 0) {
      await label.first().click({ timeout: 10_000 }).catch(() => undefined);
      return true;
    }
    return false;
  };
  for (const position of first.checked) {
    if (wanted.has(position)) continue;
    const other = boxes.nth(position);
    try {
      await other.setChecked(false, { timeout: 10_000 });
    } catch {
      await viaLabel(other);
    }
  }
  for (const position of wanted) {
    const target = boxes.nth(position);
    if (await target.isChecked().catch(() => false)) continue;
    try {
      await target.check({ timeout: 10_000 });
    } catch {
      if (!(await viaLabel(target))) await target.dispatchEvent("click").catch(() => undefined);
    }
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const now = await read().catch(() => null);
    if (now && now.checked.length === wanted.size && now.checked.every((position) => wanted.has(position))) return;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable(options.length === 1 ? "the site did not keep the choice" : "the site did not keep the choices");
}

/**
 * Opens a prompt and returns only the options it revealed: Workday draws the
 * list a moment after the click, so it waits up to 5 s for options that were
 * not on screen before the click, outside picked items (other widgets' chips
 * stay out), and reads them once they stop changing.
 */
async function openPromptOptions(page: Page, fieldId: string): Promise<string[]> {
  await closeWorkdayLists(page);
  const before = new Set(await workdayPromptOptions(page));
  await page.locator(`[data-automation-id="${fieldId}"] input`).first().click();
  return (await settleWorkdayOptions(page, async () => (await workdayPromptOptions(page)).filter((text) => !before.has(text)))).slice(0, 500);
}

const SUB_LIST_WAIT_MS = 5_000;
const SUB_LIST_POLL_MS = 150;

/** (Track 157) Why a Workday search-and-pick prompt kept no choice (the pause names the step that failed; never an option). */
export const WORKDAY_PROMPT_OPTION_GONE_REASON = "the list no longer offered the planned option";
export const WORKDAY_PROMPT_NOT_KEPT_REASON = "the list kept no choice and showed no further list";
export const WORKDAY_PROMPT_SUB_LIST_UNUSABLE_REASON = "the sub-list offered only options the how-heard rule never picks";
export const WORKDAY_PROMPT_TOO_DEEP_REASON = "the list kept no choice after three levels";
/** (Track 174) Why a Workday typed multi-select (the skills prompt) kept none of the saved items (never names an item). */
export const WORKDAY_PROMPT_NONE_OFFERED_REASON = "the list offered none of the saved items";

/**
 * (Track 157) The sub-list a category's click left on screen when none of its options is new: a shorter list, every
 * option of which was on screen before, that still names the clicked category (a Workday source category whose only
 * child carries its own name, "Other" > "Other": the assumed cause of the swib.wd12, eversource.wd1 and
 * generalmotors.wd5 pauses, 2026-12-01/02); [] otherwise.
 */
export function redrawnPromptSubList(before: readonly string[], now: readonly string[], clicked: string): string[] {
  const shown = new Set(before);
  if (now.length === 0 || now.length >= before.length || !now.includes(clicked) || now.some((text) => !shown.has(text))) return [];
  return [...now];
}

/**
 * Picks an option in a search-and-pick prompt. Workday prompts can be
 * hierarchical (a category opens a sub-list, drawn a moment after the click);
 * a sub-list is answered with the same "How did you hear about us?" rule,
 * which is the only prompt opened, among the options not on screen before the
 * click, outside picked items. (Track 157) When a category's click reveals no
 * new option for the whole wait, a shorter redrawn list that still names the
 * category (redrawnPromptSubList) is its sub-list; a prompt that keeps no
 * choice throws FieldUnfillable with the step that failed.
 */
async function choosePromptOption(page: Page, field: BrowserField, option: string): Promise<void> {
  const selected = page.locator(`[data-automation-id="${field.id}"] [data-automation-id="selectedItem"]`);
  const fail = async (reason: string): Promise<never> => {
    await closeWorkdayLists(page, true);
    throw new FieldUnfillable(reason);
  };
  let choices = await openPromptOptions(page, field.id);
  let target = option;
  for (let level = 0; level < 3; level += 1) {
    if (!choices.includes(target)) return fail(WORKDAY_PROMPT_OPTION_GONE_REASON);
    const shownBefore = await workdayPromptOptions(page);
    const before = new Set(shownBefore);
    if (!(await pickWorkdayPromptOption(page, target))) return fail(WORKDAY_PROMPT_OPTION_GONE_REASON);
    // A category opens a sub-list: answer it with the same rule, among the options the click revealed only, once they
    // stop changing. (Track 157) A sub-list whose options were all on screen before the click (a child named like its
    // category) is taken only after the whole wait, as the redrawn list, once two reads agree.
    let next: string[] = [];
    let previous: string[] = [];
    let redrawn: string[] = [];
    let previousRedrawn: string[] = [];
    const deadline = Date.now() + SUB_LIST_WAIT_MS;
    while (Date.now() < deadline) {
      await page.waitForTimeout(SUB_LIST_POLL_MS);
      if ((await selected.count()) > 0) {
        await closeWorkdayLists(page, true);
        return;
      }
      const now = await workdayPromptOptions(page);
      next = now.filter((text) => !before.has(text));
      if (next.length > 0 && next.join("\n") === previous.join("\n")) break;
      previous = next;
      previousRedrawn = redrawn;
      redrawn = redrawnPromptSubList(shownBefore, now, target);
    }
    if (next.length === 0 && redrawn.length > 0 && redrawn.join("\n") === previousRedrawn.join("\n")) next = redrawn;
    if (next.length === 0) return fail(WORKDAY_PROMPT_NOT_KEPT_REASON);
    const pick = pickHearAboutOption(next, `${field.id}|${option}|${level}`);
    if (!pick) return fail(WORKDAY_PROMPT_SUB_LIST_UNUSABLE_REASON);
    choices = next;
    target = pick;
  }
  return fail(WORKDAY_PROMPT_TOO_DEEP_REASON);
}

/**
 * (Track 174) Enters each wanted item in a Workday typed multi-select (the
 * "Type to Add Skills" prompt): an item already shown is kept and never
 * clicked (Workday's list toggles a shown item off); otherwise the item is
 * typed, searched with Enter, and the result that names it (typedSearchPick)
 * is picked. An item the list does not offer is left out; the field fails
 * with WORKDAY_PROMPT_NONE_OFFERED_REASON only when none ended up shown.
 * Errors never echo an item.
 */
async function chooseWorkdayPromptItems(page: Page, box: Locator, wanted: readonly string[]): Promise<void> {
  const input = box.locator('[data-automation-id="multiselectInputContainer"] input').first();
  const chips = async (): Promise<string[]> =>
    (await box.locator('[data-automation-id="selectedItem"]').allInnerTexts().catch(() => [] as string[]))
      .map((text) => text.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  let kept = 0;
  for (const term of wanted) {
    if ((await chips()).some((chip) => typedSearchPick([chip], term) !== null)) {
      kept += 1;
      continue;
    }
    await closeWorkdayLists(page);
    await input.click({ timeout: 5_000 }).catch(() => input.focus({ timeout: 5_000 }));
    // Never Backspace on an empty box: Workday removes the last shown item.
    if ((await input.inputValue({ timeout: 2_000 }).catch(() => "")) !== "") await input.fill("");
    await page.keyboard.type(term);
    await page.keyboard.press("Enter");
    const offered = await settleWorkdayOptions(page, () => workdayPromptOptions(page), 3_000);
    const option = typedSearchPick(offered, term);
    if (!option || !(await pickWorkdayPromptOption(page, option))) continue;
    for (let read = 0; read < 10; read += 1) {
      if ((await chips()).some((chip) => normalizeAnswerText(chip) === normalizeAnswerText(option))) {
        kept += 1;
        break;
      }
      await page.waitForTimeout(200);
    }
  }
  await closeWorkdayLists(page);
  if ((await input.inputValue({ timeout: 2_000 }).catch(() => "")) !== "") await input.fill("").catch(() => undefined);
  if (kept === 0) throw new FieldUnfillable(WORKDAY_PROMPT_NONE_OFFERED_REASON);
}

/** "current step 2 of 5My Experience" → { index: 2, total: 5, name: "My Experience" }. */
export function parseWorkdayStep(text: string): WorkdayStep | null {
  const match = /step\s+(\d+)\s+of\s+(\d+)\s*(.+)$/i.exec(text.replace(/\s+/g, " ").trim());
  return match ? { index: Number(match[1]), total: Number(match[2]), name: match[3]!.trim() } : null;
}

export type WorkdayStepPlan = {
  decisions: FillDecision[];
  pauses: PauseRecord[];
  safeguardHalt: boolean;
  uploadPathFor?: (decision: FillDecision) => string | null;
};

export type WorkdayWalkResult = {
  outcome: "review" | "paused" | "blocked" | "submitted";
  /** A step asked for a transcript, so the run used the alternate (2029) profile. */
  transcript: boolean;
  steps: WorkdayStep[];
  /** Every decision made, with field ids prefixed by their step name. */
  decisions: FillDecision[];
  pauses: PauseRecord[];
  errors: string[];
  confirmation: string | null;
  /** Form label of every field the walk recognized, by step-prefixed field id. */
  fieldLabels: Record<string, string>;
  /** Workday's errors on the step that would not save (outcome "blocked") or, outcome "paused", the errors a recovery round answered by pausing (Track 122); empty otherwise. */
  workdayErrors: WorkdayPageError[];
};

/**
 * Walks the application step by step: read the step, let the caller plan it,
 * fill, read the step again and plan the fields Workday drew after an answer
 * (Track 95, at most DEPENDENT_FIELD_ROUNDS rounds), and Save and Continue. When Workday refuses the step and names its
 * fields, one recovery round (Track 122) fills them again or pauses on them before one more Save and Continue. Stops at the first step with open questions,
 * on Workday's own validation errors, on a step from which it could read no
 * field (blocked; that step is never saved), or on Review. Only in `submit` mode, and
 * only on Review, does it click Submit; the caller must hold the candidate's
 * approval before choosing that mode.
 */
export type WorkdayHistoryOptions = {
  /** Rows for the default profile (2028 graduation). */
  standard: ApplicationHistory;
  /** Rows for the alternate profile (2029 graduation), used once a step asks for a transcript. */
  transcript: ApplicationHistory | null;
  /** The candidate's answers to earlier history questions, by step-prefixed field id. */
  answers: Map<string, string>;
};

/** (Track 95) How many times a walked step is read again for fields Workday draws after an answer. */
const DEPENDENT_FIELD_ROUNDS = 3;

/** (Track 95) Fields the step shows now that the walk's first read did not have (UMB's "What locations are you open to relocating to?", drawn once "Are you open to relocation?" is Yes). */
async function newStepFields(page: WorkdayPage, step: WorkdayStep, form: RecognizedForm): Promise<BrowserField[]> {
  const known = new Set(form.fields.map((field) => field.id));
  await page.waitForFormReady?.();
  if (page.visibleFieldIds && !(await page.visibleFieldIds()).some((id) => !known.has(id))) return [];
  const controls = await page.collectControls();
  if (controls.some((control) => control.type === "password" || /\bpassword\b/i.test(control.label ?? ""))) {
    throw new WorkdayAccountWall(`Workday showed a password field on ${step.name}.`);
  }
  return recognizeForm(page.url(), await page.title(), controls).fields.filter((field) => !known.has(field.id));
}

export async function walkWorkdayApplication(
  page: WorkdayPage,
  planStep: (step: WorkdayStep, form: RecognizedForm, state: { transcript: boolean }) => Promise<WorkdayStepPlan>,
  options: {
    mode: "fill" | "submit";
    maxSteps?: number;
    confirm?: (page: WorkdayPage) => Promise<string>;
    history?: WorkdayHistoryOptions;
    /** Start on the alternate profile (an earlier walk of this run already met a transcript field). */
    transcript?: boolean;
  }
): Promise<WorkdayWalkResult> {
  const result: WorkdayWalkResult = {
    outcome: "blocked", transcript: options.transcript ?? false, steps: [], decisions: [], pauses: [], errors: [], confirmation: null, fieldLabels: {},
    workdayErrors: []
  };
  const prefix = (step: WorkdayStep, id: string) => `${step.name}::${id}`;
  const unprefixed = (step: WorkdayStep, answers: Map<string, string>) =>
    new Map([...answers].filter(([id]) => id.startsWith(`${step.name}::`)).map(([id, answer]) => [id.slice(step.name.length + 2), answer]));
  let historyStep: string | null = null;
  // Going back to backfill adds steps to the walk.
  for (let visited = 0; visited < (options.maxSteps ?? 16); visited += 1) {
    const step = await page.activeStep();
    if (!step) { result.errors.push("The Workday application steps did not load."); return result; }
    result.steps.push(step);
    if (/^review$/i.test(step.name)) {
      if (options.mode === "fill") { result.outcome = "review"; return result; }
      await page.clickSubmit();
      result.confirmation = options.confirm ? await options.confirm(page) : null;
      result.outcome = "submitted";
      return result;
    }
    if (isWorkdayAccountStep(step.name)) throw new WorkdayAccountWall(`Workday showed its ${step.name} screen inside the application.`);
    await page.waitForFormReady?.();
    let controls = await page.collectControls();
    if (controls.some((control) => control.type === "password" || /\bpassword\b/i.test(control.label ?? ""))) {
      throw new WorkdayAccountWall(`Workday showed a password field on ${step.name}.`);
    }
    let form = recognizeForm(page.url(), await page.title(), controls);
    // A transcript switches the run to the alternate profile. If the history
    // was already entered on an earlier step, go back and backfill it (the
    // college end year, and the resume re-rendered with that year).
    if (!result.transcript && options.history?.transcript && hasTranscriptField(form.fields)) {
      result.transcript = true;
      if (historyStep && historyStep !== step.name) {
        if (!(await page.backTo(historyStep))) {
          result.errors.push(`${step.name} asks for a transcript, and the run could not go back to ${historyStep} to change the graduation year.`);
          return result;
        }
        // The walk re-enters every step from the history step on; their earlier records are replaced.
        const from = result.steps.map((entry) => entry.name).lastIndexOf(historyStep);
        const redone = new Set(result.steps.slice(from).map((entry) => `${entry.name}::`));
        const kept = (fieldId: string) => ![...redone].some((prefixText) => fieldId.startsWith(prefixText));
        // Deleted rows stay recorded: the second pass finds nothing left to delete.
        result.decisions = result.decisions.filter((decision) => decision.action === "remove" || kept(decision.fieldId));
        result.pauses = result.pauses.filter((pause) => kept(pause.fieldId));
        continue;
      }
    }
    const historyPauses: PauseRecord[] = [];
    if (options.history) {
      const rows = result.transcript && options.history.transcript ? options.history.transcript : options.history.standard;
      const filled = await page.fillHistory(rows, unprefixed(step, options.history.answers));
      if (filled) {
        historyStep = step.name;
        result.decisions.push(...filled.decisions.map((decision) => ({ ...decision, fieldId: prefix(step, decision.fieldId) })));
        historyPauses.push(...filled.pauses);
        controls = await page.collectControls();
        form = recognizeForm(page.url(), await page.title(), controls);
      }
    }
    // A step read with no fields (Workday may draw it before its fields can be read) is read once more and never saved past.
    if (form.fields.length === 0 && historyStep !== step.name) {
      await page.waitForFormReady?.();
      const again = await page.collectControls();
      if (again.some((control) => control.type === "password" || /\bpassword\b/i.test(control.label ?? ""))) {
        throw new WorkdayAccountWall(`Workday showed a password field on ${step.name}.`);
      }
      controls = again;
      form = recognizeForm(page.url(), await page.title(), again);
      if (form.fields.length === 0) {
        result.errors.push(`${step.name}: the run could not read any field on this step, so it did not save it.`);
        return result; // outcome stays "blocked"
      }
    }
    // (Track 207) Each file drop's section heading, and whether an earlier step (never this step's own earlier visit) already uploaded the resume.
    const earlierDecisions = result.decisions.filter((decision) => !decision.fieldId.startsWith(prefix(step, "")));
    form = markWorkdayResumeUpload(step.name, form, { sections: workdayUploadSections(controls), resumeAttached: workdayResumeAttached(earlierDecisions) });
    const plan = await planStep(step, form, { transcript: result.transcript });
    for (const field of form.fields) result.fieldLabels[prefix(step, field.id)] = field.label;
    result.decisions.push(...plan.decisions.map((decision) => ({ ...decision, fieldId: prefix(step, decision.fieldId) })));
    const open = [...historyPauses, ...plan.pauses].filter((pause) => pause.status === "open");
    result.pauses.push(...[...historyPauses, ...plan.pauses].map((pause) => ({ ...pause, fieldId: prefix(step, pause.fieldId) })));
    if (plan.safeguardHalt) { result.errors.push(`A safeguard challenge appeared on ${step.name}.`); return result; }
    // A field the page would not take pauses the walk on this step; it is never saved past.
    const pauseUnfilled = (unfilled: UnfilledField[]): void => {
      for (const entry of unfilled) {
        const field = form.fields.find((candidate) => candidate.id === entry.fieldId);
        if (!field) continue;
        const held = unfilledPause(field, entry.reason);
        const id = prefix(step, entry.fieldId);
        result.decisions = result.decisions.map((decision) => (decision.fieldId === id ? { ...held.decision, fieldId: id } : decision));
        result.pauses = [...result.pauses.filter((pause) => pause.fieldId !== id), { ...held.pause, fieldId: id }];
      }
    };
    // (Track 204) A salary box that did not keep the rule's text takes its one whole-dollar hourly amount as digits when the question
    // asks for an hourly figure; the decision record then holds the digits typed.
    const applyStep = async (stepForm: RecognizedForm, decisions: FillDecision[], uploadPathFor?: WorkdayStepPlan["uploadPathFor"]) => {
      const outcome = await applyDecisions(page, stepForm, decisions, uploadPathFor);
      const { unfilled, retyped } = await retypeDigitsOnly(page, stepForm, decisions, outcome.unfilled);
      for (const [id, digits] of retyped) {
        const key = prefix(step, id);
        result.decisions = result.decisions.map((decision) => (decision.fieldId === key && decision.action === "fill"
          ? { ...decision, value: digits, reason: clipDecisionText(`${decision.reason} ${WORKDAY_DIGITS_ONLY_NOTE}`) } : decision));
      }
      return { ...outcome, applied: outcome.applied + retyped.size, unfilled };
    };
    // Fill what is known (so a paused step shows progress); a step with open questions, or a field the page would not take,
    // is never saved.
    const applied = await applyStep(form, plan.decisions, plan.uploadPathFor);
    pauseUnfilled(applied.unfilled);
    let held = open.length > 0 || applied.unfilled.length > 0;
    // (Track 95) Workday draws some questions only after an answer: read the step again, then plan, record, and fill the new
    // fields before saving.
    // Plans, records, and fills fields drawn after the step was read: "halt" on a safeguard, "held" when one pauses or would not fill.
    const fillAdded = async (added: BrowserField[]): Promise<"ok" | "held" | "halt"> => {
      const extra: RecognizedForm = { ...form, fields: added };
      const extraPlan = await planStep(step, extra, { transcript: result.transcript });
      form = { ...form, fields: [...form.fields, ...added] };
      for (const field of added) result.fieldLabels[prefix(step, field.id)] = field.label;
      result.decisions.push(...extraPlan.decisions.map((decision) => ({ ...decision, fieldId: prefix(step, decision.fieldId) })));
      result.pauses.push(...extraPlan.pauses.map((pause) => ({ ...pause, fieldId: prefix(step, pause.fieldId) })));
      if (extraPlan.safeguardHalt) { result.errors.push(`A safeguard challenge appeared on ${step.name}.`); return "halt"; }
      const extraApplied = await applyStep(extra, extraPlan.decisions, extraPlan.uploadPathFor);
      pauseUnfilled(extraApplied.unfilled);
      return extraPlan.pauses.some((pause) => pause.status === "open") || extraApplied.unfilled.length > 0 ? "held" : "ok";
    };
    for (let round = 0; round < DEPENDENT_FIELD_ROUNDS; round += 1) {
      const added = await newStepFields(page, step, form);
      if (added.length === 0) break;
      const outcome = await fillAdded(added);
      if (outcome === "halt") return result;
      if (outcome === "held") held = true;
    }
    if (held) {
      result.outcome = "paused";
      return result;
    }
    // (Track 122) One recovery round when Workday refuses the step and names fields of it: a field Workday drew after the last
    // read is read and filled first; a named field the walk put a value in (answered and lost: Samsung <run id>) gets that
    // decision again; in fill mode a named field without one (read but skipped as optional: Littelfuse <run id>) is planned
    // again as required, so it is filled from the saved answers or paused on as the candidate's question with its own label.
    // In submit mode nothing is planned again (the approval covered what the candidate saw).
    const recoverWorkdayErrors = async (details: WorkdayPageError[]): Promise<"retry" | "held" | "halt" | "none"> => {
      const added = await newStepFields(page, step, form);
      let changed = false;
      if (added.length > 0) {
        const outcome = await fillAdded(added);
        if (outcome !== "ok") return outcome;
        changed = true;
      }
      const reapply: FillDecision[] = [];
      const replan: BrowserField[] = [];
      for (const id of workdayErrorFieldIds(form, details)) {
        const field = form.fields.find((candidate) => candidate.id === id);
        if (!field || field.kind === "file") continue;
        const prior = [...result.decisions].reverse().find((decision) => decision.fieldId === prefix(step, id));
        if (prior && (prior.action === "fill" || prior.action === "choose" || prior.action === "check") && prior.value !== null) reapply.push({ ...prior, fieldId: id });
        else if (options.mode === "fill") replan.push({ ...field, required: true });
      }
      let applied = 0;
      let stopped = false;
      if (replan.length > 0) {
        const replanForm: RecognizedForm = { ...form, fields: replan };
        const replanned = await planStep(step, replanForm, { transcript: result.transcript });
        const ids = new Set(replan.map((field) => prefix(step, field.id)));
        result.decisions = [
          ...result.decisions.filter((decision) => !ids.has(decision.fieldId)),
          ...replanned.decisions.map((decision) => ({ ...decision, fieldId: prefix(step, decision.fieldId) }))
        ];
        result.pauses.push(...replanned.pauses.map((pause) => ({ ...pause, fieldId: prefix(step, pause.fieldId) })));
        if (replanned.safeguardHalt) { result.errors.push(`A safeguard challenge appeared on ${step.name}.`); return "halt"; }
        const outcome = await applyStep(replanForm, replanned.decisions, replanned.uploadPathFor);
        pauseUnfilled(outcome.unfilled);
        applied += outcome.applied;
        stopped ||= replanned.pauses.some((pause) => pause.status === "open") || outcome.unfilled.length > 0;
      }
      if (reapply.length > 0) {
        const outcome = await applyStep(form, reapply, plan.uploadPathFor);
        pauseUnfilled(outcome.unfilled);
        applied += outcome.applied;
        stopped ||= outcome.unfilled.length > 0;
      }
      if (stopped) return "held";
      return applied > 0 || changed ? "retry" : "none";
    };
    let moved = await page.nextStep();
    if (!moved.moved && moved.details?.length) {
      const recovery = await recoverWorkdayErrors(moved.details);
      if (recovery === "halt") return result;
      if (recovery === "held") {
        result.workdayErrors = moved.details;
        result.outcome = "paused";
        return result;
      }
      if (recovery === "retry") moved = await page.nextStep();
    }
    if (!moved.moved) {
      result.errors.push(...moved.errors.map((error) => `${step.name}: ${error}`));
      // Each Workday error becomes its own pause, so the candidate sees the real question.
      result.workdayErrors = moved.details ?? [];
      result.pauses.push(...workdayErrorPauses(step.name, form, result.workdayErrors).map((pause) => ({ ...pause, fieldId: prefix(step, pause.fieldId) })));
      result.outcome = "blocked";
      return result;
    }
  }
  result.errors.push("The Workday application had more steps than expected.");
  return result;
}
