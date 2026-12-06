import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

/** How long a group gets between SIGTERM and SIGKILL unless the caller says otherwise. */
export const DEFAULT_STOP_GRACE_MS = 10_000;

function validGroup(pgid) {
  return Number.isInteger(pgid) && pgid > 1;
}

/** True while any process of group `pgid` exists. */
export function processGroupAlive(pgid) {
  if (!validGroup(pgid)) return false;
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** Sends `signal` to every process of group `pgid`; false for an invalid id (never 0 or 1) or a group that is gone. */
export function signalProcessGroup(pgid, signal) {
  if (!validGroup(pgid)) return false;
  try {
    process.kill(-pgid, signal);
    return true;
  } catch {
    return false;
  }
}

/** Stops group `pgid`: `signal` (default SIGTERM), then SIGKILL to whatever is left after `graceMs`. Resolves "exited" (already gone), "terminated", or "killed". */
export async function stopProcessGroup(pgid, { graceMs = DEFAULT_STOP_GRACE_MS, pollMs = 100, signal = "SIGTERM" } = {}) {
  if (!processGroupAlive(pgid)) return "exited";
  signalProcessGroup(pgid, signal);
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    if (!processGroupAlive(pgid)) return "terminated";
    await delay(pollMs);
  }
  signalProcessGroup(pgid, "SIGKILL");
  for (let attempt = 0; attempt < 40 && processGroupAlive(pgid); attempt += 1) await delay(50);
  return "killed";
}

/**
 * Runs `command` as the leader of its own process group (stdin ignored). After `timeoutMs` (if given) the whole group is
 * stopped with stopProcessGroup. `done` resolves { code, signal, timedOut, stop } once the command has exited and, after a
 * timeout, once its group is gone; { ..., error } if it could not start. `stop(signal)` signals the whole group.
 */
export function spawnGroup(command, args, { env = process.env, cwd, timeoutMs, graceMs = DEFAULT_STOP_GRACE_MS, stdio = ["ignore", "inherit", "inherit"] } = {}) {
  const child = spawn(command, args, { env, cwd, stdio, detached: true });
  let timedOut = false;
  let stopping = null;
  const timer = Number.isFinite(timeoutMs)
    ? setTimeout(() => {
      timedOut = true;
      stopping = stopProcessGroup(child.pid, { graceMs });
    }, timeoutMs)
    : null;
  const done = new Promise((resolve) => {
    child.once("error", (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: null, signal: null, timedOut: false, stop: null, error: error.message });
    });
    child.once("exit", async (code, signal) => {
      if (timer) clearTimeout(timer);
      const stop = stopping ? await stopping : null;
      resolve({ code, signal, timedOut, stop });
    });
  });
  return { child, done, stop: (signal = "SIGTERM") => signalProcessGroup(child.pid, signal) };
}
