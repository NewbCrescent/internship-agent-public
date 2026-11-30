import type { NextConfig } from "next";

// Track 110: exact host names allowed to post server actions (e.g. the tailnet name Tailscale Serve answers on); never wildcards.
const actionOrigins = (process.env.INTERNSHIP_AGENT_DASHBOARD_ORIGINS ?? "")
  .split(",")
  .map((value) => value.trim().toLowerCase())
  .filter((value) => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(value));

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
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
    serverActions: { bodySizeLimit: "6mb", ...(actionOrigins.length > 0 ? { allowedOrigins: actionOrigins } : {}) }
  }
};

export default nextConfig;
