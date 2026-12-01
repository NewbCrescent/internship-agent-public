# A reopened Workday account gate waited for a new list commit

Found 2026-11-30 on the real workspace (Track 108).
Track 99 opens a refused password's Workday account gate by itself 24 hours after the last reset request, and Tracks 99 and 101 assumed the next timed pass would then run the reset.
On 2026-11-30 the gates of General Motors (generalmotors.wd5), Carrier (carrier.wd5) and Motorola Solutions (motorolasolutions.wd5) reopened at about 01:37, 01:39 and 01:50Z, but the timer's `pipeline:watch --once` ticks at 01:41, 01:47, 01:53 and 01:59Z each ended in 2 seconds with no pass (the watcher's journal), and only the manager's `pnpm pipeline:retry --held` and its pass started them.
Cadence (cadence.wd1), Motorola Solutions and NVIDIA (nvidia.wd5) also had no event in the manager's 02:02–02:30Z pass although their gates were open: that pass ended at 02:30:35Z without its summary line (one run failed "database is locked" at 02:27:48Z; the cause of the early end is not known) before it reached them in fit order, and the 02:30Z timed pass reached all three at 02:32:50Z, 02:44:10Z and 02:45:08Z.
Cause: `runWatchTick` (packages/agent/scripts/pipeline-pass.ts) ran a pass only when a GitHub list had a new commit, so a quiet tick never looked at held Workday applications whose account gate had reopened.

Fix (Track 108): `reopenedWorkdayWaits` (packages/agent/src/pipeline-orchestrator.ts) names the ready Workday jobs with no run, no automatic stop since their latest retry and no candidate-owned hold whose latest automatic-run event is a Workday account wait and whose host's gate opened again (`workdayAccountGateOpenedAt`, packages/agent/src/workday-account-service.ts) after that wait and after the last pass's `startedAt` in pipeline-status.json; a quiet tick that finds any runs one pass without discovery, under the existing start-loop rules.
Regressions: the quiet-tick case in testing-harness/agent/pipeline-pass.integration.test.ts (`pnpm test:agent:pass`) and the `reopenedWorkdayWaits` case in testing-harness/agent/automatic-retry.integration.test.ts (`pnpm test:agent:retry`).

fixture: modelled (the journal ticks, due times and events are captured, 2026-11-30; the tests use synthetic jobs and a stubbed check)

Related: a-refused-workday-password-whose-reset-waited-for-the-daily-limit-was-held-for-good.md (Track 99), workdays-password-reset-page-submit-got-no-answer-on-five-hosts.md (Track 108).

Move to bugs/resolved/ once a quiet tick starts a pass for a reopened Workday gate on the real workspace.

Confirmed live 2026-12-01 (automatic timed pass, no manual retry; events in the real DB, read-only): General Motors (generalmotors.wd5) asked for the reset at 02:27:55Z, reset the password through the emailed link at 02:28:33Z and signed in at 02:28:40Z; Motorola Solutions (motorolasolutions.wd5) at 02:37:48Z, 02:38:17Z and 02:38:24Z; NVIDIA (nvidia.wd5) at 02:48:45Z, 02:49:13Z and 02:49:20Z; Cadence (cadence.wd1) at 02:50:07Z, 02:50:37Z and 02:50:46Z; Carrier's posting (carrier.wd5) had closed (02:29:08Z), so its reset was not needed.
The timer's 02:48:02Z tick found no new list commit and logged "Workday: the account gate reopened for 2 held application(s); running a pass without discovery." (the watcher's journal); that pass ran NVIDIA's and Cadence's resets and sign-ins above.

## Refuted causes

- pnpm pipeline:retry --held, the job-level account-stop holds, company caps, or the gate's due check skipped Cadence, Motorola Solutions, and NVIDIA. Evidence: the 02:30Z timed pass started all three with their gates open (events 02:32:50Z, 02:44:10Z, 02:45:08Z, real DB); the manager's 02:02–02:30Z pass ended at 02:30:35Z without its summary line (scratchpad chain-wdreset.log), before reaching them in fit order.
