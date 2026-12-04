# Sign-in-choices stops ask for a sign-in that nothing opens the agent's browser for

Found 2026-12-04 (Track 153).
The stop for a page that offers only sign-in choices says "Sign in at <host> in the agent's browser, then start the run yourself." (`signInChoicesReason`, `packages/agent/src/browser-orchestrator.ts`); nine Microsoft jobs are held on it at apply.careers.microsoft.com.
Only Workday sites (`connectWorkdaySite`, the dashboard's Workday page) and Handshake (`connectHandshake`) have a window that opens the agent's persistent browser profile for the candidate to sign in.
A candidate-started run (the dashboard's Start run, `startBrowserRunAction`) stops on the same page with the same reason and closes its page in `startBrowserRun`'s `finally`, so it gives no chance to sign in.
So the candidate has no supported way to follow the instruction, and the held jobs cannot continue.
A fix would add a sign-in window for such a host, like Workday's, recorded in `browser_sessions`, and let the start step wait for that host instead of spending a run on each new posting there; the agent would still never sign in itself.

fixture: captured 2026-12-04 (the stop events and job-level no-form captures of the Microsoft jobs, read read-only from the real workspace)

## Refuted causes

- The dashboard's Start run lets the candidate sign in first. Evidence: `startBrowserRun` throws the sign-in-choices reason on a candidate-started run before saving a run and closes the page in its `finally` (packages/agent/src/browser-orchestrator.ts).
- The Workday sign-in window can be pointed at Microsoft Careers. Evidence: `connectWorkdaySite` accepts only a site key from `listWorkdaySites`, built from Workday posting addresses (`parseWorkdayUrl`), and its sign-in check asks Workday's own job endpoint (packages/agent/src/workday-session-service.ts).
