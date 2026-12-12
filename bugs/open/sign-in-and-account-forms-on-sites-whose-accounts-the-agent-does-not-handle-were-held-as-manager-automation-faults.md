# Sign-in and account forms on sites whose accounts the agent does not handle were held as manager automation faults

Found 2026-12-12 (Track 232, from the board's needs-fix blocker bd7567c4836).
Job ids are the first eight characters; no saved value is recorded here.

Total Quality Logistics' Software Development Intern (Summer 2027) posting, job <run id>, stopped on an automatic run on 2026-11-26 with "The application site asks you to sign in or create an account first. Do that in the agent's browser, then start the run yourself."; its AI Product Intern posting, job <run id>, stopped the same way that day and was later not pursued for the target.
Both stops came before any run was saved, and neither job has a stop capture or trace.
The postings' stored links are on `tql.avature.net`, which moves to `careers.tql.com` on the same path; the posting page's only Apply entry is "Apply now" to Avature's `/en_US/TQLexternalcareers/ApplicationMethods?jobId=<id>` page (read-only GET of the public posting page, 2026-12-12).
So the career site is Avature, whose accounts the agent neither creates nor signs in to; the agent handles accounts only on Workday and iCIMS sites.
Cause: `startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) stops an automatic run on any page with a password box, which is right, but `observeApplicationHolds` (`packages/agent/src/application-holds.ts`) read the stop like every other job-level "needs you" stop as a manager-owned automation fault, and `stopReasonCategory` (`packages/agent/src/pipeline-scoreboard.ts`) filed it as "needs a fix".
Its advice "Do that in the agent's browser" could not be followed either: nothing opens the agent's browser for such a site (bugs/open/sign-in-choices-stops-ask-for-a-sign-in-that-nothing-opens-the-agents-browser-for.md).

Fix (Track 232): `accountFormStopReason` (`packages/domain/src/account-form-stop.ts`) words the stop with the host, "(Avature)" for `*.avature.net`, and the posting to apply from in the candidate's own browser, and `isAccountFormStop` reads it and the older wording, so the job-level hold is a candidate-owned `account-stop` and the board files it as "needs the candidate".
The same form on a Workday or iCIMS host keeps its own wording and stays a manager-owned fault, since the agent's account step should have taken it there.
The agent still types nothing into such a form, never signs in to the candidate's accounts, and creates no Avature account; auto-submit is unchanged.
Regressions: `testing-harness/domain/account-form-stop-track232.test.ts` (`pnpm test:domain`), `testing-harness/agent/account-form-stop-track232.integration.test.ts` (`pnpm verify:feature -- scoreboard`), and `testing-harness/browser-worker/account-form-stop-track232.integration.test.ts` (`pnpm verify:feature -- browser`).

Not verified:
- What TQL's `ApplicationMethods` page shows to a signed-out browser was not captured (the clearance allowed one GET, used on the posting page); the stop records only that its recognized fields included a password box.
- Whether that page also offers a guest or no-account entry: `hasApplicationFields` counts a login form's email box as an application field, so the site walker (`advanceToApplicationForm`) does not look for a guest entry on a page with a login form; a capture of the page would settle it.
- A live run on job <run id> after the change; the existing hold is reclassified on the next hold refresh.

Open: listing these stops on the Sign-ins tab (Track 155) would let the candidate sign in or create the account in the agent's browser and have the next pass start the application again; that is a separate change.

fixture: modelled (the stop text and job records read read-only from the real workspace on 2026-12-12 and the posting page's Apply link captured 2026-12-12; the login form's controls in the tests are modelled; names and hosts in the tests are fictional)

## Refuted causes

- TQL applies through Workday or iCIMS, whose account handling did not engage. Evidence: the 2026-12-12 read-only GET of job <run id>'s stored link moved from tql.avature.net to careers.tql.com, whose only Apply entry leads to Avature's ApplicationMethods page on the same host; no Workday or iCIMS host appears in the job record or the page.
- The agent has Avature account handling that should have run. Evidence: `rg -i avature` finds Avature only in discovery (`packages/agent/src/posting-page-sources.ts`) and `mail-outcomes.ts`; packages/browser/src/ats has no Avature adapter.
- The posting is closed. Evidence: the 2026-12-12 GET returned the posting page (HTTP 200) with its "Apply now" entry.
