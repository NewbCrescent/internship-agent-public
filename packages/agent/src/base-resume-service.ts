import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
  getBaseResume,
  getCandidateDocument,
  getCurrentBaseResume,
  getCurrentCandidateDocument,
  getDatabase,
  getJobPosting,
  listCurrentBaseResumes,
  listCurrentCandidateDocuments,
  LOCAL_CANDIDATE_ID,
  logApplicationEvent,
  saveBaseResume,
  saveCandidateDocument,
  updateBrowserRun
} from "@internship-agent/db";
import {
  baseResumeFilePath,
  baseResumeUploadPath,
  candidateDocumentFilePath,
  isPdfBytes,
  resolveDataDir
} from "@internship-agent/browser";
import {
  BASE_RESUME_MAX_BYTES,
  baseResumeChannelForProfile,
  baseResumeChannelSchema,
  candidateDocumentKindSchema,
  resumeSourceSetting,
  type ApplicationProfile,
  type BaseResume,
  type BaseResumeChannel,
  type BrowserRun,
  type CandidateDocument,
  type CandidateDocumentKind,
  type FillDecision
} from "@internship-agent/domain";

export type StoreBaseResumeInput = {
  channel: BaseResumeChannel;
  label: string;
  originalName: string;
  bytes: Uint8Array;
};

/**
 * Stores a candidate-supplied PDF in the profile's local data directory and
 * records its checksum. The file is copied byte for byte; nothing is parsed
 * or rewritten, and nothing about its contents becomes a candidate fact.
 */
export function storeBaseResume(
  input: StoreBaseResumeInput,
  options: { database?: DatabaseSync; dataDir?: string; candidateId?: string } = {}
): BaseResume {
  const database = options.database ?? getDatabase();
  const dataDir = resolveDataDir(options.dataDir);
  const channel = baseResumeChannelSchema.parse(input.channel);
  assertStorablePdf(input.bytes, "Base resumes");

  const id = randomUUID();
  const fileName = `${id}.pdf`;
  writePrivateFile(baseResumeFilePath(dataDir, fileName), input.bytes);

  return saveBaseResume(database, {
    id,
    candidateId: options.candidateId ?? LOCAL_CANDIDATE_ID,
    channel,
    label: input.label.trim() || (channel === "handshake_internal" ? "Handshake resume" : "Default resume"),
    fileName,
    originalName: input.originalName.trim().slice(0, 255) || fileName,
    sha256: sha256(input.bytes),
    byteSize: input.bytes.length,
    createdAt: new Date().toISOString(),
    supersededAt: null
  });
}

/**
 * Stores another candidate-supplied PDF (the transcript) byte for byte with
 * its checksum. Nothing is read out of it.
 */
export function storeCandidateDocument(
  input: { kind: CandidateDocumentKind; label: string; originalName: string; bytes: Uint8Array },
  options: { database?: DatabaseSync; dataDir?: string; candidateId?: string } = {}
): CandidateDocument {
  const database = options.database ?? getDatabase();
  const dataDir = resolveDataDir(options.dataDir);
  const kind = candidateDocumentKindSchema.parse(input.kind);
  assertStorablePdf(input.bytes, "Transcripts");

  const id = randomUUID();
  const fileName = `${id}.pdf`;
  writePrivateFile(candidateDocumentFilePath(dataDir, fileName), input.bytes);
  return saveCandidateDocument(database, {
    id,
    candidateId: options.candidateId ?? LOCAL_CANDIDATE_ID,
    kind,
    label: input.label.trim() || "Transcript",
    fileName,
    originalName: input.originalName.trim().slice(0, 255) || fileName,
    sha256: sha256(input.bytes),
    byteSize: input.bytes.length,
    createdAt: new Date().toISOString(),
    supersededAt: null
  });
}

export function listCandidateDocuments(database: DatabaseSync = getDatabase(), candidateId = LOCAL_CANDIDATE_ID): CandidateDocument[] {
  return listCurrentCandidateDocuments(database, candidateId);
}

export function currentCandidateDocument(
  kind: CandidateDocumentKind,
  database: DatabaseSync = getDatabase(),
  candidateId = LOCAL_CANDIDATE_ID
): CandidateDocument | null {
  return getCurrentCandidateDocument(database, candidateId, kind);
}

/** Resolves a recorded document to its file and proves the bytes still match. */
export function verifiedCandidateDocumentPath(database: DatabaseSync, dataDir: string, documentId: string): string {
  const document = getCandidateDocument(database, documentId);
  if (!document) throw new Error("The recorded document no longer exists.");
  return verifiedFile(candidateDocumentFilePath(dataDir, document.fileName), document.label, document.sha256);
}

export function listBaseResumes(database: DatabaseSync = getDatabase(), candidateId = LOCAL_CANDIDATE_ID): BaseResume[] {
  return listCurrentBaseResumes(database, candidateId);
}

export function currentBaseResume(
  channel: BaseResumeChannel,
  database: DatabaseSync = getDatabase(),
  candidateId = LOCAL_CANDIDATE_ID
): BaseResume | null {
  return getCurrentBaseResume(database, candidateId, channel);
}

/**
 * Resolves a recorded base resume to its file and proves the bytes still
 * match the recorded checksum. A missing or changed file stops the run
 * rather than uploading something the candidate did not provide.
 */
export function verifiedBaseResumePath(database: DatabaseSync, dataDir: string, baseResumeId: string): string {
  const resume = getBaseResume(database, baseResumeId);
  if (!resume) throw new Error("The recorded base resume no longer exists.");
  return verifiedFile(baseResumeFilePath(dataDir, resume.fileName), resume.label, resume.sha256);
}

/**
 * The candidate's current uploaded resume for an application profile
 * (`default`, or `handshake_internal` for the 2029 profile), or null when
 * none is stored or INTERNSHIP_AGENT_RESUME_SOURCE=generated opts out.
 */
export function uploadedResumeFor(
  profile: ApplicationProfile,
  database: DatabaseSync = getDatabase(),
  candidateId = LOCAL_CANDIDATE_ID,
  env: Record<string, string | undefined> = process.env
): BaseResume | null {
  if (resumeSourceSetting(env) === "generated") return null;
  return getCurrentBaseResume(database, candidateId, baseResumeChannelForProfile(profile));
}

/** (Track 170) The timeline note of a held run whose replaced upload was swapped for its channel's current one. */
export const BASE_RESUME_REBOUND_EVENT = "Resume swapped for your newer upload: ";

const REBINDABLE_STATUSES: ReadonlySet<BrowserRun["status"]> = new Set(["paused-needs-input", "awaiting-approval"]);

export type BaseResumeSwap = { from: BaseResume; to: BaseResume };

export type BaseResumeRebindPlan =
  | { kind: "current" }
  | { kind: "rebind"; swaps: BaseResumeSwap[]; withdrawsApproval: boolean }
  | { kind: "kept"; reason: string; fileProblem: boolean };

/** The decision reason of an uploaded-resume upload (moved here from browser-orchestrator.ts, text unchanged). */
export function uploadedResumeReason(resume: BaseResume, profile: ApplicationProfile): string {
  return `Uploads your uploaded ${profile === "transcript" ? "2029 " : ""}resume "${resume.label}" byte for byte (PDF, checksum-verified).`;
}

function recordedBaseResumeIds(run: BrowserRun): string[] {
  const ids = new Set<string>();
  for (const decision of run.decisions) {
    if (decision.basis?.kind === "base_resume") ids.add(decision.basis.baseResumeId);
  }
  if (run.baseResumeId) ids.add(run.baseResumeId);
  return [...ids];
}

/**
 * (Track 170) What a held run's replaced uploads would become: nothing to do, a swap to each replaced upload's own
 * channel's current upload (checksum re-verified), or the stop kept with its reason. Reads only.
 */
export function planBaseResumeRebind(
  database: DatabaseSync,
  run: BrowserRun,
  options: { dataDir?: string; env?: Record<string, string | undefined> } = {}
): BaseResumeRebindPlan {
  const replaced: BaseResume[] = [];
  for (const id of recordedBaseResumeIds(run)) {
    const resume = getBaseResume(database, id);
    if (resume?.supersededAt) replaced.push(resume);
  }
  if (replaced.length === 0) return { kind: "current" };
  if (!REBINDABLE_STATUSES.has(run.status)) {
    return { kind: "kept", reason: `the run is ${run.status}; only a held run that was never submitted takes the newer upload.`, fileProblem: false };
  }
  if (resumeSourceSetting(options.env ?? process.env) === "generated") {
    return { kind: "kept", reason: "INTERNSHIP_AGENT_RESUME_SOURCE=generated is set, so no uploaded resume is swapped in.", fileProblem: false };
  }
  const dataDir = resolveDataDir(options.dataDir);
  const swaps: BaseResumeSwap[] = [];
  for (const from of replaced) {
    const profileChannel = run.applicationProfile ? baseResumeChannelForProfile(run.applicationProfile) : null;
    if (profileChannel && profileChannel !== from.channel) {
      return { kind: "kept", reason: `"${from.label}" is a ${from.channel} upload, but the run uses the ${profileChannel} profile.`, fileProblem: false };
    }
    const to = getCurrentBaseResume(database, from.candidateId, from.channel);
    if (!to) return { kind: "kept", reason: `no current ${from.channel} upload replaces "${from.label}".`, fileProblem: false };
    try {
      verifiedBytes(baseResumeFilePath(dataDir, to.fileName), to.label, to.sha256);
    } catch (error) {
      return { kind: "kept", reason: error instanceof Error ? error.message : String(error), fileProblem: true };
    }
    swaps.push({ from, to });
  }
  return { kind: "rebind", swaps, withdrawsApproval: run.submissionApprovedAt !== null };
}

/**
 * (Track 170) Swaps each replaced upload a held run names for its own channel's current upload (decisions and
 * base_resume_id), keeps every pause and answer, withdraws a submit approval that covered the old file, and logs
 * one timeline event with labels and short hashes only (never original file names). A current upload that is
 * missing or changed on disk throws its checksum message; every other kept stop returns the run unchanged so the
 * caller's existing behavior (stageBaseResumeForUpload's stop on one-page runs) applies.
 */
export function rebindSupersededBaseResume(
  database: DatabaseSync,
  run: BrowserRun,
  options: { dataDir?: string; env?: Record<string, string | undefined> } = {}
): { run: BrowserRun; swaps: BaseResumeSwap[]; withdrewApproval: boolean } {
  const plan = planBaseResumeRebind(database, run, options);
  if (plan.kind === "kept" && plan.fileProblem) throw new Error(plan.reason);
  if (plan.kind !== "rebind") return { run, swaps: [], withdrewApproval: false };
  const next = new Map(plan.swaps.map((swap) => [swap.from.id, swap.to]));
  const decisions = run.decisions.map((decision): FillDecision => {
    if (decision.basis?.kind !== "base_resume") return decision;
    const to = next.get(decision.basis.baseResumeId);
    return to
      ? { ...decision, basis: { kind: "base_resume", baseResumeId: to.id }, reason: uploadedResumeReason(to, to.channel === "handshake_internal" ? "transcript" : "default") }
      : decision;
  });
  const baseResumeId = run.baseResumeId ? next.get(run.baseResumeId)?.id ?? run.baseResumeId : null;
  const updated = updateBrowserRun(database, run.id, {
    decisions, baseResumeId, ...(plan.withdrawsApproval ? { submissionApprovedAt: null } : {})
  });
  const status = getJobPosting(database, run.jobId)?.status ?? "APPLYING";
  logApplicationEvent(database, { jobId: run.jobId, fromStatus: status, toStatus: status, detail: rebindEventDetail(plan.swaps, plan.withdrawsApproval) });
  return { run: updated, swaps: plan.swaps, withdrewApproval: plan.withdrawsApproval };
}

const shortSha = (sha: string) => sha.slice(0, 8);

/** The rebind event's text: labels and the first eight SHA-256 characters only. */
export function rebindEventDetail(swaps: BaseResumeSwap[], withdrewApproval: boolean): string {
  const parts = swaps.map(({ from, to }) =>
    `"${from.label}" (sha256 ${shortSha(from.sha256)}) was replaced by your newer ${from.channel} upload "${to.label}" (sha256 ${shortSha(to.sha256)}), which this run now sends`);
  const approval = withdrewApproval ? " The submit approval covered the old file, so it was withdrawn; the run waits for a new approval." : "";
  return (BASE_RESUME_REBOUND_EVENT + parts.join("; ") + "." + approval + " Your answers on this run are kept.").slice(0, 1_000);
}

/** What submitBrowserRun says when the swap withdrew the candidate's approval. */
export function resumeReplacedApprovalMessage(swaps: BaseResumeSwap[]): string {
  const named = swaps.map(({ from, to }) => `"${from.label}" was replaced by your newer upload "${to.label}"`).join("; ");
  return `${named} after this run was approved. The approval covered the old file, so it was withdrawn; review the run and approve it again. Nothing was submitted.`;
}

/**
 * Copies a recorded base resume, byte for byte and under the candidate's own
 * file name, to the job's upload folder and returns that path. The resume
 * must still be its channel's current upload and match its checksum; a
 * replaced (and not rebound, see rebindSupersededBaseResume), missing, or
 * changed file stops the run.
 */
export function stageBaseResumeForUpload(database: DatabaseSync, dataDir: string, jobId: string, baseResumeId: string): string {
  const resume = getBaseResume(database, baseResumeId);
  if (!resume) throw new Error("The recorded base resume no longer exists.");
  if (resume.supersededAt) {
    throw new Error(
      `"${resume.label}" was replaced by a newer upload after this run was planned. Cancel this run and start a new one so it sends the current file.`
    );
  }
  const bytes = verifiedBytes(baseResumeFilePath(dataDir, resume.fileName), resume.label, resume.sha256);
  const path = baseResumeUploadPath(dataDir, jobId, resume.id, resume.originalName);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
    chmodSync(path, 0o600);
  } finally {
    rmSync(temporary, { force: true });
  }
  return verifiedFile(path, resume.label, resume.sha256);
}

function verifiedFile(path: string, label: string, expectedSha256: string): string {
  verifiedBytes(path, label, expectedSha256);
  return path;
}

function verifiedBytes(path: string, label: string, expectedSha256: string): Buffer {
  if (!existsSync(path)) {
    throw new Error(`"${label}" is missing from this profile's data directory; upload it again.`);
  }
  const bytes = readFileSync(path);
  if (sha256(bytes) !== expectedSha256) {
    throw new Error(`"${label}" changed on disk since it was uploaded; upload it again.`);
  }
  return bytes;
}

export function assertStorablePdf(bytes: Uint8Array, what: string): void {
  if (bytes.length === 0) throw new Error("The file is empty.");
  if (bytes.length > BASE_RESUME_MAX_BYTES) {
    throw new Error(`Files are limited to ${Math.floor(BASE_RESUME_MAX_BYTES / 1024 / 1024)} MB.`);
  }
  if (!isPdfBytes(bytes)) throw new Error(`${what} must be PDF files.`);
}

function writePrivateFile(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
