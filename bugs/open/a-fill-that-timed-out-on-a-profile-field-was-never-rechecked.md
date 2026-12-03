# A fill that timed out on a profile field was never rechecked

APEX Analytix (Rippling run <run id>, 2026-11-28) paused on "Phone number" with "The agent could not fill "Phone number": the field did not respond in time. Answer it here, or fill it in the browser."
The planner had planned the profile's phone (decision field-31 was a profile fill that timed out), but the stop re-check skipped every "The agent could not fill" pause, and `pipeline:retry` refuses the run because one of its questions was answered, so the run waited for the candidate to type a phone number the profile already holds.

Fix (Track 141): `fillTimeoutStop` (`packages/agent/src/pause-recheck.ts`) lets the stop re-check (`recheckRunPauses` in `packages/agent/src/browser-orchestrator.ts`) plan an open, non-sensitive question pause whose only failure was a timed-out fill.
Only a fill, choice, or check from the profile or a saved fact (never question memory, a recorded wording, or the AI review) settles it; anything else is counted as skipped, and a sensitive field is never settled this way.
A field is settled this way at most once per job: if it times out again after one settlement, it stays with the candidate.
Other page failures ("the list did not open", "the option was not found", "the page did not accept the value", a covering dialog) stay skipped.
Regression: `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts`.

Pending live verification: a continue on the Rippling run must fill the phone (the field may time out again live).

fixture: captured 2026-12-03 (stored pause question)

## Refuted causes

- The profile has no phone. Evidence: read-only, candidates.phone is set (value not shown), and the run's decision field-31 was a profile fill.
