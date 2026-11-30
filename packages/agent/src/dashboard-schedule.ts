import { shellQuote } from "./pipeline-schedule";

/**
 * (Track 110) The systemd user service that keeps the production dashboard
 * (`pnpm dashboard:serve`, real profile, 127.0.0.1:3110 only) running. It runs
 * from a login shell so node and pnpm are on PATH, restarts on failure, and
 * stops retrying after three failed starts in 15 minutes (a broken build must
 * not loop). An optional origin is the exact tailnet host name Tailscale Serve
 * answers on, allowed to post server actions; never a wildcard. Since
 * Track 113 the service runs under `xvfb-run -a` when it is installed
 * (`virtualDisplay`), so the agent's browser for the dashboard's CAPTCHA
 * sessions has a virtual screen.
 */
export const DASHBOARD_SERVICE_LABEL = "com.internship-agent.dashboard.real";

export type DashboardServiceOptions = {
  repository: string;
  origin?: string | null;
  /** Track 113: absolute path of `xvfb-run`, when installed; the dashboard then runs on its own virtual X screen. */
  virtualDisplay?: string | null;
};

export const DASHBOARD_ORIGIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

export function dashboardSystemdService(options: DashboardServiceOptions): string {
  const origin = options.origin?.trim().toLowerCase() ?? "";
  if (options.origin !== undefined && options.origin !== null && !DASHBOARD_ORIGIN.test(origin)) {
    throw new Error("The origin must be one exact host name, such as the tailnet name Tailscale Serve answers on.");
  }
  const command = `cd ${shellQuote(options.repository)} && exec pnpm dashboard:serve`.replace(/%/g, "%%");
  const environment = origin ? `Environment=INTERNSHIP_AGENT_DASHBOARD_ORIGINS=${origin}\n` : "";
  const virtual = options.virtualDisplay && /^\/[A-Za-z0-9._/-]+$/.test(options.virtualDisplay) ? options.virtualDisplay : null;
  const launcher = virtual ? `${virtual} -a ` : "";
  return `[Unit]
Description=Internship agent dashboard (real profile, loopback only)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=900
StartLimitBurst=3

[Service]
Type=simple
${environment}ExecStart=${launcher}/bin/bash -lc ${JSON.stringify(command)}
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
`;
}
