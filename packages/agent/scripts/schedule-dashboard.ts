import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join, resolve } from "node:path";

import { DASHBOARD_ORIGIN, DASHBOARD_SERVICE_LABEL, dashboardSystemdService } from "../src/dashboard-schedule";

/**
 * (Track 110) Installs, removes, or reports the systemd user service that
 * keeps the production dashboard (`pnpm dashboard:serve`, real profile,
 * 127.0.0.1:3110 only) running. Linux only.
 *
 *   pnpm dashboard:schedule install|remove|status [--origin <tailnet host>]
 */
const USAGE = "Usage: pnpm dashboard:schedule install|remove|status [--origin <tailnet host>]";
const args = process.argv.slice(2);
const action = args[0];
const rest = args.slice(1);
let origin: string | null = null;
if (rest.length === 2 && rest[0] === "--origin" && action === "install") {
  origin = rest[1]!.trim().toLowerCase();
} else if (rest.length > 0) {
  origin = "";
}

if (!["install", "remove", "status"].includes(action ?? "") || (origin !== null && !DASHBOARD_ORIGIN.test(origin))) {
  console.error(USAGE);
  process.exit(2);
}
if (platform() !== "linux") {
  console.error("The dashboard service is supported on Linux (systemd user services).");
  process.exit(2);
}

const repository = resolve(import.meta.dirname, "../../..");
const label = DASHBOARD_SERVICE_LABEL;
const directory = join(homedir(), ".config", "systemd", "user");
const service = join(directory, label + ".service");
// Track 113: CAPTCHA sessions open the agent's visible browser from the dashboard: Xvfb's virtual screen when installed.
const virtualDisplay = ["/usr/bin/xvfb-run", "/usr/local/bin/xvfb-run"].find((path) => existsSync(path)) ?? null;

const run = (command: string, commandArgs: string[], quiet = false) => {
  try {
    return execFileSync(command, commandArgs, { encoding: "utf8", stdio: quiet ? ["ignore", "pipe", "ignore"] : ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if (quiet) return null;
    throw error;
  }
};

if (action === "install") {
  mkdirSync(directory, { recursive: true });
  writeFileSync(service, dashboardSystemdService({ repository, origin, virtualDisplay }));
  run("systemctl", ["--user", "daemon-reload"]);
  run("systemctl", ["--user", "enable", "--now", label + ".service"]);
  console.log(`Installed ${label}.service: serves http://127.0.0.1:3110 (loopback only; Restart=on-failure; starts at login${virtualDisplay ? "; the agent's browser for CAPTCHA sessions runs on an Xvfb virtual screen" : ""}). The first start builds the dashboard, which takes a few minutes. Log: journalctl --user -u ${label}`);
} else if (action === "remove") {
  run("systemctl", ["--user", "disable", "--now", label + ".service"], true);
  if (existsSync(service)) rmSync(service);
  run("systemctl", ["--user", "daemon-reload"], true);
  console.log(`Removed ${label}.`);
} else {
  const printed = run("systemctl", ["--user", "status", label + ".service", "--no-pager"], true);
  console.log(printed ?? (existsSync(service) ? "Installed but not running." : "Not installed."));
}
