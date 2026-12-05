# Oracle's accept-only cookie banner covered the email step's Next button at the submit walk

Worthington Enterprises AI Intern (job `<run id>`, run `<run id>`, Oracle Cloud HCM at `fa-eygo-saasfaprod1.fa.ocs.oraclecloud.com`): the policy submit approved at 2026-12-05T02:13:53Z failed at 02:14:11Z with "the email step's Next button could not be clicked; nothing was submitted".
In trace `trace-ddc8e062-bacd-4a68-ae77-b5e29fb2bff5-2026-12-05T02-13-54-066Z.zip`, `call@65749` lists the banner's only controls as "Learn more" and "ACCEPT".
In the same trace, `call@65751` (click Next) reports the button "visible, enabled and stable", then `.cookie-consent__pulse` inside `.cookie-consent-modal` intercepts pointer events until the 10 s timeout.
`packages/browser/src/cookie-consent.ts` never clicks an accept-only banner, so Track 126's fix for Cantor's "I DECLINE" banner does not cover this shape.
The fills at 01:13Z and 01:37Z passed the same email step, so the banner is intermittent or appears late.
The failure is thrown before the run is marked submitting (`packages/agent/src/browser-orchestrator.ts`, the Oracle email step stopped), so nothing reached the site.
Open question for the manager: whether the agent may click ACCEPT on a cookie banner that blocks the application, which sits near the scope of `INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT`; it is a policy decision and not fixed here.
No fix in Track 176; the run is reported as held by the sweep (bugs/open/runs-the-auto-submit-sweep-would-not-take-were-left-at-the-submit-step-without-a-held-reason.md).

fixture: none yet (no fix; evidence captured 2026-12-05 from the run trace)

## Refuted causes

- The Cantor "I DECLINE" shape Track 126 handles. Evidence: `call@65749` lists no reject control.
- Next was disabled or missing. Evidence: `call@65751` "element is visible, enabled and stable" before the interception.
