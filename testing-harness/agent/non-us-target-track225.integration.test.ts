// Track 225: the target's location step on deterministically ingested postings.
// fixture: captured 2026-12-11 (location lines and titles shaped like real snapshots, read-only; companies and hosts fictional).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { createDatabase, seedDevelopmentData } from "@internship-agent/db";
import { ingestPosting, postingTargetDecision, UnavailableModelProvider } from "@internship-agent/agent";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDatabase(): DatabaseSync {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-track225-"));
  temporaryDirectories.push(directory);
  const database = createDatabase(join(directory, "test.sqlite"));
  seedDevelopmentData(database);
  return database;
}

const BODY = [
  "About the role",
  "Join our platform team for a twelve-week Summer 2027 software engineering internship building internal developer tools.",
  "You will write production code, review pull requests with your mentor, and present a project at the end of the summer.",
  "",
  "What you bring",
  "- Experience with TypeScript or Python",
  "- Pursuing a bachelor's degree in computer science or a related field"
].join("\n");

const summer = { season: "summer", year: 2027 } as const;

async function decide(database: DatabaseSync, title: string, content: string, sourceUrl: string) {
  const report = await ingestPosting(
    { title, companyName: "Fictional Harbor Systems", content, sourceUrl, publication: null },
    { database, provider: new UnavailableModelProvider() }
  );
  return postingTargetDecision(database, report.jobId, summer);
}

describe("Track 225: non-US postings at the target's location step", () => {
  it("skips a London posting whose only US place is a footer mailing address", async () => {
    const database = disposableDatabase();
    const decision = await decide(
      database,
      "Software Engineer Intern - Summer 2027",
      `Location: In-Office\nOffice: London, United Kingdom\n\n${BODY}\n\nPlease contact us via mail at 101 Fixture St. San Francisco, CA 94107.`,
      "https://job-boards.greenhouse.io/fictionalharbor/jobs/2250001"
    );
    expect(decision.outcome).toBe("skip");
    expect(decision.reasons).toContain("Location: GB, not the United States.");
  });

  it("skips an Amsterdam-titled posting whose offices include New York", async () => {
    const database = disposableDatabase();
    const decision = await decide(
      database,
      "Deep Learning Research Intern - Summer 2027 - Amsterdam",
      `Location: Amsterdam, Netherlands\nOffice: Amsterdam, Netherlands; New York, United States\n\n${BODY}`,
      "https://job-boards.greenhouse.io/fictionalharbor/jobs/2250002"
    );
    expect(decision.outcome).toBe("skip");
    expect(decision.reasons).toContain("Location: the title names NL, not the United States.");
  });

  it("keeps an Austin, TX posting", async () => {
    const database = disposableDatabase();
    const decision = await decide(
      database,
      "Software Engineering Intern - Summer 2027 - Austin, TX",
      `Location: Austin, TX\n\n${BODY}`,
      "https://job-boards.greenhouse.io/fictionalharbor/jobs/2250003"
    );
    expect(decision.reasons.filter((reason) => reason.startsWith("Location:"))).toEqual([]);
  });
});
