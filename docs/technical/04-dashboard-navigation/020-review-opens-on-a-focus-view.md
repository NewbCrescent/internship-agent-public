The Review Queue's focus view was removed with the Review Queue on 2026-11-30 (Track 112).
Its settings row in `review_focus` (migration 0026), `packages/domain/src/review-focus.ts`, `packages/db/src/review-focus-repository.ts`, and `packages/agent/src/review-focus.ts` stay, with their job-list tests, but no dashboard page reads or writes them.
The two-click "Not for me" skip with fixed reasons moved to the application detail page.
