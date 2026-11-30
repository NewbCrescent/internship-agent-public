# Workday's neutral password-reset notice was read as an error

Found 2026-11-29 on the real workspace (Track 101), on the first pass after Track 99 cleared five hosts' refused-password holds.
Each host asked Workday for a password-reset email with the one-second wait and was held as `interrupted` 3 to 8 seconds after the click, without reading the mailbox:
"Workday <host>: Workday showed an error after the password-reset request: "You will receive an email with instructions to reset your password if an account exists for this email address."."
General Motors (generalmotors.wd5, job <run id>) clicked at 01:37:13Z and was held at 01:37:21Z.
Carrier Global (carrier.wd5, job <run id>) clicked at 01:39:37Z and was held at 01:39:40Z.
Motorola Solutions (motorolasolutions.wd5, job <run id>) clicked at 01:50:51Z and was held at 01:50:54Z.
NVIDIA (nvidia.wd5, jobs <run id> and <run id>) clicked at 02:01:17Z and was held at 02:01:19Z.
Cadence (cadence.wd1, job <run id>) clicked at 02:01:31Z and was held at 02:01:38Z.
The workday-account evidence at each hold (2026-11-29T01-37-21-502Z, 01-39-40-538Z, 01-50-54-832Z, 02-01-20-008Z, 02-01-38-805Z) shows the Forgot Password form still on screen with the account email typed and that sentence as the page's alert text, with no challenge.
The sentence is Workday's neutral acknowledgement of the request: a "Reset your password for your candidate account" email from `<tenant>@otp.workday.com` reached the inbox for every host 10 to 13 seconds after its click (read-only header listing, 2026-11-29).
Cause: `requestWorkdayPasswordReset` (packages/browser/src/ats/workday-account.ts) treats a new alert as an answer only when it matches `REFUSED` or `SENT`, and `SENT` did not know this wording, so after three polls the alert became an `error` outcome, which `resetFlow` (packages/agent/src/workday-account-service.ts) holds as `interrupted` before reading the mailbox.

Fix (Track 101): `WORKDAY_RECOVERY_PATTERNS.SENT` also matches "you will receive an email" and "if an account exists for this email address", so the notice is a sent request and the agent reads the mailbox and opens the reset link.
A request Workday answered that brings no reset email now holds as `wrong-password` with the account marked `refused` and a reason naming when the agent asks again, so the Track 99 gate opens it by itself 24 hours after the request; before, it held as `interrupted`, which nothing retries.
Regressions: the `reset-notice`, `reset-notice no-email` and `reset-notice next day` scenarios in testing-harness/browser/workday-account-run.ts (`pnpm test:browser:workday-account`) against the fixture's `&reset=notice` mode, and the reset-notice pattern case in testing-harness/browser-worker/workday.test.ts (`pnpm test:browser-worker:fast`).

fixture: modelled (the notice's wording and the end state, the form with the email typed and the sentence as an alert, are captured from five real hosts' workday-account evidence, 2026-11-29; the alert's markup, the reset page and the email are modelled)

Related: a-refused-workday-password-whose-reset-waited-for-the-daily-limit-was-held-for-good.md (Track 99) and workdays-forgot-password-request-got-no-answer-and-no-email-on-three-hosts.md (Tracks 75 and 76).

Move to bugs/resolved/ once a live pass on one of these hosts reads the notice as a sent request and opens the reset email's link.

## Refuted causes

- Workday refused or ignored the reset request, and the sentence is its error. Evidence: read-only header listing of INBOX, All Mail, Spam and Trash since 2026-11-29T01:30Z (Track 101): one "Reset your password for your candidate account" email from `<tenant>@otp.workday.com` per host at 01:37:26Z, 01:39:50Z, 01:51:04Z, 02:01:29Z and 02:01:44Z.
- The reset email arrived but the reader would not have accepted its link. Evidence: `findWorkdayPasswordResetLink` run read-only over each host's messages since its click found exactly one tenant-origin reset link for all five hosts (2026-11-29, Track 101).
- A CAPTCHA or another step on the Forgot Password form. Evidence: challenge null in the five evidence files above, and the page text shows only the form, the sentence, and the Sign In and Create Account links.

Confirmed live 2026-11-30: General Motors, Carrier, Motorola Solutions, NVIDIA and Cadence each read the notice as a sent request, found the reset email and opened its link (events 02:17–02:45Z, real DB); the reset page's submit then got no answer (workdays-password-reset-page-submit-got-no-answer-on-five-hosts.md).
