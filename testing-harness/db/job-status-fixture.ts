import type { DatabaseSync } from "node:sqlite";

import { logApplicationEvent, type ApplicationEvent } from "@internship-agent/db";
import type { JobPostingStatus } from "@internship-agent/domain";

/**
 * Test fixtures only (Track 220): puts a job straight into a status the
 * transition table does not reach in one step, logging the event setJobStatus
 * logged before.
 */
export function setFixtureJobStatus(
  database: DatabaseSync,
  jobId: string,
  status: JobPostingStatus,
  detail?: string
): ApplicationEvent {
  const row = database.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId) as
    { status: JobPostingStatus } | undefined;
  if (!row) throw new Error("The posting is unknown.");
  database.prepare("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), jobId);
  return logApplicationEvent(database, { jobId, fromStatus: row.status, toStatus: status, detail });
}
