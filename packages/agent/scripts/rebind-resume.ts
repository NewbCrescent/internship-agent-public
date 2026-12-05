/**
 * (Track 170) Swaps the candidate's newer uploaded resume into held runs (paused for input or awaiting approval)
 * that still name an upload replaced on the same channel.
 *
 * Usage: pnpm pipeline:rebind-resume --profile real|demo [--dry-run | --apply]
 * The default dry run opens the database read-only and writes nothing. `--apply` swaps each channel's current
 * upload in under the pipeline lock (it refuses while a pipeline pass runs) and withdraws any submit approval
 * that covered the old file. It prints run ids, labels, short hashes, and counts only.
 */
import { runRebindResumeCommand } from "../src/rebind-resume";

process.exitCode = await runRebindResumeCommand(process.argv.slice(2));
