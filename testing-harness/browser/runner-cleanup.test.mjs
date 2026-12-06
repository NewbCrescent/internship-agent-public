import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

// Track 182: runs the real browser runner (testing-harness/browser/run.mjs) with a fake `pnpm` first on PATH, so its
// cleanup on a signal and on a normal pass is checked without Next.js, Playwright, or Chromium.

const runnerPath = fileURLToPath(new URL("./run.mjs", import.meta.url));
const checkoutRoot = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const nextEnvPath = fileURLToPath(new URL("../../apps/dashboard/next-env.d.ts", import.meta.url));

const fakePnpm = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { spawn } = require("node:child_process");
const http = require("node:http");
const args = process.argv.slice(2);
const log = (entry) => appendFileSync(process.env.FAKE_PNPM_LOG, JSON.stringify(entry) + "\\n");
if (args.length === 1 && args[0] === "seed:browser") {
  log({ kind: "seed", pid: process.pid });
  process.exit(0);
} else if (args[0] === "exec" && args[1] === "next" && args[2] === "dev") {
  const port = Number(args[args.indexOf("--port") + 1]);
  const helper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  // next dev rewrites the tracked next-env.d.ts to point at its dist directory.
  appendFileSync(process.env.FAKE_NEXT_ENV, "// track182 fake next dev\\n");
  log({
    kind: "server",
    pid: process.pid,
    helper: helper.pid,
    root: process.env.INTERNSHIP_AGENT_NEXT_ROOT,
    cache: process.env.INTERNSHIP_AGENT_NEXT_DEV_CACHE,
    dist: process.env.NEXT_DIST_DIR
  });
  http.createServer((request, response) => response.end("ok")).listen(port, "127.0.0.1");
} else if (args[0] === "exec" && args[1] === "playwright" && args[2] === "test") {
  log({ kind: "playwright", pid: process.pid });
  if (process.env.FAKE_PLAYWRIGHT === "pass") process.exit(0);
  setInterval(() => {}, 1000);
} else {
  log({ kind: "unexpected", args });
  process.exit(2);
}
`;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

async function waitGone(pids, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (pids.some(alive) && Date.now() < deadline) await delay(50);
  return pids.filter(alive);
}

function readLog(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function browserReport(stdout) {
  const line = stdout.split("\n").find((entry) => entry.startsWith("BROWSER_RUN_REPORT "));
  assert.ok(line, `no BROWSER_RUN_REPORT in the runner's output:\n${stdout}`);
  return JSON.parse(line.slice("BROWSER_RUN_REPORT ".length));
}

function startRunner(t, playwright) {
  const tmp = mkdtempSync(join(tmpdir(), "track182-runner-"));
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "pnpm"), fakePnpm);
  chmodSync(join(bin, "pnpm"), 0o755);
  const logPath = join(tmp, "fake.log");
  const snapshot = readFileSync(nextEnvPath, "utf8");
  const runner = spawn(process.execPath, [runnerPath], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      TMPDIR: tmp,
      FAKE_PNPM_LOG: logPath,
      FAKE_NEXT_ENV: nextEnvPath,
      FAKE_PLAYWRIGHT: playwright
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  let stderr = "";
  runner.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
  runner.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  // "exit", not "close": a process the runner left behind would hold the pipes open.
  const exited = new Promise((resolveExit) => runner.once("exit", (code, signal) => resolveExit({ code, signal })));
  t.after(() => {
    for (const entry of readLog(logPath)) {
      for (const pid of [entry.pid, entry.helper]) {
        if (pid && alive(pid)) {
          try { process.kill(pid, "SIGKILL"); } catch { /* Already gone. */ }
        }
      }
    }
    if (runner.exitCode === null && runner.signalCode === null) runner.kill("SIGKILL");
    if (readFileSync(nextEnvPath, "utf8") !== snapshot) writeFileSync(nextEnvPath, snapshot);
    rmSync(tmp, { recursive: true, force: true });
  });
  return { runner, tmp, logPath, snapshot, exited, output: () => ({ stdout, stderr }) };
}

async function withTimeout(promise, timeoutMs, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); })]);
  } finally {
    clearTimeout(timer);
  }
}

test("on SIGTERM the runner stops its server and Playwright, removes its data, restores next-env.d.ts, and reports interrupted", { timeout: 45_000 }, async (t) => {
  const run = startRunner(t, "hang");
  const deadline = Date.now() + 15_000;
  while (!readLog(run.logPath).some((entry) => entry.kind === "playwright")) {
    if (Date.now() > deadline) assert.fail(`Playwright never started:\n${JSON.stringify(run.output())}`);
    if (run.runner.exitCode !== null) assert.fail(`The runner exited early:\n${JSON.stringify(run.output())}`);
    await delay(50);
  }
  assert.notEqual(readFileSync(nextEnvPath, "utf8"), run.snapshot, "the fake next dev did not rewrite next-env.d.ts");

  run.runner.kill("SIGTERM");
  const exit = await withTimeout(run.exited, 20_000, "the runner did not exit within 20 s of SIGTERM");
  const { stdout, stderr } = run.output();
  assert.deepEqual(exit, { code: 143, signal: null }, `runner exit; stderr:\n${stderr}`);

  const report = browserReport(stdout);
  assert.equal(report.status, "interrupted");
  assert.equal(report.signal, "SIGTERM");
  assert.equal(report.temporaryDataRemoved, true);
  assert.equal(report.nextEnvRestored, true);
  assert.ok(["terminated", "killed"].includes(report.serverStop), `serverStop: ${report.serverStop}`);

  const entries = readLog(run.logPath);
  const server = entries.find((entry) => entry.kind === "server");
  const playwright = entries.find((entry) => entry.kind === "playwright");
  assert.deepEqual(await waitGone([server.pid, server.helper, playwright.pid]), [], "processes left running after SIGTERM");
  assert.deepEqual(readdirSync(run.tmp).filter((name) => name.startsWith("internship-agent-browser-")), []);
  assert.equal(readFileSync(nextEnvPath, "utf8"), run.snapshot);
  assert.equal(server.root, checkoutRoot);
  assert.equal(server.cache, "off");
  assert.equal(server.dist, ".next-verify");
});

test("a passing run stops its server group and reports passed", { timeout: 45_000 }, async (t) => {
  const run = startRunner(t, "pass");
  const exit = await withTimeout(run.exited, 30_000, "the runner did not finish within 30 s");
  const { stdout, stderr } = run.output();
  assert.deepEqual(exit, { code: 0, signal: null }, `runner exit; stderr:\n${stderr}`);

  const report = browserReport(stdout);
  assert.equal(report.status, "passed");
  assert.equal("signal" in report, false);
  assert.equal(report.nextEnvRestored, true);
  assert.equal(readFileSync(nextEnvPath, "utf8"), run.snapshot);

  const server = readLog(run.logPath).find((entry) => entry.kind === "server");
  assert.ok(server, `no server line:\n${stdout}`);
  assert.deepEqual(await waitGone([server.pid, server.helper]), [], "the server group outlived a passing run");
  assert.deepEqual(readdirSync(run.tmp).filter((name) => name.startsWith("internship-agent-browser-")), []);
});
