# A Workday sign-in form redrawn while the agent typed held the host

RTX's Workday host (globalhr.wd5) was held as `unexpected` on 2026-12-05 after the account step failed with "the password field could not be filled" (job <run id>, no run; board blocker b8e28731fde, hold account-stop).
The step's capture (2026-12-05T02-16-42-795Z-workday-account) shows the sign-in form with both the Email and the Password boxes empty, although the agent had typed the email first.
The trace (trace-job-2026-12-05T02-16-35-866Z-1) stops recording when the account step starts; its last call is at 02:16:40.98Z and the hold was saved by 02:16:42.6Z, under the 10-second fill timeout, so the password fill returned and its read-back did not match.
The same host signed in with the same saved password and the same selectors at 2026-12-05T01:45Z (job <run id>).
Cause (inferred, not observed directly): Workday redrew the sign-in form just after it appeared, so the boxes the agent filled were replaced by empty ones before the read-back.

Fix (Track 185): `fillAccountForm` in `packages/browser/src/ats/workday-account.ts` types the sign-in or create form's boxes, waits the candidate-approved one second from when the form was seen, and reads every box back right before the submit.
A value the page dropped, while typing or by the submit, is typed once more into a fresh read of the form after 750 ms, and the one-second wait restarts from that read, since the redraw remounted the submit.
A second loss still throws the fixed failure and holds the host as `unexpected`; nothing is typed into the honeypot, exactly one submit is made, and no value is logged.

Regression: `pnpm test:browser:workday-account` scenarios "redraw" (sign-in after the email-method chooser, with the fixture's `&redraw=1&dwell=1`) and "redraw-create" (create with `&redraw=1`); both fail on the old code.

fixture: modelled (the redraw is inferred from the 2026-12-05 capture's emptied boxes and the sub-2-second failure; the fixture redraws the form on the first password input)

Not resolved until a live sign-in on globalhr.wd5 confirms it after the host's `unexpected` hold is released.

Confirmed live 2026-12-06: after Track 191's merge <run id> released the globalhr.wd5 hold at 22:26:45Z, job <run id> signed in with the saved account at 22:32:53Z and run <run id> started at 22:34:01Z, reaching the application form (paused on five education questions, not on the account step); Track 185's merge <run id> preceded it.

## Refuted causes

- A password field the agent's selector misses (a new data-automation-id, a shadow or masked input, a confirm-password field). Evidence: signInToWorkday typed only after finding exactly one visible input[type="password"] (else "unexpected fields"); the capture 2026-12-05T02-16-42-795Z-workday-account shows one standard Password box; the same selectors signed in on globalhr.wd5 at 2026-12-05T01:45Z (job <run id>).
- A refused or wrong saved password. Evidence: the step failed while typing, before any submit; the same saved password signed in at 01:45Z.
- A CAPTCHA or other safeguard. Evidence: trace-job-2026-12-05T02-16-35-866Z-1 shows the visible-challenge read null (call@70220) and no hCaptcha or Turnstile frame (call@70222); the capture shows none.
- A fill that timed out on a covered or disabled box. Evidence: the trace's last call is at 02:16:40.98Z and the hold was saved by 02:16:42.6Z, under the 10 s fill timeout, so the fill returned and its read-back did not match.
