# Eightfold's position is not valid notice was not read as a closed posting

Found 2026-12-06 (Track 186): Lockheed Martin <run id> (Eightfold), run <run id>, paused with every question answered, was on the board as an automation fault: "the answered run could not be continued: No application form was reached at <site> the page shows no question the agent can fill or ask you about".

Findings: the pass's continue at 2026-12-05T15:49Z stopped with "No application form was reached at https://lockheedmartin.eightfold.ai/careers?start=0&location=United+States&sort_by=".
Its no-form stop capture (`stop-evidence/2026-12-05T15-49-16-519Z-442a379b-…-no-form/evidence.json`) shows Eightfold's job search page, whose text ends "The position Software Engineer - Intern is not valid. Please select a different position and try again".
The trace's console shows `/api/application/v2/questions` answering 400 and `/api/pcsx/position_details?position_id=996477886327` answering 404.
A curl on 2026-12-06: `position_details` answers 404 `{"message":"Position not found"}`, and the questions API answers 400 with exactly the "is not valid. Please select a different position and try again" message.

Cause: the posting closed, and Eightfold redirects a position it no longer serves to its job search with that notice; `closedPostingNotice` (`CLOSED_POSTING` in `packages/browser/src/site-navigation.ts`) did not know Eightfold's wording, so `stopOnUnreachedForm` threw the no-form error instead of `PostingClosed`.

Fix (Track 186): `CLOSED_POSTING` reads Eightfold's "The position <title> is not valid. Please select a different position" on any host.
The continue's `stopOnUnreachedForm`, the start's no-form checks, and `pnpm pipeline:settle --from-capture` all go through `closedPostingNotice`, so a continue now closes the job as "Posting closed" and the existing capture can settle the held run.

Regressions: `pnpm test:browser-worker:fast` (the Track 186 Eightfold case in `ats-classification.test.ts`, title fictional) and `pnpm test:agent:continued` (a continue whose reopened page is an Eightfold-shaped job search with the notice closes the job; host and title fictional).

fixture: captured 2026-12-05 (the stop capture's page text) and 2026-12-06 (the questions API's message)

Live confirmation pending: the manager's `pnpm pipeline:settle --from-capture` for job <run id>; this bug stays in `bugs/open/` until then.

## Refuted causes

- The form moved behind an Apply button. Evidence: the posting's apply address redirected to the job search, and `position_details` answers 404 "Position not found" (curl, 2026-12-06).
- A continue regression on open Eightfold postings. Evidence: the other Lockheed Martin posting's `position_details` (996477854535, run <run id>) answers 200 (curl, 2026-12-06).
