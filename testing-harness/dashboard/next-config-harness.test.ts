import { afterEach, describe, expect, it, vi } from "vitest";

import { harnessOverrides } from "../../apps/dashboard/next.config";

// Track 182: only the browser runner's own `next dev` server pins Next's root and turns off Turbopack's dev cache.
describe("next.config.ts harness overrides", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("adds nothing when neither variable is set", () => {
    expect(harnessOverrides({})).toEqual({ root: undefined, devCache: true });
  });

  it("accepts only an absolute root and normalizes it", () => {
    expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_ROOT: "/tmp/track182-checkout/" }).root).toBe("/tmp/track182-checkout");
    expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_ROOT: "../.." }).root).toBeUndefined();
    expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_ROOT: "   " }).root).toBeUndefined();
  });

  it("turns the dev cache off only for off", () => {
    expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_DEV_CACHE: "off" }).devCache).toBe(false);
    expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_DEV_CACHE: " off " }).devCache).toBe(false);
    for (const value of ["", "0", "false", "on"]) {
      expect(harnessOverrides({ INTERNSHIP_AGENT_NEXT_DEV_CACHE: value }).devCache).toBe(true);
    }
  });

  it("pins turbopack.root and outputFileTracingRoot and turns off the dev cache when the runner sets both variables", async () => {
    vi.stubEnv("INTERNSHIP_AGENT_NEXT_ROOT", "/tmp/track182-checkout");
    vi.stubEnv("INTERNSHIP_AGENT_NEXT_DEV_CACHE", "off");
    vi.resetModules();
    const { default: config } = await import("../../apps/dashboard/next.config");
    expect(config.turbopack?.root).toBe("/tmp/track182-checkout");
    expect(config.outputFileTracingRoot).toBe("/tmp/track182-checkout");
    expect(config.experimental?.turbopackFileSystemCacheForDev).toBe(false);
    expect(config.experimental?.serverActions?.bodySizeLimit).toBe("6mb");
    expect(config.distDir).toBeDefined();
  });

  it("keeps Next's defaults when the variables are empty, as for the user's dashboard", async () => {
    vi.stubEnv("INTERNSHIP_AGENT_NEXT_ROOT", "");
    vi.stubEnv("INTERNSHIP_AGENT_NEXT_DEV_CACHE", "");
    vi.resetModules();
    const { default: config } = await import("../../apps/dashboard/next.config");
    expect(config).not.toHaveProperty("turbopack");
    expect(config).not.toHaveProperty("outputFileTracingRoot");
    expect(config.experimental).not.toHaveProperty("turbopackFileSystemCacheForDev");
  });
});
