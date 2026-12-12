import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Page } from "playwright-core";
import { ZodError } from "zod";

import {
  getBaseResume,
  getBrowserRun,
  getBrowserSession,
  getCandidate,
  getCurrentFact,
  getCurrentPackage,
  getCurrentQuestionAnswer,
  getDatabase,
  getJobPosting,
  getResumeVariantDocument,
  getResumeVariantMarkdown,
  listApplicationEvents,
  listBrowserRunIdsByStatus,
  listBrowserRuns,
  listResumeEntries,
  listResumeVariants,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  questionAliasStoreAvailable,
  recordQuestionAlias,
  saveBrowserRun,
  saveQuestionAnswer,
  setJobStatus,
  updateBrowserRun,
  withApplicationHoldTransaction,
  type CurrentPackage
} from "@internship-agent/db";
import {
  absentDecisionFields,
  applicationWallKind,
  applicationWallReason,
  applyDecisions,
  attachRunTrace,
  atsFlowFor,
  capturePostSubmitEvidence,
  challengePause,
  choicesNotTaken,
  claimedSiteHoldReason,
  classifyAts,
  classifyFieldRole,
  ClosedJobRedirect,
  closedPostingNotice,
  createApplicationPage,
  createWorkdayPage,
  fieldIdentities,
  formChangedPause,
  formRemap,
  hasApplicationFields,
  hasIcimsApplication,
  hasIcimsSteps,
  hasSmartRecruitersOneClick,
  icimsChallengeHandOff,
  hasJobviteConsent,
  gotoNoticingClosedJobRedirect,
  hasPostingClosedNotice,
  hasSiteNavigation,
  hasStepButtons,
  hasSteppedWalk,
  icimsHostOf,
  hasTranscriptField,
  hispanicCheckboxChoice,
  invalidFieldPauses,
  conditionalYesFollowUp,
  isCityOrPostalLabel,
  isHandshakeHost,
  isSensitiveRole,
  isSmartRecruitersOneClickUrl,
  matchSelfIdentificationOption,
  multiStepStopReason,
  planAutofill,
  pruneRunTraces,
  runTraceOf,
  runTracesRoot,
  securityCodePause,
  signInChoicesNotice,
  postSubmitEvidenceOf,
  recognizeCurrentForm,
  rekeyToForm,
  resolveDataDir,
  renderHtmlToPdf,
  resumePdfPath,
  ripplingClosedPostingNotice,
  workableJobBoardShown,
  sameFieldIdentity,
  shouldRunHeadless,
  siteWallReason,
  smartRecruitersOneClickReason,
  startRunTrace,
  steppedWalkEligible,
  submitAndConfirm,
  submitDisabledHold,
  submitTargetHoldReason,
  submitTargetPause,
  finalSubmitHoldReason,
  unverifiedSubmission,
  CHALLENGE_FIELD_ID,
  FORM_CHANGED_CLEARED_NOTE,
  FORM_CHANGED_FIELD,
  FORM_CHANGED_KEPT_NOTE,
  SECURITY_CODE_FIELD_ID,
  SMARTRECRUITERS_CONTROL_PREFIX,
  SUBMIT_TARGET_FIELD,
  SubmissionChallenged,
  SubmissionCodeNotFound,
  SubmissionHeld,
  SubmissionNeedsInput,
  SubmissionUnverified,
  traceArtifactsDir,
  traceSnapshotsWanted,
  unfilledPause,
  veteranClassificationLeftEmpty,
  withChallengeHandoff,
  withFieldIdentities,
  wrapUntracedMethods,
  type ApplyDecisionsOptions,
  type BrowserPage,
  type ChallengeHandoff,
  type EducationInputs,
  type FieldResolution,
  type IcimsAccountSteps,
  type PlannerInputs,
  type PostSubmitEvidence,
  type UnfilledField,
  type VisibleChallenge,
  type WorkdayPage,
  type WorkdayWalkResult
} from "@internship-agent/browser";
import {
  aiReviewMatchLabel,
  answerKindFor,
  applicationChannelFor,
  ATS_KIND_LABELS,
  atsKindOwnsUrl,
  AUTO_SUBMIT_EVENT,
  autoSubmitBlockers,
  boundDecisionText,
  boundPauseQuestion,
  clipDecisionText,
  derivedAnswerLabel,
  factDefinitions,
  highSchoolPlaceOf,
  isMultiSelectField,
  isQuestionCutOff,
  isSteppedRun,
  isWorkdayErrorPauseId,
  isWorkdaySignatureDateErrorPause,
  isWorkdaySkillsFieldId,
  manualOnly,
  normalizeQuestionText,
  ORACLE_ATTACHED_RESUME_FIELD,
  questionTextOf,
  parseWorkdayUrl,
  planApplicationHistory,
  resumeOnForm,
  scopeKey,
  SKILL_SET_FACT_KEYS,
  skillSetKeysFor,
  formatMultiSelectAnswer,
  spanFalseNegativeEventDetail,
  spanRevocationEventDetail,
  spanStaleEventDetail,
  standingConsentSettings,
  uncapturedSiteRun,
  workdayErrorLabelAnswerKey,
  workdayRequiredFieldLabel,
  workdaySiteKey,
  type QuestionAliasTarget,
  type QuestionResolution,
  type SkillSetKey,
  type StandingConsentSettings
} from "@internship-agent/domain";
import { accountFormStopReason } from "@internship-agent/domain";
import type {
  ApplicationChannel,
  ApplicationProfile,
  ApplicationType,
  AtsKind,
  BaseResume,
  BrowserField,
  BrowserRun,
  FillDecision,
  JobPosting,
  PauseRecord,
  QuestionContext,
  RecognizedForm
} from "@internship-agent/domain";
import { renderResumeDocumentHtml, renderResumeHtml } from "@internship-agent/resume";

import {
  currentCandidateDocument,
  rebindSupersededBaseResume,
  resumeReplacedApprovalMessage,
  stageBaseResumeForUpload,
  uploadedResumeFor,
  uploadedResumeReason,
  verifiedCandidateDocumentPath
} from "./base-resume-service";
import { settleOracleResumeOnLoad } from "./oracle-attached-resume";
import { saveApplicationRecordQuietly, type ApplicationRecordWriter } from "./application-record";
import { answerCandidateQuestion, reconcileFullQuestion, resolveCandidateQuestion, reusableAvailabilityWindow, savedHighestEducation } from "./candidate-service";
import { savedSkillSet, saveSkillSetAnswer } from "./skill-sets";
import { citizenStatusListResolution, ircaPreambleWorkAuthorization } from "./work-authorization-wordings";
import { companyStanding, profileLabel, yearHoldMessage } from "./company-policy";
import { gmailMailboxFactory } from "./gmail-mailbox";
import { greenhouseSecurityCodeLookup } from "./greenhouse-security-code";
import { passOracleEmailStep, type OracleEmailStepSettings } from "./oracle-email-step";
import { passPaycomStartStep } from "./paycom-start-step";
import { assertHandshakeSignedIn } from "./handshake-session-service";
import { applyVoiceDrafts, createDefaultVoiceDrafter, draftSourcesFor, type VoiceDrafter } from "./voice-drafting";
import { createDefaultPauseReviewer, type PauseReviewer } from "./pause-review";
import { employerGreenhouseJobId, findGreenhouseBoardListing, findGreenhouseEmbed, type GreenhouseBoardListingLookup, type GreenhouseEmbedLookup } from "./greenhouse-embed-board";
import { findWorkableJobListing, type WorkableJob, type WorkableJobListingLookup } from "./workable-job-listing";
import { AutomaticRunStopped, IcimsAccountHeld, PostingClosed, transientNetworkErrorCode, WorkdayAccountHeld, WorkdayEntryStopped } from "./run-errors";
import { clearanceNeverHeldSettles, currentlyEnrolledSettles, postingLocationNames, postingQuestionContext, savedSelfIdentification, sponsorshipCitizenSettles, usCitizenSettles, usNoSponsorshipSettles, usRelocationSettles } from "./saved-answers";
import {
  failureStop,
  fillStops,
  logRunTraceQuietly,
  saveCoveringDialogEvidenceQuietly,
  saveIcimsEvidenceQuietly,
  savePostSubmitEvidenceQuietly,
  saveStopEvidenceQuietly,
  saveWorkdayEvidenceQuietly,
  workdayStops
} from "./submit-evidence";
import { ensureIcimsAccount, type IcimsAccountRuntime } from "./icims-account-service";
import { postingPageStartUrl } from "./application-identity";
import { icimsSteppedSite } from "./icims-application-run";
import { smartRecruitersSteppedSite } from "./smartrecruiters-oneclick-run";
import { getIcimsAccount } from "./icims-account-store";
import { acceptJobviteConsentStep, logStandingAcceptances, logStandingDialogAcceptance, logStandingDialogLeft, standingPlannerInputs } from "./standing-consent";
import {
  answerForPause,
  answeredDecisionForPause,
  answeredPauseDecision,
  pauseAnswerEventDetail,
  pauseReplacedEventDetail,
  planPauseMemory,
  rememberedAnswerFor,
  usedOnce,
  type PauseAnswerOutcome
} from "./question-answers";
import {
  aliasResolutionFor,
  conditionalAntecedentAnswer,
  fillTimeoutStop,
  logAliasHits,
  matchKindFor,
  pauseReviewEligible,
  savedAnswerEventDetail,
  savedAnswerEventPrefixes,
  savedAnswerTargetText,
  selfIdentificationEventDetail,
  selfIdentificationStopEligible,
  sensitiveStopSettlement,
  settleAliasHits,
  signatureDateEventDetail,
  stopEligible,
  type AliasHit,
  type SavedMatchKind,
  type SensitiveSettlement
} from "./pause-recheck";
import { buildSpanBasis, verifyCitationRefs } from "./span-basis";
import { revokedFactDecision } from "./stale-fact-decisions";
import { continueSteppedRun, startSteppedRun, submitSteppedRun, type SteppedRunDeps } from "./stepped-form-run";
import { blockedPause, walkWorkday, workdayNetworkError, WorkdaySignInRequired, type WorkdayRunContext } from "./workday-run";
import { workdayAccountWait, type WorkdayAccountRuntime } from "./workday-account-service";
import { getWorkdayAccount } from "./workday-account-store";
import type { VerificationMailboxFactory } from "./workday-verification-mail";

export type PageFactory = (url: string) => Promise<BrowserPage>;

/** Track 210: a field read inside SmartRecruiters' one-click spl-* components (smartrecruiters-oneclick-controls.ts). */
const isSmartRecruitersField = (field: BrowserField): boolean => field.id.startsWith(SMARTRECRUITERS_CONTROL_PREFIX) && field.kind !== "unknown";

export { AutomaticRunStopped } from "./run-errors";
export { PostingClosed, SiteUnavailable, WorkdayEntryStopped } from "./run-errors";
export { WorkdayAccountHeld } from "./run-errors";
export { IcimsAccountHeld } from "./run-errors";

/**
 * Where the application form lives: Lever, Ashby, and Workable host it on a
 * sibling path of the posting; the others show it on the posting or behind
 * its Apply button.
 */
export function applicationUrlFor(source: { externalApplicationUrl?: string | null; companyCareersUrl?: string | null; sourceUrl?: string | null }): string | null {
  const url = source.externalApplicationUrl ?? source.companyCareersUrl ?? source.sourceUrl ?? null;
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parsed.hostname === "jobs.lever.co" && parts.length === 2) return `https://jobs.lever.co/${parts[0]}/${parts[1]}/apply`;
    if (parsed.hostname === "jobs.ashbyhq.com" && parts.length === 2) return `https://jobs.ashbyhq.com/${parts[0]}/${parts[1]}/application`;
    // Workable's posting overview: its application form is the sibling /apply/ page (Track 77).
    if (parsed.hostname === "apply.workable.com" && parts.length === 3 && parts[1] === "j") return `https://apply.workable.com/${parts[0]}/j/${parts[2]}/apply/`;
  } catch {
    return url;
  }
  return url;
}

/** Prints resume HTML to a PDF file and reports its page count; tests pass a stub. */
export type PdfRenderer = (html: string, outputPath: string) => Promise<{ pages: number }>;

export type RunReport = {
  run: BrowserRun;
  form: RecognizedForm;
  applied: number;
};

/**
 * A run may start from an approved package, or again after the latest run
 * failed or was cancelled, as long as no run was ever submitted (or is
 * mid-submission): a retry can never double-apply.
 */
function startBlocker(database: DatabaseSync, jobId: string, status: string, automatic = false): string | null {
  if (status === "APPROVED") return null;
  // An automatic run stands in for the package approval; the candidate's
  // approval at the submit step is then the only human gate.
  if (automatic && status === "READY_FOR_REVIEW") return null;
  if (status === "APPLYING") {
    const runs = listBrowserRuns(database, jobId);
    if (runs.some((run) => run.status === "submitted" || run.status === "submitting")) {
      return "This application already has a submitted run.";
    }
    if (runs[0] && (runs[0].status === "failed" || runs[0].status === "cancelled")) return null;
    return "A browser run for this application is still open; continue or cancel it first.";
  }
  return `Browser runs start only from approved packages; this posting is ${status.toLocaleLowerCase("en-US").replace(/_/g, " ")}.`;
}

export function canStartBrowserRun(jobId: string, database: DatabaseSync = getDatabase()): boolean {
  const posting = getJobPosting(database, jobId);
  return posting !== null && startBlocker(database, jobId, posting.status) === null;
}

function requireApprovedPackage(database: DatabaseSync, jobId: string, automatic = false) {
  const posting = getJobPosting(database, jobId);
  if (!posting) throw new Error("The posting is unknown.");
  const blocker = startBlocker(database, jobId, posting.status, automatic);
  if (blocker) throw new Error(blocker);
  const current = getCurrentPackage(database, jobId);
  if (!current?.verification || current.verification.blocked) {
    throw new Error("Browser runs start only from verified packages.");
  }
  const variant = listResumeVariants(database, jobId)[0];
  if (!variant) throw new Error("Browser runs need a resume variant; prepare the application first.");
  return { posting, current, variant };
}

/**
 * Where a real run's Playwright trace is kept when the run stops, pauses, or
 * fails (Track 42, packages/browser/src/run-trace.ts): the job, the run once
 * it has an id, and the saved account values the kept trace must not hold.
 */
type RunTraceTarget = { database: DatabaseSync; jobId: string; runId: string | null; neverStored?: (url: string) => string[] };

/** Track 113: with a candidate handoff, every page the run opens hands a visible challenge to the candidate (withChallengeHandoff), and a whole-page check shown on opening is handed over before anything is read. */
function withHandoff(openPage: PageFactory, handoff: ChallengeHandoff | null | undefined): PageFactory {
  if (!handoff) return openPage;
  return async (url) => {
    const page = withChallengeHandoff(await openPage(url), handoff);
    await page.handOffPageCheck?.();
    return page;
  };
}

async function defaultOpenPage(url: string, dataDir: string, trace: RunTraceTarget | null = null): Promise<BrowserPage> {
  // The Playwright page plus iCIMS's account steps and Jobvite's consent step (taken only when their settings are on).
  return openProfilePage(url, dataDir, createApplicationPage, trace);
}

async function openProfilePage<T extends BrowserPage>(url: string, dataDir: string, adapt: (page: Page) => T, trace: RunTraceTarget | null = null): Promise<T> {
  mkdirSync(join(dataDir, "browser-profile"), { recursive: true });
  const artifacts = traceArtifactsDir(dataDir);
  mkdirSync(artifacts, { recursive: true, mode: 0o700 });
  chmodSync(artifacts, 0o700);
  const context = await chromium.launchPersistentContext(join(dataDir, "browser-profile"), {
    // Visible by default: real runs look like the candidate's own browser.
    headless: shouldRunHeadless(),
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
    tracesDir: artifacts
  });
  // Every real run is traced; the trace is kept only when the run does not end cleanly.
  const recorder = trace ? await startRunTrace(context, { dir: runTracesRoot(dataDir, trace.jobId), runId: trace.runId, snapshots: traceSnapshotsWanted(url) }) : null;
  const page = await context.newPage();
  const finishTrace = async (): Promise<void> => {
    if (!recorder || !trace) return;
    let neverStored: string[] | null;
    try {
      neverStored = trace.neverStored?.(page.url()) ?? [];
    } catch {
      neverStored = null;
    }
    const result = await recorder.finish(neverStored);
    logRunTraceQuietly(trace.database, trace.jobId, recorder.runId(), result);
    pruneRunTraces(dataDir);
  };
  try {
    await gotoNoticingClosedJobRedirect(page, url);
  } catch (error) {
    // A page that never opened keeps its trace, and its browser is closed.
    await finishTrace();
    await context.close().catch(() => undefined);
    // (Track 186) Greenhouse redirected the job to its board's error=true address and the board looped (DriveWealth): closed.
    if (error instanceof ClosedJobRedirect) throw new PostingClosed(closedJobRedirectReason(error.url));
    throw error;
  }
  const adapter = adapt(page);
  if (recorder) {
    wrapUntracedMethods(adapter, recorder);
    attachRunTrace(adapter, recorder);
  }
  const closePage = adapter.close.bind(adapter);
  adapter.close = async () => {
    try {
      await finishTrace();
    } finally {
      await closePage();
      await context.close();
    }
  };
  return adapter;
}

/**
 * The candidate's alternate (2029) application profile applies to
 * Handshake Quick Apply / Apply runs and to any run whose form asks for a
 * transcript: the 2029 resume, the transcript, and 2029 graduation answers
 * travel together so the application stays consistent.
 */
function runChannel(applicationType: ApplicationType | undefined, transcriptRequired: boolean): ApplicationChannel | null {
  return applicationChannelFor(applicationType) ?? (transcriptRequired ? "handshake_internal" : null);
}

function questionContextFor(channel: ApplicationChannel | null): QuestionContext {
  return channel ? { applicationChannel: channel } : {};
}

function usesTranscript(decisions: FillDecision[]): boolean {
  return decisions.some((decision) => decision.basis?.kind === "candidate_document");
}

/** Every resume upload sends the candidate's uploaded resume for the profile, when there is one; nothing is printed. */
function withUploadedResume(decisions: FillDecision[], resume: BaseResume | null, profile: ApplicationProfile): FillDecision[] {
  if (!resume) return decisions;
  return decisions.map((decision): FillDecision => decision.action === "upload" && decision.basis?.kind === "variant"
    ? { ...decision, basis: { kind: "base_resume", baseResumeId: resume.id }, reason: uploadedResumeReason(resume, profile) }
    : decision);
}

/**
 * Each field the page would not take (applyDecisions' `unfilled`) becomes a
 * pause in place of its decision: the run waits for the candidate instead of
 * stopping on a timeout. The run's id lets a covering-dialog pause name its
 * evidence.
 */
function pauseUnfilled(
  form: RecognizedForm,
  decisions: FillDecision[],
  pauses: PauseRecord[],
  unfilled: UnfilledField[],
  runId: string
): { decisions: FillDecision[]; pauses: PauseRecord[] } {
  const fields = new Map(form.fields.map((field) => [field.id, field]));
  let nextDecisions = decisions;
  let nextPauses = pauses;
  for (const entry of unfilled) {
    const field = fields.get(entry.fieldId);
    if (!field) continue;
    const held = unfilledPause(field, entry.reason, runId);
    nextDecisions = nextDecisions.map((decision) => (decision.fieldId === entry.fieldId ? held.decision : decision));
    nextPauses = [...nextPauses.filter((pause) => pause.fieldId !== entry.fieldId), held.pause];
  }
  return { decisions: nextDecisions, pauses: nextPauses };
}

/**
 * applyDecisions' options for a run: the first field a modal dialog over the
 * form leaves unfilled saves one capture of it for the run (Track 39), while
 * the dialog is still up. A dialog the candidate's standing settings accept is
 * agreed to with its one agree button and logged with its exact text; a
 * covering dialog left to the candidate is logged with the reason (Track 40).
 */
function coveringDialogCapture(
  database: DatabaseSync,
  dataDir: string,
  run: { id: string; jobId: string },
  page: BrowserPage,
  standing: StandingConsentSettings
): ApplyDecisionsOptions {
  return {
    onCoveringDialog: (evidence) => saveCoveringDialogEvidenceQuietly({ database, dataDir, run, page, evidence }),
    standingDialogs: {
      settings: standing,
      onAccepted: (acceptance) => logStandingDialogAcceptance(database, run.jobId, acceptance),
      onLeft: (left) => logStandingDialogLeft(database, run.jobId, left)
    }
  };
}

/** The uploaded resume a run's decisions send, if any. */
function uploadedBaseResumeId(decisions: FillDecision[]): string | null {
  for (const decision of decisions) {
    if (decision.action === "upload" && decision.basis?.kind === "base_resume") return decision.basis.baseResumeId;
  }
  return null;
}

/**
 * Resolves every upload decision to a file, each from its own basis.
 * Transcript fields get the stored transcript; a `base_resume` upload gets a
 * checksum-verified copy of the candidate's uploaded resume (still its
 * channel's current upload) under its own file name; a `variant` upload gets
 * the verified variant rendered to PDF, printed only when some upload needs
 * it. Every candidate file is checked before anything is printed.
 */
async function prepareUploads(
  database: DatabaseSync,
  dataDir: string,
  source: ResumeSource,
  decisions: FillDecision[],
  renderPdf: PdfRenderer
): Promise<(decision: FillDecision) => string | null> {
  const uploads = decisions.filter((decision) => decision.action === "upload");
  if (uploads.length === 0) return () => null;
  const documentPaths = new Map<string, string>();
  for (const decision of uploads) {
    if (decision.basis?.kind === "candidate_document" && !documentPaths.has(decision.basis.documentId)) {
      documentPaths.set(decision.basis.documentId, verifiedCandidateDocumentPath(database, dataDir, decision.basis.documentId));
    }
  }
  const baseResumePaths = new Map<string, string>();
  for (const decision of uploads) {
    if (decision.basis?.kind === "base_resume" && !baseResumePaths.has(decision.basis.baseResumeId)) {
      baseResumePaths.set(decision.basis.baseResumeId, stageBaseResumeForUpload(database, dataDir, source.jobId, decision.basis.baseResumeId));
    }
  }
  const needsVariant = uploads.some((decision) => decision.basis?.kind === "variant");
  const variantPath = needsVariant ? await prepareResumePath(database, dataDir, source, renderPdf) : null;
  return (decision) => {
    if (decision.action !== "upload") return null;
    if (decision.basis?.kind === "candidate_document") return documentPaths.get(decision.basis.documentId) ?? null;
    if (decision.basis?.kind === "base_resume") return baseResumePaths.get(decision.basis.baseResumeId) ?? null;
    return variantPath;
  };
}

/** The graduation answer the 2029 profile uses; the tailored resume prints it on that profile. */
function alternateGraduationDate(database: DatabaseSync, candidateId = LOCAL_CANDIDATE_ID): string | null {
  const value = getCurrentFact(database, candidateId, "graduation_date", { kind: "application_channel", channel: "handshake_internal" })?.value;
  return typeof value === "string" ? value : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The graduation date a run's education end month and year come from, and
 * its basis: on the transcript profile only its own 2029 answer (never the
 * default date); on the default profile the global answer, else the profile's
 * graduation date. Absent when that profile has none, so the fields pause.
 */
function runGraduation(
  database: DatabaseSync,
  candidateId: string,
  profile: ApplicationProfile,
  candidate: ReturnType<typeof getCandidate>
): EducationInputs["graduation"] {
  if (profile === "transcript") {
    const scope = { kind: "application_channel" as const, channel: "handshake_internal" as const };
    const value = getCurrentFact(database, candidateId, "graduation_date", scope)?.value;
    return typeof value === "string" && ISO_DATE.test(value)
      ? { date: value, basis: { kind: "fact", key: "graduation_date", scope: scopeKey(scope) } }
      : undefined;
  }
  const value = getCurrentFact(database, candidateId, "graduation_date", { kind: "global" })?.value;
  if (typeof value === "string" && ISO_DATE.test(value)) return { date: value, basis: { kind: "fact", key: "graduation_date", scope: "global" } };
  const date = candidate?.graduationDate;
  return date && ISO_DATE.test(date) ? { date, basis: { kind: "profile", field: "graduationDate" } } : undefined;
}

type ResumeSource = {
  jobId: string;
  variantId: string | null;
  channel: ApplicationChannel | null;
  /** Prints the tailored resume with this graduation date (a Workday form that asked for a transcript). */
  graduationDate?: string | null;
};

async function prepareResumePath(
  database: DatabaseSync,
  dataDir: string,
  source: ResumeSource,
  renderPdf: PdfRenderer
): Promise<string | null> {
  // The generated variant, printed only when the run sends no uploaded resume
  // (see withUploadedResume / uploadedResumeFor). The 2029 profile (Handshake
  // Quick Apply / Apply, or a form asking for a transcript) prints it with the
  // candidate's 2029 graduation answer, as Workday does. Its one-page limit
  // applies only to this generated print.
  if (!source.variantId) return null;
  const graduationDate = source.graduationDate ?? (source.channel === "handshake_internal" ? alternateGraduationDate(database) : null);
  if (source.channel === "handshake_internal" && !graduationDate) {
    throw new Error("This application uses your 2029 profile (Handshake Quick Apply / Apply, or a form that asks for a transcript), and no 2029 graduation date is recorded. Answer the graduation question for the 2029 profile in candidate memory, then start the run again.");
  }
  const printed = await printResumeVariant(database, dataDir, source.jobId, source.variantId, renderPdf, graduationDate);
  if (!printed) return null;
  if (printed.pages > 1) {
    throw new Error(`The generated resume runs to ${printed.pages} pages. Trim or archive entries on the Resume page, then prepare the application again.`);
  }
  return printed.path;
}

/**
 * Prints a frozen resume variant exactly as an upload would: structured
 * variants from their document, older variants from their markdown snapshot.
 */
export async function printResumeVariant(
  database: DatabaseSync,
  dataDir: string,
  jobId: string,
  variantId: string,
  renderPdf: PdfRenderer = renderHtmlToPdf,
  graduationDate: string | null = null
): Promise<{ path: string; pages: number } | null> {
  const frozen = getResumeVariantDocument(database, variantId);
  const markdown = frozen ? null : getResumeVariantMarkdown(database, variantId);
  if (!frozen && !markdown) return null;
  if (graduationDate && !frozen?.education) {
    throw new Error("This resume has no structured education line, so its graduation year cannot change to match the transcript. Prepare the application again.");
  }
  // Only the graduation date changes: the candidate's own alternate answer.
  const document = frozen && graduationDate && frozen.education
    ? { ...frozen, education: { ...frozen.education, graduationDate } }
    : frozen;
  const standard = resumePdfPath(resolveDataDir(dataDir), jobId, variantId);
  const path = graduationDate ? standard.replace(/\.pdf$/, `-graduating-${graduationDate}.pdf`) : standard;
  const { pages } = await renderPdf(document ? renderResumeDocumentHtml(document) : renderResumeHtml(markdown ?? ""), path);
  return { path, pages };
}

export type ResumeVariantUse = { variantId: string; label: string; used: boolean };

/**
 * Which resume an application actually sends, per variant. Browser runs
 * record the truth (the candidate's uploaded resume, or the variant they
 * printed); before any run, a posting is known to send the candidate's
 * uploaded resume for its expected profile when one is stored (the 2029
 * resume on Handshake Quick Apply / Apply, the default one elsewhere, the
 * 2029 one if the form turns out to ask for a transcript), and otherwise the
 * newest variant.
 */
export function getResumeVariantUsage(jobId: string, database: DatabaseSync = getDatabase()): ResumeVariantUse[] {
  const variants = listResumeVariants(database, jobId);
  const runs = listBrowserRuns(database, jobId).filter((run) => run.status !== "cancelled");
  const applicationType = getJobPosting(database, jobId)?.source.applicationType;
  const uploadedResume = (run: BrowserRun) => run.decisions.some((decision) =>
    (decision.action === "upload" || decision.action === "keep")
    && (decision.basis?.kind === "variant" || decision.basis?.kind === "base_resume"));
  const named = (resume: BaseResume) => `your uploaded ${resume.channel === "handshake_internal" ? "2029 " : ""}resume "${resume.label}"`;
  const printedVariant = (run: BrowserRun) => run.decisions.some((decision) => decision.action === "upload" && decision.basis?.kind === "variant");
  const uploadedDefault = uploadedResumeFor("default", database);
  const uploaded2029 = uploadedResumeFor("transcript", database);
  return variants.map((variant, index) => {
    const run = runs.find((entry) => entry.variantId === variant.id);
    if (run) {
      if (run.baseResumeId && !printedVariant(run)) {
        const sent = getBaseResume(database, run.baseResumeId);
        return {
          variantId: variant.id,
          label: `Not used: this application ${run.status === "submitted" ? "sent" : "sends"} ${sent ? named(sent) : "your uploaded resume"}`,
          used: false
        };
      }
      if (run.decisions.some((decision) => decision.fieldId === ATTACHED_RESUME_FIELD && decision.action === "keep")) {
        return { variantId: variant.id, label: "Not used: Handshake Quick Apply sends the resume on your Handshake account", used: false };
      }
      if (!uploadedResume(run)) return { variantId: variant.id, label: "Not used: the application form asked for no resume upload", used: false };
      if (run.status === "submitted") return { variantId: variant.id, label: "Uploaded with the submitted application", used: true };
      return { variantId: variant.id, label: "Used by the current browser run", used: true };
    }
    if (index > 0) return { variantId: variant.id, label: "Earlier preparation, not used", used: false };
    if (applicationChannelFor(applicationType) === "handshake_internal") {
      if (uploaded2029) {
        return {
          variantId: variant.id,
          label: `Not used: Handshake uploads send ${named(uploaded2029)}; Quick Apply keeps your Handshake resume once you confirm it`,
          used: false
        };
      }
      return {
        variantId: variant.id,
        label: "Printed with your 2029 graduation date if Handshake asks for an upload; Quick Apply keeps your Handshake resume once you confirm it",
        used: true
      };
    }
    if (uploadedDefault) {
      return {
        variantId: variant.id,
        label: `Not used: this application will send ${named(uploadedDefault)} (${uploaded2029 ? `or ${named(uploaded2029)}` : "the tailored resume printed with your 2029 graduation date"} if the form asks for a transcript)`,
        used: false
      };
    }
    if (uploaded2029) {
      return {
        variantId: variant.id,
        label: `Will be uploaded as a PDF (${named(uploaded2029)} goes instead if the form asks for a transcript)`,
        used: true
      };
    }
    return {
      variantId: variant.id,
      label: "Will be uploaded as a PDF (printed with your 2029 graduation date if the form asks for a transcript)",
      used: true
    };
  });
}

/**
 * Handshake Quick Apply / Apply runs happen inside the "Apply to …" dialog:
 * open it before reading or filling anything. A Handshake-internal posting
 * without a Quick apply button stops the run instead of guessing.
 */
async function enterHandshakeDialog(page: BrowserPage, applicationType: ApplicationType | undefined): Promise<boolean> {
  if (applicationType !== "HANDSHAKE_INTERNAL" || !isHandshakeHost(new URL(page.url()).hostname)) return false;
  if (!page.openApplicationDialog) return false;
  if (!(await page.openApplicationDialog())) {
    throw new Error("This Handshake posting shows no Quick apply button, so the run stopped. Apply on Handshake yourself.");
  }
  return true;
}

/** Whether the page is on Handshake (an unreadable address counts as Handshake, so nothing is followed). */
function onHandshakeHost(url: string): boolean {
  try {
    return isHandshakeHost(new URL(url).hostname);
  } catch {
    return true;
  }
}

export const ATTACHED_RESUME_FIELD = "handshake-attached-resume";

/**
 * (Track 168) Decision ids that name no field of the page (Handshake's attached resume, a challenge, a changed form, a security code, the submit button).
 * (Track 209) Oracle's attached resume too.
 */
const NON_PAGE_FIELD_IDS: ReadonlySet<string> = new Set([ATTACHED_RESUME_FIELD, CHALLENGE_FIELD_ID, FORM_CHANGED_FIELD, ORACLE_ATTACHED_RESUME_FIELD, SECURITY_CODE_FIELD_ID, SUBMIT_TARGET_FIELD]);

/**
 * The Quick apply dialog attaches the resume stored on the candidate's
 * Handshake account; the agent never removes or replaces it. The run keeps it
 * only after the candidate confirms it is their current resume, so it pauses
 * with that question.
 */
async function attachedResumeCheck(page: BrowserPage): Promise<{ decision: FillDecision; pause: PauseRecord } | null> {
  const names = page.attachedDocumentNames ? await page.attachedDocumentNames() : [];
  if (names.length === 0) return null;
  const listed = names.join('", "');
  return {
    decision: {
      fieldId: ATTACHED_RESUME_FIELD,
      action: "keep",
      value: names.join("\n"),
      basis: null,
      reason: `Keeps the resume Handshake attached from your Handshake account ("${listed}") once you confirm it is current.`,
      pause: null
    },
    pause: {
      fieldId: ATTACHED_RESUME_FIELD,
      label: "Resume Handshake attached",
      question: `Handshake attached "${listed}" from your Handshake account. Is it your current resume? Answer yes to keep it; if not, update your resume on Handshake and start a new run.`,
      suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null
    }
  };
}

/** The attachment the candidate confirmed must still be exactly what the dialog shows. */
async function assertKeptAttachment(page: BrowserPage, decisions: FillDecision[]): Promise<void> {
  const kept = decisions.find((decision) => decision.fieldId === ATTACHED_RESUME_FIELD && decision.action === "keep");
  if (!kept?.value) return;
  const expected = kept.value.split("\n");
  const names = page.attachedDocumentNames ? await page.attachedDocumentNames() : [];
  if (names.length !== expected.length || !expected.every((name) => names.includes(name))) {
    throw new Error(`The attached resume changed since you confirmed it (expected "${expected.join('", "')}"). Start a new run.`);
  }
}

/** Decisions that act on the page or ask the candidate: a run with none of them never reached an application form. */
const ACTED = new Set(["fill", "choose", "check", "upload", "keep", "pause"]);

function reachedApplicationForm(decisions: FillDecision[]): boolean {
  return decisions.some((decision) => ACTED.has(decision.action));
}

function noFormReachedReason(url: string): string {
  return `No application form was reached at ${url}: the page shows no question the agent can fill or ask you about. It may sit behind an Apply button or a step the agent cannot take; start the run yourself from the form's address.`;
}

/** A no-form page that says the posting is closed: named as such instead of an Apply button the agent may have missed. */
export function closedPostingReason(url: string, notice: string): string {
  return `The posting page at ${hostOf(url)} says "${notice}": the posting looks closed, so no application form was found and nothing was filled. Check the posting on the site.`;
}

/**
 * (Track 186) A posting whose address Greenhouse redirected to its board's error=true address, where it sends a job it no longer
 * lists, while the page never opened (DriveWealth, 2026-12-05: the board itself redirected in a loop).
 */
export function closedJobRedirectReason(url: string): string {
  return `The posting's address redirected to ${hostOf(url)}'s job board with error=true, where Greenhouse sends a job it no longer lists, and the page never opened: the posting looks closed, so no application form was found and nothing was filled. Check the posting on the site.`;
}

/**
 * (Track 227) An employer gh_jid page that showed no application form, whose Greenhouse board lists this site's other jobs
 * but no longer this one (Epic Games, 2026-12-12: the page redirected to Epic's empty error page).
 */
export function greenhouseBoardClosedReason(applicationUrl: string, pageUrl: string, board: string): string {
  const page = employerGreenhouseJobId(applicationUrl);
  return `Greenhouse's ${board} job board, which lists ${page?.host ?? hostOf(applicationUrl)}'s other jobs, no longer lists job ${page?.id ?? "?"}, and the posting page at ${hostOf(pageUrl)} shows no application form: the posting looks closed, so nothing was filled. Check the posting on the site.`;
}

/**
 * (Track 230) Workable's job board drawn where a posting's application was expected (Digital Control, 2026-12-11), when
 * Workable's job endpoint did not confirm the job gone or was not asked: nothing is planned on the board's search and filters.
 */
export function workableBoardShownReason(pageUrl: string): string {
  return `No application form was reached at ${pageUrl}: Workable showed a job board (its job search and filters) in place of the posting, so nothing was filled; the posting may have closed. Check it on the site.`;
}

/** (Track 230) A Workable posting whose public job endpoint answers 404 while its address shows Workable's job board. */
export function workableJobGoneReason(job: WorkableJob, pageUrl: string): string {
  return `Workable no longer has ${job.account}'s job ${job.shortcode} (its public job endpoint answers 404), and the posting's address at ${hostOf(pageUrl)} shows a job board instead of the application: the posting looks closed, so nothing was filled. Check the posting on the site.`;
}

/** The closed-posting words on a no-form page: the application page reads its same-host frames too (iCIMS draws its job in one); another page, its body text. */
async function closedNoticeOn(page: BrowserPage): Promise<string | null> {
  if (hasPostingClosedNotice(page)) return page.postingClosedNotice().catch(() => null);
  return closedPostingNotice(await page.bodyText().catch(() => ""), page.url());
}

/**
 * (Track 132, Track 168) A reopened page that is not the run's form: PostingClosed when it says the posting closed, else the
 * no-form error with its stop capture. Nothing is saved for the run.
 */
async function stopOnUnreachedForm(database: DatabaseSync, dataDir: string, run: { id: string; jobId: string }, page: BrowserPage): Promise<never> {
  const notice = await closedNoticeOn(page);
  if (notice) throw new PostingClosed(closedPostingReason(page.url(), notice));
  const error = new Error(noFormReachedReason(page.url()));
  const stop = failureStop(error);
  if (stop) await saveStopEvidenceQuietly({ database, dataDir, run, page, stops: [stop] });
  throw error;
}

/** (Track 153) The stop for a no-form page that offers only named sign-in choices; application-holds.ts reads it (isSignInChoicesStop). */
export function signInChoicesReason(url: string, choices: ReadonlyArray<string>): string {
  return `No application form was reached at ${url}: the page shows only sign-in choices (${choices.map((choice) => `"${choice}"`).join(", ")}), and the agent does not sign in or create accounts for you. Sign in at ${hostOf(url)} in the agent's browser from the dashboard's Sign-ins page; the next pass then starts it again.`;
}

/** A no-form page that offers only named sign-in choices (Microsoft Careers' apply page): named as a sign-in step instead of an Apply button the agent may have missed. */
async function signInChoicesReasonOn(page: BrowserPage): Promise<string | null> {
  const choices = signInChoicesNotice(await page.bodyText().catch(() => ""));
  return choices ? signInChoicesReason(page.url(), choices) : null;
}

/** An Apply entry reached the employer's Workday posting: the generic run hands over to the Workday run. Module-private. */
class WorkdayHandoff extends Error {
  constructor(readonly url: string) {
    super("Workday handoff");
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
}

/** (Track 226) The field's label is the whole question: not clipped (300 characters or a trailing ellipsis) and no different whole text. */
function wholeQuestionLabel(field: BrowserField): boolean {
  return field.label.length < 300 && !field.label.trimEnd().endsWith("…") &&
    (!field.fullLabel || normalizeQuestionText(field.fullLabel) === normalizeQuestionText(field.label));
}

async function resolveFields(
  form: RecognizedForm,
  database: DatabaseSync,
  context: QuestionContext,
  hits?: AliasHit[]
): Promise<Map<string, FieldResolution>> {
  const resolutions = new Map<string, FieldResolution>();
  const selfIdentification = savedSelfIdentification(database, LOCAL_CANDIDATE_ID);
  for (const field of form.fields) {
    if (["email", "tel", "file", "unknown"].includes(field.kind)) {
      resolutions.set(field.id, { status: "UNAVAILABLE" });
      continue;
    }
    if (isSensitiveRole(classifyFieldRole(field))) {
      const saved = matchSelfIdentificationOption(field, selfIdentification);
      if (saved) {
        resolutions.set(field.id, { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option, ...(saved.rule ? { rule: saved.rule } : {}) });
      } else if (veteranClassificationLeftEmpty(field, selfIdentification)) {
        // (Track 82) A saved "not a veteran" or "veteran, not protected" answer leaves a veteran classification empty.
        resolutions.set(field.id, { status: "SELF_IDENTIFIED", key: "eeo_veteran_status", option: "", rule: "veteran_classification_empty" });
      } else {
        // (Track 90) Oracle's single "I am Hispanic or Latino." box: checked, or left empty, from the saved race or ethnicity answer.
        const box = hispanicCheckboxChoice(field, selfIdentification);
        resolutions.set(field.id, box === null
          ? { status: "UNAVAILABLE" }
          : { status: "SELF_IDENTIFIED", key: "eeo_race_ethnicity", option: box === "check" ? "true" : "", rule: box === "check" ? "hispanic_checkbox_checked" : "hispanic_checkbox_empty" });
      }
      continue;
    }
    // (Track 111) A check-all-that-apply question about programming languages or ML frameworks reads the saved skill sets
    // (never the mapper, whose coursework rule would read "through coursework"); none saved waits for the candidate.
    const skillKeys = isMultiSelectField(field) ? skillSetKeysFor(field.label) : [];
    if (skillKeys.length > 0) {
      const saved = savedSkillSet(database, LOCAL_CANDIDATE_ID, skillKeys);
      if (saved) {
        const joined = formatMultiSelectAnswer(saved.items);
        resolutions.set(field.id, { status: "RESOLVED", key: saved.key, scope: "global", display: joined, value: joined });
      } else {
        resolutions.set(field.id, {
          status: "NEEDS_INPUT",
          key: skillKeys.length === 1 ? skillKeys[0]! : null,
          scope: skillKeys.length === 1 ? "global" : null
        });
      }
      continue;
    }
    const labelResolution = await resolveCandidateQuestion(field.label, { ...context, fieldKind: field.kind }, { database });
    // (Track 152) A question recognition kept whole is also resolved from its whole text; the two readings settle only
    // when they agree on the saved fact and scope (reconcileFullQuestion), else it waits for the candidate.
    // (Track 238) A clipped declarative IRCA/E-Verify preamble ending in a plain U.S. work-authorization question
    // settles narrowly via ircaPreambleWorkAuthorization without relaxing reconcileFullQuestion.
    const fullResolution = field.fullLabel
      ? await resolveCandidateQuestion(field.fullLabel, { ...context, fieldKind: field.kind }, { database })
      : null;
    const resolution = fullResolution
      ? (ircaPreambleWorkAuthorization(field, labelResolution, fullResolution) ?? reconcileFullQuestion(labelResolution, fullResolution))
      : labelResolution;
    // (Track 214) A citizenship status list (one U.S. citizen option among status options) takes the saved U.S. citizenship Yes.
    const statusList = resolution.status === "UNMAPPED" || resolution.status === "AMBIGUOUS" ? citizenStatusListResolution(database, field) : null;
    if (statusList) {
      resolutions.set(field.id, statusList);
      continue;
    }
    if (resolution.status === "RESOLVED" && resolution.fact) {
      resolutions.set(field.id, {
        status: "RESOLVED",
        key: resolution.fact.key,
        scope: scopeKey(resolution.fact.scope),
        display: resolution.displayAnswer,
        value: resolution.fact.value as boolean | string,
        ...((usCitizenSettles(database, LOCAL_CANDIDATE_ID, resolution.fact) || sponsorshipCitizenSettles(database, LOCAL_CANDIDATE_ID, resolution.fact)) ? { usCitizen: true as const } : {}),
        ...(usRelocationSettles(database, LOCAL_CANDIDATE_ID, resolution.fact, context) ? { usRelocation: true as const } : {}),
        // (Track 180) A U.S. authorization Yes plus a saved U.S. sponsorship No may pick the one denial of a sponsorship-only list.
        ...(usNoSponsorshipSettles(database, LOCAL_CANDIDATE_ID, resolution.fact) ? { usNoSponsorship: true as const } : {}),
        // (Track 177) A saved No to holding a clearance plus a saved No to ever holding one picks the one never-held option.
        ...(clearanceNeverHeldSettles(database, LOCAL_CANDIDATE_ID, resolution.fact) ? { neverHeldClearance: true as const } : {}),
        // (Track 205) A saved highest education level plus a saved full-time enrollment Yes lets a label's current-student rule decide.
        ...(currentlyEnrolledSettles(database, LOCAL_CANDIDATE_ID, resolution.fact) ? { currentlyEnrolled: true as const } : {})
      });
    } else if (resolution.status === "NEEDS_INPUT" && resolution.mapping) {
      resolutions.set(field.id, {
        status: "NEEDS_INPUT",
        key: resolution.mapping.key,
        scope: scopeKey(resolution.mapping.scope)
      });
    } else if (resolution.status === "UNMAPPED") {
      // Catalog facts first; question memory only for questions the catalog does not map.
      const saved = rememberedAnswerFor(database, LOCAL_CANDIDATE_ID, field, context.companyName ?? null);
      // Then a recorded wording of a saved answer (Track 45): never wider than the saved answer's own scope.
      const aliased = saved ? null : aliasResolutionFor(database, LOCAL_CANDIDATE_ID, field, context);
      if (aliased) hits?.push(aliased.hit);
      resolutions.set(field.id, saved
        ? { status: "REMEMBERED_ANSWER", answerId: saved.id, answer: saved.answer, answerKey: saved.answerKey, answerKind: saved.answerKind }
        : aliased?.resolution ?? { status: "UNAVAILABLE" });
    } else if (resolution.status === "AMBIGUOUS" && resolution.answeredByWording && wholeQuestionLabel(field)) {
      // (Track 226) A held question about the candidate's own government service: the candidate's saved answer to this exact
      // wording answers it (Coinbase <run id>, 2026-12-12); recorded wordings and the AI review never do.
      const saved = rememberedAnswerFor(database, LOCAL_CANDIDATE_ID, field, context.companyName ?? null);
      resolutions.set(field.id, saved
        ? { status: "REMEMBERED_ANSWER", answerId: saved.id, answer: saved.answer, answerKey: saved.answerKey, answerKind: saved.answerKind }
        : { status: "UNAVAILABLE", held: true });
    } else {
      // The catalog recognized the question, but nothing saved answers it (needs confirmation, ambiguous, no saved fact for the mapping).
      resolutions.set(field.id, { status: "UNAVAILABLE", held: true });
    }
  }
  return resolutions;
}

/** The planner's inputs for a run: profile contact and education, package answers, standing settings, and the posting's places. */
function plannerInputsFor(database: DatabaseSync, candidateId: string, candidate: ReturnType<typeof getCandidate>, input: {
  resolutions: Map<string, FieldResolution>;
  packageAnswers: Array<{ prompt: string; text: string }>;
  variantId: string | null;
  transcriptDocumentId: string | null;
  profile: ApplicationProfile;
  standing: StandingConsentSettings;
  postingLocations: string[];
}): PlannerInputs {
  const graduation = runGraduation(database, candidateId, input.profile, candidate);
  return {
    profile: {
      email: candidate?.email,
      phone: candidate?.phone,
      portfolioUrl: candidate?.portfolioUrl,
      fullName: candidate?.fullName,
      preferredName: candidate?.preferredName,
      linkedinUrl: candidate?.linkedinUrl,
      githubUrl: candidate?.githubUrl,
      legalFirstName: candidate?.legalFirstName,
      legalLastName: candidate?.legalLastName,
      addressLine1: candidate?.addressLine1,
      addressLine2: candidate?.addressLine2,
      addressCity: candidate?.addressCity,
      addressRegion: candidate?.addressRegion,
      addressPostalCode: candidate?.addressPostalCode,
      addressCountry: candidate?.addressCountry,
      phoneType: candidate?.phoneType,
      fieldOfStudy: candidate?.fieldOfStudy,
      gpa: candidate?.gpa
    },
    resolutions: input.resolutions,
    packageAnswers: input.packageAnswers,
    variantId: input.variantId,
    transcriptDocumentId: input.transcriptDocumentId,
    education: {
      school: candidate?.school,
      degree: candidate?.degree,
      startMonth: candidate?.educationStartMonth,
      graduation
    },
    standing: standingPlannerInputs(candidate, input.standing),
    postingLocations: input.postingLocations,
    availability: reusableAvailabilityWindow(database),
    highestEducation: savedHighestEducation(database, candidateId),
    // The candidate's rule (2026-11-26): high-school and every-school questions; a college end year comes only from the run's graduation answer.
    schools: {
      rows: planApplicationHistory({ entries: [], candidate, graduationDate: graduation?.date ?? null }).education
        .map((row) => (row.key === "college" && !graduation ? { ...row, endYear: null } : row)),
      highSchoolPlace: highSchoolPlaceOf(candidate)
    },
    // (Track 158) Greenhouse's employment block: the approved experience entries the candidate added to work history, in resume order.
    workHistory: planApplicationHistory({ entries: listResumeEntries(database, candidateId), candidate, graduationDate: null }).work
  };
}

/** The run's own package answers for planning its pauses again; none when the current package is another one or cannot be read. */
function runPackageAnswers(database: DatabaseSync, run: BrowserRun): Array<{ prompt: string; text: string }> {
  try {
    const current = getCurrentPackage(database, run.jobId);
    return current && current.package.id === run.packageId ? current.package.answers.map(({ prompt, text }) => ({ prompt, text })) : [];
  } catch {
    return [];
  }
}

/**
 * The Milestone 7 orchestration seam. Runs advance through explicit,
 * auditable steps — start, answer pauses, continue, approve submission,
 * submit — and every step re-opens the candidate's own persistent browser
 * session rather than holding a daemon. Submission is impossible without a
 * recorded human approval, and safeguard pauses can never be answered
 * through.
 */
export async function startBrowserRun(
  jobId: string,
  applicationUrl: string,
  options: {
    database?: DatabaseSync;
    candidateId?: string;
    dataDir?: string;
    openPage?: PageFactory;
    renderPdf?: PdfRenderer;
    /** Started by the pipeline from a verified package, without a package approval. */
    automatic?: boolean;
    /** Drafts open-ended answers in the candidate's voice; null disables drafting. */
    voiceDrafter?: VoiceDrafter | null;
    /** The AI review of the run's pause batch (pause-review.ts); undefined uses the configured model, null calls none. */
    pauseReviewer?: PauseReviewer | null;
    /** Workday account automation; used by automatic runs only, which may create an account. */
    workdayAccounts?: WorkdayAccountRuntime | null;
    /** The graduation profile earlier applications to this company used (automatic runs only); the run keeps to it or is held. */
    companyProfile?: ApplicationProfile | null;
    /** The candidate's standing consent and attestation settings; default from INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT and INTERNSHIP_AGENT_SIGN_ATTESTATIONS. */
    standingConsent?: StandingConsentSettings;
    /** iCIMS account automation; used by automatic runs only, which may create an account. */
    icimsAccounts?: IcimsAccountRuntime | null;
    /** Oracle Cloud HCM's email and one-time-code step: the mailbox it reads and its address. Default from INTERNSHIP_AGENT_GMAIL_*; null never takes the step (the email-step stop stays). */
    oracleEmailStep?: OracleEmailStepSettings | null;
    /** Greenhouse's public board API, asked whether an employer page's gh_jid job is a Greenhouse job whose embed serves its application (greenhouse-embed-board.ts); undefined asks it only when the run opens its own browser (no openPage given), null never. */
    greenhouseEmbeds?: GreenhouseEmbedLookup | null;
    /** (Track 227) Greenhouse's board list, read at an automatic run's no-form stop on an employer gh_jid page when the embed lookup found nothing (greenhouse-embed-board.ts); undefined asks it only when the run opens its own browser (no openPage given), null never. */
    greenhouseBoardListings?: GreenhouseBoardListingLookup | null;
    /** (Track 230) Workable's public job endpoint, asked when an automatic run's page shows Workable's job board in place of the posting (workable-job-listing.ts); undefined asks it only when the run opens its own browser (no openPage given), null never. */
    workableJobListings?: WorkableJobListingLookup | null;
    /** Track 113: the dashboard's CAPTCHA session; a visible challenge is handed to the candidate instead of holding the run. */
    challengeHandoff?: ChallengeHandoff | null;
  } = {}
): Promise<RunReport> {
  const database = options.database ?? getDatabase();
  const candidateId = options.candidateId ?? LOCAL_CANDIDATE_ID;
  const automatic = options.automatic === true;
  const standing = options.standingConsent ?? standingConsentSettings(process.env);
  const { posting, current, variant } = requireApprovedPackage(database, jobId, automatic);
  // Automatic runs keep to the profile the company already saw; candidate-started runs are only warned.
  const lock = automatic ? options.companyProfile ?? null : null;
  const manualPin = automatic ? null : companyStanding(database, jobId)?.profile ?? null;
  if (lock === "transcript" && !alternateGraduationDate(database, candidateId)) {
    throw new AutomaticRunStopped(`${posting.companyName} already received your transcript profile, and no 2029 graduation date is recorded. Answer the graduation question for the 2029 profile in candidate memory, then start the run again.`);
  }
  const dataDir = resolveDataDir(options.dataDir);
  const openPage = withHandoff(options.openPage ?? ((url: string) => defaultOpenPage(url, dataDir, {
    database, jobId, runId: null,
    neverStored: (current) => (automatic && options.icimsAccounts ? icimsAccountPassword(options.icimsAccounts, icimsHostOf(current)) : [])
  })), options.challengeHandoff);
  const renderPdf = options.renderPdf ?? renderHtmlToPdf;
  if (parseWorkdayUrl(applicationUrl)) {
    const report = await startWorkdayRun(database, { jobId, candidateId, applicationUrl, posting, current, variantId: variant.id, automatic, lock }, {
      dataDir, openPage: options.openPage, renderPdf, voiceDrafter: options.voiceDrafter, pauseReviewer: options.pauseReviewer,
      account: automatic && options.workdayAccounts ? { runtime: options.workdayAccounts, mode: "create" } : null, standing
    });
    noteMixedProfile(database, report.run, posting.companyName, candidateId, manualPin);
    return report;
  }

  const candidate = getCandidate(database, candidateId);
  // Track 225: a career-site wrapper page whose discovery recorded its one iCIMS application (Track 167's posting-page
  // note) opens that address, where its Apply button leads, since the wrapper may draw no job or Apply entry in the
  // agent's browser (Post Holdings, 2026-12-11).
  const noted = postingPageStartUrl(database, jobId, applicationUrl);
  if (noted) {
    const status = getJobPosting(database, jobId)?.status ?? posting.status;
    logApplicationEvent(database, {
      jobId, fromStatus: status, toStatus: status,
      detail: `The posting page at ${hostOf(applicationUrl)} names its iCIMS application at ${noted} (read at discovery); the run opens it there.`.slice(0, 1_000)
    });
  }
  // An employer page carrying gh_jid whose job Greenhouse's own board API ties to this page: open the Greenhouse
  // application itself (its embed), since the page may draw it only after cookies are accepted (Amperity) (Track 77).
  const lookup = options.greenhouseEmbeds === undefined ? (options.openPage ? null : findGreenhouseEmbed) : options.greenhouseEmbeds;
  const embed = !noted && lookup && employerGreenhouseJobId(applicationUrl)
    ? await lookup({ applicationUrl, companyName: posting.companyName }).catch(() => null)
    : null;
  const startUrl = noted ?? embed?.embedUrl ?? applicationUrl;
  if (embed) {
    const status = getJobPosting(database, jobId)?.status ?? posting.status;
    logApplicationEvent(database, {
      jobId, fromStatus: status, toStatus: status,
      detail: `Greenhouse's board API lists job ${embed.jobId} on the ${embed.board} board with ${hostOf(applicationUrl)} as its page; the run opens its Greenhouse application at ${embed.embedUrl}.`.slice(0, 1_000)
    });
  }
  const page = await openPage(startUrl);
  let handoff: string | null = null;
  try {
    // A signed-out Handshake session stops before anything changes.
    assertHandshakeSignedIn(database, page.url());
    const inDialog = await enterHandshakeDialog(page, posting.source.applicationType);
    let form = await recognizeCurrentForm(page);
    // Track 210: SmartRecruiters' one-click page draws its spl-* fields after it loads; they are waited for (at most 15 s,
    // never past a visible challenge) before the page is read as formless, so no Apply entry or site walk runs on it.
    const awaitSmartRecruitersFields = async (current: RecognizedForm): Promise<RecognizedForm> => {
      if (inDialog || !isSmartRecruitersOneClickUrl(page.url()) || !hasSmartRecruitersOneClick(page) || current.fields.some(isSmartRecruitersField)) return current;
      if (page.visibleChallenge && (await page.visibleChallenge().catch(() => null))) return current;
      return (await page.smartRecruitersOneClick.waitForFields()) ? await recognizeCurrentForm(page) : current;
    };
    form = await awaitSmartRecruitersFields(form);
    let formUrl = startUrl;
    // (Track 186) A closed posting's page can still show its own Apply entry (Cisco's Phenom expired view keeps a visible
    // "Apply Now" to an apply page with an empty jobSeqNo), and the page behind it no longer says the posting closed:
    // a posting page with no application field is read for its closed-posting notice before any entry is followed or walked.
    if (!inDialog && !onHandshakeHost(page.url()) && !hasApplicationFields(form.fields)) {
      const closedHere = await closedNoticeOn(page);
      if (closedHere) {
        const reason = closedPostingReason(page.url(), closedHere);
        throw automatic ? new PostingClosed(reason) : new Error(reason);
      }
    }
    // A posting page with no form: follow its own Apply entry once (never on
    // Handshake, whose Quick apply dialog is enterHandshakeDialog's job), and
    // save the form's address, so continue and submit reopen the form itself.
    if (!inDialog && page.followApplyEntry && !form.fields.some((field) => field.kind !== "unknown") && !onHandshakeHost(page.url())) {
      const reached = await page.followApplyEntry();
      if (reached && parseWorkdayUrl(reached)) throw new WorkdayHandoff(reached);
      if (reached) {
        form = await recognizeCurrentForm(page);
        formUrl = reached;
      }
    }
    // A site with no adapter: walk on toward its form (reject cookies, then
    // guest, Apply, manual, or continue entries; at most four, never sign-in,
    // account creation, or a submit), and save the address the walk reached.
    if (!inDialog && !onHandshakeHost(page.url()) && hasSiteNavigation(page) && !hasApplicationFields(form.fields)) {
      const outcome = await page.advanceToApplicationForm();
      if (outcome.stop === "adapter" && parseWorkdayUrl(outcome.url)) throw new WorkdayHandoff(outcome.url);
      if (outcome.moved) {
        form = await recognizeCurrentForm(page);
        formUrl = outcome.url;
      }
    }
    // iCIMS's account step and Jobvite's data-consent step: taken only when
    // their settings are on (Jobvite's on any run, iCIMS's on automatic runs);
    // otherwise never typed into.
    const body = await page.bodyText();
    // Track 181: Rippling's job board in place of a posting it no longer serves (Bound, 2026-12-05): its search box, filter
    // lists, and display-language list are not an application form, so the run closes before anything is planned.
    const removed = ripplingClosedPostingNotice(page.url(), body);
    if (removed) {
      const reason = closedPostingReason(page.url(), removed);
      throw automatic ? new PostingClosed(reason) : new Error(reason);
    }
    // (Track 230) Workable's job board in place of a posting (Digital Control, 2026-12-11: its job search and location,
    // workplace, department, and work-type filters were read as the form, and the location filter was held as a question):
    // never planned. An automatic run asks Workable's public job endpoint; a job it answers 404 for is a closed posting.
    if (workableJobBoardShown(page.url(), form.fields)) {
      const lookup = !automatic ? null : options.workableJobListings === undefined
        ? (options.openPage ? null : findWorkableJobListing)
        : options.workableJobListings;
      const listing = lookup ? await lookup({ applicationUrl }).catch(() => null) : null;
      if (listing && !listing.listed) throw new PostingClosed(workableJobGoneReason(listing, page.url()));
      const reason = workableBoardShownReason(page.url());
      throw automatic ? new AutomaticRunStopped(reason) : new Error(reason);
    }
    const wallKind = applicationWallKind(page.url(), body);
    if (wallKind === "jobvite-consent" && standing.acceptDataConsent && hasJobviteConsent(page)) {
      const stop = await acceptJobviteConsentStep(database, page, { jobId, country: candidate?.addressCountry });
      if (stop) {
        if (automatic) throw new AutomaticRunStopped(stop);
        throw new Error(stop);
      }
      form = await recognizeCurrentForm(page);
    } else if (wallKind === "icims-account" && automatic && options.icimsAccounts && hasIcimsSteps(page)) {
      const account = await runIcimsAccountStep(database, page, {
        jobId, dataDir, company: posting.companyName, candidate, runtime: options.icimsAccounts,
        acceptDataConsent: standing.acceptDataConsent, signAttestations: standing.signAttestations
      });
      // Track 115: iCIMS's application behind the account step is walked to its submit page.
      return await startIcimsApplication(database, page, account, {
        jobId, candidateId, candidate, posting, current, variantId: variant.id, automatic, lock, formUrl, dataDir, renderPdf, standing,
        runtime: options.icimsAccounts, manualPin,
        drafterFactory: () => options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir, database }) : options.voiceDrafter,
        reviewerFactory: () => options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database, candidateId }) : options.pauseReviewer
      });
    } else {
      const wall = applicationWallReason(page.url(), body);
      if (wall) {
        if (automatic) throw new AutomaticRunStopped(wall);
        throw new Error(wall);
      }
    }
    // Oracle Cloud HCM's email step: the saved email typed, its terms box accepted only under the standing settings, and an emailed one-time code read from the candidate's own mailbox (oracle-email-step.ts). The saved address stays the email step's, so continue and submit take it again.
    const oracle = await passOracleEmailStep(database, page, form, {
      jobId, company: posting.companyName, candidateEmail: candidate?.email, standing, settings: options.oracleEmailStep, companySites: [posting.source.companyCareersUrl]
    });
    if (oracle.kind === "stopped") throw automatic ? new AutomaticRunStopped(oracle.reason) : new Error(oracle.reason);
    if (oracle.kind === "passed") form = oracle.form;
    form = await awaitSmartRecruitersFields(form);
    // Track 229: Paycom's "Getting You Started" step: the saved legal name and email typed, then "Continue To Application" clicked once (paycom-start-step.ts); an account, code, or CAPTCHA after it stops with its own reason.
    const paycom = await passPaycomStartStep(database, page, form, { jobId, candidate });
    if (paycom.kind === "stopped") throw automatic ? new AutomaticRunStopped(paycom.reason) : new Error(paycom.reason);
    if (paycom.kind === "passed") form = paycom.form;
    // A step no adapter takes (Oracle's email step on a page without its steps): named before anything is typed.
    const siteWall = paycom.kind === "passed" ? null : siteWallReason(page.url(), form.fields);
    if (siteWall) throw automatic ? new AutomaticRunStopped(siteWall) : new Error(siteWall);
    if (automatic) {
      // Never type into a sign-in or account form, and never record an empty
      // "ready" run for a page that is not the application itself.
      if (form.fields.some((field) => /\bpassword\b/i.test(field.label))) {
        // (Track 232) On a site whose accounts the agent does not handle the form is the candidate's to clear (isAccountFormStop
        // in application-holds.ts and pipeline-scoreboard.ts); on a Workday or iCIMS page the agent's own account step should
        // have taken it, so that stop keeps its own wording and stays a fault for the manager.
        const handled = parseWorkdayUrl(page.url()) ? "Workday" : icimsHostOf(page.url()) ? "iCIMS" : null;
        throw new AutomaticRunStopped(handled
          ? `The application page at ${hostOf(page.url())} shows ${handled}'s sign-in or create-account form, which the agent's ${handled} account step did not take; nothing was typed there.`
          : accountFormStopReason(page.url(), applicationUrl));
      }
      if (!form.fields.some((field) => field.kind !== "unknown")) {
        // A CAPTCHA or bot-check page in place of the form is named as such.
        const blocking = page.visibleChallenge ? await page.visibleChallenge() : null;
        if (blocking) {
          throw new AutomaticRunStopped(`The application page at ${hostOf(page.url())} showed ${blocking.detail}; the agent never solves CAPTCHAs, so start this application yourself.`);
        }
        const notice = await closedNoticeOn(page);
        // A closed posting is a PostingClosed: the pipeline skips it as "Posting closed" (as for Workday).
        if (notice) throw new PostingClosed(closedPostingReason(page.url(), notice));
        const signIn = await signInChoicesReasonOn(page);
        if (signIn) throw new AutomaticRunStopped(signIn);
        const oneClick = smartRecruitersOneClickReason(page.url(), startUrl);
        if (oneClick) throw new AutomaticRunStopped(oneClick);
        // Track 227: an employer gh_jid page with no form whose embed lookup found nothing (so the page opened is the
        // employer's own): Greenhouse's board list for the site's board decides. Closed only when a board confirmed as this
        // site's (its jobs' addresses are on this host with their gh_jid) no longer lists the job; otherwise the stop below.
        const boardListingLookup = options.greenhouseBoardListings === undefined
          ? (options.openPage ? null : findGreenhouseBoardListing)
          : options.greenhouseBoardListings;
        const boardListing = !noted && !embed && boardListingLookup && employerGreenhouseJobId(applicationUrl)
          ? await boardListingLookup({ applicationUrl, companyName: posting.companyName }).catch(() => null)
          : null;
        if (boardListing && !boardListing.listed) throw new PostingClosed(greenhouseBoardClosedReason(applicationUrl, page.url(), boardListing.board));
        throw new AutomaticRunStopped("No application form was found at " + startUrl + ". It may sit behind an Apply button; start the run yourself from the form's address.");
      }
    }
    // Read-only: a challenge the candidate would see holds the run; the hidden token field and invisible badge do not.
    const challenge = page.visibleChallenge ? await page.visibleChallenge() : null;
    const classification = classifyAts(form.url, form.title, await page.bodyText());
    const flow = atsFlowFor(classification);
    // Track 210: SmartRecruiters' one-click application draws its fields in spl-* shadow roots; it is walked with its own
    // steps to its Submit, never submitted here, and its suggested site type keeps it out of the auto-submit policy.
    if (!inDialog && isSmartRecruitersOneClickUrl(page.url()) && form.fields.some(isSmartRecruitersField)) {
      if (challenge) {
        const text = `The application page at ${hostOf(page.url())} showed ${challenge.detail}; the agent never solves CAPTCHAs, so start this application yourself.`;
        throw automatic ? new AutomaticRunStopped(text) : new Error(text);
      }
      if (!hasSmartRecruitersOneClick(page)) {
        const reason = smartRecruitersOneClickReason(page.url(), startUrl) ?? "SmartRecruiters' one-click application needs the application page adapter.";
        throw automatic ? new AutomaticRunStopped(reason) : new Error(reason);
      }
      page.smartRecruitersOneClick.enter();
      const srClassification: typeof classification = { ...classification, kind: "smartrecruiters" };
      const srFlow = atsFlowFor(srClassification);
      const channel = runChannel(posting.source.applicationType, lock === "transcript");
      const report = await startSteppedRun(database, steppedRunDeps(database, { candidateId, candidate, dataDir, renderPdf, standing }), page, {
        jobId, candidateId, posting, current, variantId: variant.id, automatic, lock,
        formUrl: isSmartRecruitersOneClickUrl(formUrl) ? formUrl : page.url(),
        classification: srClassification, flow: srFlow, dataDir, standing, channel,
        profile: lock === "transcript" || channel ? "transcript" : "default",
        drafterFactory: () => options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir, database }) : options.voiceDrafter,
        reviewerFactory: () => options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database, candidateId }) : options.pauseReviewer
      }, smartRecruitersSteppedSite({ mode: "start" }));
      noteMixedProfile(database, report.run, posting.companyName, candidateId, manualPin);
      return report;
    }
    // A form of several pages on a site with no adapter (unknown, approval-only, and several-page kinds (Workday off
    // its adapter); iCIMS is its own flow):
    // filling only its first page would leave the run stuck at submit, so it stops with the reason, unless it shows its step count.
    if (!challenge && !inDialog && flow !== "auto" && !onHandshakeHost(page.url()) && !icimsHostOf(page.url()) && hasStepButtons(page)) {
      const buttons = await page.stepButtons();
      const multi = multiStepStopReason(page.url(), buttons);
      // Track 74: a several-page form that shows its step count is walked step by step to its last step, never submitted here.
      if (multi && hasSteppedWalk(page) && steppedWalkEligible(page.url(), await page.bodyText(), buttons)) {
        const channel = runChannel(posting.source.applicationType, lock === "transcript");
        const report = await startSteppedRun(database, steppedRunDeps(database, { candidateId, candidate, dataDir, renderPdf, standing }), page, {
          jobId, candidateId, posting, current, variantId: variant.id, automatic, lock, formUrl, classification, flow, dataDir, standing, channel,
          profile: lock === "transcript" || channel ? "transcript" : "default",
          drafterFactory: () => options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir, database }) : options.voiceDrafter,
          reviewerFactory: () => options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database, candidateId }) : options.pauseReviewer
        });
        noteMixedProfile(database, report.run, posting.companyName, candidateId, manualPin);
        return report;
      }
      if (multi) throw automatic ? new AutomaticRunStopped(multi) : new Error(multi);
    }
    const transcriptRequired = hasTranscriptField(form.fields);
    if (lock === "default" && runChannel(posting.source.applicationType, transcriptRequired)) {
      throw new AutomaticRunStopped(yearHoldMessage(database, candidateId, posting.companyName));
    }
    const channel = runChannel(posting.source.applicationType, transcriptRequired || lock === "transcript");
    const transcript = transcriptRequired ? currentCandidateDocument("transcript", database, candidateId) : null;
    if (transcriptRequired && !transcript) {
      throw new Error("This application asks for your transcript. Upload it on the profile page, then start the run again.");
    }
    const profile: ApplicationProfile = channel ? "transcript" : "default";
    const uploaded = uploadedResumeFor(profile, database, candidateId);
    const aliasHits: AliasHit[] = [];
    const resolutions = await resolveFields(form, database, { ...questionContextFor(channel), ...postingQuestionContext(posting) }, aliasHits);
    const plan = planAutofill(form, plannerInputsFor(database, candidateId, candidate, {
      resolutions,
      packageAnswers: current.package.answers.map((answer) => ({ prompt: answer.prompt, text: answer.text })),
      variantId: variant.id,
      transcriptDocumentId: transcript?.id ?? null,
      profile,
      standing,
      postingLocations: postingLocationNames(posting)
    }));
    const decisions = settleAliasHits(withUploadedResume(channel
      ? plan.decisions.map((decision): FillDecision => decision.action === "upload" && decision.basis?.kind === "variant"
        ? { ...decision, reason: "Uploads your tailored resume printed with your 2029 graduation date." }
        : decision)
      : plan.decisions, uploaded, profile), aliasHits).decisions;
    const drafter = options.voiceDrafter === undefined
      ? createDefaultVoiceDrafter({ dataDir, database })
      : options.voiceDrafter;
    if (drafter) {
      const drafted = await applyVoiceDrafts({ decisions, pauses: plan.pauses }, form, {
        drafter, posting, sources: draftSourcesFor(database, candidateId)
      });
      decisions.splice(0, decisions.length, ...drafted.decisions);
      plan.pauses = drafted.pauses;
    }
    const attached = inDialog ? await attachedResumeCheck(page) : null;
    if (attached) {
      decisions.push(attached.decision);
      plan.pauses = [...plan.pauses, attached.pause];
    }
    // (Track 209) The resume Oracle Candidate Experience already shows attached: kept only when it is the current upload.
    const oracleResume = await settleOracleResumeOnLoad(database, page, form, decisions, plan.pauses, profile, { requireResume: false });
    decisions.splice(0, decisions.length, ...oracleResume.decisions);
    plan.pauses = oracleResume.pauses;
    const reviewer = options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database, candidateId }) : options.pauseReviewer;
    if (reviewer && !challenge) {
      // One AI look at the questions still open; its guardrails decide, and a match drops its pause.
      const reviewed = await reviewer({
        jobId, atsKind: flow === "auto" ? classification.kind : "unknown",
        posting: { companyName: posting.companyName, title: posting.title, locations: postingLocationNames(posting) },
        context: { ...questionContextFor(channel), ...postingQuestionContext(posting) },
        form, decisions, pauses: plan.pauses, sourceRunId: null
      });
      decisions.splice(0, decisions.length, ...reviewed.decisions);
      // (Track 160) A derived answer keeps its answered pause, which carries its decision record (span) and can be revoked.
      plan.pauses = reviewed.pauses.filter((pause) => pause.status !== "answered" || pause.span?.outcome === "derived");
    }
    if (challenge) {
      // A safeguard pause: never answered through, and safeguard runs are never submitted.
      const held = challengePause(challenge);
      decisions.push(held.decision);
      plan.pauses = [...plan.pauses, held.pause];
    }
    // Only skips (a copy-link box, a cookie panel's toggles): no application form was reached, so nothing is saved.
    if (!reachedApplicationForm(decisions)) {
      const notice = await closedNoticeOn(page);
      const signIn = notice ? null : await signInChoicesReasonOn(page);
      const oneClick = notice || signIn ? null : smartRecruitersOneClickReason(page.url(), startUrl);
      const reason = notice ? closedPostingReason(page.url(), notice) : signIn ?? oneClick ?? noFormReachedReason(page.url());
      throw automatic ? (notice ? new PostingClosed(reason) : new AutomaticRunStopped(reason)) : new Error(reason);
    }
    const uploadPathFor = await prepareUploads(
      database,
      dataDir,
      { jobId, variantId: variant.id, channel },
      decisions,
      renderPdf
    );
    setJobStatus(database, jobId, null, "APPLYING", posting.status === "APPLYING"
      ? "Browser run restarted after the previous run failed or was cancelled."
      : automatic
        ? "Browser run started automatically from the verified package; your approval is required before submission."
        : "Browser run started from the approved package.");
    // The run's id is chosen first, so a covering dialog's capture is saved for it while the dialog is still up.
    const runId = randomUUID();
    runTraceOf(page)?.setRun(runId);
    const { applied, unfilled } = await applyDecisions(page, form, decisions, uploadPathFor, coveringDialogCapture(database, dataDir, { id: runId, jobId }, page, standing));
    const filled = pauseUnfilled(form, decisions, plan.pauses, unfilled, runId);
    // Each statement accepted or signed under the standing settings, with its exact text (unfilled ones are pauses now).
    logStandingAcceptances(database, jobId, filled.decisions);
    const now = new Date().toISOString();
    const run = saveBrowserRun(database, {
      id: runId,
      jobId,
      applicationUrl: formUrl,
      status: "started",
      packageId: current.package.id,
      variantId: variant.id,
      baseResumeId: uploadedBaseResumeId(filled.decisions),
      applicationProfile: channel ? "transcript" : "default",
      atsKind: flow === "auto" ? classification.kind : "unknown",
      atsConfidence: classification.confidence,
      suggestedAtsKind: flow === "auto" ? null : classification.kind === "unknown" ? null : classification.kind,
      atsConfirmed: flow === "auto",
      // Track 72: an over-long reason or question is shortened, never a failed run.
      decisions: withFieldIdentities(form, filled.decisions).map(boundDecisionText),
      pauses: filled.pauses.map(boundPauseQuestion),
      submittedAnswers: null,
      confirmationText: null,
      submissionApprovedAt: null,
      createdAt: now,
      updatedAt: now
    });
    const settled = updateBrowserRun(database, run.id, {
      status: filled.pauses.some((pause) => pause.status === "open") ? "paused-needs-input" : "awaiting-approval"
    });
    logAliasHits(database, jobId, settleAliasHits(filled.decisions, aliasHits).used);
    // Track 42: the first stop of each kind saves a capture while the page is open.
    await saveStopEvidenceQuietly({ database, dataDir, run: { id: runId, jobId }, page, stops: fillStops(form, unfilled, filled.pauses, flow !== "auto") });
    if (settled.status === "awaiting-approval") runTraceOf(page)?.endedCleanly();
    noteMixedProfile(database, settled, posting.companyName, candidateId, manualPin);
    return { run: settled, form, applied };
  } catch (error) {
    if (error instanceof WorkdayHandoff) {
      handoff = error.url;
      runTraceOf(page)?.endedCleanly();
    } else {
      const stop = failureStop(error);
      if (stop) await saveStopEvidenceQuietly({ database, dataDir, run: { id: null, jobId }, page, stops: [stop] });
      throw error;
    }
  } finally {
    await page.close();
  }
  if (handoff === null) throw new Error("The run ended without a result.");
  // An Apply entry that leads to the employer's Workday posting (Eightfold's Apply Now opens one in a new tab): the Workday run takes it there, behind the pipeline's own Workday gates.
  const location = parseWorkdayUrl(handoff)!;
  if (automatic && getBrowserSession(database, workdaySiteKey(location))?.status !== "connected") {
    if (!options.workdayAccounts) {
      throw new AutomaticRunStopped(`The Apply button at ${hostOf(applicationUrl)} opens ${posting.companyName}'s Workday posting at ${location.host}, and no Workday sign-in is connected there. Connect it on the Workday accounts page, then start the run yourself from ${handoff}.`);
    }
    const held = workdayAccountWait({ runtime: options.workdayAccounts }, location.host, candidate?.email);
    if (held) throw new WorkdayAccountHeld(held);
  }
  const status = getJobPosting(database, jobId)?.status ?? posting.status;
  logApplicationEvent(database, {
    jobId, fromStatus: status, toStatus: status,
    detail: `The Apply button at ${hostOf(applicationUrl)} leads to the Workday posting ${handoff}; the run continues there.`.slice(0, 1_000)
  });
  const report = await startWorkdayRun(database, { jobId, candidateId, applicationUrl: handoff, posting, current, variantId: variant.id, automatic, lock }, {
    dataDir, openPage: options.openPage, renderPdf, voiceDrafter: options.voiceDrafter, pauseReviewer: options.pauseReviewer,
    account: automatic && options.workdayAccounts ? { runtime: options.workdayAccounts, mode: "create" } : null, standing
  });
  noteMixedProfile(database, report.run, posting.companyName, candidateId, manualPin);
  return report;
}

/**
 * Values evidence must never store for an iCIMS host: the account email, and
 * the host's saved email and password (the account email alone when the
 * accounts file cannot be read).
 */
function icimsAccountSecrets(runtime: IcimsAccountRuntime, host: string | null): string[] {
  const secrets = [runtime.email];
  try {
    const entry = host ? getIcimsAccount(runtime.file, host) : null;
    if (entry) secrets.push(entry.email, entry.password ?? "");
  } catch {
    return [runtime.email].filter(Boolean);
  }
  return secrets.filter(Boolean);
}

/** The host's saved iCIMS password, which a kept run trace must not hold; throws when the accounts file cannot be read. */
function icimsAccountPassword(runtime: IcimsAccountRuntime | null | undefined, host: string | null): string[] {
  if (!runtime || !host) return [];
  const password = getIcimsAccount(runtime.file, host)?.password;
  return password ? [password] : [];
}

/**
 * iCIMS's account step on an automatic run with the iCIMS account opt-in:
 * creates or signs in to the account (icims-account-service.ts), saving
 * evidence for the job either way. Throws IcimsAccountHeld for a hold.
 * Track 114: in a dashboard CAPTCHA session the candidate solves the account-step CAPTCHA; once the application is reached, its capture is saved with the content frame's text.
 * Track 115: the application is walked next (startIcimsApplication), so the capture shows its first page before the walk.
 */
async function runIcimsAccountStep(
  database: DatabaseSync,
  page: BrowserPage & { icims: IcimsAccountSteps },
  input: {
    jobId: string; dataDir: string; company: string; candidate: ReturnType<typeof getCandidate>;
    runtime: IcimsAccountRuntime; acceptDataConsent: boolean; signAttestations: boolean;
  }
): Promise<"signed-in" | "created"> {
  const host = icimsHostOf(page.url());
  const evidence = (outcome: "icims-account" | "icims-application", detail: string, bodyText?: string) => saveIcimsEvidenceQuietly({
    database, dataDir: input.dataDir, jobId: input.jobId, page, outcome, detail, secrets: icimsAccountSecrets(input.runtime, host), bodyText
  });
  // Track 114: iCIMS's screens sit in its content frame, so its text is kept beside the top document's.
  const pageText = async (): Promise<string | undefined> => {
    const frameText = (await page.icims.contentText?.().catch(() => "")) ?? "";
    return frameText ? `${await page.bodyText().catch(() => "")}\n\n${frameText}` : undefined;
  };
  let result: "signed-in" | "created";
  try {
    result = await ensureIcimsAccount(page, {
      database, jobId: input.jobId, applicationUrl: page.url(), company: input.company,
      candidate: {
        email: input.candidate?.email, legalFirstName: input.candidate?.legalFirstName,
        legalLastName: input.candidate?.legalLastName, phone: input.candidate?.phone,
        addressRegion: input.candidate?.addressRegion, addressCountry: input.candidate?.addressCountry
      },
      runtime: input.runtime, acceptDataConsent: input.acceptDataConsent, signAttestations: input.signAttestations,
      handOff: icimsChallengeHandOff(page)
    });
  } catch (error) {
    // Track 133: a hold's capture keeps iCIMS's content-frame text too; Publicis's 2026-12-02 capture kept only the wrapper's empty text.
    if (error instanceof IcimsAccountHeld) await evidence("icims-account", error.message, await pageText());
    throw error;
  }
  const site = host ?? "the iCIMS site";
  const reached = `iCIMS ${site}: the agent ${result === "created" ? "created your iCIMS account and signed in" : "signed in with the saved account"} and reached iCIMS's application; this capture shows its first page before the walk.`;
  await evidence("icims-application", reached, await pageText());
  return result;
}

/**
 * Track 115: iCIMS's application after the account step, walked with iCIMS's own rules (icims-application-run.ts) to
 * its submit page and saved as a several-page run (`step-<n>::` ids), never submitted here. A page adapter without
 * iCIMS's application steps, or a content frame on another host, stops the run with the account step's outcome.
 */
async function startIcimsApplication(
  database: DatabaseSync,
  page: BrowserPage,
  account: "signed-in" | "created",
  input: {
    jobId: string; candidateId: string; candidate: ReturnType<typeof getCandidate>; posting: JobPosting; current: CurrentPackage; variantId: string;
    automatic: boolean; lock: ApplicationProfile | null; formUrl: string; dataDir: string; renderPdf: PdfRenderer; standing: StandingConsentSettings;
    runtime: IcimsAccountRuntime; manualPin: ApplicationProfile | null;
    drafterFactory: () => VoiceDrafter | null; reviewerFactory: () => PauseReviewer | null;
  }
): Promise<RunReport> {
  const host = icimsHostOf(page.url()) ?? "the iCIMS site";
  const done = account === "created" ? "created your iCIMS account and signed in" : "signed in with the saved account";
  if (!hasIcimsApplication(page)) {
    throw new AutomaticRunStopped(`iCIMS ${host}: the agent ${done}, but this browser page cannot read iCIMS's application. Finish the application at ${host}; \`pnpm icims:account --site ${host}\` prints the saved password.`);
  }
  const entered = await page.icimsApplication.enter();
  if (entered === "foreign") {
    throw new AutomaticRunStopped(`iCIMS ${host}: the agent ${done}, but iCIMS's application frame is on another host, which the agent never drives. Finish the application at ${host}; \`pnpm icims:account --site ${host}\` prints the saved password.`);
  }
  const { jobId, candidateId, candidate, posting, lock, dataDir, standing } = input;
  const classification = classifyAts(page.icimsApplication.documentUrl(), await page.title(), await page.bodyText().catch(() => ""));
  const flow = atsFlowFor(classification);
  const channel = runChannel(posting.source.applicationType, lock === "transcript");
  const report = await startSteppedRun(database, steppedRunDeps(database, { candidateId, candidate, dataDir, renderPdf: input.renderPdf, standing }), page, {
    jobId, candidateId, posting, current: input.current, variantId: input.variantId, automatic: input.automatic, lock, formUrl: input.formUrl,
    classification, flow, dataDir, standing, channel,
    profile: lock === "transcript" || channel ? "transcript" : "default",
    drafterFactory: input.drafterFactory,
    reviewerFactory: input.reviewerFactory
  }, icimsSteppedSite({
    database, jobId, company: posting.companyName, applicationUrl: input.formUrl, candidate, runtime: input.runtime, standing, mode: "start"
  }));
  noteMixedProfile(database, report.run, posting.companyName, candidateId, input.manualPin);
  return report;
}

/**
 * A reopened Jobvite form that shows its Data Consent step again: accepted
 * under the standing data-consent setting, else the run stops with today's
 * reason before anything is filled.
 */
async function passJobviteConsentAgain(database: DatabaseSync, page: BrowserPage, jobId: string, standing: StandingConsentSettings): Promise<void> {
  const body = await page.bodyText();
  if (applicationWallKind(page.url(), body) !== "jobvite-consent") return;
  if (standing.acceptDataConsent && hasJobviteConsent(page)) {
    const stop = await acceptJobviteConsentStep(database, page, { jobId, country: getCandidate(database, LOCAL_CANDIDATE_ID)?.addressCountry });
    if (stop) throw new Error(stop);
    return;
  }
  throw new Error(applicationWallReason(page.url(), body) ?? "Jobvite shows its data-consent step.");
}

/** A candidate-started run is never blocked by the company's year; it is only noted on the timeline. */
function noteMixedProfile(database: DatabaseSync, run: BrowserRun, company: string, candidateId: string, pinned: ApplicationProfile | null): void {
  const used = run.applicationProfile ?? null;
  if (!pinned || !used || pinned === used) return;
  const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
  logApplicationEvent(database, {
    jobId: run.jobId, fromStatus: status, toStatus: status,
    detail: `Heads-up: ${company} already received your ${profileLabel(database, candidateId, pinned)}; this run uses your ${profileLabel(database, candidateId, used)}. Recruiters there may see two graduation years.`.slice(0, 1_000)
  });
}

export async function answerRunPause(
  runId: string,
  fieldId: string,
  answer: string,
  remember: boolean,
  options: { database?: DatabaseSync; replace?: boolean } = {}
): Promise<{ run: BrowserRun; remembered: boolean; outcome: PauseAnswerOutcome; rechecked: number }> {
  const database = options.database ?? getDatabase();
  const run = getBrowserRun(database, runId);
  if (!run) throw new Error("The browser run is unknown.");
  // (Track 169) Replacing an answer: only on a held run whose submission is not approved (never a submitted one).
  const replace = options.replace === true;
  if (replace && ((run.status !== "paused-needs-input" && run.status !== "awaiting-approval") || run.submissionApprovedAt !== null)) {
    throw new Error("Only a held run whose submission is not approved can have an answer replaced.");
  }
  const pause = run.pauses.find((entry) => entry.fieldId === fieldId);
  if (!pause) throw new Error("The paused field is unknown.");
  if (pause.safeguard) throw new Error("Safeguard challenges are never answered through; resolve them in your own browser session.");
  if (pause.upload) {
    throw new Error("This field needs a document, not a typed answer. Attach it yourself in the application, or upload your transcript on the profile page and start a new run.");
  }
  if (replace) {
    if (pause.status !== "answered") throw new Error("This pause is not answered yet; answer it without --replace.");
    if (pause.span?.outcome === "derived") throw new Error("This answer was derived from your saved information; revoke it with --revoke-derived, then answer it.");
    if (pause.sensitive) throw new Error("A demographic answer is not replaced here.");
    if (fieldId === ATTACHED_RESUME_FIELD) throw new Error("The attached-resume confirmation is not replaced here.");
  }
  if (pause.status === "answered" && !replace) throw new Error("This pause is already answered; continue the run.");
  if (fieldId === ATTACHED_RESUME_FIELD) {
    if (!/^\s*(?:yes|y)\s*$/i.test(answer)) {
      throw new Error("Only a yes keeps the attached resume. Update your resume on Handshake, then start a new run.");
    }
    const confirmed = run.pauses.map((entry) => (entry.fieldId === fieldId ? { ...entry, status: "answered" as const, answer: "yes" } : entry));
    return { run: updateBrowserRun(database, runId, { pauses: confirmed }), remembered: false, outcome: usedOnce("confirmation"), rechecked: 0 };
  }
  // Catalog questions go through candidate memory; generic ones the catalog
  // does not map go to question memory; never-save rules (sensitive, blocked,
  // ambiguous, company-specific, essays, --once) use the answer for this run
  // only, and the timeline records why. The caller reports whether anything
  // was stored, so a checked "remember" box never silently does nothing.
  const posting = getJobPosting(database, run.jobId);
  // The posting's own context (its one country, its pay), then the pause's suggested scope.
  const context: QuestionContext = { ...postingQuestionContext(posting), ...(pauseContext(pause.suggestedScope) ?? {}) };
  const chosen = answerForPause(pause, answer);
  const plan = await planPauseMemory(pause, { companyName: posting?.companyName ?? null, context, answer: chosen.value });
  let outcome: PauseAnswerOutcome;
  // What the saved answer is, for recording this exact wording against it.
  let aliasTarget: QuestionAliasTarget | null = null;
  if (plan.path === "fact" && SKILL_SET_FACT_KEYS.has(plan.key)) {
    // (Track 111) A skill set grows by the options the candidate chose; a "None"-only answer saves nothing. No wording is recorded.
    if (!remember) outcome = usedOnce("not_requested");
    else {
      const saved = saveSkillSetAnswer(database, LOCAL_CANDIDATE_ID, plan.key as SkillSetKey, chosen.options ?? [], pause.label);
      outcome = saved === null ? usedOnce("skill_set_none") : { saved: true, store: "fact", factKey: plan.key };
    }
  } else if (plan.path === "fact") {
    try {
      // (Track 92b) An own pronoun question is saved by its label; the wrapped question ("How should … be answered?") is not on the allow-list.
      const resolution: QuestionResolution = await answerCandidateQuestion({ question: plan.key === "pronouns" ? pause.label : pause.question, answer, remember, context }, { database });
      aliasTarget = factAliasTarget(plan.key, resolution);
      if (resolution.status === "RESOLVED") outcome = remember ? { saved: true, store: "fact", factKey: plan.key } : usedOnce("not_requested");
      else if (resolution.status === "ANSWERED_ONCE") outcome = remember ? usedOnce("fact_rule", resolution.reason) : usedOnce("not_requested");
      else if (resolution.status === "NEEDS_INPUT") outcome = usedOnce("fact_rule", resolution.reason);
      // "fact_policy" comes from re-reading a fact that WAS saved (its reuse policy is never or confirm), so it counts as stored.
      else if (resolution.status === "REQUIRES_CONFIRMATION" && resolution.policy === "fact_policy") outcome = remember ? { saved: true, store: "fact", factKey: plan.key } : usedOnce("not_requested");
      else if (resolution.status === "REQUIRES_CONFIRMATION") outcome = usedOnce(resolution.policy === "attestation" ? "blocked_attestation" : "blocked_protected");
      else throw new Error(`That answer did not resolve: ${resolution.reason}`);
    } catch (error) {
      // An offered option the matching fact cannot hold (e.g. "Yes, I am authorized") is used for this run only.
      // (Track 141) A typed highest-education answer that is not one of the fact's levels is used for this run only.
      if ((chosen.offered || plan.key === "highest_education_completed") && (error instanceof ZodError || (error instanceof Error && error.message === "Answer with yes or no."))) outcome = usedOnce("not_a_fact_value");
      else throw error;
    }
  } else if (plan.path === "question") {
    if (!remember) outcome = usedOnce("not_requested");
    else {
      const kind = answerKindFor(pause.fieldKind);
      const stored = saveQuestionAnswer(database, {
        candidateId: LOCAL_CANDIDATE_ID,
        question: pause.label,
        answerKind: kind,
        answer: kind === "option" ? chosen.value : chosen.value.trim(),
        sourceRunId: run.id
      });
      outcome = { saved: true, store: "question", answerId: stored.answer.id, status: stored.status };
      aliasTarget = { kind: "question", questionKey: stored.answer.questionKey };
    }
  } else {
    outcome = usedOnce(plan.reason);
  }
  // (Track 160) A question span answering left to the candidate and the candidate now answers: a possible false negative.
  const spanAsked = pause.span?.outcome === "asked" && !replace ? pause.span : null;
  const pauses = run.pauses.map((entry) =>
    entry.fieldId === fieldId
      ? { ...entry, status: "answered" as const, answer: chosen.value, ...(spanAsked ? { span: { ...spanAsked, candidateAnswered: true as const } } : {}) }
      : entry
  );
  // (Track 169) A replaced answer: the field's filled decision waits again, so the next continue fills it from the new answer.
  const updated = replace
    ? updateBrowserRun(database, runId, {
      pauses,
      decisions: run.decisions.map((decision) => (decision.fieldId === fieldId && decision.action !== "pause" ? reopenedDecision(pause, decision) : decision)),
      status: "paused-needs-input"
    })
    : updateBrowserRun(database, runId, { pauses });
  const status = posting?.status ?? "APPLYING";
  if (replace) {
    logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: pauseReplacedEventDetail(pause.label) });
  }
  if (spanAsked) {
    logApplicationEvent(database, {
      jobId: run.jobId, fromStatus: status, toStatus: status,
      detail: spanFalseNegativeEventDetail(pause.label, spanAsked.tier, spanAsked.check ?? "model said new information")
    });
  }
  logApplicationEvent(database, {
    jobId: run.jobId,
    fromStatus: status,
    toStatus: status,
    detail: pauseAnswerEventDetail(
      pause.label,
      outcome,
      outcome.saved && outcome.store === "fact" ? factDefinitions[outcome.factKey].label : undefined
    )
  });
  // Nothing saved (--once, a used-once rule): no wording is recorded and no other stop is re-checked.
  if (!outcome.saved) return { run: updated, remembered: false, outcome, rechecked: 0 };
  if (aliasTarget && questionAliasStoreAvailable(database) && normalizeQuestionText(pause.label) !== "") {
    recordQuestionAlias(database, {
      candidateId: LOCAL_CANDIDATE_ID, wording: pause.label, target: aliasTarget, atsKind: run.atsKind,
      fieldKind: pause.fieldKind ?? null, options: pause.options ?? [], source: "candidate_answer", sourceRunId: run.id
    });
  }
  // The new saved answer may answer stops held elsewhere (or later on this run): re-check them now.
  let rechecked = 0;
  try {
    rechecked = (await recheckPausedRuns(database, { apply: true })).reduce((total, result) => total + result.matches.length, 0);
  } catch {
    // The answer is saved either way; `pnpm questions:recheck` repeats the re-check.
  }
  return { run: getBrowserRun(database, runId) ?? updated, remembered: true, outcome, rechecked };
}

/** The saved fact a resolved fact-path answer points at, by key and scope key; null when no fact was saved. */
function factAliasTarget(key: string, resolution: QuestionResolution): QuestionAliasTarget | null {
  if (resolution.status === "RESOLVED") return { kind: "fact", factKey: key, scopeKey: scopeKey(resolution.fact.scope) };
  if (resolution.status === "REQUIRES_CONFIRMATION" && resolution.policy === "fact_policy" && resolution.fact) {
    return { kind: "fact", factKey: key, scopeKey: scopeKey(resolution.fact.scope) };
  }
  return null;
}

export type RecheckRunResult = {
  runId: string;
  /** Open stops a saved answer or the profile answers now (Q<index + 1>): from a saved fact, a saved question-memory answer, or the profile. */
  matches: Array<{ index: number; fieldId: string; label: string; kind: SavedMatchKind }>;
  /**
   * Open stops the re-check does not look at (safeguards, uploads, sensitive, page failures, faults, pauses without a field kind);
   * (Track 141) also a timed-out fill the profile or a saved fact does not settle, or one it already settled once for the job.
   */
  skipped: number;
  /** Open stops it looked at that no saved answer answers; `aiEligible` when the AI review may look at them. */
  left: Array<{ index: number; label: string; aiEligible: boolean }>;
  /** (Track 124) Open stops whose saved-fact link today's plan changed (suggested key or scope, or the heldByRule flag); written only with apply. */
  refreshed: Array<{ index: number; label: string }>;
  /** (Track 136) Open Workday error pauses on the CC-305 signature date the attestation setting settles (no answer kept; a later continue can enter the current date). */
  signed: Array<{ index: number; fieldId: string; label: string }>;
  /** Set when the run could not be read or re-checked; nothing was written for it. */
  error?: string;
};

/**
 * The stop re-check (Track 45): each open question on a held run is planned
 * again, one field at a time, with today's saved facts, standard answers,
 * question memory, and recorded wordings, exactly as a new run would plan it.
 * Only a fill, choice, or check that comes from a saved fact, a saved
 * question-memory answer, or the profile (Track 57) counts; a recorded wording
 * the AI review made is left for continue. With `apply`, each match becomes an
 * answered pause (the run stays held; continue fills it), the timeline names
 * the saved answer or profile field used (never its value), and the stop's
 * exact wording is recorded against a saved answer (never a profile field).
 * Without `apply` nothing is written.
 * (Track 136) Under the attestation setting, an open Workday error pause on the CC-305 signature date is settled with no
 * answer, once per run, so a later continue can enter the current date. The pause and the run-specific timeline marker
 * are written together.
 * (Track 141) A page failure whose only cause was a fill that timed out (fillTimeoutStop) is planned too, and only a fill,
 * choice, or check from the profile or a saved fact settles it, at most once per job; otherwise it is skipped.
 */
export async function recheckRunPauses(
  database: DatabaseSync,
  runId: string,
  options: { apply: boolean; candidateId?: string }
): Promise<RecheckRunResult> {
  const candidateId = options.candidateId ?? LOCAL_CANDIDATE_ID;
  const result: RecheckRunResult = { runId, matches: [], skipped: 0, left: [], refreshed: [], signed: [] };
  const run = getBrowserRun(database, runId);
  if (!run || run.status !== "paused-needs-input") return result;
  const posting = getJobPosting(database, run.jobId);
  const channel = runChannel(posting?.source.applicationType, usesTranscript(run.decisions) || run.applicationProfile === "transcript");
  const workday = parseWorkdayUrl(run.applicationUrl);
  const base: QuestionContext = {
    ...questionContextFor(channel),
    ...postingQuestionContext(posting),
    ...(workday ? { employerSite: workday.tenant } : {})
  };
  const candidate = getCandidate(database, candidateId);
  const standing = standingConsentSettings(process.env);
  type Match = { index: number; pause: PauseRecord; kind: SavedMatchKind; answer: string | null; basis: NonNullable<FillDecision["basis"]>; hit?: AliasHit; settlement?: SensitiveSettlement; savedQuestion: { id: string; question: string; questionKey: string } | null };
  const found: Match[] = [];
  // (Track 124) Open stops left open whose saved-fact link today's plan changed.
  type Refresh = { index: number; pause: PauseRecord; key: string | null; scope: string | null; held: boolean };
  const refreshes: Refresh[] = [];
  // (Track 136) Open Workday error pauses on the CC-305 signature date the attestation setting settles.
  const signatureDateMarker = signatureDateEventDetail(runId);
  const hasSignatureDateMarker = () => listApplicationEvents(database, run.jobId).some((event) => event.detail === signatureDateMarker);
  let alreadySettledDate: boolean | undefined;
  // (Track 88) A prefixed address stop on a form that also asked the city or ZIP gets the street line, never the whole address.
  const addressSplit = run.decisions.some((entry) => entry.basis?.kind === "profile" && (entry.basis.field === "addressCity" || entry.basis.field === "addressPostalCode")) ||
    run.pauses.some((entry) => isCityOrPostalLabel(entry.label));
  // (Track 194) `conditionalAnswers`: the answer the run gave to the question a conditional Yes follow-up names.
  const planField = async (field: BrowserField, pause: PauseRecord, conditionalAnswers?: ReadonlyMap<string, string>) => {
    const form: RecognizedForm = { url: run.applicationUrl, title: "", fields: [field] };
    const hits: AliasHit[] = [];
    const resolutions = await resolveFields(form, database, { ...base, ...(pauseContext(pause.suggestedScope) ?? {}) }, hits);
    const plan = planAutofill(form, {
      ...plannerInputsFor(database, candidateId, candidate, {
        resolutions,
        packageAnswers: [],
        variantId: run.variantId,
        transcriptDocumentId: null,
        profile: channel ? "transcript" : "default",
        standing,
        postingLocations: postingLocationNames(posting)
      }),
      ...(addressSplit ? { addressSplit: true } : {}),
      ...(conditionalAnswers ? { conditionalAnswers } : {})
    });
    return { resolution: resolutions.get(field.id), decision: plan.decisions.find((entry) => entry.fieldId === field.id), hit: hits.find((entry) => entry.fieldId === field.id) };
  };
  for (const [index, stored] of run.pauses.entries()) {
    if (stored.status !== "open") continue;
    // (Track 136) Workday refused the CC-305 signature date the walk typed. Under the attestation setting the walk dates that
    // box itself (standingFieldDecision). Settle with no answer so a later continue can enter the current date.
    // A second refusal on the same run under the same date entry (SIGNATURE_DATE_ENTRY_REVISION) stays open for investigation (Track 143).
    if (isWorkdaySignatureDateErrorPause(stored) && workday && standing.signAttestations && !stored.safeguard && !stored.upload
      && !stored.sensitive && (stored.fieldKind === "date" || stored.fieldKind === "text")) {
      const own = workdayRequiredFieldLabel(stored);
      if (own && !(alreadySettledDate ??= hasSignatureDateMarker())) {
        const planned = await planField({ id: stored.fieldId.replace("::workday-error::", "::"), label: own, kind: stored.fieldKind, required: true }, stored);
        const basis = planned.decision?.basis;
        if (planned.decision?.action === "fill" && basis?.kind === "standing_consent" && basis.setting === "sign_attestations" && basis.group === "signature-date") {
          result.signed.push({ index, fieldId: stored.fieldId, label: own });
          continue;
        }
      }
    }
    // (Track 141) A fill that timed out on a field the profile or a saved fact answers is planned again.
    const fillTimeout = fillTimeoutStop(stored);
    if (!stored.fieldKind || !(stopEligible(stored) || selfIdentificationStopEligible(stored) || fillTimeout)) {
      result.skipped += 1;
      continue;
    }
    // (Track 122) A Workday required-field error pause is planned, looked up, and logged by the field's own label, never
    // Workday's text, and planned under the field's own id (a Workday error id is never reused from question memory).
    const workdayError = isWorkdayErrorPauseId(stored.fieldId);
    const pause = workdayError ? { ...stored, label: workdayRequiredFieldLabel(stored) ?? stored.label } : stored;
    const plannedId = workdayError
      ? stored.fieldId.replace("::workday-error::", "::").replace(/::workday-error-(\d+)$/, "::workday-required-$1")
      : stored.fieldId;
    // (Track 174) A Workday skills stop recorded before Track 174 (a select with no options or multiple flag) is
    // planned as Workday's typed multi-select, so its saved answer's items are searched on continue.
    const typedSkills = (workday !== null || run.atsKind === "workday") && stored.fieldKind === "select" && !(pause.options?.length) && isWorkdaySkillsFieldId(plannedId);
    // Planned as required: a pause record does not keep whether the field was optional.
    const field: BrowserField = {
      id: plannedId, label: pause.label, kind: stored.fieldKind, required: true,
      // (Track 152) The whole question text the run kept, never for a Workday error pause (planned by the field's own label).
      ...(!workdayError && stored.fullLabel ? { fullLabel: stored.fullLabel } : {}),
      ...(pause.options?.length ? { options: pause.options } : {}),
      ...(pause.multiple || typedSkills ? { multiple: true } : {})
    };
    const sensitiveRole = isSensitiveRole(classifyFieldRole(field));
    // (Track 141) A sensitive field is never settled from a timed-out fill.
    if (fillTimeout && (pause.sensitive || sensitiveRole)) {
      result.skipped += 1;
      continue;
    }
    // (Track 141) A field that timed out again after the re-check settled it once stays with the candidate.
    if (fillTimeout) {
      const prefixes = savedAnswerEventPrefixes(pause.label);
      if (listApplicationEvents(database, run.jobId).some((event) => prefixes.some((prefix) => event.detail?.startsWith(prefix) === true))) {
        result.skipped += 1;
        continue;
      }
    }
    if (pause.sensitive || sensitiveRole) {
      // (Track 91) A sensitive stop is settled only through the planner's deterministic self-identification path
      // (resolveFields' SELF_IDENTIFIED resolution, then planAutofill's choice) or, for a pronoun question recorded
      // as sensitive before Track 82, the saved pronouns answer: never the AI review, question memory, or a recorded
      // wording. The pause keeps no answer, and continue plans the field again from the saved answers.
      // A single sensitive checkbox (Oracle's "I am Hispanic or Latino." box, a veteran classification) is never settled
      // here: without the page's optional flag only one direction could settle, so settling it would show the answer.
      // Continue, which reads the page, settles it either way.
      if (field.kind === "checkbox" && (field.options?.length ?? 0) < 2) {
        result.left.push({ index, label: pause.label, aiEligible: false });
        continue;
      }
      const planned = await planField(field, pause);
      const settlement = sensitiveStopSettlement(sensitiveRole, planned.resolution, planned.decision, { allowSkip: false, aliasHit: planned.hit !== undefined, label: pause.label });
      if (!settlement || !planned.decision?.basis) {
        result.left.push({ index, label: pause.label, aiEligible: false });
        continue;
      }
      found.push({ index, pause, kind: "self_identification", settlement, answer: null, basis: planned.decision.basis, savedQuestion: null });
      result.matches.push({ index, fieldId: pause.fieldId, label: pause.label, kind: "self_identification" });
      continue;
    }
    // (Track 194) A conditional Yes follow-up is planned with the answer the run gave to the question it names.
    const conditional = conditionalYesFollowUp(questionTextOf(field));
    const antecedent = conditional ? conditionalAntecedentAnswer(run, stored.fieldId, conditional.question) : null;
    const { decision, hit } = await planField(field, pause, antecedent ? new Map([[plannedId, antecedent]]) : undefined);
    const basis = decision?.basis;
    const fromProfile = basis?.kind === "profile";
    const accepted = decision !== undefined && ["fill", "choose", "check"].includes(decision.action)
      && (fillTimeout
        ? fromProfile || (basis?.kind === "fact" && hit === undefined)
        : fromProfile || ((basis?.kind === "fact" || basis?.kind === "question_answer") && hit?.source !== "ai_review"));
    // (Track 141) A timed-out fill the profile or a saved fact does not settle stays a page failure: skipped, never refreshed or reviewed.
    if (fillTimeout && (!accepted || !decision || !basis)) {
      result.skipped += 1;
      continue;
    }
    if (!accepted || !decision || !basis) {
      result.left.push({ index, label: pause.label, aiEligible: pauseReviewEligible(pause, field) });
      // (Track 124) A stop today's rules tie to a different saved fact (or none), or hold by rule, gets its link refreshed.
      // A clipped label may have lost words that changed the mapping, so it only gains the flag when today's link is the stored one.
      // (Track 152) A stop that kept its whole question text, not itself cut off (isQuestionCutOff), counts as unclipped.
      if (decision?.action === "pause" && decision.pause) {
        const key = decision.pause.key ?? null;
        const scope = decision.pause.scope ?? null;
        const held = decision.pause.heldByRule === true;
        const clipped = isQuestionCutOff(stored);
        const changed = clipped
          ? key === pause.suggestedKey && scope === pause.suggestedScope && held && pause.heldByRule !== true
          : key !== pause.suggestedKey || scope !== pause.suggestedScope || held !== (pause.heldByRule === true);
        if (changed) {
          refreshes.push({ index, pause, key, scope, held });
          result.refreshed.push({ index, label: pause.label });
        }
      }
      continue;
    }
    let savedQuestion: Match["savedQuestion"] = null;
    if (basis.kind === "question_answer") {
      const saved = getCurrentQuestionAnswer(database, candidateId, hit?.target.kind === "question" ? hit.target.questionKey : pause.label);
      if (!saved || saved.id !== basis.answerId) {
        result.left.push({ index, label: pause.label, aiEligible: pauseReviewEligible(pause, field) });
        continue;
      }
      savedQuestion = { id: saved.id, question: saved.question, questionKey: saved.questionKey };
    }
    const kind = matchKindFor(decision, hit, savedQuestion?.question ?? null, pause.label);
    const answer = decision.action === "check" ? "yes" : decision.value;
    if (!kind || !answer) {
      result.left.push({ index, label: pause.label, aiEligible: pauseReviewEligible(pause, field) });
      continue;
    }
    found.push({ index, pause, kind, answer, basis, hit, savedQuestion });
    result.matches.push({ index, fieldId: pause.fieldId, label: pause.label, kind });
  }
  if (!options.apply || (found.length === 0 && refreshes.length === 0 && result.signed.length === 0)) return result;

  const byField = new Map(found.map((match) => [match.pause.fieldId, match]));
  const refreshByField = new Map(refreshes.map((refresh) => [refresh.pause.fieldId, refresh]));
  const signedIndexes = new Set(result.signed.map((entry) => entry.index));
  const pauses = run.pauses.map((pause, index) => {
    // A later continue plans the current date, so keep no answer.
    if (signedIndexes.has(index)) return { ...pause, status: "answered" as const, answer: null };
    const match = byField.get(pause.fieldId);
    const refresh = refreshByField.get(pause.fieldId);
    if (!match && refresh && pause.status === "open") {
      // No timeline line and no recorded wording: only the stop's saved-fact link changes.
      const { heldByRule: _previous, ...rest } = pause;
      return { ...rest, suggestedKey: refresh.key, suggestedScope: refresh.scope, ...(refresh.held ? { heldByRule: true as const } : {}) };
    }
    if (!match || pause.status !== "open") return pause;
    // A protected option is never copied into the pause record.
    if (match.kind === "self_identification") return { ...pause, sensitive: true, status: "answered" as const, answer: null };
    return {
      ...pause, status: "answered" as const, answer: match.answer,
      ...(match.basis.kind === "fact" ? { suggestedKey: match.basis.key, suggestedScope: match.basis.scope } : {})
    };
  });
  const status = posting?.status ?? "APPLYING";
  const writePauses = (settleDate: boolean) => {
    // A continue, answer, or cancellation can change the run while planning.
    const now = getBrowserRun(database, runId);
    if (!now || now.status !== "paused-needs-input" || now.updatedAt !== run.updatedAt) return false;
    if (settleDate && (!isDeepStrictEqual(now, run) || hasSignatureDateMarker())) return false;
    updateBrowserRun(database, runId, { pauses });
    if (settleDate) {
      logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: signatureDateMarker });
    }
    return true;
  };
  const wrote = signedIndexes.size > 0
    ? withApplicationHoldTransaction(database, () => writePauses(true))
    : writePauses(false);
  if (!wrote) return { ...result, matches: [], refreshed: [], signed: [] };
  const aliases = questionAliasStoreAvailable(database);
  for (const match of found) {
    if (match.kind === "self_identification") {
      // No wording is recorded against a protected answer, and the timeline names neither the answer nor its category.
      logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: selfIdentificationEventDetail(match.pause.label, match.settlement ?? "self_identification") });
      continue;
    }
    // A profile match records no wording (Track 57): the planner reads the profile on every run.
    let target: QuestionAliasTarget | null;
    let targetText: string;
    switch (match.basis.kind) {
      case "fact":
        // (Track 111) A skill set is matched by its question's kind, never by a recorded wording.
        target = SKILL_SET_FACT_KEYS.has(match.basis.key) ? null : { kind: "fact", factKey: match.basis.key, scopeKey: match.basis.scope };
        targetText = savedAnswerTargetText({ kind: "fact", key: match.basis.key, scope: match.basis.scope });
        break;
      case "profile":
        target = null;
        targetText = savedAnswerTargetText({ kind: "profile", field: match.basis.field });
        break;
      default:
        target = match.savedQuestion ? { kind: "question", questionKey: match.savedQuestion.questionKey } : null;
        targetText = savedAnswerTargetText({ kind: "question", answerId: match.savedQuestion?.id ?? "", question: match.savedQuestion?.question ?? "" });
    }
    logApplicationEvent(database, {
      jobId: run.jobId, fromStatus: status, toStatus: status,
      detail: savedAnswerEventDetail(match.pause.label, match.kind, targetText)
    });
    if (target && aliases && normalizeQuestionText(match.pause.label) !== "") {
      recordQuestionAlias(database, {
        candidateId, wording: match.pause.label, target, atsKind: run.atsKind, fieldKind: match.pause.fieldKind ?? null,
        options: match.pause.options ?? [], source: "saved_answer_match", sourceRunId: run.id
      });
    }
  }
  return result;
}

/** The stop re-check over every held run (paused for the candidate's input); a run that cannot be read is reported, not fatal. */
export async function recheckPausedRuns(database: DatabaseSync, options: { apply: boolean; candidateId?: string }): Promise<RecheckRunResult[]> {
  const results: RecheckRunResult[] = [];
  for (const runId of listBrowserRunIdsByStatus(database, "paused-needs-input")) {
    try {
      results.push(await recheckRunPauses(database, runId, options));
    } catch (error) {
      results.push({ runId, matches: [], skipped: 0, left: [], refreshed: [], signed: [], error: error instanceof Error ? error.name : "Error" });
    }
  }
  return results;
}

/** (Track 160) The question context a run's questions are read in: its profile channel and its posting's company and country. */
export function runQuestionContext(database: DatabaseSync, run: BrowserRun): QuestionContext {
  const posting = getJobPosting(database, run.jobId);
  const channel = runChannel(posting?.source.applicationType, usesTranscript(run.decisions) || run.applicationProfile === "transcript");
  return { ...questionContextFor(channel), ...postingQuestionContext(posting) };
}

/** (Track 160) A pause decision for a question that waits for the candidate again (a revoked or stale derived answer). */
function reopenedDecision(pause: PauseRecord, earlier: FillDecision | undefined): FillDecision {
  return {
    fieldId: pause.fieldId, action: "pause", value: null, basis: null, reason: clipDecisionText(pause.question),
    pause: { question: clipDecisionText(pause.question), key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: false },
    ...(earlier?.field ? { field: earlier.field } : {})
  };
}

/**
 * (Track 160) Derived answers are not cached: each continue checks every derived answer's citations against the basis
 * built now. One whose cited item changed or vanished reopens (its decision becomes a pause again, its span record
 * says "basis changed"), with a timeline line naming the question; the caller saves the result.
 */
export function reopenStaleDerivations(
  database: DatabaseSync,
  candidateId: string,
  run: BrowserRun,
  context: QuestionContext
): { decisions: FillDecision[]; pauses: PauseRecord[]; reopened: string[] } {
  const derived = run.pauses.filter((pause) => pause.status === "answered" && pause.span?.outcome === "derived");
  if (derived.length === 0) return { decisions: run.decisions, pauses: run.pauses, reopened: [] };
  const basis = buildSpanBasis(database, candidateId, context);
  const stale = new Set(derived.filter((pause) => !verifyCitationRefs(basis, pause.span?.citations ?? [])).map((pause) => pause.fieldId));
  if (stale.size === 0) return { decisions: run.decisions, pauses: run.pauses, reopened: [] };
  const pauses = run.pauses.map((pause) => stale.has(pause.fieldId) && pause.span
    ? { ...pause, status: "open" as const, answer: null, span: { ...pause.span, outcome: "asked" as const, check: "basis changed" } }
    : pause);
  const decisions = run.decisions.map((decision) => {
    const pause = pauses.find((entry) => entry.fieldId === decision.fieldId);
    return pause && stale.has(decision.fieldId) && decision.action !== "pause" ? reopenedDecision(pause, decision) : decision;
  });
  const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
  for (const pause of run.pauses.filter((entry) => stale.has(entry.fieldId))) {
    logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: spanStaleEventDetail(pause.label) });
  }
  return { decisions, pauses, reopened: [...stale] };
}

/**
 * (Track 160) The candidate revokes a derived answer on a held run (not yet approved for submission): the question
 * waits for the candidate again, the run is paused for input, and a job-level timeline marker
 * (spanRevocationEventDetail) keeps span answering from deriving it again for this application.
 */
export function revokeDerivedAnswer(runId: string, fieldId: string, options: { database?: DatabaseSync } = {}): BrowserRun {
  const database = options.database ?? getDatabase();
  const run = getBrowserRun(database, runId);
  if (!run) throw new Error("The browser run is unknown.");
  if ((run.status !== "paused-needs-input" && run.status !== "awaiting-approval") || run.submissionApprovedAt !== null) {
    throw new Error("Only a held run whose submission is not approved can have a derived answer revoked.");
  }
  const pause = run.pauses.find((entry) => entry.fieldId === fieldId);
  if (!pause || pause.status !== "answered" || pause.span?.outcome !== "derived") throw new Error("That question has no derived answer to revoke.");
  const reopened: PauseRecord = { ...pause, status: "open", answer: null, span: { ...pause.span, outcome: "asked", check: "revoked" } };
  const pauses = run.pauses.map((entry) => (entry.fieldId === fieldId ? reopened : entry));
  const decisions = run.decisions.map((decision) => (decision.fieldId === fieldId ? reopenedDecision(reopened, decision) : decision));
  const updated = updateBrowserRun(database, runId, { decisions, pauses, status: "paused-needs-input" });
  const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
  logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: spanRevocationEventDetail(pause.label) });
  return updated;
}

export function pauseContext(suggestedScope: string | null): QuestionContext | undefined {
  if (!suggestedScope || suggestedScope === "global") return undefined;
  if (suggestedScope === "channel:handshake_internal") {
    return { applicationChannel: "handshake_internal" };
  }
  if (suggestedScope.startsWith("country:")) {
    return { countryCode: suggestedScope.slice("country:".length) };
  }
  if (suggestedScope.startsWith("location:")) {
    return { location: suggestedScope.slice("location:".length) };
  }
  if (suggestedScope.startsWith("company:")) {
    return { companyName: suggestedScope.slice("company:".length) };
  }
  return undefined;
}

/**
 * The pending/other-ATS flow: the candidate confirms the suggested kind or
 * picks generic explicitly. A correction (suggested X, confirmed Y) is
 * logged as an event and kept visible; it never silently changes behavior.
 */
export function confirmRunAts(
  runId: string,
  kind: AtsKind,
  options: { database?: DatabaseSync } = {}
): BrowserRun {
  const database = options.database ?? getDatabase();
  const run = getBrowserRun(database, runId);
  if (!run) throw new Error("The browser run is unknown.");
  if (run.status === "submitted" || run.status === "cancelled" || run.status === "failed") {
    throw new Error("Closed runs keep their recorded ATS kind.");
  }
  const updated = updateBrowserRun(database, runId, { atsKind: kind, suggestedAtsKind: null, atsConfirmed: true });
  if (run.suggestedAtsKind && run.suggestedAtsKind !== kind) {
    logApplicationEvent(database, {
      jobId: run.jobId,
      fromStatus: null,
      toStatus: getJobPosting(database, run.jobId)?.status ?? "APPLYING",
      detail: `ATS correction recorded: suggested ${run.suggestedAtsKind}, confirmed ${kind}. Corrections never apply silently.`
    });
  }
  return updated;
}

export async function continueBrowserRun(
  runId: string,
  options: {
    database?: DatabaseSync;
    dataDir?: string;
    openPage?: PageFactory;
    renderPdf?: PdfRenderer;
    /** Workday only; undefined keeps the default drafter, null drafts nothing (pnpm run:answer). */
    voiceDrafter?: VoiceDrafter | null;
    /** The AI review of the still-open questions; undefined uses the configured model, null calls none (pnpm run:answer). */
    pauseReviewer?: PauseReviewer | null;
    /** The candidate's standing consent and attestation settings; default from the environment. */
    standingConsent?: StandingConsentSettings;
    /** Oracle Cloud HCM's email and one-time-code step: the mailbox it reads and its address. Default from INTERNSHIP_AGENT_GMAIL_*; null never takes the step (the email-step stop stays). */
    oracleEmailStep?: OracleEmailStepSettings | null;
    /** Workday account automation for the pipeline's continue of an answered held run (Track 93): signs in with the saved password, or creates the account as an automatic start does; undefined or null keeps the candidate's own sign-in (pnpm run:answer, the dashboard). */
    workdayAccounts?: WorkdayAccountRuntime | null;
    /** The company's pinned profile on the pipeline path (Track 93); null on candidate-started continues. */
    companyProfile?: ApplicationProfile | null;
    /** Track 115: iCIMS account automation for a continue or submit of an iCIMS application: signs in with the agent's saved account only, never creates; undefined or null leaves the sign-in to the candidate. */
    icimsAccounts?: IcimsAccountRuntime | null;
  } = {}
): Promise<RunReport> {
  const database = options.database ?? getDatabase();
  const found = getBrowserRun(database, runId);
  if (!found) throw new Error("The browser run is unknown.");
  if (found.status !== "paused-needs-input") throw new Error("Only paused runs continue.");
  const dataDir = resolveDataDir(options.dataDir);
  // (Track 170) An upload replaced on the same channel since the run was planned is swapped for the current one; answers are kept.
  const loaded = rebindSupersededBaseResume(database, found, { dataDir }).run;
  // (Track 160) A derived answer whose cited saved information changed or vanished waits for the candidate again.
  const stale = reopenStaleDerivations(database, LOCAL_CANDIDATE_ID, loaded, runQuestionContext(database, loaded));
  const run = stale.reopened.length > 0 ? updateBrowserRun(database, runId, { decisions: stale.decisions, pauses: stale.pauses }) : loaded;
  const standing = options.standingConsent ?? standingConsentSettings(process.env);
  if (parseWorkdayUrl(run.applicationUrl)) {
    const { walk, url, title } = await continueWorkdayRun(database, run, {
      dataDir, openPage: options.openPage, renderPdf: options.renderPdf ?? renderHtmlToPdf, voiceDrafter: options.voiceDrafter,
      pauseReviewer: options.pauseReviewer, mode: "fill",
      account: options.workdayAccounts ? { runtime: options.workdayAccounts, mode: "create" } : null, lock: options.companyProfile ?? null,
      standing
    });
    const { status, pauses } = workdayOutcome(walk, run.pauses);
    const settled = updateBrowserRun(database, runId, {
      decisions: walk.decisions, pauses, status, applicationProfile: walk.transcript ? "transcript" : "default",
      baseResumeId: uploadedBaseResumeId(walk.decisions)
    });
    return { run: settled, form: { url, title, fields: [] }, applied: countApplied(walk.decisions) };
  }
  if (isSteppedRun(run)) {
    // Track 74: a several-page run is walked again from the step the site shows, with the candidate's answers.
    // Track 115: an iCIMS run signs in again with the agent's saved account and walks iCIMS's application.
    const icimsSite = icimsHostOf(run.applicationUrl) ? icimsSteppedSite({
      database, jobId: run.jobId, company: getJobPosting(database, run.jobId)?.companyName ?? "", applicationUrl: run.applicationUrl,
      candidate: getCandidate(database, LOCAL_CANDIDATE_ID), runtime: options.icimsAccounts ?? null, standing, mode: "continue"
    }) : undefined;
    // Track 210: a SmartRecruiters one-click run waits for its fields and walks SmartRecruiters' own pages again.
    const smartRecruitersSite = isSmartRecruitersOneClickUrl(run.applicationUrl) ? smartRecruitersSteppedSite({ mode: "continue" }) : undefined;
    return continueSteppedRun(database, steppedRunDeps(database, { candidateId: LOCAL_CANDIDATE_ID, candidate: getCandidate(database, LOCAL_CANDIDATE_ID), dataDir, renderPdf: options.renderPdf ?? renderHtmlToPdf, standing }), run, {
      openPage: options.openPage ?? ((url: string) => defaultOpenPage(url, dataDir, {
        database, jobId: run.jobId, runId: run.id,
        neverStored: icimsSite ? (current) => icimsAccountPassword(options.icimsAccounts, icimsHostOf(current)) : undefined
      })), dataDir, standing,
      drafterFactory: () => options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir, database }) : options.voiceDrafter,
      reviewerFactory: () => options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database }) : options.pauseReviewer,
      site: icimsSite ?? smartRecruitersSite
    });
  }
  const openPage = options.openPage ?? ((url: string) => defaultOpenPage(url, dataDir, { database, jobId: run.jobId, runId: run.id }));
  const channel = runChannel(
    getJobPosting(database, run.jobId)?.source.applicationType,
    usesTranscript(run.decisions) || run.applicationProfile === "transcript"
  );

  const page = await openPage(run.applicationUrl);
  try {
    assertHandshakeSignedIn(database, page.url());
    await enterHandshakeDialog(page, getJobPosting(database, run.jobId)?.source.applicationType);
    // A resume the candidate confirmed must not have changed while the run waited.
    await assertKeptAttachment(page, run.decisions);
    await passJobviteConsentAgain(database, page, run.jobId, standing);
    let form = await recognizeCurrentForm(page);
    // A form reached through a button on a site with no adapter (its address did not change): walk to it again.
    if (!onHandshakeHost(page.url()) && hasSiteNavigation(page) && !hasApplicationFields(form.fields)) {
      const outcome = await page.advanceToApplicationForm();
      if (outcome.moved) form = await recognizeCurrentForm(page);
    }
    // Oracle Cloud HCM's email step again (the run's saved address is the email step's); the
    // re-planning below then reads the form the step reached, not the email step.
    const posting = getJobPosting(database, run.jobId);
    const candidate = getCandidate(database, LOCAL_CANDIDATE_ID);
    const oracle = await passOracleEmailStep(database, page, form, {
      jobId: run.jobId, company: posting?.companyName ?? "", candidateEmail: candidate?.email,
      standing, settings: options.oracleEmailStep, companySites: [posting?.source.companyCareersUrl]
    });
    if (oracle.kind === "stopped") throw new Error(oracle.reason);
    if (oracle.kind === "passed") form = oracle.form;
    // Track 229: Paycom's Getting You Started step again (the run's saved address is the posting's).
    const paycom = await passPaycomStartStep(database, page, form, { jobId: run.jobId, candidate });
    if (paycom.kind === "stopped") throw new Error(paycom.reason);
    if (paycom.kind === "passed") form = paycom.form;
    // (Track 146) A site that renumbers its controls between loads (Rippling, Oracle) keeps the run's answers on the same questions.
    const current = form;
    // (Track 209) Oracle's attached resume read again on this load (the run's resume upload becomes the attached copy).
    const oracleResume = await settleOracleResumeOnLoad(database, page, current, run.decisions, run.pauses, channel ? "transcript" : "default", { requireResume: false });
    const keyed = rekeyToForm(current, oracleResume.decisions, oracleResume.pauses);
    // (Track 171) Whether this load matched the run's records one to one (by identity, or by Oracle's control names).
    const rekeyed = formRemap(current, oracleResume.decisions, oracleResume.pauses) !== null;
    // (Track 168) A reopened page that shows none of the run's fields is not its form (a closed Greenhouse posting's job board):
    // read its closed-posting notice before anything is planned, since a stop that opens again below would keep the run held.
    // Decisions that name no page field (Handshake's attached resume, a challenge) do not count.
    const onPage = new Set(current.fields.map((field) => field.id));
    const pageDecisions = keyed.decisions.filter((decision) => !NON_PAGE_FIELD_IDS.has(decision.fieldId));
    if (pageDecisions.length > 0 && !pageDecisions.some((decision) => onPage.has(decision.fieldId))) {
      await stopOnUnreachedForm(database, dataDir, { id: runId, jobId: run.jobId }, page);
    }
    const identities = fieldIdentities(current);
    // A field whose id now names another question is not the decision's field.
    const fieldOf = (decision: FillDecision) => {
      const field = current.fields.find((entry) => entry.id === decision.fieldId);
      const shown = field ? identities.get(field.id) : undefined;
      return field && (!decision.field || !shown || sameFieldIdentity(decision.field, shown)) ? field : undefined;
    };
    const aliasHits: AliasHit[] = [];
    const resolutions = await resolveFields(form, database, { ...questionContextFor(channel), ...postingQuestionContext(posting) }, aliasHits);
    const packageAnswers = runPackageAnswers(database, run);
    // Open pauses nothing answered are planned again with today's rules: a standing setting, a saved
    // self-identification answer, or a rule added since the run paused may answer them now.
    const replanned = planAutofill(form, plannerInputsFor(database, LOCAL_CANDIDATE_ID, candidate, {
      resolutions,
      packageAnswers,
      variantId: run.variantId,
      transcriptDocumentId: null,
      profile: channel ? "transcript" : "default",
      standing,
      postingLocations: postingLocationNames(posting)
    }));
    const fresh = new Map(replanned.decisions.map((entry) => [entry.fieldId, entry]));
    const freshPauses = new Map(replanned.pauses.map((entry) => [entry.fieldId, entry]));
    const settled = new Map<string, PauseRecord>();
    const decisions: FillDecision[] = [];
    // An answer that fits no option of its list reopens its pause instead of being typed into the list.
    const reopened = new Set<string>();
    // (Track 169) Pauses today's plan opens for fields whose saved fact was removed (no pause record of their own yet).
    const addedPauses: PauseRecord[] = [];
    for (const decision of keyed.decisions) {
      if (decision.action !== "pause") {
        // (Track 169) A fill whose saved fact was removed since the run paused is planned again with today's answers;
        // a field the candidate answered through a pause keeps that answer.
        const answeredHere = keyed.pauses.some((entry) => entry.fieldId === decision.fieldId && entry.status === "answered");
        const staleField = !answeredHere && revokedFactDecision(database, LOCAL_CANDIDATE_ID, decision) ? fieldOf(decision) : undefined;
        const replannedDecision = staleField ? fresh.get(staleField.id) : undefined;
        if (staleField && replannedDecision) {
          decisions.push(replannedDecision);
          if (replannedDecision.action === "pause") {
            const today = freshPauses.get(staleField.id);
            if (today) {
              if (keyed.pauses.some((entry) => entry.fieldId === staleField.id)) settled.set(staleField.id, today);
              else addedPauses.push(today);
            }
          }
          // Today's plan giving the same answer needs no timeline line.
          if (replannedDecision.action !== decision.action || replannedDecision.value !== decision.value) {
            const status = posting?.status ?? "APPLYING";
            logApplicationEvent(database, {
              jobId: run.jobId, fromStatus: status, toStatus: status,
              detail: `The saved answer used for "${staleField.label.replace(/\s+/g, " ").trim().slice(0, 150)}" was removed; it is planned again with your current answers.`
            });
          }
          continue;
        }
        decisions.push(decision);
        continue;
      }
      const pause = keyed.pauses.find((entry) => entry.fieldId === decision.fieldId);
      const field = fieldOf(decision);
      const resolution = field ? resolutions.get(field.id) : undefined;
      if (pause?.status === "answered" && pause.answer === null && pause.sensitive) {
        // (Track 91) A sensitive stop the re-check settled keeps no answer: today's plan fills it from the saved
        // self-identification or pronouns answer, and when they no longer settle it (or the field is gone), the stop opens again.
        const planned = field ? fresh.get(field.id) : undefined;
        const aliasHit = aliasHits.some((hit) => hit.fieldId === pause.fieldId);
        if (field && planned && sensitiveStopSettlement(isSensitiveRole(classifyFieldRole(field)), resolution, planned, { allowSkip: true, aliasHit, label: field.label })) {
          decisions.push(planned);
          continue;
        }
        reopened.add(pause.fieldId);
        decisions.push(decision);
        continue;
      }
      if (pause?.status === "answered" && pause.answer && field) {
        // A stop answered from the profile (the stop re-check, Track 57) keeps today's plan, with its profile basis and reason, when that plan gives the same answer.
        const planned = fresh.get(field.id);
        if (planned && planned.basis?.kind === "profile" && ["fill", "choose", "check"].includes(planned.action)
          && (planned.action === "check" ? pause.answer === "yes" : planned.value === pause.answer)) {
          decisions.push(planned);
          continue;
        }
        // (Track 160) A derived answer keeps its derived basis and reason; any other answer is the candidate's.
        const answered = answeredDecisionForPause(field, pause);
        if (!answered) {
          reopened.add(pause.fieldId);
          decisions.push(decision);
          continue;
        }
        decisions.push(answered);
        continue;
      }
      // (Track 111) A saved skill set is planned by today's plan (fresh), which picks only the matching options.
      if (field && resolution?.status === "RESOLVED" && !SKILL_SET_FACT_KEYS.has(resolution.key)) {
        const answered = answeredPauseDecision(field, resolution.display, { kind: "fact", key: resolution.key, scope: resolution.scope });
        if (answered) {
          decisions.push(answered.action === "skip" ? answered : { ...answered, reason: "Candidate memory now answers this pause." });
          // The pause is answered now, so it no longer holds the run (as Workday's continue does).
          if (pause?.status === "open") settled.set(pause.fieldId, { ...pause, status: "answered", answer: pause.sensitive ? null : resolution.display });
          continue;
        }
      }
      const next = field ? fresh.get(field.id) : undefined;
      if (field && pause && pause.status === "open" && !pause.safeguard && !pause.upload && next && next.action !== "upload") {
        decisions.push(next);
        const sensitive = pause.sensitive || isSensitiveRole(classifyFieldRole(field));
        if (next.action === "pause") {
          // Same position, today's question, sensitivity and options; still open.
          const today = freshPauses.get(field.id);
          // (Track 160) The span decision record stays with the question.
          settled.set(pause.fieldId, today ? { ...today, draft: today.draft ?? pause.draft, ...(pause.span ? { span: pause.span } : {}) } : pause);
        } else {
          // A protected option is never copied into the pause record.
          const answer = sensitive ? null : next.action === "check" ? "yes" : next.action === "skip" ? null : next.value;
          settled.set(pause.fieldId, { ...pause, sensitive, status: "answered", answer });
        }
        continue;
      }
      decisions.push(decision);
    }
    let pauses = [
      ...keyed.pauses.map((entry) => reopened.has(entry.fieldId) ? { ...entry, status: "open" as const, answer: null } : settled.get(entry.fieldId) ?? entry),
      ...addedPauses.filter((entry) => !keyed.pauses.some((existing) => existing.fieldId === entry.fieldId))
    ];
    // Only the fields that were paused take a recorded wording's answer now.
    const wasPaused = new Set(keyed.decisions.filter((decision) => decision.action === "pause").map((decision) => decision.fieldId));
    const aliased = settleAliasHits(decisions, aliasHits, wasPaused);
    decisions.splice(0, decisions.length, ...aliased.decisions);
    // (Track 171) The submit-time form-changed hold is checked again on this load: when the run's records matched this
    // form one to one and every answer they carry is on it (no answered question left as a pause), the hold is cleared
    // and the run returns to the submit step; otherwise it stays open and is logged as kept.
    let formChangedRecheck: "cleared" | "kept" | null = null;
    if (pauses.some((entry) => entry.fieldId === FORM_CHANGED_FIELD && entry.status === "open")) {
      const kept = decisions.filter((entry) => entry.fieldId !== FORM_CHANGED_FIELD);
      const answeredLeftAsPause = kept.some((entry) => entry.action === "pause"
        && pauses.some((pause) => pause.fieldId === entry.fieldId && pause.status === "answered"));
      if (rekeyed && !answeredLeftAsPause && absentDecisionFields(current, kept).length === 0) {
        decisions.splice(0, decisions.length, ...kept);
        pauses = pauses.filter((entry) => entry.fieldId !== FORM_CHANGED_FIELD);
        formChangedRecheck = "cleared";
      } else {
        formChangedRecheck = "kept";
      }
    }
    const reviewer = options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database }) : options.pauseReviewer;
    if (reviewer) {
      // One AI look at the questions still open; a match marks its pause answered.
      const reviewed = await reviewer({
        jobId: run.jobId, atsKind: run.atsKind,
        posting: { companyName: posting?.companyName ?? "", title: posting?.title ?? "", locations: postingLocationNames(posting) },
        context: { ...questionContextFor(channel), ...postingQuestionContext(posting) },
        form, decisions, pauses, sourceRunId: run.id
      });
      decisions.splice(0, decisions.length, ...reviewed.decisions);
      pauses = reviewed.pauses;
    }
    const uploadPathFor = await prepareUploads(
      database,
      dataDir,
      { jobId: run.jobId, variantId: run.variantId, channel },
      decisions,
      options.renderPdf ?? renderHtmlToPdf
    );
    const { applied, unfilled } = await applyDecisions(page, form, decisions, uploadPathFor, coveringDialogCapture(database, dataDir, { id: runId, jobId: run.jobId }, page, standing));
    const filled = pauseUnfilled(form, decisions, pauses, unfilled, runId);
    const stillOpen = filled.pauses.filter((entry) => entry.status === "open").length;
    // Nothing filled and nothing left to ask: the reopened page is not the run's form, so the run stays paused.
    if (stillOpen === 0 && applied === 0 && !filled.decisions.some((decision) => decision.action === "keep")) {
      // Track 132: a reopened page that says the posting is closed is a PostingClosed, as on a start, so the pass
      // closes the job ("Posting closed") instead of holding a failed continue; nothing is saved for the run.
      await stopOnUnreachedForm(database, dataDir, { id: runId, jobId: run.jobId }, page);
    }
    const updated = updateBrowserRun(database, runId, {
      // (Track 171) A load that did not re-key the run stamps no identity on a carried decision that had none: its old id
      // may name another question here (Corvane run <run id>'s resume upload was stamped "Upload Cover Letter").
      decisions: withFieldIdentities(form, filled.decisions, rekeyed ? undefined : new Set(run.decisions.filter((entry) => !entry.field).map((entry) => entry.fieldId))),
      pauses: filled.pauses,
      status: stillOpen > 0 ? "paused-needs-input" : "awaiting-approval"
    });
    if (formChangedRecheck) {
      const status = posting?.status ?? "APPLYING";
      logApplicationEvent(database, {
        jobId: run.jobId, fromStatus: status, toStatus: status,
        detail: formChangedRecheck === "cleared" ? FORM_CHANGED_CLEARED_NOTE : FORM_CHANGED_KEPT_NOTE
      });
    }
    await saveStopEvidenceQuietly({
      database, dataDir, run: { id: runId, jobId: run.jobId }, page, stops: fillStops(form, unfilled, filled.pauses, !run.atsConfirmed || run.atsKind === "unknown")
    });
    if (updated.status === "awaiting-approval") runTraceOf(page)?.endedCleanly();
    // Statements newly accepted under the standing settings, logged once with their exact text.
    logStandingAcceptances(database, run.jobId, filled.decisions, keyed.decisions);
    logAliasHits(database, run.jobId, settleAliasHits(filled.decisions, aliased.used).used);
    return { run: updated, form, applied };
  } finally {
    await page.close();
  }
}

export function approveRunSubmission(
  runId: string,
  note: string | undefined,
  options: { database?: DatabaseSync } = {}
): BrowserRun {
  const database = options.database ?? getDatabase();
  const run = getBrowserRun(database, runId);
  if (!run) throw new Error("The browser run is unknown.");
  if (run.status !== "awaiting-approval") {
    throw new Error("Only runs awaiting approval can have their submission approved.");
  }
  if (run.pauses.some((pause) => pause.status === "open")) {
    throw new Error("Open pauses must be answered before submission.");
  }
  if (run.pauses.some((pause) => pause.safeguard)) {
    throw new Error("This run touched a safeguard challenge; submission stays blocked.");
  }
  void note;
  return updateBrowserRun(database, runId, { submissionApprovedAt: new Date().toISOString() });
}

/**
 * The candidate's opt-in auto-submit policy standing in for the submit
 * approval. It refuses every run autoSubmitBlockers names, and the timeline
 * records it as the policy's approval, never as the candidate's.
 * Track 80: it also takes an unconfirmed run's site type as the policy's own act, named in its event: the suggested
 * kind on that kind's own site, else unknown (the generic filler's gates).
 */
export function approveRunSubmissionAutomatically(
  runId: string,
  basis: string[],
  options: { database?: DatabaseSync; dataDir?: string } = {}
): BrowserRun {
  const database = options.database ?? getDatabase();
  const found = getBrowserRun(database, runId);
  if (!found) throw new Error("The browser run is unknown.");
  if (manualOnly()) throw new Error("Manual checklist mode is on; nothing is submitted automatically.");
  // (Track 170) The policy approves the file it will send: a replaced upload on the same channel is swapped in first
  // (any standing approval of the old file is withdrawn), then autoSubmitBlockers is checked again on the swapped run.
  const run = rebindSupersededBaseResume(database, found, { dataDir: options.dataDir }).run;
  const blockers = autoSubmitBlockers(run);
  if (blockers.length > 0) throw new Error("Not submitted automatically: " + blockers.join(" "));
  // Track 80: the policy, never the candidate, takes the site type of an unconfirmed run: the suggested kind on its own site, else unknown (the generic filler's gates).
  const suggested = run.atsConfirmed ? null : run.suggestedAtsKind;
  const kind: AtsKind = run.atsConfirmed ? run.atsKind : suggested && atsKindOwnsUrl(suggested, run.applicationUrl) ? suggested : "unknown";
  const approved = updateBrowserRun(database, runId, {
    submissionApprovedAt: new Date().toISOString(),
    ...(run.atsConfirmed ? {} : { atsKind: kind, suggestedAtsKind: null, atsConfirmed: true })
  });
  const site: string[] = [];
  if (!run.atsConfirmed) {
    site.push(kind === "unknown"
      ? "Site: not a recognized application site type, submitted through the generic form filler."
      : `Site: ${ATS_KIND_LABELS[kind]}, the kind the classifier suggested, confirmed by the policy.`);
  }
  if (uncapturedSiteRun(approved)) site.push("Its confirmation page was never captured, so the outcome waits for a receipt check.");
  const parts = [...site, ...basis];
  const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
  // The questions an AI review matched to saved answers, by label only (no key, value, or option).
  const matched = [...new Set(run.decisions.map((decision) => aiReviewMatchLabel(decision.reason)).filter((label): label is string => label !== null))];
  const aiMatches = matched.length ? ` AI review matched your saved answers for: ${matched.map((label) => `"${label}"`).join(", ")}.` : "";
  // (Track 160) Answers span answering derived, by label only; never the candidate's own words.
  const derived = [...new Set(run.decisions.map((decision) => derivedAnswerLabel(decision.reason)).filter((label): label is string => label !== null))];
  const derivedAnswers = derived.length ? ` Answers derived from your saved information (not your own words) for: ${derived.map((label) => `"${label}"`).join(", ")}.` : "";
  logApplicationEvent(database, {
    jobId: run.jobId, fromStatus: status, toStatus: status,
    detail: (AUTO_SUBMIT_EVENT + (parts.length ? ": " + parts.join(" ") : ".") + aiMatches + derivedAnswers).slice(0, 1_000)
  });
  return approved;
}

/** A challenge seen before the submit click: the approval is withdrawn and the run pauses with one safeguard; nothing is clicked. */
function holdForChallengeBeforeClick(database: DatabaseSync, runId: string, run: BrowserRun, challenge: VisibleChallenge): SubmissionChallenged {
  const held = challengePause(challenge);
  updateBrowserRun(database, runId, {
    status: "paused-needs-input",
    submissionApprovedAt: null,
    decisions: [...run.decisions.filter((decision) => decision.fieldId !== held.decision.fieldId), held.decision],
    pauses: [...run.pauses.filter((pause) => pause.fieldId !== held.pause.fieldId), held.pause]
  });
  return new SubmissionChallenged(`Before the submit click the site showed ${challenge.detail}. The agent never solves CAPTCHAs or site checks, so this is the only step left for you: finish this application in your own browser. The run is not marked submitted.`);
}

/** A submit held before the click (Track 38): the approval is withdrawn and the run pauses with one safeguard; nothing is clicked. */
function holdSubmitTarget(database: DatabaseSync, runId: string, run: BrowserRun, reason: string): SubmissionHeld {
  const held = submitTargetPause(reason);
  updateBrowserRun(database, runId, {
    status: "paused-needs-input",
    submissionApprovedAt: null,
    decisions: [...run.decisions.filter((decision) => decision.fieldId !== held.decision.fieldId), held.decision],
    pauses: [...run.pauses.filter((pause) => pause.fieldId !== held.pause.fieldId), held.pause]
  });
  return new SubmissionHeld(held.pause.question);
}

export async function submitBrowserRun(
  runId: string,
  options: {
    database?: DatabaseSync; dataDir?: string; openPage?: PageFactory; renderPdf?: PdfRenderer;
    /** Workday account automation for the auto-submit path: signs in with a saved password only, never creates. */
    workdayAccounts?: WorkdayAccountRuntime | null;
    /** Writes the local record of what was sent after a confirmed submission. Default: the real writer; null skips it (tests). Never fails the submission. */
    applicationRecord?: ApplicationRecordWriter | null;
    /** The company's pinned profile (the auto-submit path); a Workday walk that meets a transcript step on a default-pinned company stops instead of switching. */
    companyProfile?: ApplicationProfile | null;
    /** Tests only: how long the submit waits for a confirmation (default 30 s, polling every 500 ms; Track 113: at least 2 minutes after the candidate's turn; Track 224: also bounds the Workday confirmation wait after Submit). */
    submitWait?: {
      timeoutMs?: number; pollMs?: number; afterCandidateTurnMs?: number; resubmitSettleMs?: number;
      /** (Track 151) Tests only: how long a disabled submit control is waited for before the run fails (default SUBMIT_ENABLE_WAIT_MS). */
      submitEnableMs?: number;
    };
    /**
     * Reads Greenhouse's emailed security code after a submit click. Default:
     * the Gmail mailbox from INTERNSHIP_AGENT_GMAIL_* (none when unset); null
     * reads none, so the step holds the run.
     */
    securityCodeMailbox?: VerificationMailboxFactory | null;
    /** Tests only: how the code is polled (default every 10 s for up to 3 minutes). */
    securityCodeWait?: { pollMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void> };
    /** The candidate's standing consent and attestation settings; default from the environment. */
    standingConsent?: StandingConsentSettings;
    /** Oracle Cloud HCM's email and one-time-code step: the mailbox it reads and its address. Default from INTERNSHIP_AGENT_GMAIL_*; null never takes the step (the email-step stop stays). */
    oracleEmailStep?: OracleEmailStepSettings | null;
    /** Set by the pipeline's auto-submit path: the page must be on the recorded ATS kind's own site (Track 38). */
    policyApproval?: boolean;
    /** Track 113: the dashboard's CAPTCHA session; a visible challenge is handed to the candidate instead of holding the run. */
    challengeHandoff?: ChallengeHandoff | null;
    /** Track 115: iCIMS account automation for a continue or submit of an iCIMS application: signs in with the agent's saved account only, never creates; undefined or null leaves the sign-in to the candidate. */
    icimsAccounts?: IcimsAccountRuntime | null;
  } = {}
): Promise<BrowserRun> {
  const database = options.database ?? getDatabase();
  const standing = options.standingConsent ?? standingConsentSettings(process.env);
  const found = getBrowserRun(database, runId);
  if (!found) throw new Error("The browser run is unknown.");
  // (Track 170) A replaced upload on the same channel is swapped in before anything opens; an approval of the old file is withdrawn and asked for again.
  const rebound = found.status === "awaiting-approval"
    ? rebindSupersededBaseResume(database, found, { dataDir: options.dataDir })
    : { run: found, swaps: [], withdrewApproval: false };
  const run = rebound.run;
  if (rebound.withdrewApproval) throw new Error(resumeReplacedApprovalMessage(rebound.swaps));
  if (!run.submissionApprovedAt) {
    throw new Error("Submission needs an explicit human approval first.");
  }
  if (run.status !== "awaiting-approval") {
    throw new Error("Only runs awaiting approval can be submitted.");
  }
  if (!run.atsConfirmed) {
    throw new Error("Confirm the ATS kind (or generic explicitly) before submitting.");
  }
  const dataDir = resolveDataDir(options.dataDir);
  if (parseWorkdayUrl(run.applicationUrl)) {
    updateBrowserRun(database, runId, { status: "submitting" });
    let walk: WorkdayWalkResult;
    try {
      ({ walk } = await continueWorkdayRun(database, run, {
        dataDir, openPage: options.openPage, renderPdf: options.renderPdf ?? renderHtmlToPdf, mode: "submit",
        account: options.workdayAccounts ? { runtime: options.workdayAccounts, mode: "sign-in" } : null,
        lock: options.companyProfile ?? null, standing, confirmWait: options.submitWait
      }));
    } catch (error) {
      updateBrowserRun(database, runId, { status: "failed" });
      throw error;
    }
    if (walk.outcome !== "submitted") {
      // Workday changed or asked for more before Review: the approval covered
      // what the candidate saw, so it is withdrawn and asked for again.
      const { pauses } = workdayOutcome(walk, run.pauses);
      updateBrowserRun(database, runId, {
        status: "paused-needs-input", decisions: walk.decisions, pauses, submissionApprovedAt: null,
        applicationProfile: walk.transcript ? "transcript" : "default", baseResumeId: uploadedBaseResumeId(walk.decisions)
      });
      throw new Error("Workday asked for more before Review. Answer the new questions, continue the run, and approve again.");
    }
    const submittedAnswers: Record<string, string> = {};
    for (const decision of walk.decisions) {
      if ((decision.action === "fill" || decision.action === "choose" || decision.action === "check") && decision.value !== null) {
        submittedAnswers[decision.fieldId] = decision.value;
      }
    }
    const confirmation = walk.confirmation ?? "";
    const submitted = updateBrowserRun(database, runId, {
      status: "submitted", submittedAnswers, confirmationText: confirmation, applicationProfile: walk.transcript ? "transcript" : "default",
      baseResumeId: uploadedBaseResumeId(walk.decisions)
    });
    setJobStatus(database, run.jobId, null, "SUBMITTED", `Submitted on Workday with confirmation: ${confirmation.slice(0, 200)}`);
    await recordSubmission(database, dataDir, run.jobId, walk.fieldLabels, options.applicationRecord);
    return submitted;
  }
  if (isSteppedRun(run)) {
    // Track 74/80: re-walked to its last step and submitted there with the candidate's or the auto-submit policy's approval.
    // Track 115: an iCIMS run signs in again with the agent's saved account and walks iCIMS's application.
    const icimsSite = icimsHostOf(run.applicationUrl) ? icimsSteppedSite({
      database, jobId: run.jobId, company: getJobPosting(database, run.jobId)?.companyName ?? "", applicationUrl: run.applicationUrl,
      candidate: getCandidate(database, LOCAL_CANDIDATE_ID), runtime: options.icimsAccounts ?? null, standing, mode: "submit"
    }) : undefined;
    // Track 210: a SmartRecruiters one-click run waits for its fields and walks SmartRecruiters' own pages again.
    const smartRecruitersSite = isSmartRecruitersOneClickUrl(run.applicationUrl) ? smartRecruitersSteppedSite({ mode: "submit" }) : undefined;
    return submitSteppedRun(database, steppedRunDeps(database, { candidateId: LOCAL_CANDIDATE_ID, candidate: getCandidate(database, LOCAL_CANDIDATE_ID), dataDir, renderPdf: options.renderPdf ?? renderHtmlToPdf, standing, applicationRecord: options.applicationRecord }), run, {
      openPage: withHandoff(options.openPage ?? ((url: string) => defaultOpenPage(url, dataDir, {
        database, jobId: run.jobId, runId: run.id,
        neverStored: icimsSite ? (current) => icimsAccountPassword(options.icimsAccounts, icimsHostOf(current)) : undefined
      })), options.challengeHandoff),
      dataDir, standing, submitWait: options.submitWait, policyApproval: options.policyApproval, site: icimsSite ?? smartRecruitersSite
    });
  }
  const openPage = withHandoff(options.openPage ?? ((url: string) => defaultOpenPage(url, dataDir, { database, jobId: run.jobId, runId: run.id })), options.challengeHandoff);
  const channel = runChannel(
    getJobPosting(database, run.jobId)?.source.applicationType,
    usesTranscript(run.decisions) || run.applicationProfile === "transcript"
  );

  // (Track 146) The run's decisions and pauses on this load's field ids when it shows the same questions under new ids.
  let approved: { decisions: FillDecision[]; pauses: PauseRecord[] } = { decisions: run.decisions, pauses: run.pauses };
  const page = await openPage(run.applicationUrl);
  try {
    // Checked before "submitting" so a signed-out session, a missing Quick
    // apply dialog, or a changed attachment never fails the run.
    assertHandshakeSignedIn(database, page.url());
    // Under the auto-submit policy, the claimed kind must be the site's own (Track 38: a Phenom page recognized as Workday).
    if (options.policyApproval) {
      const claimed = claimedSiteHoldReason({ atsKind: run.atsKind, pageUrl: page.url(), runUrl: run.applicationUrl });
      if (claimed) throw holdSubmitTarget(database, runId, run, claimed);
    }
    await enterHandshakeDialog(page, getJobPosting(database, run.jobId)?.source.applicationType);
    await assertKeptAttachment(page, run.decisions);
    // Jobvite's Data Consent step shown again: accepted under the standing setting, else the run keeps waiting for approval.
    await passJobviteConsentAgain(database, page, run.jobId, standing);
    // A challenge the candidate would see is never solved: the run goes back to them, approval withdrawn.
    const challenge = page.visibleChallenge ? await page.visibleChallenge() : null;
    if (challenge) throw holdForChallengeBeforeClick(database, runId, run, challenge);
    // The approved form must still be there: a page showing none of its fields is never submitted.
    let shown = await recognizeCurrentForm(page);
    if (!onHandshakeHost(page.url()) && hasSiteNavigation(page) && !hasApplicationFields(shown.fields)) {
      const outcome = await page.advanceToApplicationForm();
      if (outcome.moved) shown = await recognizeCurrentForm(page);
    }
    // Oracle Cloud HCM's email step again; a stop keeps the run waiting for approval.
    const submitPosting = getJobPosting(database, run.jobId);
    const oracle = await passOracleEmailStep(database, page, shown, {
      jobId: run.jobId, company: submitPosting?.companyName ?? "", candidateEmail: getCandidate(database, LOCAL_CANDIDATE_ID)?.email,
      standing, settings: options.oracleEmailStep, companySites: [submitPosting?.source.companyCareersUrl]
    });
    if (oracle.kind === "stopped") throw new Error(`${oracle.reason} Nothing was submitted, and the run still waits for approval.`);
    if (oracle.kind === "passed") shown = oracle.form;
    // Track 229: Paycom's Getting You Started step again; a stop keeps the run waiting for approval.
    const paycom = await passPaycomStartStep(database, page, shown, { jobId: run.jobId, candidate: getCandidate(database, LOCAL_CANDIDATE_ID) });
    if (paycom.kind === "stopped") throw new Error(`${paycom.reason} Nothing was submitted, and the run still waits for approval.`);
    if (paycom.kind === "passed") shown = paycom.form;
    // (Track 209) Oracle's attached resume on this load: a resume no longer on the form, or another file attached, holds the run.
    const oracleResume = await settleOracleResumeOnLoad(database, page, shown, run.decisions, run.pauses, channel ? "transcript" : "default", { requireResume: resumeOnForm(run.decisions) });
    if (oracleResume.held) {
      updateBrowserRun(database, runId, {
        status: "paused-needs-input", submissionApprovedAt: null, decisions: oracleResume.decisions, pauses: oracleResume.pauses
      });
      throw new SubmissionHeld(oracleResume.held.question);
    }
    approved = rekeyToForm(shown, oracleResume.decisions, oracleResume.pauses);
    const present = new Set(shown.fields.map((field) => field.id));
    const onForm = approved.decisions.some((decision) => SHOWN_ACTIONS.has(decision.action)
      && (present.has(decision.fieldId) || (decision.action === "keep" && decision.fieldId === ATTACHED_RESUME_FIELD)));
    if (!onForm) {
      throw new Error(`The application form was not found at ${page.url()} when the agent came back to submit; nothing was clicked, and the run still waits for approval.`);
    }
  } catch (error) {
    await page.close();
    throw error;
  }
  updateBrowserRun(database, runId, { status: "submitting", decisions: approved.decisions, pauses: approved.pauses });
  let outcome: { submitted: BrowserRun; labels: Record<string, string> } | undefined;
  // Set when a field would not fill before the click, or the site marked fields
  // invalid after it (nothing was sent): the run is back with the candidate, not failed.
  let heldForInput = false;
  let form: RecognizedForm | null = null;
  // What the page showed after a click that was not a recognized confirmation.
  let postSubmit: PostSubmitEvidence | null = null;
  try {
    form = await recognizeCurrentForm(page);
    approved = rekeyToForm(form, approved.decisions, approved.pauses);
    const keyedRun: BrowserRun = { ...run, decisions: approved.decisions, pauses: approved.pauses };
    // Every answer the approval covered must still be on the reloaded form; applyDecisions would skip one that is not.
    const absent = absentDecisionFields(form, approved.decisions);
    if (absent.length > 0) {
      const held = formChangedPause(absent.length);
      updateBrowserRun(database, runId, {
        status: "paused-needs-input",
        submissionApprovedAt: null,
        decisions: [...approved.decisions.filter((decision) => decision.fieldId !== held.decision.fieldId), held.decision],
        pauses: [...approved.pauses.filter((pause) => pause.fieldId !== held.pause.fieldId), held.pause]
      });
      heldForInput = true;
      throw new SubmissionHeld(held.pause.question);
    }
    const uploadPathFor = await prepareUploads(
      database,
      dataDir,
      { jobId: run.jobId, variantId: run.variantId, channel },
      approved.decisions,
      options.renderPdf ?? renderHtmlToPdf
    );
    const { unfilled } = await applyDecisions(page, form, approved.decisions, uploadPathFor, coveringDialogCapture(database, dataDir, { id: runId, jobId: run.jobId }, page, standing));
    if (unfilled.length > 0) {
      // Nothing is clicked: the approval covered a form that is no longer filled as shown.
      const filled = pauseUnfilled(form, approved.decisions, approved.pauses, unfilled, runId);
      updateBrowserRun(database, runId, {
        status: "paused-needs-input", submissionApprovedAt: null, decisions: filled.decisions, pauses: filled.pauses
      });
      heldForInput = true;
      const fields = new Map(form.fields.map((field) => [field.id, field.label]));
      const labels = unfilled.map((entry) => `"${fields.get(entry.fieldId) ?? entry.fieldId}"`).join(", ");
      throw new SubmissionHeld(`Before the submit click the agent could not fill ${unfilled.length} field(s) (${labels}); the application is held for you.`.slice(0, 600));
    }
    // Read back before the click: every choice on a radio question must show as made (Track 25).
    const notTaken = await choicesNotTaken(page, form, approved.decisions);
    if (notTaken.length > 0) {
      const filled = pauseUnfilled(form, approved.decisions, approved.pauses, notTaken, runId);
      updateBrowserRun(database, runId, {
        status: "paused-needs-input", submissionApprovedAt: null, decisions: filled.decisions, pauses: filled.pauses
      });
      heldForInput = true;
      const fields = new Map(form.fields.map((field) => [field.id, field.label]));
      const labels = notTaken.map((entry) => `"${fields.get(entry.fieldId) ?? entry.fieldId}"`).join(", ");
      throw new SubmissionHeld(`Before the submit click ${labels} did not take the choice, so nothing was clicked; the application is held for you.`.slice(0, 600));
    }
    // A widget drawn while the form filled (Dover's Turnstile renders late) is read again right before the click.
    const lateChallenge = page.visibleChallenge ? await page.visibleChallenge() : null;
    if (lateChallenge) {
      heldForInput = true;
      throw holdForChallengeBeforeClick(database, runId, keyedRun, lateChallenge);
    }
    // The click goes only to the form's own submit control, on its last step (Track 38).
    const steps = hasStepButtons(page) ? await page.stepButtons() : null;
    const submitShown = page.submitControlShown ? await page.submitControlShown().catch(() => false) : null;
    const target = submitTargetHoldReason({ url: page.url(), submitShown, stepButtons: steps });
    if (target) {
      heldForInput = true;
      throw holdSubmitTarget(database, runId, keyedRun, target);
    }
    // Track 80: on a site whose confirmation page was never captured, the policy's click goes only to a control that reads as the final submit.
    if (options.policyApproval && uncapturedSiteRun(run)) {
      const label = page.submitControlLabel ? await page.submitControlLabel().catch(() => null) : null;
      const final = finalSubmitHoldReason({ url: page.url(), label });
      if (final) {
        heldForInput = true;
        throw holdSubmitTarget(database, runId, keyedRun, final);
      }
    }
    // (Track 151) A submit control the site keeps disabled is never clicked: the run fails before the click with no
    // capture, read as never clicked (unsubmitted-evidence.ts isPreClickFailureNote). On APEX Analytix run <run id> the
    // click waited out Playwright's 30 s on a disabled Apply and the run became a possible submission.
    const disabled = await submitDisabledHold(page, { form, decisions: approved.decisions, waitMs: options.submitWait?.submitEnableMs });
    if (disabled) throw disabled;
    // Greenhouse's emailed security-code step: the code is read from the candidate's mailbox (read only, in memory).
    const securityCode = greenhouseSecurityCodeLookup({
      mailbox: options.securityCodeMailbox === undefined ? gmailMailboxFactory(process.env) : options.securityCodeMailbox,
      company: getJobPosting(database, run.jobId)?.companyName ?? "",
      wait: options.securityCodeWait
    });
    let confirmation: string;
    try {
      // Track 116: in a dashboard CAPTCHA session the policy's approval allows one more Submit click after the candidate's
      // solve, when the page still shows this run's filled form unsent (submitAndConfirm's resubmitHoldReason).
      const filled = new Set(form.fields.map((field) => field.id));
      // Track 115 (round 2): never on an iCIMS page (its runs are stepped and take the candidate's click; a one-page run on an iCIMS host neither).
      const resubmitAfterSolve = options.policyApproval && options.challengeHandoff && !icimsHostOf(run.applicationUrl) && !icimsHostOf(page.url())
        ? {
          fieldIds: approved.decisions.filter((decision) => FILLED_ACTIONS.has(decision.action) && filled.has(decision.fieldId)).map((decision) => decision.fieldId),
          settleMs: options.submitWait?.resubmitSettleMs
        }
        : null;
      confirmation = await submitAndConfirm(page, { ...options.submitWait, securityCode, atsKind: run.atsKind, resubmitAfterSolve });
    } catch (error) {
      // Anything after the click (even a failed click) keeps what the page showed.
      postSubmit = postSubmitEvidenceOf(error) ?? await capturePostSubmitEvidence(page, "unknown");
      // Track 80: on such a site a code step after the policy's click may follow a sent application, so it is held as a possible submission.
      if (error instanceof SubmissionCodeNotFound && options.policyApproval && uncapturedSiteRun(run)) {
        const unverified = await unverifiedSubmission(page, { id: run.id, atsKind: run.atsKind, stepped: false }, postSubmit);
        postSubmit = unverified.evidence;
        throw unverified;
      }
      throw error;
    }
    // Track 80: a confirmation on a site whose confirmation page was never captured waits for a receipt check.
    if (options.policyApproval && uncapturedSiteRun(run)) {
      const unverified = await unverifiedSubmission(page, { id: run.id, atsKind: run.atsKind, stepped: false }, null);
      postSubmit = unverified.evidence;
      throw unverified;
    }
    const submittedAnswers: Record<string, string> = {};
    for (const decision of approved.decisions) {
      if ((decision.action === "fill" || decision.action === "choose" || decision.action === "check") && decision.value !== null) {
        submittedAnswers[decision.fieldId] = decision.value;
      }
    }
    const submitted = updateBrowserRun(database, runId, {
      status: "submitted",
      submittedAnswers,
      confirmationText: confirmation,
      decisions: approved.decisions,
      pauses: approved.pauses
    });
    setJobStatus(database, run.jobId, null, "SUBMITTED", `Submitted with confirmation: ${confirmation.slice(0, 200)}`);
    outcome = { submitted, labels: Object.fromEntries(form.fields.map((field) => [field.id, field.label])) };
    runTraceOf(page)?.endedCleanly();
  } catch (error) {
    if (error instanceof SubmissionCodeNotFound) {
      // Nothing was sent: the run goes back to the candidate with the approval withdrawn.
      const held = securityCodePause(error.message, run.id.slice(0, 8));
      updateBrowserRun(database, runId, {
        status: "paused-needs-input",
        submissionApprovedAt: null,
        decisions: [...approved.decisions.filter((decision) => decision.fieldId !== held.decision.fieldId), held.decision],
        pauses: [...approved.pauses.filter((pause) => pause.fieldId !== held.pause.fieldId), held.pause]
      });
      heldForInput = true;
    }
    if (error instanceof SubmissionNeedsInput && form) {
      // The site refused the form with field errors, so nothing was sent: the
      // run waits for the candidate's answers and the approval is withdrawn.
      const held = invalidFieldPauses(form, approved.decisions, approved.pauses, error.invalidFields);
      updateBrowserRun(database, runId, {
        status: "paused-needs-input", submissionApprovedAt: null, decisions: held.decisions, pauses: held.pauses
      });
      heldForInput = true;
    }
    if (!heldForInput) updateBrowserRun(database, runId, { status: "failed" });
    // Kept local (mode 600) and never sent anywhere; saving it never changes the outcome.
    if (postSubmit) await savePostSubmitEvidenceQuietly({ database, dataDir, run, page, evidence: postSubmit });
    throw error;
  } finally {
    await page.close();
  }
  if (!outcome) throw new Error("The submission finished without a result.");
  await recordSubmission(database, dataDir, run.jobId, outcome.labels, options.applicationRecord);
  return outcome.submitted;
}

async function recordSubmission(
  database: DatabaseSync,
  dataDir: string,
  jobId: string,
  labels: Record<string, string>,
  writer: ApplicationRecordWriter | null | undefined
): Promise<void> {
  const write = writer === undefined ? saveApplicationRecordQuietly : writer;
  if (!write) return;
  try {
    await write({ database, dataDir, jobId, labels });
  } catch {
    // A record never fails a confirmed submission.
  }
}

export function cancelBrowserRun(runId: string, database: DatabaseSync = getDatabase()): BrowserRun {
  const run = getBrowserRun(database, runId);
  if (!run) throw new Error("The browser run is unknown.");
  if (run.status === "submitted") throw new Error("Submitted runs stay in history; withdraw the application instead.");
  return updateBrowserRun(database, runId, { status: "cancelled" });
}

export function getBrowserRuns(jobId: string, database: DatabaseSync = getDatabase()): BrowserRun[] {
  return listBrowserRuns(database, jobId);
}

// ---- Workday career sites: a multi-step flow walked by the Workday adapter ----

function asWorkdayPage(page: BrowserPage): WorkdayPage {
  if (!("enterApplication" in page)) throw new Error("A Workday run needs the Workday page adapter.");
  return page as WorkdayPage;
}

/**
 * (Track 185) Opens a Workday run's page; a passing network error on the page load (transientNetworkErrorCode) is a wait the
 * next pass retries, or after three in a day a stop (workdayNetworkError), never a fault that keeps an answered run from
 * being continued.
 */
async function openWorkdayRunPage(database: DatabaseSync, jobId: string, company: string, openPage: PageFactory, url: string): Promise<WorkdayPage> {
  try {
    return asWorkdayPage(await openPage(url));
  } catch (error) {
    const code = transientNetworkErrorCode(error instanceof Error ? error.message : String(error));
    if (code) throw workdayNetworkError(database, jobId, company, code);
    throw error;
  }
}

/** The orchestrator helpers the stepped several-page walk reuses (Track 74, stepped-form-run.ts). */
function steppedRunDeps(database: DatabaseSync, input: {
  candidateId: string; candidate: ReturnType<typeof getCandidate>; dataDir: string; renderPdf: PdfRenderer; standing: StandingConsentSettings;
  applicationRecord?: ApplicationRecordWriter | null;
}): SteppedRunDeps {
  return {
    resolveFields: (form, context, hits) => resolveFields(form, database, context, hits),
    plannerInputs: (planner) => plannerInputsFor(database, input.candidateId, input.candidate, planner),
    prepareUploads: (source, decisions) => prepareUploads(database, input.dataDir, source, decisions, input.renderPdf),
    withUploadedResume: (decisions, profile) => withUploadedResume(decisions, uploadedResumeFor(profile, database, input.candidateId), profile),
    applyOptions: (run, page) => coveringDialogCapture(database, input.dataDir, run, page, input.standing),
    recordSubmission: (jobId, labels) => recordSubmission(database, input.dataDir, jobId, labels, input.applicationRecord)
  };
}

function workdayContext(
  database: DatabaseSync,
  input: { jobId: string; candidateId: string; posting: JobPosting; packageAnswers: Array<{ prompt: string; text: string }>; variantId: string | null },
  dataDir: string,
  renderPdf: PdfRenderer,
  drafter: VoiceDrafter | null,
  answers: Map<string, string>,
  account: WorkdayRunContext["account"],
  standing: StandingConsentSettings,
  transcript = false,
  lock: ApplicationProfile | null = null,
  reviewer: PauseReviewer | null = null,
  derivedAnswers: Map<string, { citations: string[]; basisVersion: string }> = new Map()
): WorkdayRunContext {
  const candidate = getCandidate(database, input.candidateId);
  const graduation = (scope: Parameters<typeof getCurrentFact>[3]) => {
    const value = getCurrentFact(database, input.candidateId, "graduation_date", scope)?.value;
    return typeof value === "string" ? value : null;
  };
  const standardGraduation = graduation({ kind: "global" }) ?? candidate?.graduationDate ?? null;
  // A form that asks for a transcript uses the alternate (2029) graduation answer.
  const transcriptGraduation = graduation({ kind: "application_channel", channel: "handshake_internal" });
  const entries = listResumeEntries(database, input.candidateId);
  // Each step sends the candidate's uploaded resume for its profile, when one is stored.
  const uploaded = {
    default: uploadedResumeFor("default", database, input.candidateId),
    transcript: uploadedResumeFor("transcript", database, input.candidateId)
  };
  return {
    database, candidateId: input.candidateId, posting: input.posting, candidate, jobId: input.jobId, account,
    packageAnswers: input.packageAnswers, variantId: input.variantId, drafter, reviewer, answers, derivedAnswers, transcript,
    history: {
      standard: planApplicationHistory({ entries, candidate, graduationDate: standardGraduation }),
      // A company that already received the default profile never switches.
      transcript: lock !== "default" && transcriptGraduation
        ? planApplicationHistory({ entries, candidate, graduationDate: transcriptGraduation })
        : null,
      answers
    },
    profileLock: lock,
    standing: standingPlannerInputs(candidate, standing),
    transcriptDocumentId: () => currentCandidateDocument("transcript", database, input.candidateId)?.id ?? null,
    deps: {
      resolveFields: (form, usesTranscript, employerSite, hits) => resolveFields(form, database, {
        ...questionContextFor(usesTranscript ? "handshake_internal" : null),
        ...postingQuestionContext(input.posting),
        ...(employerSite ? { employerSite } : {})
      }, hits),
      uploadsFor: (decisions, usesTranscript) => prepareUploads(database, dataDir, {
        jobId: input.jobId, variantId: input.variantId, channel: null,
        graduationDate: usesTranscript ? transcriptGraduation : null
      }, decisions, renderPdf),
      chooseResume: (decisions, usesTranscript) => withUploadedResume(
        decisions,
        usesTranscript ? uploaded.transcript : uploaded.default,
        usesTranscript ? "transcript" : "default"
      )
    }
  };
}

/**
 * Run status and pauses after a walk. Workday's validation errors are one
 * open pause each (the walk made them); the single "(Workday errors)" pause is
 * added only when a blocked walk has none, e.g. Workday showed no error text.
 * (Track 185) A walk that halted on a safeguard question adds none: Workday refused nothing, and the safeguard pause holds the run (FHLB Indianapolis <run id>, 2026-12-05).
 */
function workdayOutcome(walk: WorkdayWalkResult, earlier: PauseRecord[] = []): { status: BrowserRun["status"]; pauses: PauseRecord[] } {
  const current = new Set(walk.pauses.map((pause) => pause.fieldId));
  const pauses = [...earlier.filter((pause) => pause.status === "answered" && !current.has(pause.fieldId)), ...walk.pauses];
  if (walk.outcome === "blocked" && !walk.pauses.some((pause) => isWorkdayErrorPauseId(pause.fieldId) && pause.status === "open")
    && !walk.pauses.some((pause) => pause.safeguard && pause.status === "open")) {
    pauses.push(blockedPause(walk.steps.at(-1)?.name ?? "the application", walk.errors.length ? walk.errors : ["unknown error"]));
  }
  const open = pauses.some((pause) => pause.status === "open");
  return { status: walk.outcome === "review" && !open ? "awaiting-approval" : "paused-needs-input", pauses };
}

async function startWorkdayRun(
  database: DatabaseSync,
  input: {
    jobId: string; candidateId: string; applicationUrl: string; posting: JobPosting; current: CurrentPackage; variantId: string; automatic: boolean;
    lock: ApplicationProfile | null;
  },
  options: {
    dataDir: string; openPage?: PageFactory; renderPdf: PdfRenderer; voiceDrafter?: VoiceDrafter | null; pauseReviewer?: PauseReviewer | null;
    account: WorkdayRunContext["account"];
    standing: StandingConsentSettings;
  }
): Promise<RunReport> {
  const openPage = options.openPage ?? ((url: string) => openProfilePage(url, options.dataDir, createWorkdayPage, {
    database, jobId: input.jobId, runId: null, neverStored: () => workdayAccountPassword(options.account, input.applicationUrl)
  }));
  const drafter = options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir: options.dataDir, database }) : options.voiceDrafter;
  const reviewer = options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database, candidateId: input.candidateId }) : options.pauseReviewer;
  const page = await openWorkdayRunPage(database, input.jobId, input.posting.companyName, openPage, input.applicationUrl);
  try {
    const context = workdayContext(database, {
      jobId: input.jobId, candidateId: input.candidateId, posting: input.posting, variantId: input.variantId,
      packageAnswers: input.current.package.answers.map((answer) => ({ prompt: answer.prompt, text: answer.text }))
    }, options.dataDir, options.renderPdf, drafter, new Map(), options.account, options.standing, input.lock === "transcript", input.lock, reviewer);
    const walk = await walkWorkdayWithEvidence(database, page, input.applicationUrl, context, "fill", {
      dataDir: options.dataDir, run: { id: null, jobId: input.jobId }, account: options.account
    });
    logStandingAcceptances(database, input.jobId, walk.decisions);
    const { status, pauses } = workdayOutcome(walk);
    setJobStatus(database, input.jobId, null, "APPLYING", input.automatic
      ? "Workday run started automatically from the verified package; your approval is required before submission."
      : "Workday run started from the approved package.");
    const now = new Date().toISOString();
    const run = saveBrowserRun(database, {
      id: randomUUID(), jobId: input.jobId, applicationUrl: input.applicationUrl, status, packageId: input.current.package.id,
      variantId: input.variantId, baseResumeId: uploadedBaseResumeId(walk.decisions), applicationProfile: walk.transcript ? "transcript" : "default", atsKind: "workday", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true,
      decisions: walk.decisions.map(boundDecisionText), pauses: pauses.map(boundPauseQuestion), submittedAnswers: null, confirmationText: null, submissionApprovedAt: null, createdAt: now, updatedAt: now
    });
    runTraceOf(page)?.setRun(run.id);
    // (Track 122) Evidence is saved whenever Workday showed errors, including a step a recovery round paused on.
    if (walk.outcome === "blocked" || walk.workdayErrors.length > 0) {
      await saveWorkdayEvidenceQuietly({
        database, dataDir: options.dataDir, run: { id: run.id, jobId: run.jobId }, page, outcome: "workday-errors",
        detail: workdayErrorsDetail(walk), errors: walk.workdayErrors,
        secrets: workdayAccountSecrets(options.account, input.applicationUrl)
      });
    }
    await saveStopEvidenceQuietly({
      database, dataDir: options.dataDir, run: { id: run.id, jobId: run.jobId }, page, stops: workdayStops(walk),
      secrets: workdayAccountSecrets(options.account, input.applicationUrl)
    });
    if (status === "awaiting-approval") runTraceOf(page)?.endedCleanly();
    return { run, form: { url: page.url(), title: await page.title(), fields: [] }, applied: countApplied(walk.decisions) };
  } finally {
    await page.close();
  }
}

async function continueWorkdayRun(
  database: DatabaseSync,
  run: BrowserRun,
  options: {
    dataDir: string; openPage?: PageFactory; renderPdf: PdfRenderer; voiceDrafter?: VoiceDrafter | null; mode: "fill" | "submit";
    /** The AI review of a step's open questions; never on the submit walk, whose approval covered what the candidate saw. */
    pauseReviewer?: PauseReviewer | null;
    account: WorkdayRunContext["account"];
    /** The company's pinned profile on the auto-submit path; null on candidate-started steps. */
    lock: ApplicationProfile | null;
    standing: StandingConsentSettings;
    /** Tests only: the Workday confirmation wait after Submit (default 30 s, polling every 500 ms; Track 224). */
    confirmWait?: { timeoutMs?: number; pollMs?: number };
  }
): Promise<{ walk: WorkdayWalkResult; url: string; title: string }> {
  const posting = getJobPosting(database, run.jobId);
  const current = getCurrentPackage(database, run.jobId);
  if (!posting || !current) throw new Error("The posting or its package is missing.");
  const openPage = options.openPage ?? ((url: string) => openProfilePage(url, options.dataDir, createWorkdayPage, {
    database, jobId: run.jobId, runId: run.id, neverStored: () => workdayAccountPassword(options.account, run.applicationUrl)
  }));
  const drafter = options.voiceDrafter === undefined ? createDefaultVoiceDrafter({ dataDir: options.dataDir, database }) : options.voiceDrafter;
  const reviewer = options.mode === "submit" ? null : options.pauseReviewer === undefined ? createDefaultPauseReviewer({ database }) : options.pauseReviewer;
  const answers = new Map(run.pauses.filter((pause) => pause.status === "answered" && pause.answer !== null).map((pause) => [pause.fieldId, pause.answer!]));
  // (Track 122) An answered unattributed Workday error pause that names its field (UMB's relocation locations) answers that field by label.
  for (const pause of run.pauses) {
    if (pause.status !== "answered" || pause.answer === null) continue;
    const at = pause.fieldId.lastIndexOf("::workday-error-");
    if (at < 0) continue;
    const label = workdayRequiredFieldLabel(pause);
    if (label) answers.set(workdayErrorLabelAnswerKey(pause.fieldId.slice(0, at), label), pause.answer);
  }
  // (Track 160) Answers span answering derived keep their derived basis on the walk.
  const derivedAnswers = new Map(run.pauses.flatMap((pause) => pause.status === "answered" && pause.answer !== null && pause.span?.outcome === "derived"
    && pause.span.basisVersion && pause.span.citations.length > 0
    ? [[pause.fieldId, { citations: pause.span.citations, basisVersion: pause.span.basisVersion }] as const]
    : []));
  const page = await openWorkdayRunPage(database, run.jobId, posting.companyName, openPage, run.applicationUrl);
  const context = workdayContext(database, {
    jobId: run.jobId, candidateId: LOCAL_CANDIDATE_ID, posting, variantId: run.variantId,
    packageAnswers: current.package.answers.map((answer) => ({ prompt: answer.prompt, text: answer.text }))
  }, options.dataDir, options.renderPdf, drafter, answers, options.account, options.standing,
  run.applicationProfile === "transcript" || usesTranscript(run.decisions), options.lock, reviewer, derivedAnswers);
  try {
    const target = { id: run.id, jobId: run.jobId };
    let walk: WorkdayWalkResult;
    try {
      walk = await walkWorkdayWithEvidence(database, page, run.applicationUrl, context, options.mode, {
        dataDir: options.dataDir, run: target, account: options.account
      }, options.mode === "submit" ? workdayConfirmationReader(run.id, options.confirmWait) : undefined);
    } catch (error) {
      // Track 224: the page after a Submit that read no confirmation is kept as local post-submit evidence (mode 600, never sent), without the account's email or password.
      if (options.mode === "submit" && error instanceof SubmissionUnverified) {
        await savePostSubmitEvidenceQuietly({
          database, dataDir: options.dataDir, run: target, page, evidence: error.evidence,
          secrets: workdayAccountSecrets(options.account, run.applicationUrl)
        });
      }
      throw error;
    }
    logStandingAcceptances(database, run.jobId, walk.decisions, run.decisions);
    // (Track 122) Evidence is saved whenever Workday showed errors, including a step a recovery round paused on.
    if (walk.outcome === "blocked" || walk.workdayErrors.length > 0) {
      await saveWorkdayEvidenceQuietly({
        database, dataDir: options.dataDir, run: target, page, outcome: "workday-errors",
        detail: workdayErrorsDetail(walk), errors: walk.workdayErrors,
        secrets: workdayAccountSecrets(options.account, run.applicationUrl)
      });
    }
    if (options.mode === "fill") {
      await saveStopEvidenceQuietly({
        database, dataDir: options.dataDir, run: target, page, stops: workdayStops(walk), secrets: workdayAccountSecrets(options.account, run.applicationUrl)
      });
    }
    const clean = options.mode === "submit" ? walk.outcome === "submitted" : workdayOutcome(walk, run.pauses).status === "awaiting-approval";
    if (clean) runTraceOf(page)?.endedCleanly();
    return { walk, url: page.url(), title: await page.title() };
  } finally {
    await page.close();
  }
}

function workdayErrorsDetail(walk: WorkdayWalkResult): string {
  return `Workday could not save ${walk.steps.at(-1)?.name ?? "the application"}.`;
}

/**
 * Values evidence must never store for this run: the account email, and the
 * host's saved email and password. Read after a hold, when the password is
 * saved; the account email alone when the accounts file cannot be read.
 */
function workdayAccountSecrets(account: WorkdayRunContext["account"], applicationUrl: string): string[] {
  if (!account) return [];
  const secrets = [account.runtime.email];
  try {
    const location = parseWorkdayUrl(applicationUrl);
    const entry = location ? getWorkdayAccount(account.runtime.file, location.host) : null;
    if (entry) secrets.push(entry.email, entry.password ?? "");
  } catch {
    return [account.runtime.email].filter(Boolean);
  }
  return secrets.filter(Boolean);
}

/** The host's saved Workday password, which a kept run trace must not hold; throws when the accounts file cannot be read. */
function workdayAccountPassword(account: WorkdayRunContext["account"], applicationUrl: string): string[] {
  if (!account) return [];
  const location = parseWorkdayUrl(applicationUrl);
  const password = location ? getWorkdayAccount(account.runtime.file, location.host)?.password : null;
  return password ? [password] : [];
}

/**
 * walkWorkday that saves evidence when the account step holds the host
 * (WorkdayAccountHeld) or the application did not open (PostingClosed,
 * WorkdayEntryStopped: `workday-entry`), with the page still open, then
 * rethrows. A candidate-started run that finds Workday signed out saves nothing.
 */
async function walkWorkdayWithEvidence(
  database: DatabaseSync,
  page: WorkdayPage,
  applicationUrl: string,
  context: WorkdayRunContext,
  mode: "fill" | "submit",
  evidence: { dataDir: string; run: { id: string | null; jobId: string }; account: WorkdayRunContext["account"] },
  confirm?: (page: WorkdayPage) => Promise<string>
): Promise<WorkdayWalkResult> {
  try {
    return await walkWorkday(page, applicationUrl, context, mode, confirm);
  } catch (error) {
    if (error instanceof WorkdayAccountHeld) {
      await saveWorkdayEvidenceQuietly({
        database, dataDir: evidence.dataDir, run: evidence.run, page, outcome: "workday-account", detail: error.message,
        secrets: workdayAccountSecrets(evidence.account, applicationUrl)
      });
    }
    if (error instanceof PostingClosed || error instanceof WorkdayEntryStopped) {
      await saveWorkdayEvidenceQuietly({
        database, dataDir: evidence.dataDir, run: evidence.run, page, outcome: "workday-entry", detail: error.message,
        secrets: workdayAccountSecrets(evidence.account, applicationUrl)
      });
    }
    // Track 42: a Playwright failure while filling (the ZOLL locator timeout) keeps a capture; never in submit mode, which may be after a click.
    if (mode === "fill") {
      const stop = failureStop(error);
      if (stop?.kind === "run-failed") {
        await saveStopEvidenceQuietly({
          database, dataDir: evidence.dataDir, run: evidence.run, page, stops: [stop], secrets: workdayAccountSecrets(evidence.account, applicationUrl)
        });
      }
    }
    throw error;
  }
}

/** Track 224: Workday's confirmation after Submit (it usually moves to Candidate Home or the job search page with "Congratulations! You have successfully applied…"). */
const WORKDAY_CONFIRMATION = /application (has been |was )?submitted|thank you for (applying|your application)|successfully (submitted|applied)|congratulations/i;
const WORKDAY_UNCONFIRMED_DETAIL = "Workday's Submit was clicked and no confirmation could be read on the page after it (Track 224), so the outcome waits for a receipt check.";

/**
 * Workday confirms on the page after Submit; nothing counts as submitted without it. Track 224: Submit moves the page to
 * another one, so a read that fails while it does (Playwright's "Execution context was destroyed, most likely because of a
 * navigation", or any other read error) never ends the wait; reads go on until the confirmation shows or the wait ends.
 * A click whose page then shows no confirmation the agent can read is a possible submission (`SubmissionUnverified`, with
 * the page captured as post-submit evidence), never a failure as if nothing was sent.
 */
function workdayConfirmationReader(runId: string, wait: { timeoutMs?: number; pollMs?: number } = {}): (page: WorkdayPage) => Promise<string> {
  const timeoutMs = wait.timeoutMs ?? 30_000;
  const pollMs = wait.pollMs ?? 500;
  return async (page) => {
    const deadline = Date.now() + timeoutMs;
    let unreadable = false;
    for (;;) {
      let body = "";
      try {
        body = await page.bodyText();
      } catch {
        unreadable = true;
      }
      if (WORKDAY_CONFIRMATION.test(body)) return body.replace(/\s+/g, " ").trim().slice(0, 2_000);
      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    const seconds = Math.round(timeoutMs / 1_000);
    throw new SubmissionUnverified(
      `Workday's Submit was clicked, and ${unreadable ? "the page then moved on and" : "the page"} showed no confirmation the agent could read within ${seconds} second(s); the application may have been sent, so it is held as a possible submission until a receipt check finds the employer's receipt (pnpm mail:scan --receipt ${runId.slice(0, 8)}). It is never submitted again automatically, and the run is not marked submitted.`,
      await capturePostSubmitEvidence(page, "unknown", { detail: WORKDAY_UNCONFIRMED_DETAIL })
    );
  };
}

/** Decisions whose field must still be on the page at submit. */
const SHOWN_ACTIONS = new Set(["fill", "choose", "check", "upload", "keep"]);
/** Track 116: the decisions whose fields hold the run's answers, read back before the agent's one Submit click after a CAPTCHA. */
const FILLED_ACTIONS = new Set(["fill", "choose", "check"]);

function countApplied(decisions: FillDecision[]): number {
  return decisions.filter((decision) => ["fill", "choose", "check", "upload"].includes(decision.action)).length;
}

export { WorkdaySignInRequired };
