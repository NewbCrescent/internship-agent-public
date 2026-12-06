# Runs the auto-submit sweep would not take were left at the submit step without a held reason

Observed in the 2026-12-05 18:04–18:24Z pass: Littelfuse (job `<run id>`, run `<run id>`, Workday), Bound (job `<run id>`, run `<run id>`, unconfirmed site suggested as Rippling) and Worthington Enterprises (job `<run id>`, run `<run id>`, Oracle Cloud HCM) were `awaiting-approval` with current AI fits of 78, 85 and 60, above the auto-submit bar of 40.
None of the three was in pipeline-status.json's `submitted` or `held`, while the other 10 awaiting-approval runs on applying jobs were listed under `held` with their reasons.

Cause:
`continuedAutoSubmitRuns` in `packages/agent/src/continued-auto-submit.ts` kept only the runs whose `continuedAutoSubmitBlocker` was null and dropped every other run without a trace.
`report.held` is filled only inside `submitAutomatically` (and on a `SubmissionHeld` error) in `packages/agent/src/pipeline-orchestrator.ts`, which the sweep calls only for the runs the blocker let through.
`packages/agent/scripts/pipeline-pass.ts` writes pipeline-status.json's `held` from `report.held`, so a run the sweep refused never reached the board.

The blocker that refused each run:
- Littelfuse `<run id>`: `autoSubmitBlockers` returned "The site already shows an answer that none of your saved answers confirms; you review those." for a kept pronoun question whose label is not on Track 92b's own-pronouns allow-list; a legitimate policy hold.
- Bound `<run id>`: `autoSubmitBlockers` returned the Track 80 no-application-content sentence, because the run's decisions are one shown-value keep, one list search-box skip and three optional skips, so nothing was filled; a legitimate policy hold.
- Worthington `<run id>`: the policy's approval at 2026-12-05T02:13:53Z is logged after the run was created and neither the Track 147 nor the Track 171 exception applies, so the sweep refused it as "its submission was already approved or attempted, so it is never submitted again automatically."
- Worthington's failure note at 02:14:11Z is thrown by `submitBrowserRun` before the run is marked submitting (the Oracle email step's Next button could not be clicked), with no post-submit evidence, no possible-submission note and no possible-submission hold, so nothing reached the site and no receipt check applies.

Fix (Track 176):
`continuedAutoSubmitSweep` returns the runs the sweep takes and every awaiting-approval run it does not take, with the board's reasons; paused, failed and submitted runs are in neither list.
`advancePipeline` pushes each refused run into `report.held` before submitting the taken runs, so pipeline-status.json lists it.
The reasons are `autoSubmitBlockers`' own sentences as they are, otherwise "Auto-submit: " and the sweep's reason, and for an earlier approval or attempt the last automatic submit's logged outcome (clipped to 300 characters).
`continuedAutoSubmitRuns` and `continuedAutoSubmitBlocker` keep their signatures and texts.
No policy change: every run the sweep refused before is still refused, and it is now reported.

Regression: `pnpm test:agent:continued`, scenarios "reports a run whose shown answer no saved answer confirms as held (Track 176, Littelfuse's shape)", "reports a run whose earlier automatic submit failed before the form as held with the failure, and never re-approves it (Track 176, Worthington's shape)", "clips a long failure note in the held reason (Track 176)", "continuedAutoSubmitSweep partitions runs …", and held assertions added to the candidate-started, no-application-content (Bound's shape) and may-have-reached-the-site scenarios.

fixture: modelled (synthetic runs in testing-harness/agent/continued-auto-submit.integration.test.ts; resolve after a live pass lists <run id>, <run id> and <run id> under held in pipeline-status.json)
live-confirmed: 2026-12-05 (`pnpm pipeline:status --profile real` after the merge)

Live confirmation (2026-12-05).
After the Track 176 merge, `pnpm pipeline:status --profile real` listed the held runs (Littelfuse, Worthington, Bound) with their real hold reasons.

## Refuted causes

- The company cap held them. Evidence: each company had one live application against a cap of 2 in the real database on 2026-12-05, and a reached cap is reported as held by `submitAutomatically`.
- The daily cap held them. Evidence: a reached daily cap is reported as held by `submitAutomatically`, and GCM Grosvenor `<run id>` was approved and submitted in the same pass.
- A stale or missing AI fit after Track 173 held them. Evidence: `semantic_fit_cache` context_version 68 equals `semantic_fit_context` 68 for all three jobs, and the fit is judged in `submitAutomatically`, which reports held.
- `pipeline:rebind-resume` (Track 170) changed their packages. Evidence: each run's package_id equals the job's current unsuperseded package (`<run id>`, `<run id>`, `<run id>`).
- An active possible-submission hold kept them out. Evidence: `application_holds` has only the candidate's approval hold active for each run.
- Rules-extracted requirement labels, a discovery skip or a label hold kept them out. Evidence: every `job_requirements` row of the three jobs has extraction MODEL, and no `discovery_feedback` or `requirement_label_holds` row exists for them.
