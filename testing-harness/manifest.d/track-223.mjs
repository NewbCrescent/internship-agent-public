// Track 223: harness registrations live in sidecar files, so parallel tracks never edit a shared manifest description string or test-list script line.
export const descriptions = {
  "agent-workflow": "Track 223: manifest sidecars (testing-harness/manifest.d/*.mjs, merged in file-name order by support/manifest-sidecars.mjs into copies of the base entries) add description sentences, Vitest test files, and new suites without editing a shared line; unknown or duplicate suite ids, unknown exports, stray files, invalid new suites, and missing, already-listed, duplicate, or non-Vitest test attachments fail validation, and a changed sidecar test or sidecar selects its suite in agent:verify.",
  "semantic-question-mapping": "Track 223: also runs the sidecar canary testing-harness/harness/sidecar-canary-track223.test.ts, which no package script lists and only testing-harness/manifest.d/track-223.mjs attaches."
};
export const tests = {
  "semantic-question-mapping": ["testing-harness/harness/sidecar-canary-track223.test.ts"]
};
