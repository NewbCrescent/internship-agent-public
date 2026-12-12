// Track 232: a job-level stop on a sign-in or create-account form on a site whose accounts the agent does not handle (Total
// Quality Logistics' Avature career site, 2026-11-26) is the candidate's account stop on the board and in the holds, in the
// old and the new wording; the same form on a Workday host and a plain no-form stop stay manager-owned automation faults.
// fixture: modelled (the old wording is the logged stop text; the new wording comes from accountFormStopReason); names and
// hosts fictional. The global fetch throws, so nothing reaches the network.
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  closeProfileDatabase,
  createDatabase,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  resolveProfileDatabasePath,
  resolveProfileDataDirectory
} from "@internship-agent/db";
import { accountFormStopReason } from "@internship-agent/domain";

import { runScoreboardCommand } from "../../packages/agent/scripts/pipeline-scoreboard";
import { observeApplicationHolds } from "../../packages/agent/src/application-holds";
import { normalizeStopReason, stopReasonCategory, type Scoreboard } from "../../packages/agent/src/pipeline-scoreboard";

const NOW = new Date("2026-11-26T12:00:00.000Z");

let directory = "";
let saved: string | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "internship-agent-scoreboard-"));
  saved = process.env.INTERNSHIP_AGENT_DATA_DIR;
  process.env.INTERNSHIP_AGENT_DATA_DIR = directory;
  vi.stubGlobal("fetch", () => { throw new Error("network is not allowed in this suite"); });
});

afterEach(() => {
  vi.unstubAllGlobals();
  closeProfileDatabase("real");
  if (saved === undefined) delete process.env.INTERNSHIP_AGENT_DATA_DIR;
  else process.env.INTERNSHIP_AGENT_DATA_DIR = saved;
  rmSync(directory, { recursive: true, force: true });
});

const dataDir = () => resolveProfileDataDirectory("real");
const openSeed = () => createDatabase(resolveProfileDatabasePath("real"));

function posting(
  database: DatabaseSync, companyName: string, status: string, createdAt = "2026-11-25T10:00:00.000Z", title = "Software Engineering Intern"
): string {
  const sourceUrl = `https://example.test/${companyName.toLowerCase().replace(/\W+/g, "-")}/${randomUUID()}`;
  const { jobId } = persistNormalizedPosting(database, {
    companyName, title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `hash-${sourceUrl}`, normalizedText: `${title}\nFixture posting for the scoreboard.`,
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  database.prepare("UPDATE jobs SET status = ?, created_at = ? WHERE id = ?").run(status, createdAt, jobId);
  return jobId;
}

function event(database: DatabaseSync, jobId: string, fromStatus: string | null, toStatus: string, detail: string | null, createdAt: string): void {
  database.prepare("INSERT INTO application_events (id, job_id, from_status, to_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), jobId, fromStatus, toStatus, detail, createdAt);
}

function candidate(database: DatabaseSync): void {
  database.prepare("INSERT OR IGNORE INTO candidates (id, full_name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(LOCAL_CANDIDATE_ID, "Fixture Person", NOW.toISOString(), NOW.toISOString());
}

/** (Track 131) A ready job with a verified, unblocked package and one job-level stop event, as the pipeline leaves a stop before any run. */
function stoppedReadyJob(database: DatabaseSync, companyName: string, detail: string, at = "2026-11-25T11:00:00.000Z"): string {
  const jobId = posting(database, companyName, "READY_FOR_REVIEW");
  const packageId = randomUUID();
  const created = "2026-11-25T09:00:00.000Z";
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json, verification_json, blocked) VALUES (?, ?, ?, ?, ?, 0)").run(
    packageId, jobId, created,
    JSON.stringify({ id: packageId, jobId, createdAt: created, summary: "Fixture package.", answers: [], bullets: [], claims: [] }),
    JSON.stringify({ packageId, jobId, verifiedAt: created, checks: [], blocked: false })
  );
  event(database, jobId, "READY_FOR_REVIEW", "READY_FOR_REVIEW", detail, at);
  return jobId;
}

async function command(args: string[], now = NOW): Promise<{ code: number; text: string; lines: string[] }> {
  const lines: string[] = [];
  const code = await runScoreboardCommand(args, { log: (line) => lines.push(line), now: () => now });
  return { code, text: lines.join("\n"), lines };
}

async function board(args: string[] = [], now = NOW): Promise<Scoreboard> {
  const result = await command(["--json", "--no-save", ...args], now);
  expect(result.code).toBe(0);
  return JSON.parse(result.text) as Scoreboard;
}

function seed(work: (database: DatabaseSync) => void): void {
  const database = openSeed();
  try { work(database); } finally { database.close(); }
}

const PAGE = "https://careers.fixturefreight.example/en_US/FixtureCareers/ApplicationMethods?jobId=10001&source=External+Career+Site";
const POSTING = "https://fixturefreight.avature.net/en_US/FixtureCareers/JobDetail/10001";
const LEGACY = "Automatic browser run needs you: The application site asks you to sign in or create an account first. Do that in the agent's browser, then start the run yourself.";
const CURRENT = "Automatic browser run needs you: " + accountFormStopReason(PAGE, POSTING);
const HANDLED = "Automatic browser run needs you: The application page at fixturefreight.wd5.myworkdayjobs.com shows Workday's sign-in or create-account form, which the agent's Workday account step did not take; nothing was typed there.";
const NO_FORM = "Automatic browser run needs you: No application form was found at https://careers.fixturelabs.example/apply. It may sit behind an Apply button; start the run yourself from the form's address.";

describe("sign-in or create-account forms on sites whose accounts the agent does not handle (Track 232)", () => {
  it("files a sign-in or create-account form on a site whose accounts the agent does not handle as the candidate's account stop, in the old and the new wording (Track 232)", async () => {
    const jobs: Record<string, string> = {};
    seed((database) => {
      candidate(database);
      jobs.legacy = stoppedReadyJob(database, "Fixture Logistics", LEGACY);
      jobs.current = stoppedReadyJob(database, "Fixture Freight", CURRENT);
      jobs.handled = stoppedReadyJob(database, "Fixture Works", HANDLED);
      jobs.noForm = stoppedReadyJob(database, "Fixture Labs", NO_FORM);
    });
    const result = await board();
    const byCompany = (company: string) => result.blockers
      .filter((blocker) => blocker.companies.includes(company))
      .map(({ kind, category, owner, holdReasons, label }) => ({ kind, category, owner, holdReasons, label }));
    expect(byCompany("Fixture Logistics")).toEqual([
      { kind: "stop", category: "needs-candidate", owner: ["candidate"], holdReasons: ["account-stop"], label: "The application site asks you to sign in or create an account first" }
    ]);
    expect(byCompany("Fixture Freight")).toEqual([
      { kind: "stop", category: "needs-candidate", owner: ["candidate"], holdReasons: ["account-stop"], label: "The application site at <site> (Avature) asks you to sign in or create an account first" }
    ]);
    for (const company of ["Fixture Works", "Fixture Labs"]) {
      expect(byCompany(company).map(({ kind, category, owner, holdReasons }) => ({ kind, category, owner, holdReasons }))).toEqual([
        { kind: "stop", category: "needs-fix", owner: ["manager"], holdReasons: ["automation-fault"] }
      ]);
    }
    expect(stopReasonCategory(normalizeStopReason(LEGACY, "Fixture Logistics").label)).toBe("needs-candidate");
    expect(stopReasonCategory(normalizeStopReason(CURRENT, "Fixture Freight").label)).toBe("needs-candidate");
    expect(stopReasonCategory(normalizeStopReason(HANDLED, "Fixture Works").label)).toBe("needs-fix");
    expect(stopReasonCategory(normalizeStopReason(NO_FORM, "Fixture Labs").label)).toBe("needs-fix");
    const database = new DatabaseSync(resolveProfileDatabasePath("real"), { readOnly: true });
    try {
      const { observations } = observeApplicationHolds(database, dataDir());
      for (const jobId of [jobs.legacy, jobs.current]) {
        expect(observations.find((item) => item.jobId === jobId)).toMatchObject({ runId: null, owner: "candidate", reason: "account-stop" });
      }
      for (const jobId of [jobs.handled, jobs.noForm]) {
        expect(observations.find((item) => item.jobId === jobId)).toMatchObject({ runId: null, owner: "manager", reason: "automation-fault" });
      }
    } finally {
      database.close();
    }
    expect((await command(["--no-save"])).text).toContain("[needs the candidate] The application site asks you to sign in or create an account first");
  });
});
