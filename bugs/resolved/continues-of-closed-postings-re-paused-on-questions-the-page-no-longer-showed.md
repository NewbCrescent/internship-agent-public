# Continues of closed postings re-paused on questions the page no longer showed

Found 2026-12-05 UTC (Track 168, from the board's blocker b2c536ef61b, "greenhouse: all questions answered; the run waits to be continued"; EQT Corporation <run id> and ParetoHealth <run id>).
Run ids are the held runs' first eight characters; no saved value, chosen option, or per-run outcome that implies one is recorded here.

What happened:
The stop re-check (`pnpm questions:recheck --apply`) settled each run's last open question, "Are you a veteran or active member of the United States Armed Forces?", from the candidate's explicitly saved voluntary self-identification answer at 01:15, 03:40, and 05:52Z.
Each continue (01:32, 04:10, and 05:59Z, by the pass and by `pnpm run:answer --continue`) paused the run again on the same question, so the board kept both runs held and the re-check settled them again on every pass.

Cause:
No decision saved by the 05:59 continues carries a field identity, which `withFieldIdentities` adds to every decision whose field is on the reopened form, so none of the run's fields was on the page.
The run traces show the job URL loading Greenhouse's job board with only its filter inputs and the text "The job you are looking for is no longer open.": both postings are closed.
In `continueBrowserRun`'s generic path (`packages/agent/src/browser-orchestrator.ts`), a sensitive stop the re-check answered with no answer opens again when today's plan does not settle it (Track 91), and its field was gone, so one question stayed open.
The Track 132 guard that reads the closed-posting notice runs only when nothing is filled and nothing is left to ask, so a question that stayed open hid the closed posting, and the run was saved paused again.
The cause is shared by every kind of stop that stays open on such a page (a settled sensitive stop that opens again, or a question that was never answered), not by the self-identification basis.

Fix (Track 168): a continue whose reopened page shows none of the run's fields reads the closed-posting notice before anything is planned (`stopOnUnreachedForm`), throwing PostingClosed when the page says the posting closed and the no-form error with its stop capture otherwise; nothing is saved for the run, and the pass closes it as "Posting closed".
Decisions that name no page field (Handshake's attached resume, a challenge, a changed form, a security code, the submit button) do not count, so a Handshake Quick apply continue is unchanged.
The Track 132 guard uses the same helper.
Regressions: "a continue whose reopened page shows none of the run's fields (Track 168, fictional answers)" in `testing-harness/agent/continued-auto-submit.integration.test.ts` (`pnpm test:agent:continued`): the closed-page continue and pass for a settled self-identification stop, the same continue for a still-open question, and the settled military service question chosen on the open form.

fixture: modelled (closed-page text from the 2026-12-05 run traces; the board's controls, ids, and options fictional; fictional saved answer)
The live run below confirmed this modelled fix.

Confirmed live 2026-12-05: the pipeline pass after the Track 168 and Track 170 merges continued EQT run <run id> at 15:49:23Z and ParetoHealth run <run id> at 15:49:26Z.
Both runs are now `cancelled` and their jobs READY_FOR_REVIEW, with the timeline line "Automatic browser run found the posting closed: The posting page at job-boards.greenhouse.io says …" (the closed-posting notice).
Neither run re-paused on the settled self-identification question.

## Refuted causes
- Continue refused the self-identification basis (sensitiveStopSettlement rejecting the military service key, or the planner's sensitive rule running before answered pauses were applied). Evidence: no decision saved by the 05:59 continues of <run id> and <run id> carries a field identity, which withFieldIdentities adds to every decision whose field is on the reopened form, so the field was never on the page and the settlement was never evaluated; the Track 168 open-form test and the Track 91 test in testing-harness/agent/continued-auto-submit.integration.test.ts choose the saved option on continue.
- A field id or label mismatch between the pause and the refilled page. Evidence: the run traces trace-854bcb32-…-2026-12-05T05-59-30-429Z.zip and trace-dd4a816b-…-2026-12-05T05-59-38-381Z.zip show the page saying "The job you are looking for is no longer open." with only the job board's filter inputs (two and three), no question of the form under any id.
- The answer was kept "for this application only" and not carried to continue. Evidence: "demographic, answered for this application only" is the fixed run:questions line for every sensitive pause (questionLine in packages/agent/src/run-answer.ts), and the re-check's record (answered, no answer, sensitive) is the Track 91 record continue plans from.
