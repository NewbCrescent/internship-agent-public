# A closed Phenom posting's Apply Now link was followed past its expired notice

Found 2026-12-06 (Track 186): Cisco <run id> (Phenom, careers.cisco.com), held at the job level (revision 3, no live run), was on the board as an automation fault: "No application form was reached at <site> the page shows no question the agent can fill or ask you about".

Findings: Track 130 retried the job on 2026-12-02T23:27Z; the 23:50Z start stopped with "No application form was reached at https://careers.cisco.com/global/en/apply?jobSeqNo=", and its capture shows an empty Phenom apply shell.
A read-only headless Chromium load in a fresh context on 2026-12-06 (no clicks): the job address answers HTTP 410, its text holds "We are not accepting new applications for this role…", and the page still shows a visible "Apply Now" link to `https://careers.cisco.com/global/en/hvhapply?jobSeqNo=` (an empty job number).

Cause: `startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) followed the posting page's Apply entry (`followApplyEntry`) and walked on (`advanceToApplicationForm`) before it read the closed-posting notice; the page behind "Apply Now" no longer carries the notice, so the start ended with the no-form stop.
Track 130's reader knows Cisco's wording; the order was wrong.

Fix (Track 186): `startBrowserRun` reads the closed-posting notice (`closedNoticeOn`) of a posting page with no application field before it follows any Apply entry or walks the page, outside Handshake and its dialog; a notice makes an automatic start a `PostingClosed` (an Error on a candidate-started run), with nothing followed, filled, or saved.
Continue and submit are unchanged.

Regressions: `pnpm test:browser-worker:local` (the Track 186 case in "posting pages behind an Apply link" in `run-lifecycle.integration.test.ts`: a Phenom-shaped expired page with an "Apply Now" entry is closed with no entry followed; company fictional).

fixture: captured 2026-12-06 (a read-only headless load: HTTP 410, the notice in the page text, a visible "Apply Now" to `hvhapply?jobSeqNo=`)

Live confirmation pending: the manager's retry of job <run id>; the next start should log "found the posting closed"; this bug stays in `bugs/open/` until then.

## Refuted causes

- Cisco needs a several-page Phenom adapter. Evidence: the job address answers HTTP 410 with the expired view (read-only load, 2026-12-06); there is no application to adapt.
- Track 130's reader misses Cisco's wording. Evidence: `closedPostingNotice` matches "We are not accepting new applications for this role" (Track 130 cases in `ats-classification.test.ts`); the start had left the page through "Apply Now" before reading it.
