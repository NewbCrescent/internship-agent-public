# A stop after a reopened possible submission could never be requeued

Found 2026-12-02 (Track 130) on MITRE (<run id>).
Its run <run id> was approved by the auto-submit policy (2026-11-25T17:48:52Z), its submit click failed ("Automatic submission failed: locator.click: Timeout …", 2026-11-25T17:49:30Z), and it was reopened on the candidate's verdict after a fresh absent receipt check (checked 2026-11-27T04:07:56Z, reopened 2026-11-27T04:07:58Z).
The next pass stopped before any run was saved (the several-page stop, 2026-11-27T04:12:49Z), and `pnpm pipeline:retry --job --verified-hold` refused that stop forever because `jobSubmitAttempt` counted the already-settled approval, receipt check, post-submit evidence, and timeline notes.
Cause: `jobSubmitAttempt` (packages/agent/src/automatic-retry.ts) treated any approval, receipt check, post-submit evidence, or submit note on the job as a possible submit, even one a later reopen had already settled as not submitted.
Fix (Track 130): `jobSubmitAttempt` ignores an attempt a later reopen settled: a cancelled run with no confirmation and no receipt other than an absent one, reopened as not submitted or on the candidate's verdict at or after its approval and before the job's next run; that run's post-submit evidence; and approval, failure, possible-submission, and reopen notes at or before the newest reopen.
A SUBMITTED event, a confirmation, a confirmed receipt, an employer outcome, and any approval or attempt after the reopen still refuse; `duplicateCloseBlocker` (packages/agent/src/stale-stop-settlement.ts) shares the rule.
Regression: the new requeue test and the four Track 130 refusals in testing-harness/agent/automatic-retry.integration.test.ts (`pnpm test:agent:retry`).
Not verified live: the requeue of job <run id> and the run that follows it.

fixture: captured 2026-12-02 (the record shape of job <run id>, read read-only from the real workspace; names in the test fictional)

## Refuted causes

- MITRE's stop is held because its earlier submit may have gone through. Evidence: the auto-submit click timed out waiting for the control (event 2026-11-25T17:49:30Z), the receipt check of 2026-11-27T04:07:56Z found no receipt, and the candidate's verdict reopened it as not submitted.
