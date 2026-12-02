# Ashby's job not found page was not read as a closed posting

Found 2026-12-01 in Track 121's triage of the "No application form was found at <site>" blocker (bcdb8e318e7).
Snowflake's two Ashby postings (<run id>, <run id>; jobs.ashbyhq.com/snowflake/<id>/application) stopped on 2026-11-30 19:24 UTC with "No application form was found … It may sit behind an Apply button".
Their stop captures (2026-11-30T19-24-15-676Z-job-no-form and 2026-11-30T19-24-46-892Z-job-no-form) show Ashby's "Job not found" page ("The job you requested was not found.", "View all open positions") with no frame and no Apply-like control, and Ashby's public board API for the snowflake board (385 jobs) listed neither job on 2026-12-01.
Cause: on jobs.ashbyhq.com, `closedPostingNotice` (packages/browser/src/site-navigation.ts) knew only Ashby's "The page you requested was not found" (Track 64), Ashby's page for a posting or board it no longer serves; this is Ashby's page for a closed job on a board it still serves, which Track 64 had not seen.
Fix (Track 121): `ASHBY_NOT_FOUND` also reads "The job you requested was not found", still only on jobs.ashbyhq.com, so an automatic run on such a page is a `PostingClosed` and the pipeline skips the job as "Posting closed"; the two Snowflake stops, logged before the fix, are settled from their stop captures with `pnpm pipeline:settle --job <ref> --from-capture` (no-form-stops-logged-before-a-fix-could-not-be-closed-or-renamed-from-their-captures.md).
Regressions: the Ashby job-not-found case in testing-harness/browser-worker/ats-classification.test.ts (`pnpm test:browser-worker:fast`) and "reads Ashby's job-not-found page (captured 2026-11-30) as PostingClosed only on Ashby's own host" in testing-harness/browser-worker/run-lifecycle.integration.test.ts (`pnpm test:browser-worker:local`).
Not verified live by a browser run: the two jobs are settled from their captures, not run again.
Assumed, not verified: Ashby words the page the same way on every board (one board seen).

fixture: captured 2026-11-30 (the stop captures' text; board and ids fictional)

## Refuted causes

- Snowflake's stops were an Apply entry the agent missed. Evidence: stop captures 2026-11-30T19-24-15-676Z-job-no-form and 2026-11-30T19-24-46-892Z-job-no-form show Ashby's "Job not found" page with zero Apply-like controls, and Ashby's public board API for snowflake no longer listed either job on 2026-12-01.
