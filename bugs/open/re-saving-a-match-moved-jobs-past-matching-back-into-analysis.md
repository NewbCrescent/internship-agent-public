# Re-saving a match moved jobs past matching back into analysis

Found 2026-12-11 (Track 220 study, the real workspace read read-only).
11 ANALYZING jobs (<run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>; all NEEDS_REVIEW verdicts) and 3 QUALIFIED jobs (<run id>, <run id>, <run id>; QUALIFIED verdicts) have READY_FOR_REVIEW as their latest timeline event, and each match was evaluated after that event.
The event chains show 42 historical READY_FOR_REVIEW to QUALIFIED status writes with no event, and job <run id>, a submitted Handshake application, was moved from SUBMITTED to QUALIFIED by the 2026-10-07 re-qualification pass, re-prepared to READY_FOR_REVIEW, and restored by hand.
Cause: `saveJobMatch` (`packages/db/src/match-repository.ts`) wrote `statusForVerdict(verdict)` to the job on every save, whatever status the job had, and logged no event, while discovery analysis, the dashboard's analyze action, and requirement relabelling re-save matches of prepared jobs.

Fix (Track 220, awaiting live confirmation).
`saveJobMatch` now moves the job by `jobStatusAfterMatch` (`packages/domain/src/job-status-machine.ts`): a job still in matching follows the verdict, a prepared job before any run moves only on a NOT_QUALIFIED verdict, and an APPLYING, submitted, or settled job never moves; the match row is always updated.
A status move goes through the guarded `transitionJobStatus` and is logged as an event.
`pnpm jobs:status-audit --repair` restores a pre-run status a re-saved match overwrote, as a logged correction, only when the job has a package, the verdict is not NOT_QUALIFIED, and nothing suggests a submission.
Regressions: `testing-harness/db/job-status-transitions-track220.test.ts` (re-saved matches on APPLYING, READY_FOR_REVIEW, and SUBMITTED jobs keep their status; each fails on the code before Track 220), `testing-harness/domain/job-status-machine-track220.test.ts`, and `testing-harness/agent/job-status-audit-track220.integration.test.ts`.
Not verified live: after merge the manager runs `pnpm jobs:status-audit --profile real` (dry run, then `--repair`), and a later re-match of a ready job must leave it ready.

fixture: modelled (the job histories in the tests are modelled on the real workspace's rows read read-only on 2026-12-11)
