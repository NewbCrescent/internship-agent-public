# Greenhouse's inactive job board page was read as no application form

Found 2026-12-06 (Track 196): xAI job <run id> ("Summer 2027 Software Engineering Internship/Co-op", target `apply` since Track 193) logged at 2026-12-06T22:36:10Z "Automatic browser run needs you: No application form was found at https://job-boards.greenhouse.io/xai/jobs/5255111007. It may sit behind an Apply button; start the run yourself from the form's address.", and its job-level hold became a manager-owned automation fault; no browser run was saved.
Evidence: the stop capture 2026-12-06T22-36-10-117Z-job-no-form shows Greenhouse's error page at the board's address ("Page not found" over "The job board you were viewing is no longer active.", a `job-board-inactive` block, no frame, no apply control).
The run trace trace-job-2026-12-06T22-35-46-419Z.zip shows the goto of the posting address ending at `https://job-boards.greenhouse.io/xai?error=true` with a 404 and no visible input.
A cookie-less curl of the posting address on 2026-12-06 answered 302 to `/xai?error=true`, which answered HTTP 404 with the same page.
The posting's saved text is SpaceX's ("SpaceX was founded under the belief…"), and SpaceX's own Greenhouse board lists a posting of the same title (job <run id>, run <run id>, paused on its questions; Track 194's area).

Cause: the posting is gone from xAI's Greenhouse board, which Greenhouse no longer serves.
Greenhouse redirected the job's address to its board's `error=true` address, as for any job it no longer lists, and the board answered with its inactive-board page.
The page opened, so Track 186's redirect check (`gotoNoticingClosedJobRedirect`, which acts only when the navigation fails) did not apply, and `closedPostingNotice` (`packages/browser/src/site-navigation.ts`) did not know the inactive-board wording, so `startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) fell through to the no-form stop instead of `PostingClosed`.
It is not a safeguard: the page shows no challenge, and a cookie-less request gets the same page.

Fix (Track 196): on Greenhouse's board hosts only (`boards.greenhouse.io`, `job-boards.greenhouse.io`, and their `.eu.` twins), `closedPostingNotice` reads "The job board you were viewing is no longer active" as a closed posting; the "Page not found" heading alone does not count.
A start or continue that reaches the page now closes the job as "Posting closed" through Track 186's closed-notice read before the Apply entry, and `pnpm pipeline:settle --from-capture` can close the stop already logged, since its capture's text and address (kept without its query) read the same.

Regressions: "reads Greenhouse's inactive-board page as closed, only on Greenhouse's board hosts (Track 196; captured 2026-12-06, board fictional)" in testing-harness/browser-worker/ats-classification.test.ts (`pnpm test:browser-worker:fast`).
Not automated: the start path on this page in a real browser; it calls the same reader as Track 186's pre-entry closed check.

Other jobs with a Greenhouse no-form stop: none is still open; Verkada <run id>, DriveWealth <run id> and <run id>, EQT Corporation <run id>, ParetoHealth <run id>, Uber Freight <run id>, Rocket Lab <run id>, and Lumbermen's <run id> were already closed as "Posting closed".
xAI's three other records on that board (<run id>, <run id>, <run id>) never started a run; a start would now close each as "Posting closed".

fixture: captured 2026-12-06 (the inactive-board page text from the stop capture and a cookie-less curl; board fictional in the test)

Confirmed live 2026-12-07 (read-only real database, merge <run id>): `pnpm pipeline:settle --profile real --job <run id> --from-capture`, run at 05:00:19Z, logged on xAI job <run id> at 05:00:21Z "Automatic browser run found the posting closed: The posting page at job-boards.greenhouse.io says "The job board you were viewing is no longer active"…", settled from its stop capture of 2026-12-06T22:36:10.117Z, and recorded the job's skip as "Posting closed" at 05:00:21Z; its manager-owned automation-fault hold is no longer active (05:06:40Z).

## Refuted causes

- The form sits behind an Apply button or in an iframe the agent did not open. Evidence: stop capture 2026-12-06T22-36-10-117Z-job-no-form records `frames: []` and `applyControls: []` in a `<main>` holding only the error message, and the run trace trace-job-2026-12-06T22-35-46-419Z.zip counts no input at `job-boards.greenhouse.io/xai?error=true`.
- A newer Greenhouse job-board layout the reader cannot read. Evidence: the page reached is Greenhouse's 404 error page at the board's `error=true` address, not the job page (the run trace's console shows the 404 at `https://job-boards.greenhouse.io/xai?error=true`), and a cookie-less curl on 2026-12-06 got the same 302 and 404.
- A bot check. Evidence: a cookie-less curl on 2026-12-06 got the same redirect and the same "no longer active" page, and the stop was the plain no-form stop, which `startBrowserRun` gives only after `visibleChallenge` found no challenge.
