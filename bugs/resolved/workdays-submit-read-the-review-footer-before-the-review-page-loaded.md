# Workday's submit read the Review footer before the Review page loaded

Found 2026-12-03 (Track 135, Danaher <run id>, board blocker b10ebcba540).
Run ids are the runs' first eight characters; no saved answer is recorded here.

Evidence: the submit walk reached Review with the auto-submit policy's approval and failed with "Automatic submission failed: The Workday footer button is not Submit; the run is not on the Review step." (2026-12-03 05:46:53Z).
Its trace read the progress bar as "current step 5 of 5 Review" and, 2 ms later, the footer button as "Next", then threw.
The last screencast frame shows the progress bar on Review with only a grey loading placeholder: the Review page and its footer were not drawn yet.
Nothing was clicked (the note is read as never-clicked evidence by `pipeline:retry --reopen-unsubmitted`).
The only earlier real occurrence (Illinois Tool Works <run id>, 2026-11-28) submitted on a retry, consistent with a timing race.

Cause: `walkWorkdayApplication` calls `clickSubmit` as soon as the active step reads Review, and `clickSubmit` read the footer button once; Workday draws the Review step's progress marker before the page and its footer.

Fix (Track 135): `clickSubmit` (packages/browser `src/ats/workday.ts`) reads the footer button until it is visible and says Submit, for up to 20 seconds, then clicks it; a footer that never says Submit fails the run with the same message and no click, and no other button is ever clicked.
Regression: scenario (j) of `pnpm test:browser:workday-later-pages`.

fixture: modelled (from run <run id>'s trace action log and screencast, 2026-12-03; no DOM was captured)

Resolved once a live retry submits on danaher.wd1 (or another Workday tenant reaches Submit after a loading Review).
Confirmed live 2026-12-03: Danaher <run id> submitted on danaher.wd1 at 08:40:42Z with Workday's confirmation (fresh run after the reopen of <run id>).

## Refuted causes
- The run was not on the Review step. Evidence: trace <run id> read the progress bar as "current step 5 of 5 Review" 2 ms before the footer read "Next", and its last screencast frame shows the Review step loading.
