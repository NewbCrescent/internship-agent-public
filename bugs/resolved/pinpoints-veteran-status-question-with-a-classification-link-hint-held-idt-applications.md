# Pinpoint's veteran status question with a classification-link hint held IDT applications

Found 2026-12-12 (Track 233) on IDT (Innovative Defense Technologies, `idtus.pinpointhq.com`) runs <run id>, <run id>, and <run id> (the newest runs of the jobs of <run id>, <run id>, and <run id>), after Track 211 made Pinpoint's lists readable.
Each run held on one sensitive select, "Veteran Status (click link above for full description of classifications)", with the options "I identify as one or more of the classifications of Protected Veteran listed", "I am not a Protected Veteran", and "I do not wish to identify".
No saved value, and no per-run outcome that would imply one, is recorded here.
Cause: `identityQuestionText` in `packages/browser/src/ats/self-identification.ts` did not drop the "(click link above for full description of classifications)" parenthetical, so the label was not the bare "Veteran Status" shape, `isIdentityQuestion` was false, and the matcher never read the saved veteran answer.
Fix (Track 233): `HINT_PARENTHETICAL` reads "(click link above for full description of classifications)" and close variants ("see the link above for a full description of the classifications") as a list hint, as it reads "(A definition of each group is provided above.)".
Every saved veteran answer still needs exactly one matching option; two matches, no match, look-alike labels, and no saved answer stay held, and no saved value reaches a model, log, notice, or report.
Regressions: "Pinpoint's veteran status with a classification-link hint (Track 233, fictional answers)" in `testing-harness/browser-worker/self-identification.test.ts`, and the Track 233 stop re-check test in `testing-harness/agent/question-aliases.integration.test.ts`.
The stop re-check settles the kept stops through the same rules (Track 91), so the three held runs can pick the fix up there.
This closes the IDT item the Track 215 bug left "Not fixed here" for the veteran list (its other Pinpoint lists were fixed by Track 211).
fixture: captured 2026-12-12 (label and option list copied from the three runs' pause records; no DOM was captured)
fixture: modelled (the regression tests' saved answers are fictional and cover every value; how Pinpoint's react-select takes the chosen option on the live page)
Resolved once a live pass or the stop re-check settles the three IDT stops from the saved answer.

Live-confirmed 2026-12-12: re-read IDT runs <run id>, <run id>, and <run id> all chose `eeo_veteran_status` from the saved self-identification answer (`Your saved voluntary self-identification answer matches one of the offered options`), with no veteran-status pause remaining.

## Refuted causes

- The option wording ("Protected Veteran", "… listed") matches no tier or two tiers. Evidence: Track 233 planner replay of the recorded options under the label "Veteran Status" with the matcher at <run id> matched exactly one option for the saved answer (count only printed).
- An option was clipped. Evidence: the pause records of <run id>, <run id>, and <run id> hold the whole option "I identify as one or more of the classifications of Protected Veteran listed".
- The select's placeholder made the list ambiguous. Evidence: Track 233 planner replay with a "Please select" placeholder added matched exactly one option under "Veteran Status" and none under the hinted label, with or without it.
- The candidate's veteran answer was not saved. Evidence: Track 233 key-presence read of the real profile on 2026-12-12: eeo_veteran_status current, source user, reuse auto, one of the three schema values.
- Pinpoint's lists are still read without options (the Track 211 bug). Evidence: the 2026-12-12 runs record the veteran options, and their Gender, Ethnicity, and Disability Status selects were chosen from saved answers.
