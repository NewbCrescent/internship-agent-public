# Workday's forgot-password request got no answer and no email on three hosts

Found 2026-11-27 on the real workspace (blocker "the agent asked Workday for a password-reset email, and none arrived within N minutes").
Three automatic runs (jobs <run id>, <run id>, <run id>; 05:08Z, 05:11Z and 10:35Z) used Track 65's forgot-password flow and held 3 minutes later.
Two more requests before Track 75 and Track 76 merged, Carrier (job <run id>, 2026-11-27T15:43Z) and NVIDIA (job <run id>, 21:48Z), left the same unchanged Forgot Password form with no message and no email (workday-account evidence 2026-11-27T15-46-00-615Z and 21-51-15-938Z, read-only, Track 99).
Evidence: no Workday, password or reset mail arrived after any of the three clicks in INBOX, All Mail, Spam or Trash through 12:36Z (read-only header listing, Track 75 triage).
The workday-account evidence saved at each hold (3 minutes after the click) shows Workday's Forgot Password form still on screen with the account email typed, no message and no error.
So Workday never answered the submit; the reset email was never sent.

Likely cause, not verified: `requestWorkdayPasswordReset` clicks the reset submit right after typing the email, while Workday's sign-in widget silently drops an account submit made under 500 ms after its button mounts (see workday-ignored-an-account-submit-made-within-500-ms-of-the-form-appearing.md).
Sign-in and create wait one second since 2026-11-24; until 2026-11-27 AGENTS.md allowed that wait only for sign-in and create-account submits.
No DOM or network of the forgot form was captured (the reset step is kept out of run traces).
Not ruled out either: the account email at these sites may differ from the mailbox address.

Fix so far (Track 75): the outcome is now reported truthfully.
`requestWorkdayPasswordReset` returns `no-answer` when the form is still on screen as submitted after its 20-second answer wait, and `resetFlow` (packages/agent/src/workday-account-service.ts) still reads the mailbox and holds as `interrupted` with "…but Workday showed no answer: its Forgot your password? form stayed on screen with no message, and no email arrived within 3 minutes…".
Regression: the `reset-silent` scenario in testing-harness/browser/workday-account-run.ts (`pnpm test:browser:workday-account`), against the fixture's `&reset=silent` mode.

fixture: modelled (the end state, the form left as submitted with no message and no email, is captured from three real hosts' evidence, 2026-11-27; the silent drop itself is modelled; the Track 76 dwell drop of the Forgot Password and resend-form submits is modelled on the 2026-11-24 widget read)

The candidate extended the one-second wait to the forgot-password and resend-verification submits on 2026-11-27 ("Yes, extend the 1-second wait"; AGENTS.md's site-safeguard invariant).
Fix (Track 76): `requestWorkdayPasswordReset` clicks the Forgot Password submit no sooner than 1 second after the form's email field appears (`waitAfterFormShown`, `SUBMIT_DWELL_MS` in packages/browser/src/ats/workday-account.ts), and `resendWorkdayVerification` waits the same way before it submits an email-only resend form.
Regression: the `reset-dwell` and `resend-form-dwell` scenarios in testing-harness/browser/workday-account-run.ts (`pnpm test:browser:workday-account`), against the fixture's `?dwell=1` mode, which now also drops a Forgot Password or resend-form submit clicked under 500 ms after its button mounts (`&forgot=1`, and the modelled `&resend=form`).
Open: the too-early drop is still only the likely cause; a live pass on the held hosts (GM, NVIDIA, Carrier, Motorola, Cadence) must get Workday's answer to a reset request before this moves; until Track 99 the five hosts' holds kept the reset from running again (see a-refused-workday-password-whose-reset-waited-for-the-daily-limit-was-held-for-good.md).
Move to bugs/resolved/ once a real pass gets Workday's answer (an email or a message) to a reset request.

Live 2026-11-30: the reset request ran on all five hosts with the one-second wait, without typing the refused password, and each got Workday's reset email; the new-password submit on the reset page then got no answer (workdays-password-reset-page-submit-got-no-answer-on-five-hosts.md, Track 108). Kept open until a live reset signs in (the manager's follow-up).

Confirmed live 2026-12-01 (automatic timed pass, no manual retry; events in the real DB, read-only): General Motors (generalmotors.wd5) asked for the reset at 02:27:55Z, reset the password through the emailed link at 02:28:33Z and signed in at 02:28:40Z; Motorola Solutions (motorolasolutions.wd5) at 02:37:48Z, 02:38:17Z and 02:38:24Z; NVIDIA (nvidia.wd5) at 02:48:45Z, 02:49:13Z and 02:49:20Z; Cadence (cadence.wd1) at 02:50:07Z, 02:50:37Z and 02:50:46Z; Carrier's posting (carrier.wd5) had closed (02:29:08Z), so its reset was not needed.
Each reset request got Workday's email, and each reset signed in.

## Refuted causes

- The reset email arrived but the reader missed it (sender, subject wording, folder, the newest-N header cut, or the time window). Evidence: read-only header listing of INBOX, All Mail, Spam and Trash, 2026-11-27 00:00Z to 12:36Z (Track 75 triage): no Workday, password or reset mail after any of the three clicks; INBOX held 46 messages since 2026-11-26, under the reader's 500-header cut.
- Workday sends reset emails late. Evidence: the same listing, 2 to 7 hours after the clicks.
- Workday answered with a message the agent did not read. Evidence: the workday-account evidence 3 minutes after each click (2026-11-27T05-11-01, 05-14-34, 10-38-10) shows the unchanged Forgot Password form, no message and no error.
