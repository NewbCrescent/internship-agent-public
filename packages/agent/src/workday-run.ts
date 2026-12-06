import type { DatabaseSync } from "node:sqlite";

import { listApplicationEvents, saveBrowserSession } from "@internship-agent/db";
import {
  hasTranscriptField,
  planAutofill,
  walkWorkdayApplication,
  WorkdayAccountWall,
  type WorkdayHistoryOptions,
  type FieldResolution,
  type StandingInputs,
  type WorkdayPage,
  type WorkdayStep,
  type WorkdayStepPlan,
  type WorkdayWalkResult
} from "@internship-agent/browser";
import {
  derivedAnswerReason,
  highSchoolPlaceOf,
  parseWorkdayUrl,
  workdayErrorLabelAnswerKey,
  workdaySiteKey,
  type ApplicationProfile,
  type Candidate,
  type FillDecision,
  type JobPosting,
  type PauseRecord,
  type RecognizedForm
} from "@internship-agent/domain";

import { reusableAvailabilityWindow } from "./candidate-service";
import { yearHoldMessage } from "./company-policy";
import { logAliasHits, settleAliasHits, type AliasHit } from "./pause-recheck";
import { answeredPauseDecision } from "./question-answers";
import { AutomaticRunStopped, PostingClosed, SiteUnavailable, WorkdayAccountHeld, WorkdayEntryStopped, WorkdaySignInRequired } from "./run-errors";
import { ensureWorkdayAccount, type WorkdayAccountRuntime } from "./workday-account-service";
import type { PauseReviewer } from "./pause-review";
import { postingLocationNames, postingQuestionContext } from "./saved-answers";
import type { VoiceDrafter } from "./voice-drafting";
import { applyVoiceDrafts, draftSourcesFor } from "./voice-drafting";

/** (Track 129) The words every rate-limit wait and stop carry; the count reads them back from the job's wait events. */
const WORKDAY_RATE_LIMIT_MARK = "rate-limited the agent's browser (HTTP 429, too many requests)";
const RATE_LIMIT_WAIT_PREFIX = "Automatic browser run waiting: ";
/** Rate-limited waits in the window after which the next rate-limited entry stops the job for the candidate. */
const RATE_LIMIT_WAITS = 3;
const RATE_LIMIT_WINDOW_MS = 24 * 60 * 60 * 1_000;
/** (Track 150) The words every account-load wait and stop carry; the count reads them back from the job's wait events. */
const WORKDAY_ACCOUNT_LOAD_MARK = "did not draw its Create Account/Sign In form because a request the page made to Workday failed (a network error)";
/** Account-load waits in the window after which the next such entry stops the job. */
const ACCOUNT_LOAD_WAITS = 3;
/** (Track 185) The words every page-load network wait and stop carry; the count reads them back from the job's wait events. */
const WORKDAY_NETWORK_MARK = "did not load in the agent's browser because of a network error";
/** Page-load network waits in the window after which the next such load stops the job. */
const NETWORK_WAITS = 3;

/** Orchestrator helpers the Workday run reuses, passed in to keep one source of truth. */
export type WorkdayRunDeps = {
  /**
   * `transcript`: the form asked for a transcript, so answers come from the alternate (2029) profile.
   * `employerSite`: the Workday tenant of the application address (the employer that runs the form), for previous-employment questions.
   * `hits`: receives each field a recorded wording of a saved answer resolved (Track 45).
   */
  resolveFields(form: RecognizedForm, transcript: boolean, employerSite: string | null, hits?: AliasHit[]): Promise<Map<string, FieldResolution>>;
  uploadsFor(decisions: FillDecision[], transcript: boolean): Promise<(decision: FillDecision) => string | null>;
  /** Points resume uploads at the candidate's uploaded resume for the profile, when the run sends one. */
  chooseResume(decisions: FillDecision[], transcript: boolean): FillDecision[];
};

export type WorkdayRunContext = {
  database: DatabaseSync;
  candidateId: string;
  posting: JobPosting;
  candidate: Candidate | null;
  packageAnswers: Array<{ prompt: string; text: string }>;
  variantId: string | null;
  drafter: VoiceDrafter | null;
  /** The AI review of a step's still-open questions (pause-review.ts); null calls none. */
  reviewer?: PauseReviewer | null;
  /** Answers the candidate gave to earlier pauses, by step-prefixed field id. */
  answers: Map<string, string>;
  /** (Track 160) Of those, the answers span answering derived (their citations and basis version), by step-prefixed field id. */
  derivedAnswers?: Map<string, { citations: string[]; basisVersion: string }>;
  /** Work and education rows for My Experience, for the default and the transcript profile. */
  history: WorkdayHistoryOptions | null;
  /** The run already switched to the alternate profile on an earlier walk. */
  transcript: boolean;
  /** The stored transcript's id, when the candidate uploaded one. */
  transcriptDocumentId(): string | null;
  deps: WorkdayRunDeps;
  jobId: string;
  /** Account automation for this run (automatic runs only); null keeps the candidate's own sign-in. */
  account: { runtime: WorkdayAccountRuntime; mode: "create" | "sign-in" } | null;
  /** The company's pinned profile; "default" holds a step that asks for a transcript. */
  profileLock?: ApplicationProfile | null;
  /** The candidate's standing consent and attestation settings for this run. */
  standing?: StandingInputs;
};

export { WorkdaySignInRequired };

/** The job's wait events in the last 24 hours ("Automatic browser run waiting: …") that carry `mark`. */
function recentWaits(context: Pick<WorkdayRunContext, "database" | "jobId">, mark: string): number {
  const since = Date.now() - RATE_LIMIT_WINDOW_MS;
  return listApplicationEvents(context.database, context.jobId).filter((event) => {
    const detail = event.detail ?? "";
    return detail.startsWith(RATE_LIMIT_WAIT_PREFIX) && detail.includes(mark) && Date.parse(event.createdAt) >= since;
  }).length;
}

/**
 * Workday answered HTTP 429: a wait the next pass retries (SiteUnavailable, like Track 97's maintenance page), until the
 * job already waited this way RATE_LIMIT_WAITS times in the last 24 hours; then a site-safeguard stop for the candidate.
 */
function workdayRateLimitError(context: WorkdayRunContext, company: string, applicationUrl: string): SiteUnavailable | WorkdayEntryStopped {
  const waits = recentWaits(context, WORKDAY_RATE_LIMIT_MARK);
  if (waits >= RATE_LIMIT_WAITS) {
    return new WorkdayEntryStopped(`${company}'s Workday ${WORKDAY_RATE_LIMIT_MARK} on ${waits + 1} tries in a day instead of opening the application at ${applicationUrl}; the agent never works around a site's rate limit. Open the posting in your own browser to apply.`);
  }
  return new SiteUnavailable(`${company}'s Workday ${WORKDAY_RATE_LIMIT_MARK} instead of opening the application at ${applicationUrl}; the agent waits, and the next pass tries again.`);
}

/**
 * (Track 150) Workday's Create Account/Sign In form never drew because a request to its own host failed: a wait the next
 * pass retries (SiteUnavailable, no hold, so no Workday host is held as an unknown screen), until the job already waited
 * this way ACCOUNT_LOAD_WAITS times in the last 24 hours; then a stop for the candidate.
 */
function workdayAccountLoadError(context: WorkdayRunContext, company: string, applicationUrl: string): SiteUnavailable | WorkdayEntryStopped {
  const waits = recentWaits(context, WORKDAY_ACCOUNT_LOAD_MARK);
  if (waits >= ACCOUNT_LOAD_WAITS) {
    return new WorkdayEntryStopped(`${company}'s Workday ${WORKDAY_ACCOUNT_LOAD_MARK} on ${waits + 1} tries in a day at ${applicationUrl}; the agent stops retrying. Open the posting in your own browser to apply.`);
  }
  return new SiteUnavailable(`${company}'s Workday ${WORKDAY_ACCOUNT_LOAD_MARK} at ${applicationUrl}; the agent waits, and the next pass tries again.`);
}

/**
 * (Track 185) A Workday run's page load hit a passing Chromium network error (General Motors <run id>, 2026-12-05:
 * net::ERR_CERT_VERIFIER_CHANGED): a wait the next pass retries (SiteUnavailable), until the job already waited this way
 * NETWORK_WAITS times in the last 24 hours; then a stop for the candidate. Neither text carries the URL.
 */
export function workdayNetworkError(database: DatabaseSync, jobId: string, company: string, code: string): SiteUnavailable | WorkdayEntryStopped {
  const waits = recentWaits({ database, jobId }, WORKDAY_NETWORK_MARK);
  if (waits >= NETWORK_WAITS) {
    return new WorkdayEntryStopped(`${company}'s Workday ${WORKDAY_NETWORK_MARK} (${code}) on ${waits + 1} tries in a day; the agent stops retrying. Open the posting in your own browser to apply.`);
  }
  return new SiteUnavailable(`${company}'s Workday ${WORKDAY_NETWORK_MARK} (${code}); the agent waits, and the next pass tries again.`);
}

/**
 * Opens the application and walks it. `fill` stops at Review (or at the first
 * step needing the candidate); `submit` clicks Submit on Review and must only
 * be used with the candidate's recorded approval.
 */
export async function walkWorkday(
  page: WorkdayPage,
  applicationUrl: string,
  context: WorkdayRunContext,
  mode: "fill" | "submit",
  confirm?: (page: WorkdayPage) => Promise<string>
): Promise<WorkdayWalkResult> {
  const location = parseWorkdayUrl(applicationUrl);
  const company = context.posting.companyName;
  let signedIn = false;
  const signIn = async (): Promise<"flow"> => {
    signedIn = true;
    if (!context.account) {
      if (location) {
        saveBrowserSession(context.database, {
          site: workdaySiteKey(location), status: "signed_out", checkedAt: new Date().toISOString(),
          detail: `A browser run found ${company}'s Workday signed out. Open sign-in on the Workday accounts page.`
        });
      }
      throw new WorkdaySignInRequired(`${company}'s Workday asks you to sign in. Use Open sign-in on the Workday accounts page.`);
    }
    // Automatic runs with the account opt-in sign in (or create the account) themselves.
    await ensureWorkdayAccount(page, {
      database: context.database, jobId: context.jobId, applicationUrl, company, candidateEmail: context.candidate?.email,
      runtime: context.account.runtime, mode: context.account.mode
    });
    const again = await page.enterApplication();
    if (again === "rate-limited") throw workdayRateLimitError(context, company, applicationUrl);
    if (again === "account-load-failed") throw workdayAccountLoadError(context, company, applicationUrl);
    if (again !== "flow" || await page.signInRequired()) {
      throw new WorkdayAccountHeld(`Workday ${location?.host ?? "site"}: the application did not open after signing in.`);
    }
    return again;
  };
  let entered = await page.enterApplication();
  // Workday's own closed-posting page: the job is closed, not waiting for the candidate.
  if (entered === "closed") throw new PostingClosed(`${company}'s Workday says this posting no longer exists at ${applicationUrl}.`);
  // Workday's planned-maintenance page: the site is down for a while, not the posting; the next pass tries again.
  if (entered === "unavailable") throw new SiteUnavailable(`Workday showed its planned-maintenance page ("Workday is currently unavailable") instead of ${company}'s application at ${applicationUrl}; the next pass tries again.`);
  if (entered === "rate-limited") throw workdayRateLimitError(context, company, applicationUrl);
  if (entered === "account-load-failed") throw workdayAccountLoadError(context, company, applicationUrl);
  if (entered === "challenge") {
    throw new WorkdayEntryStopped(`${company}'s Workday showed a security check instead of the application at ${applicationUrl}; the agent never solves or bypasses CAPTCHAs or bot checks. Open the posting in your own browser to apply.`);
  }
  if (entered === "sign-in" || await page.signInRequired()) entered = await signIn();
  if (entered === "missing") throw new WorkdayEntryStopped(`No Workday application opened at ${applicationUrl}: Workday showed neither the application nor its closed-posting page.`);
  const walk = () => walkWorkdayApplication(page, (step, form, state) => planWorkdayStep(step, form, context, state.transcript, location?.tenant ?? null), {
    mode, confirm, history: context.history ?? undefined, transcript: context.transcript
  });
  try {
    return await walk();
  } catch (error) {
    // The account screen showed up inside the walk (a real site drew it late): sign in once, then walk again.
    if (!(error instanceof WorkdayAccountWall)) throw error;
    const held = new WorkdayAccountHeld(`Workday ${location?.host ?? "site"}: the application still shows the account screen after signing in.`);
    if (signedIn) throw held;
    await signIn();
    try {
      return await walk();
    } catch (again) {
      throw again instanceof WorkdayAccountWall ? held : again;
    }
  }
}

async function planWorkdayStep(
  step: WorkdayStep,
  form: RecognizedForm,
  context: WorkdayRunContext,
  transcript: boolean,
  employerSite: string | null
): Promise<WorkdayStepPlan> {
  const candidate = context.candidate;
  if (context.profileLock === "default" && hasTranscriptField(form.fields)) {
    throw new AutomaticRunStopped(yearHoldMessage(context.database, context.candidateId, context.posting.companyName));
  }
  const transcriptDocumentId = transcript ? context.transcriptDocumentId() : null;
  // The document is needed only on a step that asks for it (a run pinned to the transcript profile may have none).
  if (transcript && !transcriptDocumentId && hasTranscriptField(form.fields)) {
    throw new AutomaticRunStopped(`${context.posting.companyName}'s Workday application asks for your transcript. Upload it on the profile page, then start the run again.`);
  }
  const aliasHits: AliasHit[] = [];
  const plan = planAutofill(form, {
    profile: {
      email: candidate?.email, phone: candidate?.phone, portfolioUrl: candidate?.portfolioUrl,
      fullName: candidate?.fullName, linkedinUrl: candidate?.linkedinUrl, githubUrl: candidate?.githubUrl,
      legalFirstName: candidate?.legalFirstName, legalLastName: candidate?.legalLastName,
      addressLine1: candidate?.addressLine1, addressLine2: candidate?.addressLine2, addressCity: candidate?.addressCity,
      addressRegion: candidate?.addressRegion, addressPostalCode: candidate?.addressPostalCode, addressCountry: candidate?.addressCountry,
      phoneType: candidate?.phoneType, fieldOfStudy: candidate?.fieldOfStudy, gpa: candidate?.gpa
    },
    resolutions: await context.deps.resolveFields(form, transcript, employerSite, aliasHits),
    packageAnswers: context.packageAnswers,
    variantId: context.variantId,
    transcriptDocumentId,
    standing: context.standing,
    availability: reusableAvailabilityWindow(context.database),
    // The candidate's rule (2026-11-26): a question step's high-school and every-school questions.
    schools: {
      rows: ((transcript && context.history?.transcript) ? context.history.transcript : context.history?.standard)?.education ?? [],
      highSchoolPlace: highSchoolPlaceOf(candidate)
    }
  });
  let { decisions, pauses } = applyAnswers(step, form, plan.decisions, plan.pauses, context.answers, context.derivedAnswers);
  const aliased = settleAliasHits(decisions, aliasHits);
  decisions = aliased.decisions;
  logAliasHits(context.database, context.jobId, aliased.used);
  if (context.drafter) {
    ({ decisions, pauses } = await applyVoiceDrafts({ decisions, pauses }, form, {
      drafter: context.drafter, posting: context.posting, sources: draftSourcesFor(context.database, context.candidateId)
    }));
  }
  if (context.reviewer) {
    ({ decisions, pauses } = await context.reviewer({
      jobId: context.jobId, atsKind: "workday",
      posting: { companyName: context.posting.companyName, title: context.posting.title, locations: postingLocationNames(context.posting) },
      context: { ...(transcript ? { applicationChannel: "handshake_internal" as const } : {}), ...postingQuestionContext(context.posting), ...(employerSite ? { employerSite } : {}) },
      form, decisions, pauses, sourceRunId: null
    }));
  }
  decisions = context.deps.chooseResume(decisions, transcript);
  return { decisions, pauses, safeguardHalt: plan.safeguardHalt, uploadPathFor: await context.deps.uploadsFor(decisions, transcript) };
}

/**
 * Turns the candidate's answers to earlier pauses into fills for this step:
 * a pause on the field itself (Track 122: whatever the planner decided, except
 * a row removal, so a field the page would not take a saved answer into, or one
 * Workday said needs a value, is never planned from the fact again over the
 * candidate's answer), a Workday error pause on it (`workday-error::<field>`),
 * or (Track 122) an unattributed Workday error pause naming its label
 * (workdayErrorLabelAnswerKey); each answers the field whatever the planner
 * decided (except a row removal).
 */
function applyAnswers(
  step: WorkdayStep,
  form: RecognizedForm,
  decisions: FillDecision[],
  pauses: PauseRecord[],
  answers: Map<string, string>,
  derivedAnswers: Map<string, { citations: string[]; basisVersion: string }> = new Map()
): { decisions: FillDecision[]; pauses: PauseRecord[] } {
  const fields = new Map(form.fields.map((field) => [field.id, field]));
  const answered = new Map<string, string>();
  const next = decisions.map((decision): FillDecision => {
    const field = fields.get(decision.fieldId);
    if (!field) return decision;
    const removal = decision.action === "remove";
    const own = removal ? undefined : answers.get(`${step.name}::${decision.fieldId}`);
    const value = own
      ?? (removal ? undefined : answers.get(`${step.name}::workday-error::${decision.fieldId}`))
      ?? (removal ? undefined : answers.get(workdayErrorLabelAnswerKey(step.name, field.label)));
    if (value === undefined) return decision;
    // (Track 160) A derived answer on the field itself keeps its derived basis and reason, never the candidate's words.
    const derived = own !== undefined ? derivedAnswers.get(`${step.name}::${decision.fieldId}`) : undefined;
    if (derived) {
      const made = answeredPauseDecision(field, value, { kind: "derived", citations: derived.citations, basisVersion: derived.basisVersion }, { allowSet: true });
      if (made) answered.set(decision.fieldId, value);
      return made ? (made.action === "skip" ? made : { ...made, reason: derivedAnswerReason(field.label) }) : decision;
    }
    const filled = answeredPauseDecision(field, value, null);
    if (filled) answered.set(decision.fieldId, value);
    return filled ?? decision;
  });
  return {
    decisions: next,
    pauses: pauses.map((pause) => (answered.has(pause.fieldId) ? { ...pause, status: "answered" as const, answer: answered.get(pause.fieldId) ?? null } : pause))
  };
}

/** Workday's validation errors become one pause when Workday showed no error the run could name (workdayErrorPauses makes the rest). */
export function blockedPause(step: string, errors: string[]): PauseRecord {
  const question = `Workday could not save ${step}: ${errors.join(" ")}`.slice(0, 500);
  return {
    fieldId: `${step}::workday-errors`, label: `${step} (Workday errors)`, question, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null
  };
}
