/**
 * Settles one job-level stop logged before a fix, from evidence already saved
 * (Track 121). --from-capture reads the stop's own capture with the current
 * code's pure readers: a posting page the code now reads as closed (Ashby's
 * "Job not found", SmartRecruiters' "This job has expired"...) is closed and
 * skipped as "Posting closed", and SmartRecruiters' one-click application
 * page is restated with the stop the current code gives it. --duplicate-of
 * closes a posting listed at a second address as a duplicate of the record
 * that applies to the same application, skipped as "Duplicate posting". Each
 * refuses anything that may have been submitted.
 *
 * Usage: pnpm pipeline:settle [--profile real|demo] --job <id or 8-character prefix>
 *   (--from-capture | --duplicate-of <id or 8-character prefix>) --reason "<text>" [--dry-run]
 *
 * Holds the workspace's pipeline lock; --dry-run only reads and takes no lock.
 * Opens no browser and reads no network.
 */
import { runSettleCommand } from "../src/stale-stop-settlement";

process.exitCode = await runSettleCommand(process.argv.slice(2));
