import {
  ASHBY_BUSY_DETAIL,
  ASHBY_BUSY_NOTICE,
  ASHBY_RECAPTCHA_REJECTED,
  isAshbyApplicationUrl,
  isAshbySpamCheck,
  isOracleCandidateExperienceUrl,
  readConfirmationFromText,
  SUBMIT_DISABLED_PREFIX
} from "@internship-agent/browser";
import { isPossibleSubmissionNote, type BrowserRun } from "@internship-agent/domain";

import type { StoredSubmitEvidence } from "./submit-evidence";

/**
 * Judges one stored post-submit capture (evidence.json) as "the site never
 * took the submit", or says exactly why not. Pure: no database, no network,
 * no model. Used by `pnpm pipeline:retry --reopen-unsubmitted` and
 * `--correct-submitted` (automatic-retry.ts).
 *
 * Accepted, deterministically:
 * - Ashby's busy notice recorded at the last submit click (ASHBY_BUSY_DETAIL,
 *   Track 16): Ashby sent nothing for that click;
 * - Dover's Cloudflare Turnstile recorded as the challenge (Track 10);
 * - Dover's Turnstile with Dover's own alert "Please complete the CAPTCHA
 *   verification." (DOVER_CAPTCHA_ALERT, captured 2026-11-28; Track 100);
 * - Ashby's reCAPTCHA image challenge after the click, with a network record
 *   that lists no submit request (Track 100);
 * - Lever's hCaptcha challenge on the run's own Lever /apply page that still
 *   shows Lever's form heading (Track 100): Lever's apply page sends the form
 *   only from hCaptcha's success callback, so a visible challenge means
 *   nothing was posted (Lever's public apply page script, read 2026-11-28);
 * - Lever's form unchanged on the run's own /apply page with Lever's form
 *   heading and no challenge, captured after the candidate solved Lever's
 *   hCaptcha in the dashboard (Track 116, `solvedInDashboard`): a Lever form
 *   that is sent leaves that page (Zoox run <run id>, 2026-11-30);
 * - an older capture (outcome "unknown", no detail) on an Ashby or Dover
 *   application page that still shows the filled form (the uploaded resume
 *   above the submit control), with, on Dover, a Turnstile marker in its text;
 * - Oracle Candidate Experience's own validation summary ("You have N issues
 *   that need to be fixed before you can submit your application.") after the
 *   click, on the run's own job's section page with its Submit control still
 *   shown (Track 106): Oracle checks the form before it sends anything
 *   (judgeOracleCapture);
 * - Pinpoint's form re-rendered after the click with its own validation summary
 *   ("Please select at least 1 option to the question '…'.") and its Submit
 *   Application control still shown, on the run's own posting (Track 235):
 *   Pinpoint re-renders the form instead of taking an application with
 *   unanswered required questions (judgePinpointCapture).
 * Every capture must be on the run's own application page and show no
 * confirmation, failure, correction, invalid field, or other challenge, and
 * still show the submit control (on Lever, its form heading). Anything else
 * is refused with the signal that is missing.
 *
 * challengeNotSent and neverClickedNote (Track 100) read a failed submit as
 * not sent for the hold refresh (application-holds.ts): every capture after
 * the approval a CAPTCHA judged here as blocking the submit, or a submit that
 * the timeline shows was never clicked.
 *
 * An Ashby capture with a network record (Track 22) is refused when the record
 * shows Ashby's reCAPTCHA rejection (a bot check is never retried), Ashby's
 * server accepting the submission, its application-limit block message, or
 * any submit request whose answer does not show that Ashby refused it; a
 * record with no submit request, or only submits Ashby answered with field
 * errors, goes on to the checks above. A record with no submit request at
 * all proves nothing reached Ashby after the click (the record starts before
 * the first click), so the page-text heuristic for failure or correction
 * text does not apply to it (Track 31: Ashby's autofill banner "Please
 * review the information we filled in" and legal boilerplate read as
 * correction text); every other check still does.
 */

/** The challenge detail challenge.ts and handshake-executor.ts record for a shown Turnstile frame (greenhouse-fixture-run.ts asserts it). */
export const TURNSTILE_CHALLENGE_DETAIL = "a Cloudflare Turnstile challenge";
/** The challenge details packages/browser/src/challenge.ts records for a shown reCAPTCHA image frame and an hCaptcha frame. */
export const RECAPTCHA_IMAGE_CHALLENGE_DETAIL = "a reCAPTCHA image challenge";
export const HCAPTCHA_CHALLENGE_DETAIL = "an hCaptcha challenge";
/** Dover's own alert while its Turnstile is unchecked (captured 2026-11-28 on Dover). */
export const DOVER_CAPTCHA_ALERT = /^please complete the captcha verification\.?$/i;

export type NeverTakenKind =
  | "ashby-busy-evidence" | "dover-turnstile-evidence" | "intact-form-evidence" | "ashby-captcha-evidence" | "lever-hcaptcha-evidence"
  | "oracle-validation-evidence" | "lever-solved-unsent-evidence" | "pinpoint-validation-evidence";

export const NEVER_TAKEN_TEXT: Record<NeverTakenKind, string> = {
  "ashby-busy-evidence": "its post-submit evidence shows Ashby's \"We're updating your application\" notice at the last submit click, with the form still shown",
  "dover-turnstile-evidence": "its post-submit evidence shows Dover's unchecked Cloudflare Turnstile with the form still shown",
  "intact-form-evidence": "its post-submit evidence shows the filled form still on the application page with its submit control, and no confirmation, error, or challenge",
  "ashby-captcha-evidence": "its post-submit evidence shows a reCAPTCHA image challenge after the submit click, and Ashby's network record shows no submit request was sent",
  "lever-hcaptcha-evidence": "its post-submit evidence shows Lever's hCaptcha challenge after the submit click, still on the application page; Lever sends the form only once hCaptcha returns a token",
  "lever-solved-unsent-evidence": "its post-submit evidence shows Lever's application form unchanged on its /apply page after you solved its hCaptcha in the dashboard, with no confirmation, error, or challenge; a Lever form that is sent leaves that page",
  "oracle-validation-evidence": "its post-submit evidence shows Oracle's own validation summary (\"You have N issues that need to be fixed before you can submit your application.\") with its Submit control still on the form; Oracle checks the form before it sends anything",
  "pinpoint-validation-evidence": "its post-submit evidence shows Pinpoint's form again with its own validation summary (\"Please select at least 1 option to the question '…'.\") and its Submit Application control still on the form; Pinpoint re-renders the form instead of taking an application with unanswered required questions"
};

/** The kinds that are a CAPTCHA shown after the submit click with proof the form was not sent (Track 100; Track 116's solved Lever form). */
export const CHALLENGE_NOT_SENT_KINDS: ReadonlySet<NeverTakenKind> = new Set<NeverTakenKind>([
  "ashby-captcha-evidence", "lever-hcaptcha-evidence", "dover-turnstile-evidence", "lever-solved-unsent-evidence"
]);

/** The timeline note of a CAPTCHA the candidate solved in the dashboard (captcha-session.ts CANDIDATE_SOLVED_PREFIX, the same literal). */
export const CANDIDATE_SOLVED_NOTE = "CAPTCHA solved by you in the dashboard (";

/**
 * (Track 116) Whether the timeline logs a CAPTCHA the candidate solved in the dashboard at or after the run's approval
 * (epoch ms) and at or before a capture's time. Pure.
 */
export function solvedInDashboard(
  timeline: ReadonlyArray<{ detail: string | null; createdAt: string }>, approvedAt: number, capturedAt: string
): boolean {
  const captured = Date.parse(capturedAt);
  if (Number.isNaN(approvedAt) || Number.isNaN(captured)) return false;
  return timeline.some(({ detail, createdAt }) => {
    const at = Date.parse(createdAt);
    return (detail ?? "").startsWith(CANDIDATE_SOLVED_NOTE) && at >= approvedAt && at <= captured;
  });
}

/**
 * The pipeline's timeline note (AUTO_SUBMIT_FAILURE in pipeline-orchestrator.ts, plus the error
 * packages/browser/src/ats/workday.ts clickSubmit throws before any click) when Workday's footer button is not Submit.
 */
export const WORKDAY_NOT_REVIEW_NOTE = "Automatic submission failed: The Workday footer button is not Submit; the run is not on the Review step.";
/** The same note when the auto-submit found no submit control (handshake-executor.ts throws before any click). */
export const NO_SUBMIT_CONTROL_NOTE = "Automatic submission failed: No submit control was found.";
/** Submit failures logged before any submit click. */
export const PRE_CLICK_FAILURE_NOTES: readonly string[] = [WORKDAY_NOT_REVIEW_NOTE, NO_SUBMIT_CONTROL_NOTE];
const SUBMIT_FAILURE_PREFIX = "Automatic submission failed: ";
/**
 * (Track 151) The note's start when the site kept its submit control disabled, so nothing was clicked
 * (handshake-executor.ts submitDisabledHold); the rest names the required fields without an answer.
 */
export const SUBMIT_DISABLED_NOTE_PREFIX = `${SUBMIT_FAILURE_PREFIX}${SUBMIT_DISABLED_PREFIX}`;

/** A submit failure logged before any submit click: one of PRE_CLICK_FAILURE_NOTES, or (Track 151) the disabled-submit note. */
export function isPreClickFailureNote(detail: string | null | undefined): boolean {
  if (detail === null || detail === undefined) return false;
  return PRE_CLICK_FAILURE_NOTES.includes(detail) || detail.startsWith(SUBMIT_DISABLED_NOTE_PREFIX);
}

export type CaptureVerdict = { kind: NeverTakenKind; text: string } | { refusal: string };

type Capture = Pick<StoredSubmitEvidence, "outcome" | "url" | "invalidFields" | "alertText" | "challenge" | "text" | "detail">
  & Partial<Pick<StoredSubmitEvidence, "ashbyNetwork">>;

const DOVER_APPLY_PATH = /^\/apply\/job\/([0-9a-f-]{36})$/i;
const DOVER_JOB_PATH = /^\/job\/([0-9a-f-]{36})$/i;

/**
 * The application page a URL names: Dover's app.dover.io/apply/job/<uuid>
 * and its jobs.dover.com/job/<uuid> redirect share one key; any other page is
 * keyed by protocol, host, and path (no query, hash, or trailing slash).
 */
export function applicationPageKey(url: string): string | null {
  const parsed = URL.parse(url);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/, "");
  const dover = host === "app.dover.io" ? DOVER_APPLY_PATH.exec(path) : host === "jobs.dover.com" ? DOVER_JOB_PATH.exec(path) : null;
  if (dover) return `dover:${dover[1]!.toLowerCase()}`;
  return `${parsed.protocol}//${host}${path}`;
}

export function sameApplicationPage(runUrl: string, evidenceUrl: string): boolean {
  const run = applicationPageKey(runUrl);
  const evidence = applicationPageKey(evidenceUrl);
  return run !== null && evidence !== null && run === evidence;
}

const LEVER_APPLY_PATH = /^\/[^/]+\/[0-9a-f-]{36}\/apply$/i;

/** A Lever application page: jobs.lever.co (or jobs.eu.lever.co) /<company>/<posting uuid>/apply. */
function isLeverApplicationPage(url: string): boolean {
  const parsed = URL.parse(url);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return (host === "jobs.lever.co" || host === "jobs.eu.lever.co") && LEVER_APPLY_PATH.test(parsed.pathname.replace(/\/+$/, ""));
}

/** (Track 106) Oracle CE's validation summary after a submit click it refused before sending (captured 2026-11-29, run <run id>). */
export const ORACLE_VALIDATION_SUMMARY = /^You have \d+ issues? that needs? to be fixed before you can submit your application\./i;

/** (Track 106) An Oracle CE job's key: host and path up to `/job/<id>`, so the run's email-step address and its section page are one application. Null otherwise. */
function oracleJobKey(url: string): string | null {
  if (!isOracleCandidateExperienceUrl(url)) return null;
  const parsed = URL.parse(url);
  const job = parsed ? /^(.*\/job\/[^/]+)(?:\/|$)/.exec(parsed.pathname) : null;
  return parsed && job ? `${parsed.hostname.toLowerCase()}${job[1]}` : null;
}

/**
 * (Track 235) Pinpoint's validation summary line after a submit it refused (captured 2026-12-12, IDT runs <run id>,
 * <run id>, <run id>); its quote may be clipped with "…". Copy kept in handshake-executor.ts readInvalidFieldsIn.
 */
export const PINPOINT_VALIDATION_LINE = /^Please select at least (?:1|one) options? to the question\s+['‘’"“](.+)['’"”]\s*\.?$/i;

const PINPOINT_POSTING_PATH = /^(?:\/[a-z]{2}(?:-[a-z]{2,4})?)?\/postings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/applications(?:\/new)?\/?$/i;

/** (Track 235) A Pinpoint application page's key: `<host>/postings/<uuid>` for its /applications/new form and the /applications re-render. Null otherwise. */
function pinpointPostingKey(url: string): string | null {
  const parsed = URL.parse(url);
  if (!parsed) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith(".pinpointhq.com")) return null;
  const posting = PINPOINT_POSTING_PATH.exec(parsed.pathname);
  return posting ? `${host}/postings/${posting[1]!.toLowerCase()}` : null;
}

/** The site whose never-taken rules apply, by both URLs; null for any other site. */
export function captureSite(runUrl: string, evidenceUrl: string): "ashby" | "dover" | "lever" | "oracle" | "pinpoint" | null {
  if (isAshbyApplicationUrl(runUrl) && isAshbyApplicationUrl(evidenceUrl)) return "ashby";
  const run = applicationPageKey(runUrl);
  const evidence = applicationPageKey(evidenceUrl);
  if (run?.startsWith("dover:") && evidence?.startsWith("dover:")) return "dover";
  if (isLeverApplicationPage(runUrl) && isLeverApplicationPage(evidenceUrl)) return "lever";
  // (Track 106) The same job is checked in judgeOracleCapture.
  if (oracleJobKey(runUrl) !== null && oracleJobKey(evidenceUrl) !== null) return "oracle";
  // (Track 235) The same posting is checked in judgePinpointCapture.
  if (pinpointPostingKey(runUrl) !== null && pinpointPostingKey(evidenceUrl) !== null) return "pinpoint";
  return null;
}

/** A closed-posting page ("The job you are looking for is no longer open." on Greenhouse, and similar). */
export const CLOSED_POSTING_TEXT = /\b(?:the job you are looking for is no longer open|this job is no longer (?:open|available|accepting applications)|this (?:position|posting|job) (?:has been filled|is closed|has closed|is no longer available)|no longer accepting applications)\b/i;

export function showsClosedPosting(capture: Pick<Capture, "text">): boolean {
  return CLOSED_POSTING_TEXT.test(capture.text);
}

/** Failure or correction text a site shows when it did not take a submit, or wants something fixed first. */
const FAILURE_TEXT = /\b(?:this field is required|(?:is|are) required(?=[.!])|please (?:fill|enter|select|complete|correct|fix|review|upload)|(?:is|are) (?:invalid|not valid)|invalid (?:email|phone|value|entry|input|format)|couldn['’]t submit|could not submit|unable to submit|failed to submit|submission failed|something went wrong|an error occurred|try again)\b/i;
const ASHBY_SUBMIT_LINE = /^submit application$/i;
const DOVER_SUBMIT_LINE = /^apply$/i;
/** Lever's form heading, at the top of its apply page, so a clipped capture text still keeps it. */
const LEVER_FORM_HEADING = /^submit your application$/i;
const SUBMIT_OPERATION = /submit/i;
const ASHBY_RESUME_LINE = /\.(?:pdf|docx?)$/i;
const ASHBY_REPLACE_LINE = /^replace$/i;
const DOVER_RESUME_LINE = /^Resume: .+\.(?:pdf|docx?)$/i;
const TURNSTILE_MARKER = /\bverify you are human\b/i;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Whether one capture shows the site never took the run's submit; the first missing signal otherwise.
 * `solvedInDashboard` (Track 116): the candidate solved a CAPTCHA in the dashboard after the approval and before this capture.
 */
export function judgeSubmitCapture(
  run: Pick<BrowserRun, "applicationUrl">, capture: Capture, context: { solvedInDashboard?: boolean } = {}
): CaptureVerdict {
  const site = captureSite(run.applicationUrl, capture.url);
  if (site === null) return { refusal: "is read as never taken only on an Ashby or Dover application page, on Lever's with its hCaptcha challenge, or on Oracle's or Pinpoint's with its validation summary" };
  if (site === "oracle") return judgeOracleCapture(run, capture);
  if (site === "pinpoint") return judgePinpointCapture(run, capture);

  // Ashby's network record (Track 22): what its server answered outranks what the page showed.
  const network = capture.ashbyNetwork ?? null;
  // Only an Ashby page's record counts; site is "ashby", "dover", or "lever" here (Oracle and Pinpoint are judged above).
  const noSubmitSent = site === "ashby" && network !== null && network.submits.length === 0;
  if (network !== null) {
    const submits = network.submits;
    if (submits.some((submit) => submit.errorCodes.includes(ASHBY_RECAPTCHA_REJECTED))) {
      return { refusal: "records Ashby's reCAPTCHA (spam check) rejection of the submit; the agent never retries a bot check" };
    }
    if (submits.some((submit) => submit.success)) return { refusal: "records Ashby's server accepting the submission" };
    if (submits.some((submit) => submit.blockMessage)) return { refusal: "records Ashby's application-limit block message" };
    const refusedWithErrors = (submit: (typeof submits)[number]) =>
      submit.resultType === "FormRender" && (submit.fieldErrors.length > 0 || submit.formErrorMessages.length > 0);
    if (submits.some((submit) => !refusedWithErrors(submit))) {
      return { refusal: "records a submit request whose answer does not show that Ashby refused it" };
    }
  }

  let kind: NeverTakenKind | "intact-form";
  if (capture.outcome === "unknown" && capture.detail === ASHBY_BUSY_DETAIL) {
    if (site !== "ashby") return { refusal: "carries Ashby's busy notice on a page that is not Ashby's" };
    kind = "ashby-busy-evidence";
  } else if (capture.outcome === "challenged" && capture.challenge === TURNSTILE_CHALLENGE_DETAIL) {
    if (site !== "dover") return { refusal: "shows a Turnstile challenge on a page other than Dover's, where it is not known to block the submit" };
    kind = "dover-turnstile-evidence";
  } else if (capture.outcome === "challenged" && capture.challenge === RECAPTCHA_IMAGE_CHALLENGE_DETAIL && site === "ashby") {
    // Track 100: the challenge proves nothing was sent only beside a record that lists no submit request.
    if (network === null || network.submits.length > 0 || network.calls.some((call) => SUBMIT_OPERATION.test(call.operation))) {
      return { refusal: "shows a reCAPTCHA image challenge on Ashby but has no network record showing that no submit request was sent" };
    }
    kind = "ashby-captcha-evidence";
  } else if (capture.outcome === "challenged" && capture.challenge === HCAPTCHA_CHALLENGE_DETAIL && site === "lever") {
    kind = "lever-hcaptcha-evidence";
  } else if (capture.outcome === "unknown" && capture.detail === null) {
    if (site === "lever") {
      // Track 116: the unchanged form after the candidate's solve in the dashboard; without that solve the old refusal stands.
      if (!context.solvedInDashboard) return { refusal: "is read as never taken on Lever only with its hCaptcha challenge after the click" };
      if (capture.challenge !== null) return { refusal: "shows a challenge" };
      kind = "lever-solved-unsent-evidence";
    } else {
      kind = "intact-form";
    }
  } else if (capture.outcome === "challenged") {
    return { refusal: `shows a challenge other than Dover's Turnstile, Ashby's reCAPTCHA image challenge with no submit sent, or Lever's hCaptcha ("${clip(capture.challenge ?? "", 80)}")` };
  } else if (capture.outcome === "unknown") {
    return { refusal: "carries a detail other than Ashby's busy notice" };
  } else {
    return { refusal: `records the outcome "${capture.outcome}", which does not show that the site never took the submit` };
  }

  if (!sameApplicationPage(run.applicationUrl, capture.url)) return { refusal: "was captured at another address than the run's application page" };
  if (capture.invalidFields.length > 0) return { refusal: "lists fields the site marked invalid" };
  const alert = capture.alertText.trim();
  if (alert !== "" && !(kind === "dover-turnstile-evidence" && DOVER_CAPTCHA_ALERT.test(alert))) return { refusal: "shows the site's error text" };
  if (!CHALLENGE_NOT_SENT_KINDS.has(kind as NeverTakenKind) && capture.challenge !== null) return { refusal: "shows a challenge" };
  const confirmation = readConfirmationFromText(capture.text);
  if (confirmation !== null) return { refusal: `shows confirmation text ("${clip(confirmation, 60)}")` };
  let withoutBusyNotice = capture.text.replace(new RegExp(ASHBY_BUSY_NOTICE.source, "gi"), "");
  // Dover's own CAPTCHA alert line ("Please complete the CAPTCHA verification.") is the challenge, not a failure.
  if (kind === "dover-turnstile-evidence") {
    withoutBusyNotice = withoutBusyNotice.split("\n").filter((line) => !DOVER_CAPTCHA_ALERT.test(line.trim())).join("\n");
  }
  // The page-text heuristic never outranks a network record that shows no submit request was sent, nor Lever's
  // hCaptcha, which keeps Lever's form (and its required-field notes) on the page.
  const skipFailureText = noSubmitSent || kind === "lever-hcaptcha-evidence" || kind === "lever-solved-unsent-evidence";
  if ((!skipFailureText && FAILURE_TEXT.test(withoutBusyNotice)) || isAshbySpamCheck(capture.text)) return { refusal: "shows failure or correction text" };

  const lines = capture.text.split("\n").map((line) => line.trim());
  if (site === "lever") {
    if (!lines.some((line) => LEVER_FORM_HEADING.test(line))) return { refusal: "does not show Lever's form heading (\"Submit your application\")" };
    return { kind: kind as NeverTakenKind, text: NEVER_TAKEN_TEXT[kind as NeverTakenKind] };
  }
  const submitLine = site === "ashby" ? ASHBY_SUBMIT_LINE : DOVER_SUBMIT_LINE;
  let submitIndex = -1;
  lines.forEach((line, index) => { if (submitLine.test(line)) submitIndex = index; });
  if (submitIndex < 0) {
    return { refusal: `does not show the submit control ("${site === "ashby" ? "Submit Application" : "Apply"}") still on the form` };
  }

  if (kind === "intact-form") {
    const resumeIndex = site === "ashby"
      ? lines.findIndex((line, index) => ASHBY_RESUME_LINE.test(line) && ASHBY_REPLACE_LINE.test(lines[index + 1] ?? ""))
      : lines.findIndex((line) => DOVER_RESUME_LINE.test(line));
    if (resumeIndex < 0 || resumeIndex >= submitIndex) {
      return { refusal: "does not show the filled form (the uploaded resume above the submit control)" };
    }
    if (site === "ashby") {
      kind = "intact-form-evidence";
    } else {
      if (!TURNSTILE_MARKER.test(capture.text)) {
        return { refusal: "shows no Turnstile marker (Dover's widget draws its text inside a frame the capture cannot read, so the saved form alone does not show the click was refused)" };
      }
      kind = "dover-turnstile-evidence";
    }
  }
  return { kind, text: NEVER_TAKEN_TEXT[kind] };
}

/**
 * (Track 106) An Oracle CE capture reads as never taken only when it shows Oracle's own validation summary after the click
 * (`ORACLE_VALIDATION_SUMMARY` at the start of its alert text, outcome "refused" or "field-errors"): Oracle checks the form
 * before it sends anything. It must be on the run's own job, on a section page (`/apply/section/<n>`), show no challenge
 * and no confirmation, and still show its Submit control (a "Submit" line). Its required-field notes and invalid fields
 * are the summary's own, so they do not refuse it.
 */
function judgeOracleCapture(run: Pick<BrowserRun, "applicationUrl">, capture: Capture): CaptureVerdict {
  if (capture.outcome !== "refused" && capture.outcome !== "field-errors") {
    return { refusal: `records the outcome "${capture.outcome}"; on Oracle only its validation summary after the click shows the submit was not taken` };
  }
  if (!ORACLE_VALIDATION_SUMMARY.test(capture.alertText.trim())) {
    return { refusal: "does not show Oracle's validation summary (\"You have N issues that need to be fixed before you can submit your application.\")" };
  }
  const runJob = oracleJobKey(run.applicationUrl);
  if (runJob === null || runJob !== oracleJobKey(capture.url)) return { refusal: "was captured at another address than the run's application page" };
  if (!/\/apply\/section\/\d+\/?$/.test(URL.parse(capture.url)?.pathname ?? "")) return { refusal: "was not captured on the application form's section page" };
  if (capture.challenge !== null) return { refusal: "shows a challenge" };
  const confirmation = readConfirmationFromText(capture.text);
  if (confirmation !== null) return { refusal: `shows confirmation text ("${clip(confirmation, 60)}")` };
  if (!capture.text.split("\n").some((line) => /^submit$/i.test(line.trim()))) {
    return { refusal: "does not show the submit control (\"Submit\") still on the form" };
  }
  return { kind: "oracle-validation-evidence", text: NEVER_TAKEN_TEXT["oracle-validation-evidence"] };
}

/**
 * (Track 235) A Pinpoint capture reads as never taken only when it shows Pinpoint's own validation summary after the
 * click (a PINPOINT_VALIDATION_LINE line; outcome "unknown" with no detail, as the reader recorded it before Track 235,
 * or "field-errors"): Pinpoint re-renders the form at /applications instead of taking an application with unanswered
 * required questions. It must be on the run's own posting, show no challenge and no confirmation, and still show its
 * Submit Application control. The questions the summary names are its own, so invalid fields and alert text do not refuse it.
 */
function judgePinpointCapture(run: Pick<BrowserRun, "applicationUrl">, capture: Capture): CaptureVerdict {
  if (!(capture.outcome === "unknown" && capture.detail === null) && capture.outcome !== "field-errors") {
    return { refusal: `records the outcome "${capture.outcome}"${capture.outcome === "unknown" ? " with a detail" : ""}; on Pinpoint only its validation summary after the click shows the submit was not taken` };
  }
  const runPosting = pinpointPostingKey(run.applicationUrl);
  if (runPosting === null || runPosting !== pinpointPostingKey(capture.url)) return { refusal: "was captured at another address than the run's application page" };
  if (capture.challenge !== null) return { refusal: "shows a challenge" };
  const confirmation = readConfirmationFromText(capture.text);
  if (confirmation !== null) return { refusal: `shows confirmation text ("${clip(confirmation, 60)}")` };
  const lines = capture.text.split("\n").map((line) => line.trim());
  if (!lines.some((line) => PINPOINT_VALIDATION_LINE.test(line))) {
    return { refusal: "does not show Pinpoint's validation summary (\"Please select at least 1 option to the question '…'.\")" };
  }
  if (!lines.some((line) => /^submit application$/i.test(line))) {
    return { refusal: "does not show the submit control (\"Submit Application\") still on the form" };
  }
  return { kind: "pinpoint-validation-evidence", text: NEVER_TAKEN_TEXT["pinpoint-validation-evidence"] };
}

type TimedCapture = Capture & Pick<StoredSubmitEvidence, "capturedAt">;

/**
 * (Track 100) Whether every capture saved at or after the run's submit approval is a CAPTCHA judgeSubmitCapture reads
 * as blocking the submit (CHALLENGE_NOT_SENT_KINDS), so the form was not sent: the newest one's verdict, or null when
 * the approval is missing or invalid, no capture is at or after it, or any capture there shows anything else.
 * Since Track 116 a capture taken after the candidate solved a CAPTCHA in the dashboard (the run's `timeline`) may also
 * be Lever's unchanged form. Captures come newest first, as readSubmitEvidence returns them. Pure.
 */
export function challengeNotSent(
  run: Pick<BrowserRun, "applicationUrl" | "submissionApprovedAt">, captures: ReadonlyArray<TimedCapture>,
  timeline: ReadonlyArray<{ detail: string | null; createdAt: string }> = []
): { kind: NeverTakenKind; text: string } | null {
  const approvedAt = Date.parse(run.submissionApprovedAt ?? "");
  if (Number.isNaN(approvedAt)) return null;
  const after = captures.filter((capture) => Date.parse(capture.capturedAt) >= approvedAt);
  if (after.length === 0) return null;
  const verdicts: Array<{ kind: NeverTakenKind; text: string }> = [];
  for (const capture of after) {
    const solved = solvedInDashboard(timeline, approvedAt, capture.capturedAt);
    if (capture.outcome !== "challenged" && !solved) return null;
    const verdict = judgeSubmitCapture(run, capture, { solvedInDashboard: solved });
    if (!("kind" in verdict) || !CHALLENGE_NOT_SENT_KINDS.has(verdict.kind)) return null;
    verdicts.push(verdict);
  }
  return verdicts[0]!;
}

/**
 * (Track 100) The pre-click submit failure (isPreClickFailureNote: PRE_CLICK_FAILURE_NOTES or, since Track 151, the
 * disabled-submit note) logged at or after the run's submit approval, when no capture was saved at or after it and no
 * other submit failure or possible-submission note was logged at or after it (a run clicked once and later failed
 * before a click stays a possible submission); null otherwise. Pure.
 */
export function neverClickedNote(
  run: Pick<BrowserRun, "submissionApprovedAt">,
  timeline: ReadonlyArray<{ detail: string | null; createdAt: string }>,
  captures: ReadonlyArray<Pick<StoredSubmitEvidence, "capturedAt">>
): string | null {
  const approvedAt = Date.parse(run.submissionApprovedAt ?? "");
  if (Number.isNaN(approvedAt)) return null;
  if (captures.some((capture) => Date.parse(capture.capturedAt) >= approvedAt)) return null;
  const since = timeline.filter((event) => Date.parse(event.createdAt) >= approvedAt);
  const otherAttempt = since.some(({ detail }) => isPossibleSubmissionNote(detail)
    || (detail !== null && detail.startsWith(SUBMIT_FAILURE_PREFIX) && !isPreClickFailureNote(detail)));
  if (otherAttempt) return null;
  return since.find(({ detail }) => isPreClickFailureNote(detail))?.detail ?? null;
}

/**
 * (Track 151) A run failed before Track 151 whose submit click waited out Playwright's timeout on a submit control the
 * site kept aria-disabled (APEX Analytix run <run id>, 2026-12-04): the stored note (clipped at 600 characters) holds
 * the click's call log.
 */
const DISABLED_CLICK_NOTE = /^Automatic submission failed: locator\.click: Timeout \d+ms exceeded\. Call log: - waiting for locator\('body'\)\.locator\('button, input\[type="submit"\]'\)\.nth\(\d+\) - locator resolved to <(?:button|input)\b[^>]*\baria-disabled="true"[^>]*>/;
/** Playwright's retry line while the control stays disabled. */
const NOT_ENABLED_LOG = /\belement is not enabled\b/;
/** Lines Playwright logs once it dispatches the click (any of them means the click may have reached the page). */
const CLICK_PERFORMED_LOG = /\bperforming click action\b|\bclick action done\b|\bwaiting for scheduled navigations\b/;
/** The submit control's own line in a capture's text. */
const SUBMIT_CONTROL_LINE = /^(?:apply|submit|submit application|submit your application)$/i;
/** (Track 151) Why such a run was not sent, for the reopen and the hold refresh. */
export const DISABLED_CLICK_TEXT = "its submit click waited out its timeout on a submit button the site kept disabled (the stored part of its click log shows only \"element is not enabled\" retries, never a performed click), and its post-submit evidence shows the form unchanged on the application page";

/**
 * (Track 151) The failure note of a run failed before Track 151 whose submit click never happened: at or after its
 * approval no possible-submission note and exactly one submit failure, Playwright's click timeout on an aria-disabled
 * submit control whose log shows only "element is not enabled" retries and never a performed click; and at least one
 * capture at or after the approval, every one taken no later than that note, with outcome "unknown", no detail,
 * challenge, invalid field, alert text, or confirmation text, on the run's own application page, still showing a
 * submit control line. Null otherwise. Pure.
 */
export function disabledClickNote(
  run: Pick<BrowserRun, "applicationUrl" | "submissionApprovedAt">,
  timeline: ReadonlyArray<{ detail: string | null; createdAt: string }>,
  captures: ReadonlyArray<TimedCapture>
): string | null {
  const approvedAt = Date.parse(run.submissionApprovedAt ?? "");
  if (Number.isNaN(approvedAt)) return null;
  const since = timeline.filter((event) => Date.parse(event.createdAt) >= approvedAt);
  if (since.some(({ detail }) => isPossibleSubmissionNote(detail))) return null;
  const failures = since.filter(({ detail }) => (detail ?? "").startsWith(SUBMIT_FAILURE_PREFIX));
  if (failures.length !== 1) return null;
  const failure = failures[0]!;
  const note = failure.detail ?? "";
  if (!DISABLED_CLICK_NOTE.test(note) || !NOT_ENABLED_LOG.test(note) || CLICK_PERFORMED_LOG.test(note)) return null;
  const failedAt = Date.parse(failure.createdAt);
  if (Number.isNaN(failedAt)) return null;
  const after = captures.filter((capture) => Date.parse(capture.capturedAt) >= approvedAt);
  if (after.length === 0) return null;
  const unchanged = after.every((capture) => Date.parse(capture.capturedAt) <= failedAt
    && capture.outcome === "unknown"
    && (capture.detail === null || capture.detail === undefined)
    && capture.challenge === null
    && capture.invalidFields.length === 0
    && capture.alertText.trim() === ""
    && sameApplicationPage(run.applicationUrl, capture.url)
    && readConfirmationFromText(capture.text) === null
    && capture.text.split("\n").some((line) => SUBMIT_CONTROL_LINE.test(line.trim())));
  return unchanged ? note : null;
}
