# Job status writes overwrote any status without checking it

Found 2026-12-11 (Track 220 study).
`setJobStatus` (`packages/db/src/application-repository.ts`) wrote any status from any status; its `fromStatus` argument was only written into the event, never checked against the job.
So `prepareApplication` could move a SUBMITTED job back to PREPARING, and a stop that read APPLYING and later wrote READY_FOR_REVIEW could overwrite a SUBMITTED status another connection recorded in between.
The real workspace's event chains show such silent writes, including a submitted application moved back to QUALIFIED (job <run id>, 2026-10-07).

Fix (Track 220, awaiting live confirmation).
`packages/domain/src/job-status-machine.ts` declares the allowed transitions, and every job-status write goes through `transitionJobStatus`, which checks the move, writes with compare-and-set on the status it read, and logs exactly one event.
A non-null `fromStatus` is now the expected current status: a mismatch throws `StaleJobStatusError` unless the job already has the target status (a logged self-loop), and a move the table does not allow throws `IllegalJobStatusTransitionError`, both before anything is written.
Corrections outside the table (SUBMITTED to APPLYING in `correctSubmittedRun`, and the status audit's restore) need `correction: true` and a reason.
Round 2: the run and submit paths (`setJobStatus`'s default) never throw for a concurrent status change: a SUBMITTED write always records the submission (or keeps a later outcome with a note), and other run writes apply a legal move or log a "Status left at" note; manual and dashboard actions, recorded outcomes, `saveJobMatch`, the audit, and corrections stay strict.
Regressions: `testing-harness/db/job-status-transitions-track220.test.ts` (an illegal SUBMITTED to PREPARING move, a stale expected status, and a stale write from a second connection; each fails on the code before Track 220) and the new case in `testing-harness/writer/package-persistence.integration.test.ts` (preparing a SUBMITTED posting is refused; fails on the code before Track 220).
Not verified live: the next passes on the real workspace must run with no unexpected `IllegalJobStatusTransitionError` or `StaleJobStatusError`.

fixture: modelled (synthetic postings on disposable SQLite)
