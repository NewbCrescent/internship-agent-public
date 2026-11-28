# Answered held Workday runs were never continued automatically

Found 2026-11-28 on the real workspace (Track 93), from board blocker b944d7f1666 "workday: all questions answered; the run waits to be continued".
Six pipeline-started Workday runs were held only by this: PTC <run id> (job <run id>), Danaher Corporation <run id> (job <run id>), T-Mobile <run id> (job <run id>) and <run id> (job <run id>), UMB <run id> (job <run id>), and The Toro Company <run id> (job <run id>).
Each is `paused-needs-input` with no open pause, no safeguard pause, and no submit approval, on an `APPLYING` job with no other live run.
Each last question (previous employment, sponsorship, or on-site preference) was answered by the stop re-check from the saved answers, which leaves the run paused for a continue.

Cause:

1. Track 78's `answeredContinueBlocker` (`packages/agent/src/continued-auto-submit.ts`) returned "Workday runs are continued with pnpm run:answer --continue." for every Workday run, so `answeredHeldRuns` never listed them and the pass never continued them.
2. `continueBrowserRun`'s Workday branch (`packages/agent/src/browser-orchestrator.ts`) passed `account: null, lock: null` to the Workday walk, so even a listed run on a signed-out site would have thrown `WorkdaySignInRequired`.
   `pnpm run:answer --continue` has no account runtime either: it relies on the browser profile's own session.

Fix:

- `continueBrowserRun` takes two optional options, `workdayAccounts` and `companyProfile`; with an account runtime its Workday walk runs the account step in the create mode an automatic start uses (a host with a saved password is signed in to, never created again), and the company's pinned profile locks the application profile as on the start and submit paths.
- `answeredContinueBlocker` no longer excludes Workday runs.
- The answered-held loop in `advancePipeline` (`packages/agent/src/pipeline-orchestrator.ts`) gates a Workday run as a start is gated: a site that is not signed in waits without a browser while there is no account opt-in or `workdayAccountWait` holds its host.
  It passes the pass's Workday account runtime and the company's pinned profile to the continue.
  An account hold or sign-in wall met during the continue (`WorkdaySignInRequired`, including `WorkdayAccountHeld`) is logged "Automatic browser run waiting: <reason>" and reported as waiting, never as a failed continue, so the run is continued once the hold allows.
- Any other failed continue keeps Track 78's rule: logged once as "Automatic browser run failed: the answered run could not be continued: <reason>" and not retried until the run changes.
- A continued run that reaches the submit step goes through the unchanged auto-submit sweep in the same pass, on Workday's captured confirmation.

Regressions: the "answered held runs the pass continues (Track 93)" cases in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`) and "lists an answered pipeline-started Workday run for the pass to continue (Track 93)" in `testing-harness/agent/continued-auto-submit.integration.test.ts` (`pnpm test:agent:continued`).
Not verified live: the continue and submit of the six runs on their real Workday sites, which the first pass after the merge performs.

fixture: captured 2026-11-28 (the stored run states, timelines, sessions and account states of the six runs, read read-only; the test pages are the synthetic in-memory Workday flow)

## Refuted causes

- The runs still had an open question. Evidence: read-only real-DB query 2026-11-28: the six runs have 0 open pauses and no safeguard pause.
- Their hosts' accounts were held. Evidence: the real accounts file (read listing only host, account state and hold kind, 2026-11-28) shows ptc, tmobile and umb created with no hold, and no entry for danaher or ttc; their sessions are connected or absent, never signed out.
- Track 78's continue was tried and failed for them. Evidence: none of the six jobs has an "Automatic browser run failed: the answered run could not be continued" event (read-only query, 2026-11-28); answeredContinueBlocker returns the Workday exclusion before any other check.
- pnpm run:answer --continue wires a Workday account runtime the pass could reuse. Evidence: packages/agent/src/run-answer.ts calls continueBrowserRun with only database, dataDir, voiceDrafter null and pauseReviewer null, so its Workday walk has account null.
