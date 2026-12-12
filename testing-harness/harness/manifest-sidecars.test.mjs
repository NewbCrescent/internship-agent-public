import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { suiteManifest } from "../manifest.mjs";
import {
  REPO_ROOT,
  loadSuiteManifest,
  resolveVitestCommand,
  sidecarSuiteSelection,
  suiteCommandArgs
} from "../support/manifest-sidecars.mjs";

// Track 223: sidecar files in testing-harness/manifest.d keep parallel tracks off shared manifest and test-list lines.
const CANARY = "testing-harness/harness/sidecar-canary-track223.test.ts";
const rootScripts = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).scripts ?? {};

function fixtureDirectory(t, files) {
  const root = mkdtempSync(join(tmpdir(), "internship-agent-manifest-sidecars-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "manifest.d");
  mkdirSync(directory);
  for (const [name, exports] of Object.entries(files)) {
    const text = typeof exports === "string"
      ? exports
      : Object.entries(exports).map(([key, value]) => `export const ${key} = ${JSON.stringify(value)};`).join("\n");
    writeFileSync(join(directory, name), `${text}\n`);
  }
  return { root, directory };
}

const fixtureSuite = (id, overrides = {}) => ({
  id,
  features: ["agent-workflow"],
  tier: "fast",
  script: "test:harness",
  requires: ["node"],
  network: "none",
  mutation: "none",
  timeoutMs: 1_000,
  reportPrefixes: [],
  description: `${id} base.`,
  ...overrides
});

const hasError = (errors, ...parts) => errors.some((error) => parts.every((part) => error.includes(part)));

// The real semantic-question-mapping suite carries the canary plus whatever other tracks' sidecars attach.
function assertRealMappingSidecars(sidecarTests) {
  assert.ok(Array.isArray(sidecarTests), "semantic-question-mapping has no sidecar tests");
  assert.ok(sidecarTests.includes(CANARY), sidecarTests.join("\n"));
  assert.equal(new Set(sidecarTests).size, sidecarTests.length, `duplicate sidecar tests: ${sidecarTests.join(" ")}`);
}

test("the real manifest merges its sidecars into copies of the base entries", async () => {
  const before = JSON.stringify(suiteManifest);
  const manifest = await loadSuiteManifest();
  assert.deepEqual(manifest.errors, []);
  assert.equal(new Set(manifest.suites.map((suite) => suite.id)).size, manifest.suites.length);
  for (const base of suiteManifest) {
    const merged = manifest.suites.find((suite) => suite.id === base.id);
    assert.ok(merged.description.startsWith(base.description), `${base.id} lost its base description`);
  }
  assert.equal(JSON.stringify(suiteManifest), before);
  const mapping = manifest.suites.find((suite) => suite.id === "semantic-question-mapping");
  assertRealMappingSidecars(mapping.sidecarTests);
  // Other tracks' sidecars may attach more tests, so the real command is checked by shape, not by an exact list.
  const args = suiteCommandArgs(mapping);
  assert.equal(args[0], "test:agent");
  assert.ok(args.includes(CANARY), args.join(" "));
  for (const sidecarTest of mapping.sidecarTests) assert.ok(args.indexOf(sidecarTest) > 0, `${sidecarTest} missing after the base script`);
  assert.equal(new Set(args).size, args.length, `duplicate command args: ${args.join(" ")}`);
});

test("sidecars apply in file-name order and list values append in order", async (t) => {
  const base = [fixtureSuite("fixture-suite")];
  const { root, directory } = fixtureDirectory(t, {
    "b.mjs": { descriptions: { "fixture-suite": "b-sentence." } },
    "a.mjs": { descriptions: { "fixture-suite": ["a-one.", "  a-two.  "] } }
  });
  const { mergeSuiteManifest, readManifestSidecars } = await import("../support/manifest-sidecars.mjs");
  const read = await readManifestSidecars(directory, { rootDirectory: root });
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.sidecars.map((sidecar) => sidecar.file), ["a.mjs", "b.mjs"]);
  assert.equal(read.sidecars[0].path, "manifest.d/a.mjs");
  const merged = mergeSuiteManifest(base, read.sidecars, { scripts: rootScripts, rootDirectory: REPO_ROOT });
  assert.deepEqual(merged.errors, []);
  assert.equal(merged.suites[0].description, "fixture-suite base. a-one. a-two. b-sentence.");
  assert.equal(base[0].description, "fixture-suite base.");
});

test("descriptions or tests for an unknown suite id fail validation", async (t) => {
  const { directory } = fixtureDirectory(t, {
    "one.mjs": { descriptions: { "no-such-suite": "Sentence." } },
    "two.mjs": { tests: { "also-missing": [CANARY] } }
  });
  const { errors } = await loadSuiteManifest({ directory, scripts: rootScripts });
  assert.ok(hasError(errors, "one.mjs", "description for unknown suite no-such-suite"), errors.join("\n"));
  assert.ok(hasError(errors, "two.mjs", "tests for unknown suite also-missing"), errors.join("\n"));
});

test("new suites: duplicates fail, valid ones append and take descriptions, invalid ones fail", async (t) => {
  const { directory } = fixtureDirectory(t, {
    "a-dup-base.mjs": { suites: [fixtureSuite("agent-workflow")] },
    "b-new.mjs": { suites: [fixtureSuite("sidecar-fixture-suite")] },
    "c-dup-new.mjs": { suites: [fixtureSuite("sidecar-fixture-suite")] },
    "d-describe.mjs": { descriptions: { "sidecar-fixture-suite": "Described by another sidecar." } },
    "e-invalid.mjs": {
      suites: [
        fixtureSuite("missing-script", { script: "no:such:script" }),
        fixtureSuite("bad-tier", { tier: "nightly" }),
        { id: "missing-fields" }
      ]
    }
  });
  const { suites, errors } = await loadSuiteManifest({ directory, scripts: rootScripts });
  assert.ok(hasError(errors, "a-dup-base.mjs", "duplicate suite id agent-workflow"), errors.join("\n"));
  assert.ok(hasError(errors, "c-dup-new.mjs", "duplicate suite id sidecar-fixture-suite"), errors.join("\n"));
  assert.ok(hasError(errors, "e-invalid.mjs", "missing-script", "missing package script no:such:script"), errors.join("\n"));
  assert.ok(hasError(errors, "e-invalid.mjs", "bad-tier", "invalid tier nightly"), errors.join("\n"));
  assert.ok(hasError(errors, "e-invalid.mjs", "missing-fields", "features"), errors.join("\n"));
  assert.equal(suites.filter((suite) => suite.id === "agent-workflow").length, 1);
  assert.equal(suites.length, suiteManifest.length + 1);
  const added = suites.at(-1);
  assert.equal(added.id, "sidecar-fixture-suite");
  assert.equal(added.description, "sidecar-fixture-suite base. Described by another sidecar.");
  assert.ok(!suites.some((suite) => ["missing-script", "bad-tier", "missing-fields"].includes(suite.id)));
});

test("unknown exports and stray files fail, dotfiles are ignored, and a missing folder is empty", async (t) => {
  const { directory } = fixtureDirectory(t, {
    "extra.mjs": "export const descriptions = {};\nexport const notes = 1;",
    "empty.mjs": "const nothing = 1;",
    "notes.txt": "not a sidecar",
    ".DS_Store": "ignored"
  });
  const { errors } = await loadSuiteManifest({ directory, scripts: rootScripts });
  assert.ok(hasError(errors, "extra.mjs", "unknown export notes"), errors.join("\n"));
  assert.ok(hasError(errors, "empty.mjs", "exports nothing"), errors.join("\n"));
  assert.ok(hasError(errors, "notes.txt", "only .mjs files"), errors.join("\n"));
  assert.ok(!errors.some((error) => error.includes(".DS_Store")), errors.join("\n"));
  assert.equal(errors.length, 3, errors.join("\n"));

  const missing = await loadSuiteManifest({ directory: join(directory, "missing"), scripts: rootScripts });
  assert.deepEqual(missing.errors, []);
  assert.deepEqual(missing.suites, suiteManifest);
  assert.notEqual(missing.suites[0], suiteManifest[0]);
});

test("sidecar test attachments are validated against the suite's script", async (t) => {
  const { directory } = fixtureDirectory(t, {
    "a-missing.mjs": { tests: { "semantic-question-mapping": ["testing-harness/harness/no-such-file.test.ts"] } },
    "b-not-vitest.mjs": { tests: { "agent-workflow": [CANARY] } },
    "c-listed.mjs": { tests: { "semantic-question-mapping": ["testing-harness/agent/question-mapper.test.ts"] } },
    "d-folder.mjs": { tests: { "domain-contracts": ["testing-harness/domain/application-history.test.ts"] } },
    "e-twice.mjs": { tests: { "semantic-question-mapping": [CANARY] } },
    "e-twice-again.mjs": { tests: { "semantic-question-mapping": [CANARY] } },
    "f-not-test.mjs": { tests: { "semantic-question-mapping": ["testing-harness/manifest.mjs"] } },
    "g-escape.mjs": { tests: { "semantic-question-mapping": ["testing-harness/../package.test.ts"] } }
  });
  const { errors } = await loadSuiteManifest({ directory, scripts: rootScripts, rootDirectory: REPO_ROOT });
  assert.ok(hasError(errors, "a-missing.mjs", "does not exist"), errors.join("\n"));
  assert.ok(hasError(errors, "b-not-vitest.mjs", "suite agent-workflow runs test:harness", "not a single Vitest run command"), errors.join("\n"));
  assert.ok(hasError(errors, "c-listed.mjs", "already run by test:agent (filter testing-harness/agent/question-mapper.test.ts)"), errors.join("\n"));
  assert.ok(hasError(errors, "d-folder.mjs", "already run by test:domain (filter testing-harness/domain)"), errors.join("\n"));
  assert.ok(hasError(errors, "e-twice.mjs", "listed twice for suite semantic-question-mapping"), errors.join("\n"));
  assert.ok(hasError(errors, "f-not-test.mjs", "is not a test file"), errors.join("\n"));
  assert.ok(hasError(errors, "g-escape.mjs", "testing-harness/../package.test.ts"), errors.join("\n"));
});

test("resolveVitestCommand follows pnpm --filter to a single Vitest run", () => {
  assert.match(resolveVitestCommand("test:agent", { scripts: rootScripts }), /^vitest --root \.\.\/\.\. run /);
  assert.match(resolveVitestCommand("test:dashboard:fast", { scripts: rootScripts }), /^vitest --root \. run /);
  assert.equal(resolveVitestCommand("test:harness", { scripts: rootScripts }), null);
  assert.equal(resolveVitestCommand("no:such:script", { scripts: rootScripts }), null);
  assert.equal(resolveVitestCommand("chained", { scripts: { chained: "vitest run a.test.ts && echo done" } }), null);
});

test("a changed sidecar test or test-attaching sidecar selects its suite; a description-only sidecar does not", async (t) => {
  const manifest = await loadSuiteManifest();
  assert.deepEqual(sidecarSuiteSelection([CANARY], manifest), ["semantic-question-mapping"]);
  assert.ok(sidecarSuiteSelection(["testing-harness/manifest.d/track-223.mjs"], manifest).includes("semantic-question-mapping"));
  const { root, directory } = fixtureDirectory(t, { "describe-only.mjs": { descriptions: { "agent-workflow": "Only words." } } });
  const fixture = await loadSuiteManifest({ directory, scripts: rootScripts, rootDirectory: root });
  assert.deepEqual(sidecarSuiteSelection(["manifest.d/describe-only.mjs"], fixture), []);
});

test("run.mjs --list prints the merged manifest with sidecar tests and sentences", () => {
  const result = spawnSync(process.execPath, ["testing-harness/run.mjs", "--list"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const line = result.stdout.split("\n").find((candidate) => candidate.startsWith("HARNESS_MANIFEST "));
  assert.ok(line, result.stdout);
  const { suites } = JSON.parse(line.slice("HARNESS_MANIFEST ".length));
  assertRealMappingSidecars(suites.find((suite) => suite.id === "semantic-question-mapping").sidecarTests);
  assert.ok(suites.find((suite) => suite.id === "agent-workflow").description.endsWith("a changed sidecar test or sidecar selects its suite in agent:verify."));
});
