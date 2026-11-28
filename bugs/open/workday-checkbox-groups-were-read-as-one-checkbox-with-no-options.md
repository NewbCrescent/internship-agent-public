# Workday checkbox groups were read as one checkbox with no options

Found 2026-11-28 (Track 93's live pass continued answered Workday runs, and each paused again on a later page).
Run ids are the held runs' first eight characters; no saved value, and no per-run outcome that would imply one, is recorded here.

Causes:
1. `collectWorkdayControlsIn` (`packages/browser/src/ats/workday.ts`) had branches for radios and for a single checkbox, so a `formField-*` container with two or more checkboxes fell through to the generic input branch and became one checkbox with no options.
2. Danaher <run id>'s "Please select the race/ethnicity which most accurately describes how you identify yourself." (one question, eight boxes) and Littelfuse <run id>'s and <run id>'s ethnicity lists were therefore one box with no options, which no saved answer can settle.
3. PTC <run id>'s "Would you prefer to work on-site, hybrid (2-3 days in office) and/or remote only?" group (three boxes) was "checked", which checked its first box whatever the answer.

Fix (Track 95): a container with two or more checkboxes is one checkbox group whose options are its boxes and whose checked boxes are its current value; `chooseWorkdayCheckbox` checks the one box carrying the planned option, unchecks the others, and reads the group back; `selfIdentificationCategory` lets Workday's race/ethnicity group take its one matching option.
Regressions: `pnpm test:browser:workday-later-pages` (`testing-harness/browser/workday-later-pages-run.ts`), the Danaher group cases in `testing-harness/browser-worker/self-identification.test.ts`, and the Voluntary Disclosures test in `testing-harness/browser-worker/run-lifecycle.integration.test.ts`.

Not fixed here:
- Danaher <run id>'s old pause kept no options, so the stop re-check cannot settle it; it needs the run read again (`pnpm pipeline:retry` by the manager).
- PTC's on-site, hybrid, and remote group now pauses for the candidate when required.

fixture: modelled (from run <run id>'s trace screencast of 2026-11-28, which shows separate checkboxes inside one question; no DOM was captured, so the label[for] markup is modelled)

Resolved once a live run reads a Workday checkbox group with its options and checks the one chosen box.

## Refuted causes
- The ethnicity list is a Workday listbox whose options were not opened. Evidence: run <run id>'s trace screencast shows separate checkboxes, and its decisions hold one checkbox field with no options.
