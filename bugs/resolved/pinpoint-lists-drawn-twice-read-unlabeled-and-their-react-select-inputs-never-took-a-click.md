# Pinpoint lists drawn twice read "Unlabeled" and their react-select inputs never took a click

Board blocker b97e28d9477 ("unknown: unlabeled select control"), 3 applications at IDT (Innovative Defense Technologies) on Pinpoint (`idtus.pinpointhq.com`, ats "unknown"): runs <run id>, <run id>, and <run id>.
Each run held on "Unlabeled select control 12" (field id `application_form[application][town]`, options the U.S. states) and "Unlabeled select control 41" (field id `application_form_equality_monitoring_Disability Status`, a sensitive self-identification list).
Cause: Pinpoint draws every list twice, a react-select (shown) and a nameless `<select class="hide-at-sm-block">` mobile copy (display: none at desktop width, no `name`) in the same parent block.
`collectControlsIn` (`packages/browser/src/handshake-executor.ts`) read the hidden copies as fields; a copy has no label, so it read "Unlabeled select control N".
The State copy also counted as another question's control in `questionLabelNear` (`isQuestion`), so the label search from the State react-select input stopped before the block's own "State" label.
The State react-select input and its copy share one id, so `locateField` saw two elements and fell back to `[name=…]`, the hidden input, and the State fill failed.
Every click on a Pinpoint react-select input timed out with "`react-select__placeholder` … intercepts pointer events", so `readComboboxOptions` read no options and the stored options came from the hidden copy.
Pinpoint's opened menu draws its options as `div.react-select__option` with no role="option", which `readComboboxOptions` did not read.
Fix (Track 211): `isUndrawnListCopy` makes a nameless `<select>` the page does not draw, whose parent holds a react-select control, never a field and never another question's control in a label search.
`clickReactSelectInput` clicks the react-select control when the click on its input fails, and is used by `readComboboxOptions`, `chooseComboboxOption`, and `chooseSuggestion`; any other control is clicked as before.
`readComboboxOptions` also reads `[class*="select__option"]` options inside an opened react-select menu.
`locateField` takes the one shown form control when an id names two elements.
The State list now reads "State" with its options and is filled from the profile; the disability list reads "Disability Status" and stays under the self-identification rules (never derived, never sent to a model).
Regressions: `pnpm test:browser:site-navigation` scenario (xii) with `testing-harness/browser/fixtures/pinpoint-application.html` (fails on the old code with the copies read as "Unlabeled select control N" and both fills timing out).
Docs: `docs/technical/09-resumes-and-browser-sessions/085-pinpoint-lists-drawn-twice-and-covered-react-select-inputs-track-211-2026-12-11.md`.
Not changed: the react-select detection misses Pinpoint's `react-select__input` class once a value removes its `aria-describedby` (the pre-filled Country list is read as a bare ARIA list); the fixture's Country still reads "Country".
Pending live verification: a fresh run (retry) of the three IDT runs; their stored pause ids name the hidden copies, so a retry is preferred to a re-check.

fixture: captured 2026-12-11 (markup from a read-only headless render of the live public form; the list behaviour and the placeholder covering the input are modelled)

Live-confirmed 2026-12-12: re-read IDT runs <run id>, <run id>, and <run id> read State (`addressRegion`) and all Pinpoint lists with their labels and options and chose `addressRegion`, `how_heard`, `us_citizen`, `military_service_ever`, `security_clearance_eligible`, `willing_to_relocate`, `eeo_gender`, `eeo_race_ethnicity`, `eeo_disability_status`, and `eeo_veteran_status` cleanly (no "Unlabeled select control" pauses).

## Refuted causes

- The State list has no label on the page. Evidence: the 2026-12-11 capture shows `<label class="external-form__label external-form__label--required">State</label>` in the list's own block.
- The list's options came from the react-select. Evidence: run <run id>'s trace shows readComboboxOptions' click time out (placeholder intercepts pointer events), so the stored options came from the hidden copy.
- Playwright cannot open Pinpoint's lists at all. Evidence: on the 2026-12-11 render a trial click on the react-select control passed while one on the input failed.
