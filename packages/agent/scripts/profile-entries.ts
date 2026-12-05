/**
 * (Track 169) Lists the candidate's resume entries, or sets an experience
 * entry's role as a new approved revision without the dashboard. The save goes
 * through the Resume page's service (editResumeEntry) under the pipeline lock;
 * everything else on the entry, including whether it prints on the resume and
 * whether it is in the application work history, stays as saved.
 *
 * Usage: pnpm profile:entries --profile real|demo [--list | --entry <id or 8+ character prefix> --role "<role>" [--dry-run]]
 * Without --entry (or with --list) it lists the active entries.
 */
import { runProfileEntries } from "../src/profile-entries";

process.exitCode = await runProfileEntries(process.argv.slice(2));
