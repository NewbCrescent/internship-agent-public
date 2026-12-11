import type { Page } from "playwright-core";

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
import {
  collectSmartRecruitersControlsIn,
  readSmartRecruitersStepButtonsIn,
  SMARTRECRUITERS_NEXT_MARK,
  SMARTRECRUITERS_SUBMIT_MARK,
  type SmartRecruitersStepButtons
} from "./smartrecruiters-oneclick-controls";

/**
 * Track 210: SmartRecruiters' one-click application, walked page by page
 * (personal information, then screening questions when the posting has
 * them). Each page's fields are read inside the `spl-*` shadow roots
 * (smartrecruiters-oneclick-controls.ts, appended by createPlaywrightPage's
 * collectControls on one-click addresses), planned by the caller with the
 * existing planner, filled, and left only with the page's own footer Next;
 * the walk ends on the page that shows the footer Submit, where nothing is
 * clicked. It is MODELLED, never captured whole (fixture: modelled; sources
 * in that file's header), so it is fail-closed: anything it cannot tell is
 * safe holds the run. It never clicks Submit, "Apply With Indeed", Back, Add,
 * or the Easy Apply resume box; no model participates.
 */

export type SmartRecruitersOneClickSteps = {
  /** Points the adapter's submit click at the footer Submit readSmartRecruitersStepButtonsIn tags (only when the page shows no Next). */
  enter(): void;
  /** The page's footer Next and Submit (readSmartRecruitersStepButtonsIn); both null when unreadable. */
  buttons(): Promise<SmartRecruitersStepButtons>;
  /** Clicks the footer Next readSmartRecruitersStepButtonsIn tagged, when its text is still `text`; false otherwise or when the click failed. */
  clickNext(text: string): Promise<boolean>;
  /** Waits (default at most 15 s) until the page shows a field the agent reads; false when none showed in time. */
  waitForFields(options?: { timeoutMs?: number; pollMs?: number }): Promise<boolean>;
};

const NO_BUTTONS: SmartRecruitersStepButtons = { next: null, submit: null };

/** SmartRecruiters' one-click steps on a Playwright page; `setSubmitMark` is createPlaywrightPage's setSubmitMark. */
export function smartRecruitersOneClickSteps(page: Page, setSubmitMark: (mark: SubmitMark) => void = () => undefined): SmartRecruitersOneClickSteps {
  const buttons = async (): Promise<SmartRecruitersStepButtons> => {
    try {
      await ensureNameShim(page);
      return await page.locator("body").evaluate(readSmartRecruitersStepButtonsIn);
    } catch {
      return NO_BUTTONS;
    }
  };
  return {
    enter: () => {
      setSubmitMark({ selector: `[${SMARTRECRUITERS_SUBMIT_MARK}]`, pick: readSmartRecruitersStepButtonsIn });
    },
    buttons,
    clickNext: async (text) => {
      const shown = await buttons();
      if (shown.next === null || shown.next !== text) return false;
      try {
        await page.locator(`[${SMARTRECRUITERS_NEXT_MARK}]`).first().click({ timeout: 10_000 });
        return true;
      } catch {
        return false;
      }
    },
    waitForFields: async (options = {}) => {
      const timeoutMs = options.timeoutMs ?? 15_000;
      const pollMs = options.pollMs ?? 250;
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        try {
          await ensureNameShim(page);
          const controls = await page.locator("body").evaluate(collectSmartRecruitersControlsIn);
          if (controls.some((control) => control.type !== "unread-question")) return true;
        } catch {
          // A page still loading reads as no field yet.
        }
        if (Date.now() >= deadline) return false;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    }
  };
}

export type SmartRecruitersOneClickPage = SteppedPage & { smartRecruitersOneClick: SmartRecruitersOneClickSteps };

export function hasSmartRecruitersOneClick(page: BrowserPage): page is SmartRecruitersOneClickPage {
  return "smartRecruitersOneClick" in page && hasSteppedWalk(page);
}

const PASSWORD = /\bpassword\b/i;

type PageMove = { kind: "moved" } | { kind: "invalid"; invalid: InvalidField[] } | { kind: "stuck" };

/** Polls until the page moved on (its address or its fields changed), the site marked a new field invalid, or the time ran out. */
async function waitForSmartRecruitersMove(
  page: SmartRecruitersOneClickPage,
  before: { url: string; fingerprint: string; invalid: Set<string> },
  settle: { timeoutMs: number; pollMs: number }
): Promise<PageMove> {
  const clickedAt = Date.now();
  const deadline = clickedAt + settle.timeoutMs;
  for (;;) {
    if (page.url() !== before.url) return { kind: "moved" };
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
 * Walks SmartRecruiters' one-click application from the page it shows (see the header). `planStep` plans one page's
 * form (fields already filled on an earlier page of this walk are left out); pages are numbered in visit order. Same
 * result shape as walkSteppedForm. It never calls `page.clickSubmit()`, `page.clickStepNext()`, or `page.stepButtons()`.
 */
export async function walkSmartRecruitersOneClick(
  page: SmartRecruitersOneClickPage,
  planStep: (step: number, form: RecognizedForm) => Promise<SteppedStepPlan>,
  options: { runId?: string; maxPages?: number; settle?: { timeoutMs?: number; pollMs?: number } } = {}
): Promise<SteppedWalkResult> {
  const maxPages = options.maxPages ?? 4;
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
    const url = page.url();
    const body = await page.bodyText().catch(() => "");
    // Fixed texts only: page text never reaches a hold.
    if (showsStrongConfirmation(body)) {
      return held(`page ${step} looks like a confirmation before anything was submitted; check the application on the site before anything else (the run is not marked submitted)`);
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
    const buttons = await page.smartRecruitersOneClick.buttons();
    if (buttons.submit && buttons.next) return held(`page ${step} shows both "${buttons.next}" and "${buttons.submit}"`);
    if (buttons.submit) {
      result.outcome = "last-page";
      return result;
    }
    if (!buttons.next) return held(`page ${step} shows neither a "Next" nor a "Submit" control of SmartRecruiters' application`);
    const invalidBefore = new Set((await readInvalidFieldsSafely(page)).map(invalidFieldKey));
    // The fields as they show after filling (a choice may draw a follow-up question), so only the page's own move counts.
    const fingerprint = (await currentFieldFingerprint(page)) ?? fieldFingerprint(pageForm.fields);
    if (!(await page.smartRecruitersOneClick.clickNext(buttons.next))) return held(`"${buttons.next}" on page ${step} could not be clicked`);
    const moved = await waitForSmartRecruitersMove(page, { url, fingerprint, invalid: invalidBefore }, settle);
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
      return held(`after "${buttons.next}" on page ${step} SmartRecruiters showed what looks like a confirmation; check the application on the site before anything else (the run is not marked submitted)`);
    }
    await page.waitForFormReady?.();
  }
  return held(`the application had more than ${maxPages} pages`);
}
