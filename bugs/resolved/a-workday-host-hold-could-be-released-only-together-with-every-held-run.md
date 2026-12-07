# A Workday host hold could be released only together with every held run

RTX's Workday host (globalhr.wd5) has been held as `unexpected` since 2026-12-05T02:16Z ("the account step failed in the browser (the password field could not be filled)"), keeping three ready jobs (<run id>, <run id>, <run id>) from starting.
Track 185 (merged 2026-12-05) fixed that failure, but the pipeline's release of an `unexpected` hold, `pnpm pipeline:retry --held`, also retries every eligible held run (about 58 on 2026-12-06), so the fix could not be tried on that host alone, and the same applied to every later per-host account fix.
`pnpm workday:account --site <host> --clear-hold` clears one host, but it clears any hold kind, takes no pipeline lock, has no dry run, logs nothing on the jobs' timelines, and leaves a job's account-stop hold on the board, because the wait stays the job's newest event.

Fix (Track 191): `pnpm pipeline:retry --workday-host <host> --reason "<text>" [--dry-run] [--start]` releases only that host's `unexpected` hold, keeping the email, password, account state, and creation time (`releaseWorkdayHostHold` in `packages/agent/src/automatic-retry.ts`).
It logs "Automatic run retried after a fix: Workday account hold released on <host>: <reason>" on each ready job with no live run whose newest start-relevant event is a wait for that host, which also ends that job's account-stop hold, and leaves a job with an automatic stop since its latest retry as it is.
It refuses any other hold kind and a host with no saved entry, needs the Workday account settings, takes the pipeline lock, and touches no other host or held run.

Regression: `pnpm test:agent:retry` tests under "--workday-host (Track 191)"; they fail on the old code, where the option was a usage error (exit 2).

fixture: modelled (a synthetic accounts file and timeline events shaped like the 2026-12-05 globalhr.wd5 hold; no page is involved)

Not resolved until the manager's live release of globalhr.wd5 runs it on the real workspace.

Confirmed live 2026-12-06: after merge <run id>, `pnpm pipeline:retry --profile real --workday-host globalhr.wd5.myworkdayjobs.com` released the hold at 22:26:44Z and logged the release on job <run id> at 22:26:45Z; the next pass signed in at 22:32:53Z and started run <run id> at 22:34:01Z.
