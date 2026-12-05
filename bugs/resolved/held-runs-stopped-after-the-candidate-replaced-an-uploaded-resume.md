# Held runs stopped after the candidate replaced an uploaded resume

Found 2026-12-05 (Track 170).

## Evidence

At 2026-12-05T06:19Z new uploads were stored with `pnpm profile:resume --profile real --channel default|handshake_internal --file …`.
The default channel now holds sha256 `<run id>…` and `handshake_internal` holds `<run id>…`; the earlier uploads are superseded.
The only content change is the title line of one resume entry.
Since then, continuing a held run fails in `stageBaseResumeForUpload` (`packages/agent/src/base-resume-service.ts`) with `"Resume (Expected May 2028)" was replaced by a newer upload after this run was planned. Cancel this run and start a new one so it sends the current file.`
Reproduction: GCM Grosvenor run `<run id>` (paused for input, every question answered): `xvfb-run -a pnpm run:answer --profile real --run <run id> --continue` prints that message.
Scale (read-only from the real database): 211 runs paused for input name a superseded `browser_runs.base_resume_id`, 178 of them with answered questions, some answered for that run only.
`pnpm pipeline:retry` refuses runs with answered questions, so "cancel and start a new one" would throw away the candidate's answers.

## Cause

`stageBaseResumeForUpload` throws when the recorded upload has `superseded_at` set.
The one-page continue (`continueBrowserRun`) and submit (`submitBrowserRun`) reuse the run's stored decisions, whose upload decision names `{ kind: "base_resume", baseResumeId: <old id> }`, so they reach that stop; nothing ever moved a held run to its channel's current upload.
Workday (`continueWorkdayRun`) and several-page runs plan their uploads again on every walk with `uploadedResumeFor`, so they were not stopped, but a submit approval given on the old file carried over silently to the new file.
`answeredContinueBlocker` (`packages/agent/src/continued-auto-submit.ts`) refuses an answered run whose last continue failed at or after its `updated_at`, so runs the pipeline already tried to continue stay stuck until the run row changes.

## Fix (Track 170, awaiting live confirmation)

`rebindSupersededBaseResume` (`packages/agent/src/base-resume-service.ts`) runs at the start of `continueBrowserRun`, of `submitBrowserRun` for a run awaiting approval, and of `approveRunSubmissionAutomatically`.
For a run paused for input or awaiting approval it moves each `base_resume` decision and `base_resume_id` that name a replaced upload to the current upload of the same channel, after checking that file's SHA-256 again, and keeps every pause and answer.
It withdraws a submit approval that covered the old file (`submitBrowserRun` then stops with "approve it again" before any page opens), and the auto-submit policy swaps first, re-checks `autoSubmitBlockers`, and logs its own approval.
It logs one timeline event, `Resume swapped for your newer upload: `, with both labels and short hashes only.
The stop stays for a current upload missing or changed on disk, `INTERNSHIP_AGENT_RESUME_SOURCE=generated`, a run whose graduation profile uses the other channel, and a run that is not held.
`pnpm pipeline:rebind-resume --profile real|demo [--dry-run | --apply]` reports (dry run, read-only) or applies the same swap to every held run under the pipeline lock, which also moves runs past an earlier failed continue.

## Regression

`testing-harness/agent/resume-rebind-track170.integration.test.ts` (`pnpm test:agent:rebind-resume`); its first case fails on the code before Track 170 with "replaced by a newer upload".
The `browser-run-lifecycle` case for a resume replaced after approval now expects the approval to be withdrawn and nothing clicked.

fixture: modelled (disposable workspace and in-memory pages; the defect is in stored run data, not page markup)

Not verified live: the real held runs.
This file stays in `bugs/open/` until the manager's live check (`xvfb-run -a pnpm run:answer --profile real --run <run id> --continue`) confirms the fix; a follow-up run then moves it with `git mv` to `bugs/resolved/`.

## Refuted causes

- Workday and several-page runs were stopped the same way. Evidence: `continueWorkdayRun` and the stepped walks plan each upload again with `uploadedResumeFor` (the channel's current upload); only the one-page continue and submit reuse the stored `base_resume` decision (code reading on auto-submit <run id>, Track 170).
