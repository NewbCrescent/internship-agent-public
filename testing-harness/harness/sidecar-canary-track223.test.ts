import { describe, expect, it } from "vitest";
import { selectChangedFeatures } from "../support/agent-workflow.mjs";
// Attached to the semantic-question-mapping suite only by testing-harness/manifest.d/track-223.mjs; no package script lists this file.
describe("Track 223 sidecar canary", () => {
  it("runs inside its suite's gate and sidecar paths select the agent-workflow gate", () => {
    expect(selectChangedFeatures(["testing-harness/manifest.d/track-223.mjs"]).features).toEqual(["agent-workflow", "foundation"]);
  });
});
