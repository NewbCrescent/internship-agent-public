# Oracle's accept-only cookie banner covered the email step's Next button at the submit walk

Worthington Enterprises AI Intern (job `<run id>`, run `<run id>`, Oracle Cloud HCM at `fa-eygo-saasfaprod1.fa.ocs.oraclecloud.com`): the policy submit approved at 2026-12-05T02:13:53Z failed at 02:14:11Z with "the email step's Next button could not be clicked; nothing was submitted".
The evidence is trace `trace-ddc8e062-bacd-4a68-ae77-b5e29fb2bff5-2026-12-05T02-13-54-066Z.zip`.
In it, `call@65713` (the cookie check at the start of `submitEmail`, before the email is typed) and `call@65749` both list the banner's only controls as "Learn more" and "ACCEPT".
`call@65749` runs only when `visiblePointIn` found no uncovered point of Next.
`call@65751` clicks Next with no position, reports the button "visible, enabled and stable", then `.cookie-consent__pulse` inside `.cookie-consent-modal` intercepts pointer events until the 10 s timeout.
The fills at 01:13Z and 01:37Z passed the same email step, and Track 120's 2026-12-01 capture found Next only partly covered, so how much of Next the notice covers varies between loads.
Nothing reached the site: the failure is thrown inside `submitEmail`, before the run is marked submitting (`packages/agent/src/browser-orchestrator.ts`, the Oracle email step stopped).

Cause: `packages/browser/src/cookie-consent.ts` never clicks an accept-only notice, and `clickVisible` (`packages/browser/src/ats/oracle-apply.ts`) had no way past a notice covering all of Next.

Decision (the manager, 2026-12-05): the candidate gave the manager full authority over approvals and set `INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT=1` ("I want it to be a permissible as possible").
Under that setting the agent may accept a cookie or privacy consent notice that blocks the application only when the notice offers no reject, decline, or "necessary only" control; such acceptance is data-processing or privacy consent required to apply, inside the setting's scope.
When a reject or necessary-only control exists it is still used (Track 126); a marketing or newsletter opt-in is never accepted; with the setting off nothing is accepted and the step stops as before.
Each acceptance is logged on the run's timeline with the exact button text and the notice's heading.
This is not an access-control bypass: the notice is a consent prompt, not a CAPTCHA or sign-in.

Fix (Track 178): on Oracle's email step (Next) and code step (Verify), a cookie notice blocks the step when `visiblePointIn` finds no uncovered point of the control, or a click on it was refused, while a cookie notice is on top of it (`coveredByCookieNoticeIn`).
`clickVisible` then dismisses the notice with `dismissCookieConsent`: reject, necessary-only, and close come first (`chooseConsentControl`, unchanged); only with `acceptOnly` (the data-consent setting, passed by `passOracleEmailStep` in `packages/agent/src/oracle-email-step.ts`) is the notice's plain accept control clicked (`chooseAcceptOnlyControl`), never when the control or the notice reads as an opt-in (`cookieNoticeOffersOptIn`).
A refused click is retried once, only after the covering notice was dismissed.
Each acceptance is logged as "Accepted data consent: '<button>' on the cookie notice "<heading>" covering the email step's Next (Oracle Cloud HCM email step at <host>; the notice offered no reject, necessary-only, or close choice). Notice text: '<text>'".
Every other path (the Apply entry, site navigation, the application page) still never accepts.

Regressions: `pnpm test:browser-worker:fast` (the Track 178 `chooseAcceptOnlyControl` and `cookieNoticeOffersOptIn` cases), `pnpm test:browser-worker:oracle` (agent wiring: `acceptOnly` mirrors the setting, the timeline line, the setting-off stop), and `pnpm test:browser:oracle-apply` scenarios (33)–(36) ((33), (35), and (36) fail on the old code; (34) guards the setting-off stop).

Run <run id>: the sweep keeps refusing it (its policy approval was attempted), `pnpm pipeline:retry` refuses it (one of its questions was answered for this run only) and `--reopen-unsubmitted` refuses it (it is awaiting approval), so the only path is the candidate's own "Approve submission" and "Submit" on its application page; no re-approval exception was added.

Kept in `bugs/open/` until a live Oracle run logs an accepted notice and passes the email step.

fixture: modelled (the accept-only notice's markup and Learn more / Accept controls captured 2026-12-01 in oracle-ce-easy-apply.html; the ACCEPT text and the pulse's interception from trace call@65749 and call@65751 of 2026-12-05; the covering geometry, the late reveal, and Oracle remembering the choice modelled)

## Refuted causes

- The Cantor "I DECLINE" shape Track 126 handles. Evidence: `call@65749` lists no reject control.
- Next was disabled or missing. Evidence: `call@65751` "element is visible, enabled and stable" before the interception.
- A notice drawn only after the email step began (the Cantor late-banner shape, Track 126 scenario 30). Evidence: trace-ddc8e062-bacd-4a68-ae77-b5e29fb2bff5-2026-12-05T02-13-54-066Z call@65713, before the email was typed, already lists "Learn more" and "ACCEPT".
- Track 120's partly covered Next, clickable at a free point. Evidence: the same trace, call@65749 (the fallback that runs only when visiblePointIn returns null) and call@65751, whose click carries no position.
