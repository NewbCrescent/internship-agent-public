# Sign-in-choices stops ask for a sign-in that nothing opens the agent's browser for

Found 2026-12-04 (Track 153).
The stop for a page that offers only sign-in choices said "Sign in at <host> in the agent's browser, then start the run yourself." (`signInChoicesReason`, `packages/agent/src/browser-orchestrator.ts`); nine Microsoft jobs are held on it at apply.careers.microsoft.com.
Only Workday sites (`connectWorkdaySite`, the dashboard's Workday page) and Handshake (`connectHandshake`) have a window that opens the agent's persistent browser profile for the candidate to sign in.
A candidate-started run (the dashboard's Start run, `startBrowserRunAction`) stops on the same page with the same reason and closes its page in `startBrowserRun`'s `finally`, so it gives no chance to sign in.
So the candidate has no supported way to follow the instruction, and the held jobs cannot continue.
A fix would add a sign-in window for such a host, like Workday's, recorded in `browser_sessions`, and let the start step wait for that host instead of spending a run on each new posting there; the agent would still never sign in itself.

Fix (Track 155, not yet confirmed live):
The dashboard's Sign-ins tab (`/sign-ins`, `apps/dashboard/app/sign-ins/`) lists the hosts held by a sign-in-choices stop (`listSignInHolds`, `packages/agent/src/sign-in-holds.ts`) and starts a sign-in session (`startSignInSession`, `packages/agent/src/sign-in-session.ts`) that streams the agent's persistent profile at the stop page to the tab, where the candidate signs in themselves; only the candidate's clicks, keys, and text reach the page, and nothing is logged or stored.
The session ends by itself once the host shows an application form (a visible password field never counts as the form) and records `signin:{host}` in `browser_sessions` (migration 0039).
After a confirmed sign-in, `requeueSignInHolds` logs a retry event on each held job at the host, so the next pass starts it again.
The start step waits on a held host with no confirmed session since its newest stop (`signInWaitHosts`), so a new posting there is held on the same sign-in instead of spending a run, and a stop in a pass adds its host for the rest of that pass.
The stop's second sentence now reads "Sign in at <host> in the agent's browser from the dashboard's Sign-ins page; the next pass then starts it again."
Regressions: `pnpm test:agent:pursuit` ("sign-in-choices hosts (Track 155)"), `pnpm test:agent:sign-in:local`, `pnpm test:browser:sign-in-session`, and `pnpm test:db`.
Live check: open the dashboard's Sign-ins tab, press Sign in for apply.careers.microsoft.com, sign in with the candidate's own account in the streamed page, confirm the session ends connected with the held applications requeued, and confirm the next pass (`pnpm pipeline:run --skip-discovery` or the doorbell's) starts the held Microsoft jobs on the application form instead of stopping on the sign-in choices again.

fixture: modelled (the sign-in page text from the 2026-12-04 captures; Microsoft's signed-in application form, its sign-in redirect or popup, and whether its session survives a browser restart are modelled, not captured)

## Refuted causes

- The dashboard's Start run lets the candidate sign in first. Evidence: `startBrowserRun` throws the sign-in-choices reason on a candidate-started run before saving a run and closes the page in its `finally` (packages/agent/src/browser-orchestrator.ts).
- The Workday sign-in window can be pointed at Microsoft Careers. Evidence: `connectWorkdaySite` accepts only a site key from `listWorkdaySites`, built from Workday posting addresses (`parseWorkdayUrl`), and its sign-in check asks Workday's own job endpoint (packages/agent/src/workday-session-service.ts).
- A visible sign-in window like Workday's would let the candidate sign in. Evidence: the production dashboard service runs under xvfb-run (packages/agent/src/dashboard-schedule.ts, Track 113), WSLg is off on the PC, and the candidate reaches the dashboard over the tailnet from another machine, so such a window opens on a virtual screen nobody sees.
