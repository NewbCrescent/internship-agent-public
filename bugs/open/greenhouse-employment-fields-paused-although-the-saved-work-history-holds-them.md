# Greenhouse employment fields paused although the saved work history holds them

fixture: captured 2026-12-04 (anonymous read-only loads of two job-boards.greenhouse.io postings: the employment block's ids, labels, required flags, and Add another button; the tests use fictional entries)

Found 2026-12-04 from the board (Track 158; blockers b2b79d2682f, b0e34767764, bf2c9838b6e, be261bedfb5, b34814ce0b3, b2f04d9d9a9; held runs <run id> and <run id> at Samsung Semiconductor, <run id> and <run id> at Coinbase).
Four applications paused on Greenhouse's employment block ("Company name", "Title", "Start date month", "Start date year", "End date month", "End date year"), although the candidate has approved experience entries added to work history.

Cause: no planner rule filled Greenhouse's employment block.
The work-history rows (`planApplicationHistory(...).work`) reached only Workday's My Experience (`packages/browser/src/ats/workday-history.ts`); `plannerInputsFor` passed education and schools to the autofill planner but no work history, and `educationDecision` deliberately matches only Greenhouse's education ids, so the employment fields fell to the generic required pause.

Captured markup: `div.employment--container` holds one `div.employment-form` (header "Employment") and an "Add another" button; the fields are the text inputs `company-name-0` and `title-0`, the react-select comboboxes `start-date-month-0` and `end-date-month-0`, the 4-character text inputs `start-date-year-0` and `end-date-year-0` (all `aria-required="true"`), and the optional checkbox `current-role-0_1` labelled "Current role".
The ids have a single dash before the index; the older modelled fixture (`testing-harness/browser/fixtures/greenhouse-application.html`) uses `--0`, and both spellings are read.

Fix (Track 158): `employmentDecision` in `packages/browser/src/autofill-planner.ts` fills row N of the block from the N-th saved work-history row (company, role as title, start and end month and year; Current role ticked only for a current role) with the profile basis `workHistory`, matching both the id and the exact English label; `plannerInputsFor` in `packages/agent/src/browser-orchestrator.ts` passes the work history, so start, continue, and the stop re-check all use it.
Regressions: "fills Greenhouse's employment block row by row from the saved work history, never inventing a value (captured ids, Track 158)" in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`) and "answers a held Greenhouse employment block from the saved work history, names it without its values, and continue fills it (Track 158)" in `testing-harness/agent/question-aliases.integration.test.ts` (`pnpm test:agent:aliases:local`).

Still needed: a live run confirming the employment lists fill on the real page (the react-select fill path is shared with the education lists) before moving this to bugs/resolved/.

Not covered: Add another is never clicked, so only as many saved entries as the form shows rows are sent (one row on both captured postings); a current role leaves a required end date to the candidate.

## Refuted causes

- The candidate has no saved work history for these questions. Evidence: read-only structure query of the real profile, 2026-12-04: two approved experience entries in work history, each with a role and start and end months, neither current.
- The form asked for more employment rows than are saved. Evidence: captured loads of Samsung 8208600003 and Coinbase embed 8168315, 2026-12-04: one employment row (index 0) plus Add another; the four held runs paused only on index-0 fields.
- The fields were optional and held needlessly. Evidence: captured `aria-required="true"` on all six; Current role is optional and was skipped in all four runs.
- The education date rule caught the employment fields and refused them. Evidence: `EDUCATION_DATE_ID` matches only `start-month--N`-style ids; the held runs' decisions show `start-date-month-0` and its siblings reached the generic required pause with an AI-review note.
- Prior employment asked as a statement of fact (the candidate's to answer). Evidence: the six fields are plain history boxes (company, title, month and year), not a yes/no employment question.
