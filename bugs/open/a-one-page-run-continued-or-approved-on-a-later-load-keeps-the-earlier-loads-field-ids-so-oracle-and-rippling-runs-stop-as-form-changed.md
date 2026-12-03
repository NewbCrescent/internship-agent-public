# A one-page run continued or approved on a later load keeps the earlier load's field ids, so Oracle and Rippling runs stop as form changed

Found 2026-12-03 (Track 144) while investigating APEX Analytix (job <run id>, run <run id>, Rippling) and Corvane (job <run id>, run <run id>, Oracle Candidate Experience), both held by the submit-time `form-changed` check.
Rippling numbers its controls `field-<n>` in render order, so the ids move when the form changes: APEX's pronouns field was `field-24` on 2026-11-25, `field-31` on the 2026-11-26 runs, and `field-20` on 2026-12-03, when the form had gained an "AI Employment Candidate Notice and Consent Form" section with consent check boxes; 3 approved answers were absent at the submit load.
Oracle Candidate Experience names its controls `<name>-<n>`, and the number differs between loads: this posting's runs showed `lastName-24`, `-29`, `-23`, `-23`, `-23`, and `-22` (2026-11-29 and 2026-11-30); run <run id> was filled at 02:03Z, continued around 19:51–20:05Z, and 8 approved answers were absent at the submit load (its 20:05 trace was pruned, so the ids are inferred from the decision records).
`continueBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) keeps every non-pause decision verbatim with the earlier load's ids, and `applyDecisions` (`packages/browser/src/handshake-executor.ts`) skips a decision whose field is absent, so a continued run reaches the submit step with stale ids and the submit check holds it.
A run started and submitted in the same pass passed the check (Corvane <run id>, 2026-11-29), since its two loads were minutes apart.
Across about ten APEX and Forterra runs on 2026-11-25 and 2026-11-26 the Rippling ids were identical between loads within a day, so the drift follows form changes and later loads, not every reload.

Direction (not done in Track 144): stable keys for these controls, as Track 25 did for Ashby's field paths and Track 94 for Workable's file input, or re-plan the unpaused decisions on continue and hold there; either needs captured fixtures and a live confirmation.
Track 144's `pnpm pipeline:retry --reopen-unsubmitted` on a `form-changed` hold is the stopgap: it starts a fresh run, at most twice per posting.

fixture: captured 2026-12-03 (record shapes and field ids read read-only from the real workspace; not yet reproduced in a test)

## Refuted causes
- A fresh browser session reloads an unsaved, empty form at the submit click. Evidence: APEX's submit trace trace-1c5b6bfb-…-2026-12-03T18-18-37-833Z.zip shows the full form (17 inputs; Résumé, name, email, pronouns, phone, location, cover letter) plus a new AI consent section; only the generated field ids changed.
