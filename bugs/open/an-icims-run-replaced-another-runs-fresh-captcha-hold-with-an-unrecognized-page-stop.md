# An iCIMS run replaced another run's fresh CAPTCHA hold with an unrecognized-page stop

Found on the real workspace (board blocker b0e0294de8c, 2026-12-04): two Reyes postings whose addresses are on the employer's careers site (jobs <run id> and <run id>), each with an Apply leading to `careers-reyescocacola.icims.com/jobs/<n>/login`, ran one after the other in the same pass.
Job <run id> (run from 22:48:22Z) read iCIMS's email step in the content frame, ticked the privacy-policy box under the data-consent setting, clicked Next, and met an hCaptcha image challenge, so the host was held as `captcha` at 22:48:34Z (capture 2026-12-04T22-48-34-465Z-icims-account).
Job <run id> (run from 22:48:53Z) reached the same host 13 seconds after that hold and read the account screen about 1.1 seconds after the login page's DOMContentLoaded, which had taken 5 seconds: the page had no iCIMS content frame and no visible control, so the screen read as unrecognized, and its `unexpected` hold "the account step stopped (a page the agent does not recognize)" replaced the host's `captcha` hold (capture 2026-12-04T22-49-06-018Z-icims-account; run trace trace-job-2026-12-04T22-48-53-658Z).
The replaced hold kept all six Reyes jobs waiting on a manager-owned account stop and took the host out of the dashboard's CAPTCHAs tab, where the CAPTCHA was the candidate's to solve.

Cause:
- `ensureIcimsAccount` (`packages/agent/src/icims-account-service.ts`) checked only the never-retried hold kinds before reading the page; the pipeline's gate (`icimsAccountWait`) runs before a browser opens, and a posting on an employer careers site shows its iCIMS host only once its Apply is followed, so a hold written after the gate was driven past and replaced.
- `readIcimsAccountScreen` (`packages/browser/src/ats/icims-account.ts`) read the page once, so a career-site wrapper whose content frame was not drawn yet read as an unrecognized page.

Fix (Track 164):
- A start's account step checks the host's stored hold again with the gate's rule (`icimsHoldReason`, shared with `icimsAccountWait`) before reading the page; a held host throws its stored reason unchanged, so a CAPTCHA hold stays `captcha` and stays in the CAPTCHAs tab's "Account step"; a dashboard CAPTCHA session still takes a CAPTCHA hold, and a continue or submit sign-in is unchanged.
- A page with no iCIMS content frame and no visible control is read again every 500 ms for up to 15 seconds (`waitForIcimsContent`), and the step goes on once a screen shows; a page that stays empty holds with "iCIMS's sign-in form never appeared; the page showed no iCIMS frame and no form" instead of "a page the agent does not recognize".

Regressions: the `blank wrapper`, `late frame`, and `held for a CAPTCHA` scenarios of `pnpm test:browser:account-consent`, and "Track 164: keeps a CAPTCHA hold another run left on the iCIMS host after the pass checked it, typing nothing" in `testing-harness/browser-worker/account-consent.integration.test.ts` (`pnpm test:browser-worker:local`); all four fail on the old code.

fixture: captured 2026-12-04 (`testing-harness/browser/fixtures/icims-account-blank-wrapper.html`: the wrapper's structure and visible text from job <run id>'s capture and run trace, names and hosts fictional, no candidate values); its `frame=late` one-second delay is modelled.

Live steps pending (manager, after merge): clear the host's stale `unexpected` hold, requeue the Reyes jobs, run a `--skip-discovery` pass, and confirm that a CAPTCHA at the email step holds the host as `captcha` while the other Reyes jobs wait on it (CAPTCHAs tab, "Account step"), before moving this file to `bugs/resolved/`.
Not verified: whether iCIMS withholds its content frame from a browser it challenged seconds earlier, which would make the empty page the site's answer rather than a slow load; the content wait helps only a slow load, and the hold check keeps such a run from reaching a just-held host in either case.

## Refuted causes

- The page was an iCIMS account screen the agent does not know (a sign-in for an existing account, an email-verification notice or code, a "profile exists" page, a terms page, or an error). Evidence: capture 2026-12-04T22-49-06-018Z-icims-account holds only the career site's header and footer text, its screenshot shows an empty strip between them, and the `inspectIcimsIn` result in trace-job-2026-12-04T22-48-53-658Z found no visible control, email, password, code, box, or submit.
- A CAPTCHA showed on job <run id>'s page and the read missed it. Evidence: in trace-job-2026-12-04T22-48-53-658Z `findVisibleChallengeIn` returned null and the visible hCaptcha or Turnstile frame count was 0, and the screenshot shows no widget.
- iCIMS's content frame was present but on another host or still loading. Evidence: trace-job-2026-12-04T22-48-53-658Z shows one challenge read and one CAPTCHA-frame count for the screen read (the top document only) and no wait on a content frame's load state, which `icimsAccountFrame` makes for any frame named `icims_content_iframe`; job <run id>'s trace 30 seconds earlier (trace-job-2026-12-04T22-48-22-991Z) shows both reads and that wait.
- The career site's script error kept the frame from being drawn. Evidence: the same `header.js` TypeError ("Cannot read properties of null (reading 'addEventListener')") appears in trace-job-2026-12-04T22-48-22-991Z, whose content frame drew.
