import { createHash } from "node:crypto";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
  acquireApplicationHoldDeliveryLock, applicationHoldKey, applicationReceiptConfirmed, getCurrentPackage, getJobPosting, listApplicationEvents,
  listApplicationHolds, listApplicationHoldJobs, listBrowserRuns, logApplicationEvent, reconcileApplicationHolds,
  type ApplicationHold, type HoldObservation, type HoldReason
} from "@internship-agent/db";
import {
  atsKindNeedsApproval, isPossibleSubmissionNote, isWorkdayRequiredFieldPause, isWorkdaySafeguardHaltPause, type BrowserRun
} from "@internship-agent/domain";
import { isAccountFormStop } from "@internship-agent/domain";

import { isYearHoldStop } from "./company-policy";
import { readJobEvidence } from "./submit-evidence";
import { challengeNotSent, neverClickedNote } from "./unsubmitted-evidence";

/**
 * Track 100: the plain texts of a failed submit whose evidence shows the form was not sent, held for the candidate as a
 * CAPTCHA (the board's label and the pass notice's line) or for the manager as a never-clicked fault (the board's label).
 */
export const CHALLENGE_NOT_SENT_LABEL = "the site asked for a CAPTCHA after the submit click, so the form was not sent: finish it by hand (the agent never solves CAPTCHAs)";
export const CHALLENGE_NOT_SENT_NOTICE = "The site asked for a CAPTCHA after the submit click, so the form was not sent. The agent never solves CAPTCHAs: finish this application by hand in your own browser.";
export const NEVER_CLICKED_LABEL = "the run stopped before the final submit click, so nothing was sent: fix the cause, then reopen it with pnpm pipeline:retry --reopen-unsubmitted";
/**
 * (Track 144) FORM_CHANGED_FIELD in packages/browser handshake-executor.ts: the pause the submit-time check adds when
 * answers the approval covered are no longer on the form; nothing was clicked. Kept local, like "site-security-code",
 * so the notice stays free of the browser package.
 */
export const FORM_CHANGED_FIELD_ID = "form-changed";
/** (Track 144) The board's label for such a run: an automation fault for the manager, never a site safeguard. */
export const FORM_CHANGED_LABEL = "the approved answers were no longer on the application form at the submit click, so nothing was clicked: start it again with pnpm pipeline:retry --reopen-unsubmitted";

export function holdIdentity(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

type HoldPause = { label: string; status: "open" | "answered"; safeguard: boolean; upload: boolean; fieldId?: string; question?: string };
export type ClassifiedPause<T> = { pause: T; index: number; kind: "fault" | "challenge" | "correction" | "question" };

export function classifyOpenPauses<T extends HoldPause>(pauses: ReadonlyArray<T>): ClassifiedPause<T>[] {
  return pauses.flatMap((pause, index) => {
    if (pause.status !== "open") return [];
    const label = pause.label.trim();
    const token = /^(?:g-recaptcha-response|h-captcha-response|cf-turnstile-response)(?:-\d+)?$/i.test(label);
    // (Track 122) A Workday error pause that says its field needs a value is the candidate's question.
    const workdayQuestion = isWorkdayRequiredFieldPause({ fieldId: pause.fieldId ?? "", label, question: pause.question, upload: pause.upload });
    // (Track 144) The submit-time form-changed hold is the agent's own check, not a challenge the site showed: an automation fault for the manager.
    const formChanged = pause.fieldId === FORM_CHANGED_FIELD_ID;
    // (Track 185) A stored safeguard-halt echo is not a fault: dropped beside the safeguard pause it repeats, else read as the challenge.
    if (isWorkdaySafeguardHaltPause({ fieldId: pause.fieldId ?? "", question: pause.question })) {
      return pauses.some((other, at) => at !== index && other.status === "open" && other.safeguard) ? [] : [{ pause, index, kind: "challenge" as const }];
    }
    const fault = formChanged || (!workdayQuestion && (!label || token || /^Unlabeled \S+ control \d+$/i.test(label)
      || /::workday-error(?:-|::)|^\(workday errors\)$/i.test(pause.fieldId ?? "")
      || /\(workday errors\)$|Workday did not answer/i.test(label) || pause.fieldId === "site-security-code"));
    const correction = pause.safeguard && /^site-error-\d+$/.test(pause.fieldId ?? "");
    const kind = fault ? "fault" : correction ? "correction" : pause.safeguard ? "challenge" : "question";
    return [{ pause, index, kind }];
  });
}

type HoldRun = {
  status: string;
  atsConfirmed: boolean;
  suggestedAtsKind?: string | null;
  submissionApprovedAt?: string | null;
  pauses: ReadonlyArray<HoldPause>;
};

export function classifyRunHold(run: HoldRun): HoldReason | null {
  if (run.status === "failed") return "automation-fault";
  if (run.status !== "paused-needs-input" && run.status !== "awaiting-approval") return null;
  if (run.status === "awaiting-approval" && run.submissionApprovedAt) return "form-review";
  const open = classifyOpenPauses(run.pauses);
  if (open.some(({ pause }) => pause.fieldId === "site-security-code")) return "automation-fault";
  if (open.some(({ kind }) => kind === "challenge")) return "manual-challenge";
  if (open.some(({ kind }) => kind === "correction")) return "manual-field-correction";
  if (open.some(({ kind }) => kind === "question")) return "candidate-question";
  if (open.length || run.status === "paused-needs-input") return "automation-fault";
  return run.atsConfirmed || atsKindNeedsApproval(run.suggestedAtsKind) ? "approval" : "form-review";
}

export function candidateHold(reason: HoldReason): boolean {
  return reason === "candidate-question" || reason === "manual-challenge" || reason === "manual-field-correction" || reason === "approval";
}

const POST_SUBMIT = new Set(["field-errors", "refused", "challenged", "verification-code", "unknown"]);
const ACCOUNT_STOP = /^Automatic browser run waiting: (?:Workday|iCIMS) \S+:/i;
const AUTOMATION_STOP = /^Automatic browser run (?:failed|needs you|stopped):/i;
/**
 * (Track 153) The stop startBrowserRun logs for a no-form page that offers only named sign-in choices (signInChoicesReason in
 * browser-orchestrator.ts; not imported, to avoid a cycle), such as Microsoft Careers' apply page. The agent never signs in to a
 * third-party account or creates the site's account, so only the candidate's own sign-in clears it: a candidate-owned account stop.
 */
const SIGN_IN_CHOICES_STOP = /^Automatic browser run needs you: No application form was reached at \S+: the page shows only sign-in choices \(/;

export function isSignInChoicesStop(detail: string | null | undefined): boolean {
  return SIGN_IN_CHOICES_STOP.test(detail ?? "");
}

/** (Track 229) Paycom asking for an account with a password or an emailed code (paycom-start-step.ts paycomStopReasons; not imported, to avoid a cycle): only the candidate can clear it, an account stop like Track 153's. */
const PAYCOM_ACCOUNT_STOP = /^Automatic browser run needs you: Paycom at \S+ (?:asks you to create an account|asks for a verification code)\b/;

export function isPaycomAccountStop(detail: string | null | undefined): boolean {
  return PAYCOM_ACCOUNT_STOP.test(detail ?? "");
}
const TARGET_SKIP = /^Not pursued for your target: /;
const TERMINAL = new Set(["NOT_QUALIFIED", "SUBMITTED", "INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"]);
const INTERNAL_FAILURE = /^Application hold: (analysis|preparation) failed\.$/;
/**
 * AUTOMATIC_RETRY_PREFIX (pipeline-orchestrator.ts; not imported, to avoid a cycle). A job-level verified
 * requeue (automatic-retry.ts) logs it without a status change, and it must outrank the stop it requeued.
 */
const RETRIED_AFTER_FIX = /^Automatic run retried after a fix: /;
/**
 * DUPLICATE_CLOSE_PREFIX (stale-stop-settlement.ts; not imported, to avoid a cycle, like RETRIED_AFTER_FIX). Track 121: closing a
 * posting as a duplicate of another record logs it without a status change, and it must outrank the stop it settles.
 */
const CLOSED_AS_DUPLICATE = /^Closed as a duplicate of job /;
const PIPELINE_ERROR = /^(Analysis|Preparation) failed for ([a-f0-9-]{36}):/i;

export function recordApplicationHoldFailures(database: DatabaseSync, errors: ReadonlyArray<string>): void {
  for (const error of errors) {
    const parts = PIPELINE_ERROR.exec(error);
    if (!parts) continue;
    const [, stage, jobId] = parts;
    const posting = getJobPosting(database, jobId!);
    if (!posting) continue;
    if (posting.status !== (stage!.toLowerCase() === "analysis" ? "DISCOVERED" : "QUALIFIED")) continue;
    const detail = `Application hold: ${stage!.toLowerCase()} failed.`;
    const source = listApplicationEvents(database, posting.id).at(-1);
    if (source?.detail === detail) continue;
    logApplicationEvent(database, { jobId: posting.id, fromStatus: posting.status, toStatus: posting.status, detail });
  }
}

type Evidence = ReturnType<typeof readJobEvidence>[number];

export function mayHaveSubmitted(run: BrowserRun, evidence: ReadonlyArray<Pick<Evidence, "outcome">>): boolean {
  return run.status === "submitting" || run.status === "submitted" || run.status === "failed" || !!run.submissionApprovedAt
    || !!run.confirmationText || evidence.some((item) => POST_SUBMIT.has(item.outcome));
}

function evidenceReference(evidence: Evidence | undefined): string | null {
  return evidence ? holdIdentity([evidence.jobId, evidence.runId, evidence.outcome, evidence.capturedAt]) : null;
}

export function isFieldRefusal(item: { outcome: string; invalidFields?: ReadonlyArray<unknown> }): boolean {
  return item.outcome === "field-errors" || (item.outcome === "refused" && Boolean(item.invalidFields && item.invalidFields.length > 0));
}

function explainsPriorSubmit(run: BrowserRun, evidence: Evidence[]): boolean {
  const pausedWithoutApproval = run.status === "paused-needs-input" && !run.submissionApprovedAt;
  if (!pausedWithoutApproval && run.status !== "awaiting-approval") return false;
  if (evidence.some((item) => POST_SUBMIT.has(item.outcome) && !isFieldRefusal(item) && item.outcome !== "verification-code")) {
    return false;
  }
  const current = evidence[0];
  if (current && isFieldRefusal(current)) {
    return !run.submissionApprovedAt || Date.parse(current.capturedAt) < Date.parse(run.submissionApprovedAt);
  }
  return pausedWithoutApproval && current?.outcome === "verification-code" && run.pauses.some((pause) =>
    pause.fieldId === "site-security-code" && pause.status === "open");
}

function receiptInvestigation(run: BrowserRun, evidence: Evidence[], previous: ApplicationHold | undefined): { evidenceRef: string | null } | null {
  const prior = previous?.active && previous.reason === "possible-submission" ? previous : undefined;
  if (prior?.evidenceRef && !evidence.some((item) => evidenceReference(item) === prior.evidenceRef)) {
    return { evidenceRef: prior.evidenceRef };
  }
  if (explainsPriorSubmit(run, evidence)) return null;
  const postSubmit = evidence.filter(({ outcome }) => POST_SUBMIT.has(outcome));
  if (run.status === "awaiting-approval" && run.submissionApprovedAt && postSubmit.length === 0 && !prior) return null;
  if (!prior && !mayHaveSubmitted(run, postSubmit)) return null;
  // Keep a conflicting capture as the uncertainty anchor even if a newer capture records a rejection.
  const conflict = postSubmit.find((item) => !isFieldRefusal(item) && item.outcome !== "verification-code");
  return { evidenceRef: evidenceReference(conflict ?? postSubmit[0]) ?? prior?.evidenceRef ?? null };
}

export function observeApplicationHolds(database: DatabaseSync, dataDir: string) {
  const previous = listApplicationHolds(database);
  const byJob = new Map<string, ApplicationHold[]>();
  for (const hold of previous) byJob.set(hold.jobId, [...(byJob.get(hold.jobId) ?? []), hold]);
  const jobs = new Set([
    ...listApplicationHoldJobs(database).map(({ jobId }) => jobId),
    ...byJob.keys()
  ]);
  const observations: HoldObservation[] = [];
  const resolved = new Set<string>();

  for (const jobId of jobs) {
    const posting = getJobPosting(database, jobId);
    if (!posting) continue;
    const runs = listBrowserRuns(database, jobId);
    const timeline = listApplicationEvents(database, jobId);
    const source = timeline.slice().reverse().find((event) =>
      event.fromStatus !== event.toStatus || event.detail?.startsWith("Automatic browser run ")
        || TARGET_SKIP.test(event.detail ?? "") || INTERNAL_FAILURE.test(event.detail ?? "") || RETRIED_AFTER_FIX.test(event.detail ?? "")
        || CLOSED_AS_DUPLICATE.test(event.detail ?? "")
    );
    const prior = byJob.get(jobId) ?? [];
    if (TERMINAL.has(posting.status)) {
      for (const hold of prior) resolved.add(hold.key);
      continue;
    }
    const evidence = readJobEvidence(dataDir, jobId);
    const liveRuns = runs.filter((run) => run.status !== "cancelled");
    // Track 100: a failed submit whose every capture after the approval shows a CAPTCHA that blocked it, or whose submit
    // was never clicked, was not sent; it is held as a CAPTCHA or a fault, not as a possible submission.
    const notSent = new Map<string, "challenge" | "never-clicked">();
    for (const run of liveRuns) {
      if (run.status !== "failed" || run.confirmationText || applicationReceiptConfirmed(database, run.id)) continue;
      const own = evidence.filter((item) => item.runId === run.id);
      if (challengeNotSent(run, own, timeline)) notSent.set(run.id, "challenge");
      // A pruned capture must not read as never clicked: the run's earlier hold then named its evidence.
      else if (neverClickedNote(run, timeline, own) && !prior.find((hold) => hold.runId === run.id)?.evidenceRef) notSent.set(run.id, "never-clicked");
    }
    const possible = liveRuns.flatMap((run) => {
      if (run.status === "submitted" || run.confirmationText || applicationReceiptConfirmed(database, run.id)) return [];
      if (notSent.has(run.id)) return [];
      const receipt = receiptInvestigation(run, evidence.filter((item) => item.runId === run.id), prior.find((hold) => hold.runId === run.id));
      return receipt ? [{ run, ...receipt }] : [];
    });
    if (possible.length > 0) {
      for (const { run, evidenceRef } of possible) {
        observations.push({ jobId, runId: run.id, owner: "manager", reason: "possible-submission",
          identity: holdIdentity(["possible-submission", evidenceRef]), evidenceRef, sourceEventId: source?.id ?? null });
      }
      for (const hold of prior) if (!possible.some(({ run }) => run.id === hold.runId)) resolved.add(hold.key);
      continue;
    }

    const latest = runs[0]?.status === "cancelled" ? undefined : runs[0];
    const targetSkipped = TARGET_SKIP.test(source?.detail ?? "");
    for (const hold of prior) {
      if (targetSkipped || (latest ? hold.runId !== latest.id : hold.runId !== null)) resolved.add(hold.key);
    }
    if (targetSkipped) continue;
    if (latest && (latest.status === "submitted" || latest.confirmationText || applicationReceiptConfirmed(database, latest.id))) {
      resolved.add(applicationHoldKey(jobId, latest.id));
      continue;
    }

    const pipelineFault = INTERNAL_FAILURE.exec(source?.detail ?? "")?.[1];
    if (pipelineFault && posting.status === (pipelineFault === "analysis" ? "DISCOVERED" : "QUALIFIED")) {
      for (const hold of prior) if (hold.runId) resolved.add(hold.key);
      observations.push({ jobId, runId: null, owner: "manager", reason: "automation-fault",
        identity: holdIdentity(pipelineFault), evidenceRef: null, sourceEventId: source?.id ?? null });
      continue;
    }
    if (latest && posting.status === "APPLYING") {
      const reason = notSent.get(latest.id) === "challenge" ? "manual-challenge" : classifyRunHold(latest);
      if (reason) {
        const old = prior.find((hold) => hold.runId === latest.id);
        const evidenceRef = evidenceReference(evidence.find((item) => item.runId === latest.id)) ?? old?.evidenceRef ?? null;
        const pauses = classifyOpenPauses(latest.pauses)
          .filter(({ kind }) => candidateHold(reason) ? kind !== "fault" : kind === "fault")
          .map(({ index, pause, kind }) => [index, pause.fieldId, pause.label, pause.question, pause.upload, kind]);
        observations.push({ jobId, runId: latest.id, owner: candidateHold(reason) ? "candidate" : "manager", reason,
          identity: holdIdentity([reason, evidenceRef, pauses]), evidenceRef, sourceEventId: source?.id ?? null });
      } else resolved.add(applicationHoldKey(jobId, latest.id));
    } else if (!latest && posting.status === "READY_FOR_REVIEW") {
      // Track 131: the one-graduation-profile-per-company stop is a company limit like the cap, not a fault, so it holds nothing.
      // Track 153: a page that offers only sign-in choices waits for the candidate's own sign-in, never an automation fault.
      const signIn = isSignInChoicesStop(source?.detail);
      // Track 229: Paycom's account or emailed-code stop waits for the candidate the same way.
      // Track 232: so does a sign-in or create-account form on a site whose accounts the agent does not handle.
      const candidateAccount = signIn || isPaycomAccountStop(source?.detail) || isAccountFormStop(source?.detail);
      const reason = isYearHoldStop(source?.detail) ? null
        : candidateAccount || ACCOUNT_STOP.test(source?.detail ?? "") ? "account-stop" : AUTOMATION_STOP.test(source?.detail ?? "") ? "automation-fault" : null;
      const verification = getCurrentPackage(database, jobId)?.verification;
      if (reason && verification && !verification.blocked) {
        const evidenceRef = evidenceReference(evidence.find((item) => item.runId === null)) ?? prior.find((hold) => !hold.runId)?.evidenceRef ?? null;
        observations.push({ jobId, runId: null, owner: candidateAccount ? "candidate" : "manager", reason, identity: holdIdentity([reason, evidenceRef]),
          evidenceRef, sourceEventId: source?.id ?? null });
      } else if (source || verification?.blocked) resolved.add(applicationHoldKey(jobId, null));
    } else if (latest) resolved.add(applicationHoldKey(jobId, latest.id));
    else if (source) resolved.add(applicationHoldKey(jobId, null));
  }
  return { observations, resolved };
}

/**
 * Track 85: whether a run is a policy submit held as a possible submission until a receipt check: failed, approved,
 * unconfirmed, with its note (isPossibleSubmissionNote) logged at or after its approval.
 */
export function awaitsReceipt(database: DatabaseSync, run: Pick<BrowserRun, "jobId" | "status" | "submissionApprovedAt" | "confirmationText">): boolean {
  const approvedAt = run.submissionApprovedAt;
  if (run.status !== "failed" || !approvedAt || run.confirmationText) return false;
  return listApplicationEvents(database, run.jobId).some((event) => isPossibleSubmissionNote(event.detail) && event.createdAt >= approvedAt);
}

export function refreshApplicationHolds(database: DatabaseSync, dataDir: string, now = new Date()): ApplicationHold[] {
  return reconcileApplicationHolds(database, () => observeApplicationHolds(database, dataDir), now.toISOString());
}

export function acquireHoldDeliveryGuard(dataDir: string, recipient: string): (() => void) | null {
  return acquireApplicationHoldDeliveryLock(join(dataDir, ".hold-delivery", `${holdIdentity(recipient)}.sqlite`));
}

export const candidateDeliveryRecipient = (userId: string): string => `candidate:${holdIdentity(userId)}`;
