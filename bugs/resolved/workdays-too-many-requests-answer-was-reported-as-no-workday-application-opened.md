# Workday's too-many-requests answer was reported as no Workday application opened

Found 2026-12-02 in Track 129's triage of the board's blocker b03bc425248 ("No Workday application opened at <site>: Workday showed neither the application nor its closed-posting page"), which held two applications only by itself.
Eli Harbor and Company "Technology Intern" (job <run id>, employer-a.wd115) stopped that way at 2026-12-02T13:15:39Z; its workday-entry capture is 2026-12-02T13-15-35-486Z-workday-entry and its run trace trace-job-2026-12-02T13-15-15-292Z.
Walmart "Summer 2027 Intern:: Software Engineer II" (job <run id>, walmart.wd504) stopped that way at 2026-12-02T11:17:07Z; its workday-entry capture is 2026-12-02T11-17-07-391Z-workday-entry and its run trace trace-job-2026-12-02T11-16-43-062Z.
Both were automatic starts (run ids: none), held as manager-owned automation-fault job holds.
Harbor's capture had the job page's address, empty visible text, and no challenge; its screenshot showed only Workday's two loading dots.
Harbor's trace shows the job page loading at 3.6 s, then HTTP 429 answers for employer-a.wd115's favicon.ico and its /wday/cxs/employer-a/CMP/approot request, after which the page's text stayed empty through the whole 15 s landing wait.
Walmart's trace shows the job page drawing Apply (adventureButton) at 2.55 s and the run clicking Apply and Apply Manually; then walmart.wd504 answered HTTP 429 for its logo asset, the job's /wday/cxs/…/job/… request, /wday/cxs/walmart/WalmartExternal/userprofile, and /wday/calypso/cxs/jobdetails/…/info, and the page threw "SyntaxError: Unexpected token '<', "<!DOCTYPE "... is not valid JSON" (an HTML 429 body).
Walmart's capture was on …/apply/applyManually with only Workday's header and footer text ("Skip to main content", "Sign In", "Search for Jobs", "© 2026 Workday, Inc.") and an empty main area.
Cause: Workday's career site answered the agent's browser HTTP 429 (too many requests), so its client-rendered page never drew, and `enterApplication` read the page that never drew as `missing`, a permanent "needs you" stop that no pass retries.

Fix: `isWorkdayRateLimited` (`packages/browser/src/ats/workday.ts`) reads a 429 from the page's own host (another host's 429 never counts), and `createWorkdayPage` collects the 429 addresses from the page's responses and its navigation and resource timings, so `enterApplication` returns `rate-limited` where it would have returned `missing`, both on the job page and after Apply Manually.
`walkWorkday` (`packages/agent/src/workday-run.ts`) throws `SiteUnavailable` for it, the same wait as Workday's planned-maintenance page (no hold, no evidence, "Automatic browser run waiting: …", the next pass tries again), also when the 429 comes after signing in.
A job that already waited that way three times in the last 24 hours is stopped on its next rate-limited entry with `WorkdayEntryStopped` ("…rate-limited the agent's browser (HTTP 429, too many requests) on N tries in a day…"), which saves workday-entry evidence and tells the candidate to apply in their own browser; the agent never works around the limit.
The scoreboard (`packages/agent/src/pipeline-scoreboard.ts`, `RATE_LIMITED`) files a wait or stop that says a site rate-limited the agent's browser as "site safeguard".

Regressions: the Track 129 case in `testing-harness/browser-worker/workday.test.ts` (`pnpm test:browser-worker:fast`); the fixture's `rate-limited`, `rate-limited-apply`, and `rate-limited-recovers` modes in `testing-harness/browser/fixtures/workday-entry.html`, served over a routed https address by `testing-harness/browser/fixture-run.ts` (`xvfb-run -a pnpm test:browser:fixture`); the rate-limited wait and fourth-try stop cases in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`); and the two rate-limit category cases in `testing-harness/agent/pipeline-scoreboard.integration.test.ts` (`pnpm test:agent:scoreboard`).
Not verified live: an automatic run on either job after the change; whether the limit is transient (the waits) or lasting (the stop) on these hosts; what triggered it (the agent's same-host traffic before each run was one discovery read).
Not covered: a 429 met inside the account step or between fill and submit.
The new fixture scenarios add about 35 s of the adapter's real waits to `browser-fixture-run`, which already ran about 350 s, so its harness timeout is 600 s (`testing-harness/manifest.mjs`).

fixture: captured 2026-12-02 (the run traces' 429 response addresses and statuses and the captures' address and visible text; markup and response bodies not captured)

## Refuted causes

- The postings were closed. Evidence: trace-job-2026-12-02T11-16-43-062Z shows Walmart's job page drawing Apply (adventureButton) before the 429s, and the 2026-12-02 discovery trace read Harbor's posting in full at 13:11:04Z (pass <run id>), four minutes before the run.
- A Workday security check (Cloudflare) blocked the entry. Evidence: both traces read no visible cloudflare_error and no challenge on every poll, and both captures have challenge null.
- Workday's planned maintenance. Evidence: both captures' addresses are on the tenant hosts, not community.workday.com/maintenance-page, and the stops (11:17 and 13:15 UTC) fall outside the 07:00–10:00 UTC window.
- A saved draft's Continue Application (Track 70). Evidence: neither page drew any button in Apply's place; Walmart's drew Apply itself, which the run clicked.
