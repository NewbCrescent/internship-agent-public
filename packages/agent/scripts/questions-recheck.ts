/**
 * Re-checks every held run's open questions against the saved answers (saved
 * facts, standard answers, question memory, and recorded wordings). The
 * default dry run opens the database read-only and writes nothing; --apply
 * marks the matched questions answered under the pipeline lock. Prints counts
 * and question labels only, never an answer. (Track 124) It also refreshes the
 * saved-fact link of open questions today's rules tie to a different saved fact
 * (or none) or hold by rule, so the scoreboard files them correctly.
 *
 * Usage: pnpm questions:recheck [--profile real|demo] [--apply]
 */
import { runQuestionsRecheckCommand } from "../src/run-answer";

process.exitCode = await runQuestionsRecheckCommand(process.argv.slice(2));
