# Workday's planned-maintenance page was reported as no Workday application opened

Found 2026-11-28 in Track 97's triage of the board's blocker b03bc425248 ("No Workday application opened at <site>: Workday showed neither the application nor its closed-posting page").
Five automatic starts (run ids: none) stopped that way between 08:40 and 08:57 UTC on 2026-11-28: Camping World <run id>, Example Nonprofit <run id>, Example Brands <run id>, Hewlett Packard Enterprise <run id>, and Jabil <run id>.
Every workday-entry capture's address was `https://community.workday.com/maintenance-page`, and its visible text was "Workday is currently unavailable." / "Workday is performing planned maintenance during the following period:" / "November 27, 2026 at 11:00 PM PST - November 28, 2026 at 2:00 AM PST" / "We apologize for the inconvenience. … Otherwise, please check back later."
Cause: Workday's global planned-maintenance window (07:00–10:00 UTC) replaced every tenant's job page, and `enterApplication` waited 15 s for Apply and returned `missing`, a permanent "needs you" stop that no pass retries.
All five postings are open: Workday's public CXS job JSON answered 200 with canApply true for each on 2026-11-28.

Fix: `isWorkdayMaintenancePage` (`packages/browser/src/ats/workday.ts`) reads the maintenance page by its address or Workday's own words, and `enterApplication`'s landing loop returns `unavailable` when it shows.
`walkWorkday` (`packages/agent/src/workday-run.ts`) throws `SiteUnavailable` (`packages/agent/src/run-errors.ts`), which is not an `AutomaticRunStopped`.
`advancePipeline` (`packages/agent/src/pipeline-orchestrator.ts`) treats it as a wait for an automatic start and for an answered held run's continue: it logs "Automatic browser run waiting: …", reports the job under `waiting` with reason `site-unavailable`, holds nothing, skips nothing, saves no evidence, and the next pass tries again.
`packages/agent/scripts/pipeline-pass.ts` logs those waits and leaves them out of `waitingForSignIn`.

Regressions: the maintenance case in `testing-harness/browser-worker/workday.test.ts` (`pnpm test:browser-worker:fast`); the fixture's `maintenance` mode in `testing-harness/browser/fixtures/workday-entry.html`, read as `unavailable` by `testing-harness/browser/fixture-run.ts` (`xvfb-run -a pnpm test:browser:fixture`); and the start and answered-continue maintenance cases in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`).
Not verified live: a run during a later Workday maintenance window.
Not covered: a maintenance page met inside the account step or between fill and submit (including the auto-submit sweep's submit walk); none has been seen.

fixture: captured 2026-11-28 (the workday-entry captures' address and visible text; markup not captured; dates fictional)

## Refuted causes

- The five postings were closed. Evidence: Workday's public CXS job JSON answered 200 with canApply true for all five on 2026-11-28.
- A Workday security check blocked the entry. Evidence: workday-entry captures 2026-11-28T08-40-10-098Z (Camping World) through 2026-11-28T08-57-37-615Z (Example Brands) show community.workday.com/maintenance-page, no cloudflare_error page.
