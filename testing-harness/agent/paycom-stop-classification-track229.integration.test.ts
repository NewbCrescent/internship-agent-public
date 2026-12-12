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
import { paycomStopReasons } from "@internship-agent/agent";

import { runScoreboardCommand } from "../../packages/agent/scripts/pipeline-scoreboard";
import { isPaycomAccountStop, observeApplicationHolds } from "../../packages/agent/src/application-holds";
import { normalizeStopReason, stopReasonCategory, type Scoreboard } from "../../packages/agent/src/pipeline-scoreboard";

/**
 * Track 229: how Paycom's Getting You Started stops (paycom-start-step.ts) are filed on the scoreboard
 * and as application holds, against a disposable workspace and a fixed clock. The global fetch
 * throws, so nothing reaches the network. Every company and host is fictional.
 */
const NOW = new Date("2026-11-26T12:00:00.000Z");
const HOST = "paycomonline.net";
const PREFIX = "Automatic browser run needs you: ";
const OLD_WALL = `Paycom asks for your name and email at ${HOST} ("Getting You Started") before its application, and the agent has no Paycom adapter yet. Apply in your own browser.`;

let directory = "";
let saved: string | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "internship-agent-paycom-scoreboard-"));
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

function posting(database: DatabaseSync, companyName: string, status: string): string {
  const sourceUrl = `https://example.test/${companyName.toLowerCase().replace(/\W+/g, "-")}/${randomUUID()}`;
  const title = "Software Engineering Intern";
  const { jobId } = persistNormalizedPosting(database, {
    companyName, title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `hash-${sourceUrl}`, normalizedText: `${title}\nFixture posting for the scoreboard.`,
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  database.prepare("UPDATE jobs SET status = ?, created_at = ? WHERE id = ?").run(status, "2026-11-25T10:00:00.000Z", jobId);
  return jobId;
}

function candidate(database: DatabaseSync): void {
  database.prepare("INSERT OR IGNORE INTO candidates (id, full_name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(LOCAL_CANDIDATE_ID, "Fixture Person", NOW.toISOString(), NOW.toISOString());
}

/** A ready job with a verified, unblocked package and one job-level stop event, as the pipeline leaves a stop before any run. */
function stoppedReadyJob(database: DatabaseSync, companyName: string, detail: string): string {
  const jobId = posting(database, companyName, "READY_FOR_REVIEW");
  const packageId = randomUUID();
  const created = "2026-11-25T09:00:00.000Z";
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json, verification_json, blocked) VALUES (?, ?, ?, ?, ?, 0)").run(
    packageId, jobId, created,
    JSON.stringify({ id: packageId, jobId, createdAt: created, summary: "Fixture package.", answers: [], bullets: [], claims: [] }),
    JSON.stringify({ packageId, jobId, verifiedAt: created, checks: [], blocked: false })
  );
  database.prepare("INSERT INTO application_events (id, job_id, from_status, to_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(randomUUID(), jobId, "READY_FOR_REVIEW", "READY_FOR_REVIEW", detail, "2026-11-25T11:00:00.000Z");
  return jobId;
}

async function board(): Promise<Scoreboard> {
  const lines: string[] = [];
  const code = await runScoreboardCommand(["--json", "--no-save"], { log: (line) => lines.push(line), now: () => NOW });
  expect(code).toBe(0);
  return JSON.parse(lines.join("\n")) as Scoreboard;
}

function seed(work: (database: DatabaseSync) => void): void {
  const database = openSeed();
  try { work(database); } finally { database.close(); }
}

const ACCOUNT = PREFIX + paycomStopReasons.account(HOST);
const CODE = PREFIX + paycomStopReasons.code(HOST);
const STUCK = PREFIX + paycomStopReasons.stuck(HOST);
const WALL = PREFIX + OLD_WALL;

describe("Track 229: Paycom's Getting You Started stops", () => {
  it("files the account and emailed-code stops as the candidate's account stops, and the other stops as automation faults", async () => {
    const jobs: Record<string, string> = {};
    seed((database) => {
      candidate(database);
      jobs.account = stoppedReadyJob(database, "Fixture Account", ACCOUNT);
      jobs.code = stoppedReadyJob(database, "Fixture Code", CODE);
      jobs.stuck = stoppedReadyJob(database, "Fixture Stuck", STUCK);
      jobs.wall = stoppedReadyJob(database, "Fixture Wall", WALL);
    });
    const result = await board();
    const byCompany = (company: string) => result.blockers.filter((blocker) => blocker.companies.includes(company))
      .map(({ kind, category, owner, holdReasons }) => ({ kind, category, owner, holdReasons }));
    const candidateStop = [{ kind: "stop", category: "needs-candidate", owner: ["candidate"], holdReasons: ["account-stop"] }];
    const fault = [{ kind: "stop", category: "needs-fix", owner: ["manager"], holdReasons: ["automation-fault"] }];
    expect(byCompany("Fixture Account")).toEqual(candidateStop);
    expect(byCompany("Fixture Code")).toEqual(candidateStop);
    expect(byCompany("Fixture Stuck")).toEqual(fault);
    expect(byCompany("Fixture Wall")).toEqual(fault);
    const database = new DatabaseSync(resolveProfileDatabasePath("real"), { readOnly: true });
    try {
      const { observations } = observeApplicationHolds(database, dataDir());
      expect(observations.find((item) => item.jobId === jobs.account)).toMatchObject({ runId: null, owner: "candidate", reason: "account-stop" });
      expect(observations.find((item) => item.jobId === jobs.code)).toMatchObject({ runId: null, owner: "candidate", reason: "account-stop" });
      expect(observations.find((item) => item.jobId === jobs.stuck)).toMatchObject({ runId: null, owner: "manager", reason: "automation-fault" });
      expect(observations.find((item) => item.jobId === jobs.wall)).toMatchObject({ runId: null, owner: "manager", reason: "automation-fault" });
    } finally {
      database.close();
    }
  });

  it("files the CAPTCHA stops as site safeguards and every other stop as needs-fix", () => {
    const category = (reason: string) => stopReasonCategory(normalizeStopReason(PREFIX + reason, "Fixture Robotics").label);
    expect(category(paycomStopReasons.account(HOST))).toBe("needs-candidate");
    expect(category(paycomStopReasons.code(HOST))).toBe("needs-candidate");
    expect(category(paycomStopReasons.captchaBefore(HOST))).toBe("site-safeguard");
    expect(category(paycomStopReasons.captchaAfter(HOST))).toBe("site-safeguard");
    for (const reason of [
      paycomStopReasons.unexpected(HOST), paycomStopReasons.notTyped(HOST), paycomStopReasons.noContinue(HOST), paycomStopReasons.stuck(HOST),
      paycomStopReasons.profile(HOST, ["legal first name", "email"]), OLD_WALL
    ]) expect(category(reason)).toBe("needs-fix");
  });

  it("names only the account and emailed-code stops as Paycom account stops", () => {
    expect(isPaycomAccountStop(ACCOUNT)).toBe(true);
    expect(isPaycomAccountStop(CODE)).toBe(true);
    for (const reason of [
      paycomStopReasons.captchaBefore(HOST), paycomStopReasons.captchaAfter(HOST), paycomStopReasons.unexpected(HOST), paycomStopReasons.notTyped(HOST),
      paycomStopReasons.noContinue(HOST), paycomStopReasons.stuck(HOST), paycomStopReasons.profile(HOST, ["email"]), OLD_WALL
    ]) expect(isPaycomAccountStop(PREFIX + reason)).toBe(false);
    expect(isPaycomAccountStop(paycomStopReasons.account(HOST))).toBe(false);
    expect(isPaycomAccountStop(null)).toBe(false);
  });
});
