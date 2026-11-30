# Oracle section pages were read before their form was drawn

Two runs on 2026-11-27 (pass 28) stopped with "No application form was found
at …/job/<id>. It may sit behind an Apply button": Stantec (…/sites/CX_1/job/1009005)
and Corvane's AI Building Intern (…/sites/CX_1001/job/11324). Both stop
captures are already past the Apply button, at `/apply/section/1`:
Stantec's 1.7 s after the email step's consent event, with the
`apply-flow-page--one-page` region showing the "Import your profile" block
drawn and the "Contact Information" block's `apply-flow-block__form-list`
still empty (the page text lists every section heading down to SUBMIT);
Corvane's with an empty `<div class="apply-flow-page"></div>` (no email
step: the agent's browser profile already had an Oracle session there) and a
hidden "You're all set!" checklist dialog. `recognizeCurrentForm` waits only
until any control count is steady for 1 s, which the early import box (or
the chatbot's box) satisfies, so the form was read empty.

Fix (Track 63): `oracle.formReady` (`packages/browser/src/ats/oracle-apply.ts`)
waits, up to 30 s, until the section shows visible form controls outside
the import box and the chatbot, the same count three reads in a row, and
`passOracleEmailStep` (`packages/agent/src/oracle-email-step.ts`) calls it
after the email or code step leads to the form and when a run opens at a
section page directly, before the form is recognized. A form that never
draws still meets the existing no-form stop, now after waiting.

Regressions: `pnpm test:browser:oracle-apply` scenarios (13) and (14) (a
section drawn 2.5 s late after the email step, and opened directly) and
`pnpm test:browser-worker:oracle` (a run opened at a section whose controls
show only after formReady); each fails on the old code.

fixture: modelled (markup from the 2026-11-27 stop captures; the draw delay is modelled)

Open until a live run confirms both postings reach their forms.

Track 102 (2026-11-28): Carnival's Oracle job 14495 (<run id>, sites/CX_4001) stopped the same way on 2026-11-25 at 12:14 UTC, 1.2 s after its email step's consent event (no capture: it predates stop evidence).
The three holds (Carnival, Corvane 11324, Stantec 1009005) predate Track 63's merge (<run id>, 2026-11-27 03:30 UTC) and were never retried after it.
Under Track 63's code, Corvane's job 11153 on the same host reached its form through the email step on 2026-11-28 and 2026-11-29 (paused on questions), so the three jobs are requeued with Track 63's recheck.
Still open until a live run on these jobs reaches their forms.

Confirmed live 2026-11-29 (Track 107, read-only real database): after the Track 102 requeue, Carnival job <run id> (run <run id>, 05:14Z), Corvane job <run id> (run <run id>, 04:31Z), and Stantec job <run id> (run <run id>, 04:37Z) reached their Oracle forms and paused on the forms' questions (`pnpm run:questions --run <id> --profile real`), not with "No application form was found".

## Refuted causes

- A closed posting. Evidence: both captures are at /apply/section/1 under the "Job application form" heading; Stantec's lists the application's sections down to SUBMIT.
- An Apply button that was not followed. Evidence: both captures are already past it at /apply/section/1.
- Track 102: the three postings were closed. Evidence: Oracle's public recruitingCEJobRequisitionDetails API answered each requisition on 2026-11-28 (Carnival 14495 posted until 2026-12-03; Corvane 11324 and Stantec 1009005 with no end date).
