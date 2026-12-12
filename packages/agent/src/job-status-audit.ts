import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase,
  getProfileDatabase,
  listJobStatusAuditRows,
  openProfileDatabaseReadOnly,
  resolveProfileDataDirectory,
  setJobStatus
} from "@internship-agent/db";
import {
  auditJobStatus,
  IllegalJobStatusTransitionError,
  StaleJobStatusError,
  workspaceProfileSchema,
  type JobPostingStatus,
  type JobStatusFindingKind,
  type WorkspaceProfile
} from "@internship-agent/domain";

import { acquirePipelineLock } from "./pipeline-lock";

/**
 * `pnpm jobs:status-audit` (Track 220): lists jobs whose status disagrees
 * with their latest timeline event and APPLYING jobs with no live run.
 * A dry run by default (read-only handle, no lock). --repair takes the
 * pipeline lock and restores only a pre-run status a re-saved match
 * overwrote and a job stranded in APPLYING after a failed start, through the
 * guarded status write; it never invents an outcome and never touches a job
 * with a possible submission.
 */

export const JOB_STATUS_AUDIT_USAGE = "Usage: pnpm jobs:status-audit [--profile real|demo] [--repair]";

export function matchOverwriteRepairDetail(from: JobPostingStatus, to: JobPostingStatus): string {
  return `Status restored by pnpm jobs:status-audit --repair: a re-saved match had moved it from ${to} to ${from} without an event (Track 220).`;
}

export const STRANDED_APPLYING_REPAIR_DETAIL =
  "Status restored by pnpm jobs:status-audit --repair: it was left applying after its automatic start failed, with every run cancelled and nothing submitted (Track 220).";

const FINDING_KINDS: readonly JobStatusFindingKind[] = [
  "match-overwrote",
  "stranded-applying",
  "stuck-applying",
  "possible-submission",
  "explained-by-match",
  "unexplained"
];

const SECTION_TITLES: Record<JobStatusFindingKind, string> = {
  "match-overwrote": "Restorable: a re-saved match overwrote its status",
  "stranded-applying": "Stranded in APPLYING after a failed start (every run cancelled)",
  "stuck-applying": "Stuck in APPLYING with no live run (latest event agrees; left for you)",
  "possible-submission": "Possible submission (never repaired)",
  "explained-by-match": "Explained by a later match save (status is right)",
  unexplained: "Unexplained (left for you)"
};

export type JobStatusAuditFinding = {
  job: string;
  companyName: string;
  title: string;
  status: JobPostingStatus;
  eventStatus: string | null;
  kind: JobStatusFindingKind;
  repairTo: string | null;
  outcome: "would restore" | "restored" | "left" | `skipped: ${string}`;
};

export type JobStatusAuditReport = {
  repair: boolean;
  checked: number;
  counts: Record<JobStatusFindingKind, number>;
  findings: JobStatusAuditFinding[];
  errors: string[];
};

/** Classifies every job and, with `repair`, restores the repairable ones. */
export function auditJobStatuses(database: DatabaseSync, options: { repair: boolean }): JobStatusAuditReport {
  const rows = listJobStatusAuditRows(database);
  const counts = Object.fromEntries(FINDING_KINDS.map((kind) => [kind, 0])) as Record<JobStatusFindingKind, number>;
  const report: JobStatusAuditReport = { repair: options.repair, checked: rows.length, counts, findings: [], errors: [] };

  for (const row of rows) {
    const finding = auditJobStatus(row);
    if (!finding) continue;
    counts[finding.kind] += 1;
    let outcome: JobStatusAuditFinding["outcome"] = "left";
    if (finding.repairTo !== null) {
      if (!options.repair) {
        outcome = "would restore";
      } else {
        const detail = finding.kind === "match-overwrote"
          ? matchOverwriteRepairDetail(row.status, finding.repairTo)
          : STRANDED_APPLYING_REPAIR_DETAIL;
        try {
          setJobStatus(database, row.jobId, row.status, finding.repairTo, detail, { correction: finding.kind === "match-overwrote", onConflict: "throw" });
          outcome = "restored";
        } catch (error) {
          if (error instanceof StaleJobStatusError || error instanceof IllegalJobStatusTransitionError) {
            outcome = `skipped: ${error.message}`;
          } else {
            report.errors.push(`${row.jobId.slice(0, 8)} ${row.companyName} — ${row.title}: ${error instanceof Error ? error.message : String(error)}`);
            outcome = "left";
          }
        }
      }
    }
    report.findings.push({
      job: row.jobId.slice(0, 8),
      companyName: row.companyName,
      title: row.title,
      status: row.status,
      eventStatus: row.latestEvent?.toStatus ?? null,
      kind: finding.kind,
      repairTo: finding.repairTo,
      outcome
    });
  }
  return report;
}

export type JobStatusAuditCommandDeps = {
  log?: (line: string) => void;
  openReadOnly?: (profile: WorkspaceProfile) => DatabaseSync;
  openForWrite?: (profile: WorkspaceProfile) => DatabaseSync;
  closeForWrite?: (profile: WorkspaceProfile) => void;
  dataDir?: (profile: WorkspaceProfile) => string;
  acquireLock?: (dataDir: string) => () => void;
};

function parseArgs(args: string[]): { profile: WorkspaceProfile; repair: boolean } | null {
  let profile: string | null = null;
  let repair = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--repair") {
      if (repair) return null;
      repair = true;
    } else if (arg === "--profile") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--") || profile !== null) return null;
      index += 1;
      profile = value;
    } else {
      return null;
    }
  }
  const parsed = workspaceProfileSchema.safeParse(profile ?? "real");
  return parsed.success ? { profile: parsed.data, repair } : null;
}

/** `pnpm jobs:status-audit`: a dry run by default (read-only handle, no lock); --repair takes the pipeline lock. */
export function runJobStatusAuditCommand(args: string[], deps: JobStatusAuditCommandDeps = {}): number {
  const log = deps.log ?? ((line: string) => console.log(line));
  const openReadOnly = deps.openReadOnly ?? openProfileDatabaseReadOnly;
  const openForWrite = deps.openForWrite ?? getProfileDatabase;
  const closeForWrite = deps.closeForWrite ?? closeProfileDatabase;
  const dataDir = deps.dataDir ?? resolveProfileDataDirectory;
  const acquireLock = deps.acquireLock ?? acquirePipelineLock;

  const parsed = parseArgs(args);
  if (!parsed) {
    log(JOB_STATUS_AUDIT_USAGE);
    return 1;
  }
  const { profile, repair } = parsed;

  let release: (() => void) | undefined;
  if (repair) {
    try {
      release = acquireLock(dataDir(profile));
    } catch (error) {
      log(`Not started: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }

  let database: DatabaseSync | undefined;
  try {
    try {
      database = repair ? openForWrite(profile) : openReadOnly(profile);
    } catch (error) {
      log(`The ${profile} workspace database could not be opened: ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }

    const report = auditJobStatuses(database, { repair });
    log(`Job status audit (${profile}, ${repair ? "repaired" : "dry run"}): ${report.checked} jobs checked, ${report.findings.length} findings.`);
    for (const kind of FINDING_KINDS) {
      log(`${SECTION_TITLES[kind]} (${report.counts[kind]}):`);
      for (const finding of report.findings.filter((entry) => entry.kind === kind)) {
        const target = finding.repairTo ? ` → ${finding.repairTo}` : "";
        log(`  ${finding.job}  ${finding.status} (latest event: ${finding.eventStatus ?? "none"})${target}  ${finding.companyName} — ${finding.title}  [${finding.outcome}]`);
      }
    }
    if (report.errors.length > 0) {
      log(`Errors (${report.errors.length}):`);
      for (const error of report.errors) log(`  ${error}`);
    }
    log(`JOB_STATUS_AUDIT_REPORT ${JSON.stringify({ profile, ...report })}`);
    if (!repair) log("Dry run: nothing was written. Re-run with --repair to restore the restorable and stranded jobs.");
    return 0;
  } finally {
    if (database) {
      if (repair) closeForWrite(profile);
      else if (database.isOpen) database.close();
    }
    release?.();
  }
}
