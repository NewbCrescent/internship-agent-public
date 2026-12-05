/**
 * (Track 160) Span answering over every held run's open questions: each question
 * that follows from the candidate's saved information gets a derived answer
 * (an offered option or a saved value copied verbatim, cited, value-checked,
 * and agreed by an independent verifier); the rest stay with the candidate.
 * The default dry run makes the model calls, takes no lock, and writes only the
 * cost rows; --apply writes the reviewed questions under the pipeline lock;
 * --report reads the saved decision records (no model call). Prints labels,
 * ids, keys, and counts only, never an answer.
 *
 * Usage: pnpm questions:span [--profile real|demo] [--apply] [--limit <n>] [--run <id or 8-char prefix>] [--concurrency <1-8>]
 *        pnpm questions:span [--profile real|demo] --report
 */
import { runQuestionsSpanCommand } from "../src/span-recheck";

process.exitCode = await runQuestionsSpanCommand(process.argv.slice(2));
