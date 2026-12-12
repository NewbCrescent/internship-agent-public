# A graduate GPA list with one not applicable option was held for a bachelors student

Found 2026-12-11 (Track 219) on Rocket Lab's Greenhouse application (run <run id>): the list "Graduate GPA: Please convert your GPA to a 4.0 scale. Select "Not Applicable" if you do not have a doctorate GPA" (31 options, exactly one "Not Applicable") was held with span check "negated wording" and verifier not run.
The candidate's saved highest level of education completed is below a bachelor's degree and the profile's bachelor's degree is still in progress, so no graduate GPA exists and exactly one option fits.
SpaceX's "GPA (Graduate)" list with "Other/Not Applicable", noted in the open Track 194 bug, is the same case.
No planner rule in `packages/browser/src/autofill-planner.ts` read a graduate GPA question, and span answering refuses negated wordings before any model call.

Fix (Track 219, awaiting live confirmation).
`graduateGpaNotApplicableDecision` chooses a graduate, master's, or doctorate GPA list's one not-applicable option only when the profile's degree is a bachelor's whose graduation date is still ahead and the saved highest_education_completed (global, the candidate's own reusable answer, read by `savedHighestEducation` in `packages/agent/src/candidate-service.ts`) is below a bachelor's degree.
Any other case holds as before: no saved level, a bachelor's or higher saved level, another degree, a passed or unknown graduation date, a text box, an undergraduate or bachelor's wording in the question, or not exactly one not-applicable option.
Regressions: `pnpm test:browser-worker:track219` (`testing-harness/browser-worker/held-questions-track219.test.ts`) and `pnpm test:agent:track219:local` (the stop re-check answers it as a saved-fact match), both failing on the code before Track 219.
Workday's step planner passes no education, so the rule does not fire on Workday; a live run must confirm the fill.

fixture: captured 2026-12-11 (labels, field kinds and option lists from the stored pauses and decisions of run <run id>, read read-only; the tests use fictional values)

## Refuted causes
- The verifier refused it. Evidence: run <run id>'s span record has check "negated wording" and verifier "not_run".
- No highest education level was saved. Evidence: a read-only listing on 2026-12-11 shows highest_education_completed saved (global, source user).
