# Workday security checks and the one-graduation-profile stop were filed as needs a fix

Found 2026-12-02 (Track 131, from the board's needs-fix blockers b5fdeaa8537 and beab644d4d9).
Job ids are the first eight characters; no saved value is recorded here.

Causes:
1. b5fdeaa8537 "<company>'s Workday showed a security check instead of the application at <site>" held three jobs: Carnegie Mellon University <run id> and <run id> (two cmu.wd115 career sites, 2026-11-30) and Harbor <run id> (employer-a.wd115, 2026-11-27).
Each stop's workday-entry capture shows only Workday's "Security Check" page with a Support ID: Workday's bot protection, which the agent never solves or bypasses.
`stopReasonCategory` (`packages/agent/src/pipeline-scoreboard.ts`) filed a stop as a site safeguard only when it named a CAPTCHA, DataDome, Turnstile, Cloudflare, or a bot check, so the security check fell to "needs a fix".
2. beab644d4d9 "<company> already received your N profile" held Point72 <run id>.
Nothing on Point72's site said so: it is the agent's own one-graduation-profile-per-company rule (`yearHoldMessage`, `packages/agent/src/company-policy.ts`), since Point72's earlier automatic runs (<run id> and <run id>, still paused on the candidate's questions, none submitted) fixed the 2028 profile and this form asked for a transcript, which would send the 2029 profile.
`observeApplicationHolds` (`packages/agent/src/application-holds.ts`) read every job-level "Automatic browser run needs you:" stop as a manager-owned automation fault, so this company-limit outcome showed as "needs a fix" and `--verified-hold` could release it, while the company cap at the same step is a ruled-out reason with no hold.

Fix (Track 131): the board files a stop that names a security check as a "site safeguard" (the hold stays the manager's job-level hold that the CAPTCHAs tab lists as nothing to solve; nothing is retried or bypassed).
The one-graduation-profile stop (`isYearHoldStop`) holds nothing, like the company cap: it is off the board, not a `--verified-hold` target, counted in the scoreboard funnel as ruled out ("one graduation profile per company"), and not counted as requeued or still running.
Regressions: the Track 131 case in `testing-harness/agent/pipeline-scoreboard.integration.test.ts` (`pnpm test:agent:scoreboard`) and the hold assertions in the two one-graduation-profile cases of `testing-harness/agent/company-policy.integration.test.ts` (`pnpm test:agent:company`).

Not fixed here:
- Carnegie Mellon University <run id> and <run id> and Harbor <run id> need the candidate to apply in their own browser.
- The year stop says "already received" even when the company's earlier applications are only in flight, as at Point72; the wording is unchanged.

fixture: captured 2026-12-02 (stored stop texts and workday-entry captures of the four jobs, read read-only from the real workspace; the tests use the code's own stop messages with fictional companies)

## Refuted causes

- Point72's site said the candidate had already applied. Evidence: stop event <run id> on <run id> is `yearHoldMessage`'s text, logged before any browser run was saved, and no Point72 run is submitted (real database, read-only, 2026-12-02).
- The Workday security check is an agent fault that a plain reload clears. Evidence: Harbor <run id> met it on 2026-11-25 (bugs/resolved/workdays-security-check-after-apply-manually-was-reported-as-a-possibly-closed.md) and again at stop <run id> on 2026-11-27, and two separate CMU career sites showed it at stops <run id> and <run id> on 2026-11-30; every capture is Workday's Security Check page with a Support ID.
