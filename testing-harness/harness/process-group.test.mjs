import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { processGroupAlive, signalProcessGroup, spawnGroup, stopProcessGroup } from "../support/process-group.mjs";

// Track 182: the harness runs each suite as its own process group, so a timeout stops the suite's children too.

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

async function waitGone(pid, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (alive(pid) && Date.now() < deadline) await delay(25);
  return !alive(pid);
}

function recordPids(t) {
  const pids = new Set();
  t.after(() => {
    for (const pid of pids) {
      try { process.kill(pid, "SIGKILL"); } catch { /* Already gone. */ }
    }
  });
  return pids;
}

function firstLine(stream) {
  return new Promise((resolve, reject) => {
    let buffer = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline >= 0) resolve(buffer.slice(0, newline).trim());
    });
    stream.once("end", () => reject(new Error(`Stream ended before a line: ${JSON.stringify(buffer)}`)));
  });
}

const grandchildParent = `
const { spawn } = require("node:child_process");
const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
process.stdout.write(grandchild.pid + "\\n");
setInterval(() => {}, 1000);
`;

test("a timed-out command's whole group is stopped", async (t) => {
  const pids = recordPids(t);
  const run = spawnGroup(process.execPath, ["-e", grandchildParent], { timeoutMs: 300, graceMs: 2_000, stdio: ["ignore", "pipe", "inherit"] });
  pids.add(run.child.pid);
  const grandchild = Number(await firstLine(run.child.stdout));
  assert.ok(Number.isInteger(grandchild) && grandchild > 1, `grandchild pid: ${grandchild}`);
  pids.add(grandchild);
  const outcome = await run.done;
  assert.equal(outcome.timedOut, true);
  assert.equal(outcome.stop, "terminated");
  assert.equal(await waitGone(grandchild), true, "the grandchild outlived its group's stop");
  assert.equal(processGroupAlive(run.child.pid), false);
});

test("a group that ignores SIGTERM is killed after the grace", async (t) => {
  const pids = recordPids(t);
  const run = spawnGroup(process.execPath, ["-e", "process.on('SIGTERM', () => {}); process.stdout.write('ready\\n'); setInterval(() => {}, 1000);"], {
    timeoutMs: 200,
    graceMs: 300,
    stdio: ["ignore", "pipe", "inherit"]
  });
  pids.add(run.child.pid);
  assert.equal(await firstLine(run.child.stdout), "ready");
  const outcome = await run.done;
  assert.equal(outcome.timedOut, true);
  assert.equal(outcome.stop, "killed");
  assert.equal(outcome.signal, "SIGKILL");
  assert.equal(await waitGone(run.child.pid), true);
});

test("a command that exits by itself is not stopped", async (t) => {
  const pids = recordPids(t);
  const run = spawnGroup(process.execPath, ["-e", "process.exit(3)"], { timeoutMs: 10_000 });
  pids.add(run.child.pid);
  const outcome = await run.done;
  assert.deepEqual(outcome, { code: 3, signal: null, timedOut: false, stop: null });
});

test("stopProcessGroup of a gone group resolves exited, and invalid group ids are refused", async (t) => {
  const pids = recordPids(t);
  const run = spawnGroup(process.execPath, ["-e", "process.exit(0)"]);
  pids.add(run.child.pid);
  await run.done;
  assert.equal(await waitGone(run.child.pid), true);
  assert.equal(await stopProcessGroup(run.child.pid), "exited");
  for (const pgid of [0, 1, -5, undefined, 1.5]) {
    assert.equal(signalProcessGroup(pgid, "SIGTERM"), false, `group id ${pgid}`);
  }
  assert.equal(processGroupAlive(0), false);
  assert.equal(processGroupAlive(1), false);
});

test("spawnGroup reports a command that cannot start", async () => {
  const run = spawnGroup("/nonexistent/track182-command", []);
  const outcome = await run.done;
  assert.equal(typeof outcome.error, "string");
  assert.equal(outcome.code, null);
  assert.equal(outcome.timedOut, false);
});
