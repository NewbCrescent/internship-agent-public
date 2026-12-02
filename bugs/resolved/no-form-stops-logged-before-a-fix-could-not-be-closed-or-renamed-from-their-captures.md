# No-form stops logged before a fix could not be closed or renamed from their captures

Found 2026-12-01 in Track 121's triage of the no-form blockers (bcdb8e318e7, b6244893e6b, bd5ac093230).
ServiceNow's SmartRecruiters posting (<run id>) stopped on 2026-11-27 04:08 UTC with "No application form was reached at …"; its stop capture (2026-11-27T04-08-58-407Z-job-no-form) shows "This job has expired", which the code reads as closed since Track 70, and SmartRecruiters' postings API answered active false on 2026-12-01.
LLNL's posting (<run id>) stopped on 2026-11-27 04:11 UTC with "No application form was found … It may sit behind an Apply button"; its stop capture (2026-11-27T04-11-18-165Z-job-no-form) is SmartRecruiters' one-click application, which the code names with Track 102's one-click reason only on new runs.
Snowflake's two Ashby stops (<run id>, <run id>) show Ashby's "Job not found" page, which the code reads as closed after Track 121's Ashby fix (ashbys-job-not-found-page-was-not-read-as-a-closed-posting.md).
Cause: a job-level stop logged before a fix stays as it was logged; `pnpm pipeline:retry --job --verified-hold` can only requeue it, and it refuses ServiceNow's and LLNL's jobs because earlier cancelled runs had candidate-approved submits, and requeueing LLNL would send a browser to a SmartRecruiters page that the candidate applies to by hand.
No command could close such a stop as a closed posting, or restate it as the current code names it, from the capture already saved.
Fix (Track 121): `pnpm pipeline:settle --job <ref> --from-capture --reason "<reason>" [--dry-run]` (packages/agent/src/stale-stop-settlement.ts) reads the stop's own capture with the current pure readers and closes a closed posting (skipped as "Posting closed") or restates SmartRecruiters' one-click stop; it refuses anything that shows a submission and opens no browser (docs/technical/06-job-posting-model/455-settling-no-form-stops-from-their-captures-and-duplicate-postings.md).
Nintendo's posting (<run id>; careers.nintendo.com/?gh_jid=4417311009, stopped 2026-11-25 00:07 UTC, before stop captures) needs no settlement: Track 77's Greenhouse board lookup (`findGreenhouseEmbed`) returns board nintendo and the embed address for job 4417311009, so it is requeued with `pnpm pipeline:retry --job <run id> --verified-hold` (no submit was ever attempted).
Regressions: testing-harness/agent/stale-stop-settlement.integration.test.ts (`pnpm test:agent:settle`): Ashby's "Job not found" and SmartRecruiters' expired captures closed, the one-click capture restated, and every refusal.
Not verified live: the settlements on the real workspace are the manager's steps.

fixture: captured 2026-11-27 and 2026-11-30 (stop capture texts and addresses; names and ids fictional)

## Refuted causes

- Nintendo's posting has no application the agent can reach. Evidence: Greenhouse's embed for board nintendo job 4417311009 (job-boards.greenhouse.io/embed/job_app?for=nintendo&token=4417311009) answered 200 with the application form on 2026-12-01, and a read-only `findGreenhouseEmbed` call for the posting returned that address.
