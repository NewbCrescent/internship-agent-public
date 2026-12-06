# Browser gate in a worktree hung on its first uncached route and its timeout left the runner and server running

fixture: none (harness bug; no application page or fixture involved)

Found: from about 13:44 on 2026-12-05, every `pnpm agent:finish profile` and `pnpm test:browser` run in worktree agent-a6e70a26786992210 (the decline-option small lane, its two rechecks, and a control run without its change) failed in the dashboard-memory-flow suite.
The harness's own `next dev --port <random>` served "/" but never finished "Compiling /answers ...", and every other route hung with the server idle at about 4% CPU.
The failing specs were answer-inbox.spec.ts:46 and :112, captchas.spec.ts:81, discovery-outcomes.spec.ts:7 and :21, and the suite's 120 s timeout killed the run; gates before 13:41 had passed 25/25.
Next.js warned that it took the main checkout as its workspace root because it found several lockfiles up the tree.
A second problem: when the 120 s timeout fired, the browser runner (`testing-harness/browser/run.mjs`), its dev server, and Chromium were left running, and `apps/dashboard/next-env.d.ts` could be left pointing at `.next-verify`.

Evidence (read-only, from the failing worktree):

- Its `apps/dashboard/.next-verify/dev/trace` holds one session per run.
  The 13:39:46 session started with no Turbopack cache, compiled all 17 routes (`/answers` in 0.7 s, 15.9 s of compiling in total), answered 137 requests in 74 s, and passed; Turbopack then saved its persistent dev cache (661 MB in `.next-verify/dev/cache/turbopack/<run id>`) at 13:39:52 and 13:40:41.
  The 13:55:30, 15:37:09, 16:22:18, 17:15:34 and 17:33:11 sessions restored that cache, compiled only "/", answered 3 requests, and never finished `/answers` (`next-development.log` ends at "○ Compiling /answers ...").
- Its sources outside `node_modules` and `.next*` did not change between 13:23 and the control run's edits at 17:20, so the 13:55, 15:37 and 16:22 runs hung on the sources the 13:39 run passed on.
- The 16:22 and 17:15 sessions lasted 313 s and 302 s, past the 120 s timeout: their servers had been orphaned.
- Orphans: `testing-harness/run.mjs` sent SIGTERM only to its `pnpm` child; pnpm runs the script through `sh -c node ...`, and the shell dies without passing the signal on, while the browser runner, blocked in `spawnSync` with no signal handler, never reached its cleanup, and its `next dev` server and Playwright's Chromium run in process groups of their own.
- Next 16.2.6 takes the topmost `pnpm-workspace.yaml` as the workspace root (`find-root.js`), so a worktree under `.claude/worktrees` gets the main checkout; setting `turbopack.root` or `outputFileTracingRoot` skips that inference.
- In other worktrees warm restarts worked (cold 50-74 s, warm 51-63 s), so the persistent cache saves this suite almost nothing.

Reproduction attempts in a fresh worktree (agent-a83ee7515253dc234, logs in the run's scratch folder track182):

- E1, cold cache, old code: 25 passed, 70 s, with the workspace-root warning (`e1-old-cold.log`); 17 routes compiled, and the run left a 101 MB Turbopack cache.
- E2, warm cache, old code: 25 passed, 53 s, with the same warning (`e2-old-warm.log`); 17 routes compiled again.
- The hang did not reproduce, so no attribution runs were made: the only reproduction is the failing worktree's restored cache, in every run after its first, and the exact trigger inside that cache is not known.
- Machine-wide inotify watches during E1 and E2 peaked at 32,657 (32,218 before), against a limit of 524,288 (`inotify.log`).

Cause: a Turbopack persistent dev cache restored in one worktree (whose workspace root was the parent checkout) left its harness server stuck compiling its first uncached route; the internal trigger is not known.
The orphans came from the harness's timeout and the browser runner's cleanup reaching only their direct children.

Fix (Track 182): the browser runner sets `INTERNSHIP_AGENT_NEXT_ROOT` to its own checkout and `INTERNSHIP_AGENT_NEXT_DEV_CACHE=off` for its server, and `apps/dashboard/next.config.ts` turns them into `turbopack.root` plus `outputFileTracingRoot` and `experimental.turbopackFileSystemCacheForDev: false`, only when they are set, so `pnpm dev`, `pnpm build`, and the port-3110 `pnpm dashboard:serve` keep Next's defaults.
`testing-harness/support/process-group.mjs` runs a command as its own process group and stops a group with SIGTERM, then SIGKILL after a grace; `testing-harness/run.mjs` runs every suite that way (a timeout stops the whole group after 20 s, and SIGINT, SIGTERM, or SIGHUP is passed to it), and the browser runner runs its seed and Playwright steps that way and, on SIGINT, SIGTERM, or SIGHUP, stops those groups and its server's group, removes its data directory, restores `next-env.d.ts`, prints `BROWSER_RUN_REPORT` with `status` `interrupted`, and exits with 128 plus the signal number.

After the fix, in the same worktree:

- E3 and E4: 25 passed (57 s and 68 s), no workspace-root warning, the log lists `turbopackFileSystemCacheForDev` as off, and nothing under `.next-verify/dev/cache` was written (`e3-new-1.log`, `e4-new-2.log`).
- E5: SIGTERM to the whole `pnpm test:browser` group 10 s after the server was ready gave `BROWSER_RUN_REPORT` status interrupted, signal SIGTERM, `nextEnvRestored` true, `serverStop` terminated, exit 143, with no process, data directory, or `next-env.d.ts` change left behind (`e5-sigterm.log`).
- E6: a 45 s harness-style timeout (`spawnGroup` around `pnpm test:browser`) gave timedOut true and stop terminated, and the runner reported interrupted with nothing left behind (`e6-timeout.log`).

Regression: `testing-harness/harness/process-group.test.mjs` (`pnpm test:harness`), `testing-harness/browser/runner-cleanup.test.mjs` (`pnpm test:browser:runner`, the real browser runner against a fake `pnpm` and a loopback fake server), and `testing-harness/dashboard/next-config-harness.test.ts` (`pnpm test:dashboard:fast`).
Revert proof: with the pre-Track-182 `testing-harness/browser/run.mjs`, the runner-cleanup SIGTERM test fails (the runner dies from the signal with no report, exit `{ code: null, signal: "SIGTERM" }`) and its passing-run test passes; with the new runner both pass.
The hang itself has no revert proof, because a fresh worktree did not reproduce it.

Not verified: the gates of the parallel tracks 180 and 181 before they merge this fix; the failing worktree's cache was not reused, since it belongs to another run.

## Refuted causes

- The change under test. Evidence: agent-a6e70a26786992210's sources were unchanged from 13:23 to 17:20 on 2026-12-05, its 13:39 run passed on them and its 13:55, 15:37 and 16:22 runs hung on them (`.next-verify/dev/trace`); the control run without the change hung the same way.
- An exhausted inotify watch limit. Evidence: max_user_watches 524288; about 32,200 watches in use machine-wide at 17:49 on 2026-12-05 (Syncthing 32,161); peak 32,657 during this run's E1 and E2 (track182 `inotify.log`).
- Turbopack scanning the parent checkout's .claude/worktrees. Evidence: Next 16.2.6's Turbopack watches only directories it reads (`turbo_tasks_fs::watcher::non_recursive_helpers` in next-swc.linux-x64-gnu.node) and the hung servers sat near 4% CPU, not scanning; this run's E1 and E2 passed with the parent checkout as the root and about 170 worktrees under its `.claude/worktrees`.
- A port or lock clash with another session's server. Evidence: every hung session answered "/" on its own random port (compile-path and render-path for "/" in the trace), and gate slots plus the flock run one browser gate at a time.
