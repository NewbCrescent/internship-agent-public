# Closed Lever postings were reported as no application form and their failed continues could not be settled

Found 2026-12-05 UTC in Track 172, from the board's blocker be8b8d7cc50 ("lever: the answered run could not be continued: No application form was reached at <site>").
It held Halcyon Orbital jobs <run id> (run <run id>) and <run id> (run <run id>), two different Lever postings with the same title "Summer 2027 - Embedded Software Engineering Internship".
Both runs paused on two acknowledgment checkboxes and were answered at 01:18 UTC.
The continues at 01:18, 01:34 and 01:44 UTC found no form, the pass logged the failed continue at 01:44:52 and 01:45:09 UTC, and both runs stayed held as manager-owned automation faults.
Evidence: the stop captures 2026-12-05T01-18-48-363Z-afba465f-32aa-4b24-88e9-e85ca7de27a5-no-form and 2026-12-05T01-18-28-595Z-44e9f3c9-a68c-47dc-b558-b40115acd52a-no-form show Lever's 404 page at the run's own /apply address ("Sorry, we couldn't find anything here" over "The job posting you're looking for might have closed, or it has been removed. (404 error).", body class 404, no apply control).
Public reads on 2026-12-05 of the posting page and of Lever's postings API for each posting answered HTTP 404.
Cause 1: `closedPostingNotice` did not know Lever's 404 wording, so Track 168's `stopOnUnreachedForm` (and the start path's no-form branches) threw the no-form error instead of `PostingClosed`.
Cause 2: `pnpm pipeline:settle --from-capture` (`runCaptureSettlement`, Track 132) read only a capture saved within 10 minutes before the failed continue, but a run saves one capture of each stop kind (`saveStopEvidenceQuietly`), so the pass's failed continue 26 minutes after the first continue had none.
No command could close the runs: `pnpm pipeline:retry` refuses answered runs, the pass does not retry a failed continue until the run changes, and `pnpm run:answer --continue` does not close on `PostingClosed`.
Fix (Track 172): the Lever wording in `CLOSED_POSTING` (any host; the heading alone does not count), and `runCaptureSettlement` also reads the run's `no-form` capture saved at or after the run's last change.
Not duplicates: `applicationKeyOf` gives lever:halcyonorbital/d25bf640-2b2b-48d6-ab79-8a06b246caaa and lever:halcyonorbital/96e97f22-a5b2-4e95-af84-b4f765343663.
Not this bug: runs <run id> and <run id> (2026-11-30) failed on an hCaptcha after the submit click.
Regressions: the Lever lines in "names a posting page that says the job is closed" in testing-harness/browser-worker/ats-classification.test.ts (`pnpm test:browser-worker:fast`).
Regressions: "a continue that finds Lever's 404 page throws PostingClosed …" and "the pass closes the answered run whose continue finds Lever's 404 page as Posting closed …" in testing-harness/agent/continued-auto-submit.integration.test.ts (`pnpm test:agent:continued`).
Regressions: "closes the run from its capture saved since its last change when its failed continue came later than the window (Track 172)" and the refusal "the only capture predates the run's last change and the window (Track 172)" in testing-harness/agent/stale-stop-settlement.integration.test.ts (`pnpm test:agent:settle`).

fixture: captured 2026-12-05 (Lever's 404 page text from the two stop captures; board, ids, and the rest of each fixture fictional)
The live run below confirmed this fix.

Confirmed live 2026-12-05: the pass after the Track 172 merge continued Halcyon Orbital run <run id> at 15:49:43Z and run <run id> at 15:50:00Z.
Both runs are now `cancelled` with their jobs READY_FOR_REVIEW and the timeline line "Automatic browser run found the posting closed: The posting page at jobs.lever.co says "The job posting you're looking for might have closed, or it has been removed"".
The manager's later `pnpm pipeline:settle --profile real --job <run id>|<run id> --from-capture --dry-run` refused both with "it is already skipped as "Posting closed"", so the continue path closed them before the settle was needed.
The settle's widened capture window (Cause 2) is covered by tests only; no live settle has exercised it.

## Refuted causes

- Lever's /apply form loads behind another address or after a hydration delay the reopen did not wait for. Evidence: both stop captures are at the run's own /apply address with `<body class="404">`, Lever's 404 text, no apply control and no visible frame; jobs.lever.co/Halcyon Orbital/d25bf640-2b2b-48d6-ab79-8a06b246caaa and api.lever.co/v0/postings/Halcyon Orbital/96e97f22-a5b2-4e95-af84-b4f765343663 answered HTTP 404 on 2026-12-05.
- The two jobs are one Lever posting listed twice (Track 167 duplicates). Evidence: their `applicationKeyOf` keys differ (the two posting ids above).
- Track 168's unreached-form check was skipped on Lever. Evidence: the stop capture kind is no-form with the no-form reason (stopOnUnreachedForm's or the Track 132 guard's error), so the closed-notice read ran and `closedPostingNotice` returned null on Lever's text (the new ats-classification case returns null on the old regex).
