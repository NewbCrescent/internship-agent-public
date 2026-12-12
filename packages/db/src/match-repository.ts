import type { DatabaseSync } from "node:sqlite";

import { transitionJobStatus } from "./application-repository";
import {
  eligibilityFindingSchema,
  fitReasonSchema,
  jobMatchReportSchema,
  jobStatusAfterMatch,
  matchStatusForVerdict,
  matchVerdictSchema,
  type EligibilityFinding,
  type FitReason,
  type JobMatchReport,
  type JobPostingStatus,
  type MatchVerdict
} from "@internship-agent/domain";

type MatchRow = {
  job_id: string;
  verdict: MatchVerdict;
  eligible: number;
  fit_score: number;
  findings_json: string;
  reasons_json: string;
  evaluated_at: string;
  scoring_version: number;
};

/** The job status a saved verdict moves its posting to: QUALIFIED, NOT_QUALIFIED, or ANALYZING for NEEDS_REVIEW. */
export function statusForVerdict(verdict: MatchVerdict): JobPostingStatus {
  return matchStatusForVerdict(verdict);
}

/**
 * Match reports are replaced on every evaluation. In the same transaction the
 * job's status follows `jobStatusAfterMatch` (Track 220): a job still in
 * matching moves to QUALIFIED, NOT_QUALIFIED, or ANALYZING (NEEDS_REVIEW
 * pauses the workflow instead of deciding it); a prepared job before any run
 * leaves the ready queue only on a NOT_QUALIFIED verdict; a job in a browser
 * run, submitted, or settled never moves. A status move goes through
 * `transitionJobStatus` and is logged as an event (`options.detail`, or no
 * detail); `options.detail` with no move logs a same-status event.
 */
export function saveJobMatch(
  database: DatabaseSync,
  report: JobMatchReport,
  options: { detail?: string } = {}
): JobMatchReport {
  const parsed = jobMatchReportSchema.parse(report);

  database.exec("BEGIN IMMEDIATE;");
  try {
    database.prepare(`
      INSERT INTO job_matches (
        job_id, verdict, eligible, fit_score,
        findings_json, reasons_json, evaluated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(job_id) DO UPDATE SET
        verdict = excluded.verdict,
        eligible = excluded.eligible,
        fit_score = excluded.fit_score,
        findings_json = excluded.findings_json,
        reasons_json = excluded.reasons_json,
        evaluated_at = excluded.evaluated_at
    `).run(
      parsed.jobId,
      parsed.verdict,
      parsed.eligible ? 1 : 0,
      parsed.fitScore,
      JSON.stringify(parsed.findings),
      JSON.stringify(parsed.reasons),
      parsed.evaluatedAt
    );
    database.prepare("UPDATE job_matches SET scoring_version = ? WHERE job_id = ?").run(parsed.scoringVersion, parsed.jobId);
    const row = database.prepare("SELECT status FROM jobs WHERE id = ?").get(parsed.jobId) as
      { status: JobPostingStatus } | undefined;
    if (!row) throw new Error("The posting is unknown.");
    const next = jobStatusAfterMatch(row.status, parsed.verdict);
    if (next !== row.status || options.detail) {
      transitionJobStatus(database, {
        jobId: parsed.jobId,
        to: next,
        expected: row.status,
        detail: options.detail ?? null,
        at: parsed.evaluatedAt
      });
    } else {
      database.prepare("UPDATE jobs SET updated_at = ? WHERE id = ?").run(parsed.evaluatedAt, parsed.jobId);
    }
    database.exec("COMMIT;");
  } catch (error) {
    database.exec("ROLLBACK;");
    throw error;
  }
  return parsed;
}

export function getJobMatch(database: DatabaseSync, jobId: string): JobMatchReport | null {
  const row = database.prepare("SELECT * FROM job_matches WHERE job_id = ?")
    .get(jobId) as MatchRow | undefined;
  if (!row) return null;
  return jobMatchReportSchema.parse({
    jobId: row.job_id,
    verdict: matchVerdictSchema.parse(row.verdict),
    eligible: row.eligible === 1,
    fitScore: row.fit_score,
    findings: (JSON.parse(row.findings_json) as unknown[]).map((finding) =>
      eligibilityFindingSchema.parse(finding)
    ),
    reasons: (JSON.parse(row.reasons_json) as unknown[]).map((reason) =>
      fitReasonSchema.parse(reason)
    ),
    evaluatedAt: row.evaluated_at,
    scoringVersion: row.scoring_version
  });
}

export function listJobMatches(database: DatabaseSync): JobMatchReport[] {
  const rows = database.prepare("SELECT * FROM job_matches ORDER BY fit_score DESC")
    .all() as MatchRow[];
  return rows.map((row) =>
    getJobMatch(database, row.job_id)
  ).filter((report): report is JobMatchReport => report !== null);
}

export type { EligibilityFinding, FitReason, JobMatchReport, MatchVerdict };


/** Replace only fit measurements; never change eligibility, approvals, or browser state. */
export function replaceJobFit(database: DatabaseSync, report: JobMatchReport) {
  const parsed = jobMatchReportSchema.parse(report);
  database.prepare("UPDATE job_matches SET fit_score = ?, reasons_json = ?, scoring_version = ? WHERE job_id = ?")
    .run(parsed.fitScore, JSON.stringify(parsed.reasons), parsed.scoringVersion, parsed.jobId);
}
