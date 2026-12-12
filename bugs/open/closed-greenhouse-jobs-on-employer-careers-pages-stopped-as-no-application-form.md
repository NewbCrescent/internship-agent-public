# Closed Greenhouse jobs on employer careers pages stopped as no application form

Found 2026-12-12 (Track 227, auto-fix loop) from board blocker b6244893e6b.

## Evidence

Epic Games <run id> "Tools Programmer Intern" stopped at 2026-12-12T07:06:39Z with the event "Automatic browser run needs you: No application form was found at https://epicgames.com/careers/jobs/6147167004?gh_jid=6147167004. It may sit behind an Apply button; …", and the record is READY_FOR_REVIEW with no browser runs.
The stop capture `data/profiles/real/applications/6175deac-1165-415f-8517-77573a8e8b76/stop-evidence/2026-12-12T07-06-39-134Z-job-no-form/evidence.json` is of kind no-form at `https://www.epicgames.com/site/careers/jobs/6147167004`: the page redirected without its `gh_jid`.
Its text is empty, its region HTML is Epic's `<div id="errorpage">` with an empty h1, h2, and p, `applyControls` is `[]`, and its only frame is a hidden 1x1 frame with an empty src.
Greenhouse's board API answered `GET boards-api.greenhouse.io/v1/boards/epicgames/jobs/6147167004` with 404 on 2026-12-12.
The epicgames board list read the same day answered 200 with 106 jobs and `meta.total` 106, every `absolute_url` of the form `https://epicgames.com/careers/jobs/<id>?gh_jid=<id>`, and 6147167004 is not among them.
The same list also lacks 6232770004, 6202659004, and 6219626004, while 6251540004 is listed.
Of the other Epic records: <run id> (Engine Programmer Intern) last stopped 2026-12-12T07:10:53Z on a Cloudflare Turnstile challenge at www.epicgames.com, not on this stop; <run id> is READY_FOR_REVIEW, ruled out by fit (AI 32) and the company cap, and never started; <run id> is APPLYING with cancelled runs on the Greenhouse embed address `job-boards.greenhouse.io/embed/job_app?for=epicgames&token=6219626004`, the continue path, which this fix does not change.

## Cause

Epic's careers site redirects a removed job to an empty error page that carries no closed-posting words, so `closedPostingNotice` cannot read it.
Track 77's embed lookup (`findGreenhouseEmbed`) returns null on the board API's 404 without saying why, so the automatic run fell through to the "No application form was found … may sit behind an Apply button" stop and was held for the candidate.

fixture: modelled (Epic's error page from the stop capture; the board list shaped like Greenhouse's epicgames list read 2026-12-12; board and hosts fictional)

## Refuted causes

- The form sits behind an Apply button or in a frame the agent did not open. Evidence: stop capture 2026-12-12T07-06-39-134Z-job-no-form records applyControls [] and only a hidden 1x1 frame with an empty src inside Epic's #errorpage.
- A bot check. Evidence: the stop was the plain no-form stop, which startBrowserRun gives only after visibleChallenge found none (<run id>, 2026-12-12T07:06:39Z).
- Track 77's embed lookup missed an open job on the epicgames board. Evidence: boards-api.greenhouse.io/v1/boards/epicgames/jobs/6147167004 answered 404 and the board's 106-job list read 2026-12-12 does not include 6147167004.

## Fix (Track 227, awaiting live confirmation)

`findGreenhouseBoardListing` (`packages/agent/src/greenhouse-embed-board.ts`) reads Greenhouse's public board list for the boards `greenhouseBoardSlugs` names and reports the job gone only when a board answers 200 with a complete list (`meta.total` equal to the jobs read) whose jobs include one with an https `absolute_url` on the page's host carrying its own `gh_jid`, which confirms the site's board, and no board read lists the job id; any other answer is no answer.
`startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) asks it at an automatic run's no-form stop on an employer page whose own address carries `gh_jid`, only when no posting-page note named the application and the embed lookup found nothing, and throws `PostingClosed` with `greenhouseBoardClosedReason` on that answer, so the pipeline skips the job as "Posting closed"; otherwise the no-form stop stays.
The lookup is the injectable `greenhouseBoardListings` option, read by default only when the run opens its own browser.
Docs: `docs/technical/09-resumes-and-browser-sessions/071-closed-greenhouse-jobs-on-employer-pages-track-227.md`.
Known risk: a company with two Greenhouse boards whose jobs share one careers host, where the job is open on a board neither slug names, would be closed wrongly; the read happens only after the page showed no form at all and the embed lookup found nothing, and any board read that lists the id wins.
Records already stopped (<run id>) are not settled retroactively.

This stays open until a live automatic run of an Epic record (after a retry) ends as Posting closed.

## Regression

`testing-harness/browser-worker/greenhouse-closed-board-track227.integration.test.ts` (`pnpm test:browser-worker:local`, registered in `testing-harness/manifest.d/track-227.mjs`): `findGreenhouseBoardListing` answers closed, listed, and no answer for unconfirmed boards, short or malformed lists, failed requests, server errors, redirects, and 404 on every board; an automatic run at an employer gh_jid page showing Epic's empty error page ends as `PostingClosed` on a closed answer and keeps the no-form stop for a listed id, no answer, a failed or turned-off lookup, a found embed, a page without gh_jid, and a candidate-started run.
Not automated: the real Greenhouse API and a real browser on Epic's page.
