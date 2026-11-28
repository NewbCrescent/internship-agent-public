# Workday fields drawn after an answer were never read before Save and Continue

Found 2026-11-28 (Track 93's live pass continued answered Workday runs, and each paused again on a later page).
Run ids are the held runs' first eight characters; no saved value, and no per-run outcome that would imply one, is recorded here.

Causes:
1. UMB <run id>'s "What locations are you open to relocating to?" is drawn only after "Are you open to relocation?" is set to Yes; `walkWorkdayApplication` read the step once, filled it, and clicked Save and Continue without reading it again, so Workday reported the new required field empty and the run paused on a Workday-error pause of unknown kind.
2. Once read, the question mapper mapped "What locations are you open to relocating to?" to the relocation answer, and the planner would have typed "Yes" into the box.

Fix (Track 95): after filling a step, the walker waits for its fields to settle, reads its visible field ids without opening any list, and when a new id appears reads the step in full, then plans, records, and fills the new fields before saving (at most three rounds, on the start, continue, and submit walks); `packages/agent/src/question-mapper.ts` leaves which-places relocation questions unmapped (also inside the planner's pause wrapper), and `packages/agent/src/pause-review.ts` never lets the AI review type a saved Yes or No into a text box whose label asks an open question.
Regressions: the Workday dependent-field test in `testing-harness/browser-worker/run-lifecycle.integration.test.ts`, `pnpm test:browser:workday-later-pages`, the which-places cases in `testing-harness/agent/question-mapper.test.ts`, and the which-places test in `testing-harness/agent/pause-review.integration.test.ts`.

Not fixed here:
- UMB <run id> stays held until it is read again (`pnpm pipeline:retry` by the manager).
- PTC <run id>'s "What are your annual salary expectations?" was filled from the salary rule's answer for a posting that states no pay, and Workday then reported it empty, most likely because the box takes numbers only (not captured); the salary rule never invents a number, so it waits for the candidate's own number.

fixture: modelled (from run <run id>'s trace frames and workday-errors screenshot of 2026-11-28; no DOM was captured, so the follow-up field is modelled as a text area)

Resolved once a live run reads, plans, and fills a Workday field drawn after an answer before Save and Continue.

## Refuted causes
- The relocation-locations question was read but not answered. Evidence: run <run id>'s decisions hold no decision for formField-3b9e6dcb88481001a0a88592b0030003, and its trace frames show the field drawn only after Yes was chosen.
- PTC's salary pause comes from the salary rule giving no answer. Evidence: run <run id>'s decision filled the field from salary_expectation; Workday then reported it empty.
