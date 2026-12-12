# Oracle's email step ran on Paycom's Getting You Started step

Roto's Creative Developer Intern run (job <run id>, a Paycom posting at `paycomonline.net/v4/ats/web.php/portal/<portal>/jobs/141319`) stopped on 2026-11-28 at 05:08 UTC with "Oracle Cloud HCM at paycomonline.net: its email step did not show the expected email box and Next button, so nothing was typed."
Its stop capture (`applications/d9575d3e-a0d1-45bd-98b7-13511b62d38e/stop-evidence/2026-11-28T05-08-13-114Z-job-step-transition/`, real workspace, read with `pnpm run:evidence --job <run id> --profile real`) shows Paycom's "Getting You Started" dialog (Legal First Name, Legal Last Name, Email Address, Confirm Email, "Continue To Application", Sign In / Create Account) and no upload.

Cause: `passOracleEmailStep` (`packages/agent/src/oracle-email-step.ts`) took Oracle's email step whenever `siteWallReason` named a wall and the page had Oracle's steps.
Since Track 77, `siteWallReason` (`packages/browser/src/site-navigation.ts`) also names Paycom's Getting You Started step, and every generic page has Oracle's steps (`createApplicationPage`), so on Paycom the Oracle `submitEmail` ran, read the screen as "other", and its "unexpected" stop pre-empted the orchestrator's Paycom stop.

Fix (Track 120): the Oracle email step is taken only on an Oracle Candidate Experience address (`isOracleCandidateExperienceUrl`), so another site's wall keeps its own stop.

Regression: `pnpm test:browser-worker:oracle` (Track 120, "leaves Paycom's Getting You Started step to its own stop"): an automatic run on a Paycom page with the four captured labels stops with Paycom's exact reason, and Oracle's `submitEmail` is never called; it fails on the old code with the Oracle email-step text.

fixture: captured 2026-11-28 (labels from Roto's stop capture)

Result after the fix: the run holds with Paycom's own reason (`bugs/resolved/paycom-applications-start-with-a-getting-you-started-step-the-agent-does-not-take.md`).

## Refuted causes

- Roto's posting moved to Oracle Cloud HCM. Evidence: the capture's URL is paycomonline.net/v4/ats/… and its text is Paycom's Getting You Started dialog.
- The Paycom wall did not recognize the dialog. Evidence: the capture shows Confirm Email and no upload, which siteWallReason's Paycom branch matches; the Oracle text is reachable only through passOracleEmailStep.
