import { readFile } from "node:fs/promises";
import { constants } from "node:os";
import { performance } from "node:perf_hooks";

import { HARNESS_REPORT_SCHEMA_VERSION } from "./manifest.mjs";
import { changedPaths, normalizeCliArgs, selectChangedFeatures } from "./support/agent-workflow.mjs";
import { inspectPrerequisites } from "./support/agent-preflight.mjs";
import { loadSuiteManifest, sidecarSuiteSelection, suiteCommandArgs } from "./support/manifest-sidecars.mjs";
import { enterGate } from "./support/gate-slots.mjs";
import { spawnGroup } from "./support/process-group.mjs";

function parseArgs(argv) {
  const options = { tier: null, feature: null, changed: false, list: false, noWait: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--tier") options.tier = argv[++index] ?? null;
    else if (arg === "--feature") options.feature = argv[++index] ?? null;
    else if (arg === "--changed") options.changed = true;
    else if (arg === "--list") options.list = true;
    else if (arg === "--no-wait") options.noWait = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.list && !options.tier && !options.feature && !options.changed) throw new Error("Choose --tier, --feature, --changed, or --list.");
  return options;
}

function selectSuites(suites, options, changedSelection) {
  return suites.filter((suite) => {
    if (suite.tier === "benchmark") return false;
    if (options.feature && !suite.features.includes(options.feature)) return false;
    // Track 223: a changed sidecar test, or a changed sidecar that attaches tests to or defines a suite, selects that suite.
    if (changedSelection && !suite.features.some((feature) => changedSelection.features.includes(feature)) && !changedSelection.suites.includes(suite.id)) return false;
    if (!options.tier) return true;
    if (options.tier === "local") return suite.tier === "fast" || suite.tier === "local";
    return suite.tier === options.tier;
  });
}

// A timed-out suite's group gets this long after SIGTERM to clean up (the browser runner stops its own Playwright and
// server groups) before SIGKILL.
const SUITE_STOP_GRACE_MS = 20_000;

let currentRun = null;
function runSuite(suite, env) {
  const startedAt = performance.now();
  // Track 182: each suite runs in its own process group, so a timeout stops pnpm, its shell, the suite's runner and their children, not only pnpm.
  const args = suiteCommandArgs(suite);
  const run = spawnGroup("pnpm", args, { env, timeoutMs: suite.timeoutMs, graceMs: SUITE_STOP_GRACE_MS });
  currentRun = run;
  return run.done.then((outcome) => {
    currentRun = null;
    const result = {
      id: suite.id,
      script: suite.script,
      ...(suite.sidecarTests?.length ? { sidecarTests: suite.sidecarTests } : {}),
      status: outcome.error ? "failed" : outcome.timedOut ? "timed_out" : outcome.code === 0 ? "passed" : "failed",
      exitCode: outcome.code,
      signal: outcome.signal,
      durationMs: Math.round(performance.now() - startedAt)
    };
    if (outcome.error) result.error = outcome.error;
    if (outcome.stop) result.groupStop = outcome.stop;
    return result;
  });
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    // Pass the signal to the running suite's whole group; enterGate's exit hook releases a held slot.
    currentRun?.stop(signal);
    process.exit(128 + (constants.signals[signal] ?? 1));
  });
}

try {
  const options = parseArgs(normalizeCliArgs(process.argv.slice(2)));
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const scripts = packageJson.scripts ?? {};
  const manifest = await loadSuiteManifest({ scripts });
  const manifestErrors = manifest.errors;
  if (manifestErrors.length > 0) throw new Error(`Harness manifest is invalid:\n- ${manifestErrors.join("\n- ")}`);
  if (options.list) {
    process.stdout.write(`HARNESS_MANIFEST ${JSON.stringify({ schemaVersion: HARNESS_REPORT_SCHEMA_VERSION, suites: manifest.suites })}\n`);
  } else {
    const paths = options.changed ? changedPaths(process.cwd()) : null;
    const changedSelection = paths ? { paths, ...selectChangedFeatures(paths), suites: sidecarSuiteSelection(paths, manifest) } : null;
    const suites = selectSuites(manifest.suites, options, changedSelection);
    if (suites.length === 0) throw new Error("No suites matched the selection.");
    const preflight = inspectPrerequisites(suites);
    if (preflight.errors.length > 0) throw new Error(`Harness preflight failed:\n- ${preflight.errors.join("\n- ")}`);
    const startedAt = performance.now();
    const results = [];
    for (const suite of suites) {
      // A browser-tier suite first takes one of the machine's gate slots (or
      // reuses the slot its agent:finish parent holds); the wait is not part
      // of the suite's timeout.
      const gate = suite.tier === "browser"
        ? await enterGate({ label: `verify ${suite.id}`, noWait: options.noWait, prefix: "[testing-harness]", onSignal: (signal) => currentRun?.stop(signal) })
        : null;
      process.stdout.write(`\n[testing-harness] ${suite.id}: pnpm ${suiteCommandArgs(suite).join(" ")}\n`);
      try {
        results.push(await runSuite(suite, gate?.env ?? process.env));
      } finally {
        gate?.release();
      }
    }
    const failed = results.some((result) => result.status !== "passed");
    process.stdout.write(`HARNESS_RUN_REPORT ${JSON.stringify({
      schemaVersion: HARNESS_REPORT_SCHEMA_VERSION,
      generatedAt: new Date().toISOString(),
      selection: { tier: options.tier, feature: options.feature, changed: changedSelection },
      status: failed ? "failed" : "passed",
      durationMs: Math.round(performance.now() - startedAt),
      results
    })}\n`);
    if (failed) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
