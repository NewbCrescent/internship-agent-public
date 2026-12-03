# A run held because its approved answers left the form could never be retried and showed as a site safeguard

Found 2026-12-03 (Track 144) on APEX Analytix (job <run id>, run <run id>, Rippling) and Corvane (job <run id>, run <run id>, Oracle Candidate Experience), the board's blocker b393e24a659 `safeguard challenge: "application form"`.
Both runs are `paused-needs-input` with the approval withdrawn and exactly one open pause, the submit-time `form-changed` safeguard (label "Application form", `formChangedPause` in `packages/browser/src/handshake-executor.ts`), beside answered pauses (APEX: a self-identification question used for this run only and a phone question answered from a saved answer; Corvane: one question used for this run only and one saved for reuse).
APEX's timeline (2026-12-03): 18:18:37.428Z "Submission approved automatically by your auto-submit policy…", 18:18:41.502Z run trace saved, 18:18:41.863Z "Automatic submission failed: 3 answer(s) the approval covered are no longer on the application form, so nothing was clicked…".
Corvane's timeline (2026-11-30): 20:05:08.868Z policy approval, 20:05:26.205Z run trace saved, 20:05:26.723Z "Automatic submission failed: 8 answer(s) …".
Nothing was clicked: neither run has a "Post-submit evidence saved" event, a submit-evidence folder, or a receipt check (Corvane's only submit evidence belongs to the earlier run <run id>, already reopened on 2026-11-29), and the guard (`absentDecisionFields` in `submitBrowserRun` and the stepped-form path) throws before any upload, fill, or click.
The guard was right: the field ids changed between the fill load and the submit load (see the open bug on stale field ids for continued one-page runs).

Cause, in two parts.
The `form-changed` pause is a `safeguard: true` pause, so `classifyOpenPauses` (`packages/agent/src/application-holds.ts`) read it as a site challenge: the hold was `manual-challenge` owned by the candidate, the board labelled it `safeguard challenge: "application form"` (site safeguard), and the run's questions told the candidate to solve it in the browser, although the site showed no challenge.
No retry path accepted such a run: `pnpm pipeline:retry --run` refuses a run with an answered pause, `--reopen-unsubmitted` accepted a paused run only as Greenhouse's security-code hold, continuing it hits the same check, and a run that already had a policy approval is never re-submitted, so the runs were stuck for good.

Fix (Track 144).
The `form-changed` pause is an automation fault for the manager (`FORM_CHANGED_FIELD_ID`, `FORM_CHANGED_LABEL`): the board shows `<ats>: the approved answers were no longer on the application form at the submit click, so nothing was clicked: start it again with pnpm pipeline:retry --reopen-unsubmitted` (needs a fix), the pass notice and `run:questions` never ask the candidate about it, and CAPTCHAs and other safeguard pauses keep their kind.
`pnpm pipeline:retry --run <ref> --reopen-unsubmitted --reason "<why>"` reopens such a run with no receipt check (`formChangedHoldBlocker` in `packages/agent/src/automatic-retry.ts`): the approval withdrawn, that pause its only open pause, a submit approval on the timeline since the run began, no post-submit evidence of the run, no post-submit-evidence or possible-submission note on the timeline since it began, and at most `FORM_CHANGED_REOPEN_LIMIT` (2) such reopens per posting; the usual checks (no confirmation, no trusted receipt, an applying posting, a pipeline-started run, every other run cancelled) still apply.
The next pass fills a fresh run of the form as it is now, under the same auto-submit checks and caps; answers given for the old run only are asked again.
The guard itself, auto-submit, and the classification of real site challenges are unchanged.

Regression: `pnpm test:agent:retry` (`testing-harness/agent/automatic-retry.integration.test.ts`, the Track 144 describe: the real auto-submit path to the hold with a reloaded field id, the manager-owned hold, the reopen and the fresh submit, and each refusal) and `pnpm test:agent:scoreboard` (`testing-harness/agent/pipeline-scoreboard.integration.test.ts`, the Track 144 blocker test); both fail on the old code.
Not verified live: the reopen of runs <run id> and <run id> and the fresh runs that follow.

fixture: captured 2026-12-03 (the record shapes of runs <run id> and <run id> — status, pauses, approval and failure events, no post-submit evidence — read read-only from the real workspace; the test reproduces the hold through the real auto-submit path with fake pages; names fictional)

## Refuted causes
- A fresh browser session reloads an unsaved, empty form at the submit click. Evidence: APEX's submit trace trace-1c5b6bfb-…-2026-12-03T18-18-37-833Z.zip shows the full form (17 inputs; Résumé, name, email, pronouns, phone, location, cover letter) plus a new AI consent section; only the generated field ids changed.
- Something was clicked or sent before the hold. Evidence: no post-submit evidence or receipt check for either run; the failure note follows the approval within 5 s (APEX) and 18 s (Corvane), and the guard throws before any fill or click.
