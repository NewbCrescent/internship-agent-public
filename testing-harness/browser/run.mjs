import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { constants, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { preserveNextEnv } from "../support/next-env.mjs";
import { spawnGroup, stopProcessGroup } from "../support/process-group.mjs";

// How long the seed, Playwright, or server group gets after SIGTERM before SIGKILL.
const STOP_GRACE_MS = 5_000;
// Track 182: the checkout this runner belongs to (a worktree, not the parent checkout it sits in).
const checkoutRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const dataDirectory = mkdtempSync(join(tmpdir(), "internship-agent-browser-"));
// Next.js rewrites the tracked next-env.d.ts to point at NEXT_DIST_DIR.
const restoreNextEnv = preserveNextEnv();
const port = await availablePort();
const baseUrl = `http://127.0.0.1:${port}`;
const environment = {
  ...process.env,
  INTERNSHIP_AGENT_DATA_DIR: dataDirectory,
  INTERNSHIP_AGENT_DEFAULT_PROFILE: "demo",
  INTERNSHIP_AGENT_BASE_URL: baseUrl,
  NEXT_DIST_DIR: ".next-verify",
  // Track 182: Next's workspace root is this checkout, and Turbopack's persistent dev cache is off, so the server compiles fresh (apps/dashboard/next.config.ts).
  INTERNSHIP_AGENT_NEXT_ROOT: checkoutRoot,
  INTERNSHIP_AGENT_NEXT_DEV_CACHE: "off"
};
const startedAt = performance.now();
let server; // the detached `next dev` (its own process group)
let current = null; // the running seed or Playwright step (spawnGroup handle, its own group)
let status = "failed";
let interruptedBy = null;
let cleanup = null;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (interruptedBy) return; // a second signal while cleaning up changes nothing
    interruptedBy = signal;
    finish().finally(() => process.exit(128 + (constants.signals[signal] ?? 1)));
  });
}

try {
  if (await runStep("pnpm", ["seed:browser"]) !== 0) throw new Error("Development seed failed.");

  server = spawn("pnpm", ["exec", "next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: new URL("../../apps/dashboard", import.meta.url),
    env: environment,
    stdio: ["ignore", "inherit", "inherit"],
    detached: true
  });
  await waitForServer(baseUrl, server);
  const code = await runStep("pnpm", ["exec", "playwright", "test"]);
  if (code !== 0) throw new Error(`Playwright exited with ${code}.`);
  status = "passed";
} finally {
  await finish();
}

async function runStep(command, args) {
  current = spawnGroup(command, args, { env: environment });
  const outcome = await current.done;
  current = null;
  return outcome.code;
}

/** Stops this run's own process groups, removes its data directory, restores next-env.d.ts, and prints the report; runs once. */
function finish() {
  cleanup ??= (async () => {
    const step = current;
    if (step) await stopProcessGroup(step.child.pid, { graceMs: STOP_GRACE_MS });
    const serverStop = server?.pid ? await stopProcessGroup(server.pid, { graceMs: STOP_GRACE_MS }) : null;
    if (!dataDirectory.startsWith(join(tmpdir(), "internship-agent-browser-"))) {
      throw new Error("Refusing to clean an unexpected browser data directory.");
    }
    rmSync(dataDirectory, { recursive: true, force: true });
    const nextEnvRestored = restoreNextEnv();
    process.stdout.write(`BROWSER_RUN_REPORT ${JSON.stringify({
      schemaVersion: 1,
      status: interruptedBy ? "interrupted" : status,
      ...(interruptedBy ? { signal: interruptedBy } : {}),
      durationMs: Math.round(performance.now() - startedAt),
      temporaryDataRemoved: true,
      nextEnvRestored,
      serverStop
    })}\n`);
  })();
  return cleanup;
}

async function availablePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string") return reject(new Error("Could not allocate a verification port."));
      socket.close(() => resolve(address.port));
    });
  });
}

async function waitForServer(url, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Verification server exited with ${child.exitCode}.`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // The server is still compiling.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Verification server did not become ready at ${url}.`);
}
