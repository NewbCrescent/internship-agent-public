/**
 * Lists jobs whose status disagrees with their latest timeline event and APPLYING jobs with no live run (Track 220).
 * Dry run by default (read-only database, no lock); --repair takes the pipeline lock and restores only a pre-run status
 * a re-saved match overwrote and a job stranded in APPLYING after a failed start, never a job with a possible submission.
 * No network, no model.
 * Usage: pnpm jobs:status-audit [--profile real|demo] [--repair]
 */
import { runJobStatusAuditCommand } from "../src/job-status-audit";

process.exitCode = runJobStatusAuditCommand(process.argv.slice(2));
