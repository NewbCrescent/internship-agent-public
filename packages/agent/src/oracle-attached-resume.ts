import type { DatabaseSync } from "node:sqlite";

import { getBaseResume } from "@internship-agent/db";
import { isOracleCandidateExperienceUrl, oracleAttachedResumeFromText, uploadFileName, type BrowserPage } from "@internship-agent/browser";
import {
  ORACLE_ATTACHED_RESUME_FIELD,
  ORACLE_CURRENT_RESUME_KEPT_REASON,
  ORACLE_OTHER_RESUME_KEPT_REASON,
  resumeOnForm,
  type ApplicationProfile,
  type FillDecision,
  type PauseRecord,
  type RecognizedForm
} from "@internship-agent/domain";

import { uploadedResumeFor } from "./base-resume-service";

/**
 * (Track 209) The resume Oracle Candidate Experience already shows attached on a returning candidate's form (a file
 * name with a "Remove Resume" button and no resume input). Read on every load of a one-page Oracle run (start,
 * continue, submit): it is kept only when its file name is the candidate's current upload; another file pauses the run
 * for the candidate, and at submit a run whose resume is no longer on the form is held. Oracle's attachments block was
 * read from captured body text only; its DOM was never captured (modelled).
 */
export type OracleAttachedResume = { name: string | null };

/** The resume Oracle shows attached on this page, or null off Oracle Candidate Experience, with none shown, or when the page text cannot be read. */
export async function readOracleAttachedResume(page: BrowserPage): Promise<OracleAttachedResume | null> {
  if (!isOracleCandidateExperienceUrl(page.url())) return null;
  try {
    return oracleAttachedResumeFromText(await page.bodyText());
  } catch {
    return null;
  }
}

export type OracleResumeSettlement = { decisions: FillDecision[]; pauses: PauseRecord[]; held: PauseRecord | null };

const isResumeUpload = (decision: FillDecision) =>
  decision.action === "upload" && (decision.basis?.kind === "variant" || decision.basis?.kind === "base_resume");

function oraclePause(label: string, question: string): PauseRecord {
  return {
    fieldId: ORACLE_ATTACHED_RESUME_FIELD,
    label,
    question: question.slice(0, 500),
    suggestedKey: null,
    suggestedScope: null,
    safeguard: false,
    sensitive: false,
    upload: true,
    status: "open",
    answer: null,
    draft: null
  };
}

/**
 * The run's decisions and pauses with Oracle's attached resume settled on this load. Pure. Records on
 * ORACLE_ATTACHED_RESUME_FIELD are derived again on every load. With a resume attached, a resume upload whose input is
 * gone and whose file name is the attached one is dropped (Oracle now shows the copy the run uploaded); when no resume
 * upload on this form remains, the attached copy is kept as the resume if its name is the current upload, and otherwise
 * kept with an open upload pause asking the candidate to remove it. With `requireResume`, a run left without its resume
 * on the form is held with an open pause.
 */
export function settleOracleAttachedResume(input: {
  attached: OracleAttachedResume | null;
  formFieldIds: ReadonlySet<string>;
  currentName: string | null;
  uploadedName: (decision: FillDecision) => string | null;
  decisions: readonly FillDecision[];
  pauses: readonly PauseRecord[];
  requireResume: boolean;
}): OracleResumeSettlement {
  let decisions = input.decisions.filter((decision) => decision.fieldId !== ORACLE_ATTACHED_RESUME_FIELD);
  const pauses = input.pauses.filter((pause) => pause.fieldId !== ORACLE_ATTACHED_RESUME_FIELD);
  let held: PauseRecord | null = null;
  const attached = input.attached;
  if (attached) {
    decisions = decisions.filter((decision) => !(isResumeUpload(decision)
      && !input.formFieldIds.has(decision.fieldId)
      && input.uploadedName(decision) === attached.name));
    const uploadOnForm = decisions.some((decision) => isResumeUpload(decision) && input.formFieldIds.has(decision.fieldId));
    if (!uploadOnForm) {
      if (attached.name !== null && attached.name === input.currentName) {
        decisions.push({
          fieldId: ORACLE_ATTACHED_RESUME_FIELD, action: "keep", value: attached.name, basis: null,
          reason: ORACLE_CURRENT_RESUME_KEPT_REASON, pause: null
        });
      } else {
        decisions.push({
          fieldId: ORACLE_ATTACHED_RESUME_FIELD, action: "keep", value: attached.name, basis: null,
          reason: ORACLE_OTHER_RESUME_KEPT_REASON, pause: null
        });
        held = oraclePause(
          "Resume Oracle attached",
          `Oracle already shows ${attached.name ? `"${attached.name}"` : "a file"} attached as your resume from an earlier application on this site, and it is not your current resume${input.currentName ? ` ("${input.currentName}")` : ""}. Remove it in the application (Remove Resume), then start the run again so your current resume is uploaded.`
        );
        pauses.push(held);
      }
    }
  }
  if (input.requireResume && !resumeOnForm(decisions) && held === null) {
    held = oraclePause(
      "Resume on the Oracle application",
      "Your resume is no longer on the Oracle application (no attached copy and no upload for it), so nothing was clicked. Start the run again."
    );
    pauses.push(held);
  }
  return { decisions, pauses, held };
}

/**
 * settleOracleAttachedResume on this page: unchanged off Oracle Candidate Experience. The current name is the file name
 * the agent uploads the profile's current resume under; an upload's name is its base resume's, while that resume is
 * still current.
 */
export async function settleOracleResumeOnLoad(
  database: DatabaseSync,
  page: BrowserPage,
  form: RecognizedForm,
  decisions: readonly FillDecision[],
  pauses: readonly PauseRecord[],
  profile: ApplicationProfile,
  options: { requireResume: boolean }
): Promise<OracleResumeSettlement> {
  if (!isOracleCandidateExperienceUrl(page.url())) return { decisions: [...decisions], pauses: [...pauses], held: null };
  const attached = await readOracleAttachedResume(page);
  const current = uploadedResumeFor(profile, database);
  return settleOracleAttachedResume({
    attached,
    formFieldIds: new Set(form.fields.map((field) => field.id)),
    currentName: current ? uploadFileName(current.originalName) : null,
    uploadedName: (decision) => {
      if (decision.basis?.kind !== "base_resume") return null;
      const resume = getBaseResume(database, decision.basis.baseResumeId);
      return resume && resume.supersededAt === null ? uploadFileName(resume.originalName) : null;
    },
    decisions,
    pauses,
    requireResume: options.requireResume
  });
}
