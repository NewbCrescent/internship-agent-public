# CAPTCHAs after the submit click and never-clicked submits were held as possible submissions

Found 2026-11-28 on the real workspace: 28 applications were held only by the board's "a submit may have gone through: check for a receipt before any retry", and every pass's receipt check found nothing for them.
Their evidence (read-only) showed that 25 of them sent nothing: 17 Ashby runs showed Ashby's reCAPTCHA image challenge after the click with a network record that lists no submit request, 6 Lever runs showed Lever's hCaptcha challenge on their own `/apply` page with Lever's form heading, 1 Dover run showed Dover's Turnstile with Dover's alert "Please complete the CAPTCHA verification.", and 1 Workday run logged "The Workday footer button is not Submit; the run is not on the Review step." before any click.
The other 3 (1 Workable Turnstile while the page read "Submitting…" with no network record, and 2 Dover runs with no Turnstile marker) stay possible submissions.
Cause: every failed approved submit was held as a possible submission, so a submit a CAPTCHA blocked was never told to the candidate plainly, counted toward the company cap, and could be reopened only with a stored receipt check; Dover's own CAPTCHA alert read as error text; and `--reopen-unsubmitted` read no Ashby or Lever challenge as never taken.

Fix (Track 100): `challengeNotSent` and `neverClickedNote` (`packages/agent/src/unsubmitted-evidence.ts`) read such a failed submit as not sent, and `observeApplicationHolds` (`packages/agent/src/application-holds.ts`) holds it for the candidate as a CAPTCHA (`manual-challenge`) or for the manager as an automation fault, never as a possible submission.
`judgeSubmitCapture` accepts Ashby's reCAPTCHA image challenge only beside a network record with no submit request, Lever's hCaptcha only on the run's own Lever `/apply` page with Lever's form heading, and Dover's CAPTCHA alert beside its Turnstile.
Lever's proof comes from its public apply page script (read 2026-11-28): the submit button only asks hCaptcha for a token, and the form is posted only from hCaptcha's success callback.
Neither kind counts toward the company cap (`companyStanding`), the board and the pass notice say plainly what happened, and the CAPTCHA kind's receipt is still checked every pass, so a trusted receipt marks it submitted if the candidate finished it by hand.
`pnpm pipeline:retry --reopen-unsubmitted` reopens either kind (a never-clicked one with no receipt check) and runs its own fresh read-only receipt check when the mailbox is set up; a posting is reopened only once after a CAPTCHA blocked its submit, which also applies to Dover's Turnstile from now on (a second Dover Turnstile reopen of the same job is refused).
Details: `docs/technical/06-job-posting-model/437-captchas-after-the-submit-click-and-never-clicked-submits.md`.

Regressions: the Track 100 cases in `pnpm test:agent:retry`, `pnpm test:agent:company`, `pnpm test:agent:scoreboard`, and `pnpm test:agent:notify`; the new accepted, hold, cap, board, notice, and command cases fail on the old code, and the new refusals keep the old behavior.

fixture: captured 2026-11-28 (evidence.json shapes of the real Ashby, Lever, Dover, and Workday runs and Lever's public apply page script; values replaced with synthetic ones)

Live check: the manager's `pnpm pipeline:retry --profile real --reopen-unsubmitted … --dry-run` on the 28 held runs is pending.

## Refuted causes

- Employer receipts arrived for the held runs but the matcher missed them. Evidence: read-only INBOX header scan 2026-11-28 since 2026-11-24 (216 messages): no message names any of the 21 held companies, and no mail came from lever.co, Dover, or Workable.
- The recognizer missed a confirmation page on the held runs. Evidence: every post-approval capture of the 28 runs shows a challenge or the intact form and no confirmation phrase (readConfirmationFromText null); the Workday run has no capture.
- Ashby sent the submit before its reCAPTCHA image challenge. Evidence: the 17 Ashby captures' network records list no submit mutation, only reCAPTCHA requests and at most one ApiSetFormValue save.
