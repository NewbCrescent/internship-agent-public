# Workday's password-reset page submit got no answer on five hosts

Found 2026-11-30 on the real workspace (Track 108), on the passes after Track 101 let the agent read Workday's neutral reset notice as a sent request.
Each host asked for a password-reset email, found it, opened its link, typed a new generated password into the reset page, and was held as `interrupted`:
"Workday <host>: Workday did not answer the password-reset submit within 20 seconds; the new password is saved locally but may not be set."
General Motors (generalmotors.wd5, job <run id>) asked for the reset at 02:17:32Z and was held at 02:18:29Z.
Carrier (carrier.wd5, job <run id>) asked at 02:20:27Z and was held at 02:21:18Z.
Motorola Solutions (motorolasolutions.wd5, job <run id>) asked at 02:32:50Z and was held at 02:33:41Z.
NVIDIA (nvidia.wd5, job <run id>) asked at 02:44:10Z and was held at 02:44:57Z.
Cadence (cadence.wd1, job <run id>) asked at 02:45:08Z and was held at 02:45:39Z.
All five are now account `created`, hold `interrupted`, each with a new saved password that Workday may or may not have set.
What is proven: `completeWorkdayPasswordReset` (packages/browser/src/ats/workday-account.ts) returns "no-answer" only after the reset tab showed a password field, exactly two visible password fields and a submit control, and the new password was saved and typed into both; so the link was valid and no CAPTCHA or other step came before the submit, and for the 20 seconds after the click there was no recognised error, no success wording, no move to the sign-in, method chooser, application or job page, and the password fields stayed.
What the reset page showed is not known: the reset page opens in a new tab that closes when the step ends, run traces pause for `completePasswordReset`, and the stop evidence captures only the application tab.
Likely cause, not verified: the reset submit was clicked with no wait, well under 500 ms after its fields appeared, and Workday silently drops account submits made that early (bugs/resolved/workday-ignored-an-account-submit-made-within-500-ms-of-the-form-appearing.md); the fixture's dwell mode never covered the reset page.

Fix (Track 108): the reset page's new-password submit waits the same one second after its password fields first show as the Forgot your password? submit, since it completes the same forgot-password request the candidate allowed to wait on 2026-11-27.
A no-answer there now logs what the page showed after the submit ("Workday <host>: after the password-reset submit, Workday's reset page still showed N password fields; <same-host request and response statuses>; <page transition>; its text read "…"", links removed, the email and password redacted) and holds as `reset-unconfirmed`, which the gate opens at once: the next pass signs in once with the new saved password, never the refused one; signed in, the reset took; refused, it logs that the reset did not take and holds as the 24-hour reset wait (`wrong-password`, account `refused`).
`WORKDAY_RECOVERY_PATTERNS.DONE` also reads "Password reset successful" and "Password changed successfully" (modelled wordings) as a done reset.
Regressions: `reset-dwell` (the reset-page delay), `reset-page-silent` with its next and later pass, and `reset-page-quiet` with its next pass in testing-harness/browser/workday-account-run.ts (`pnpm test:browser:workday-account`); the gate cases in testing-harness/agent/workday-account-store.integration.test.ts (`pnpm test:agent:workday-account:local`); the DONE wording case in testing-harness/browser-worker/workday.test.ts (`pnpm test:browser-worker:fast`).

fixture: modelled (the end state is captured from five real hosts' events and accounts-file state, 2026-11-30; the reset page, its drop of an early submit, and its quiet success are modelled)

Related: workdays-neutral-password-reset-notice-was-read-as-an-error.md (Track 101), a-refused-workday-password-whose-reset-waited-for-the-daily-limit-was-held-for-good.md (Track 99), workdays-forgot-password-request-got-no-answer-and-no-email-on-three-hosts.md (Tracks 75 and 76).

Move to bugs/resolved/ once a live pass gets Workday's answer to a reset-page submit (a reset, or the diagnostic event naming what the page showed) on one of these hosts.

Confirmed live 2026-12-01 (automatic timed pass, no manual retry; events in the real DB, read-only): General Motors (generalmotors.wd5) asked for the reset at 02:27:55Z, reset the password through the emailed link at 02:28:33Z and signed in at 02:28:40Z; Motorola Solutions (motorolasolutions.wd5) at 02:37:48Z, 02:38:17Z and 02:38:24Z; NVIDIA (nvidia.wd5) at 02:48:45Z, 02:49:13Z and 02:49:20Z; Cadence (cadence.wd1) at 02:50:07Z, 02:50:37Z and 02:50:46Z; Carrier's posting (carrier.wd5) had closed (02:29:08Z), so its reset was not needed.
Each reset-page submit got Workday's answer: the password was reset and the next sign-in with it succeeded.

## Refuted causes

- The reset email was not read or its link not opened. Evidence: each host's reset-request event is followed by the reset-page no-answer, which completeWorkdayPasswordReset reaches only after opening the link (events 2026-11-30, real DB).
- The link had expired or was already used. Evidence: no-answer is reachable only after the reset tab showed exactly two password fields and a submit control (completeWorkdayPasswordReset); each link was opened within a minute of its request.
- A CAPTCHA or another step on the reset page before the submit. Evidence: the same code path returns captcha/other before typing; all five ended in no-answer.
