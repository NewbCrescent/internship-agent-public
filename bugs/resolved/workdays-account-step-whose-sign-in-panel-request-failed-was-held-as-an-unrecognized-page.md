# Workday's account step whose sign-in panel request failed was held as an unrecognized page

Found 2026-12-04 in Track 150's triage of the board's blocker b3de953c2f5 ("Workday <site>: the account step stopped (a page the agent does not recognize)"), which held one application only by itself.
Zebra Technologies "2027 Summer Internship (US) – WLAN Engineer, Mobile Computing" (job <run id>, zebra.wd501) stopped that way on an automatic start (run id: none) at 2026-12-04T00:08Z; its workday-account capture is 2026-12-04T00-08-02-782Z-workday-account and its run trace trace-job-2026-12-04T00-07-40-797Z.
The capture's address was zebra.wd501's …/apply/applyManually, its challenge null, and its visible text only Workday's header and footer, the cookie banner, "Back to Job Posting", the job title, and the progress bar on "current step 1 of 8 Create Account/Sign In" with the seven later step names.
Its screenshot shows that progress bar above an empty panel holding only a loading dot.
The trace shows the job page loading at 1.87 s, Apply clicked at 4.00 s, Apply Manually clicked at 4.05–4.65 s, and the apply flow visible at 6.85 s on its Create Account/Sign In step.
At 6.88 s the page's own request to zebra.wd501's /wday/calypso/cxs/account/zebra/Zebra_careers/authproviders (the sign-in panel's sign-in methods) failed with "Failed to load resource: net::ERR_NETWORK_CHANGED", followed at once by the page error "TypeError: Failed to fetch" in candidate-experience-apply-flow.min.js, and zebra.wd501's own diagnostics log request failed the same way.
The adapter's 15 s wait for a password field or an account button ran out at 21.86 s, and every account read after it (sign-in content, dialog, password, challenge, hCaptcha or Turnstile frame, verification code, other providers, sign-in with email, create-account and sign-in controls, Apply, the job page, sign-out) found nothing, so the account service read the screen as "other".
`ensureWorkdayAccount` then held the host as `unexpected` ("a page the agent does not recognize") in the Workday accounts file, which blocks every later run on zebra.wd501 until the hold is cleared.
Cause: a transient network change made Workday's own sign-in panel request fail, so the panel never drew, and the agent read the blank Create Account/Sign In step as an unknown account screen and held the host instead of waiting.

Fix: `isWorkdayLoadFailure` (`packages/browser/src/ats/workday.ts`) reads a request to the page's own host that failed at the network level, neither cancelled (net::ERR_ABORTED) nor blocked (net::ERR_BLOCKED_BY_…); another host's failure never counts.
`workdayAccountStepBlank` (`packages/browser/src/ats/workday-account.ts`) reads the apply flow on its Create Account/Sign In step with nothing drawn: the account screen reads "other" and no password field, sign-in content, dialog, sign-in or create-account link, or form field in the flow shows.
`createWorkdayPage` keeps the page's failed requests (at most 50, in memory only), and `enterApplication` returns `account-load-failed` where it would have returned `sign-in` when, after its unchanged 15 s account-form wait, both hold.
`walkWorkday` (`packages/agent/src/workday-run.ts`) throws `SiteUnavailable` for it before the account service runs (no hold, no evidence, "Automatic browser run waiting: …", the next pass tries again), so no Workday host is held, also when it comes back after signing in.
A job that already waited that way three times in the last 24 hours is stopped on its next such entry with `WorkdayEntryStopped` ("…did not draw its Create Account/Sign In form because a request the page made to Workday failed (a network error) on N tries in a day…"), which saves workday-entry evidence and tells the candidate to apply in their own browser.
A blank account step with no failed request still goes to the account service and holds the host as an unknown screen, as before.
No reload, new wait, or timing allowance was added.

Regressions: the Track 150 case in `testing-harness/browser-worker/workday.test.ts` (`pnpm test:browser-worker:fast`); the fixture's `account-load-failed`, `account-blank`, and `account-failure-recovers` modes in `testing-harness/browser/fixtures/workday-entry.html`, served over a routed https address by `testing-harness/browser/fixture-run.ts` (`xvfb-run -a pnpm test:browser:fixture`); and the account-load wait and fourth-try stop cases in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`).
Not verified live: a run that meets a failed sign-in panel request again; Zebra's own next run after its holds are cleared only shows the page drawing normally.
Not covered: a failed request met after a verification link or a password reset inside the account service, a blank account step drawn late inside the walk, a failed request on entry before the flow (`missing`), and a 5xx answer instead of a network failure.
The new fixture scenarios add about 35 s of the adapter's real account-form waits to `browser-fixture-run`, whose harness timeout stays 600 s.

fixture: captured 2026-12-04 (the capture's visible text and screenshot and the trace's failed request address and error text; markup not captured)

## Refuted causes

- A new sign-in or create-account variant. Evidence: the trace's account reads at call@124–call@148 found no signInContent, dialog, password, sign-in method, provider, verification code, create-account or sign-in control, and the screenshot in 2026-12-04T00-08-02-782Z-workday-account shows an empty panel.
- A CAPTCHA or other site safeguard. Evidence: the challenge read was null at call@136, no hCaptcha or Turnstile frame showed at call@138, no cloudflare_error showed on any poll at call@100–call@112, and the capture's challenge is null.
- A verify-email interstitial or a consent page. Evidence: the flow's text read at call@130 holds only "Back to Job Posting", the job title, and the progress bar.
- Workday's planned maintenance or an error page. Evidence: the capture's address is zebra.wd501's /apply/applyManually, 00:08Z is outside the 07:00–10:00 UTC window, and errorContainer never showed.
- An HTTP 429 rate limit (Track 129). Evidence: trace-job-2026-12-04T00-07-40-797Z has no 429 answer; the failures are net::ERR_NETWORK_CHANGED with no HTTP status.
- Workday's content security policy blocked the panel. Evidence: every CSP message in the trace says "The policy is report-only", and the same messages appear on the job page, which drew.
