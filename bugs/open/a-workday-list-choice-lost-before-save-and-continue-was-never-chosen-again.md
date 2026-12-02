# A Workday list choice lost before Save and Continue was never chosen again

Found 2026-12-01 (Track 122, Samsung <run id>).
Run ids are the held runs' first eight characters; no saved answer or chosen option is recorded here.

Causes:
1. The continue walk chose the Special Government Employee answer from the candidate's saved answer, and the trace shows the list option clicked and the chosen option in the box; at Save and Continue the box showed "Select One" and Workday reported the field required.
2. `walkWorkdayApplication` saved once and, on a refused save, stopped as blocked with no second try, so a choice Workday's model dropped was never chosen again.
3. The likely (unproven) cause is Workday's questionnaire definition refetch at t=148218, triggered by the pick on the previous question, which reset the later pick.

Fix (Track 122): when Save and Continue is refused and Workday names fields of the step, one recovery round re-applies the decision of every named field the walk had put a value in (a set-state check or choose, never a toggle) and clicks Save and Continue once more; it runs at most once per step visit and, in submit mode, only re-applies.
Regressions: the lost-choice case in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` and scenario (f) of `pnpm test:browser:workday-later-pages`.

Not fixed here:
- Whether Workday keeps a re-chosen option is a live boundary.

fixture: modelled (from trace …20-00-48-978Z-2's screencast; no DOM was captured)

Resolved once a live Workday run whose list choice Workday dropped saves the step after the recovery round.

## Refuted causes
- The SGE question was never chosen. Evidence: trace …20-00-48-978Z-2 clicks the tagged option at t=148609 and frame 148754 shows a chosen option in the SGE box.
- The option was picked from the previous field's closing list. Evidence: frame 148597 shows the SGE list open under its own box with its three options.
