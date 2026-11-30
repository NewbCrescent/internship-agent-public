// Serves the production dashboard for the real profile on 127.0.0.1 only
// (Track 110): `pnpm dashboard:serve [--rebuild]`. It never listens on
// 0.0.0.0; Tailscale Serve proxies the candidate's tailnet devices to this
// loopback port. The production build goes to apps/dashboard/.next-serve and
// is rebuilt only when git HEAD (or the allowed origins) changed since the
// last serve build, or with --rebuild. The repository-root .env is loaded as
// in with-root-env.mjs; variables already set in the shell win.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const DIST = ".next-serve";
const USAGE = "Usage: pnpm dashboard:serve [--rebuild]";

const dashboardDir = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--rebuild")) {
  console.error(USAGE);
  process.exit(2);
}
const rebuild = args[0] === "--rebuild";

const envFile = join(repoRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const portText = process.env.INTERNSHIP_AGENT_DASHBOARD_PORT ?? "3110";
const port = /^\d+$/.test(portText) ? Number(portText) : NaN;
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error(`${USAGE}\nINTERNSHIP_AGENT_DASHBOARD_PORT must be a port number from 1024 to 65535.`);
  process.exit(2);
}

const env = { ...process.env, NEXT_DIST_DIR: DIST, INTERNSHIP_AGENT_DEFAULT_PROFILE: "real" };
const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");

function currentCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch {
    return null;
  }
}

const commit = currentCommit();
const marker = join(dashboardDir, DIST, "serve-build.txt");
const wanted = commit === null ? null : `${commit}\n${process.env.INTERNSHIP_AGENT_DASHBOARD_ORIGINS ?? ""}`;
const built = existsSync(marker) ? readFileSync(marker, "utf8") : null;
const needsBuild = rebuild || commit === null || !existsSync(join(dashboardDir, DIST, "BUILD_ID")) || built !== wanted;

/** `next build` rewrites the tracked next-env.d.ts and tsconfig.json; put both back afterwards. */
function snapshot(path) {
  const saved = existsSync(path) ? readFileSync(path, "utf8") : null;
  return () => {
    if (saved === null) rmSync(path, { force: true });
    else if (!existsSync(path) || readFileSync(path, "utf8") !== saved) writeFileSync(path, saved);
  };
}

if (needsBuild) {
  const restores = [snapshot(join(dashboardDir, "next-env.d.ts")), snapshot(join(dashboardDir, "tsconfig.json"))];
  let status;
  try {
    console.log(`Building the dashboard into apps/dashboard/${DIST} (this takes a few minutes)…`);
    status = spawnSync(process.execPath, [nextBin, "build"], { cwd: dashboardDir, env, stdio: "inherit" }).status;
  } finally {
    for (const restore of restores) restore();
  }
  if (status !== 0) process.exit(status ?? 1);
  if (wanted !== null) writeFileSync(marker, wanted);
}

console.log(`Dashboard (real profile): http://${HOST}:${port}/answers`);
const child = spawn(process.execPath, [nextBin, "start", "--hostname", HOST, "--port", String(port)], { cwd: dashboardDir, env, stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
