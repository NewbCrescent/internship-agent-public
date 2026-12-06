# A passing network error on a Workday page load stopped an answered run for good

General Motors' answered Workday run (job <run id>, run <run id>; board blocker bf70b252553, hold automation-fault) was logged at 2026-12-05T01:47:39Z as "Automatic browser run failed: the answered run could not be continued: page.goto: net::ERR_CERT_VERIFIER_CHANGED at <the Workday application address> …".
The trace (trace-fdb07247-…-2026-12-05T01-47-38-614Z) shows a new page and then the page load failing: a passing change in the machine's network or certificate setup, not anything on the form.
`answeredContinueBlocker` refuses any run with such a failure logged at or after its last update, so the run would never have been continued again.
The board also printed the stop as "(label withheld: it contains a saved candidate value)" because the stop reason was checked with its URLs, and a word in the Workday job path matched a saved value; the printed label already shows the URL as `<site>`.

Fix (Track 185):
- `openWorkdayRunPage` (packages/agent/src/browser-orchestrator.ts) opens a Workday run's page on a start and a continue; a listed passing Chromium network error (`transientNetworkErrorCode` in packages/agent/src/run-errors.ts) throws `SiteUnavailable` from `workdayNetworkError` (packages/agent/src/workday-run.ts), a wait the next pass retries, and the fourth in a day stops the job; neither text carries the URL.
- `answeredContinueBlocker` (packages/agent/src/continued-auto-submit.ts) tries again a Workday continue whose logged failures are only Playwright's page-load error for a listed network error (the shape logged before this fix), at most three failures in all.
- `stopCause` (packages/agent/src/pipeline-scoreboard.ts) checks the stop reason for saved values with its URLs replaced by `<site>`, as it prints them; values in the printed words are still withheld.

Regressions: `pnpm test:agent:continued` ("a passing network error on a Workday page load (Track 185)": the wait, the cap, and the healing of earlier failures) and `pnpm test:agent:scoreboard` ("prints a stop reason whose saved value sits only inside a URL…"); they fail on the old code.

fixture: modelled (the error text from General Motors <run id>'s 2026-12-05 event, URLs fictional)

Not resolved until a live pass continues <run id> past the page load.
The next continue may still stop on "How Did You Hear About Us?" (open bug `workdays-how-did-you-hear-about-us-prompt-kept-no-choice-after-the-rules-pick.md`).

## Refuted causes

- A field error on the form, such as the How Did You Hear About Us? list. Evidence: both pauses were answered at 2026-12-05T01:17Z; the 01:47Z failure is the page load (trace-fdb07247-…-2026-12-05T01-47-38-614Z: newPage, then goto net::ERR_CERT_VERIFIER_CHANGED); the unfillable-field capture is from 2026-12-01.
- A Workday account hold. Evidence: generalmotors.wd5's account entry is created with no hold.
- A saved value in the printed label. Evidence: a read-only check with candidateValueMatcher: the raw text matches, the URL-stripped text and the printed label do not.
