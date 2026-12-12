import type { Frame, Locator, Page } from "playwright-core";

import { BROWSER_FIELD_OPTIONS_MAX, pauseOptions, promptSearchTerms, type AtsKind, type BrowserField, type FillDecision, type PauseRecord, type RecognizedForm, type StandingConsentSettings } from "@internship-agent/domain";

import { dismissAnnouncementDialog, readCoveringDialogsIn, visibleModalDialogIn, type CoveringDialog } from "./announcement-dialog";
import { chooseApplyEntry, clickApplyEntry, dismissCookieBanner, embedSourcesOf, greenhouseEmbedTarget, icimsPostingPage, type ApplyEntryCandidate } from "./apply-entry";
import { isDoverOrAshby } from "./ats/adapters";
import { HEAR_ABOUT_SEARCHES, isHearAboutQuestion, pickListedHearAboutOption } from "./ats/hear-about";
import { collectSmartRecruitersControlsIn, isSmartRecruitersOneClickUrl } from "./ats/smartrecruiters-oneclick-controls";
import {
  ASHBY_ACCEPTED_CONFIRMATION,
  ASHBY_BLOCKED_MESSAGE,
  ashbyFormErrorsMessage,
  ashbyNetworkInvalidFields,
  ashbyNetworkVerdict,
  ashbySubmitSentAfter,
  createAshbyNetworkRecorder,
  type AshbyNetworkRecorder,
  type AshbySubmitNetwork
} from "./ats/ashby-network";
import {
  ASHBY_NOT_SENT_DETAIL,
  ashbyClickSentNothing,
  ashbyNotSentMessage,
  createAshbyDiagnosticsRecorder,
  describeSubmitTargetIn,
  readAshbyVisibleErrorsIn,
  readFormValuesIn,
  scrubValuesFrom,
  type AshbyDiagnosticsRecorder,
  type AshbySubmitDiagnostics
} from "./ats/ashby-diagnostics";
import {
  ASHBY_BUSY_DETAIL,
  ASHBY_RECLICK_SETTLE_MS,
  ASHBY_SAVE_SETTLE_MS,
  ASHBY_SPAM_CHECK_DETAIL,
  ASHBY_SPAM_CHECK_MESSAGE,
  ashbyBusyMessage,
  EMPTY_ASHBY_SUBMIT_STATE,
  isAshbyApplication,
  nextAshbyStep,
  readAshbySubmitStateIn,
  watchAshbySubmitFeedbackIn,
  type AshbySubmitState
} from "./ats/ashby-submit";
import { classifyFieldRole, isSensitiveRole } from "./ats/field-roles";
import { usStateAlternate } from "./ats/us-states";
import { matchSuggestion } from "./autofill-planner";
import { createCandidateSurface, type CandidateSurface } from "./candidate-surface";
import { findCaptchaTokenIn, findVisibleChallengeIn, isTurnstileFrameSource, SubmissionChallenged, SubmissionRefused, type VisibleChallenge } from "./challenge";
import { fieldIdentities, sameFieldIdentity } from "./field-identity";
import { isSubmitControl, ORACLE_CHOICE_ID_PREFIX, ORACLE_MULTI_ID_PREFIX, readableText, readNewConfirmation, recognizeFields, recognizeForm, waitForStableControls, type RawControl } from "./form-recognition";
import {
  capturePostSubmitEvidence,
  classifyUnconfirmed,
  invalidFieldKey,
  isSecurityCodeStep,
  postSubmitEvidenceOf,
  readNewConfirmationUrl,
  scrubSecret,
  SECURITY_CODE_STILL_ASKED,
  SecurityCodeNotEntered,
  securityCodeHoldMessage,
  stripUrlQuery,
  SubmissionCodeNotFound,
  SubmissionNeedsInput,
  SubmissionUnconfirmed,
  withoutSecret,
  type InvalidField,
  type PostSubmitEvidence,
  type SecurityCodeLookup,
  type SecurityCodeLookupResult
} from "./submission-outcome";
import { requiredFieldsWithoutAnswer, SUBMIT_ENABLE_WAIT_MS, SubmitControlDisabled, submitDisabledMessage } from "./submit-gate";
import { listStopPartsIn, readStopRegionIn, type StopPartRef, type StopPartTarget, type StopRegion, type StopRegionRequest } from "./stop-evidence";
import {
  clickStandingDialogButton,
  readStandingDialogsIn,
  standingDialogDecision,
  type StandingDialogAcceptance,
  type StandingDialogCandidate,
  type StandingDialogLeaveReason
} from "./standing-dialog";

/**
 * The minimal page surface the executor needs. Production passes a Playwright
 * adapter; tests pass an in-memory stub. Nothing here can click a submit
 * control except `submitAndConfirm`, which the orchestrator gates behind an
 * explicit human approval.
 */
/**
 * Track 115 (round 2): a site's own submit pick. `pick` runs in the page on the read root before every submit read and
 * tags at most one control with `selector`; no tagged control means no submit control (nothing is clicked).
 */
export type SubmitMark = { selector: string; pick: (root: Element) => unknown };

export type BrowserPage = {
  url(): string;
  title(): Promise<string>;
  collectControls(): Promise<RawControl[]>;
  bodyText(): Promise<string>;
  fillField(field: BrowserField, value: string): Promise<void>;
  chooseOption(field: BrowserField, option: string): Promise<void>;
  /**
   * (Track 111) Makes a multi-select question show exactly `options`: every
   * other chosen option is cleared first, then the wanted ones are chosen, and
   * the page is read back until it shows exactly that set (else
   * FieldUnfillable). Pages without it report a several-option decision unfilled.
   */
  chooseOptions?(field: BrowserField, options: string[]): Promise<void>;
  setChecked(field: BrowserField, checked: boolean): Promise<void>;
  uploadFile(field: BrowserField, path: string): Promise<void>;
  clickSubmit(): Promise<void>;
  screenshot(path: string, options?: { fullPage?: boolean }): Promise<void>;
  close(): Promise<void>;
  /** Fields the page marks invalid, read from the DOM; [] when none. */
  invalidFields?(): Promise<InvalidField[]>;
  /**
   * The form's fields as the page shows them now, read without opening any list
   * (the read-back before a submit click); same ids as recognizeCurrentForm.
   */
  readFields?(): Promise<BrowserField[]>;
  /** Whether the terminal submit control is still shown. */
  submitControlShown?(): Promise<boolean>;
  /** The visible text of the control `clickSubmit` would click (the same `findSubmitIndex` pick), or null when none (Track 80). */
  submitControlLabel?(): Promise<string | null>;
  /**
   * (Track 151) Whether the control `clickSubmit` would click (the same submitMark / `findSubmitIndex` pick) is
   * disabled (`:disabled` or aria-disabled); false when none is found or it is Ashby's own submit button.
   */
  submitControlDisabled?(): Promise<boolean>;
  /**
   * Handshake Quick apply: clicks the page's "Quick apply" button and scopes
   * every later read, fill, and submit to the "Apply to …" dialog. Resolves
   * false when the page shows no Quick apply button.
   */
  openApplicationDialog?(): Promise<boolean>;
  /** File names the open dialog already shows as attached. */
  attachedDocumentNames?(): Promise<string[]>;
  /** Whether the application dialog is still showing (after a submit click). */
  applicationDialogOpen?(): Promise<boolean>;
  /** Waits for a client-rendered form to finish drawing its fields. */
  waitForFormReady?(): Promise<void>;
  /** A CAPTCHA challenge the candidate would see, read from the DOM only (challenge.ts); null otherwise. */
  visibleChallenge?(): Promise<VisibleChallenge | null>;
  /** Track 113: the live page for a candidate-assisted CAPTCHA session (candidate-surface.ts): its frames and the candidate's relayed input. */
  candidateSurface?(): Promise<CandidateSurface>;
  /** Track 113: whether a CAPTCHA token control on the page holds a value (challenge.ts findCaptchaTokenIn); a solved widget stays visible. */
  captchaTokenPresent?(): Promise<boolean>;
  /** Track 113: how many times the candidate's turn moved the submit on (a handed-off challenge cleared, or the candidate's click after the submit click). */
  candidateTurns?(): number;
  /** Track 113: hands a whole-page check shown on opening to the candidate (candidate-handoff.ts). */
  handOffPageCheck?(): Promise<void>;
  /** Track 116: how many challenges shown after the submit click the candidate solved in the dashboard (candidate-handoff.ts). */
  candidateSolvedAfterClick?(): number;
  /** Track 116: tells the dashboard who clicks Submit after that solve (candidate-handoff.ts). */
  noteCandidateResubmit?(state: CandidateResubmitState): void;
  /** Track 114: hands a challenge seen by `read` (default: visibleChallenge's own read) to the candidate in a dashboard session; "none" when no challenge is seen. Set only by withChallengeHandoff. */
  handOffChallenge?(read?: () => Promise<VisibleChallenge | null>): Promise<"cleared" | "timed-out" | "cancelled" | "none">;
  /** Track 114: inside a dashboard session, adapters count a widget whose token control holds a value as gone (candidate-reads.ts). */
  useCandidateReads?(): void;
  /** Track 115: scopes every later read, fill, and submit to a same-host child frame (iCIMS's content frame, ats/icims-application.ts); body text, alert text, and CAPTCHA token reads then read that frame, and the challenge read the top document then that frame. False (nothing changes) when the selector finds no same-host child frame of the top document. */
  scopeToContentFrame?(selector: string): Promise<boolean>;
  /** Track 115 (round 2): points clickSubmit, submitControlShown, and submitControlLabel at the control a site's own reader tags (iCIMS, ats/icims-application.ts) instead of findSubmitIndex's first submit-word pick; set only by that site's walk. */
  setSubmitMark?(mark: SubmitMark): void;
  /**
   * The visible modal dialogs over the page (announcement-dialog.ts
   * readCoveringDialogsIn), read from the DOM without clicking anything; []
   * when none (Track 39).
   */
  coveringDialogs?(): Promise<CoveringDialog[]>;
  /** Visible modal dialogs with their full text and tagged buttons (standing-dialog.ts readStandingDialogsIn); [] when none (Track 40). */
  standingDialogs?(): Promise<StandingDialogCandidate[]>;
  /** Clicks a dialog button standingDialogs tagged, after checking its name (Track 40). */
  clickDialogButton?(tag: string, name: string): Promise<"hidden" | "still-shown" | "failed">;
  /** Track 42: a bounded, sanitized excerpt of the page region a stop concerns (stop-evidence.ts readStopRegionIn), read without clicking, focusing, or typing; input values are never read. */
  stopRegion?(request: StopRegionRequest): Promise<StopRegion>;
  /** Track 142: the visible parts the targets name, listed for stop evidence (stop-evidence.ts listStopPartsIn); read-only. */
  stopParts?(targets: ReadonlyArray<StopPartTarget>): Promise<StopPartRef[]>;
  /** Visible error or alert text, read after a submit that showed no confirmation. */
  alertText?(): Promise<string>;
  /**
   * Text of the site's own post-submit success container (Ashby's
   * `.ashby-application-form-success-container`), read from the DOM; empty
   * when none is shown.
   */
  successText?(): Promise<string>;
  /**
   * Ashby only (ats/ashby-submit.ts): blurs the focused field, starts watching
   * for Ashby's busy notice, and waits `waitMs` so the answer saves finish
   * before a submit click.
   */
  settleAshbySaves?(waitMs: number): Promise<void>;
  /**
   * Ashby only: whether Ashby's busy notice appeared since the last settle
   * (and is still shown), and its failure container's text.
   */
  ashbySubmitState?(): Promise<AshbySubmitState>;
  /**
   * Ashby only (ats/ashby-network.ts): starts recording Ashby's GraphQL calls
   * and reCAPTCHA token requests: operation names, HTTP statuses, booleans,
   * error codes and messages; never a request or response body.
   */
  watchAshbyNetwork?(): Promise<void>;
  /**
   * What the Ashby watch recorded, waiting at most waitMs (default 2,000) for
   * answers still being read; null when no watch was started.
   */
  ashbySubmitNetwork?(waitMs?: number): Promise<AshbySubmitNetwork | null>;
  /**
   * Ashby only (ats/ashby-diagnostics.ts): read-only diagnostics kept by the
   * same watch (each submit click's target and hit test, request hosts and
   * paths after the first click, console and page errors, visible errors),
   * sanitized of the page's own values; null when no watch was started.
   */
  ashbySubmitDiagnostics?(): Promise<AshbySubmitDiagnostics | null>;
  /**
   * Follows the posting's Apply entry once (chooseApplyEntry), or opens the
   * Greenhouse application the page embeds (greenhouseEmbedTarget), and
   * returns the URL it reached, or null when the page has none. Looks again
   * every 500 ms for up to 8 s (entries drawn after the load event); a
   * clicked button that opens a new tab is followed only to the same site, the
   * same company domain, or a known ATS host (clickApplyEntry).
   */
  followApplyEntry?(): Promise<string | null>;
  /**
   * Visible inputs of a site's emailed security-code step (Greenhouse's
   * `#security-input-<n>` boxes, an input with autocomplete="one-time-code",
   * or one named or labelled for a security or verification code); 0 when none.
   */
  securityCodeInputs?(): Promise<number>;
  /**
   * Types the emailed code into those inputs (one character per box when
   * there are several), then clicks the step's own submit control. Throws
   * SecurityCodeNotEntered (before any click) when the field does not take
   * it; no error ever carries the code.
   */
  submitSecurityCode?(code: string): Promise<void>;
};

export async function recognizeCurrentForm(page: BrowserPage): Promise<RecognizedForm> {
  await page.waitForFormReady?.();
  // An iCIMS posting page: the career-site wrapper's boxes (a site search, a newsletter signup) are never the
  // application, which starts behind the posting's Apply entry, so none is read (the Apply entry is then followed).
  const controls = icimsPostingPage(page.url()) ? [] : await page.collectControls();
  return recognizeForm(page.url(), await page.title(), controls);
}

/**
 * A field the page would not take a known value into: a type-ahead with no
 * matching suggestion, a choice that is not a text box, an option that is not
 * there. The run pauses on the field instead of stopping.
 */
export class FieldUnfillable extends Error {}

/** The reason a bare list is left unfilled when a modal dialog still covers the form (clickBareList). */
export const COVERING_DIALOG_REASON = "a dialog covers the form";

/** A field applyDecisions could not fill, with a plain reason (never a raw Playwright message). */
export type UnfilledField = { fieldId: string; reason: string };

function unfilledReason(error: unknown): string {
  if (error instanceof FieldUnfillable) return error.message;
  if (error instanceof Error && error.name === "TimeoutError") return "the field did not respond in time";
  return "the page did not accept the value";
}

/** The pause that replaces a decision applyDecisions could not apply. */
export function unfilledPause(field: BrowserField, reason: string, runId?: string): { decision: FillDecision; pause: PauseRecord } {
  // A covering dialog is never clicked through (Track 39): the candidate is told to look at it first, and where the capture is.
  const question = (reason === COVERING_DIALOG_REASON
    ? `The agent could not fill "${field.label}": ${reason}, and the agent does not click through or close such a dialog. Open the application in your browser to see what the dialog asks${runId ? ` (pnpm run:evidence --run ${runId.slice(0, 8)} shows what the agent saw)` : ""}, then answer it here, or fill it in the browser.`
    : `The agent could not fill "${field.label}": ${reason}. Answer it here, or fill it in the browser.`).slice(0, 500);
  return {
    decision: {
      fieldId: field.id,
      action: "pause",
      value: null,
      basis: null,
      reason: question,
      pause: { question, key: null, scope: null, safeguard: false }
    },
    pause: {
      fieldId: field.id,
      label: field.label,
      question,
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
    }
  };
}

/** The safeguard pause's field id when approved answers are no longer on the form at the submit click. */
export const FORM_CHANGED_FIELD = "form-changed";

/** Decisions that put a value on the page. */
const VALUE_ACTIONS: ReadonlySet<FillDecision["action"]> = new Set(["fill", "choose", "check", "upload"]);

/**
 * Field ids of decisions that put a value on the page but whose field the form does not show. Before the submit
 * click such a decision would be skipped silently (Track 25: Ashby renamed a single-choice question on every load).
 * A decision that carries its field's identity (Track 146) also counts as absent when its id is on the form but now
 * names another question, so a renumbered form never receives an answer in the wrong field.
 */
export function absentDecisionFields(form: RecognizedForm, decisions: FillDecision[]): string[] {
  const identities = fieldIdentities(form);
  return decisions.filter((decision) => {
    if (!VALUE_ACTIONS.has(decision.action)) return false;
    const shown = identities.get(decision.fieldId);
    if (!shown) return true;
    // (Track 146) The id is still on the form but names another question (a renumbered form): the answer is not there.
    return decision.field !== undefined && !sameFieldIdentity(decision.field, shown);
  }).map((decision) => decision.fieldId);
}

/** The safeguard pause that holds a run whose approved answers are no longer on the form; nothing is clicked. */
export function formChangedPause(count: number): { decision: FillDecision; pause: PauseRecord } {
  const question = `${count} answer(s) the approval covered are no longer on the application form, so nothing was clicked. Check the application in your browser, or cancel this run and start it again.`.slice(0, 500);
  return {
    decision: { fieldId: FORM_CHANGED_FIELD, action: "pause", value: null, basis: null, reason: question, pause: { question, key: null, scope: null, safeguard: true } },
    pause: {
      fieldId: FORM_CHANGED_FIELD, label: "Application form", question, suggestedKey: null, suggestedScope: null,
      safeguard: true, sensitive: false, upload: false, status: "open", answer: null, draft: null
    }
  };
}

/**
 * (Track 171) Logged by continueBrowserRun when a continue re-checks a run's form-changed hold and clears it: the run's
 * records matched this load one to one and every approved answer is on the form again.
 */
export const FORM_CHANGED_CLEARED_NOTE = "Form-changed hold cleared: every answer the earlier submit approval covered is on the application form again under this load's field ids, so the run is back at the submit step.";

/**
 * (Track 171) Logged by continueBrowserRun when a continue re-checks a run's form-changed hold and keeps it; a later
 * pass does not continue the run again (formChangedRecheckBlocker), and the Track 144 reopen applies.
 */
export const FORM_CHANGED_KEPT_NOTE = "Form-changed hold kept: the run's approved answers still do not match the application form on this load, so it stays held; start it again with pnpm pipeline:retry --reopen-unsubmitted.";

/** Option text compared as the page shows it: invisible characters dropped, spaces collapsed, case ignored. */
function choiceText(value: string | null | undefined): string {
  return readableText(value).replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");
}

/**
 * (Track 103) Whether a bare ARIA list's box, showing `shown`, has kept `option`: the same text; a "…"-clipped option
 * by its prefix; a bare dialing code ("+1") for the option naming it at either end ("United States (+1)",
 * "United States +1", or Oracle's "+1 (United States)": Oracle Candidate Experience's phone picker labels its options
 * "+<code> (<territory>)" and shows only "+<code>" once chosen, public CE bundle 2607.26 `cx-phone-form-element`);
 * otherwise the first comma-separated piece of an option with two or more pieces (Oracle's geography lists show only
 * "Example" for "Example, CA" and "95999" for "95999, Fixtureville, Example, CA"). An empty box never shows an option.
 */
export function bareListShowsOption(shown: string | null | undefined, option: string): boolean {
  const current = choiceText(shown);
  const wanted = choiceText(option);
  if (!current) return false;
  if (current === wanted) return true;
  if (wanted.endsWith("…") && current.startsWith(wanted.slice(0, -1).trimEnd())) return true;
  if (/^\+\d{1,4}$/.test(current)) {
    return wanted.endsWith(` ${current}`) || wanted.endsWith(`(${current})`) || wanted.startsWith(`${current} (`);
  }
  const pieces = wanted.split(",");
  return pieces.length >= 2 && current === pieces[0]!.trim();
}

/**
 * Read-back before the submit click: every `choose` on a radio question (native radios, Ashby's single-choice
 * questions and Yes/No pairs) must show its option as chosen, read without opening any list
 * (`BrowserPage.readFields`). A field gone from the page, a different or no option shown, or a read that fails
 * counts as not taken. Lists, check boxes, and type-aheads are not read back. A page without `readFields` reads
 * nothing back. Never reports a value, only the field and a plain reason.
 */
export async function choicesNotTaken(page: BrowserPage, form: RecognizedForm, decisions: FillDecision[]): Promise<UnfilledField[]> {
  if (!page.readFields) return [];
  const planned = new Map(form.fields.map((field) => [field.id, field]));
  const choices = decisions.filter((decision) => decision.action === "choose" && decision.value !== null && planned.get(decision.fieldId)?.kind === "radio");
  if (choices.length === 0) return [];
  let shown: Map<string, BrowserField> | null;
  try {
    shown = new Map((await page.readFields()).map((field) => [field.id, field]));
  } catch {
    shown = null;
  }
  const notTaken: UnfilledField[] = [];
  for (const decision of choices) {
    if (!shown) {
      notTaken.push({ fieldId: decision.fieldId, reason: "the agent could not read the choice back" });
      continue;
    }
    const field = shown.get(decision.fieldId);
    if (!field) {
      notTaken.push({ fieldId: decision.fieldId, reason: "it is no longer on the page" });
      continue;
    }
    const wanted = choiceText(decision.value);
    const current = choiceText(field.currentValue);
    // Recognition clips a long option with "…"; the shown value is compared by that prefix.
    const same = current === wanted || (wanted.endsWith("…") && current.startsWith(wanted.slice(0, -1).trimEnd()));
    if (!same) notTaken.push({ fieldId: decision.fieldId, reason: "the page did not take the choice" });
  }
  return notTaken;
}

/**
 * The evidence of a modal dialog over the form (Track 39): the page's visible
 * text, query-stripped URL, and alert text (capturePostSubmitEvidence) plus
 * each covering dialog's text, role, aria attributes, and button labels, read
 * without clicking anything. Never throws; a piece the page cannot give is
 * left empty.
 */
export async function captureCoveringDialogEvidence(page: BrowserPage, fieldLabel: string): Promise<PostSubmitEvidence> {
  let coveringDialogs: CoveringDialog[] = [];
  try {
    coveringDialogs = page.coveringDialogs ? await page.coveringDialogs() : [];
  } catch {
    coveringDialogs = [];
  }
  const evidence = await capturePostSubmitEvidence(page, "covering-dialog", {
    invalidFields: [],
    ashbyNetwork: null,
    ashbyDiagnostics: null,
    detail: `A dialog covered the form when the agent filled "${fieldLabel}"; the agent left it open and clicked nothing in it.`.slice(0, 500)
  });
  return { ...evidence, coveringDialogs };
}

export type ApplyDecisionsOptions = {
  /**
   * Called once per call, the first time a field is left unfilled with
   * COVERING_DIALOG_REASON, with the page's evidence while the dialog is
   * still up (Track 39). Awaited; an error it throws is ignored.
   */
  onCoveringDialog?: (evidence: PostSubmitEvidence) => Promise<void>;
  /**
   * Track 40: the candidate's standing settings. A modal dialog over the form that
   * standingDialogDecision accepts is agreed to with its one agree button, right after
   * an upload (up to 1 s for it to appear) or when it leaves a field unfilled with
   * COVERING_DIALOG_REASON (the field is then tried once more). onAccepted gets every
   * click; onLeft gets, once per call, why a covering dialog was left. Errors they throw are ignored.
   */
  standingDialogs?: {
    settings: StandingConsentSettings;
    onAccepted: (acceptance: StandingDialogAcceptance) => Promise<void> | void;
    onLeft?: (left: { label: string; reason: StandingDialogLeaveReason }) => Promise<void> | void;
  };
};

/** How long applyDecisions looks for a consent dialog after an upload (Track 40). */
const STANDING_DIALOG_UPLOAD_WAIT_MS = 1_000;
/** The most agree buttons applyDecisions clicks in one call (Track 40). */
const MAX_STANDING_DIALOG_CLICKS = 3;

/**
 * Applies the planned decisions. A page action that fails (a timeout, a
 * type-ahead with no matching suggestion, a choice that is not a text box)
 * is reported in `unfilled` instead of stopping the run; callers turn each
 * into a pause. An upload with no resolved file is a broken invariant and
 * still throws. The first field a covering dialog leaves unfilled hands its
 * evidence to `options.onCoveringDialog`. Under `options.standingDialogs`, a
 * dialog the candidate's standing settings accept is agreed to after an upload
 * or on a covered field, which is then tried once more (Track 40).
 */
export async function applyDecisions(
  page: BrowserPage,
  form: RecognizedForm,
  decisions: FillDecision[],
  uploadPathFor?: (decision: FillDecision) => string | null,
  options: ApplyDecisionsOptions = {}
): Promise<{ applied: number; skipped: number; unfilled: UnfilledField[] }> {
  const fields = new Map(form.fields.map((field) => [field.id, field]));
  let applied = 0;
  let skipped = 0;
  const unfilled: UnfilledField[] = [];
  let dialogReported = false;
  let standingClicks = 0;
  let leftReported = false;
  // Track 40: agrees to a covering dialog the standing settings accept; true once it hid after the click.
  const tryStandingDialog = async (waitMs: number, reportLeft: boolean): Promise<boolean> => {
    const standing = options.standingDialogs;
    if (!standing || (!standing.settings.acceptDataConsent && !standing.settings.signAttestations)) return false;
    if (!page.standingDialogs || !page.clickDialogButton || standingClicks >= MAX_STANDING_DIALOG_CLICKS) return false;
    try {
      const deadline = Date.now() + waitMs;
      let candidates = await page.standingDialogs();
      while (candidates.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        candidates = await page.standingDialogs();
      }
      if (candidates.length === 0) return false;
      // A CAPTCHA on the page is never clicked through.
      if (page.visibleChallenge && (await page.visibleChallenge())) return false;
      const choice = standingDialogDecision(candidates, standing.settings);
      if (choice.verdict === "leave") {
        if (reportLeft && standing.onLeft && !leftReported && choice.reason !== "settings-off" && choice.reason !== "no-dialog") {
          leftReported = true;
          try {
            await standing.onLeft({ label: candidates[0]?.label ?? "", reason: choice.reason });
          } catch {
            // The timeline entry never changes the fill's outcome.
          }
        }
        return false;
      }
      standingClicks += 1;
      const outcome = await page.clickDialogButton(choice.tag, choice.button).catch(() => "failed" as const);
      if (outcome === "failed") return false;
      try {
        await standing.onAccepted({
          label: choice.label,
          text: choice.text,
          statements: choice.statements,
          button: choice.button,
          setting: choice.setting,
          groups: choice.groups,
          outcome: outcome === "hidden" ? "accepted" : "still-shown"
        });
      } catch {
        // The timeline entry never changes the fill's outcome.
      }
      return outcome === "hidden";
    } catch {
      return false;
    }
  };
  const attempt = async (field: BrowserField, action: () => Promise<void>): Promise<boolean> => {
    try {
      await action();
      applied += 1;
      return true;
    } catch (error) {
      let reason = unfilledReason(error);
      if (reason === COVERING_DIALOG_REASON && (await tryStandingDialog(0, true))) {
        // The dialog was agreed to: the field is tried once more.
        try {
          await action();
          applied += 1;
          return true;
        } catch (retryError) {
          reason = unfilledReason(retryError);
        }
      }
      unfilled.push({ fieldId: field.id, reason });
      if (reason === COVERING_DIALOG_REASON && !dialogReported && options.onCoveringDialog) {
        dialogReported = true;
        try {
          await options.onCoveringDialog(await captureCoveringDialogEvidence(page, field.label));
        } catch {
          // The capture never changes the fill's outcome.
        }
      }
      return false;
    }
  };
  for (const decision of decisions) {
    const field = fields.get(decision.fieldId);
    if (!field) {
      skipped += 1;
      continue;
    }
    switch (decision.action) {
      case "fill": {
        const value = decision.value;
        if (value === null) throw new Error(`Fill decision for ${field.id} carries no value.`);
        await attempt(field, () => page.fillField(field, value));
        break;
      }
      case "choose": {
        const value = decision.value;
        if (value === null) throw new Error(`Choose decision for ${field.id} carries no value.`);
        // (Track 111) A multi-select choose leaves exactly its `values` chosen.
        const values = decision.values;
        if (values?.length) {
          const chooseOptions = page.chooseOptions?.bind(page);
          if (!chooseOptions) {
            unfilled.push({ fieldId: field.id, reason: "this page cannot choose several options" });
            break;
          }
          await attempt(field, () => chooseOptions(field, values));
          break;
        }
        await attempt(field, () => page.chooseOption(field, value));
        break;
      }
      case "check":
        await attempt(field, () => page.setChecked(field, true));
        break;
      case "upload": {
        const path = uploadPathFor?.(decision) ?? null;
        if (!path) throw new Error(`Upload decision for ${field.id} has no resolved file.`);
        // A consent dialog the upload opens is agreed to before the next field when the standing settings accept it.
        if (await attempt(field, () => page.uploadFile(field, path))) await tryStandingDialog(STANDING_DIALOG_UPLOAD_WAIT_MS, false);
        break;
      }
      case "keep":
      case "pause":
      case "skip":
      // History rows are removed by the Workday history filler, never here.
      case "remove":
        skipped += 1;
        break;
    }
  }
  return { applied, skipped, unfilled };
}

/** Track 113: how long the submit waits for the site's answer, at least, after the candidate's turn (a solved CAPTCHA sends the form only then). */
export const AFTER_CANDIDATE_TURN_MS = 120_000;

/**
 * Track 116: how long the page is watched after the candidate solved a CAPTCHA shown after the submit click, before the
 * agent's one further Submit click: a site that sends the form from the CAPTCHA's own callback has moved on by then.
 */
export const RESUBMIT_SETTLE_MS = 5_000;

/** Track 116: who clicks Submit after the candidate's solve: the agent once (`agent`), or the candidate in the picture, with why. */
export type CandidateResubmitState = { by: "agent" } | { by: "candidate"; label: string | null; reason: string };

/**
 * Track 116: the one Submit click the agent may make after the candidate solved a CAPTCHA shown after its submit click.
 * Passed only under the auto-submit policy's approval; `fieldIds` are the run's filled fields, which must all still be on
 * the form.
 */
export type ResubmitAfterSolve = { fieldIds: string[]; settleMs?: number };

function withoutHash(url: string): string {
  const index = url.indexOf("#");
  return index < 0 ? url : url.slice(0, index);
}

/**
 * Track 116: why the agent may not click Submit once more after the candidate's solve, or null when it may: the
 * policy's approval, no click since the first one (the agent's or, in the picture, the candidate's), the same address,
 * the CAPTCHA's token in the form, no confirmation, no invalid field or error text, the submit control and every filled
 * field still shown, and no submit request in Ashby's record. Reads the page only; clicks nothing.
 */
async function resubmitHoldReason(page: BrowserPage, input: {
  option: ResubmitAfterSolve | null | undefined; resubmitted: boolean; clicks: number; turnsAtSolve: number; beforeUrl: string;
  before: string; successBefore: string; invalidBefore: InvalidField[]; ashby: boolean;
}): Promise<string | null> {
  if (!input.option) return "the agent clicks Submit again only under the auto-submit policy's approval on a one-page form";
  if (input.resubmitted) return "the agent already clicked Submit once more after a CAPTCHA, and never does it twice";
  if (input.clicks !== 1) return "Submit was already clicked more than once";
  if ((page.candidateTurns?.() ?? 0) !== input.turnsAtSolve) return "you clicked in the page after the CAPTCHA";
  if (withoutHash(page.url()) !== withoutHash(input.beforeUrl)) return "the page moved on after the CAPTCHA";
  if (!page.captchaTokenPresent || !(await page.captchaTokenPresent().catch(() => false))) return "the form holds no CAPTCHA token";
  const body = await page.bodyText().catch(() => "");
  if (readNewConfirmation(input.before, body)) return "the page shows a confirmation";
  if (!input.successBefore && page.successText && (await page.successText().catch(() => "")).trim()) return "the page shows a confirmation";
  const known = new Set(input.invalidBefore.map(invalidFieldKey));
  const invalid = page.invalidFields ? await page.invalidFields().catch((): InvalidField[] => []) : [];
  if (invalid.some((field) => !known.has(invalidFieldKey(field)))) return "the site marks fields invalid";
  if (page.alertText && (await page.alertText().catch(() => "")).trim()) return "the site shows an error";
  if (!page.submitControlShown || !(await page.submitControlShown().catch(() => false))) return "the form's submit button is not shown";
  if (input.option.fieldIds.length === 0 || !page.readFields) return "the run's filled fields cannot be read back";
  const shown = new Set((await page.readFields().catch(() => [])).map((field) => field.id));
  if (!input.option.fieldIds.every((id) => shown.has(id))) return "the run's filled fields are not all on the page";
  if (input.ashby) {
    const network = page.ashbySubmitNetwork ? await page.ashbySubmitNetwork(0).catch(() => null) : null;
    if (ashbySubmitSentAfter(network, 1)) return "the site's record shows a submit request after the click";
  }
  return null;
}

/**
 * Terminal submission. Callers must hold a recorded human approval; the
 * function itself refuses safeguard-tainted pages by checking the page for a
 * confirmation rather than assuming the click worked. Outcomes, read
 * deterministically from the page (submission-outcome.ts):
 *
 * - (a) confirmed: a confirmation phrase that is new after the click, the
 *   site's own success container (Ashby's) appearing after the click, or a
 *   new Greenhouse `/confirmation` / `?confirmation` or Lever `/thanks` URL.
 *   Resolves with the confirmation text.
 * - (b) field errors: at the deadline the site marks fields invalid that were
 *   not invalid before the click and still shows the submit control, so
 *   nothing was sent: `SubmissionNeedsInput` (a hold) with the fields.
 * - (c) refused or challenged: a CAPTCHA appearing after the click
 *   (`SubmissionChallenged`, thrown at once) or a visible error at the
 *   deadline (`SubmissionRefused`). Both are holds.
 * - (d) unknown: nothing recognized; fails closed (`SubmissionUnconfirmed`).
 * - (e) verification code requested: security-code inputs that were not
 *   there before the click appear with text about a code sent by email
 *   (Greenhouse's step). The `securityCode` lookup reads the emailed code;
 *   exactly one is typed in, the step's own submit is clicked, and the
 *   confirmation wait starts again. No code (none, several, no mailbox, an
 *   unreadable one, a field that does not take it, a non-Greenhouse page)
 *   holds the run (`SubmissionCodeNotFound`, nothing sent); a step still
 *   shown after entry fails closed. The code is never logged or put in an
 *   error, and every text returned or kept after it was typed is scrubbed.
 * - Ashby (ats/ashby-submit.ts): the agent waits for Ashby's answer saves
 *   before the click, and clicks again (at most 3 clicks) only after Ashby's
 *   "We're updating your application" notice, which means that click sent
 *   nothing, has gone. Ashby's spam-check failure is held as challenged and
 *   any other failure container as refused (never clicked again); a closed
 *   dialog never counts as a confirmation there. Ashby's network record
 *   (ats/ashby-network.ts) is watched from before the first click: its
 *   server's FormSubmitSuccess confirms, a FormRender naming fields pauses
 *   them (approval withdrawn), a `RECAPTCHA_SCORE_BELOW_THRESHOLD` error is
 *   held as challenged, and the block message is refused; once a submit
 *   request went out after a click, the agent never clicks again. When the
 *   read-only diagnostics (ats/ashby-diagnostics.ts) prove the click reached
 *   Ashby's own submit button and Ashby sent no submit request, the run is
 *   held as a site safeguard (`SubmissionChallenged`), never retried.
 * - Track 116: a CAPTCHA after the click that the candidate solved in the
 *   dashboard (candidate-handoff.ts) is followed by at most one more agent
 *   click, only with `resubmitAfterSolve` (the auto-submit policy's
 *   approval) and only when, RESUBMIT_SETTLE_MS after the solve, the page
 *   still shows the same form unsent (resubmitHoldReason); otherwise the
 *   dashboard asks the candidate to click Submit in the picture.
 *
 * Every error after the click carries the page's evidence; the agent writes it
 * to the run's local folder.
 */
export async function submitAndConfirm(
  page: BrowserPage,
  options: {
    timeoutMs?: number; pollMs?: number; securityCode?: SecurityCodeLookup | null; atsKind?: AtsKind | null;
    /** Tests only (Track 113): the least wait after the candidate's turn (default AFTER_CANDIDATE_TURN_MS). */
    afterCandidateTurnMs?: number;
    /** Track 116: the auto-submit policy's one Submit click after the candidate's solve; without it the candidate clicks. */
    resubmitAfterSolve?: ResubmitAfterSolve | null;
  } = {}
): Promise<string> {
  const ashby = isAshbyApplication(page.url(), options.atsKind);
  // Ashby's submit is judged by its server's answer too: record its GraphQL calls from before the first click.
  if (ashby && page.watchAshbyNetwork) await page.watchAshbyNetwork().catch(() => undefined);
  // Ashby refuses a submit click while an answer is still saving: let its saves finish first.
  if (ashby && page.settleAshbySaves) await page.settleAshbySaves(ASHBY_SAVE_SETTLE_MS);
  const before = await page.bodyText();
  const beforeUrl = page.url();
  const successBefore = page.successText ? (await page.successText()).trim() : "";
  const invalidBefore = page.invalidFields ? await page.invalidFields().catch((): InvalidField[] => []) : [];
  const codeInputsBefore = page.securityCodeInputs ? await page.securityCodeInputs().catch(() => 0) : 0;
  const dialogOpenBefore = page.applicationDialogOpen ? await page.applicationDialogOpen().catch(() => false) : false;
  // Ashby's form is inline; its only dialogs are the type-ahead list and the cookie banner, so on Ashby a
  // closed dialog is never a confirmation (its success container is).
  const targetAts = isDoverOrAshby(beforeUrl, options.atsKind) && !ashby;
  const clickedAt = new Date();
  await page.clickSubmit();
  let clicks = 1;
  // A submission is a network round trip: keep the page open and watch for a
  // new confirmation instead of reading once and closing mid-request.
  const timeoutMs = options.timeoutMs ?? 30_000;
  let deadline = Date.now() + timeoutMs;
  // The emailed security code once it was typed in; held in memory only and
  // scrubbed from every text this function returns or keeps.
  let secret: string | null = null;
  const scrubbed = (evidence: PostSubmitEvidence): PostSubmitEvidence => (secret === null ? evidence : withoutSecret(evidence, secret));
  let turns = page.candidateTurns?.() ?? 0;
  // Track 116: a CAPTCHA after the click that the candidate solved in the dashboard, waiting for the one decision on who clicks Submit next.
  let solved = page.candidateSolvedAfterClick?.() ?? 0;
  let pendingSolve: { at: number; turns: number } | null = null;
  let resubmitted = false;
  try {
    for (;;) {
      // A read during a navigation never ends the wait.
      const body = await page.bodyText().catch(() => "");
      const urlConfirmed = readNewConfirmationUrl(beforeUrl, page.url());
      if (urlConfirmed) return scrubSecret(body.trim() || `Confirmation page: ${urlConfirmed}`, secret).slice(0, 2_000);
      if (readNewConfirmation(before, body)) return scrubSecret(body, secret).slice(0, 2_000);
      if (!successBefore && page.successText) {
        const success = (await page.successText().catch(() => "")).trim();
        if (success) return scrubSecret(success, secret).slice(0, 2_000);
      }
      // A challenge after the click is never solved: the run is held for the candidate.
      const challenge = page.visibleChallenge ? await page.visibleChallenge() : null;
      if (challenge) {
        throw new SubmissionChallenged(
          `After the submit click the site showed ${challenge.detail}. The agent never solves CAPTCHAs or site checks, so this is the only step left for you: check this application in your own browser and finish it there. The run is not marked submitted.`,
          scrubbed(await capturePostSubmitEvidence(page, "challenged", { bodyText: body, challenge: challenge.detail }))
        );
      }
      // Track 113: the candidate's turn (a CAPTCHA they cleared in the dashboard, or their click after it) restarts the wait: a solved CAPTCHA sends the form only then.
      const nowTurns = page.candidateTurns?.() ?? 0;
      if (nowTurns !== turns) {
        turns = nowTurns;
        deadline = Date.now() + Math.max(timeoutMs, options.afterCandidateTurnMs ?? AFTER_CANDIDATE_TURN_MS);
      }
      // Track 116: after the candidate's solve the agent clicks Submit once more, only when nothing shows the form was sent
      // (resubmitHoldReason) and only after the site had time to send it itself; otherwise the tab asks the candidate to click.
      const nowSolved = page.candidateSolvedAfterClick?.() ?? 0;
      if (nowSolved !== solved) {
        solved = nowSolved;
        pendingSolve = { at: Date.now(), turns: page.candidateTurns?.() ?? 0 };
      }
      const settleMs = options.resubmitAfterSolve ? options.resubmitAfterSolve.settleMs ?? RESUBMIT_SETTLE_MS : 0;
      if (pendingSolve && Date.now() - pendingSolve.at >= settleMs) {
        const reason = await resubmitHoldReason(page, {
          option: options.resubmitAfterSolve, resubmitted, clicks, turnsAtSolve: pendingSolve.turns, beforeUrl, before, successBefore,
          invalidBefore, ashby
        });
        pendingSolve = null;
        if (reason === null) {
          page.noteCandidateResubmit?.({ by: "agent" });
          // Counted before the click: a click that throws may still have reached the page. Never a second one.
          resubmitted = true;
          clicks += 1;
          try {
            await page.clickSubmit();
          } catch {
            // No submit control any more: keep reading the outcome until the deadline.
          }
          // The wait never shrinks: it lasts at least timeoutMs after this click.
          deadline = Math.max(deadline, Date.now() + timeoutMs);
          continue;
        }
        const label = page.submitControlLabel ? await page.submitControlLabel().catch(() => null) : null;
        page.noteCandidateResubmit?.({ by: "candidate", label, reason });
      }
      // Ashby's server answer to the submit (ats/ashby-network.ts), read before its page feedback.
      let network: AshbySubmitNetwork | null = null;
      if (ashby && page.ashbySubmitNetwork) {
        network = await page.ashbySubmitNetwork(0).catch(() => null);
        const verdict = ashbyNetworkVerdict(network);
        if (verdict === "recaptcha-rejected") {
          // Ashby's reCAPTCHA Enterprise spam check refused the submit: never worked around, held for the candidate.
          throw new SubmissionChallenged(ASHBY_SPAM_CHECK_MESSAGE, scrubbed(await capturePostSubmitEvidence(page, "challenged", { bodyText: body, challenge: ASHBY_SPAM_CHECK_DETAIL })));
        }
        if (verdict === "accepted") {
          const success = page.successText ? (await page.successText().catch(() => "")).trim() : "";
          return scrubSecret(success || ASHBY_ACCEPTED_CONFIRMATION, secret).slice(0, 2_000);
        }
        if (verdict === "blocked") {
          throw new SubmissionRefused(ASHBY_BLOCKED_MESSAGE, scrubbed(await capturePostSubmitEvidence(page, "refused", { bodyText: body })));
        }
        if (verdict === "form-errors") {
          const invalid = ashbyNetworkInvalidFields(network);
          const evidence = scrubbed(await capturePostSubmitEvidence(page, "field-errors", { bodyText: body, invalidFields: invalid }));
          throw new SubmissionNeedsInput(ashbyFormErrorsMessage(invalid.length), evidence, evidence.invalidFields);
        }
      }
      // Ashby's own submit feedback: its spam check or an error refuses the submission; a click made while an
      // answer was still saving sent nothing, so it is made again once Ashby has finished saving.
      if (ashby && page.ashbySubmitState) {
        const state = await page.ashbySubmitState().catch(() => EMPTY_ASHBY_SUBMIT_STATE);
        const step = nextAshbyStep(state, clicks);
        if (step === "spam-check") {
          throw new SubmissionChallenged(
            ASHBY_SPAM_CHECK_MESSAGE,
            scrubbed(await capturePostSubmitEvidence(page, "challenged", { bodyText: body, challenge: ASHBY_SPAM_CHECK_DETAIL, alertText: state.failureText }))
          );
        }
        if (step === "refused") {
          throw new SubmissionRefused(
            `The site did not accept the submission ("${scrubSecret(state.failureText, secret).slice(0, 200)}"). The run is not marked submitted; check the application on the site before retrying.`,
            scrubbed(await capturePostSubmitEvidence(page, "refused", { bodyText: body, alertText: state.failureText }))
          );
        }
        // Never a second submit: once a submit request went out after the latest click, keep waiting instead.
        if (step === "click-again" && !ashbySubmitSentAfter(network, clicks)) {
          await page.settleAshbySaves?.(ASHBY_RECLICK_SETTLE_MS);
          try {
            await page.clickSubmit();
            clicks += 1;
            deadline = Date.now() + timeoutMs;
          } catch {
            // No submit control any more: keep reading the outcome until the deadline.
          }
          continue;
        }
      }
      // If a modal dialog was open before submit and has now closed without errors, challenge, or refusal:
      if (dialogOpenBefore && page.applicationDialogOpen) {
        const dialogOpenNow = await page.applicationDialogOpen().catch(() => false);
        if (!dialogOpenNow) {
          const invalidAfter = page.invalidFields ? await page.invalidFields().catch((): InvalidField[] => []) : [];
          const submitShown = page.submitControlShown ? await page.submitControlShown().catch(() => false) : false;
          const refusal = page.alertText ? (await page.alertText()).trim() : "";
          const kind = classifyUnconfirmed({ invalidBefore, invalidAfter, submitShown, alertText: refusal });
          if (kind === "field-errors") {
            const evidence = scrubbed(await capturePostSubmitEvidence(page, kind, { invalidFields: invalidAfter, alertText: refusal }));
            throw new SubmissionNeedsInput(
              `After the submit click the site marked ${invalidAfter.length} field(s) invalid, so nothing was sent. The run waits for your answers with the approval withdrawn; it is not marked submitted.`,
              evidence,
              evidence.invalidFields
            );
          }
          if (kind === "refused") {
            const evidence = scrubbed(await capturePostSubmitEvidence(page, kind, { invalidFields: invalidAfter, alertText: refusal }));
            throw new SubmissionRefused(`The site did not accept the submission ("${scrubSecret(refusal, secret).slice(0, 200)}"). The run is not marked submitted; check the application on the site before retrying.`, evidence);
          }
          if (targetAts) {
            const success = page.successText ? (await page.successText().catch(() => "")).trim() : "";
            const text = success || readNewConfirmation(before, body) || (urlConfirmed ? body.trim() || `Confirmation page: ${urlConfirmed}` : null);
            return scrubSecret(text || "Application submitted (application dialog closed)", secret).slice(0, 2_000);
          }
        }
      }
      // The site's emailed security-code step: the code comes from the candidate's mailbox, else the run is held.
      if (secret === null && page.securityCodeInputs) {
        const codeInputsAfter = await page.securityCodeInputs().catch(() => 0);
        if (isSecurityCodeStep({ codeInputsBefore, codeInputsAfter, bodyText: body })) {
          const found: SecurityCodeLookupResult = options.securityCode
            ? await options.securityCode({ url: stripUrlQuery(page.url()), clickedAt }).catch((): SecurityCodeLookupResult => ({ kind: "unavailable" }))
            : { kind: "no-mailbox" };
          if (found.kind !== "found") {
            throw new SubmissionCodeNotFound(securityCodeHoldMessage(found.kind), await capturePostSubmitEvidence(page, "verification-code", { bodyText: body }));
          }
          if (!page.submitSecurityCode) {
            throw new SubmissionCodeNotFound(securityCodeHoldMessage("not-entered"), await capturePostSubmitEvidence(page, "verification-code", { bodyText: body }));
          }
          try {
            await page.submitSecurityCode(found.code);
          } catch (error) {
            if (error instanceof SecurityCodeNotEntered) {
              throw new SubmissionCodeNotFound(
                securityCodeHoldMessage("not-entered"),
                withoutSecret(await capturePostSubmitEvidence(page, "verification-code"), found.code)
              );
            }
            // Any other error: the step's submit may have been clicked; keep waiting like any submit.
          }
          secret = found.code;
          deadline = Date.now() + timeoutMs;
          continue;
        }
      }
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 500));
    }
    // The code was typed in but the step is still shown: fail closed, never call it submitted.
    if (secret !== null && page.securityCodeInputs) {
      const stillInputs = await page.securityCodeInputs().catch(() => 0);
      const stillBody = stillInputs > 0 ? await page.bodyText().catch(() => "") : "";
      if (isSecurityCodeStep({ codeInputsBefore: 0, codeInputsAfter: stillInputs, bodyText: stillBody })) {
        throw new SubmissionUnconfirmed(SECURITY_CODE_STILL_ASKED, withoutSecret(await capturePostSubmitEvidence(page, "verification-code"), secret));
      }
    }
    const invalidAfter = page.invalidFields ? await page.invalidFields().catch((): InvalidField[] => []) : [];
    const submitShown = page.submitControlShown ? await page.submitControlShown().catch(() => false) : false;
    const refusal = page.alertText ? (await page.alertText()).trim() : "";
    const kind = classifyUnconfirmed({ invalidBefore, invalidAfter, submitShown, alertText: refusal });
    const ashbyBusy = ashby && page.ashbySubmitState ? (await page.ashbySubmitState().catch(() => EMPTY_ASHBY_SUBMIT_STATE)).busySeen : false;
    // Ashby's click reached its Submit Application button and Ashby sent nothing (Track 27): held as a site safeguard.
    if (ashby && kind === "unknown" && !ashbyBusy && page.ashbySubmitDiagnostics) {
      const network = page.ashbySubmitNetwork ? await page.ashbySubmitNetwork().catch(() => null) : null;
      const diagnostics = await page.ashbySubmitDiagnostics().catch(() => null);
      if (ashbyClickSentNothing(network, diagnostics)) {
        throw new SubmissionChallenged(
          ashbyNotSentMessage(stripUrlQuery(page.url())),
          scrubbed(await capturePostSubmitEvidence(page, "challenged", {
            invalidFields: invalidAfter,
            alertText: refusal,
            challenge: ASHBY_NOT_SENT_DETAIL,
            ashbyNetwork: network,
            ashbyDiagnostics: diagnostics
          }))
        );
      }
    }
    const evidence = scrubbed(await capturePostSubmitEvidence(page, kind, {
      invalidFields: invalidAfter,
      alertText: refusal,
      ...(kind === "unknown" && ashbyBusy ? { detail: ASHBY_BUSY_DETAIL } : {})
    }));
    if (kind === "field-errors") {
      // No page text or field labels here: this message reaches the pipeline's notices.
      throw new SubmissionNeedsInput(
        `After the submit click the site marked ${invalidAfter.length} field(s) invalid, so nothing was sent. The run waits for your answers with the approval withdrawn; it is not marked submitted.`,
        evidence,
        evidence.invalidFields
      );
    }
    if (kind === "refused") {
      throw new SubmissionRefused(`The site did not accept the submission ("${scrubSecret(refusal, secret).slice(0, 200)}"). The run is not marked submitted; check the application on the site before retrying.`, evidence);
    }
    if (kind === "unknown" && ashbyBusy) throw new SubmissionUnconfirmed(ashbyBusyMessage(clicks), evidence);
    const dialogClosed = page.applicationDialogOpen ? (dialogOpenBefore && !(await page.applicationDialogOpen().catch(() => true))) : false;
    if (dialogClosed && targetAts && kind === "unknown") {
      const success = page.successText ? (await page.successText().catch(() => "")).trim() : "";
      return scrubSecret(success || "Application submitted (application dialog closed)", secret).slice(0, 2_000);
    }
    throw new SubmissionUnconfirmed(dialogClosed
      ? "The submit button was clicked and the application dialog closed, but no confirmation text was recognized. Check the application on the site before retrying; the run is not marked submitted."
      : "The submit button was clicked but no new confirmation appeared. Check the application on the site before retrying; the run is not marked submitted.", evidence);
  } catch (error) {
    // Once the code was typed, nothing leaves without scrubbed evidence: an
    // error that carries none is replaced, so no caller captures the page raw.
    if (secret !== null && postSubmitEvidenceOf(error) === null) {
      throw new SubmissionUnconfirmed(
        "The submit button was clicked but no new confirmation appeared. Check the application on the site before retrying; the run is not marked submitted.",
        withoutSecret(await capturePostSubmitEvidence(page, "unknown"), secret)
      );
    }
    throw error;
  }
}

/**
 * esbuild's keepNames (used by tsx, and so by `pnpm pipeline:run`) wraps
 * functions in an `__name(fn, "name")` helper. Functions passed to evaluate()
 * run inside the page, where that helper does not exist, so the page gets a
 * no-op stand-in. It is a string, which no compiler rewrites.
 */
const NAME_SHIM = "globalThis.__name = globalThis.__name || ((target) => target);";
/** How long followApplyEntry looks again for an Apply entry drawn after the load event. */
const APPLY_ENTRY_WAIT_MS = 8_000;
const shimmedPages = new WeakSet<Page>();

export async function ensureNameShim(page: Page): Promise<void> {
  if (!shimmedPages.has(page)) {
    shimmedPages.add(page);
    await page.addInitScript({ content: NAME_SHIM }); // every later navigation
  }
  await page.evaluate(NAME_SHIM); // the document already loaded
}

/** Playwright adapter: translates the minimal surface onto a real Page. */
export function createPlaywrightPage(page: Page): BrowserPage {
  // Once a Quick apply dialog is open, every read, fill, and submit stays inside it.
  let scope: Locator | null = null;
  // Track 115: once scopeToContentFrame found iCIMS's same-host content frame, every read, fill, and submit stays inside it.
  let frameScope: Locator | null = null;
  let contentFrameRef: Frame | null = null;
  const root = () => scope ?? frameScope ?? page.locator("body");
  const within = () => scope ?? frameScope ?? page;
  // Track 115 (round 2): a site's own submit pick (iCIMS), set only by that site's walk; every other site keeps findSubmitIndex.
  let submitMark: SubmitMark | null = null;
  const contentFrame = (): Frame | null => (contentFrameRef && !contentFrameRef.isDetached() ? contentFrameRef : null);
  const ensureScopeShim = async (): Promise<void> => {
    await ensureNameShim(page);
    const frame = contentFrame();
    if (frame) await frame.evaluate(NAME_SHIM).catch(() => undefined);
  };
  /** The control the site's own pick tagged, read fresh before each use; null when it tagged none. */
  const markedSubmit = async (mark: SubmitMark): Promise<Locator | null> => {
    await ensureScopeShim();
    await root().evaluate(mark.pick);
    const target = root().locator(mark.selector).first();
    return (await target.count()) > 0 ? target : null;
  };
  // Ashby's network record, once watchAshbyNetwork started it (ats/ashby-network.ts).
  let ashbyNetwork: AshbyNetworkRecorder | null = null;
  // Ashby's read-only submit diagnostics, started with the network record (ats/ashby-diagnostics.ts).
  let ashbyDiagnostics: AshbyDiagnosticsRecorder | null = null;
  // The page drew a tagged control again (Ashby redraws its form after a resume upload; Track 71, run traces <run id>,
  // <run id>, <run id>): the new element has no tag, and Ashby's label[for] names no element, so the label lookup would
  // wait out its timeout. The controls are collected again; the one field with the same label, when it is a tagged
  // control, is the redrawn element. Two fields with that label, or an untagged one, find nothing here.
  const redrawnTagged = async (field: BrowserField): Promise<Locator | null> => {
    try {
      await ensureScopeShim();
      const same = recognizeFields(await root().evaluate(collectControlsIn)).filter((candidate) => candidate.label === field.label);
      if (same.length !== 1 || !TAGGED_CONTROL.test(same[0]!.id)) return null;
      const located = within().locator(`[data-ia-control="${cssValue(same[0]!.id)}"]`);
      return (await located.count()) === 1 ? located : null;
    } catch {
      return null;
    }
  };
  // The field's own element by id, so two fields with one label ("Attach")
  // never hit the same control; the label is the fallback.
  const locateField = async (field: BrowserField): Promise<Locator> => {
    const byId = within().locator(idSelector(field.id));
    if ((await byId.count().catch(() => 0)) === 1) return byId;
    // (Track 211) Two elements with one id (Pinpoint gives its react-select input and its hidden list copy the same id): the one shown form control.
    const shownById = byId.filter({ visible: true }).and(within().locator('input, select, textarea, [role="combobox"], [role="radiogroup"]'));
    if ((await shownById.count().catch(() => 0)) === 1) return shownById;
    // (Track 104) Oracle draws a loading placeholder in place of a dependent address list while it fills it from a chosen row:
    // the field's id is back once the placeholder goes (never the placeholder itself, whose aria-label names the field).
    const placeholder = within().locator(`${ORACLE_GEOGRAPHY_LOADING}[aria-label^="${cssValue(field.label)} "]`);
    if ((await placeholder.count().catch(() => 0)) > 0) {
      await placeholder.first().waitFor({ state: "detached", timeout: 15_000 }).catch(() => undefined);
      if ((await byId.count().catch(() => 0)) === 1) return byId;
    }
    // A control without an id is recognized by its name.
    const byName = within().locator(`[name="${cssValue(field.id)}"]`);
    if ((await byName.count().catch(() => 0)) === 1) return byName;
    // A control with neither (Ashby's location box) carries the tag collectControlsIn gave it.
    const byRef = within().locator(`[data-ia-control="${cssValue(field.id)}"]`);
    if ((await byRef.count().catch(() => 0)) === 1) return byRef;
    if (TAGGED_CONTROL.test(field.id)) {
      const redrawn = await redrawnTagged(field);
      if (redrawn) return redrawn;
    }
    return within().getByLabel(field.label, { exact: false }).first();
  };
  return {
    url: () => page.url(),
    title: () => page.title(),
    collectControls: async () => {
      await ensureScopeShim();
      const controls = await root().evaluate(collectControlsIn);
      // React-select lists draw their options only once opened; opening one saves nothing.
      let opened = 0;
      for (const control of controls) {
        if (control.widget !== "combobox" || !control.id || opened >= 40) continue;
        opened += 1;
        control.options = await readComboboxOptions(page, within(), control.id);
        // A list with no options until something is typed (Greenhouse's "Location (City)") is a type-ahead.
        // So are Greenhouse's School and Discipline lists: they search their catalogs as you type, and
        // the first page shown on opening is never the whole list (the options read are kept).
        if (control.options.length === 0 || /^(?:school|discipline)--\d+$/.test(control.id)) control.widget = "autocomplete";
      }
      // Bare ARIA lists (Eightfold's Octuple Select, Rippling's searchable select) draw their options only while
      // open, like react-select's. Opening one saves nothing; a list that shows no options on opening stays a type-ahead.
      for (const control of controls) {
        if (!control.listbox || opened >= 40) continue;
        const selector = control.id
          ? idSelector(control.id)
          : control.name ? `[name="${cssValue(control.name)}"]` : control.ref ? `[data-ia-control="${cssValue(control.ref)}"]` : null;
        if (!selector) continue;
        opened += 1;
        const options = await readAriaListOptions(page, within().locator(selector).first());
        if (options.length === 0) continue;
        control.tag = "select";
        control.type = undefined;
        control.options = options;
        // (Track 103) An editable Oracle cx-select list showing ARIA_LIST_READ_CAP options on opening (its ZIP Code and City
        // geography lists) shows only its first rows and searches its catalogue by the typed text: a type-ahead whose read
        // options are kept, like Greenhouse's School list. Only Oracle's cx-select: Eightfold's Octuple lists are never typed into.
        // (Track 197) So is an Oracle City or Postal Code geography list (a cx-select-input named city or postalCode, not Oracle
        // Maps' auto-suggest) however many rows it shows: Lazard's tenant showed 357 "<City>, <ST>" and 481 "<ZIP>, <City>, <ST>"
        // rows on opening (run <run id>, 2026-12-07), the start of its catalogue, never the saved place.
        if (control.listbox === "editable" && await within().locator(selector).first().evaluate((element, capped) =>
          element instanceof HTMLInputElement && element.classList.contains("cx-select-input")
          && (capped || (!element.classList.contains("cx-select-input--auto-suggest") && /^(?:city|postalCode)$/.test(element.name))),
        options.length >= ARIA_LIST_READ_CAP).catch(() => false)) {
          control.widget = "autocomplete";
          continue;
        }
        // A list that shows its options on opening is chosen by clicking its option (recognizeFields drops
        // "combobox"; chooseOption routes the role="combobox" control to chooseComboboxOption), readonly or not:
        // Eightfold's Octuple lists filter as you type yet show every option on opening, and a click never
        // types into them (Track 37: typing through the type-ahead path timed out on the live form).
        control.widget = "combobox";
      }
      // Track 210: SmartRecruiters' one-click fields sit in spl-* shadow roots collectControlsIn never enters.
      if (isSmartRecruitersOneClickUrl(page.url())) controls.push(...(await root().evaluate(collectSmartRecruitersControlsIn).catch(() => [] as RawControl[])));
      return controls;
    },
    bodyText: async () => {
      await ensureScopeShim();
      // Track 115: inside iCIMS's content frame the frame's own text is the application's.
      const frame = contentFrame();
      if (frame) return frame.evaluate(() => document.body?.innerText ?? "");
      return page.evaluate(() => document.body?.innerText ?? "");
    },
    fillField: async (field, value) => {
      const control = await locateField(field);
      const read = await control.evaluate((element) => {
        const text = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
        return {
          type: element instanceof HTMLInputElement ? element.type : "",
          readOnly: text ? element.readOnly : false,
          value: text ? element.value : ""
        };
      }, undefined, { timeout: 10_000 });
      // A radio, checkbox, or upload is never typed into.
      if (read.type === "radio" || read.type === "checkbox" || read.type === "file") throw new FieldUnfillable("it is a choice, not a text box");
      // A read-only box (Oracle's Email Address, filled by its email step) is never typed into: it either shows the value already or pauses.
      if (read.readOnly) {
        const same = (text: string) => text.replace(/\s+/g, " ").trim().toLocaleLowerCase("en-US");
        if (same(read.value) === same(value)) return;
        throw new FieldUnfillable("it is read-only and shows another value");
      }
      await control.fill(value, { timeout: 10_000 });
    },
    chooseOption: async (field, option) => {
      // (Track 111) Oracle's multi-select pill list: one option means that option alone.
      if (field.id.startsWith(ORACLE_MULTI_ID_PREFIX)) {
        await chooseOraclePills(page, within(), root(), field, [option]);
        return;
      }
      // (Track 106) Oracle's single-choice pill list: never the generic radio paths below (their last fallback checks the first
      // radio named like the option anywhere on the page).
      if (field.kind === "radio" && field.id.startsWith(ORACLE_CHOICE_ID_PREFIX)) {
        await chooseOraclePill(page, within(), root(), field, option);
        return;
      }
      // (Track 151) A `role="radiogroup"` of `role="radio"` options with no native radio (Rippling's Strong No…Strong Yes,
      // collectControlsIn ariaRadioQuestion): the option is clicked and read back from aria-checked, never the page-wide
      // radio fallback below. Groups with native radios (Rippling's location question) keep the native-radio path.
      if (field.kind === "radio") {
        await ensureScopeShim();
        const tagged = within().locator(`[data-ia-aria-radio-group="${cssValue(field.id)}"]`);
        let ariaGroup: Locator | null = (await tagged.count().catch(() => 0)) === 1 ? tagged : null;
        if (!ariaGroup) {
          const byId = within().locator(idSelector(field.id));
          if ((await byId.count().catch(() => 0)) === 1 && await byId.evaluate((element) => element.getAttribute("role") === "radiogroup"
            && !element.querySelector('input[type="radio"]')).catch(() => false)) ariaGroup = byId;
        }
        if (ariaGroup) {
          await chooseAriaRadio(page, ariaGroup, option);
          return;
        }
      }
      if (field.widget === "autocomplete") {
        await chooseSuggestion(page, await locateField(field), field, option);
        return;
      }
      if (field.kind === "radio" || field.kind === "checkbox") {
        // Radios (and checkboxes outside a group element) sharing a name are one question: the field id is that name.
        const named = field.kind === "radio"
          ? within().locator(`input[type="radio"][name="${cssValue(field.id)}"], input[type="radio"][data-ia-radio-group="${cssValue(field.id)}"]`)
          : within().locator(`input[type="checkbox"][name="${cssValue(field.id)}"]`);
        const byId = field.kind === "checkbox" ? await within().locator(idSelector(field.id)).count().catch(() => 0) : 0;
        // (Track 83) A checkbox group with neither an element id nor a shared name (Ashby's, each box named by its option):
        // found by its tag, else (Ashby redrew the form and dropped every tag) by its label (redrawnTagged), and the one named option checked.
        if (field.kind === "checkbox" && byId === 0 && (await named.count().catch(() => 0)) === 0) {
          const tagged = within().locator(`[data-ia-checkbox-group="${cssValue(field.id)}"]`);
          const groups = (await tagged.count().catch(() => 0)) > 0 ? tagged
            : TAGGED_CONTROL.test(field.id) ? await redrawnTagged(field) : null;
          if (groups && (await groups.count().catch(() => 0)) === 1) {
            await checkGroupOption(page, groups, option);
            return;
          }
        }
        if (byId === 0 && (await named.count().catch(() => 0)) > 0) {
          if (field.kind === "radio") {
            // Match the label read from this group, including when ARIA gives it a different name.
            const target = named.and(within().locator(`[data-ia-radio-option="${cssValue(option)}"]`));
            const count = await target.count();
            if (count === 0) throw new FieldUnfillable("the option was not found");
            if (count > 1) throw new FieldUnfillable("more than one option matched");
            // Ashby's single-choice question: React draws the choice from its own state (the option's `data-checked`),
            // and a click on the option already chosen clears it. Click the option's own label once, then wait for
            // Ashby to show it chosen; never the DOM fallback below (Track 25).
            const ashbyOption = target.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ashby-application-form-input-radio-group-option ')][1]");
            if ((await ashbyOption.count()) === 1) {
              if ((await ashbyOption.getAttribute("data-checked")) !== null) return;
              const radioId = await target.getAttribute("id");
              const label = radioId ? within().locator(`label[for="${cssValue(radioId)}"]`) : null;
              if (label && (await label.count()) === 1) await label.click({ timeout: 10_000 });
              else await target.click({ timeout: 10_000 });
              for (let attempt = 0; attempt < 10; attempt += 1) {
                if ((await ashbyOption.getAttribute("data-checked").catch(() => null)) !== null) return;
                await page.waitForTimeout(200);
              }
              throw new FieldUnfillable("the site did not keep the choice");
            }
            // Workable's option: a `role=radio` element over a hidden native radio. Click the option itself and wait for
            // it to show `aria-checked="true"` (or the radio to be checked); never the DOM fallback below (Track 77).
            const roleOption = target.locator('xpath=ancestor::*[@role="radio"][1]');
            if ((await roleOption.count()) === 1) {
              const kept = async (): Promise<boolean> =>
                (await roleOption.getAttribute("aria-checked").catch(() => null)) === "true"
                || (await target.isChecked().catch(() => false));
              if (await kept()) return;
              await roleOption.click({ timeout: 10_000 });
              for (let attempt = 0; attempt < 10; attempt += 1) {
                if (await kept()) return;
                await page.waitForTimeout(200);
              }
              throw new FieldUnfillable("the site did not keep the choice");
            }
            try {
              await target.check({ timeout: 10_000 });
            } catch {
              // Styled or hidden radios (such as Jobvite's 0x0 radios) fail actionability. Fall back to clicking
              // the associated label (`<label for="...">`) or dispatching a click, and ensure form validation triggers.
              const id = await target.getAttribute("id").catch(() => null);
              const label = id ? within().locator(`label[for="${cssValue(id)}"]`) : null;
              if (label && (await label.count().catch(() => 0)) > 0) {
                await label.first().click({ timeout: 10_000 });
              } else {
                await target.dispatchEvent("click");
              }
              await target.evaluate((input: HTMLInputElement) => {
                if (!input.checked) input.checked = true;
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.dispatchEvent(new Event("change", { bubbles: true }));
              }).catch(() => undefined);
            }
          } else {
            const target = named.and(within().getByRole(field.kind, { name: option, exact: true }));
            if ((await target.count()) === 0) throw new FieldUnfillable("the option was not found");
            await target.first().check({ timeout: 10_000 });
          }
          return;
        }
      }
      const control = await locateField(field);
      await ensureScopeShim();
      const shape = await control.evaluate((element) => ({
        tag: element.tagName.toLowerCase(),
        role: element.getAttribute("role"),
        group: element.tagName.toLowerCase() === "fieldset" || element.getAttribute("role") === "group",
        yesno: Boolean(element.closest(".ashby-application-form-input-yesno"))
      }));
      if (shape.yesno) {
        // Ashby's Yes/No question: a pair of buttons over a hidden checkbox. Click the named button.
        const escaped = option.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const button = control
          .locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ashby-application-form-input-yesno ')][1]")
          .locator("button")
          .filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`, "i") })
          .first();
        if ((await button.count()) === 0) throw new FieldUnfillable("the option was not found");
        await button.click({ timeout: 10_000 });
        for (let attempt = 0; attempt < 10; attempt += 1) {
          if ((await button.getAttribute("aria-pressed").catch(() => null)) === "true") return;
          await page.waitForTimeout(200);
        }
        throw new FieldUnfillable("the site did not keep the choice");
      }
      if (shape.tag === "select") {
        await control.selectOption({ label: option }, { timeout: 10_000 });
      } else if (shape.role === "combobox") {
        await chooseComboboxOption(page, control, field, option);
      } else if (field.kind === "checkbox") {
        // A checkbox group answered as one question: check the one chosen option.
        const group = shape.group ? control : within().getByRole("group", { name: field.label });
        const box = group.getByRole("checkbox", { name: option, exact: true }).first();
        if ((await box.count()) === 0) throw new FieldUnfillable("the option was not found");
        try {
          await box.check({ timeout: 10_000 });
        } catch {
          // A box drawn under an icon (Ashby's checkbox span holds an svg) may refuse the click: its own label takes it (Track 82).
          const id = await box.getAttribute("id").catch(() => null);
          const label = id ? within().locator(`label[for="${cssValue(id)}"]`) : null;
          if (!label || (await label.count()) !== 1) throw new FieldUnfillable("the site did not keep the choice");
          await label.click({ timeout: 10_000 });
          if (!(await box.isChecked().catch(() => false))) throw new FieldUnfillable("the site did not keep the choice");
        }
      } else {
        await within().getByRole("radio", { name: option }).first().check({ timeout: 10_000 });
      }
    },
    chooseOptions: async (field, options) => {
      // (Track 111) Oracle's multi-select pill list.
      if (field.id.startsWith(ORACLE_MULTI_ID_PREFIX)) {
        await chooseOraclePills(page, within(), root(), field, options);
        return;
      }
      if (field.kind === "select") {
        const control = await locateField(field);
        const shape = await control.evaluate((element) => ({
          nativeMultiple: element instanceof HTMLSelectElement && element.multiple,
          reactSelect: element.getAttribute("role") === "combobox" && Boolean(element.closest('[class*="select__control"]'))
        }), undefined, { timeout: 10_000 });
        if (shape.nativeMultiple) {
          await control.selectOption(options.map((label) => ({ label })), { timeout: 10_000 });
          const wanted = new Set(options.map(choiceText));
          const exact = async (): Promise<boolean> => {
            const chosen = await control.evaluate((element) => Array.from((element as HTMLSelectElement).selectedOptions)
              .map((option) => option.label || option.value), undefined, { timeout: 2_000 }).catch(() => null);
            if (!chosen) return false;
            const shown = new Set(chosen.map(choiceText));
            return shown.size === wanted.size && [...wanted].every((text) => shown.has(text));
          };
          await readBackExactSet(page, exact);
          return;
        }
        if (shape.reactSelect) {
          await chooseComboboxOptions(page, control, field, options);
          return;
        }
        throw new FieldUnfillable("this list takes one option");
      }
      if (field.kind === "checkbox") {
        // The group: its tag, else (Ashby redrew the form) the redrawn tagged group, else the element with its id, else the
        // boxes sharing its name (Lever's "checkboxes" question).
        const tagged = within().locator(`[data-ia-checkbox-group="${cssValue(field.id)}"]`);
        let group: Locator | null = (await tagged.count().catch(() => 0)) === 1 ? tagged : null;
        if (!group && TAGGED_CONTROL.test(field.id)) group = await redrawnTagged(field);
        if (!group) {
          const byId = within().locator(idSelector(field.id));
          if ((await byId.count().catch(() => 0)) === 1) group = byId;
        }
        if (group) {
          await setGroupOptions(page, group, root(), group.locator('input[type="checkbox"]'), options);
          return;
        }
        const named = within().locator(`input[type="checkbox"][name="${cssValue(field.id)}"]`);
        if ((await named.count().catch(() => 0)) >= 2) {
          await setGroupOptions(page, within(), root(), named, options);
          return;
        }
        throw new FieldUnfillable("the question is no longer on the page");
      }
      throw new FieldUnfillable("this question takes one option");
    },
    setChecked: async (field, checked) => {
      const box = await locateField(field);
      // (Track 105) Oracle draws each checkbox as a zero-size native input (`input-row__hidden-control`: width and height 0,
      // clipped, transparent) beside the styled `<label for>` that Knockout's `checked` binding answers to, so Playwright never
      // finds the input visible and setChecked waited out its timeout. A checkbox or radio with no size is set through its own
      // label, clicked once only when the box is not already as wanted (never twice), then read back from the input.
      const shape = await box.evaluate((element) => {
        if (!(element instanceof HTMLInputElement) || (element.type !== "checkbox" && element.type !== "radio")) return null;
        const rect = element.getBoundingClientRect();
        return { checked: element.checked, sized: rect.width > 0 && rect.height > 0, id: element.id };
      }, undefined, { timeout: 10_000 });
      if (!shape || shape.sized) {
        await box.setChecked(checked, { timeout: 10_000 });
        return;
      }
      if (shape.checked === checked) return;
      const byFor = shape.id ? within().locator(`label[for="${cssValue(shape.id)}"]`).filter({ visible: true }) : null;
      const label = byFor && (await byFor.count()) === 1 ? byFor : box.locator("xpath=ancestor::label[1]").filter({ visible: true });
      if ((await label.count()) !== 1) throw new FieldUnfillable("its box is hidden and has no label to click");
      await label.click({ timeout: 10_000 });
      // Kept once two reads 200 ms apart show it (a site that puts the box back does so after the click).
      let seen = false;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const now = (await box.isChecked({ timeout: 2_000 }).catch(() => !checked)) === checked;
        if (now && seen) return;
        seen = now;
        await page.waitForTimeout(200);
      }
      throw new FieldUnfillable("the site did not keep the choice");
    },
    uploadFile: async (field, path) => {
      await (await locateField(field)).setInputFiles(path, { timeout: 10_000 });
    },
    clickSubmit: async () => {
      // Pick the control in the page, then click it with a real (trusted)
      // mouse click: sites may ignore script-dispatched clicks.
      if (submitMark) {
        // Track 115 (round 2): only the control the site's own reader tagged as its final submit.
        const marked = await markedSubmit(submitMark);
        if (!marked) throw new Error("No submit control was found.");
        await marked.click();
        return;
      }
      await ensureScopeShim();
      const index = await root().evaluate(findSubmitIndex);
      if (index < 0) throw new Error("No submit control was found.");
      const target = root().locator(SUBMIT_SELECTOR).nth(index);
      if (ashbyDiagnostics) {
        // Read-only: what the click will hit, read just before it.
        await target.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => undefined);
        const check = await target.evaluate(describeSubmitTargetIn).catch(() => null);
        ashbyDiagnostics.noteClick(check);
      }
      ashbyNetwork?.noteClick();
      try {
        await target.click();
      } catch (error) {
        ashbyNetwork?.cancelClick();
        ashbyDiagnostics?.cancelClick();
        throw error;
      }
    },
    screenshot: async (path, options) => {
      await page.screenshot({ path, fullPage: options?.fullPage ?? false });
    },
    close: () => page.close(),
    readFields: async () => {
      await ensureScopeShim();
      const controls = await root().evaluate(collectControlsIn);
      // Track 210: SmartRecruiters' one-click fields, read back like any other.
      if (isSmartRecruitersOneClickUrl(page.url())) controls.push(...(await root().evaluate(collectSmartRecruitersControlsIn).catch(() => [] as RawControl[])));
      return recognizeFields(controls);
    },
    invalidFields: async () => {
      try {
        await ensureScopeShim();
        return await root().evaluate(readInvalidFieldsIn);
      } catch {
        return [];
      }
    },
    submitControlShown: async () => {
      try {
        if (submitMark) return (await markedSubmit(submitMark)) !== null;
        await ensureScopeShim();
        return (await root().evaluate(findSubmitIndex)) >= 0;
      } catch {
        return false;
      }
    },
    submitControlLabel: async () => {
      try {
        let target: Locator | null;
        if (submitMark) {
          target = await markedSubmit(submitMark);
        } else {
          await ensureScopeShim();
          const index = await root().evaluate(findSubmitIndex);
          target = index < 0 ? null : root().locator(SUBMIT_SELECTOR).nth(index);
        }
        if (!target) return null;
        const label = await target.evaluate((element) => {
          const value = element instanceof HTMLInputElement
            ? (element.value || ((element.type ?? "").toLowerCase() === "submit" ? "Submit" : ""))
            : ((element as HTMLButtonElement).value ?? "");
          return `${element.textContent ?? ""} ${value}`.replace(/\s+/g, " ").trim();
        });
        return label.slice(0, 200) || null;
      } catch {
        return null;
      }
    },
    submitControlDisabled: async () => {
      // Track 151: the same pick as submitControlLabel and clickSubmit, read for a disabled state; nothing is clicked.
      try {
        let target: Locator | null;
        if (submitMark) {
          target = await markedSubmit(submitMark);
        } else {
          await ensureScopeShim();
          const index = await root().evaluate(findSubmitIndex);
          target = index < 0 ? null : root().locator(SUBMIT_SELECTOR).nth(index);
        }
        return target ? await target.evaluate(isSubmitControlDisabledIn) : false;
      } catch {
        return false;
      }
    },
    openApplicationDialog: async () => {
      // Handshake renders the button after the load event; wait for it.
      const trigger = page.getByRole("button", { name: /quick apply/i }).first();
      const shown = await trigger.waitFor({ state: "visible", timeout: 15_000 }).then(() => true, () => false);
      if (!shown) return false;
      await trigger.click();
      const dialog = page.getByRole("dialog").filter({ hasText: /apply to/i }).first();
      await dialog.waitFor({ state: "visible", timeout: 15_000 });
      scope = dialog;
      return true;
    },
    scopeToContentFrame: async (selector) => {
      const handle = await page.locator(selector).first().elementHandle({ timeout: 5_000 }).catch(() => null);
      const frame = handle ? await handle.contentFrame().catch(() => null) : null;
      await handle?.dispose().catch(() => undefined);
      if (!frame || frame.parentFrame() !== page.mainFrame()) return false;
      const frameHost = hostOf(frame.url());
      if (frameHost === null || frameHost !== hostOf(page.url())) return false;
      contentFrameRef = frame;
      frameScope = page.frameLocator(selector).first().locator("body");
      await frame.evaluate(NAME_SHIM).catch(() => undefined);
      return true;
    },
    setSubmitMark: (mark) => {
      submitMark = mark;
    },
    attachedDocumentNames: async () => (scope ? attachedNamesFromText(await scope.innerText()) : []),
    applicationDialogOpen: async () => {
      if (scope) return scope.isVisible().catch(() => false);
      try {
        await ensureScopeShim();
        return await page.evaluate(() => {
          const dialog = document.querySelector('[role="dialog"], dialog[open], .MuiDialog-root, [aria-modal="true"]');
          if (!dialog) return false;
          const el = dialog as HTMLElement;
          return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none";
        });
      } catch {
        return false;
      }
    },
    waitForFormReady: async () => {
      await waitForStableControls(() => root().locator(FORM_CONTROLS).count());
    },
    visibleChallenge: async () => {
      // The top document, not the dialog scope: challenge frames sit outside forms.
      try {
        await ensureScopeShim();
        const found = await page.evaluate(findVisibleChallengeIn);
        if (found) return found;
      } catch {
        // A read during a navigation; the frame tree below may still show the widget.
      }
      // Track 115: then iCIMS's content frame, once the page is scoped to it.
      const frame = contentFrame();
      if (frame) {
        try {
          const found = await frame.evaluate(findVisibleChallengeIn);
          if (found) return found;
        } catch {
          // A read during a navigation of the frame.
        }
      }
      // Turnstile's frame in a closed shadow root is invisible to the read above.
      return findShadowTurnstileFrame(page).catch(() => null);
    },
    candidateSurface: () => createCandidateSurface(page),
    captchaTokenPresent: async () => {
      try {
        await ensureScopeShim();
        if (await page.evaluate(findCaptchaTokenIn)) return true;
        // Track 115: or iCIMS's content frame, once the page is scoped to it.
        const frame = contentFrame();
        return frame ? await frame.evaluate(findCaptchaTokenIn) : false;
      } catch {
        return false;
      }
    },
    coveringDialogs: async () => {
      // The top document, like the challenge read: clickBareList's modal check reads it there too.
      try {
        await ensureScopeShim();
        return await page.evaluate(readCoveringDialogsIn);
      } catch {
        return [];
      }
    },
    standingDialogs: async () => {
      // The top document, like the covering-dialog read.
      try {
        await ensureScopeShim();
        return await page.evaluate(readStandingDialogsIn);
      } catch {
        return [];
      }
    },
    clickDialogButton: (tag, name) => clickStandingDialogButton(page, tag, name),
    stopRegion: async (request) => {
      await ensureScopeShim();
      return page.evaluate(readStopRegionIn, request);
    },
    stopParts: async (targets) => {
      await ensureScopeShim();
      return page.evaluate(listStopPartsIn, [...targets]);
    },
    alertText: async () => {
      try {
        await ensureScopeShim();
        // Track 115: inside iCIMS's content frame the frame's alerts are the application's.
        const frame = contentFrame();
        if (frame) return await frame.evaluate(readAlertTextIn);
        return await page.evaluate(readAlertTextIn);
      } catch {
        return "";
      }
    },
    successText: async () => {
      // The top document, not the dialog scope, like the challenge and alert reads.
      try {
        await ensureScopeShim();
        return await page.evaluate(readSuccessTextIn);
      } catch {
        return "";
      }
    },
    settleAshbySaves: async (waitMs) => {
      try {
        await ensureScopeShim();
        await page.evaluate(watchAshbySubmitFeedbackIn);
      } catch {
        // A read during a navigation: the wait below still runs.
      }
      await page.waitForTimeout(waitMs);
    },
    ashbySubmitState: async () => {
      try {
        await ensureScopeShim();
        return await page.evaluate(readAshbySubmitStateIn);
      } catch {
        return EMPTY_ASHBY_SUBMIT_STATE;
      }
    },
    watchAshbyNetwork: async () => {
      if (ashbyNetwork) return;
      const recorder = createAshbyNetworkRecorder();
      ashbyNetwork = recorder;
      // Playwright's own event listeners only: nothing is injected into the page and no launch flag changes.
      const diagnostics = createAshbyDiagnosticsRecorder();
      ashbyDiagnostics = diagnostics;
      page.on("request", (request) => {
        try {
          recorder.request(request, request.url(), () => request.postData());
        } catch {
          // The record never breaks the page.
        }
        try {
          diagnostics.request(request, request.url(), request.method(), request.resourceType());
        } catch {
          // The record never breaks the page.
        }
      });
      page.on("response", (response) => {
        try {
          recorder.response(response.request(), response.status(), () => response.text());
        } catch {
          // The record never breaks the page.
        }
        try {
          diagnostics.response(response.request(), response.status());
        } catch {
          // The record never breaks the page.
        }
      });
      page.on("requestfailed", (request) => {
        try {
          recorder.failed(request);
        } catch {
          // The record never breaks the page.
        }
        try {
          diagnostics.failed(request);
        } catch {
          // The record never breaks the page.
        }
      });
      page.on("console", (message) => {
        try {
          diagnostics.consoleMessage(message.type(), message.text());
        } catch {
          // The record never breaks the page.
        }
      });
      page.on("pageerror", (error) => {
        try {
          diagnostics.pageError(`${error.name}: ${error.message}`);
        } catch {
          // The record never breaks the page.
        }
      });
    },
    ashbySubmitNetwork: async (waitMs) => (ashbyNetwork ? ashbyNetwork.snapshot(waitMs) : null),
    ashbySubmitDiagnostics: async () => {
      if (!ashbyDiagnostics) return null;
      try {
        await ensureScopeShim();
      } catch {
        // The reads below fail closed without it.
      }
      // The page's values are read only to scrub them from the texts; null drops the texts.
      const values = await page.evaluate(readFormValuesIn).then(scrubValuesFrom, () => null);
      const errors = await page.evaluate(readAshbyVisibleErrorsIn).catch(() => [] as string[]);
      return ashbyDiagnostics.snapshot(values, errors);
    },
    followApplyEntry: async () => {
      // The whole page, not a dialog scope: the main frame plus same-host frames
      // (iCIMS draws the job inside a same-host iframe). One entry, at most.
      try {
        await ensureScopeShim();
        await dismissCookieBanner(page);
        // A client-rendered posting draws its Apply entry, or Greenhouse's embed, after the load event (Oracle Candidate Experience: about 2 s); look again every 500 ms.
        const deadline = Date.now() + APPLY_ENTRY_WAIT_MS;
        for (;;) {
          const embedded = greenhouseEmbedTarget(page.url(), await embedSourcesOf(page));
          if (embedded && embedded !== page.url()) {
            await page.goto(embedded, { waitUntil: "domcontentloaded" });
            return page.url();
          }
          const pageHost = hostOf(page.url());
          const main = page.mainFrame();
          const frames = [main, ...page.frames().filter((frame) => frame !== main && pageHost !== null && hostOf(frame.url()) === pageHost)];
          const candidates: ApplyEntryCandidate[] = [];
          for (const [number, frame] of frames.entries()) {
            try {
              await frame.evaluate(NAME_SHIM);
              const found = await frame.locator("body").evaluate(collectApplyEntriesIn);
              for (const entry of found) candidates.push({ ...entry, frame: number });
            } catch {
              // A frame that went away or runs no scripts offers no entry.
            }
          }
          const chosen = chooseApplyEntry(page.url(), candidates);
          if (chosen) {
            await dismissCookieBanner(page);
            if (chosen.tag === "a" && chosen.href) {
              await page.goto(chosen.href, { waitUntil: "domcontentloaded" });
            } else {
              await clickApplyEntry(page, frames[chosen.frame]!.locator(`[data-ia-apply-entry="${chosen.index}"]`).first());
            }
            return page.url();
          }
          if (Date.now() >= deadline) return null;
          await page.waitForTimeout(500);
          await ensureScopeShim().catch(() => undefined);
        }
      } catch {
        return null;
      }
    },
    securityCodeInputs: async () => {
      try {
        await ensureScopeShim();
        return await root().evaluate(tagSecurityCodeInputsIn);
      } catch {
        return 0;
      }
    },
    submitSecurityCode: async (code) => {
      // Every failure before the click is a fixed phrase: no caught error (which could echo the code) is passed on.
      try {
        await ensureScopeShim();
        const count = await root().evaluate(tagSecurityCodeInputsIn);
        if (count === 0 || (count > 1 && count !== code.length)) throw new Error("mismatch");
        const box = (index: number) => within().locator(`[data-ia-security-code="${index}"]`).first();
        if (count === 1) {
          await box(0).fill(code, { timeout: 10_000 });
        } else {
          for (let index = 0; index < count; index += 1) await box(index).fill(code[index]!, { timeout: 10_000 });
        }
        const typed = await root().evaluate(readSecurityCodeValueIn);
        if (typed !== code) throw new Error("mismatch");
      } catch {
        throw new SecurityCodeNotEntered("The security code field did not take the code.");
      }
      // The step's own submit follows its inputs; it may enable only once every box holds a character.
      let index = -1;
      for (let attempt = 0; attempt < 25 && index < 0; attempt += 1) {
        index = await root().evaluate(findSecurityCodeSubmitIndex).catch(() => -1);
        if (index < 0) await page.waitForTimeout(200);
      }
      if (index < 0) index = await root().evaluate(findSubmitIndex).catch(() => -1);
      if (index < 0) throw new SecurityCodeNotEntered("No submit control follows the security code field.");
      try {
        await root().locator(SUBMIT_SELECTOR).nth(index).click();
      } catch {
        // A plain error: the click may have happened, so the caller keeps waiting.
        throw new Error("The security code's submit click failed.");
      }
    }
  };
}

/**
 * A shown Cloudflare Turnstile frame the in-page read cannot reach (Turnstile
 * draws it inside a closed shadow root; Dover's application pages, 2026-11-24).
 * The browser's frame tree lists it anyway. Reads only each frame's address,
 * its element's src, visibility, and box; never evaluates in, clicks, or types
 * into a frame. A hidden or zero-size (invisible-mode) frame is no challenge.
 */
async function findShadowTurnstileFrame(page: Page): Promise<VisibleChallenge | null> {
  const main = page.mainFrame();
  for (const frame of page.frames()) {
    if (frame === main) continue;
    const element = await frame.frameElement().catch(() => null);
    if (!element) continue;
    try {
      const source = (await element.getAttribute("src").catch(() => null)) ?? "";
      if (!isTurnstileFrameSource(source) && !isTurnstileFrameSource(frame.url())) continue;
      if (!(await element.isVisible().catch(() => false))) continue;
      const box = await element.boundingBox().catch(() => null);
      if (!box || box.width < 20 || box.height < 20) continue;
      return { kind: "turnstile", detail: "a Cloudflare Turnstile challenge" };
    } finally {
      await element.dispose().catch(() => undefined);
    }
  }
  return null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Links and buttons that could be a posting's Apply entry, in page order. Each
 * is tagged `data-ia-apply-entry="<index>"` so the chosen one is clicked by
 * that tag. An anchor's href is null when it only points into the page ("#").
 * Runs in the page.
 */
function collectApplyEntriesIn(root: Element): Array<Omit<ApplyEntryCandidate, "frame">> {
  const entries: Array<Omit<ApplyEntryCandidate, "frame">> = [];
  const elements = Array.from(root.querySelectorAll('a[href], button, [role="button"], input[type="button"], input[type="submit"]'));
  for (const element of elements) {
    if (element.getClientRects().length === 0) continue;
    if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
    const anchor = element.tagName.toLowerCase() === "a";
    const raw = anchor ? (element.getAttribute("href") ?? "").trim() : "";
    const href = anchor && raw !== "" && !raw.startsWith("#") ? (element as HTMLAnchorElement).href : null;
    const texts = [
      (element as HTMLElement).innerText ?? "",
      element.getAttribute("title") ?? "",
      element.getAttribute("aria-label") ?? "",
      element instanceof HTMLInputElement ? element.value : ""
    ].map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
    const className = typeof element.className === "string" ? element.className : element.getAttribute("class") ?? "";
    const id = element.id || null;
    const index = entries.length;
    element.setAttribute("data-ia-apply-entry", String(index));
    entries.push({ tag: anchor ? "a" : "button", href, texts, className, index, id });
  }
  return entries;
}

/**
 * (Track 83) Checks one option of a checkbox group: the box tagged with that option, else the checkbox named exactly
 * so. Clicks its own label (Ashby draws the choice from its own state), else checks the box, then waits up to 2 s for
 * the box or Ashby's option wrapper to show it chosen. An option already chosen is left as it is.
 */
async function checkGroupOption(page: Page, group: Locator, option: string): Promise<void> {
  const tagged = group.locator(`input[type="checkbox"][data-ia-checkbox-option="${cssValue(option)}"]`);
  const target = (await tagged.count()) > 0 ? tagged : group.getByRole("checkbox", { name: option, exact: true });
  const count = await target.count();
  if (count === 0) throw new FieldUnfillable("the option was not found");
  if (count > 1) throw new FieldUnfillable("more than one option matched");
  const wrapper = target.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' ashby-application-form-input-checkbox-group-option ')][1]");
  const chosen = async (): Promise<boolean> => (await target.isChecked().catch(() => false))
    || ((await wrapper.count().catch(() => 0)) === 1 && (await wrapper.getAttribute("data-checked").catch(() => null)) !== null);
  if (await chosen()) return;
  const boxId = await target.getAttribute("id");
  const label = boxId ? group.locator(`label[for="${cssValue(boxId)}"]`) : null;
  if (label && (await label.count()) === 1) await label.click({ timeout: 10_000 });
  else await target.check({ timeout: 10_000 });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (await chosen()) return;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the choice");
}

/**
 * (Track 106) Picks `option` in Oracle CE's single-choice pill list (collectControlsIn tags it `data-ia-pill-group`): the
 * one button whose text is the option (an option not there, or two, is unfillable); a button already chosen is left
 * alone (never clicked), a disabled one is unfillable, otherwise it is clicked once and read back until two reads 200 ms
 * apart show it chosen (`aria-checked`/`aria-pressed` "true" or the selected class); a choice the site does not keep is
 * unfillable after that one click, never clicked again. A list whose tag a redraw dropped is collected again once (tags only).
 */
async function chooseOraclePill(page: Page, scope: Page | Locator, rootLocator: Locator, field: BrowserField, option: string): Promise<void> {
  const selector = `ul[data-ia-pill-group="${cssValue(field.id)}"]`;
  let group = scope.locator(selector);
  if ((await group.count().catch(() => 0)) !== 1) {
    await ensureNameShim(page);
    await rootLocator.evaluate(collectControlsIn).catch(() => []);
    group = scope.locator(selector);
    if ((await group.count().catch(() => 0)) !== 1) throw new FieldUnfillable("the question is no longer on the page");
  }
  const buttons = group.locator("button.cx-select-pill-section");
  await ensureNameShim(page);
  const states = await buttons.evaluateAll((elements) => elements.map((element) => ({
    text: element.querySelector(".cx-select-pill-name")?.textContent ?? element.textContent ?? "",
    chosen: element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true" || element.classList.contains("cx-select-pill-section--selected"),
    disabled: (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true"
  })));
  const wanted = choiceText(option);
  const matches = states.flatMap((state, index) => (choiceText(state.text) === wanted ? [index] : []));
  if (matches.length === 0) throw new FieldUnfillable("the option was not found");
  if (matches.length > 1) throw new FieldUnfillable("more than one option matched");
  const index = matches[0]!;
  if (states[index]!.chosen) return;
  if (states[index]!.disabled) throw new FieldUnfillable("the site does not let this choice be changed");
  const target = buttons.nth(index);
  await target.click({ timeout: 10_000 });
  const kept = () => target.evaluate((element) => element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true"
    || element.classList.contains("cx-select-pill-section--selected"), undefined, { timeout: 2_000 }).catch(() => false);
  let seen = false;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const now = await kept();
    if (now && seen) return;
    seen = now;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the choice");
}

/**
 * (Track 151) Picks `option` in a `role="radiogroup"` of `role="radio"` options with no native radio (Rippling's Strong
 * No…Strong Yes buttons; collectControlsIn ariaRadioQuestion tags the group and each option): the one option of this
 * group (not a `<button>`, not one of a nested group) whose text is the option (none, or two, is unfillable); an option
 * already chosen is left alone, a disabled one is unfillable, otherwise it is clicked once and read back until two reads
 * 200 ms apart show aria-checked="true"; a choice the site does not keep is unfillable, never clicked again.
 */
async function chooseAriaRadio(page: Page, group: Locator, option: string): Promise<void> {
  const radios = group.locator('[role="radio"]');
  await ensureNameShim(page);
  const states = await group.evaluate((owner) => Array.from(owner.querySelectorAll('[role="radio"]')).map((element) => ({
    own: !(element instanceof HTMLButtonElement) && element.closest('[role="radiogroup"]') === owner,
    text: element.getAttribute("data-ia-aria-radio-option") || element.getAttribute("aria-label")
      || ((element as HTMLElement).innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim(),
    chosen: element.getAttribute("aria-checked") === "true",
    disabled: element.getAttribute("aria-disabled") === "true"
  })), undefined, { timeout: 10_000 });
  const wanted = choiceText(option);
  const matches = states.flatMap((state, index) => (state.own && choiceText(state.text) === wanted ? [index] : []));
  if (matches.length === 0) throw new FieldUnfillable("the option was not found");
  if (matches.length > 1) throw new FieldUnfillable("more than one option matched");
  const index = matches[0]!;
  if (states[index]!.chosen) return;
  if (states[index]!.disabled) throw new FieldUnfillable("the site does not let this choice be changed");
  const target = radios.nth(index);
  await target.click({ timeout: 10_000 });
  const kept = async (): Promise<boolean> => (await target.getAttribute("aria-checked", { timeout: 2_000 }).catch(() => null)) === "true";
  let seen = false;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const now = await kept();
    if (now && seen) return;
    seen = now;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the choice");
}

/**
 * (Track 111) Waits until `exact` reads true twice 200 ms apart (a site that puts a choice back does so after the click),
 * up to 10 reads; otherwise the field is unfillable.
 */
async function readBackExactSet(page: Page, exact: () => Promise<boolean>): Promise<void> {
  let seen = false;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const now = await exact();
    if (now && seen) return;
    seen = now;
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the choices");
}

/** (Track 111) Whether an option read from the page is the wanted option: the same text, or a "…"-clipped option by its prefix. */
function sameChoice(shown: string, wanted: string): boolean {
  const current = choiceText(shown);
  const target = choiceText(wanted);
  if (current === target) return true;
  return target.endsWith("…") && current.startsWith(target.slice(0, -1).trimEnd());
}

/**
 * (Track 111) Leaves exactly `options` checked in a checkbox group (`boxes`, with `scope` holding their labels). Every
 * wanted option must be exactly one box (tagged `data-ia-checkbox-option` by collectControlsIn, collected again once when a
 * box lacks it), all before any click. Boxes checked but not wanted are cleared first, then the wanted unchecked ones are
 * checked; a box already as wanted is never clicked. A box is clicked through its own `label[for]` (Ashby draws the
 * choice from its own state), else set directly, else through its enclosing label. A disabled box that needs a change is
 * unfillable. Then the group is read back until it shows exactly the set (readBackExactSet).
 */
async function setGroupOptions(page: Page, scope: Locator | Page, rootLocator: Locator, boxes: Locator, options: string[]): Promise<void> {
  type BoxState = { option: string; checked: boolean; id: string; disabled: boolean };
  const read = async (): Promise<BoxState[]> => boxes.evaluateAll((elements) => elements.map((element) => {
    const box = element as HTMLInputElement;
    const owner = box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : null;
    const wrapper = box.closest(".ashby-application-form-input-checkbox-group-option");
    return {
      option: box.getAttribute("data-ia-checkbox-option") ?? (owner?.textContent ?? box.closest("label")?.textContent ?? "").replace(/\s+/g, " ").trim(),
      checked: box.checked || Boolean(wrapper?.hasAttribute("data-checked")),
      id: box.id,
      disabled: box.disabled
    };
  }));
  await ensureNameShim(page);
  const tagged = await boxes.evaluateAll((elements) => elements.every((element) => element.hasAttribute("data-ia-checkbox-option")));
  if (!tagged) await rootLocator.evaluate(collectControlsIn).catch(() => []);
  const states = await read();
  if (states.length === 0) throw new FieldUnfillable("the question is no longer on the page");
  const wanted = new Set<number>();
  for (const option of options) {
    const matches = states.flatMap((state, index) => (sameChoice(state.option, option) ? [index] : []));
    if (matches.length === 0) throw new FieldUnfillable("the option was not found");
    if (matches.length > 1) throw new FieldUnfillable("more than one option matched");
    wanted.add(matches[0]!);
  }
  const changes = [
    ...states.flatMap((state, index) => (state.checked && !wanted.has(index) ? [{ index, checked: false }] : [])),
    ...states.flatMap((state, index) => (!state.checked && wanted.has(index) ? [{ index, checked: true }] : []))
  ];
  if (changes.some((change) => states[change.index]!.disabled)) throw new FieldUnfillable("the site does not let this choice be changed");
  for (const change of changes) {
    const box = boxes.nth(change.index);
    const id = states[change.index]!.id;
    const label = id ? scope.locator(`label[for="${cssValue(id)}"]`) : null;
    if (label && (await label.count().catch(() => 0)) === 1) {
      await label.click({ timeout: 10_000 });
      continue;
    }
    try {
      await box.setChecked(change.checked, { timeout: 10_000 });
    } catch {
      const enclosing = box.locator("xpath=ancestor::label[1]");
      if ((await enclosing.count().catch(() => 0)) !== 1) throw new FieldUnfillable("the site did not keep the choices");
      await enclosing.click({ timeout: 10_000 });
    }
  }
  await readBackExactSet(page, async () => {
    const now = await read().catch(() => null);
    return now !== null && now.length === states.length && now.every((state, index) => state.checked === wanted.has(index));
  });
}

/**
 * (Track 111) Leaves exactly `options` chosen in a react-select isMulti list (Greenhouse's "mark all that apply"): each
 * chip not wanted is removed with its own remove control, each wanted option not shown is chosen (chooseComboboxOption),
 * the menu is closed, and the chips are read back until they show exactly the set. A list without react-select's multi
 * value container takes one option and is unfillable here.
 */
async function chooseComboboxOptions(page: Page, control: Locator, field: BrowserField, options: string[]): Promise<void> {
  const box = control.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), "select__control")][1]');
  if ((await box.count().catch(() => 0)) !== 1) throw new FieldUnfillable("this list takes one option");
  if ((await box.locator('[class*="value-container--is-multi"]').count().catch(() => 0)) === 0) throw new FieldUnfillable("this list takes one option");
  const chips = box.locator('[class*="multi-value__label"]');
  const shown = async (): Promise<string[]> => chips.allInnerTexts().catch(() => [] as string[]);
  const wanted = (text: string): boolean => options.some((option) => sameChoice(text, option));
  // Each removal redraws the chips, so they are read again after every click.
  for (let removals = 0; removals < 100; removals += 1) {
    const index = (await shown()).findIndex((text) => !wanted(text));
    if (index < 0) break;
    const remove = chips.nth(index).locator("xpath=..").locator('[class*="multi-value__remove"]');
    if ((await remove.count().catch(() => 0)) !== 1) throw new FieldUnfillable("the site does not let this choice be changed");
    await remove.click({ timeout: 10_000 });
    await page.waitForTimeout(100);
  }
  for (const option of options) {
    if ((await shown()).some((text) => sameChoice(text, option))) continue;
    await chooseComboboxOption(page, control, field, option);
  }
  await settleOpenMenus(page);
  await readBackExactSet(page, async () => {
    const now = await shown();
    return now.length === options.length && now.every(wanted) && options.every((option) => now.some((text) => sameChoice(text, option)));
  });
}

/**
 * (Track 111) Leaves exactly `options` pressed in Oracle CE's multi-select pill list (collectControlsIn tags it
 * `data-ia-pill-group`): each wanted option must be exactly one pill, all before any click; each pill whose state differs
 * from wanted is clicked once (a disabled one is unfillable), then the list is read back until it shows exactly the set.
 * A list whose tag a redraw dropped is collected again once (tags only).
 */
async function chooseOraclePills(page: Page, scope: Page | Locator, rootLocator: Locator, field: BrowserField, options: string[]): Promise<void> {
  const selector = `ul[data-ia-pill-group="${cssValue(field.id)}"]`;
  let group = scope.locator(selector);
  if ((await group.count().catch(() => 0)) !== 1) {
    await ensureNameShim(page);
    await rootLocator.evaluate(collectControlsIn).catch(() => []);
    group = scope.locator(selector);
    if ((await group.count().catch(() => 0)) !== 1) throw new FieldUnfillable("the question is no longer on the page");
  }
  const buttons = group.locator("button.cx-select-pill-section");
  await ensureNameShim(page);
  const read = () => buttons.evaluateAll((elements) => elements.map((element) => ({
    text: element.querySelector(".cx-select-pill-name")?.textContent ?? element.textContent ?? "",
    chosen: element.getAttribute("aria-checked") === "true" || element.getAttribute("aria-pressed") === "true" || element.classList.contains("cx-select-pill-section--selected"),
    disabled: (element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true"
  })));
  const states = await read();
  const wanted = new Set<number>();
  for (const option of options) {
    const matches = states.flatMap((state, index) => (sameChoice(state.text, option) ? [index] : []));
    if (matches.length === 0) throw new FieldUnfillable("the option was not found");
    if (matches.length > 1) throw new FieldUnfillable("more than one option matched");
    wanted.add(matches[0]!);
  }
  const changes = states.flatMap((state, index) => (state.chosen !== wanted.has(index) ? [index] : []));
  if (changes.some((index) => states[index]!.disabled)) throw new FieldUnfillable("the site does not let this choice be changed");
  for (const index of changes) await buttons.nth(index).click({ timeout: 10_000 });
  await readBackExactSet(page, async () => {
    const now = await read().catch(() => null);
    return now !== null && now.length === states.length && now.every((state, index) => state.chosen === wanted.has(index));
  });
}

/** A tag collectControlsIn gives a control with neither id nor name (refOf). */
const TAGGED_CONTROL = /^ia-control-\d+$/;

/** A value for a quoted CSS attribute selector (Lever names look like `cards[<uuid>][field0]`). */
function cssValue(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}

/** An attribute selector for an element id (ids may hold brackets, as Greenhouse's `question_1[]`). */
function idSelector(id: string): string {
  return `[id="${cssValue(id)}"]`;
}

/**
 * The suggestions a type-ahead input shows, in order: the listbox its
 * aria-controls/aria-owns names (its `role="option"` items, then its
 * `role="gridcell"` items: Oracle's grid release, Track 103), react-select's options for its id, (Track 184)
 * react-select options (`react-select-<instance>-option-<n>`) within six ancestors of the input, (Track 187)
 * the rows (`role="listitem"`) of Paylocity's own Select list, drawn into the page body as
 * `#<input id>-dropdown-list-container`, react-select menus and open listboxes on the page (never a listbox marked
 * `aria-hidden="true"`: a react-widgets list just closed stays drawn), Ashby's
 * location suggestion rows, Lever's `.dropdown-results` entries in its
 * question, then options near it.
 */
async function suggestionsFor(page: Page, input: Locator): Promise<Locator[]> {
  const attributes = await input.evaluate((element) => ({
    owns: `${element.getAttribute("aria-controls") ?? ""} ${element.getAttribute("aria-owns") ?? ""}`.trim(),
    id: element.id
  }));
  const sources: Locator[] = [];
  for (const id of attributes.owns.split(/\s+/).filter(Boolean)) {
    sources.push(page.locator(`[id="${cssValue(id)}"] [role="option"]`));
    sources.push(page.locator(`[id="${cssValue(id)}"] [role="gridcell"]`));
  }
  if (attributes.id) sources.push(page.locator(`[id^="react-select-${cssValue(attributes.id)}-option-"]`));
  // (Track 184) react-select names its options by its instance id, not the input's (Paylocity's inline menu): its options near the input.
  sources.push(input.locator("xpath=ancestor::*[position() <= 6]").locator('[id^="react-select-"][id*="-option-"]'));
  // (Track 187) Paylocity's own Select (its live Country and State) portals its list into the page body.
  if (attributes.id) sources.push(page.locator(`[id="${cssValue(attributes.id)}-dropdown-list-container"] [role="listitem"]`));
  sources.push(page.locator('[class*="select__menu"] [role="option"], [role="listbox"]:not([aria-hidden="true"]) [role="option"]'));
  sources.push(page.locator(".ashby-application-form-input-autocomplete-popup-result"));
  sources.push(input.locator("xpath=ancestor::*[self::li or self::label][1]").locator(".dropdown-results > *"));
  sources.push(input.locator("xpath=ancestor::*[position() <= 5]").locator('[role="option"]'));
  return sources.map((source) => source.filter({ visible: true }));
}

/**
 * A react-select menu left open is absolutely positioned and covers the
 * fields below it (seen on Greenhouse's School list), so every list choice
 * starts with none open: Escape, then the focus leaves the page's active
 * element, then up to 1 s for the menu to hide. Never throws.
 */
async function settleOpenMenus(page: Page): Promise<void> {
  try {
    const menu = page.locator('[class*="select__menu"]').filter({ visible: true });
    if ((await menu.count()) === 0) return;
    await page.keyboard.press("Escape").catch(() => undefined);
    await ensureNameShim(page);
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    await menu.first().waitFor({ state: "hidden", timeout: 1_000 }).catch(() => undefined);
  } catch {
    // A page that went away has no menu to close.
  }
}

/** "Address Line 1", "Street address line 2", "Street Address": the labels whose type-ahead may keep a typed address. */
const STREET_ADDRESS_LABEL = /^(?:street )?address(?: line)? ?[12]$|^street address$/;

function streetLabelOf(label: string): string {
  return label.toLocaleLowerCase("en-US").replace(/\(optional\)/g, "").replace(/[*:]/g, "").replace(/\s+/g, " ").trim();
}

/** (Track 187) "State", "U.S. State", "State/Province", "State or Territory": the labels (streetLabelOf) whose type-ahead may list US states by USPS code. */
const STATE_LABEL = /^(?:(?:u\.?s\.? )?state|state ?\/ ?province|state or province|state ?\/ ?territory|state or territory)$/;

/**
 * Types the saved value into a type-ahead field and picks the suggestion
 * that matches it exactly or uniquely (matchSuggestion). A "City, Region"
 * value with no match is typed again as the city alone (a search that does
 * not know "Springfield, IL"), and the suggestions are still matched against the
 * whole value. No match: the typed text is cleared, its list closed, and the
 * field left without focus so the list never covers the next field; the field
 * is reported unfillable, never guessed. A street-address box that showed no
 * suggestion at all keeps the typed address. (Track 88) A "How did you hear
 * about us?" type-ahead whose saved answer matched nothing searches the
 * HEAR_ABOUT_SEARCHES terms and picks by the candidate's rule among what they
 * show (pickListedHearAboutOption), never a referral and never a seeded pick.
 * (Track 104) Oracle Maps' Address Line 1 (`cx-select-input--auto-suggest`)
 * is typed and left, never a suggestion picked. An Oracle geography list
 * (oracleAddressBoxIn) already showing the value's first piece is kept; else
 * only that piece is typed, the rows are read 700 ms later (Oracle's search
 * debounce) and waited for while the list shows it is loading (up to 20 s),
 * the whole value is matched first and, on a ZIP list only, the typed piece
 * alone second (Track 197), and after
 * a pick the lists Oracle fills from the row are waited out
 * (settleOracleGeography). (Track 184) A react-select drawn without a
 * classNamePrefix (Paylocity) counts a pick as kept once its single value
 * shows beside the input, which react-select leaves empty.
 * (Track 187) A plain-text street type-ahead (not react-select, not an Oracle
 * list: Paylocity's Address Line 1) takes the typed saved street, never a
 * suggestion, when the box still shows it after the agent leaves it; otherwise
 * the suggestion rules apply. A State type-ahead whose value finds no
 * suggestion searches the value's other form (a USPS code for a state name, the
 * name for a code: Paylocity's State lists codes) and takes only the
 * suggestion equal to it. A pick from Paylocity's own Select list
 * (`#<input id>-dropdown-list-container`) counts as kept once that list is
 * gone and the box shows the picked text.
 */
async function chooseSuggestion(page: Page, input: Locator, field: BrowserField, value: string): Promise<void> {
  await settleOpenMenus(page);
  const shown = value.length > 60 ? `${value.slice(0, 59)}…` : value;
  await ensureNameShim(page).catch(() => undefined);
  const box = await input.evaluate(oracleAddressBoxIn).catch(() => "other" as const);
  const geography = box === "geography";
  if (box === "maps" && STREET_ADDRESS_LABEL.test(streetLabelOf(field.label))) {
    // (Track 104) Oracle Maps' Address Line 1 takes the typed saved street as its value; a suggestion would rewrite the line
    // in Oracle Maps' wording and reset the geography lists, so none is picked. No Escape: on a closed box holding text it clears it.
    await input.fill(value, { timeout: 10_000 });
    await input.blur().catch(() => undefined);
    await page.waitForTimeout(600);
    if ((await input.inputValue({ timeout: 5_000 }).catch(() => "")) === value) return;
    throw new FieldUnfillable("the site did not keep the typed address");
  }
  if (box === "other" && field.kind !== "select" && STREET_ADDRESS_LABEL.test(streetLabelOf(field.label))) {
    // (Track 187) A street suggestion is a whole formatted address (Paylocity's Address Line 1 sets Line 1 to the
    // suggestion's text; matchSuggestion's whole-word prefix rule would even pick "<street>, <city>, <state> <zip>" for
    // "<street>"), so a plain street type-ahead takes the typed saved street, never a suggestion. No Escape, as for Oracle Maps.
    const plain = await input.evaluate((element) => element instanceof HTMLInputElement && !element.readOnly
      && (element.type === "text" || element.type === "search")
      && !element.closest('[class*="select__control"]')
      && !/(?:^|\s)select__input(?:\s|$)/.test(element.className)
      && !(element.getAttribute("aria-describedby") ?? "").includes("react-select-")).catch(() => false);
    if (plain) {
      await input.fill(value, { timeout: 10_000 });
      await input.blur().catch(() => undefined);
      await page.waitForTimeout(600);
      if ((await input.inputValue({ timeout: 5_000 }).catch(() => "")) === value) return;
    }
  }
  if (geography) {
    // (Track 104) Oracle filled this list from a lower list's row (a ZIP row sets City, County, and State): it is kept, since
    // choosing it again could clear the lists below it.
    const current = await input.inputValue({ timeout: 5_000 }).catch(() => "");
    if (bareListShowsOption(current, value)) return;
  }
  if (field.kind === "select") await clickReactSelectInput(input, 10_000);
  let sawSuggestion = false;
  // (Track 104) An Oracle geography list is searched by its own place name: "95999, Fixtureville" types "95999" and is
  // matched whole first (the row naming the saved city), else by the typed piece alone (the one row starting with it).
  const geographyFallback = geography && value.includes(",") ? value.slice(0, value.indexOf(",")).trim() || null : null;
  // (Track 197) Only a ZIP list (named postalCode) falls back to the row starting with the typed piece alone: the ZIP is the
  // row's identity, while a City (or County) row matched by its name alone could name another state.
  const zipList = geography && await input.evaluate((element) => element instanceof HTMLInputElement && element.name === "postalCode").catch(() => false);
  const search = async (typed: string, wanted: string = value): Promise<{ source: Locator; index: number; text: string } | null> => {
    await input.fill("", { timeout: 10_000 });
    await input.pressSequentially(typed, { delay: 40, timeout: 10_000 });
    // (Track 104) Oracle searches 500 ms after the last key; rows shown before that are the previous ones.
    if (geography) await page.waitForTimeout(700);
    const sources = await suggestionsFor(page, input);
    const started = Date.now();
    let deadline = started + 6_000;
    let found: { source: Locator; index: number; text: string } | null = null;
    while (!found && Date.now() < deadline) {
      for (const source of sources) {
        const texts = (await source.allInnerTexts().catch(() => [] as string[])).map((text) => text.replace(/\s+/g, " ").trim());
        if (!texts.some(Boolean)) continue;
        sawSuggestion = true;
        const match = matchSuggestion(wanted, texts)
          ?? (geographyFallback !== null && zipList && wanted === value ? matchSuggestion(geographyFallback, texts) : null);
        if (match !== null) {
          found = { source, index: texts.indexOf(match), text: match };
          break;
        }
      }
      if (!found && geography) {
        // (Track 104) A geography list still loading its rows is waited for, up to 20 s in all.
        const loading = await input.evaluate((element) => {
          const list = document.getElementById(element.getAttribute("aria-controls") ?? "");
          return Boolean(list && (list.getAttribute("aria-busy") === "true" || list.querySelector(".cx-select__list-item--loading")));
        }).catch(() => false);
        if (loading) deadline = Math.min(started + 20_000, Math.max(deadline, Date.now() + 1_000));
      }
      if (!found) await page.waitForTimeout(250);
    }
    return found;
  };
  // (Track 88) The suggestions a typed term shows (up to 2 s), for the how-heard rule; [] when none.
  const listShown = async (typed: string): Promise<string[]> => {
    await input.fill("", { timeout: 10_000 });
    await input.pressSequentially(typed, { delay: 40, timeout: 10_000 });
    const sources = await suggestionsFor(page, input);
    const deadline = Date.now() + 2_000;
    while (Date.now() < deadline) {
      for (const source of sources) {
        const texts = (await source.allInnerTexts().catch(() => [] as string[])).map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
        if (texts.length > 0) return texts;
      }
      await page.waitForTimeout(250);
    }
    return [];
  };
  const candidates: string[] = [];
  // (Track 187) A State list may name US states by USPS code (Paylocity's State: "OR" for "Oregon"), or the reverse.
  const stateAlternate = geographyFallback === null && STATE_LABEL.test(streetLabelOf(field.label)) && !value.includes(",")
    ? usStateAlternate(value)
    : null;
  if (geographyFallback !== null) {
    // (Track 104) Only the first piece is typed into an Oracle geography list; the whole value is still what is matched.
    candidates.push(geographyFallback);
  } else {
    candidates.push(value);
    if (stateAlternate !== null && !candidates.includes(stateAlternate)) candidates.push(stateAlternate);
    const hyphenated = value.replace(/,\s*/g, " - ");
    if (hyphenated !== value) candidates.push(hyphenated);
    for (const term of promptSearchTerms(value)) {
      if (!candidates.includes(term)) candidates.push(term);
    }
    const city = value.includes(",") ? value.slice(0, value.indexOf(",")).trim() : "";
    if (city && !candidates.includes(city)) candidates.push(city);
  }
  let picked: { source: Locator; index: number; text: string } | null = null;
  for (const term of candidates) {
    // (Track 187) The state's other form is matched against itself ("or" takes the suggestion "OR"), never guessed.
    picked = await search(term, term === stateAlternate ? stateAlternate : value);
    if (picked) break;
  }
  if (!picked && isHearAboutQuestion(field.label)) {
    // (Track 88) The saved how-heard answer is not offered: the candidate's rule picks among what the searches show.
    const pooled: string[] = [];
    for (const term of HEAR_ABOUT_SEARCHES) {
      for (const text of await listShown(term)) if (!pooled.includes(text)) pooled.push(text);
    }
    const choice = pickListedHearAboutOption(pooled);
    if (choice) picked = await search(choice, choice);
  }
  if (!picked && !sawSuggestion && STREET_ADDRESS_LABEL.test(streetLabelOf(field.label))) {
    // A street-address box whose type-ahead offered nothing keeps the typed saved address (Oracle's Address Line 1,
    // Track 63); a box that offered suggestions none of which matched still pauses.
    try {
      await input.fill(value, { timeout: 10_000 });
      await page.keyboard.press("Escape").catch(() => undefined);
      await input.blur().catch(() => undefined);
      if ((await input.inputValue({ timeout: 5_000 })) === value) return;
    } catch {
      // Falls through to the pause below.
    }
  }
  if (!picked) {
    await input.fill("", { timeout: 5_000 }).catch(() => undefined);
    await page.keyboard.press("Escape").catch(() => undefined);
    await input.blur().catch(() => undefined);
    throw new FieldUnfillable(`no suggestion matched "${shown}"`);
  }
  // (Track 187) Paylocity's own Select: its list is drawn in the page body while open.
  const inputId = await input.evaluate((element) => element.id).catch(() => "");
  const citrusList = inputId ? page.locator(idSelector(`${inputId}-dropdown-list-container`)) : null;
  const citrus = citrusList !== null && (await citrusList.count().catch(() => 0)) > 0;
  await picked.source.nth(picked.index).click({ timeout: 5_000 });
  if (citrus && citrusList) {
    // (Track 187) A pick from Paylocity's Select is kept once its list is gone and the box (its input, or a single value
    // beside it) shows the picked text.
    const wantedText = choiceText(picked.text);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const open = await citrusList.first().isVisible().catch(() => false);
      const boxText = open ? "" : await input.evaluate((element) => {
        const own = (element as HTMLInputElement).value.trim();
        if (own) return own;
        let node: Element | null = element.parentElement;
        for (let depth = 0; node && depth < 4 && node !== document.body; depth += 1, node = node.parentElement) {
          if (Array.from(node.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((other) => other !== element)) break;
          const shown = node.querySelector('[class*="single-value"], [class*="singleValue"]');
          if (shown) return (shown.textContent ?? "").trim();
        }
        return "";
      }).catch(() => "");
      if (!open && boxText && choiceText(boxText) === wantedText) return;
      await page.waitForTimeout(200);
    }
    throw new FieldUnfillable("the site did not keep the suggestion");
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const kept = await input.evaluate((element) => {
      const single = element.closest('[class*="select__control"]')?.querySelector('[class*="single-value"]');
      if (single) return (single.textContent ?? "").trim() !== "";
      // (Track 184) react-select without a classNamePrefix (Paylocity) shows a pick as a `css-…-singleValue` element beside
      // its input, which stays empty: the first single value within four ancestors, stopping at another input, list, or text area.
      let node: Element | null = element.parentElement;
      for (let depth = 0; node && depth < 4 && node !== document.body; depth += 1, node = node.parentElement) {
        if (Array.from(node.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((other) => other !== element)) break;
        const shown = node.querySelector('[class*="single-value"], [class*="singleValue"]');
        if (shown) return (shown.textContent ?? "").trim() !== "";
      }
      return (element as HTMLInputElement).value.trim() !== "";
    }).catch(() => false);
    if (kept) {
      // (Track 104) Oracle now fills the lists above this one from the chosen row.
      if (geography) await settleOracleGeography(page);
      return;
    }
    await page.waitForTimeout(200);
  }
  throw new FieldUnfillable("the site did not keep the suggestion");
}

/**
 * (Track 211) Clicks a list's input. A react-select input (inside `[class*="select__control"]`) is clicked first; when that
 * click fails (Pinpoint's placeholder covers its input: "… react-select__placeholder … intercepts pointer events"), the
 * react-select control is clicked instead, which opens the list as a click on the input would. Any other control is
 * clicked as before, with the full timeout.
 */
async function clickReactSelectInput(control: Locator, timeout: number): Promise<void> {
  const box = control.locator('xpath=ancestor::*[contains(@class, "select__control")][1]');
  if ((await box.count().catch(() => 0)) !== 1) {
    await control.click({ timeout });
    return;
  }
  try {
    await control.click({ timeout: Math.min(timeout, 1_500) });
  } catch {
    await box.click({ timeout });
  }
}

/** Opens a react-select list, reads its options, and closes it. Opening a list saves nothing. Never throws. (Track 211) Options drawn without role="option" (Pinpoint's) are read too. */
async function readComboboxOptions(page: Page, scope: Page | Locator, id: string): Promise<string[]> {
  try {
    await clickReactSelectInput(scope.locator(idSelector(id)).first(), 3_000);
    const escaped = id.replace(/["\\]/g, "\\$&");
    // Only the opened list's options: other listboxes on the page (Greenhouse's phone-country
    // picker keeps one in the DOM) are not this question's options.
    const options = page.locator(`[id^="react-select-${escaped}-option-"], [class*="select__menu"] [role="option"], [class*="select__menu"] [class*="select__option"]`).filter({ visible: true });
    // Greenhouse's School, Degree, and Discipline lists load their first page from its catalog.
    const wait = /^(?:school|degree|discipline)--\d+$/.test(id) ? 5_000 : 1_500;
    await options.first().waitFor({ state: "visible", timeout: wait }).catch(() => undefined);
    const texts = (await options.allInnerTexts()).map((text) => text.trim()).filter(Boolean).slice(0, BROWSER_FIELD_OPTIONS_MAX);
    await page.keyboard.press("Escape").catch(() => undefined);
    return texts;
  } catch {
    await page.keyboard.press("Escape").catch(() => undefined);
    return [];
  }
}

/** The ids an ARIA list control names for its listbox: aria-controls and aria-owns on it or its ancestors up to 3 levels (Octuple sets aria-owns on its wrapper while open). Runs in the page. */
function listboxIdsIn(element: Element): string[] {
  const ids: string[] = [];
  let node: Element | null = element;
  for (let depth = 0; node && depth <= 3; depth += 1, node = node.parentElement) {
    for (const attribute of ["aria-controls", "aria-owns"]) {
      for (const id of (node.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
  }
  return ids;
}

/**
 * A click on a bare ARIA list's control or option (never react-select, a
 * native select, a radio, Ashby, Workday, or a submit control). A trusted
 * click first. When it times out (something covers the form: Eightfold's
 * welcome dialog on load, or whatever kept every trusted list click from
 * landing after the resume upload on Lockheed Martin run <run id>, Track 37),
 * a site announcement is closed when that is safe (announcement-dialog.ts)
 * and the trusted click is tried once more. Still blocked: a visible
 * CAPTCHA or other site check, or a modal dialog still shown, makes the field
 * unfillable, so a safeguard is never clicked through; otherwise the click is
 * dispatched to the element itself. Other errors are thrown as they are.
 * (Track 148) `landed`, given for an option click, says whether the control
 * now shows the option it did not show before the click: on APEX Analytix run
 * 12239918 Rippling's "Résumé parsing was successful." toast covered the race
 * list's last option for about 4.5 s, the trusted click went through as its
 * 5 s ran out, and the list closed, so the dispatched click waited 30 s on an
 * option already gone. A landed click is never followed by another click, an
 * option's dispatched click waits at most 5 s, and a dispatch that times out
 * counts when the control shows the option.
 */
async function clickBareList(page: Page, target: Locator, timeoutMs: number, landed?: () => Promise<boolean>): Promise<void> {
  try {
    await target.click({ timeout: timeoutMs });
    return;
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
  }
  // (Track 148) A trusted click that timed out can still have landed in its last moment.
  if (landed && await landed()) return;
  if (await dismissAnnouncementDialog(page)) {
    try {
      await target.click({ timeout: 3_000 });
      return;
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
    }
    if (landed && await landed()) return;
  }
  await ensureNameShim(page);
  if (await page.evaluate(findVisibleChallengeIn)) throw new FieldUnfillable("a site check covers the form");
  if (await page.evaluate(visibleModalDialogIn)) throw new FieldUnfillable(COVERING_DIALOG_REASON);
  try {
    // (Track 148) An option's dispatched click waits at most 5 s: an option already gone never appears again.
    await target.dispatchEvent("click", undefined, landed ? { timeout: 5_000 } : undefined);
  } catch (error) {
    if (landed && error instanceof Error && error.name === "TimeoutError" && await landed()) return;
    throw error;
  }
}

/** (Track 103) At most this many options of a bare ARIA list are kept: Oracle's lists fetch at most 500 rows. */
const ARIA_LIST_READ_CAP = 500;

/** (Track 104) Oracle CE's loading placeholder: drawn in place of a dependent address list's input while Oracle fills that list from a row chosen in a lower list (public CE bundle 2607.26, cx-select `isPreValueLoading`). */
const ORACLE_GEOGRAPHY_LOADING = '.cx-select--loading[role="progressbar"]';

/**
 * (Track 104) After a row of an Oracle geography list is chosen, Oracle sets the lists above it from the row (a ZIP row sets
 * City, County, and State) and draws a loading placeholder in place of each of their inputs until it has looked them up.
 * Waits up to 1 s for a placeholder to appear, then up to 15 s until none is shown. Never throws.
 */
async function settleOracleGeography(page: Page): Promise<void> {
  const loading = page.locator(ORACLE_GEOGRAPHY_LOADING);
  await loading.first().waitFor({ state: "attached", timeout: 1_000 }).catch(() => undefined);
  await loading.first().waitFor({ state: "detached", timeout: 15_000 }).catch(() => undefined);
}

/** (Track 104) "geography": an Oracle CE dependent address list (a cx-select-input named postalCode, city, region1–3, or addlAddressAttribute1–5, captured 2026-11-27/29); "maps": Oracle Maps' Address Line 1 address search (cx-select-input--auto-suggest); otherwise "other". Runs in the page. */
function oracleAddressBoxIn(element: Element): "geography" | "maps" | "other" {
  if (!(element instanceof HTMLInputElement) || !element.classList.contains("cx-select-input")) return "other";
  if (element.classList.contains("cx-select-input--auto-suggest")) return "maps";
  return /^(?:postalCode|city|region[1-3]|addlAddressAttribute[1-5])$/.test(element.name) ? "geography" : "other";
}

/**
 * Opens a bare ARIA list (Eightfold's Octuple Select) with clickBareList,
 * reads its options, and closes it: the visible `role="option"` items (or the
 * `role="gridcell"` items of Oracle's grid release, Track 103) of the listbox its
 * aria-controls/aria-owns names (on it or its ancestors), else the `role="option"` items of the one
 * visible `role="listbox"` on the page. (Track 187) That page-wide listbox is never one marked `aria-hidden="true"`
 * (or inside such an element) or drawn inside a `role="combobox"` element (a react-widgets list just closed stays
 * drawn), and an editable `aria-autocomplete` type-ahead naming a list that is not on the page has none (Paylocity's
 * Address Line 1 read another list's options, run <run id>). Then Escape, the focus leaves the
 * active element, and up to 1 s for the list to hide. Opening a list saves
 * nothing. Never throws.
 */
async function readAriaListOptions(page: Page, control: Locator): Promise<string[]> {
  try {
    await clickBareList(page, control, 3_000);
    let texts: string[] = [];
    let listbox: Locator | null = null;
    const deadline = Date.now() + 1_500;
    while (Date.now() < deadline) {
      const ids = await control.evaluate(listboxIdsIn).catch(() => [] as string[]);
      for (const id of ids) {
        const owner = page.locator(idSelector(id));
        const options = owner.locator('[role="option"], [role="gridcell"]').filter({ visible: true });
        if ((await options.count().catch(() => 0)) > 0) {
          listbox = owner.first();
          texts = await options.allInnerTexts();
          break;
        }
      }
      // (Track 187) An editable type-ahead naming a list that is not on the page (Paylocity's Address Line 1 draws its
      // suggestion list only once something is typed) has no page-wide fallback: another list is never its options.
      const ownListAbsent = !listbox && await control.evaluate((element, named) => element instanceof HTMLInputElement && !element.readOnly
        && /^(?:list|both)$/i.test(element.getAttribute("aria-autocomplete") ?? "")
        && named.length > 0 && named.every((id) => !document.getElementById(id)), ids).catch(() => false);
      if (!listbox && !ownListAbsent) {
        const visible = page
          .locator('[role="listbox"]:not([aria-hidden="true"]):not([aria-hidden="true"] [role="listbox"]):not([role="combobox"] [role="listbox"])')
          .filter({ visible: true });
        if ((await visible.count().catch(() => 0)) === 1) {
          const options = visible.locator('[role="option"]').filter({ visible: true });
          if ((await options.count().catch(() => 0)) > 0) {
            listbox = visible.first();
            texts = await options.allInnerTexts();
          }
        }
      }
      if (listbox) break;
      await page.waitForTimeout(150);
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    await ensureNameShim(page);
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    }).catch(() => undefined);
    if (listbox) await listbox.waitFor({ state: "hidden", timeout: 1_000 }).catch(() => undefined);
    return texts.map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, ARIA_LIST_READ_CAP);
  } catch {
    await page.keyboard.press("Escape").catch(() => undefined);
    return [];
  }
}

/**
 * Picks one option of a react-select list or a bare ARIA list and checks that
 * the control shows it. Greenhouse's phone-country list shows only the chosen
 * country's dialing code ("+1" for "United States +1"), which counts as
 * showing that option. A react-select multi-select ("mark all that apply")
 * shows the choice as a chip, which counts as showing it. A bare ARIA list
 * (Eightfold's Octuple Select, Rippling's searchable select) is opened and its
 * option clicked with clickBareList; its option is looked up in the listbox
 * it names (a "…"-clipped option by its prefix; in Oracle's grid release a
 * `role="gridcell"` of that listbox, Track 103), and an editable one that does
 * not show the option on opening is searched by typing it. A bare list counts
 * as having kept the option when bareListShowsOption says so; one already
 * showing it (not a bare dialing code) is not chosen again, and one that did
 * not keep it is closed before it is reported unfillable (Track 103).
 * (Track 148) An option click that timed out counts when the control has
 * changed to show the option (clickBareList's `landed`).
 * (Track 187) An input-less list shows its choice as its text outside any
 * listbox or option drawn inside it (Paylocity's react-widgets DropdownList:
 * the choice in `.rw-input`, its `ul role="listbox"` inside the widget), and a
 * lone "--" is no choice.
 */
async function chooseComboboxOption(page: Page, control: Locator, field: BrowserField, option: string): Promise<void> {
  await ensureNameShim(page).catch(() => undefined);
  const shown = () => control.evaluate((element) => {
    const box = element.closest('[class*="select__control"]');
    return {
      single: box?.querySelector('[class*="single-value"]')?.textContent?.trim() ?? "",
      multi: Array.from(box?.querySelectorAll('[class*="multi-value__label"]') ?? []).map((chip) => chip.textContent?.trim() ?? ""),
      // A bare ARIA list (Eightfold's Octuple Select) shows the chosen option's text as the input's value; (Track 151)
      // Rippling's input-less `div role="combobox"` shows it as its own text, which reads empty while it shows only its
      // aria-label or a "Select" placeholder. (Track 187) Only its text outside a listbox or option drawn inside it:
      // Paylocity's react-widgets DropdownList shows its choice in `.rw-input` and draws its `ul role="listbox"` inside
      // the widget; a lone "--" is no choice.
      value: element instanceof HTMLInputElement
        ? element.value.replace(/\s+/g, " ").trim()
        : !box && element.getAttribute("role") === "combobox" && !(element instanceof HTMLSelectElement)
          && !(element instanceof HTMLTextAreaElement) && !(element instanceof HTMLButtonElement)
          ? (() => {
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            let outside = "";
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const list = node.parentElement?.closest('[role="listbox"], [role="option"]');
              if (list && element.contains(list) && list !== element) continue;
              outside += node.textContent ?? "";
            }
            const text = outside.replace(/\s+/g, " ").trim();
            const aria = (element.getAttribute("aria-label") ?? "").replace(/\s+/g, " ").trim();
            return text === aria || /^(?:select|select\s*(?:\.\.\.|…)|choose(?: one)?|please select|-{1,4})$/i.test(text) ? "" : text;
          })()
          : ""
    };
  });
  // Already chosen: react-select hides chosen options from a multi menu.
  if ((await shown()).multi.includes(option)) return;
  // React-select keeps its own path; only a bare ARIA list (an input, or (Track 151) Rippling's input-less div) gets
  // clickBareList and the typing fallback.
  const bare = await control.evaluate((element) => element.getAttribute("role") === "combobox" && !element.closest('[class*="select__control"]')
    && (element instanceof HTMLInputElement || !(element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement
      || element instanceof HTMLButtonElement))).catch(() => false);
  await ensureNameShim(page).catch(() => undefined);
  const geography = (await control.evaluate(oracleAddressBoxIn).catch(() => "other")) === "geography";
  if (bare) {
    // (Track 103) A bare list already showing the option (or an Oracle geography row's first piece) is not chosen again:
    // Oracle may clear its dependent lists when a parent is set again. A bare dialing code is still chosen explicitly.
    const current = (await shown().catch(() => null))?.value ?? "";
    if (bareListShowsOption(current, option) && !/^\+\d{1,4}$/.test(current)) return;
  }
  await settleOpenMenus(page);
  if (bare) await clickBareList(page, control, 5_000);
  else await clickReactSelectInput(control, 5_000);
  // A list that loads its options (Greenhouse's Degree catalog) shows them a moment after opening; Oracle's grid release draws gridcells.
  await page.locator('[role="option"], [role="gridcell"], [class*="select__option"]').filter({ visible: true }).first()
    .waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
  // A bare ARIA list's option is looked up in the listbox it names, so another open list's same-named option is never clicked.
  const ownListboxOf = () => control.evaluate((element) => {
    if (element.closest('[class*="select__control"]')) return null;
    const ids: string[] = [];
    let node: Element | null = element;
    for (let depth = 0; node && depth <= 3; depth += 1, node = node.parentElement) {
      for (const attribute of ["aria-controls", "aria-owns"]) {
        for (const id of (node.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids.find((id) => {
      const owner = document.getElementById(id);
      return Boolean(owner && owner.getClientRects().length > 0 && getComputedStyle(owner).visibility !== "hidden");
    }) ?? null;
  }).catch(() => null);
  const wanted = choiceText(option);
  const clipped = wanted.endsWith("…") ? wanted.slice(0, -1).trimEnd() : null;
  const optionIn = async (listboxId: string | null): Promise<Locator | null> => {
    const scope = listboxId ? page.locator(idSelector(listboxId)) : page;
    const byRole = scope.getByRole("option", { name: option, exact: true });
    if ((await byRole.count()) > 0) return byRole.first();
    if (listboxId !== null) {
      // (Track 103) Oracle's grid release: the option is a gridcell of the listbox the control names (never page-wide).
      const cell = scope.getByRole("gridcell", { name: option, exact: true });
      if ((await cell.count()) > 0) return cell.first();
    }
    if (bare && clipped) {
      // Recognition clipped a long option with "…": the first option it starts.
      const options = scope.locator('[role="option"], [role="gridcell"]').filter({ visible: true });
      const texts = await options.allInnerTexts().catch(() => [] as string[]);
      const index = texts.findIndex((text) => choiceText(text).startsWith(clipped));
      if (index >= 0) return options.nth(index);
    }
    return null;
  };
  let target = await optionIn(await ownListboxOf());
  if (!target && bare) {
    // (Track 151) Only an input that is not read-only is typed into; an input-less list (a div) never is.
    const editable = await control.evaluate((element) => element instanceof HTMLInputElement && !element.readOnly).catch(() => false);
    if (editable) {
      // An editable list that does not show the option on opening is searched for it.
      await control.fill("", { timeout: 5_000 });
      await control.pressSequentially(option.replace(/…$/, "").trimEnd(), { delay: 40, timeout: 10_000 });
      const deadline = Date.now() + 3_000;
      while (!target && Date.now() < deadline) {
        target = await optionIn(await ownListboxOf());
        if (!target) await page.waitForTimeout(200);
      }
    }
    if (!target) {
      await page.keyboard.press("Escape").catch(() => undefined);
      await control.blur().catch(() => undefined);
      throw new FieldUnfillable("the option was not found");
    }
  }
  target ??= page.locator('[class*="select__option"]').filter({ hasText: new RegExp(`^\\s*${option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) }).first();
  if (bare) {
    // (Track 148) What the control showed before the option click: a click that timed out counts as landed only when the control has changed to show the option.
    const before = (await shown().catch(() => null))?.value ?? "";
    const landed = async (): Promise<boolean> => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const value = (await shown().catch(() => null))?.value ?? "";
        if (value && value !== before && bareListShowsOption(value, option)) return true;
        if (attempt < 4) await page.waitForTimeout(200).catch(() => undefined);
      }
      return false;
    };
    await clickBareList(page, target, 5_000, landed);
  } else await target.click({ timeout: 5_000 });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { single, multi, value } = await shown();
    if (single === option || (/^\+\d{1,4}$/.test(single) && option.endsWith(` ${single}`))) return;
    if (multi.includes(option)) {
      // A multi menu stays open after a choice.
      await page.keyboard.press("Escape").catch(() => undefined);
      return;
    }
    // A bare list shows the option, its "…"-clipped prefix, only its dialing code ("+1" for "United States (+1)" or
    // Oracle's "+1 (United States)"), or only its first comma piece (Oracle's geography lists, Track 103).
    if (value && bareListShowsOption(value, option)) {
      // (Track 104) Oracle now fills the lists above this one from the chosen row.
      if (geography) await settleOracleGeography(page);
      return;
    }
    await page.waitForTimeout(200);
  }
  if (bare) {
    // (Track 103) The list is closed, as when its option is not found, so its options never count as the next field's suggestions.
    await page.keyboard.press("Escape").catch(() => undefined);
    await control.blur().catch(() => undefined);
    throw new FieldUnfillable("the site did not keep the choice");
  }
  throw new Error(`"${field.label}" did not accept the option.`);
}

/**
 * Fields the page marks invalid under `root`, with their labels and the
 * site's error texts, in document order (at most 30). Reads controls with
 * `aria-invalid="true"` and shown error elements: Greenhouse's `<id>-error`
 * and `.helper-text--error`, and error-classed elements inside Ashby's and
 * Lever's field containers (selectors derived from public markup, not
 * verified live; a miss only turns field errors into an unknown outcome).
 * (Track 235) Also reads Pinpoint's validation summary lines ("Please select
 * at least 1 option to the question '<title>'.", matched to the question
 * mount with that title, or with no ref when none matches) and a generic
 * "<question> is required" or "<question> can't be blank" line only when it
 * names a question on the page whose control is empty.
 * Runs in the page, so every helper is declared here.
 */
function readInvalidFieldsIn(root: Element): InvalidField[] {
  const TOKEN = /^(?:g-recaptcha-response|h-captcha-response|cf-turnstile-response)(?:-\d+)?$/i;
  const MARKER = /\s*(?:[*∗✱＊]+|\(required\))\s*$/i;
  const CONTROL = "input, textarea, select";
  const CONTAINER = ".ashby-application-form-field-entry, .application-question, .field-wrapper";
  const ERROR_ELEMENTS = '[id$="-error"], .helper-text--error, .ashby-application-form-field-entry [class*="error" i], .application-question [class*="error" i]';
  const collapse = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  const shown = (element: Element): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const textOf = (element: Element | null | undefined): string => (element ? collapse((element as HTMLElement).innerText ?? element.textContent) : "");
  const isField = (element: Element | null | undefined): element is Element => {
    if (!element || !element.matches(CONTROL)) return false;
    if (element instanceof HTMLInputElement && ["hidden", "submit", "button", "reset", "image"].includes(element.type)) return false;
    const input = element as HTMLInputElement;
    return !(TOKEN.test(input.name ?? "") || TOKEN.test(input.id ?? ""));
  };
  const unstar = (text: string): string => {
    let value = text;
    for (let guard = 0; guard < 3 && MARKER.test(value); guard += 1) value = value.replace(MARKER, "").trim();
    return value.slice(0, 200);
  };
  const labelOf = (control: Element): string => {
    const labelledBy = collapse((control.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)
      .map((id) => textOf(document.getElementById(id))).join(" "));
    if (labelledBy) return unstar(labelledBy);
    const aria = collapse(control.getAttribute("aria-label"));
    if (aria) return unstar(aria);
    if (control.id) {
      const forLabel = textOf(document.querySelector(`label[for="${CSS.escape(control.id)}"]`));
      if (forLabel) return unstar(forLabel);
    }
    const legend = textOf(control.closest("fieldset")?.querySelector("legend"));
    if (legend) return unstar(legend);
    const wrapping = textOf(control.closest("label"));
    if (wrapping) return unstar(wrapping);
    return unstar(collapse((control as HTMLInputElement).name));
  };
  const errorLike = (element: Element): boolean => {
    const className = typeof (element as HTMLElement).className === "string" ? (element as HTMLElement).className : element.getAttribute("class") ?? "";
    return element.id.endsWith("-error") || /error/i.test(className) || element.getAttribute("role") === "alert";
  };
  const describedError = (control: Element): string => {
    const ids = [
      ...(control.getAttribute("aria-errormessage") ?? "").split(/\s+/),
      ...(control.getAttribute("aria-describedby") ?? "").split(/\s+/),
      control.id ? `${control.id}-error` : ""
    ].filter(Boolean);
    for (const id of ids) {
      const element = document.getElementById(id);
      if (!element || !errorLike(element) || !shown(element)) continue;
      const text = textOf(element);
      if (text) return text.slice(0, 200);
    }
    return "";
  };
  const containerError = (control: Element): string => {
    const container = control.closest(CONTAINER);
    if (!container) return "";
    for (const element of Array.from(container.querySelectorAll('[class*="error" i], [id$="-error"]'))) {
      if (element.matches(CONTROL) || element.querySelector(CONTROL) || !shown(element)) continue;
      const text = textOf(element);
      if (text && text.length <= 200) return text;
    }
    return "";
  };
  const found: Array<InvalidField & { element: Element }> = [];
  const seen = new Set<string>();
  const add = (control: Element, error: string): void => {
    const ref = control.id || (control as HTMLInputElement).name || control.getAttribute("data-ia-control") || null;
    const label = labelOf(control) || "Unnamed field";
    const key = ref ?? label;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ ref, label, error: error || "The site marked this field invalid.", element: control });
  };
  for (const control of Array.from(root.querySelectorAll('[aria-invalid="true"]'))) {
    if (!isField(control)) continue;
    add(control, describedError(control) || containerError(control));
  }
  for (const element of Array.from(root.querySelectorAll(ERROR_ELEMENTS))) {
    if (element.matches(CONTROL) || element.querySelector(CONTROL) || !shown(element)) continue;
    const text = textOf(element);
    if (!text) continue;
    let control: Element | null = null;
    if (element.id) {
      control = Array.from(root.querySelectorAll("[aria-describedby], [aria-errormessage]")).find((candidate) =>
        (candidate.getAttribute("aria-describedby") ?? "").split(/\s+/).includes(element.id)
        || candidate.getAttribute("aria-errormessage") === element.id) ?? null;
      if (!control && element.id.endsWith("-error")) control = document.getElementById(element.id.slice(0, -6));
    }
    if (!control) {
      control = Array.from(element.closest(CONTAINER)?.querySelectorAll(CONTROL) ?? []).find((candidate) => isField(candidate)) ?? null;
    }
    if (isField(control)) add(control, text.slice(0, 200));
  }
  // (Track 106) Oracle CE marks a question it refused with `input-row--invalid` and a `.input-row__validation` note ("This
  // info is required. (1 out of 5 issues)"); a pill question has no control, so it is named by its row's label and the
  // field id collectControlsIn gave it (its list's data-ia-pill-group, or the row's unread-question tag).
  for (const row of Array.from(root.querySelectorAll(".input-row.input-row--invalid"))) {
    if (!shown(row)) continue;
    const note = Array.from(row.querySelectorAll(".input-row__validation")).find((element) => shown(element) && textOf(element));
    if (!note) continue;
    const error = textOf(note).slice(0, 200);
    const control = Array.from(row.querySelectorAll(CONTROL)).find((candidate) => isField(candidate));
    if (control) {
      add(control, error);
      continue;
    }
    const label = Array.from(row.querySelectorAll("label.input-row__label")).find((candidate) => candidate.closest(".input-row") === row);
    const tag = row.getAttribute("data-ia-control");
    // "unread-question-" is a copy of form-recognition.ts UNREAD_QUESTION_ID_PREFIX (this runs in the page).
    const ref = row.querySelector("[data-ia-pill-group]")?.getAttribute("data-ia-pill-group") || (tag ? `unread-question-${tag}` : null);
    const text = unstar(textOf(label ?? null)) || "Unnamed field";
    const key = ref ?? text;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ ref, label: text, error, element: row });
  }
  // (Track 235) Pinpoint re-renders the form after a POST it refused with a summary at the top and no field marked
  // invalid: "Please select at least 1 option to the question '<title>'." names a question (its quote may be clipped
  // with "…"). Such a line names the Pinpoint question mount with that title (by the field id collectControlsIn gave its
  // control), else it is kept with no ref (a site-error safeguard). A generic "<question> is required" or "<question>
  // can't be blank" line counts only when it names a question on the page whose control is empty; "Yes / no answers to
  // questions can't be blank." names none and is ignored.
  const PINPOINT_QUESTION = '[id^="Shared::Form::Questions::"]';
  // Copy of unsubmitted-evidence.ts PINPOINT_VALIDATION_LINE (this runs in the page).
  const PINPOINT_LINE = /^Please select at least (?:1|one) options? to the question\s+['‘’"“](.+)['’"”]\s*\.?$/i;
  const REQUIRED_LINE = /^['‘’"“]?(.{2,300}?)['’"”]?\s+(?:is required|is a required (?:field|question)|can(?:'|’)t be blank|cannot be blank|must be (?:answered|selected|completed|filled in|filled out))\s*\.?$/i;
  const norm = (text: string): string => collapse(text).replace(/[\s*:.]+$/, "").toLowerCase();
  /** Copy of collectControlsIn's pinpointQuestionOf title rule (this runs in the page). */
  const pinpointTitle = (block: Element): string => {
    const shownTitle = textOf(block.querySelector(".external-form__label--title"));
    if (shownTitle) return shownTitle;
    const script = document.querySelector(`script.js-react-on-rails-component[data-dom-id="${CSS.escape(block.id)}"]`);
    if (!script) return "";
    try {
      const props = JSON.parse(script.textContent ?? "") as { questionDetails?: { title?: unknown } } | null;
      const title = props?.questionDetails?.title;
      return typeof title === "string" ? collapse(title) : "";
    } catch {
      return "";
    }
  };
  /** The field id collectControlsIn gives the mount's control: a radio or same-name checkbox name, a list's or box's id or name, or the unread-question tag. */
  const blockRef = (block: Element): string | null => {
    const radio = block.querySelector('input[type="radio"][name]') as HTMLInputElement | null;
    if (radio) return radio.name;
    const boxes = Array.from(block.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    if (boxes.length >= 2 && boxes[0]!.name && boxes.every((box) => box.name === boxes[0]!.name)) return boxes[0]!.name;
    const list = block.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    if (list && (list.id || list.name)) return list.id || list.name;
    const control = Array.from(block.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]), textarea, select'))
      .find((candidate) => !(candidate instanceof HTMLSelectElement && !candidate.name && candidate.getClientRects().length === 0)) as HTMLInputElement | undefined;
    if (control && (control.id || control.name)) return control.id || control.name;
    const tag = block.getAttribute("data-ia-control");
    // "unread-question-" is a copy of form-recognition.ts UNREAD_QUESTION_ID_PREFIX (this runs in the page).
    return tag ? `unread-question-${tag}` : null;
  };
  /** Whether a Pinpoint mount's control holds no answer. */
  const blockEmpty = (block: Element): boolean => {
    if (block.querySelector('input[type="radio"]:checked, input[type="checkbox"]:checked')) return false;
    if (block.querySelector('[class*="single-value"], [class*="multi-value"]')) return false;
    return !Array.from(block.querySelectorAll('input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([role="combobox"]), textarea, select'))
      .some((control) => collapse((control as HTMLInputElement).value) !== "");
  };
  /** Whether a field control holds no answer (radios and checkboxes by name). */
  const controlEmpty = (control: Element): boolean => {
    if (control instanceof HTMLInputElement && (control.type === "radio" || control.type === "checkbox")) {
      if (!control.name) return !control.checked;
      return !Array.from(document.getElementsByName(control.name)).some((other) => (other as HTMLInputElement).checked);
    }
    return collapse((control as HTMLInputElement).value) === "";
  };
  const controlRef = (control: Element): string | null => {
    const input = control as HTMLInputElement;
    if (input instanceof HTMLInputElement && (input.type === "radio" || input.type === "checkbox") && input.name) return input.name;
    return input.id || input.name || control.getAttribute("data-ia-control") || null;
  };
  const blocks = Array.from(root.querySelectorAll(PINPOINT_QUESTION));
  const pushLine = (ref: string | null, label: string, line: string, element: Element): void => {
    const key = ref ?? label;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ ref, label, error: line.slice(0, 200), element });
  };
  const summaryLines = [...new Set(((root as HTMLElement).innerText ?? "").split("\n").map((line) => collapse(line)).filter(Boolean))];
  for (const line of summaryLines) {
    const pinpointLine = PINPOINT_LINE.exec(line);
    if (pinpointLine) {
      const question = pinpointLine[1]!;
      const wanted = norm(question);
      let block = blocks.find((candidate) => norm(pinpointTitle(candidate)) === wanted) ?? null;
      if (!block && /(?:…|\.\.\.)$/.test(question.trim())) {
        const start = norm(question.trim().replace(/(?:…|\.\.\.)$/, ""));
        const matches = start ? blocks.filter((candidate) => norm(pinpointTitle(candidate)).startsWith(start)) : [];
        if (matches.length === 1) block = matches[0]!;
      }
      if (block) pushLine(blockRef(block), unstar(pinpointTitle(block)), line, block);
      else pushLine(null, unstar(question), line, root);
      continue;
    }
    const requiredLine = REQUIRED_LINE.exec(line);
    if (!requiredLine) continue;
    const wanted = norm(requiredLine[1]!);
    if (!wanted) continue;
    const block = blocks.find((candidate) => norm(pinpointTitle(candidate)) === wanted);
    if (block) {
      if (blockEmpty(block)) pushLine(blockRef(block), unstar(pinpointTitle(block)), line, block);
      continue;
    }
    const control = Array.from(root.querySelectorAll(CONTROL)).find((candidate) => isField(candidate) && norm(labelOf(candidate)) === wanted);
    if (control && controlEmpty(control)) pushLine(controlRef(control), labelOf(control), line, control);
  }
  found.sort((a, b) => (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return found.slice(0, 30).map(({ ref, label, error }) => ({ ref, label, error }));
}

/** Visible alert and error texts, deduplicated and clipped. Runs in the page. */
function readAlertTextIn(): string {
  const texts: string[] = [];
  const docTitle = (document.title ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const headings = Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]'))
    .map((h) => ((h as HTMLElement).innerText ?? h.textContent ?? "").replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean);

  for (const element of Array.from(document.querySelectorAll('[role="alert"], [aria-live="assertive"], [id$="-error"], .error, .error-message, .flash-error'))) {
    if (element.getClientRects().length === 0) continue;
    const text = ((element as HTMLElement).innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;

    const isExplicitError =
      Boolean(element.id && element.id.endsWith("-error")) ||
      element.matches('.error, .error-message, .flash-error, [id$="-error"]');

    const hasErrorKeyword = /\b(?:error|errors|problem|failed|failure|invalid|required|sorry|unable|cannot|denied|wrong|rejected|unsuccessful|already applied|deadline|closed)\b/i.test(text);

    if (!isExplicitError && !hasErrorKeyword) {
      if (element.matches('h1, h2, h3, h4, h5, h6, header, [role="heading"], [role="banner"]') || element.closest('header, [role="banner"]')) {
        continue;
      }
      if (/^(?:apply\s*[-–—:]|application\s*[-–—:]|job\s+application\s*[-–—:]|apply$|application$)/i.test(text)) {
        continue;
      }
      const lower = text.toLowerCase();
      if (docTitle && (docTitle === lower || docTitle.startsWith(lower) || lower.startsWith(docTitle) || (docTitle.length > 5 && (docTitle.includes(lower) || lower.includes(docTitle))))) {
        continue;
      }
      if (headings.some((h) => h === lower || (h.length > 5 && (h.includes(lower) || lower.includes(h))))) {
        continue;
      }
    }

    if (!texts.includes(text)) texts.push(text);
  }
  return texts.join(" ").slice(0, 300);
}

/** The text of the first shown post-submit success container (Ashby's, Dover's MUI alert/snackbar, or status toast), collapsed and clipped; "" when none. Runs in the page. */
function readSuccessTextIn(): string {
  const SELECTORS = [
    ".ashby-application-form-success-container",
    '[data-testid="application-form-success"]',
    ".MuiAlert-standardSuccess",
    ".MuiAlert-colorSuccess",
    ".MuiSnackbar-root",
    '[data-testid="toast"]',
    '[role="status"]'
  ].join(", ");
  for (const element of Array.from(document.querySelectorAll(SELECTORS))) {
    if (element.getClientRects().length === 0) continue;
    const className = typeof (element as HTMLElement).className === "string" ? (element as HTMLElement).className : element.getAttribute("class") ?? "";
    if (/error|danger|invalid|refused/i.test(className)) continue;
    const text = ((element as HTMLElement).innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (element.matches(".ashby-application-form-success-container, .MuiAlert-standardSuccess, .MuiAlert-colorSuccess, [data-testid='application-form-success']")) {
      return text.slice(0, 2_000);
    }
    if (/\b(applied|submitted|received|thanks|thank you|success|sent)\b/i.test(text)) {
      return text.slice(0, 2_000);
    }
  }
  return "";
}

/**
 * Handshake lists an attached document as its file name followed by a
 * "Preview document" link, on the same line or the line before.
 */
export function attachedNamesFromText(text: string): string[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.flatMap((line, index) => {
    const match = line.match(/^(.*?)\s*Preview document\b/);
    if (!match) return [];
    const sameLine = match[1]!.trim();
    if (sameLine) return [sameLine];
    return index > 0 ? [lines[index - 1]!] : [];
  });
}

/**
 * Reads the form's controls in the page. Runs inside the page, so every
 * helper and pattern is declared here. Labels come from aria-labelledby,
 * aria-label, label[for], a wrapping label (its own label element first, as
 * Lever's `.application-label`), then the question text near the control
 * (Ashby's question title, Lever's custom-question label, Dover's sibling
 * `styles__FormLabel-…` div, matched by a case-sensitive "FormLabel" class),
 * and placeholder and name last. An option's own label (a label holding
 * exactly one radio or checkbox, as MUI's "Yes" option) and aria-hidden text
 * are never a question's label, and an upload's walk for a nearby label stops
 * at an ancestor that holds another question's control. Every source drops invisible characters (Dover's outlined inputs
 * carry a notched-outline legend holding only U+200B, which is skipped like
 * an empty one) and counts as empty when it is a bare UUID; a name holding a
 * UUID (Dover's custom questions) never labels a control. The order of the
 * sources is unchanged. Label text skips nested controls, live regions, status and
 * listbox widgets, and hidden elements, so "Current location ✱No location
 * found…Loading" reads "Current location ✱". Text inside a button or link
 * (Oracle JET's "Discard" label span) never labels a control, and button or
 * reset inputs and controls with a button, link, menu item, or tab role are
 * not fields. An upload whose own label only
 * says "Attach" takes its group's label. React-select lists become one select
 * (options are read by opening them), radios sharing a name and checkbox
 * groups become one question, type-ahead inputs are marked `autocomplete`, a
 * bare ARIA combobox input (not react-select, a datalist, a location box, or a
 * "Start typing..." box) is marked `listbox` with the value it shows (its list
 * is read by opening it), a wrapping label's aria-labelledby labels its
 * control (Rippling's uploads), and
 * react-select's hidden required inputs, Ashby's "Autofill from resume" parser
 * input (its pane, its survey-form uploader, or its input root), a resume-autofill drop zone's input (a `role="button"` box whose text
 * says "autofill", as Dover's), and the CAPTCHA token field are not controls. Ashby's Yes/No button
 * pairs are read as one radio question, its `_required` question-title class
 * marks a question required (single- and multi-choice questions, which Ashby
 * draws without the field-entry wrapper, take it from the radio or checkbox
 * group's title), a short Ashby title with no "?" takes the question from
 * Ashby's description ("Visa Support: Do you require any visa support…?"),
 * and a fieldset's question-title label (not one
 * for its radios) labels the radio group. Ashby's text-message consent radios
 * (in `.ashby-application-form-texting-consent-description`, inside the phone
 * field's entry) take the consent text as their question (a channel heading in
 * front), never the radio name or the phone's title, and do not inherit the
 * phone title's `_required`; a fieldset checkbox group with no legend takes its
 * question-title label (Ashby's checkbox groups), never an option's label. A short Greenhouse question label
 * with no "?" takes its `<id>-description` question as well ("HISTORY WITH
 * IRONVALE: Have you previously applied to a position at Ironvale?"); a
 * required marker after that "?" is dropped first, and a short typed text box
 * label takes its whole `<id>-description` when that says typing the name or
 * signing signs it ("Affirmation: … By typing my name above, I certify …",
 * Track 199). A lone
 * checkbox labelled only by an agreement ("I agree and consent") in a fieldset
 * takes the legend in front. A control
 * with neither id nor name is tagged `data-ia-control="ia-control-<n>"` and
 * carries that tag as its ref; the tag stays the same across repeated
 * collections, so a field id from an earlier recognition still names the
 * same element. Workable's file input (`input_files_input_<random>`, a new
 * id on every load) is tagged and identified `workable-file-<data-ui>`
 * instead, so its upload decision names it on every load (Track 94).
 * Controls inside a cookie-consent manager (OneTrust's banner
 * and preference-center toggles, its vendor search), a share or copy-link
 * box (an id or name saying copy-link or share-link, or a read-only text box
 * holding a URL), a honeypot text box ("Leave this field blank", "for
 * robots", Workday's beecatcher), Oracle Digital Assistant's chatbot
 * controls on Oracle Cloud hosts, and a newsletter, subscribe, mailing-list,
 * job-alert, or talent-community box (a container within six ancestors whose
 * id or class says so, holding no file upload and at most four controls) are
 * never fields. (Track 106) Oracle CE's single-choice pill list
 * (`ul.cx-select-pills-container[role=radiogroup]` of `button[role=radio]`) is
 * one radio question, its buttons never button controls, and a required Oracle
 * question whose row holds no control read here becomes an
 * `unread-question-<tag>` control. (Track 151) Rippling's input-less
 * `div role="combobox"` lists (listQuestion) and `role="radiogroup"` groups of
 * `role="radio"` elements with no native radio (ariaRadioQuestion) are read as
 * questions, and a custom radio group with no title takes the question written
 * before it, whose CSS-drawn asterisk marks it required (questionBefore).
 * (Track 156) a list nothing within six ancestors names reads the question
 * written before it up to eight ancestors up (LIST_QUESTION_LEVELS).
 * (Track 211) Pinpoint's nameless, undrawn `<select>` copy of a react-select
 * list (isUndrawnListCopy) is never a field and never another question's
 * control in a label search, so the react-select reads its own label.
 * (Track 235) A control inside a Pinpoint question mount
 * (`Shared::Form::Questions::<Type>-react-component-<uuid>`, pinpointQuestionOf)
 * takes the mount's title (its `.external-form__label--title` span, else the
 * mount's React-on-Rails props) for a radio or same-name checkbox question,
 * never the form section's "3.Questions" legend, and is required when the
 * title span carries `external-form__label--required` or the props say
 * required; a drawn required mount with no control read here becomes an
 * `unread-question-<tag>` control.
 */
export function collectControlsIn(root: Element): RawControl[] {
  const controls: RawControl[] = [];
  // Same list as cookie-consent.ts COOKIE_CONSENT_ROOTS; copied because this runs in the page.
  const CONSENT_ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i]';
  const COPY_LINK = /(?:^|[-_])copy[-_]?link(?:$|[-_])|share[-_]?link/i;
  const HONEYPOT = /\b(?:honey ?pot|robots? only|for robots|if you(?:'|’| a)re (?:a )?human|leave (?:this )?(?:field )?(?:blank|empty)|do not (?:fill|enter|type))\b|beecatcher/i;
  const TEXT_LIKE = ["text", "email", "url", "tel", "search", "number"];
  /** A container id or class naming a newsletter, subscribe, mailing-list, job-alert, or talent-community box. */
  const SIGNUP_BOX = /newsletter|subscri(?:be|ption)|mailing[-_ ]?list|job[-_ ]?alerts?|talent[-_ ]?(?:community|network)/i;
  /**
   * A control inside a signup box: the first of its six nearest ancestors whose id or class matches SIGNUP_BOX holds
   * no file upload and at most four controls a person fills (an application section with an upload is never one).
   */
  const inSignupBox = (element: Element): boolean => {
    let ancestor = element.parentElement;
    for (let depth = 0; depth < 6 && ancestor && ancestor !== document.body && ancestor !== document.documentElement; depth += 1) {
      const className = typeof ancestor.className === "string" ? ancestor.className : ancestor.getAttribute("class") ?? "";
      if (SIGNUP_BOX.test(ancestor.id) || SIGNUP_BOX.test(className)) {
        if (ancestor.querySelector('input[type="file"]')) return false;
        const filled = Array.from(ancestor.querySelectorAll("input, textarea, select")).filter((control) =>
          !(control instanceof HTMLInputElement && ["hidden", "submit", "button", "reset", "image"].includes(control.type)));
        return filled.length <= 4;
      }
      ancestor = ancestor.parentElement;
    }
    return false;
  };
  const TOKEN = /^(?:g-recaptcha-response|h-captcha-response|cf-turnstile-response)(?:-\d+)?$/i;
  const GENERIC_FILE = /^(?:attach|upload|choose (?:a )?file|browse|select|select (?:a )?file|add (?:a )?file|drop (?:files? )?here.*)$/i;
  const MARKER = /\s*(?:[*∗✱＊]+|\(required\))\s*$/i;
  // (Track 152) A label is read at LABEL_MAX characters; one cut there is read again up to FULL_LABEL_MAX for the field's fullLabel.
  const LABEL_MAX = 300;
  const FULL_LABEL_MAX = 4000; // copy of BROWSER_FIELD_FULL_LABEL_MAX (this runs in the page)
  const CONTROL = "input, textarea, select, button";
  /** Buttons and links: their text (Oracle JET's "Discard" label span) never labels a control. */
  const ACTION = 'button, [role="button"], a[href], [role="link"], [role="menuitem"]';
  const ACTION_ROLE = /^(?:button|link|menuitem|tab)$/i;
  const SKIPPED_ROLE = /^(?:status|alert|log|listbox|option)$/i;
  // Invisible characters and UUIDs: the same rules as form-recognition.ts (INVISIBLE_CHARACTERS, nameAsLabel),
  // copied here because this function runs inside the page.
  const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
  const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const UUID_IN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  /** Text with invisible characters removed and whitespace collapsed; a bare UUID reads as empty. */
  const collapse = (text: string | null | undefined): string => {
    const readable = (text ?? "").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
    return UUID_ONLY.test(readable) ? "" : readable;
  };
  /** A control name as a label: empty when it holds a generated UUID (Dover's custom questions). */
  const nameLabel = (name: string | null | undefined): string => {
    const text = collapse(name);
    return UUID_IN.test(text) ? "" : text;
  };
  const unstar = (text: string): string => text.replace(MARKER, "").trim();
  /** Visible text of a label: nested controls, live regions, status/listbox widgets, and hidden elements are skipped. */
  const textOf = (element: Element | null | undefined, skip?: (child: Element) => boolean): string => {
    if (!element) return "";
    const parts: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node: Node): number => {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        const child = node as Element;
        if (child.matches("input, textarea, select, button, option, script, style")) return NodeFilter.FILTER_REJECT;
        if (skip?.(child)) return NodeFilter.FILTER_REJECT;
        if (child.hasAttribute("aria-live") || SKIPPED_ROLE.test(child.getAttribute("role") ?? "")) return NodeFilter.FILTER_REJECT;
        const style = getComputedStyle(child);
        if (style.display === "none" || style.visibility === "hidden") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_SKIP;
      }
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) parts.push((node as Text).data);
    }
    return collapse(parts.join(""));
  };
  const byIds = (ids: string | null): string => collapse((ids ?? "").split(/\s+/).filter(Boolean)
    .map((id) => textOf(document.getElementById(id))).join(" "));
  /**
   * (Track 184) The text of a label that holds its own control (Paylocity's `label[for]` wraps a react-select whose shown
   * value "United States" or placeholder "Select a state" sits inside the label): the label's text outside the branch
   * that holds the control, else (nothing outside it) its whole text. A label that does not hold the control reads as before.
   */
  const labelTextAround = (label: Element | null, element: Element): string => {
    if (!label) return "";
    if (!label.contains(element)) return textOf(label);
    return textOf(label, (child) => child.contains(element)) || textOf(label);
  };
  /**
   * (Track 211) Pinpoint's mobile copy of a react-select list: a nameless `<select>` the page does not draw (display: none at
   * desktop width) whose parent also holds the react-select that is the question's real control. Never a field, and never
   * another question's control when a label is searched.
   */
  const isUndrawnListCopy = (element: Element): boolean => element instanceof HTMLSelectElement && !element.name
    && element.getClientRects().length === 0 && Boolean(element.parentElement?.querySelector('[class*="select__control"]'));
  /** A control that is a question of its own (buttons, hidden inputs, and the token field are not). */
  const isQuestion = (element: Element): boolean => {
    if (element instanceof HTMLButtonElement) return false;
    if (isUndrawnListCopy(element)) return false;
    if (element.getAttribute("aria-hidden") === "true") return false;
    if ((element as HTMLElement).hidden) return false;
    const input = element as HTMLInputElement;
    if (input instanceof HTMLInputElement && ["hidden", "submit", "image", "button", "reset"].includes(input.type)) return false;
    if (/^oda-|^chatbot|chatbot/i.test(input.id || input.name || "")) return false;
    return !(TOKEN.test(input.name ?? "") || TOKEN.test(input.id ?? ""));
  };
  /**
   * A label candidate that is never a question's label: one inside an option's
   * own label (a label holding exactly one radio or checkbox, as MUI's
   * "MuiFormControlLabel-label" span reading "Yes"), or one inside an
   * aria-hidden element. A label holding several controls (Lever's whole
   * question) is not an option label.
   */
  const notQuestionText = (candidate: Element): boolean => {
    const option = candidate.closest("label");
    if (option && option.querySelectorAll(CONTROL).length === 1
      && option.querySelector('input[type="radio"], input[type="checkbox"]')) return true;
    return Boolean(candidate.closest('[aria-hidden="true"]'));
  };
  /**
   * The question text near a control with no label of its own: the first
   * legend, label (not one for another control), heading, or element whose
   * class says label/question/title (or holds "FormLabel", as Dover's
   * `styles__FormLabel-…` question div) in the closest ancestors, stopping at
   * an ancestor that also holds another question's control. An option's own
   * label and aria-hidden text are never the question.
   */
  const questionLabelNear = (element: Element, max = LABEL_MAX): string => {
    const name = (element as HTMLInputElement).name;
    const sameQuestion = (other: Element): boolean => other === element
      || (Boolean(name) && (other as HTMLInputElement).name === name && other.tagName === element.tagName);
    let node: Element | null = element.parentElement;
    for (let depth = 0; node && depth < 6 && node !== document.body; depth += 1, node = node.parentElement) {
      const others = Array.from(node.querySelectorAll(CONTROL)).filter((other) => isQuestion(other) && !sameQuestion(other));
      if (others.length > 0) return "";
      for (const candidate of Array.from(node.querySelectorAll('legend, label, [role="heading"], [class*="label"], [class*="FormLabel"], [class*="question"], [class*="title"]'))) {
        if (candidate.matches(CONTROL) || candidate.querySelector(CONTROL) || candidate.closest(ACTION)) continue;
        if (notQuestionText(candidate)) continue;
        const target = candidate.getAttribute("for");
        if (target) {
          const owner = document.getElementById(target);
          if (owner && owner !== element && owner.matches(CONTROL)) continue;
        }
        const text = textOf(candidate);
        if (text) return text.slice(0, max);
      }
    }
    return "";
  };
  /** (Track 151) A required star drawn by CSS (Rippling's `div.css-… ::after { content: "*" }`): the content of `::after` or `::before`. */
  const STAR_CONTENT = /^["'][*∗✱＊]["']$/;
  /** (Track 151) Whether the block, or one of its first 300 descendants, is an empty element showing a CSS-drawn required star. */
  const cssStarIn = (block: Element): boolean => {
    for (const element of [block, ...Array.from(block.querySelectorAll("*")).slice(0, 300)]) {
      if ((element.textContent ?? "").trim()) continue;
      for (const pseudo of ["::after", "::before"]) {
        if (STAR_CONTENT.test((getComputedStyle(element, pseudo).content ?? "").trim())) return true;
      }
    }
    return false;
  };
  /**
   * The question text written before a control with no label, aria name, or placeholder: in the closest
   * ancestor holding the control and no other question's control, the text of its children before the one
   * holding the control. Rippling's custom questions draw `div > [div > p "Question?"] + [div[data-testid=field]
   * > … > input]` with a random `name` and nothing else naming the control (Track 37, read-only capture of
   * 2026-11-25). An option's own label, aria-hidden text, and buttons or links are never the question.
   * (Track 151) `marked` says a block whose text was read holds a CSS-drawn required star (cssStarIn: Rippling
   * draws the asterisk with `::after`, no text and no aria-required); the element's own descendants (a radio
   * group's radios) are never another question.
   * (Track 156) `levels` is how many ancestors it reads (six by default; listQuestion reads further, LIST_QUESTION_LEVELS).
   */
  const questionBefore = (element: Element, max = LABEL_MAX, levels = 6): { text: string; marked: boolean } => {
    const name = (element as HTMLInputElement).name;
    const sameQuestion = (other: Element): boolean => other === element || element.contains(other)
      || (Boolean(name) && (other as HTMLInputElement).name === name && other.tagName === element.tagName);
    let child: Element = element;
    let node: Element | null = element.parentElement;
    for (let depth = 0; node && depth < levels && node !== document.body; depth += 1, child = node, node = node.parentElement) {
      if (Array.from(node.querySelectorAll(CONTROL)).some((other) => isQuestion(other) && !sameQuestion(other))) return { text: "", marked: false };
      const before: string[] = [];
      let marked = false;
      for (const sibling of Array.from(node.children)) {
        if (sibling === child) break;
        if (sibling.matches(CONTROL) || sibling.querySelector(CONTROL) || sibling.closest(ACTION) || notQuestionText(sibling)) continue;
        // A question and its help text in separate blocks read as two sentences, not one run-on word.
        const ownText = Array.from(sibling.childNodes).some((part) => part.nodeType === Node.TEXT_NODE && (part.textContent ?? "").trim());
        const blocks = sibling.children.length > 1 && !ownText ? Array.from(sibling.children) : [sibling];
        for (const block of blocks) {
          const text = notQuestionText(block) ? "" : textOf(block);
          if (text) {
            before.push(text);
            if (!marked && cssStarIn(block)) marked = true;
          }
        }
      }
      if (before.length > 0) return { text: collapse(before.join(" ")).slice(0, max), marked };
    }
    return { text: "", marked: false };
  };
  const questionTextBefore = (element: Element, max = LABEL_MAX): string => questionBefore(element, max).text;
  const DATE_PART = /^(month|year)\s*(?:\.\.\.|…)?$/i;
  /** "month" or "year" for a list whose first option is "Month..." or "Year..." (Ashby's date lists); else null. */
  const datePartOf = (element: Element): string | null => {
    if (!(element instanceof HTMLSelectElement)) return null;
    const match = DATE_PART.exec(collapse(element.options[0]?.textContent));
    return match ? match[1]!.toLowerCase() : null;
  };
  /**
   * (Track 83) A month or year list with no label of its own (Ashby's education Start Date / End Date lists): the
   * date's label in the closest ancestors holding at most its partner list and no other question, plus the part
   * ("Start Date month"), prefixed "Education " inside Ashby's education history entry. Empty otherwise.
   */
  const datePartLabel = (element: Element): string => {
    const part = datePartOf(element);
    if (!part) return "";
    let child: Element = element;
    let node: Element | null = element.parentElement;
    for (let depth = 0; node && depth < 5 && node !== document.body; depth += 1, child = node, node = node.parentElement) {
      const others = Array.from(node.querySelectorAll(CONTROL)).filter((other) => other !== element && isQuestion(other));
      if (others.some((other) => !datePartOf(other)) || others.length > 1) return "";
      let text = "";
      for (const candidate of Array.from(node.querySelectorAll('legend, label, [role="heading"], [class*="label"], [class*="title"]'))) {
        if (candidate.matches(CONTROL) || candidate.querySelector(CONTROL) || candidate.closest(ACTION) || notQuestionText(candidate)) continue;
        const target = candidate.getAttribute("for");
        const owner = target ? document.getElementById(target) : null;
        if (owner && owner !== element && owner.matches(CONTROL)) continue;
        const read = textOf(candidate);
        if (read && !DATE_PART.test(read)) { text = read; break; }
      }
      if (!text) {
        const before: string[] = [];
        for (const sibling of Array.from(node.children)) {
          if (sibling === child) break;
          if (sibling.matches(CONTROL) || sibling.querySelector(CONTROL) || sibling.closest(ACTION) || notQuestionText(sibling)) continue;
          const read = textOf(sibling);
          if (read && !DATE_PART.test(read)) before.push(read);
        }
        text = collapse(before.join(" "));
      }
      if (!text) continue;
      const SYSTEM = /^_systemfield_/;
      let scope: Element | null = element.parentElement;
      let prefix = "";
      for (; scope && scope !== document.body; scope = scope.parentElement) {
        const system = Array.from(scope.querySelectorAll(CONTROL)).filter((other) => SYSTEM.test(other.id) || SYSTEM.test(other.getAttribute("name") ?? ""));
        if (system.length === 0) continue;
        if (system.some((other) => /^_systemfield_education_history/.test(other.id) || /^_systemfield_education_history/.test(other.getAttribute("name") ?? ""))) prefix = "Education ";
        break;
      }
      return `${prefix}${text.slice(0, 200)} ${part}`;
    }
    return "";
  };
  /** The label and where it came from; placeholder, the question text before the control, and name are the last resort, after the question text near the control. */
  const labelFor = (element: Element, max = LABEL_MAX): string | undefined => {
    const labelled = byIds(element.getAttribute("aria-labelledby"));
    if (labelled) return labelled;
    const aria = collapse(element.getAttribute("aria-label"));
    if (aria) return aria;
    const id = element.id;
    if (id) {
      const owner = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      const text = labelTextAround(owner, element);
      if (text) return text;
    }
    const wrapping = element.closest("label");
    if (wrapping) {
      // A wrapping label's accessible name is its aria-labelledby: Rippling wraps each upload in
      // `label[aria-labelledby]` whose own text only says "Upload" (bugs/resolved/uploads-labelled-through-their-wrapping-label-read-unlabeled.md).
      const named = byIds(wrapping.getAttribute("aria-labelledby"));
      if (named) return named.slice(0, max);
      // Lever wraps the whole question in a label: its own label element holds the question.
      const own = Array.from(wrapping.querySelectorAll('[class*="label"]')).find((candidate) => !candidate.querySelector(CONTROL) && textOf(candidate));
      const wrapped = textOf(own) || labelTextAround(wrapping, element);
      if (wrapped) return wrapped.slice(0, max);
    }
    const near = questionLabelNear(element, max);
    if (near) return near;
    const datePart = datePartLabel(element);
    if (datePart) return datePart;
    return collapse(element.getAttribute("placeholder")) || questionTextBefore(element, max)
      || nameLabel((element as HTMLInputElement).name) || undefined;
  };
  /** (Track 152) A fuller reading of a label cut at LABEL_MAX in the page: read again with FULL_LABEL_MAX; undefined when the label was not cut. */
  const fullerLabel = (short: string | undefined, read: (max: number) => string | undefined): string | undefined => {
    if (!short || short.length < LABEL_MAX) return undefined;
    const full = read(FULL_LABEL_MAX);
    return full && full.length > short.length ? full : undefined;
  };
  const RESUME_LABEL = /\b(resume|cv|curriculum vitae)\b|r[eé]sum[eé]|add resume|attach resume/i;
  const isSiblingPaste = (other: Element) => other.tagName === "TEXTAREA" && /paste|resume/i.test(other.id || other.className);
  /**
   * An upload labelled only "Attach" takes the label of its upload group or
   * nearby heading (Dover's `styles__FormLabel-…` div included); the walk
   * stops at an ancestor that holds another question's control, and an
   * option's own label or aria-hidden text is never the upload's label.
   */
  const fileLabel = (element: Element, own: string | undefined): string | undefined => {
    if (own && !GENERIC_FILE.test(unstar(own))) return own;
    const group = element.closest('[role="group"][aria-labelledby]');
    const grouped = group ? byIds(group.getAttribute("aria-labelledby")) : "";
    if (grouped && !GENERIC_FILE.test(unstar(grouped))) return grouped;
    let node: Element | null = element.parentElement;
    for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
      if (Array.from(node.querySelectorAll(CONTROL)).filter((other) => isQuestion(other) && other !== element && !isSiblingPaste(other)).length > 0) return own;
      for (const candidate of Array.from(node.querySelectorAll('legend, label, [role="heading"], h1, h2, h3, h4, h5, h6, [class*="label"], [class*="FormLabel"], [class*="title"], [class*="jv-field-label"]'))) {
        if (candidate.getAttribute("for") === element.id && element.id) continue;
        if (candidate.closest(ACTION)) continue;
        if (notQuestionText(candidate)) continue;
        const text = textOf(candidate);
        if (text) {
          if (RESUME_LABEL.test(text)) return text;
          if (!GENERIC_FILE.test(unstar(text))) return text;
        }
      }
    }
    return own;
  };
  /**
   * Ashby's question entry. Ashby draws single- and multi-choice questions (ValueSelect,
   * MultiValueSelect) without the field-entry wrapper: the radio or checkbox group fieldset holds
   * the title, inside a bare `[data-field-entry-id]` div.
   */
  const ASHBY_ENTRY = ".ashby-application-form-field-entry, [data-field-entry-id], .ashby-application-form-input-radio-group, .ashby-application-form-input-checkbox-group";
  /** Ashby marks a required question with a `_required` class on its question title (in its field entry or choice group). */
  const ashbyRequired = (element: Element): boolean => {
    const title = element.closest(ASHBY_ENTRY)?.querySelector(".ashby-application-form-question-title");
    return Boolean(title && Array.from(title.classList).some((name) => /^_required(?:_|$)/.test(name)));
  };
  /**
   * Ashby's short titles ("Visa Support") put the question in the description: a label with no "?"
   * of at most 60 characters takes its entry's description of at most 240 characters that ends in
   * "?" (a trailing ":" is dropped).
   */
  const ashbyDescribed = (element: Element, label: string): string => {
    if (!label || label.includes("?") || label.length > 60) return label;
    const description = textOf(element.closest(ASHBY_ENTRY)?.querySelector(".ashby-application-form-question-description") ?? null).replace(/:\s*$/, "").trim();
    if (!description || description.length > 240 || !description.endsWith("?")) return label;
    return `${label}: ${description}`;
  };
  /** Ashby's text-message consent block, drawn inside the phone field's entry: its radios are not the phone question. */
  const TEXTING_CONSENT = ".ashby-application-form-texting-consent-description";
  const isOptionLabel = (element: Element): boolean => element.tagName === "LABEL" && Boolean(element.querySelector('input[type="radio"], input[type="checkbox"]'));
  /**
   * The question of Ashby's text-message consent radios (`communicationConsent`; `smsConsent` and
   * `whatsAppConsent` when both channels are asked): the consent body's first paragraph outside the
   * option labels and channel items, else the block's text without its option labels; a channel
   * item's own heading ("SMS", "WhatsApp") goes in front. Empty outside the block.
   */
  const textingConsentQuestion = (input: Element): string => {
    const block = input.closest(TEXTING_CONSENT);
    if (!block) return "";
    const paragraph = Array.from(block.querySelectorAll("p"))
      .filter((p) => !p.closest("label") && !p.closest("li"))
      .map((p) => textOf(p)).find(Boolean);
    const body = paragraph || textOf(block, isOptionLabel);
    const item = input.closest("li");
    const channel = item && block.contains(item)
      ? Array.from(item.querySelectorAll("p")).filter((p) => !p.closest("label")).map((p) => textOf(p)).find(Boolean) ?? ""
      : "";
    return collapse(channel && body ? `${channel}: ${body}` : body);
  };
  /**
   * (Track 235) Pinpoint draws each custom question in its own React-on-Rails mount,
   * `div#Shared::Form::Questions::<Type>-react-component-<uuid>`, followed by a
   * `script.js-react-on-rails-component[data-dom-id=<mount id>]` whose JSON props hold `questionDetails` (title,
   * required). The question's title is its `.external-form__label--title` span, else the props' title; it is required
   * when that span has `external-form__label--required` (Pinpoint draws the asterisk with CSS, no attribute) or the props
   * say so. Null outside such a mount, or when neither says anything. Cached per mount for this collection.
   */
  const PINPOINT_QUESTION = '[id^="Shared::Form::Questions::"]';
  const pinpointBlocks = new Map<Element, { title: string; required: boolean } | null>();
  const pinpointQuestionOf = (element: Element): { block: Element; title: string; required: boolean } | null => {
    const block = element.closest(PINPOINT_QUESTION);
    if (!block || !root.contains(block)) return null;
    if (!pinpointBlocks.has(block)) {
      let details: { title?: unknown; required?: unknown } | null = null;
      const script = document.querySelector(`script.js-react-on-rails-component[data-dom-id="${CSS.escape(block.id)}"]`);
      if (script) {
        try {
          const props = JSON.parse(script.textContent ?? "") as { questionDetails?: unknown } | null;
          if (props && typeof props.questionDetails === "object" && props.questionDetails !== null) details = props.questionDetails as { title?: unknown; required?: unknown };
        } catch {
          details = null;
        }
      }
      const title = unstar(textOf(block.querySelector(".external-form__label--title")) || (typeof details?.title === "string" ? collapse(details.title) : ""));
      const required = Boolean(block.querySelector(".external-form__label--required")) || details?.required === true;
      pinpointBlocks.set(block, title || required ? { title, required } : null);
    }
    const found = pinpointBlocks.get(block);
    return found ? { block, ...found } : null;
  };
  const requiredOf = (element: Element, label: string | undefined): boolean => {
    if ((element as HTMLInputElement).required || element.getAttribute("aria-required") === "true") return true;
    if (pinpointQuestionOf(element)?.required) return true;
    if (element.closest('[role="group"], [role="radiogroup"], fieldset')?.getAttribute("aria-required") === "true") return true;
    if (ashbyRequired(element)) return true;
    return MARKER.test(label ?? "");
  };
  /**
   * Greenhouse writes some questions as a short heading ("HISTORY WITH
   * IRONVALE") with the question itself in `<id>-description`: a label with no
   * "?" of at most 60 characters takes a visible description of at most 240
   * characters that ends in "?" (a trailing required marker and ":" are
   * dropped, Track 199: "…for any employer? *").
   */
  const withDescription = (element: Element, label: string | undefined): string | undefined => {
    if (!label || !element.id || label.includes("?") || label.length > 60) return label;
    const description = unstar(textOf(document.getElementById(`${element.id}-description`))).replace(/:\s*$/, "").trim();
    if (!description || description.length > 240 || !description.endsWith("?")) return label;
    return `${label}: ${description}`;
  };
  /**
   * (Track 199) Greenhouse writes a signature box as a short heading ("Affirmation", "Authorization and
   * Acknowledgement") with the statement the typed name signs in `<id>-description` ("By typing my name above, I
   * certify …"): a typed text box or text area (never a list's type-ahead input) whose label has no "?" and is at most
   * 60 characters takes that description whole when it says typing the name or signing signs it, so the standing
   * settings read the whole statement (recognizeFields keeps it as fullLabel past 300 characters).
   */
  const SIGNED_BY_NAME = /\bby (?:typing|entering) (?:my|your) (?:full |legal )?name\b|\bby signing (?:above|below)\b/i; // copy of SIGNED_BY_NAME in packages/domain/src/standing-consent.ts
  const withSignedStatement = (element: Element, label: string | undefined): string | undefined => {
    if (!label || !element.id || label.includes("?") || label.length > 60) return label;
    const typed = element instanceof HTMLTextAreaElement
      || (element instanceof HTMLInputElement && (element.type || "text").toLowerCase() === "text" && element.getAttribute("role") !== "combobox");
    if (!typed) return label;
    const block = document.getElementById(`${element.id}-description`);
    const shown = textOf(block);
    if (!block || !shown || !SIGNED_BY_NAME.test(shown)) return label;
    // The statement's paragraphs keep a space between them ("… employment. By signing …"); textOf joins them with none.
    const description = collapse((block as HTMLElement).innerText) || shown;
    return `${label}: ${description}`;
  };
  const BARE_AGREEMENT = /^(?:yes[,.]?\s*)?(?:i\s+)?(?:agree|accept|consent|acknowledge|understand|confirm)(?:\s*(?:,|and|&)\s*(?:i\s+)?(?:agree|accept|consent|acknowledge|understand|confirm))*[.!]?$/i;
  /**
   * A lone checkbox whose own label is only an agreement ("I agree and consent") inside a fieldset with a
   * legend (Greenhouse's one-option checkbox question) takes the legend in front: "<legend>: <label>".
   */
  const withFieldsetQuestion = (element: Element, label: string | undefined): string | undefined => {
    if (!label || !(element instanceof HTMLInputElement) || element.type !== "checkbox" || label.length > 60 || !BARE_AGREEMENT.test(unstar(label))) return label;
    const fieldset = element.closest("fieldset");
    if (!fieldset || !root.contains(fieldset) || fieldset.querySelectorAll('input[type="checkbox"]').length !== 1) return label;
    const question = unstar(textOf(fieldset.querySelector("legend")) || byIds(fieldset.getAttribute("aria-labelledby"))).replace(/:\s*$/, "").trim();
    return question && question !== unstar(label) ? `${question}: ${unstar(label)}` : label;
  };
  /** A stable handle for a control with neither id nor name: the same element keeps its tag across collections. */
  const refOf = (element: Element): string => {
    const existing = element.getAttribute("data-ia-control");
    if (existing) return existing;
    let highest = 0;
    for (const tagged of Array.from(document.querySelectorAll("[data-ia-control]"))) {
      const match = /^ia-control-(\d+)$/.exec(tagged.getAttribute("data-ia-control") ?? "");
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    const ref = `ia-control-${highest + 1}`;
    element.setAttribute("data-ia-control", ref);
    return ref;
  };
  // (Track 106) Copies of form-recognition.ts ORACLE_CHOICE_ID_PREFIX and UNREAD_QUESTION_ID_PREFIX (this runs in the page).
  const ORACLE_CHOICE = "oracle-choice-";
  const UNREAD_QUESTION = "unread-question-";
  const ORACLE_PILLS = 'ul.cx-select-pills-container[role="radiogroup"]';
  // (Track 111) Copy of form-recognition.ts ORACLE_MULTI_ID_PREFIX; Oracle's multi-select pill list (cx-multiselectlist-form-element).
  const ORACLE_MULTI = "oracle-multi-";
  const ORACLE_MULTI_PILLS = 'ul.cx-select-pills-container[role="list"]';
  /** (Track 106) An Oracle CE question label marked required: Oracle draws the asterisk with CSS, so the class or the star span says it. */
  const oracleRequired = (label: Element | null | undefined): boolean => Boolean(label
    && (label.classList.contains("input-row__label--required") || label.querySelector(".input-row__label--required-star")));
  /** (Track 106) The `label.input-row__label` that belongs to an Oracle CE row (not one of a nested row). */
  const oracleRowLabel = (row: Element | null): Element | null => row
    ? Array.from(row.querySelectorAll("label.input-row__label")).find((candidate) => candidate.closest(".input-row") === row) ?? null
    : null;
  const pillText = (button: Element): string => collapse(button.querySelector(".cx-select-pill-name")?.textContent ?? button.textContent);
  const pillChosen = (button: Element): boolean => button.getAttribute("aria-checked") === "true"
    || button.getAttribute("aria-pressed") === "true" || button.classList.contains("cx-select-pill-section--selected");
  /**
   * (Track 106) Oracle CE's single-choice pill list (`cx-select-form-element` with at most ten options draws `cx-select-pills`,
   * public CE bundle 2607.26): `ul.cx-select-pills-container[role=radiogroup] > li > button.cx-select-pill-section[role=radio]
   * [aria-checked]`, no native input. One radio question: its row's label (else the list's aria-label), required from the
   * label's required class or star, the buttons' texts as options, the chosen one as its value. The list is tagged
   * `data-ia-pill-group="<field id>"`; the id is ORACLE_CHOICE + the label's `for` (Oracle's element id), else the row's
   * `data-qa`, else the list's data-ia-control tag. Null for a list with no option text yet (Preact fills it after drawing).
   */
  const oraclePillQuestion = (group: Element): RawControl | null => {
    const buttons = Array.from(group.querySelectorAll("button")).filter((button) => button.closest("ul.cx-select-pills-container") === group);
    const options = buttons.map(pillText).filter(Boolean);
    if (options.length === 0) return null;
    const row = group.closest(".input-row");
    const label = oracleRowLabel(row);
    const rawLabel = textOf(label) || collapse(group.getAttribute("aria-label"));
    const key = collapse(label?.getAttribute("for")) || collapse(group.closest("[data-qa]")?.getAttribute("data-qa")) || refOf(group);
    const id = `${ORACLE_CHOICE}${key}`;
    group.setAttribute("data-ia-pill-group", id);
    const chosen = buttons.find(pillChosen);
    return {
      tag: "input",
      type: "radio",
      id,
      label: unstar(rawLabel) || undefined,
      required: oracleRequired(label) || group.getAttribute("aria-required") === "true" || MARKER.test(rawLabel),
      options,
      value: chosen ? pillText(chosen) || undefined : undefined
    };
  };
  /**
   * (Track 111) Oracle CE's multi-select pill list (`cx-multiselectlist-form-element`, public CE bundle 2607.26):
   * `ul.cx-select-pills-container[role=list] > li > button.cx-select-pill-section[aria-pressed]`, no native input. One
   * checkbox question that takes several options, read like oraclePillQuestion: id ORACLE_MULTI + the label's `for`, else
   * the row's `data-qa`, else the list's data-ia-control tag; the list is tagged `data-ia-pill-group="<field id>"`. Null for
   * a list with fewer than two options (Preact may not have filled it yet; that row stays an unread question).
   */
  const oracleMultiPillQuestion = (group: Element): RawControl | null => {
    const buttons = Array.from(group.querySelectorAll("button")).filter((button) => button.closest("ul.cx-select-pills-container") === group);
    const options = buttons.map(pillText).filter(Boolean);
    if (options.length < 2) return null;
    const row = group.closest(".input-row");
    const label = oracleRowLabel(row);
    const rawLabel = textOf(label) || collapse(group.getAttribute("aria-label"));
    const key = collapse(label?.getAttribute("for")) || collapse(group.closest("[data-qa]")?.getAttribute("data-qa")) || refOf(group);
    const id = `${ORACLE_MULTI}${key}`;
    group.setAttribute("data-ia-pill-group", id);
    const chosen = buttons.filter(pillChosen).map(pillText).filter(Boolean);
    return {
      tag: "input",
      type: "checkbox",
      multiple: true,
      id,
      label: unstar(rawLabel) || undefined,
      required: oracleRequired(label) || group.getAttribute("aria-required") === "true" || MARKER.test(rawLabel),
      options,
      value: chosen.length ? chosen.join(", ") : undefined
    };
  };
  /**
   * Workable draws each file input as `input_files_input_<random>`, a new id on every page load (Digital Control's runs
   * <run id>, <run id>, and <run id> each stored another; Track 94), so the approved upload was "no longer on the form"
   * when the agent came back to submit. Its `data-ui` ("resume") stays the same: the input is tagged
   * `workable-file-<data-ui>` and read by that tag. Only when that data-ui names one file input and no other element
   * holds the tag; otherwise the input keeps its own id.
   */
  const workableFileTag = (element: Element): string | null => {
    if (!(element instanceof HTMLInputElement) || element.type !== "file" || !/^input_files_input_[A-Za-z0-9_-]+$/.test(element.id)) return null;
    const ui = element.getAttribute("data-ui") ?? "";
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(ui)) return null;
    const tag = `workable-file-${ui}`;
    const sameUi = Array.from(root.querySelectorAll('input[type="file"]')).filter((other) => other.getAttribute("data-ui") === ui);
    const holders = Array.from(document.querySelectorAll(`[data-ia-control="${tag}"]`)).filter((other) => other !== element);
    if (sameUi.length !== 1 || holders.length > 0) return null;
    element.setAttribute("data-ia-control", tag);
    return tag;
  };
  /**
   * (Track 151) The name of the `role="radio"` element holding a native radio (Rippling hides each radio inside a
   * `div role="radio"` named by aria-labelledby, with no label element); "" when none.
   */
  const roleRadioName = (box: HTMLInputElement): string => {
    const holder = box.closest('[role="radio"]');
    if (!holder) return "";
    return collapse(holder.getAttribute("aria-label")) || byIds(holder.getAttribute("aria-labelledby"));
  };
  const optionLabel = (box: HTMLInputElement): string => {
    const owner = box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : null;
    return unstar(textOf(owner) || textOf(box.closest("label")) || collapse(box.getAttribute("aria-label")) || roleRadioName(box)
      || nameLabel(box.value) || "");
  };
  /** A type-ahead input: a combobox, an aria-autocomplete list, a datalist, Lever's location box, or a "Start typing..." box. */
  const typeAhead = (input: HTMLInputElement): boolean => (input.type === "text" || input.type === "search")
    && (input.getAttribute("role") === "combobox"
      || /^(?:list|both)$/i.test(input.getAttribute("aria-autocomplete") ?? "")
      || input.hasAttribute("list")
      || /(?:^|\s)location-input(?:\s|$)/.test(input.className)
      || input.getAttribute("data-qa") === "location-input"
      || /^start typing/i.test(input.getAttribute("placeholder") ?? ""));
  /**
   * (Track 184) The value a react-select type-ahead shows beside its input: the text of the first `single-value` /
   * `singleValue` element (react-select with a classNamePrefix, or emotion classes without one, as Paylocity) within four
   * ancestors of the input, stopping at an ancestor that holds another input (not type=hidden), list, or text area. Empty otherwise.
   */
  const reactSelectShown = (input: Element): string => {
    let node: Element | null = input.parentElement;
    for (let depth = 0; node && depth < 4 && node !== document.body; depth += 1, node = node.parentElement) {
      if (Array.from(node.querySelectorAll('input:not([type="hidden"]), select, textarea')).some((other) => other !== input)) return "";
      const single = node.querySelector('[class*="single-value"], [class*="singleValue"]');
      if (single) return collapse(single.textContent);
    }
    return "";
  };
  /** A fieldset (or labelled group) holding only checkboxes, two or more: one question. */
  const checkboxGroupOf = (box: HTMLInputElement): Element | null => {
    const group = box.closest('fieldset, [role="group"][aria-labelledby], [role="group"][aria-label]');
    if (!group || !root.contains(group)) return null;
    const boxes = group.querySelectorAll('input[type="checkbox"]');
    if (boxes.length < 2) return null;
    const others = group.querySelectorAll('input:not([type="checkbox"]):not([type="hidden"]), select, textarea');
    return others.length === 0 ? group : null;
  };
  const named = (type: "radio" | "checkbox", name: string): HTMLInputElement[] =>
    (Array.from(root.querySelectorAll(`input[type="${type}"]`)) as HTMLInputElement[]).filter((box) => box.name === name);
  const groupsDone = new Set<Element>();
  const namesDone = new Set<string>();
  /** (Track 151) A list's placeholder text ("Select", "Select...", "Choose one", (Track 187) a lone "--"): never its label or its value. */
  const PICK_PLACEHOLDER = /^(?:select|select\s*(?:\.\.\.|…)|choose(?: one)?|please select|-{1,4})$/i;
  /**
   * (Track 156) How many ancestors listQuestion reads for the question written before a list nothing nearer names: on
   * APEX Analytix's live form (read-only capture 2026-12-04, run <run id>) Rippling's input-less list sits one wrapper
   * deeper than its text and radio questions (`customQuestions > div > select-controller > div > div[role=combobox]`),
   * so its question block is seven ancestors up.
   */
  const LIST_QUESTION_LEVELS = 8;
  const hiddenWidget = (element: Element): boolean => Boolean(element.closest('[aria-hidden="true"]'))
    || element.getClientRects().length === 0 || getComputedStyle(element).visibility === "hidden";
  /**
   * (Track 187) An element's text outside any `role="listbox"` / `role="option"` element drawn inside it: Paylocity's
   * react-widgets DropdownList draws its `ul role="listbox"` inside the widget, beside the choice it shows (`.rw-input`).
   */
  const textOutsideLists = (element: Element): string => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let outside = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const list = node.parentElement?.closest('[role="listbox"], [role="option"]');
      if (list && element.contains(list) && list !== element) continue;
      outside += node.textContent ?? "";
    }
    return collapse(outside);
  };
  /**
   * (Track 151) Rippling's input-less list: a `div role="combobox"` (aria-haspopup=listbox, aria-label "Select") whose
   * options are drawn only while it is open (Track 37's capture note; APEX Analytix run <run id>'s trace, 2026-12-04;
   * the fixture is modelled). Read as a list ("readonly" listbox: collectControls opens it for its options) labelled by its
   * aria-labelledby, an aria-label that is not a placeholder, else the question written before it (questionBefore,
   * whose CSS-drawn star marks it required), else the question text near it. Null for a hidden one, one in a signup
   * box, a wrapper around an input (an ARIA 1.1 combobox, read through its input), or react-select's.
   * (Track 156) When nothing within six ancestors names it, the question written before it is read up to
   * LIST_QUESTION_LEVELS ancestors up (APEX Analytix's live list sits one wrapper deeper than Track 151 modelled).
   * (Track 187) Its shown value is its text outside a listbox drawn inside it (textOutsideLists), so Paylocity's
   * react-widgets DropdownList reads its `.rw-input` choice, never its options, and a lone "--" reads as no value.
   */
  const listQuestion = (element: Element): RawControl | null => {
    if (hiddenWidget(element) || inSignupBox(element)) return null;
    if (element.querySelector("input, select, textarea") || element.closest('[class*="select__control"]')) return null;
    const labelledBy = byIds(element.getAttribute("aria-labelledby"));
    const aria = collapse(element.getAttribute("aria-label"));
    const own = aria && !PICK_PLACEHOLDER.test(unstar(aria)) ? aria : "";
    const named = Boolean(labelledBy || own);
    const before = named ? null : questionBefore(element);
    const near = named || before?.text ? "" : questionLabelNear(element);
    // (Track 156) Only when nothing within six ancestors names the list: the question written before it, up to LIST_QUESTION_LEVELS.
    const deeper = named || before?.text || near ? null : questionBefore(element, LABEL_MAX, LIST_QUESTION_LEVELS);
    const rawLabel = labelledBy || own || before?.text || near || deeper?.text || "";
    const readLabel = (max: number): string => labelledBy || own
      || (before?.text ? questionBefore(element, max).text : "")
      || (near ? questionLabelNear(element, max) : "")
      || (deeper?.text ? questionBefore(element, max, LIST_QUESTION_LEVELS).text : "") || "";
    const fullRaw = fullerLabel(rawLabel, readLabel);
    const shown = textOutsideLists(element);
    return {
      tag: "select",
      id: element.id || undefined,
      ref: element.id ? undefined : refOf(element),
      label: unstar(rawLabel) || undefined,
      ...(fullRaw ? { fullLabel: unstar(fullRaw) } : {}),
      required: element.getAttribute("aria-required") === "true" || MARKER.test(rawLabel) || Boolean(before?.marked) || Boolean(deeper?.marked),
      options: [],
      value: shown && shown !== aria && !PICK_PLACEHOLDER.test(shown) ? shown : undefined,
      listbox: "readonly"
    };
  };
  /**
   * (Track 151) A `role="radiogroup"` of `role="radio"` elements with no native radio (Rippling's Strong No / No / Yes /
   * Strong Yes buttons, seen in APEX Analytix run <run id>'s trace on 2026-12-04; fixture modelled): one radio question. Options are each radio's aria-label, aria-labelledby
   * text, or own text (`<button>` radios and those of a nested group are not its options); the label is the group's
   * aria name, else the question written before it (questionBefore, whose CSS-drawn star marks it required), else the
   * question text near it. The group is tagged `data-ia-aria-radio-group="<field id>"` and each option
   * `data-ia-aria-radio-option="<text>"` (chooseAriaRadio). Null for Oracle's pill list, a group already read, one with
   * a native radio (read by the native-radio branch), a hidden one, or one with fewer than two options.
   */
  const ariaRadioQuestion = (group: Element): RawControl | null => {
    if (group.matches(ORACLE_PILLS) || groupsDone.has(group) || group.querySelector('input[type="radio"]') || hiddenWidget(group)) return null;
    const radios = Array.from(group.querySelectorAll('[role="radio"]'))
      .filter((radio) => !(radio instanceof HTMLButtonElement) && radio.closest('[role="radiogroup"]') === group);
    if (radios.length < 2) return null;
    const textOfRadio = (radio: Element): string => collapse(radio.getAttribute("aria-label")) || byIds(radio.getAttribute("aria-labelledby")) || textOf(radio);
    const texts = radios.map(textOfRadio);
    const options = texts.filter(Boolean);
    if (options.length < 2) return null;
    const labelledBy = byIds(group.getAttribute("aria-labelledby")) || collapse(group.getAttribute("aria-label"));
    const before = labelledBy ? null : questionBefore(group);
    const rawLabel = labelledBy || before?.text || questionLabelNear(group) || "";
    const readLabel = (max: number): string => labelledBy || (before ? questionBefore(group, max).text : "") || questionLabelNear(group, max) || "";
    const fullRaw = fullerLabel(rawLabel, readLabel);
    const id = group.id || refOf(group);
    group.setAttribute("data-ia-aria-radio-group", id);
    radios.forEach((radio, index) => radio.setAttribute("data-ia-aria-radio-option", texts[index]!));
    groupsDone.add(group);
    const chosen = radios.findIndex((radio) => radio.getAttribute("aria-checked") === "true");
    return {
      tag: "input",
      type: "radio",
      id,
      label: unstar(rawLabel) || undefined,
      ...(fullRaw ? { fullLabel: unstar(fullRaw) } : {}),
      required: group.getAttribute("aria-required") === "true" || MARKER.test(rawLabel) || Boolean(before?.marked),
      options,
      value: chosen >= 0 ? texts[chosen] || undefined : undefined
    };
  };
  for (const element of Array.from(root.querySelectorAll('input, textarea, select, button, [role="combobox"], [role="radiogroup"]'))) {
    // A cookie-consent manager's buttons and toggles are never the application's.
    if (element.closest(CONSENT_ROOTS)) continue;
    // (Track 151) Rippling's input-less list (`div role="combobox"`) and button-group radios (`div role="radiogroup"` of
    // `div role="radio"`) are questions too; a native control is read below as before.
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement
      || element instanceof HTMLButtonElement)) {
      const question = element.getAttribute("role") === "radiogroup" ? ariaRadioQuestion(element) : listQuestion(element);
      if (question) controls.push(question);
      continue;
    }
    if (element instanceof HTMLButtonElement) {
      // (Track 106) A button of Oracle's single-choice pill list: the list is read once, as one radio question, at its first
      // button; its buttons are never button controls.
      const pills = element.closest(ORACLE_PILLS);
      if (pills && root.contains(pills)) {
        if (!groupsDone.has(pills)) {
          groupsDone.add(pills);
          const question = oraclePillQuestion(pills);
          if (question) controls.push(question);
        }
        continue;
      }
      // (Track 111) A button of Oracle's multi-select pill list: the list is read once, as one checkbox question; its
      // buttons are never button controls.
      const multiPills = element.closest(ORACLE_MULTI_PILLS);
      if (multiPills && root.contains(multiPills)) {
        if (!groupsDone.has(multiPills)) {
          groupsDone.add(multiPills);
          const question = oracleMultiPillQuestion(multiPills);
          if (question) controls.push(question);
        }
        continue;
      }
      controls.push({
        tag: "button",
        label: element.innerText?.trim() || element.textContent?.trim() || undefined
      });
      continue;
    }
    const input = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    // (Track 211) Pinpoint's nameless, undrawn mobile copy of a react-select list is never a field.
    if (isUndrawnListCopy(input)) continue;
    const type = input instanceof HTMLInputElement ? input.type : undefined;
    // A button drawn as an input ("Back", "Cancel"), or a control playing a button, link, or tab, is not a field.
    if (type === "button" || type === "reset" || ACTION_ROLE.test(input.getAttribute("role") ?? "")) continue;
    // A share or copy-link box (Oracle's copy-link-<uuid>) holds the posting's address, not a question.
    if (COPY_LINK.test(input.id || "") || COPY_LINK.test(input.getAttribute("name") ?? "")) continue;
    // Oracle Digital Assistant's chatbot popup (its required work-summary box, #oda-work-summary-text-area) is not the application's.
    if (location.hostname.endsWith(".oraclecloud.com") && input.closest('[id^="oda-"], .oda-chat-wrapper')) continue;
    if (input instanceof HTMLInputElement && type === "text" && input.readOnly && /^https?:\/\//i.test(input.value)) continue;
    // A newsletter or subscribe box (Amperity's footer newsletter form, Lucid's Subscribe block; captured 2026-11-27,
    // Track 77) asks for a marketing email, not an application answer.
    if (inSignupBox(input)) continue;
    // React-select's shadow input that only carries `required` for the form. A native radio inside a `role=radio` option
    // (Workable's Yes/No questions draw each option as div[role=radio] > label > hidden radio; captured 2026-11-27,
    // Track 77) is that option's own state, read as the radio question below.
    if (input.getAttribute("aria-hidden") === "true" && input.getAttribute("tabindex") === "-1" && type !== "file"
      && !(type === "radio" && input.closest('[role="radio"]'))) continue;
    // The hidden CAPTCHA token field is page machinery.
    if (TOKEN.test(input.name ?? "") || TOKEN.test(input.id ?? "")) continue;
    // Ashby's "Autofill from resume" box parses a resume into the form and redraws it, which drops every data-ia-control
    // tag; it is not a question. A form with surveys draws it as ashby-application-form-autofill-uploader, and the box
    // itself is always ashby-application-form-autofill-input-root (Ashby's public bundle index-DYKNvNNQ.js, read
    // 2026-11-27; TELUS Digital run <run id>, Track 67).
    if (type === "file" && input.closest(".ashby-application-form-autofill-pane, .ashby-application-form-autofill-uploader, .ashby-application-form-autofill-input-root")) continue;
    // A drop zone that autofills the form from a resume (Dover's "Autofill from resume") parses a resume; it is not a question, like Ashby's.
    if (type === "file" && /\bautofill\b/i.test(collapse(input.closest('[role="button"]')?.textContent))) continue;
    // Oracle Candidate Experience's "Import your profile from resume" box parses a resume into the form and redraws it
    // with new ids; it is not a question (Track 63, captured 2026-11-27).
    if (type === "file" && input.closest(".apply-flow-block--profile-import, .apply-flow-profile-import")) continue;
    if (input instanceof HTMLInputElement && type === "radio" && input.name) {
      // Radios sharing a name are one choice question.
      if (namesDone.has(`radio:${input.name}`)) continue;
      namesDone.add(`radio:${input.name}`);
      // Ashby names a single-choice question's radios after its field entry, "<form render id>_<field path>", and the
      // render id changes on every page load: the field path is the question's stable id (Track 25).
      const entry = input.closest("[data-field-entry-id]");
      const path = entry?.getAttribute("data-field-path") ?? "";
      const fieldId = path && entry?.getAttribute("data-field-entry-id") === input.name && input.name.endsWith(`_${path}`) ? path : input.name;
      const radios = named("radio", input.name);
      const group = input.closest('fieldset, [role="radiogroup"]');
      const consentBlock = input.closest(TEXTING_CONSENT);
      // Ashby's question title: a label inside the group that holds no control and is not one of its radios' labels.
      const radioIds = new Set(radios.map((radio) => radio.id).filter(Boolean));
      const titleLabel = group ? Array.from(group.querySelectorAll("label")).find((label) =>
        !label.querySelector(CONTROL) && !radioIds.has(label.getAttribute("for") ?? "")) : undefined;
      // (Track 235) A Pinpoint question's own title comes first: its group is the form section's fieldset, whose legend
      // ("3.Questions") names every question in the section.
      const pinpoint = pinpointQuestionOf(input);
      const ownTitle = (max: number): string => (pinpoint?.title ? pinpoint.title.slice(0, max) : "")
        || textingConsentQuestion(input)
        || (group ? textOf(group.querySelector("legend")) || byIds(group.getAttribute("aria-labelledby")) || collapse(group.getAttribute("aria-label")) || textOf(titleLabel) || "" : "")
        || questionLabelNear(input, max);
      const titleText = ownTitle(LABEL_MAX);
      // (Track 151) A custom radio group with no title of its own (Rippling's location and text-message questions, named by
      // a UUID or a bare key) takes the question written before the group; a CSS-drawn star there marks it required.
      const before = !titleText && group ? questionBefore(group) : null;
      const radioLabel = (max: number): string => ownTitle(max) || (before && group ? questionBefore(group, max).text : "") || nameLabel(input.name);
      const rawLabel = radioLabel(LABEL_MAX);
      const fullRaw = fullerLabel(rawLabel, radioLabel);
      // Ashby draws a chosen option from its own state (the option's `data-checked`); a DOM-only `checked` is not its answer.
      // Workable's `role=radio` option shows its state as `aria-checked`.
      const chosen = (radio: HTMLInputElement): boolean => {
        const option = radio.closest(".ashby-application-form-input-radio-group-option");
        if (option) return option.hasAttribute("data-checked");
        return radio.checked || radio.closest('[role="radio"]')?.getAttribute("aria-checked") === "true";
      };
      const checked = radios.find(chosen);
      const options = radios.map((radio) => {
        const label = optionLabel(radio);
        radio.setAttribute("data-ia-radio-option", label);
        radio.setAttribute("data-ia-radio-group", fieldId);
        return label;
      });
      controls.push({
        tag: "input",
        type: "radio",
        id: fieldId,
        name: input.name,
        label: (consentBlock ? unstar(rawLabel) : ashbyDescribed(input, unstar(rawLabel))) || undefined,
        ...(fullRaw ? { fullLabel: consentBlock ? unstar(fullRaw) : ashbyDescribed(input, unstar(fullRaw)) } : {}),
        required: radios.some((radio) => radio.required) || group?.getAttribute("aria-required") === "true" || (!consentBlock && ashbyRequired(input)) || MARKER.test(rawLabel)
          || Boolean(before?.marked) || Boolean(pinpoint?.required),
        options: options.filter(Boolean),
        value: checked ? optionLabel(checked) || undefined : undefined
      });
      continue;
    }
    if (input instanceof HTMLInputElement && type === "checkbox") {
      // Ashby's Yes/No question: two or more buttons over a hidden checkbox, read as one radio question.
      const yesno = input.closest(".ashby-application-form-input-yesno");
      const choices = yesno ? Array.from(yesno.querySelectorAll("button")).map((button) => ({ button, text: collapse(button.textContent) })).filter((choice) => choice.text) : [];
      if (yesno && choices.length >= 2) {
        const ownLabel = labelFor(input);
        const fullOwn = fullerLabel(ownLabel, (max) => labelFor(input, max));
        const pressed = choices.find((choice) => choice.button.getAttribute("aria-pressed") === "true");
        controls.push({
          tag: "input",
          type: "radio",
          id: input.id || undefined,
          name: input.name || undefined,
          label: ashbyDescribed(input, unstar(ownLabel ?? "")) || undefined,
          ...(fullOwn ? { fullLabel: ashbyDescribed(input, unstar(fullOwn)) } : {}),
          required: requiredOf(input, ownLabel),
          options: choices.map((choice) => choice.text),
          value: pressed?.text
        });
        continue;
      }
      const group = checkboxGroupOf(input);
      if (group) {
        if (groupsDone.has(group)) continue;
        groupsDone.add(group);
        const boxes = Array.from(group.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
        const boxIds = new Set(boxes.map((box) => box.id).filter(Boolean));
        const titleLabel = Array.from(group.querySelectorAll("label")).find((label) => !label.querySelector(CONTROL) && !boxIds.has(label.getAttribute("for") ?? "") && textOf(label));
        const legend = group.querySelector("legend");
        const rawLabel = textOf(legend) || byIds(group.getAttribute("aria-labelledby")) || collapse(group.getAttribute("aria-label")) || textOf(titleLabel) || "";
        const checked = boxes.filter((box) => box.checked).map(optionLabel).filter(Boolean);
        // Ashby names each box after its own option, so no box name is the group's id: the group's data-ia-control tag is (Track 82);
        // the group and its boxes are tagged so the chosen option is found by its own text (Track 83).
        const names = new Set(boxes.map((box) => box.name));
        const groupId = group.id
          || (names.size === 1 && boxes[0]!.name ? boxes[0]!.name : names.size > 1 ? refOf(group) : `checkbox-group-${groupsDone.size}`);
        group.setAttribute("data-ia-checkbox-group", groupId);
        for (const box of boxes) box.setAttribute("data-ia-checkbox-option", optionLabel(box));
        controls.push({
          tag: "input",
          type: "checkbox",
          widget: "checkbox-group",
          id: groupId,
          label: unstar(rawLabel) || undefined,
          required: group.getAttribute("aria-required") === "true" || boxes.some((box) => box.required) || MARKER.test(rawLabel)
            || (!group.closest(TEXTING_CONSENT) && ashbyRequired(group)),
          options: boxes.map(optionLabel).filter(Boolean),
          value: checked.length ? checked.join(", ") : undefined
        });
        continue;
      }
      // Checkboxes sharing a name outside a group element: one question too.
      const boxes = input.name ? named("checkbox", input.name) : [];
      if (boxes.length >= 2) {
        if (namesDone.has(`checkbox:${input.name}`)) continue;
        namesDone.add(`checkbox:${input.name}`);
        // (Track 235) A Pinpoint question's own title and required flag come first.
        const pinpoint = pinpointQuestionOf(input);
        const boxLabel = (max: number): string => (pinpoint?.title ? pinpoint.title.slice(0, max) : "") || questionLabelNear(input, max) || nameLabel(input.name);
        const rawLabel = boxLabel(LABEL_MAX);
        const fullRaw = fullerLabel(rawLabel, boxLabel);
        const checked = boxes.filter((box) => box.checked).map(optionLabel).filter(Boolean);
        // (Track 111) Each box is tagged with its own option text, as the fieldset branch does, so an option set is found by text.
        for (const box of boxes) box.setAttribute("data-ia-checkbox-option", optionLabel(box));
        controls.push({
          tag: "input",
          type: "checkbox",
          widget: "checkbox-group",
          id: input.name,
          name: input.name,
          label: unstar(rawLabel) || undefined,
          ...(fullRaw ? { fullLabel: unstar(fullRaw) } : {}),
          required: boxes.some((box) => box.required) || MARKER.test(rawLabel) || Boolean(pinpoint?.required),
          options: boxes.map(optionLabel).filter(Boolean),
          value: checked.length ? checked.join(", ") : undefined
        });
        continue;
      }
    }
    const ownLabel = labelFor(input);
    // A honeypot text box is a trap for bots: never a field, never filled.
    if ((input instanceof HTMLTextAreaElement || TEXT_LIKE.includes(type ?? ""))
      && HONEYPOT.test(`${ownLabel ?? ""} ${input.getAttribute("aria-label") ?? ""} ${input.getAttribute("placeholder") ?? ""} ${input.getAttribute("name") ?? ""} ${input.id ?? ""}`)) continue;
    const rawLabel = type === "file" ? fileLabel(input, ownLabel) : ownLabel;
    const label = withFieldsetQuestion(input, withSignedStatement(input, withDescription(input, rawLabel === undefined ? undefined : unstar(rawLabel) || undefined)));
    // (Track 152) A label cut at LABEL_MAX in the page is read again in full for the field's fullLabel.
    const fullOwn = type === "file" ? undefined : fullerLabel(ownLabel, (max) => labelFor(input, max));
    const fullLabel = fullOwn ? withFieldsetQuestion(input, withSignedStatement(input, withDescription(input, unstar(fullOwn) || undefined))) : undefined;
    const required = requiredOf(input, rawLabel);
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    if (input instanceof HTMLInputElement && input.getAttribute("role") === "combobox"
      && (/(?:^|\s)select__input(?:\s|$)/.test(input.className) || describedBy.includes("react-select-"))) {
      const control = input.closest('[class*="select__control"]');
      const shown = control?.querySelector('[class*="single-value"]')?.textContent?.trim();
      // (Track 111) A react-select isMulti list ("mark all that apply") draws its value container with `value-container--is-multi`.
      const multi = Boolean(control?.querySelector('[class*="value-container--is-multi"]'));
      controls.push({ tag: "select", widget: "combobox", id: input.id || undefined, name: input.name || undefined, label, ...(fullLabel ? { fullLabel } : {}), required, options: [], value: shown || undefined, ...(multi ? { multiple: true } : {}) });
      continue;
    }
    const options = input instanceof HTMLSelectElement
      ? [...input.options].map((option) => option.label || option.value).filter(Boolean)
      : undefined;
    // A bare ARIA combobox (Eightfold's Octuple Select: `input[role=combobox]` naming its listbox by
    // aria-controls, readonly unless it filters): its list is read by opening it (createPlaywrightPage.collectControls).
    // A datalist, Lever's location box, and a "Start typing..." box are type-aheads, never opened.
    const listbox = input instanceof HTMLInputElement && (type === "text" || type === "search")
      && input.getAttribute("role") === "combobox"
      && !input.hasAttribute("list")
      && !/(?:^|\s)location-input(?:\s|$)/.test(input.className)
      && input.getAttribute("data-qa") !== "location-input"
      && !/^start typing/i.test(input.getAttribute("placeholder") ?? "")
      ? (input.readOnly ? "readonly" as const : "editable" as const)
      : undefined;
    // Workable's file input: its stable tag is its id (found again by `[data-ia-control]`), never its per-load id.
    const stableTag = workableFileTag(input);
    controls.push({
      tag: input.tagName.toLowerCase() as RawControl["tag"],
      type,
      name: input.name || undefined,
      id: stableTag ?? (input.id || undefined),
      label,
      ...(fullLabel ? { fullLabel } : {}),
      placeholder: collapse(input.getAttribute("placeholder")) || undefined,
      required,
      options,
      // Only a bare ARIA list reads the choice it shows ("+1" on a phone-country picker); (Track 184) a react-select
      // type-ahead reads its shown single value.
      value: listbox ? collapse(input.value) || undefined
        : input instanceof HTMLInputElement && typeAhead(input) ? reactSelectShown(input) || undefined : undefined,
      widget: input instanceof HTMLInputElement && typeAhead(input) ? "autocomplete" : undefined,
      ref: input.id || input.name ? undefined : refOf(input),
      listbox,
      // (Track 111) A native `<select multiple>` takes several options.
      ...(input instanceof HTMLSelectElement && input.multiple ? { multiple: true } : {})
    });
  }
  // (Track 106) A required Oracle CE question whose row holds no control the agent reads (a native input, text area, list,
  // a single-choice pill list with options, or (Track 111) a multi-select pill list with two or more options; e.g. a
  // widget drawn without an input) becomes
  // one `unread-question` control, so planAutofill pauses on it instead of the site refusing the submit. Rows in the
  // profile-import box, the chatbot, or a cookie manager, hidden rows, and a row showing Oracle's loading placeholder
  // (`.cx-select--loading`, Track 104) are left out.
  const rowsDone = new Set<Element>();
  for (const label of Array.from(root.querySelectorAll("label.input-row__label"))) {
    const row = label.closest(".input-row");
    if (!row || !root.contains(row) || rowsDone.has(row) || oracleRowLabel(row) !== label) continue;
    rowsDone.add(row);
    if (!oracleRequired(label)) continue;
    if (row.closest(CONSENT_ROOTS) || row.closest('.apply-flow-block--profile-import, .apply-flow-profile-import, [id^="oda-"], .oda-chat-wrapper')) continue;
    if (row.getClientRects().length === 0 || getComputedStyle(row).visibility === "hidden") continue;
    if (row.querySelector(`input:not([type="hidden"]), textarea, select, .cx-select--loading, ${ORACLE_PILLS} button`)) continue;
    // (Track 111) A multi-select pill list with two or more options is read as a multi-select question; with 0–1 it stays unread.
    if (Array.from(row.querySelectorAll(ORACLE_MULTI_PILLS)).some((list) => list.querySelectorAll("button").length >= 2)) continue;
    controls.push({ tag: "input", type: "unread-question", id: `${UNREAD_QUESTION}${refOf(row)}`, label: unstar(textOf(label)) || undefined, required: true });
  }
  // (Track 235) A required Pinpoint question mount that is drawn but holds no control read here (a Boolean drawn with
  // buttons only) becomes one `unread-question` control, so planAutofill pauses on it instead of Pinpoint refusing the
  // submit. An undrawn mount (a conditional question not shown) is left out.
  for (const block of Array.from(root.querySelectorAll(PINPOINT_QUESTION))) {
    const question = pinpointQuestionOf(block);
    if (!question?.required || !question.title) continue;
    if (block.getBoundingClientRect().height === 0 || getComputedStyle(block).visibility === "hidden" || !textOf(block)) continue;
    if (block.querySelector('input:not([type="hidden"]), textarea, select, [role="combobox"], [role="radiogroup"], [role="radio"]')) continue;
    controls.push({ tag: "input", type: "unread-question", id: `${UNREAD_QUESTION}${refOf(block)}`, label: question.title, required: true });
  }
  return controls;
}

const SUBMIT_SELECTOR = 'button, input[type="submit"]';
/** Visible form controls, for deciding when a client-rendered form has finished drawing. */
const FORM_CONTROLS = 'input:not([type="hidden"]), textarea, select';

/**
 * Index (among `button, input[type="submit"]` under `root`) of the terminal
 * submit control, or -1. On Ashby its own submit button
 * (`.ashby-application-form-submit-button`) always wins, chosen while visible
 * even when disabled (Ashby disables it while loading; the click then waits
 * for it), and no other button on that page ever counts. Elsewhere a control
 * whose text (or an input's value) says submit wins over one that only says
 * apply, and the first control with an explicit type="submit" attribute is
 * the last resort; a "Quick apply" opener, a cancel control, disabled
 * controls, hidden controls (a zero box or visibility:hidden), cookie-consent
 * controls (inside a consent container, an osano-cm/onetrust/cookie id or
 * class, or accept-only wording), and a step's own controls ("Next",
 * "Continue", "Back") never count. A button's default type is never read as
 * saying submit: a `<button>` with no type attribute reports "submit", Ashby
 * draws every button that way, and before Track 27 every Ashby click went to
 * the autofill pane's "Upload file" button. Track 38: on MITRE's Phenom form
 * the last resort read Osano's typeless, hidden Accept as a submit. Runs in
 * the page.
 */
function findSubmitIndex(root: Element): number {
  const all = [...root.querySelectorAll('button, input[type="submit"]')];
  const ashbySubmits = all.filter((element) => element.matches(".ashby-application-form-submit-button"));
  if (ashbySubmits.length > 0) {
    const shown = ashbySubmits.find((element) => element.getClientRects().length > 0);
    return shown ? all.indexOf(shown) : -1;
  }
  // Track 38: never a cookie banner's control. Same list as cookie-consent.ts COOKIE_CONSENT_ROOTS, plus Osano's window.
  const CONSENT_ROOTS = '#onetrust-consent-sdk, #onetrust-banner-sdk, #onetrust-pc-sdk, #ot-sdk-cookie-policy, .ot-sdk-container, #CybotCookiebotDialog, #truste-consent-track, #truste-consent-content, #consent_blackbar, #usercentrics-root, #didomi-host, .cc-window, #cookiescript_injected, #cmplz-cookiebanner-container, #cookie-law-info-bar, .cky-consent-container, .cky-modal, .cky-btn-revisit-wrapper, #cookie-banner, #cookie-consent, #cookieConsent, [role="dialog"][aria-label*="cookie" i], [role="alertdialog"][aria-label*="cookie" i], [role="region"][aria-label*="cookie" i], .osano-cm-window';
  const CONSENT_MARK = /osano-cm-|onetrust|cookie/i;
  const CONSENT_TEXT = /^(?:accept|accept all|accept all cookies|accept cookies|allow all|allow all cookies|allow cookies|got it)$/i;
  // A step's own controls move between pages; they never submit.
  const STEP = /^(?:next|next step|continue|save (?:and|&) continue|proceed|back|previous)$/i;
  const shown = (element: HTMLElement): boolean => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  };
  const candidates = all.map((element, index) => {
    const value = element instanceof HTMLInputElement
      ? (element.value || ((element.type ?? "").toLowerCase() === "submit" ? "Submit" : ""))
      : ((element as HTMLButtonElement).value ?? "");
    const text = `${element.textContent ?? ""} ${value}`;
    return { index, element: element as HTMLElement, text, label: text.replace(/\s+/g, " ").trim() };
  }).filter((candidate) => !/\b(quick apply|cancel)\b/i.test(candidate.text)
    && shown(candidate.element)
    && !(candidate.element as HTMLButtonElement).disabled
    && !candidate.element.closest(CONSENT_ROOTS)
    && !CONSENT_MARK.test(`${candidate.element.id ?? ""} ${typeof candidate.element.className === "string" ? candidate.element.className : ""}`)
    && !STEP.test(candidate.label)
    && !CONSENT_TEXT.test(candidate.label));
  const submit = candidates.find((candidate) => /\b(submit|send application|complete application)\b/i.test(candidate.text))
    ?? candidates.find((candidate) => /\bapply\b/i.test(candidate.text))
    // Only an explicit type="submit": a <button> with no type reports "submit" by default (Osano's Accept did).
    ?? candidates.find((candidate) => (candidate.element.getAttribute("type") ?? "").toLowerCase() === "submit");
  return submit ? submit.index : -1;
}

/**
 * Tags the visible inputs of an emailed security-code step under `root` with
 * `data-ia-security-code="<index>"` and returns how many there are (0 when
 * none). Greenhouse's `#security-input-<n>` boxes win, in their numbered
 * order; otherwise inputs with autocomplete="one-time-code" or named or
 * labelled for a security or verification code, in document order. The
 * markup is derived from third-party descriptions, not captured. Runs in the
 * page, so every helper is declared here.
 */
function tagSecurityCodeInputsIn(root: Element): number {
  const SKIPPED = ["hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file"];
  const NAMED = /\b(?:security|verification)\s*code\b/i;
  const BOX = /^security-input-(\d+)$/;
  for (const element of Array.from(root.querySelectorAll("[data-ia-security-code]"))) element.removeAttribute("data-ia-security-code");
  const shown = (element: Element): boolean => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const words = (text: string | null | undefined): string => (text ?? "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
  const candidates = Array.from(root.querySelectorAll("input")).filter((input) =>
    !input.disabled && shown(input) && !SKIPPED.includes((input.type || "text").toLowerCase()));
  let chosen: HTMLInputElement[];
  const boxes = candidates.filter((input) => BOX.test(input.id));
  if (boxes.length > 0) {
    chosen = boxes.sort((a, b) => Number(BOX.exec(a.id)![1]) - Number(BOX.exec(b.id)![1]));
  } else {
    chosen = candidates.filter((input) => {
      if ((input.getAttribute("autocomplete") ?? "").toLowerCase() === "one-time-code") return true;
      const labelledBy = (input.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent ?? "");
      const names = [
        input.id, input.name, input.getAttribute("aria-label"), input.getAttribute("placeholder"),
        ...Array.from(input.labels ?? []).map((label) => label.textContent ?? ""),
        ...labelledBy
      ].map(words).join(" ");
      return NAMED.test(names);
    });
  }
  chosen.forEach((input, index) => input.setAttribute("data-ia-security-code", String(index)));
  return chosen.length;
}

/** The values of the tagged security-code inputs, joined in index order. Runs in the page. */
function readSecurityCodeValueIn(root: Element): string {
  return Array.from(root.querySelectorAll("[data-ia-security-code]"))
    .map((element) => ({ index: Number(element.getAttribute("data-ia-security-code")), value: (element as HTMLInputElement).value ?? "" }))
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.value)
    .join("");
}

/**
 * Index (among `button, input[type="submit"]` under `root`, the basis of
 * SUBMIT_SELECTOR) of the security-code step's own submit: the first visible,
 * enabled control after the last tagged code input whose text says submit,
 * verify, confirm, or continue; -1 when none or no input is tagged. Runs in
 * the page.
 */
function findSecurityCodeSubmitIndex(root: Element): number {
  const tagged = Array.from(root.querySelectorAll("[data-ia-security-code]"));
  const last = tagged[tagged.length - 1];
  if (!last) return -1;
  const controls = Array.from(root.querySelectorAll('button, input[type="submit"]'));
  for (const [index, element] of controls.entries()) {
    if (!(last.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    if (element.getClientRects().length === 0 || getComputedStyle(element).visibility === "hidden") continue;
    if ((element as HTMLButtonElement).disabled || element.getAttribute("aria-disabled") === "true") continue;
    const text = `${element.textContent ?? ""} ${(element as HTMLInputElement).value ?? ""}`;
    if (/\b(quick apply|cancel)\b/i.test(text)) continue;
    if (/\b(submit|verify|confirm|continue)\b/i.test(text)) return index;
  }
  return -1;
}

/**
 * (Track 151) Whether a submit control is disabled: natively (`:disabled`) or by aria-disabled="true" on it or an
 * ancestor. Ashby's own submit button never counts (Ashby disables it while saving, and its click path waits for it).
 * Runs in the page.
 */
function isSubmitControlDisabledIn(element: Element): boolean {
  if (element.matches(".ashby-application-form-submit-button")) return false;
  return element.matches(":disabled") || element.closest('[aria-disabled="true"]') !== null;
}

/**
 * (Track 151) Before the submit click: when the control the click would go to stays disabled for `waitMs` (default
 * SUBMIT_ENABLE_WAIT_MS), the failure to throw (SubmitControlDisabled, naming the required fields without an answer);
 * null when the control is or becomes enabled, or the page cannot report it. Read at once and then every `pollMs`
 * (default 250) until the deadline; a read that throws counts as not disabled. Clicks nothing.
 */
export async function submitDisabledHold(
  page: BrowserPage,
  input: { form: RecognizedForm; decisions: ReadonlyArray<FillDecision>; waitMs?: number; pollMs?: number }
): Promise<SubmitControlDisabled | null> {
  if (!page.submitControlDisabled) return null;
  const read = (): Promise<boolean> => page.submitControlDisabled!().catch(() => false);
  const deadline = Date.now() + (input.waitMs ?? SUBMIT_ENABLE_WAIT_MS);
  const pollMs = input.pollMs ?? 250;
  for (;;) {
    if (!(await read())) return null;
    if (Date.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return new SubmitControlDisabled(submitDisabledMessage(requiredFieldsWithoutAnswer(input.form, input.decisions)));
}

export { findSubmitIndex, isSubmitControlDisabledIn, isSubmitControl };
