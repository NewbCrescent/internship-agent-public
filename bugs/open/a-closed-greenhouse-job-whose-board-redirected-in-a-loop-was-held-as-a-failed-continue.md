# A closed Greenhouse job whose board redirected in a loop was held as a failed continue

Found 2026-12-06 (Track 186): DriveWealth <run id> (Greenhouse), run <run id>, paused with every question answered, was on the board as an automation fault: "the answered run could not be continued: <site>: net::ERR_TOO_MANY_REDIRECTS at <site>".

Findings: the pass continued the run at 2026-12-05T01:42Z and 15:49Z, and both failed with "the answered run could not be continued: page.goto: net::ERR_TOO_MANY_REDIRECTS at https://boards.greenhouse.io/drivewealth/jobs/8039350003?gh_jid=8039350003".
A cookie-less curl on 2026-12-06 shows the chain: `boards.greenhouse.io/<board>/jobs/<id>` 301 to `job-boards.greenhouse.io/<board>/jobs/<id>`, 302 to `/<board>?error=true`, 302 to `boards.greenhouse.io/<board>`, 301 to `job-boards.greenhouse.io/<board>`, 302 back to `boards.greenhouse.io/<board>`, and so on.
Greenhouse's board API answers `GET boards-api.greenhouse.io/v1/boards/drivewealth/jobs/8039350003` with 404 `{"error":"Job not found"}`, while the board's job list still serves.
The sibling DriveWealth posting 8039368003 was submitted 2026-11-28 and is unaffected.

Cause: the posting closed.
Greenhouse redirects a job it no longer lists to `<board>?error=true`, and this company's board itself redirects in a loop, so `page.goto` in `openProfilePage` (`packages/agent/src/browser-orchestrator.ts`) threw before any page loaded.
Every closed-posting reader reads a loaded page, so none ran; the pass logged a failed continue, and `answeredContinueBlocker` (`packages/agent/src/continued-auto-submit.ts`) never tried the run again "until the run changes".

Fix (Track 186):
- `gotoNoticingClosedJobRedirect` (`packages/browser/src/site-navigation.ts`) runs `page.goto` with Playwright's defaults and notes the main frame's navigation hops; when the navigation fails after a Greenhouse job's own address redirected to its board's `error=true` address (`isGreenhouseClosedJobRedirect`, `closedJobRedirectIn`), it throws `ClosedJobRedirect`, and any other failure is rethrown unchanged.
- `openProfilePage` uses it and turns `ClosedJobRedirect` into `PostingClosed` with `closedJobRedirectReason`, so starts and continues close the job as "Posting closed".
- `answeredContinueBlocker` tries a continue whose page load ran into a redirect loop (`page.goto: net::ERR_TOO_MANY_REDIRECTS`) again at later passes, under the one cap of three failures since the run last changed that it shares with Track 185's Workday network-error retry (`PAGE_OPEN_CONTINUE_ATTEMPTS`, `retriedPageLoadFailure`); any other failed continue still waits for a change, so the already-failed DriveWealth run (two failures) is continued once more and closes.

Regressions: `pnpm test:browser-worker:fast` (the Track 186 Greenhouse redirect cases in `ats-classification.test.ts`), `pnpm test:agent:continued` (the Track 186 redirect-loop retry cap and the cap it shares with Track 185 and the closed-redirect continue in `continued-auto-submit.integration.test.ts`), and `pnpm test:browser:site-navigation` scenario (x): a DriveWealth-shaped redirect loop in real Chromium (board and job fictional) ends in `ClosedJobRedirect` over `net::ERR_TOO_MANY_REDIRECTS`, a loop without the `error=true` hop rethrows Playwright's error, and an `error=true` board that opens is no error.
Not automated: `openProfilePage`'s persistent-profile launch itself; the glue calls the tested helper and maps its error.

fixture: captured 2026-12-06 (the redirect chain read with curl, without cookies; board and job fictional in the tests)

Live confirmation pending: the next pass should continue run <run id> once more and log "Automatic browser run found the posting closed: The posting's address redirected to job-boards.greenhouse.io's job board with error=true…"; this bug stays in `bugs/open/` until then.

## Refuted causes

- Cookie or session state in the agent's browser profile made the redirect loop. Evidence: curl without cookies on 2026-12-06 loops identically.
- A stale application URL. Evidence: it is the same address the run filled on 2026-11-27, and the board API answers 404 "Job not found" for the job itself.
- The continue opened the posting page instead of the form. Evidence: the goto never completed; no page loaded at all (both failures are `page.goto: net::ERR_TOO_MANY_REDIRECTS`).
