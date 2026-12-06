import { isAbsolute, resolve } from "node:path";

import type { NextConfig } from "next";

// Track 110: exact host names allowed to post server actions (e.g. the tailnet name Tailscale Serve answers on); never wildcards.
const actionOrigins = (process.env.INTERNSHIP_AGENT_DASHBOARD_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter((value) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(value));

/**
 * Track 182: testing-harness/browser/run.mjs sets these for its own `next dev` server only.
 * INTERNSHIP_AGENT_NEXT_ROOT (an absolute path) pins Next's workspace root to the checkout the server runs from;
 * without it Next takes the topmost pnpm-workspace.yaml, which for a worktree under .claude/worktrees is the parent checkout.
 * INTERNSHIP_AGENT_NEXT_DEV_CACHE=off turns off Turbopack's persistent dev cache, so a harness server always compiles fresh.
 * Unset (every other server, including dashboard:serve), Next's defaults apply.
 */
export function harnessOverrides(env: Record<string, string | undefined> = process.env): { root: string | undefined; devCache: boolean } {
  const rootValue = env.INTERNSHIP_AGENT_NEXT_ROOT?.trim();
  return {
    root: rootValue && isAbsolute(rootValue) ? resolve(rootValue) : undefined,
    devCache: env.INTERNSHIP_AGENT_NEXT_DEV_CACHE?.trim() !== "off"
  };
}

const harness = harnessOverrides();

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  ...(harness.root ? { outputFileTracingRoot: harness.root, turbopack: { root: harness.root } } : {}),
  transpilePackages: [
    "@internship-agent/agent",
    "@internship-agent/db",
    "@internship-agent/domain",
    "@internship-agent/github",
    "@internship-agent/jobs"
  ],
  allowedDevOrigins: ["127.0.0.1"],
  // Base resume uploads (PDF, up to 5 MB) travel through a server action.
  experimental: {
    serverActions: { bodySizeLimit: "6mb", ...(actionOrigins.length > 0 ? { allowedOrigins: actionOrigins } : {}) },
    ...(harness.devCache ? {} : { turbopackFileSystemCacheForDev: false })
  }
};

export default nextConfig;
