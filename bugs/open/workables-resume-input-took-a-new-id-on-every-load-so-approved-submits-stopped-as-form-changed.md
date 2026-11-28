# Workable's resume input took a new id on every load, so approved submits stopped as form changed

Found 2026-11-28 in Track 94's triage: Digital Control's Software Engineering Intern (`apply.workable.com/digital-control/j/AB9A181560/apply/`) was approved by the auto-submit policy three times (runs <run id> at 04:18Z, <run id> at 15:11Z, <run id> at 16:03Z) and each submit stopped with "1 answer(s) the approval covered are no longer on the application form, so nothing was clicked".
Read-only evidence from the real database: every decision of those runs names a stable field (`firstname`, `email`, `CA_36945`, `QA_12877634`, ...) except the resume upload, whose field id was `input_files_input_<16 random characters>` with a different suffix in each of the twelve Workable runs.
Cause: Workable draws its file input's id with a new random suffix on every page load, and `collectControlsIn` used that id as the field id, so the submit's fresh load no longer showed the upload decision's field and `absentDecisionFields` (correctly) held the run; without that check `applyDecisions` would have skipped the upload silently.
Fix: `collectControlsIn` (`packages/browser/src/handshake-executor.ts`) tags a file input whose id is `input_files_input_<suffix>` and whose `data-ui` names exactly one file input as `data-ia-control="workable-file-<data-ui>"`, and that tag is its field id; `locateField` finds it by the tag on any load. The submit-time check is unchanged: a decision whose field is really gone still holds the run.
Regression: the Workable reload scenario in `testing-harness/browser/greenhouse-fixture-run.ts` (`xvfb-run -a pnpm test:browser:greenhouse`): two loads of `workable-application.html` draw two different file-input ids, the resume field is `workable-file-resume` on both, a plan from the first load has no absent decision on the second and its upload reaches the second load's input, and a decision for a field not on the form is still absent. It fails on the old code.
fixture: modelled (the structure and `data-ui="resume"` captured 2026-11-27; the per-load random suffix is modelled from the stored ids of the real runs, since run traces keep no DOM snapshots)
Open until a live Workable submit confirms it; run <run id> still holds the old id and needs a fresh run.

## Refuted causes

- A newsletter or signup box skipped at fill time (Track 77) stayed in the approval. Evidence: run <run id>'s decisions hold no signup field; the only value decision missing from the fresh load is the resume upload.
- A conditional field that vanished after another answer. Evidence: the two Yes/No questions (`QA_12877634`, `QA_12877635`) and every contact field keep their ids across all twelve runs; only the upload id differs.
