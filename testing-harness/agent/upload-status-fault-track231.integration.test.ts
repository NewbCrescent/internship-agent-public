import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  closeProfileDatabase,
  createDatabase,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  resolveProfileDatabasePath,
  saveBrowserRun
} from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";

import { runScoreboardCommand } from "../../packages/agent/scripts/pipeline-scoreboard";
import { UPLOAD_STATUS_FAULT_LABEL, type Scoreboard } from "../../packages/agent/src/pipeline-scoreboard";

/**
 * Track 231: a Workday error pause on an upload whose stored text today's reader reads as upload
 * status (Track 226's "<file>.pdf: Successfully Uploaded!") was held by code since fixed, so the
 * board files it under one fixed, value-free label that names the verified retry, never the file
 * name (which holds the candidate's name). All names are fictional; no network.
 * fixture: captured 2026-12-12 (run <run id>'s stored pause shape; the file name replaced by a fictional one)
 */
const NOW = new Date("2026-11-26T12:00:00.000Z");
const WITHHELD = "(label withheld: it contains a saved candidate value)";
const NAMES = ["ottoline", "vantablack"];
const FIELD_ID = "My Experience::workday-error::formField-";

let directory = "";
let saved: string | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "internship-agent-track231-"));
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

function posting(database: DatabaseSync, companyName: string, status: string, title = "Data Engineer Intern"): string {
  const sourceUrl = `https://example.test/${companyName.toLowerCase().replace(/\W+/g, "-")}/${randomUUID()}`;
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

function pause(label: string, extra: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId: randomUUID(), label, question: label, suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false,
    upload: false, status: "open", answer: null, draft: null, ...extra
  };
}

function run(database: DatabaseSync, jobId: string, status: BrowserRun["status"], pauses: PauseRecord[]): string {
  const packageId = randomUUID();
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)")
    .run(packageId, jobId, "2026-11-25T09:00:00.000Z", "{}");
  return saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply", status, packageId, variantId: null, baseResumeId: null,
    atsKind: "workday", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true, decisions: [], pauses,
    submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: "2026-11-25T10:00:00.000Z", updatedAt: "2026-11-25T10:30:00.000Z"
  }).id;
}

/** A job waiting on its paused Workday run's open pauses. */
function pausedJob(database: DatabaseSync, companyName: string, pauses: PauseRecord[]): string {
  const jobId = posting(database, companyName, "APPLYING");
  run(database, jobId, "paused-needs-input", pauses);
  return jobId;
}

/** The candidate row with a fictional name, so the board's value matcher fires on the file name. */
function candidate(database: DatabaseSync): void {
  database.prepare("INSERT OR IGNORE INTO candidates (id, full_name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(LOCAL_CANDIDATE_ID, "Ottoline Vantablack", NOW.toISOString(), NOW.toISOString());
}

function seed(work: (database: DatabaseSync) => void): void {
  const database = createDatabase(resolveProfileDatabasePath("real"));
  try { work(database); } finally { database.close(); }
}

async function command(args: string[]): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const code = await runScoreboardCommand(args, { log: (line) => lines.push(line), now: () => NOW });
  return { code, text: lines.join("\n") };
}

async function board(): Promise<Scoreboard> {
  const result = await command(["--json", "--no-save"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.text) as Scoreboard;
}

const blockersOf = (scoreboard: Scoreboard, company: string) => scoreboard.blockers.filter((blocker) => blocker.companies.includes(company));

const expectNoNames = (text: string, where: string) => {
  for (const name of NAMES) expect(text.toLowerCase(), `${name} in ${where}`).not.toContain(name);
};

describe("Track 231: Workday upload status held by code since fixed", () => {
  it("files a stored upload-status alert, with or without a colon after the file name, as one value-free fault blocker", async () => {
    seed((database) => {
      candidate(database);
      pausedJob(database, "Alpha Co", [pause("Resume/CV: Ottoline Vantablack - Resume.pdf: Successfully Uploaded!", {
        fieldId: FIELD_ID, upload: true, fieldKind: "file"
      })]);
      pausedJob(database, "Bravo Co", [pause("Resume/CV: Ottoline Vantablack - Resume.pdf successfully uploaded", {
        fieldId: FIELD_ID, upload: true, fieldKind: "file"
      })]);
    });
    const scoreboard = await board();
    const json = JSON.stringify(scoreboard);
    const text = (await command(["--no-save"])).text;
    expectNoNames(json, "JSON");
    expectNoNames(text, "text");

    const alpha = blockersOf(scoreboard, "Alpha Co");
    const bravo = blockersOf(scoreboard, "Bravo Co");
    expect(alpha).toHaveLength(1);
    expect(bravo).toHaveLength(1);
    expect(alpha[0]!.id).toBe(bravo[0]!.id);
    expect(alpha[0]).toMatchObject({
      label: `workday: ${UPLOAD_STATUS_FAULT_LABEL}`, kind: "fault", category: "needs-fix", applications: 2,
      owner: ["manager"], holdReasons: ["automation-fault"]
    });
    for (const blocker of [...alpha, ...bravo]) expect(blocker.label).not.toContain("(label withheld");
    expect(text).toContain(UPLOAD_STATUS_FAULT_LABEL);
  });

  it("keeps an upload failure as a withheld fault", async () => {
    seed((database) => {
      candidate(database);
      pausedJob(database, "Charlie Co", [pause("Resume/CV: Ottoline Vantablack - Resume.pdf: upload failed", {
        fieldId: FIELD_ID, upload: true, fieldKind: "file"
      })]);
    });
    const scoreboard = await board();
    expectNoNames(JSON.stringify(scoreboard), "JSON");
    const charlie = blockersOf(scoreboard, "Charlie Co");
    expect(charlie).toHaveLength(1);
    expect(charlie[0]).toMatchObject({ label: `workday: ${WITHHELD}`, kind: "fault", category: "needs-fix" });
  });

  it("keeps a Workday error on a field that is not an upload as a withheld fault", async () => {
    seed((database) => {
      candidate(database);
      pausedJob(database, "Delta Co", [pause("Resume/CV: Ottoline Vantablack - Resume.pdf: Successfully Uploaded!", {
        fieldId: "My Experience::workday-error::formField-other", upload: false, fieldKind: "text"
      })]);
    });
    const scoreboard = await board();
    expectNoNames(JSON.stringify(scoreboard), "JSON");
    const delta = blockersOf(scoreboard, "Delta Co");
    expect(delta).toHaveLength(1);
    expect(delta[0]!.label).not.toBe(`workday: ${UPLOAD_STATUS_FAULT_LABEL}`);
    expect(delta[0]).toMatchObject({ label: `workday: ${WITHHELD}`, kind: "fault", category: "needs-fix" });
  });

  it("keeps another Workday upload error on its Workday error report label", async () => {
    seed((database) => {
      candidate(database);
      pausedJob(database, "Echo Co", [pause("Resume/CV: Upload failed. Please try again.", {
        fieldId: "My Experience::workday-error::formField-resume", upload: true, fieldKind: "file"
      })]);
    });
    const scoreboard = await board();
    const echo = blockersOf(scoreboard, "Echo Co");
    expect(echo).toHaveLength(1);
    expect(echo[0]!.label.startsWith("workday: Workday error report: ")).toBe(true);
    expect(echo[0]).toMatchObject({ kind: "fault", category: "needs-fix" });
  });
});
