// Track 223: manifest sidecars (testing-harness/manifest.d/<track-or-topic>.mjs) add description sentences, Vitest test
// files, and new suites at load time, so parallel tracks never edit a shared manifest description string or test-list
// script line (each such shared-line append made the next merge conflict).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { suiteManifest, validateSuiteManifest } from "../manifest.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const SIDECAR_DIRECTORY = fileURLToPath(new URL("../manifest.d/", import.meta.url));

const SIDECAR_EXPORTS = ["descriptions", "tests", "suites"];
const SUITE_KEYS = ["id", "features", "tier", "script", "requires", "network", "mutation", "timeoutMs", "reportPrefixes", "description"];
const SUITE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIERS = ["fast", "local", "browser", "benchmark"];
const NETWORKS = ["none", "local", "external"];
const TEST_PATH = /^testing-harness\/[A-Za-z0-9._/-]+$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const SHELL_METACHARACTERS = /[;&|<>`$()]/;

const repoRelative = (rootDirectory, fullPath) => relative(rootDirectory, fullPath).split(sep).join("/");
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isStringArray = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

export async function readManifestSidecars(directory = SIDECAR_DIRECTORY, { rootDirectory = REPO_ROOT } = {}) {
  const sidecars = [];
  const errors = [];
  if (!existsSync(directory)) return { sidecars, errors };
  const entries = readdirSync(directory, { withFileTypes: true });
  const names = entries.map((entry) => entry.name).sort();
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const entry = byName.get(name);
    const fullPath = join(directory, name);
    const path = repoRelative(rootDirectory, fullPath);
    if (!entry.isFile() || !name.endsWith(".mjs")) {
      errors.push(`Manifest sidecar ${path}: only .mjs files belong in testing-harness/manifest.d`);
      continue;
    }
    let sidecarModule;
    try {
      sidecarModule = await import(pathToFileURL(fullPath).href);
    } catch (error) {
      errors.push(`Manifest sidecar ${path}: could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const keys = Object.keys(sidecarModule);
    const unknown = keys.filter((key) => !SIDECAR_EXPORTS.includes(key));
    unknown.forEach((key) => errors.push(`Manifest sidecar ${path}: unknown export ${key} (allowed: ${SIDECAR_EXPORTS.join(", ")})`));
    if (!keys.some((key) => SIDECAR_EXPORTS.includes(key))) {
      errors.push(`Manifest sidecar ${path}: exports nothing (allowed: ${SIDECAR_EXPORTS.join(", ")})`);
      continue;
    }
    sidecars.push({ file: name, path, descriptions: sidecarModule.descriptions, tests: sidecarModule.tests, suites: sidecarModule.suites });
  }
  return { sidecars, errors };
}

function findWorkspaceScript(packageName, script, rootDirectory) {
  for (const group of ["apps", "packages"]) {
    const groupDirectory = join(rootDirectory, group);
    if (!existsSync(groupDirectory)) continue;
    for (const entry of readdirSync(groupDirectory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = join(groupDirectory, entry.name, "package.json");
      if (!existsSync(manifestPath)) continue;
      let pkg;
      try {
        pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch {
        continue;
      }
      if (pkg?.name === packageName) return pkg.scripts?.[script] ?? null;
    }
  }
  return null;
}

export function resolveVitestCommand(script, { scripts, rootDirectory = REPO_ROOT }) {
  let command = scripts?.[script];
  if (typeof command !== "string") return null;
  const filtered = /^pnpm --filter (\S+) (\S+)$/.exec(command);
  if (filtered) command = findWorkspaceScript(filtered[1], filtered[2], rootDirectory);
  if (typeof command !== "string") return null;
  if (SHELL_METACHARACTERS.test(command)) return null;
  if (!/^vitest(?:\s|$)/.test(command)) return null;
  if (!command.split(/\s+/).includes("run")) return null;
  return command;
}

function validateSidecarSuite(suite, scripts) {
  if (!isPlainObject(suite)) return ["a new suite is not an object"];
  const label = typeof suite.id === "string" ? `new suite ${suite.id}` : "a new suite";
  const errors = [];
  for (const key of Object.keys(suite)) {
    if (!SUITE_KEYS.includes(key)) errors.push(`${label} has unknown field ${key}`);
  }
  if (typeof suite.id !== "string" || !SUITE_ID.test(suite.id)) errors.push(`${label} needs a kebab-case id`);
  if (!Array.isArray(suite.features) || suite.features.length === 0 || !suite.features.every((feature) => typeof feature === "string" && feature.length > 0)) errors.push(`${label} needs a non-empty features list`);
  if (!TIERS.includes(suite.tier)) errors.push(`${label} has invalid tier ${suite.tier}`);
  if (typeof suite.script !== "string" || !scripts?.[suite.script]) errors.push(`${label} references missing package script ${suite.script}`);
  if (!isStringArray(suite.requires)) errors.push(`${label} needs a requires list`);
  if (!NETWORKS.includes(suite.network)) errors.push(`${label} has invalid network boundary ${suite.network}`);
  if (typeof suite.mutation !== "string" || suite.mutation.length === 0) errors.push(`${label} needs a mutation`);
  if (!Number.isInteger(suite.timeoutMs) || suite.timeoutMs <= 0) errors.push(`${label} needs a positive integer timeoutMs`);
  if (!isStringArray(suite.reportPrefixes)) errors.push(`${label} needs a reportPrefixes list`);
  if (typeof suite.description !== "string" || suite.description.trim().length === 0) errors.push(`${label} needs a description`);
  return errors;
}

function validateTestPath(test, rootDirectory) {
  if (typeof test !== "string") return "is not a path string";
  if (!TEST_PATH.test(test)) return "is not a repository-relative path under testing-harness/";
  if (test.split("/").includes("..")) return "has a .. segment";
  if (!TEST_FILE.test(test)) return "is not a test file (*.test.* or *.spec.*)";
  const fullPath = join(rootDirectory, test);
  if (!existsSync(fullPath) || !statSync(fullPath).isFile()) return "does not exist";
  return null;
}

export function mergeSuiteManifest(baseSuites, sidecars, { scripts, rootDirectory = REPO_ROOT }) {
  const suites = baseSuites.map((suite) => ({ ...suite }));
  const errors = [];
  const byId = () => new Map(suites.map((suite) => [suite.id, suite]));

  for (const sidecar of sidecars) {
    const prefix = `Manifest sidecar ${sidecar.path}: `;
    if (sidecar.suites === undefined) continue;
    if (!Array.isArray(sidecar.suites)) {
      errors.push(`${prefix}suites must be an array of suite entries`);
      continue;
    }
    for (const suite of sidecar.suites) {
      const suiteErrors = validateSidecarSuite(suite, scripts);
      if (suiteErrors.length > 0) {
        suiteErrors.forEach((error) => errors.push(`${prefix}${error}`));
        continue;
      }
      if (byId().has(suite.id)) {
        errors.push(`${prefix}duplicate suite id ${suite.id}`);
        continue;
      }
      suites.push({ ...suite });
    }
  }

  for (const sidecar of sidecars) {
    const prefix = `Manifest sidecar ${sidecar.path}: `;
    const known = byId();
    if (sidecar.descriptions !== undefined) {
      if (!isPlainObject(sidecar.descriptions)) errors.push(`${prefix}descriptions must map suite ids to sentences`);
      else {
        for (const [id, value] of Object.entries(sidecar.descriptions)) {
          const suite = known.get(id);
          if (!suite) {
            errors.push(`${prefix}description for unknown suite ${id}`);
            continue;
          }
          const sentences = typeof value === "string" ? [value] : value;
          if (!isStringArray(sentences) || sentences.length === 0) {
            errors.push(`${prefix}description for ${id} must be a sentence or a list of sentences`);
            continue;
          }
          const trimmed = sentences.map((sentence) => sentence.trim());
          if (trimmed.some((sentence) => sentence.length === 0 || sentence.includes("\n"))) {
            errors.push(`${prefix}description for ${id} has an empty or multi-line sentence`);
            continue;
          }
          suite.description = [suite.description, ...trimmed].join(" ");
        }
      }
    }
    if (sidecar.tests !== undefined) {
      if (!isPlainObject(sidecar.tests)) errors.push(`${prefix}tests must map suite ids to test file lists`);
      else {
        for (const [id, value] of Object.entries(sidecar.tests)) {
          const suite = known.get(id);
          if (!suite) {
            errors.push(`${prefix}tests for unknown suite ${id}`);
            continue;
          }
          if (!Array.isArray(value) || value.length === 0) {
            errors.push(`${prefix}tests for ${id} must be a non-empty list of test files`);
            continue;
          }
          const command = resolveVitestCommand(suite.script, { scripts, rootDirectory });
          if (command === null) {
            errors.push(`${prefix}suite ${id} runs ${suite.script}, which is not a single Vitest run command, so it cannot take sidecar tests`);
            continue;
          }
          const tokens = command.split(/\s+/);
          const filters = tokens.slice(tokens.indexOf("run") + 1).filter((token) => token.length > 0 && !token.startsWith("-"));
          for (const test of value) {
            const reason = validateTestPath(test, rootDirectory);
            if (reason) {
              errors.push(`${prefix}test ${String(test)} ${reason}`);
              continue;
            }
            if (filters.length === 0) {
              errors.push(`${prefix}${test} is already run by ${suite.script} (no filter)`);
              continue;
            }
            const covering = filters.find((filter) => test.toLowerCase().includes(filter.toLowerCase()));
            if (covering) {
              errors.push(`${prefix}${test} is already run by ${suite.script} (filter ${covering})`);
              continue;
            }
            if ((suite.sidecarTests ?? []).includes(test)) {
              errors.push(`${prefix}${test} is listed twice for suite ${id}`);
              continue;
            }
            suite.sidecarTests = [...(suite.sidecarTests ?? []), test];
          }
        }
      }
    }
  }

  return { suites, errors };
}

export async function loadSuiteManifest({ directory = SIDECAR_DIRECTORY, scripts, rootDirectory = REPO_ROOT } = {}) {
  const packageScripts = scripts ?? JSON.parse(readFileSync(join(rootDirectory, "package.json"), "utf8")).scripts ?? {};
  const read = await readManifestSidecars(directory, { rootDirectory });
  const merged = mergeSuiteManifest(suiteManifest, read.sidecars, { scripts: packageScripts, rootDirectory });
  return {
    suites: merged.suites,
    sidecars: read.sidecars,
    errors: [...validateSuiteManifest(packageScripts), ...read.errors, ...merged.errors]
  };
}

export function suiteCommandArgs(suite) {
  return [suite.script, ...(suite.sidecarTests ?? [])];
}

export function sidecarSuiteSelection(paths, { suites, sidecars }) {
  const selected = new Set();
  for (const suite of suites) {
    if ((suite.sidecarTests ?? []).some((test) => paths.includes(test))) selected.add(suite.id);
  }
  for (const sidecar of sidecars) {
    if (!paths.includes(sidecar.path)) continue;
    if (isPlainObject(sidecar.tests)) Object.keys(sidecar.tests).forEach((id) => selected.add(id));
    if (Array.isArray(sidecar.suites)) {
      sidecar.suites.forEach((suite) => {
        if (typeof suite?.id === "string") selected.add(suite.id);
      });
    }
  }
  return [...selected].sort();
}
