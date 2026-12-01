# A refused Workday password whose reset waited for the daily limit was held for good

Found 2026-11-28 on the real workspace (blocker bb3f83efee3, "Workday <site>: Workday refused the saved password", 6 applications).
Motorola Solutions (motorolasolutions.wd5, job <run id>) asked for a reset at 2026-11-27T05:07:43Z, had its hold cleared at 2026-11-28T00:50:58Z, and was held as a refused password at 01:09:29Z, 19 h 52 min after the reset.
Cadence (cadence.wd1, job <run id>) asked for a reset at 2026-11-27T05:11:17Z, had its hold cleared at 2026-11-28T00:50:58Z, and was held as a refused password at 01:09:44Z.
General Motors (generalmotors.wd5, job <run id>) asked for a reset at 2026-11-27T10:34:52Z after its verify-email loop, had its hold cleared at 2026-11-28T00:50:58Z, and was held as a refused password at 01:07:55Z.
Carrier Global (carrier.wd5, job <run id>) asked for a reset at 2026-11-27T15:42:40Z after its verify-email loop, had its hold cleared at 2026-11-28T00:50:58Z, and was held as a refused password at 01:09:18Z, 9 h 27 min after the reset.
NVIDIA (nvidia.wd5, jobs <run id> and <run id>) asked for a reset at 2026-11-27T21:47:59Z after its verify-email loop, had its hold cleared at 2026-11-28T00:50:58Z, and was held as a refused password at 01:10:00Z, 3 h 22 min after the reset.
Each host's reset ran once on 2026-11-27 with the code before Track 75 and Track 76, so the reset with the one-second wait has never run on any of them.
Cause: `resetFlow` (packages/agent/src/workday-account-service.ts) ran its fallback when the reset was only waiting for the 24-hour per-host limit, and that fallback is a `wrong-password` hold, which nothing retries.

Fix (Track 99): a reset asked for in the last 24 hours now holds as `wrong-password` with the account marked `refused` and a reason that names when the agent asks again, instead of running the fallback.
Once 24 hours have passed since `resetAt`, `workdayAccountWait` opens such a host again (with a mailbox) and `ensureWorkdayAccount` goes straight to Workday's Forgot your password? flow without typing the refused password (`resetWaitDue`).
`clearWorkdayAccountHold` (and so `pnpm workday:account --site <host> --clear-hold`) marks the account `refused` when it clears a `wrong-password` hold, so the next automatic pass asks for a reset at once instead of typing the refused password.
Regressions: the `reset-no-email later pass`, `reset-no-email next day` and `reset-cleared` scenarios in testing-harness/browser/workday-account-run.ts (`pnpm test:browser:workday-account`) and the reset-wait gate and wrong-password clear cases in testing-harness/agent/workday-account-store.integration.test.ts (`pnpm test:agent:workday-account:local`).

fixture: modelled (the five hosts' accounts-file state, event timeline, and sign-in and Forgot Password evidence are captured, 2026-11-28; the reset pages and email are the existing modelled fixture)

Move to bugs/resolved/ once a live pass asks Workday for a password-reset email on one of these hosts without typing the refused password first.

Live 2026-11-30: the reset request ran on all five hosts with the one-second wait, without typing the refused password, and each got Workday's reset email; the new-password submit on the reset page then got no answer (workdays-password-reset-page-submit-got-no-answer-on-five-hosts.md, Track 108). Kept open until a live reset signs in (the manager's follow-up).

Confirmed live 2026-12-01 (automatic timed pass, no manual retry; events in the real DB, read-only): General Motors (generalmotors.wd5) asked for the reset at 02:27:55Z, reset the password through the emailed link at 02:28:33Z and signed in at 02:28:40Z; Motorola Solutions (motorolasolutions.wd5) at 02:37:48Z, 02:38:17Z and 02:38:24Z; NVIDIA (nvidia.wd5) at 02:48:45Z, 02:49:13Z and 02:49:20Z; Cadence (cadence.wd1) at 02:50:07Z, 02:50:37Z and 02:50:46Z; Carrier's posting (carrier.wd5) had closed (02:29:08Z), so its reset was not needed.
The refused-password holds reopened by themselves, and each reset signed in.

## Refuted causes

- The reset was asked for after the clear and failed (no email, CAPTCHA, refusal). Evidence: no reset-request event after the 00:50:58Z clear on any of the five hosts, and every resetAt is still the 2026-11-27 value (real accounts file and application_events, read-only, 2026-11-28).
- A CAPTCHA on the sign-in or Forgot Password page. Evidence: challenge null in the evidence of 2026-11-28T01-07-55-543Z, 01-09-18-248Z, 01-09-29-806Z, 01-09-44-955Z, 01-10-00-900Z and 2026-11-27T15-46-00-615Z, 21-51-15-938Z.
- The account is locked. Evidence: the alert in the same evidence is Workday's generic "You may have entered the wrong email address or password or your account might be locked.", a refused sign-in (bugs/resolved/workdays-generic-sign-in-failure-was-read-as-a-locked-account.md).
