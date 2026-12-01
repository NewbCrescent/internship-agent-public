# iCIMS applications stop after the account step

With `INTERNSHIP_AGENT_ICIMS_ACCOUNTS=1` an automatic run creates or signs in
to the candidate's iCIMS account (2026-11-20), but the agent does not walk
iCIMS's multi-page application (Candidate Profile, Questions, Submit): no
structure past the email-first step has been captured, since the read-only
captures stopped there, and a guessed multi-page walker could click the wrong
control. The run stops once the application shows ("… but it does not fill
iCIMS's multi-page application yet …"), saves no run, and saves
`icims-application` evidence for the job (screenshot and redacted text,
`pnpm run:evidence --job <ref>`). Next step: an iCIMS adapter built from that
evidence, after which iCIMS could leave the approval-needed kinds.

Track 69 triage (2026-11-27): no `icims-application` evidence exists on the real workspace; every iCIMS host reached after the content-frame fix (nine hosts since 2026-11-24) showed an hCaptcha challenge at or after the email step, which the agent never solves, and hq-lifeway holds on a bare "I accept", so no run has reached the application and no walker can be built from evidence yet.
The blank Garmin login pages (about 07:35 UTC daily, 2026-11-25 to 2026-11-27) are not fixed here: the time pattern points to the site, not to reading too early, and no capture shows the frame drawing later.

Track 114 (2026-11-30): the dashboard's CAPTCHAs tab can now take the account step with the candidate solving iCIMS's CAPTCHA in the live view of the agent's browser, so the first such session reaches iCIMS's application and saves the first `icims-application` capture, with the content frame's text beside the top document's.
That capture is what an iCIMS application walker needs; the stop itself stays, so Lutron's applications are still not submitted.

Track 115 (2026-11-30): the agent now walks iCIMS's application after the account step instead of stopping (`packages/browser/src/ats/icims-application.ts`, `packages/agent/src/icims-application-run.ts`, `docs/technical/09-resumes-and-browser-sessions/082-icims-applications-track-115.md`).
It reads the application in iCIMS's same-host content frame, fills each page from saved answers with the existing planner, clicks only each page's forward control (never Finish Later, Save as Draft, an upload-source button, Submit Profile, or any submit), pauses on anything it cannot answer, holds on anything it cannot tell (a nested forms-packet frame, an already-applied notice, a confirmation before the submit, a password, an unknown control), and saves a several-page run at the page showing the final Submit.
Round 2 (2026-12-01): a page showing the final Submit beside another submit control such as Submit Profile is held instead of saved as the submit page, and the submit click goes only to the control the walk tagged as the final submit, not the generic first submit-word pick (`testing-harness/browser-worker/icims-application.test.ts` and the `profile-submit` and `button-submit` scenarios of `pnpm test:browser:icims-application` fail on the round-1 code).
Continue and submit sign in again only with the account the agent created for the host (`signInOnly`), and a sign-in CAPTCHA is handed to the candidate in a CAPTCHA session or held as a `site-challenge` pause.
iCIMS stays approval-needed and outside the captured-confirmation kinds, so an auto-submit policy submit clicks only the final Submit and is held as a possible submission until a receipt check.
Regressions: `pnpm test:browser:icims-application` (real Chromium), `testing-harness/browser-worker/icims-application.test.ts` (`pnpm test:browser-worker:fast`), `testing-harness/browser-worker/icims-application-run.integration.test.ts` (`pnpm test:browser-worker:local`; its first case fails on the old code, which stopped), and the updated Track 114 cases in `testing-harness/agent/captcha-session.integration.test.ts`.
fixture: modelled
The application fixture (`testing-harness/browser/fixtures/icims-application.html`) is modelled from iCIMS's public candidate guide (community.icims.com) and open-source autofill reports (github.com/Jamalfox85/application-autofiller PRs 92, 105, and 122; github.com/enricai/barnacle issues 737, 742, and 743), since no `icims-application` capture exists yet.
It stays open until a live run on a real iCIMS host (Lutron first) reaches the submit page and a receipt or captured confirmation confirms the shape.
