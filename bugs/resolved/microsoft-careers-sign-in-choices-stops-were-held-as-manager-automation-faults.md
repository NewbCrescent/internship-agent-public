# Microsoft Careers sign-in-choices stops were held as manager automation faults

Found 2026-12-04 (Track 153, from the board's needs-fix blocker ba92c2d5ed9).
Job ids are the first eight characters; no saved value is recorded here.

The blocker "No application form was reached at <site> the page shows only sign-in choices (…), and the agent does not sign" held nine Microsoft jobs as manager-owned automation faults: <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, and <run id> (stops from 2026-11-28 to 2026-12-04); <run id> and <run id> stopped the same way and were later not pursued for the target.
Each stop came from the agent's own browser profile on an automatic run, before any run was saved, at https://apply.careers.microsoft.com/careers/apply?pid=<posting id>.
All eleven job-level no-form captures hold the same page text: "Select a method below to Sign in. This allows you to access your profile or begin a new application. If you don't already have an account, you can create one during the Sign in process.", with "Sign in using Microsoft", "Sign in using LinkedIn", "Sign in using Google", "Sign in using Facebook", and "First time here? Create an account".
Cause: `observeApplicationHolds` (`packages/agent/src/application-holds.ts`) read every job-level "Automatic browser run needs you:" stop as a manager-owned automation fault, and `stopReasonCategory` (`packages/agent/src/pipeline-scoreboard.ts`) filed this one as "needs a fix", although the agent never signs in to third-party accounts or creates the site's account, so only the candidate's own sign-in at the site clears it.

Fix (Track 153): `isSignInChoicesStop` makes such a stop's job-level hold a candidate-owned `account-stop`, so the pipeline audit no longer hands it to the manager, and the board files it as "needs the candidate"; the stop text, its capture, and the run are unchanged, and the agent still never signs in.
`signInChoicesReason` (`packages/agent/src/browser-orchestrator.ts`) gives the stop's text as a pure function, so the test builds the stop from the code's own words.
Regression: the Track 153 case in `testing-harness/agent/pipeline-scoreboard.integration.test.ts` (`pnpm test:agent:scoreboard`).

Not fixed here:
- Nothing opens the agent's browser for the candidate to sign in at apply.careers.microsoft.com (bugs/open/sign-in-choices-stops-ask-for-a-sign-in-that-nothing-opens-the-agents-browser-for.md).
- Each new Microsoft Careers posting still spends one automatic run reaching the same sign-in page before it is held.

fixture: captured 2026-12-04 (stored stop events and job-level no-form captures of the eleven jobs, read read-only from the real workspace; the test uses the code's own stop text with a fictional host)

## Refuted causes

- The page offers a guest or no-account application that the agent missed. Evidence: all eleven captures (2026-11-28 to 2026-12-04) have identical text whose only controls are "Sign in", "Sign in here" (careerhub.microsoft.com, for employees), the four "Sign in using <provider>" buttons, and "Create an account"; the page says signing in is how to "begin a new application" and that an account is created "during the Sign in process".
- The posting applies through another ATS host. Evidence: every Microsoft job record has only its apply.careers.microsoft.com/careers/job/<id> address (no external application or careers address), and the captures' only frames are a hidden reCAPTCHA anchor and a hidden login.microsoftonline.com frame (real database and captures, read-only, 2026-12-04).
- The agent's browser was already signed in and the stop misread the page. Evidence: the captures come from the agent's own persistent profile on automatic runs and show the signed-out sign-in page, and browser_sessions holds no Microsoft entry.
