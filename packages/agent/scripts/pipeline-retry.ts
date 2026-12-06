/**
 * Retries automatic runs a since-fixed bug held: each eligible run is
 * cancelled and its application goes back to ready for review, so the next
 * pipeline pass starts a fresh automatic run under the current code. Only
 * runs the pipeline started qualify, never one with an answered question or
 * a submit approval. --held also releases Workday account holds the account
 * step left as "unexpected" (no run was saved for them), so the next pass
 * signs in with the saved password or tries the account step again; other
 * account holds stay. Holds the workspace's pipeline lock; --dry-run writes
 * nothing. --start then runs one pass with no discovery in this process
 * (like pnpm pipeline:run --skip-discovery), still holding the lock; that
 * opens the visible browser, so on the PC run it under
 * xvfb-run -a env -u WAYLAND_DISPLAY pnpm pipeline:retry ... --start.
 * --reopen-unsubmitted --reason … cancels a failed submit only with evidence
 * the site did not complete it (Greenhouse's security-code email after the
 * click, a verification-code evidence capture, or post-submit evidence that
 * shows the site never took the click: Ashby's busy notice, Dover's
 * Turnstile, Ashby's reCAPTCHA image challenge with no submit sent, Lever's
 * hCaptcha, or an older capture of the intact Ashby form or of a Dover form
 * with a Turnstile marker), or a submit that was never clicked, then the job
 * is ready for review again unless a trusted receipt has been recorded; a
 * fresh absent receipt check is required (none for a never-clicked submit),
 * and the command runs it itself when the Gmail mailbox is set up (Track
 * 100). A posting is reopened only once after a CAPTCHA blocked its submit.
 * --reopen-unsubmitted also cancels a run held because the answers its
 * approval covered were no longer on the form at the submit click (nothing
 * was clicked; at most twice per posting), so the next pass fills a fresh run.
 * --reopen-unsubmitted --candidate-verdict not-submitted --reason "<the
 * candidate's words>" with named --run references replaces that site
 * evidence with the candidate's own verdict that the run was not submitted.
 * A fresh read-only receipt check of the Gmail mailbox runs first for each
 * run; a receipt found is recorded, marks the application submitted, and
 * nothing is reopened.
 * --close-unsubmitted --reason … closes a failed submit that was never
 * clicked ("No submit control was found") on a posting its evidence shows
 * closed: the run is cancelled and the job skipped as "Posting closed"; it is
 * never retried. --correct-submitted --reason … corrects a SUBMITTED record
 * that rests only on the closed-dialog relabel ("Modal dialog closed after
 * submit without errors") when the evidence shows the site never took it; it
 * writes only with --confirm (--dry-run checks), leaves the run failed and
 * held as a possible submission, and deletes no history.
 * --verified-hold --revision <n> --recheck <hex ref> --reason "<text>" names
 * one verified pre-submit repair and requeues only its manager-owned hold:
 * with --run, one run's hold; with --job, a job-level automation fault or
 * account stop (a Workday or iCIMS account step that waited) on a job with
 * no run that is not cancelled (the stop came before a run was saved) and no
 * submit ever attempted. The job stays ready for review, the
 * hold is released, and the next pass may start it under the usual checks.
 * --workday-host <host> --reason "<text>" (Track 191) releases only that Workday host's "unexpected" account hold (email, password, and account state kept) and logs the reason on each ready job waiting on that host; it touches no other host or held run, and --dry-run, --start, and the lock work as above.
 *
 * Usage: pnpm pipeline:retry [--profile real|demo] (--run <id or 8-character prefix> ... | --held) [--dry-run] [--start] [--reason "<text>"]
 *        pnpm pipeline:retry [--profile real|demo] --run <id or 8-character prefix> ... --reopen-unsubmitted --reason "<text>" [--dry-run] [--start]
 *        pnpm pipeline:retry [--profile real|demo] --run <id or 8-character prefix> ... --reopen-unsubmitted --candidate-verdict not-submitted --reason "<the candidate's words>" [--dry-run] [--start]
 *        pnpm pipeline:retry [--profile real|demo] --run <id or 8-character prefix> ... --close-unsubmitted --reason "<text>" [--dry-run]
 *        pnpm pipeline:retry [--profile real|demo] --run <id or 8-character prefix> ... --correct-submitted --reason "<text>" (--dry-run | --confirm)
 *        pnpm pipeline:retry [--profile real|demo] (--run <ref> | --job <id or 8-character prefix>) --verified-hold --revision <n> --recheck <hex ref> --reason "<text>" [--dry-run]
 *        pnpm pipeline:retry [--profile real|demo] --workday-host <host> --reason "<text>" [--dry-run] [--start]
 */
import { runRetryCommand } from "../src/automatic-retry";
import { gmailMailSessionFactory } from "../src/gmail-mailbox";
import { runPipelinePass } from "./pipeline-pass";

process.exitCode = await runRetryCommand(process.argv.slice(2), {
  startPass: (profile, log) => runPipelinePass({ profile, sourceIds: [], log, lockHeld: true }),
  mailbox: gmailMailSessionFactory()
});
