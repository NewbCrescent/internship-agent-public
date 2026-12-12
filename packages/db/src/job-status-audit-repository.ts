import type { DatabaseSync } from "node:sqlite";

import type { JobPostingStatus, JobStatusAuditInput, MatchVerdict } from "@internship-agent/domain";

/** One job as `pnpm jobs:status-audit` classifies it (Track 220). */
export type JobStatusAuditRow = JobStatusAuditInput & { jobId: string; companyName: string; title: string };

type AuditQueryRow = {
  id: string;
  company_name: string;
  title: string;
  status: JobPostingStatus;
  event_status: JobPostingStatus | null;
  event_at: string | null;
  verdict: MatchVerdict | null;
  evaluated_at: string | null;
  run_statuses: string | null;
  active_holds: number;
  ever_submitted: number;
  has_package: number;
};

/** Read-only: every job with its latest event, match, run statuses, active holds, and submission and package evidence. */
export function listJobStatusAuditRows(database: DatabaseSync): JobStatusAuditRow[] {
  const rows = database.prepare(`
    WITH latest AS (
      SELECT job_id, to_status, created_at,
        ROW_NUMBER() OVER (PARTITION BY job_id ORDER BY created_at DESC, rowid DESC) AS rn
      FROM application_events)
    SELECT j.id, j.company_name, j.title, j.status, l.to_status AS event_status, l.created_at AS event_at,
      m.verdict, m.evaluated_at,
      (SELECT GROUP_CONCAT(b.status) FROM browser_runs b WHERE b.job_id = j.id) AS run_statuses,
      (SELECT COUNT(*) FROM application_holds h WHERE h.job_id = j.id AND h.active = 1) AS active_holds,
      EXISTS (SELECT 1 FROM application_events e WHERE e.job_id = j.id AND e.to_status = 'SUBMITTED') AS ever_submitted,
      EXISTS (SELECT 1 FROM application_packages p WHERE p.job_id = j.id) AS has_package
    FROM jobs j
    LEFT JOIN latest l ON l.job_id = j.id AND l.rn = 1
    LEFT JOIN job_matches m ON m.job_id = j.id
    ORDER BY j.company_name, j.title, j.id
  `).all() as AuditQueryRow[];
  return rows.map((row) => ({
    jobId: row.id,
    companyName: row.company_name,
    title: row.title,
    status: row.status,
    latestEvent: row.event_status !== null && row.event_at !== null
      ? { toStatus: row.event_status, createdAt: row.event_at }
      : null,
    match: row.verdict !== null && row.evaluated_at !== null
      ? { verdict: row.verdict, evaluatedAt: row.evaluated_at }
      : null,
    runStatuses: row.run_statuses ? row.run_statuses.split(",") : [],
    activeHolds: Number(row.active_holds),
    everSubmitted: Number(row.ever_submitted) === 1,
    hasPackage: Number(row.has_package) === 1
  }));
}
