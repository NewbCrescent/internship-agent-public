`pnpm dashboard:serve` (Track 110) serves a production build of the dashboard for the real profile on `http://127.0.0.1:3110`.
The host is fixed to 127.0.0.1 and never 0.0.0.0; `INTERNSHIP_AGENT_DASHBOARD_PORT` changes the port (1024 to 65535).
It builds into `apps/dashboard/.next-serve` only when git HEAD or the allowed origins changed since the last serve build (`.next-serve/serve-build.txt`), or with `--rebuild`, and restores the tracked `next-env.d.ts` and `tsconfig.json` after the build.
It loads the repository-root `.env` like the other dashboard scripts, and the real profile is the default (the profile switch still works).
`pnpm dashboard:schedule install|remove|status [--origin <tailnet host>]` installs, removes, or reports the systemd user service `com.internship-agent.dashboard.real`, which runs `pnpm dashboard:serve` from a login shell, restarts on failure, starts at login, and stops retrying after three failed starts in 15 minutes.
Since Track 113 the unit runs `pnpm dashboard:serve` under `xvfb-run -a` when it is installed, so the agent's browser for CAPTCHA sessions has a virtual screen; an older unit is updated by running the install again.
The first start after an install or a merge builds the dashboard, which takes a few minutes; its log is `journalctl --user -u com.internship-agent.dashboard.real`.
After a merge, `systemctl --user restart com.internship-agent.dashboard.real.service` rebuilds and serves the new code.
`INTERNSHIP_AGENT_DASHBOARD_ORIGINS` (set by `--origin`) lists exact host names allowed to post server actions, for a proxy that does not keep the browser's host; wildcards are never accepted.
Tailscale Serve on the Windows host (`tailscale serve --bg 3110`) makes the loopback port reachable over HTTPS from the candidate's own tailnet devices; Tailscale Funnel is never used.
