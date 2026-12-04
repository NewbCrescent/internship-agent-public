# A one-page run continued or approved on a later load keeps the earlier load's field ids, so Oracle and Rippling runs stop as form changed

Found 2026-12-03 (Track 144) while investigating APEX Analytix (job <run id>, run <run id>, Rippling) and Corvane (job <run id>, run <run id>, Oracle Candidate Experience), both held by the submit-time `form-changed` check.
Rippling numbers its controls `field-<n>` in render order, so the ids move when the form changes: APEX's pronouns field was `field-24` on 2026-11-25, `field-31` on the 2026-11-26 runs, and `field-20` on 2026-12-03, when the form had gained an "AI Employment Candidate Notice and Consent Form" section with consent check boxes; 3 approved answers were absent at the submit load.
Oracle Candidate Experience names its controls `<name>-<n>`, and the number differs between loads: this posting's runs showed `lastName-24`, `-29`, `-23`, `-23`, `-23`, and `-22` (2026-11-29 and 2026-11-30); run <run id> was filled at 02:03Z, continued around 19:51–20:05Z, and 8 approved answers were absent at the submit load (its 20:05 trace was pruned, so the ids are inferred from the decision records).
`continueBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) keeps every non-pause decision verbatim with the earlier load's ids, and `applyDecisions` (`packages/browser/src/handshake-executor.ts`) skips a decision whose field is absent, so a continued run reaches the submit step with stale ids and the submit check holds it.
A run started and submitted in the same pass passed the check (Corvane <run id>, 2026-11-29), since its two loads were minutes apart.
Across about ten APEX and Forterra runs on 2026-11-25 and 2026-11-26 the Rippling ids were identical between loads within a day, so the drift follows form changes and later loads, not every reload.
Fresh Rippling run <run id> (job <run id>) was started, approved by the policy, and held in the same pass on 2026-12-03 ("4 answer(s) the approval covered are no longer on the application form"), its submit-load trace showing every field id shifted by −11 from the fill load (pronouns `field-31` → `field-20`, phone code `field-45` → `field-34`, race `field-93` → `field-82`), and three of the old ids still present but naming other questions.

Direction (not done in Track 144): stable keys for these controls, as Track 25 did for Ashby's field paths and Track 94 for Workable's file input, or re-plan the unpaused decisions on continue and hold there; either needs captured fixtures and a live confirmation.
Track 144's `pnpm pipeline:retry --reopen-unsubmitted` on a `form-changed` hold is the stopgap: it starts a fresh run, at most twice per posting.

Fix (Track 146, awaiting live confirmation).
Each decision a one-page run saves now carries its field's identity on that load (label as read, kind, a digest of a radio or check-box question's options, and its place among same-looking fields; `packages/browser/src/field-identity.ts`).
On a continue and on the submit loads, `rekeyToForm` moves every decision and pause to the current load's ids when the recorded identities match the form's fields one to one, and moves nothing when a question was added, removed, reworded, or re-optioned, so the `form-changed` hold still decides those.
This includes a fresh run's own submit load: fresh runs hit this bug too (run <run id>), not only continued or later-approved ones as the title says.
The submit guard is strengthened: an approved answer whose id is still on the form but whose field now has another identity counts as absent, so a renumbered form never receives an answer in the wrong field.
That Rippling's counter advances when the form is reached through the posting's Apply inside its single-page app, while the submit opens the form address directly, is an unverified hypothesis.
Regressions that fail on the code before Track 146: `field identities (Track 146)` in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), three Track 146 submits in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`), two continued runs in `testing-harness/agent/continued-auto-submit.integration.test.ts` (`pnpm test:agent:continued`), and two same-pass Rippling-shift runs in `testing-harness/agent/automatic-retry.integration.test.ts` (`pnpm test:agent:retry`).
Not verified live: no Oracle or Rippling run has submitted through this fix yet.
Runs saved before Track 146 (including <run id>) carry no identities, so they keep the earlier behaviour and still reach the Track 144 reopen.

fixture: modelled (Track 146 tests model Rippling's field-<n> and Oracle's <name>-<n> renumbering on the id shapes read read-only from runs <run id>, <run id>, <run id> and <run id> on 2026-12-03; no submit-load page was captured as a fixture)

## Refuted causes
- A fresh browser session reloads an unsaved, empty form at the submit click. Evidence: APEX's submit trace trace-1c5b6bfb-…-2026-12-03T18-18-37-833Z.zip shows the full form (17 inputs; Résumé, name, email, pronouns, phone, location, cover letter) plus a new AI consent section; only the generated field ids changed.
