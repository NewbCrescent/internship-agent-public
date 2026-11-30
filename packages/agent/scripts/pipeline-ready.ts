/**
 * pnpm pipeline:ready [--profile real|demo] (Track 112): read-only. Lists every ready-to-apply package
 * (READY_FOR_REVIEW) with what the next pass's start step would do with it: would start, or why not
 * (target or AI fit, company cap, a Workday or iCIMS host waiting for you, a live run, an automatic stop, ...),
 * then a count per outcome. Opens the database read-only, takes no lock, opens no browser.
 * To start the ones that would start (and note the rest on their timelines), run one pass without discovery:
 * on the PC, xvfb-run -a env -u WAYLAND_DISPLAY pnpm pipeline:run --profile real --skip-discovery
 */
import { openProfileDatabaseReadOnly, resolveProfileDataDirectory } from "@internship-agent/db";
import { workspaceProfileSchema } from "@internship-agent/domain";

import { explainReadyPackages, pipelineSettings, readyReportLines } from "../src/pipeline-orchestrator";

function main() {
  const args = process.argv.slice(2);
  const profileIndex = args.indexOf("--profile");
  const profile = workspaceProfileSchema.parse(profileIndex >= 0 ? args[profileIndex + 1] : "real");
  const database = openProfileDatabaseReadOnly(profile);
  try {
    const explanation = explainReadyPackages(database, { settings: pipelineSettings(), dataDir: resolveProfileDataDirectory(profile) });
    for (const line of readyReportLines(explanation)) console.log(line);
  } finally {
    database.close();
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
