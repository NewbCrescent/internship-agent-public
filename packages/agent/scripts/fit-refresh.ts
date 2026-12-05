/**
 * (Track 173) Lists, in the pipeline pass's order, the postings that need a current AI fit, and assesses them on
 * request.
 *
 * Usage: pnpm fit:refresh --profile real|demo [--dry-run | --apply] [--held | --job <id> ...] [--limit N]
 * The default dry run opens the database read-only, never calls the model, and writes nothing. `--apply` assesses
 * the listed postings with the configured provider under the pipeline lock (it refuses while a pipeline pass runs).
 * `--held` keeps only applications in progress, a run at the submit step first; a named `--job` (a full id or a
 * prefix of at least 8 characters) ignores the 24-hour failure backoff. It prints job ids, companies, titles, and
 * scores only.
 */
import { runFitRefreshCommand } from "../src/fit-refresh";

process.exitCode = await runFitRefreshCommand(process.argv.slice(2));
