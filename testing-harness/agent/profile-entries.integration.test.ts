import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import { createDatabase, createResumeEntry, listResumeEntries, LOCAL_CANDIDATE_ID, seedDevelopmentData, setResumeEntryOnResume } from "@internship-agent/db";
import type { ResumeEntry } from "@internship-agent/domain";

import { runProfileEntries } from "../../packages/agent/src/profile-entries";

/**
 * (Track 169) `pnpm profile:entries` against a disposable workspace. Every entry is fictional ("Fixture …").
 */

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-profile-entries-"));
  temporaryDirectories.push(directory);
  const database = createDatabase(join(directory, "test.sqlite"));
  seedDevelopmentData(database);
  const output: string[] = [];
  let acquired = 0;
  let released = 0;
  let lockError: string | null = null;
  const run = (argv: string[]) => runProfileEntries(argv, {
    open: () => database,
    close: () => {},
    log: (line) => { output.push(line); },
    lock: () => {
      if (lockError) throw new Error(lockError);
      acquired += 1;
      return () => { released += 1; };
    }
  });
  return { database, output, run, counts: () => ({ acquired, released }), failLock: (message: string) => { lockError = message; } };
}

function current(database: DatabaseSync, company: string, options: { reviewStatus?: "APPROVED" | "PENDING" } = {}): ResumeEntry {
  return createResumeEntry(database, {
    candidateId: LOCAL_CANDIDATE_ID,
    section: "experience",
    content: {
      title: company, role: "Co-Founder", linkLabel: null, linkUrl: null, location: "Fixture City, CA", dateText: "2026",
      bullets: ["Built a fixture product."], startMonth: "2026-05", endMonth: null, isCurrent: true
    },
    source: { kind: "user" },
    reviewStatus: options.reviewStatus ?? "APPROVED"
  });
}

const entry = (database: DatabaseSync, id: string) => listResumeEntries(database, LOCAL_CANDIDATE_ID).find((item) => item.id === id)!;
const revisions = (database: DatabaseSync, id: string) =>
  database.prepare("SELECT id, superseded_at FROM resume_entry_revisions WHERE entry_id = ? ORDER BY created_at, rowid").all(id) as Array<{ id: string; superseded_at: string | null }>;

describe("pnpm profile:entries (Track 169)", () => {
  it("lists the active entries with their choices", async () => {
    const ws = workspace();
    const labs = current(ws.database, "Fixture Labs");
    setResumeEntryOnResume(ws.database, labs.id, LOCAL_CANDIDATE_ID, true);
    expect(await ws.run(["--profile", "demo", "--list"])).toBe(0);
    expect(ws.output).toContain(`${labs.id.slice(0, 8)} experience "Fixture Labs" role "Co-Founder" (current; approved; on resume; not in work history)`);
    expect(ws.output.some((line) => / project "/.test(line) && !/work history/.test(line))).toBe(true);
    ws.output.length = 0;
    expect(await ws.run(["--profile", "demo"])).toBe(0);
    expect(ws.output.length).toBeGreaterThan(0);
    expect(ws.counts().acquired).toBe(0);
  });

  it("sets an experience entry's role as a new approved revision and keeps everything else", async () => {
    const ws = workspace();
    const labs = current(ws.database, "Fixture Labs");
    const before = entry(ws.database, labs.id);
    expect(await ws.run(["--profile", "demo", "--entry", labs.id.slice(0, 8).toUpperCase(), "--role", "  Founding Software Engineer "])).toBe(0);
    const after = entry(ws.database, labs.id);
    expect(after.current.role).toBe("Founding Software Engineer");
    expect(after.current.reviewStatus).toBe("APPROVED");
    expect(after.current.id).not.toBe(before.current.id);
    for (const key of ["title", "linkLabel", "linkUrl", "location", "dateText", "startMonth", "endMonth", "isCurrent", "bullets"] as const) {
      expect(after.current[key], key).toEqual(before.current[key]);
    }
    expect({ onResume: after.onResume, inWorkHistory: after.inWorkHistory }).toEqual({ onResume: before.onResume, inWorkHistory: before.inWorkHistory });
    const rows = revisions(ws.database, labs.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.superseded_at).not.toBeNull();
    expect(ws.output.at(-1)).toBe(`changed ${labs.id.slice(0, 8)} "Fixture Labs" role "Co-Founder" → "Founding Software Engineer" (new approved revision ${after.current.id.slice(0, 8)}; on-resume and work-history choices unchanged)`);
    expect(ws.counts()).toEqual({ acquired: 1, released: 1 });

    // The same role again changes nothing and takes no lock; a full id matches too.
    expect(await ws.run(["--profile", "demo", "--entry", labs.id, "--role", "Founding Software Engineer"])).toBe(0);
    expect(ws.output.at(-1)).toBe(`unchanged ${labs.id.slice(0, 8)} role`);
    expect(ws.counts()).toEqual({ acquired: 1, released: 1 });
    expect(revisions(ws.database, labs.id)).toHaveLength(2);
  });

  it("refuses unknown, ambiguous, project, skills, and pending entries", async () => {
    const ws = workspace();
    const pending = current(ws.database, "Fixture Pending", { reviewStatus: "PENDING" });
    const project = listResumeEntries(ws.database, LOCAL_CANDIDATE_ID).find((item) => item.section === "project")!;
    const skills = listResumeEntries(ws.database, LOCAL_CANDIDATE_ID).find((item) => item.section === "skills")!;
    // Two entries sharing an 8-character prefix.
    const now = new Date().toISOString();
    for (const suffix of ["a", "b"]) {
      const id = `abcdef01-0000-4000-8000-00000000000${suffix}`;
      ws.database.prepare("INSERT INTO resume_entries (id, candidate_id, section, position, archived_at, created_at) VALUES (?, ?, 'experience', ?, NULL, ?)").run(id, LOCAL_CANDIDATE_ID, 90 + suffix.charCodeAt(0), now);
      ws.database.prepare(`INSERT INTO resume_entry_revisions (id, entry_id, title, role, link_label, link_url, location, date_text, start_month, end_month, is_current, bullets_json, source_json, review_status, approved_at, created_at, superseded_at)
        VALUES (?, ?, ?, 'Fixture Intern', NULL, NULL, NULL, NULL, NULL, NULL, 0, '[]', '{"kind":"user"}', 'APPROVED', ?, ?, NULL)`).run(randomUUID(), id, `Fixture ${suffix}`, now, now);
    }
    const cases: Array<[string, string]> = [
      ["00000000", 'No active resume entry matches "00000000".'],
      ["abcdef01", 'Several entries match "abcdef01"; give more characters.'],
      [project.id.slice(0, 8), "Only experience entries carry a role."],
      [skills.id.slice(0, 8), "Only experience entries carry a role."],
      [pending.id.slice(0, 8), "The entry's current revision waits for your approval on the Resume page; approve it first."]
    ];
    for (const [ref, message] of cases) {
      expect(await ws.run(["--profile", "demo", "--entry", ref, "--role", "Fixture Role"]), ref).toBe(1);
      expect(ws.output.at(-1)).toBe(message);
    }
    expect(await ws.run(["--profile", "demo", "--entry", "abcdef01-0000-4000-8000-00000000000a", "--role", "Fixture Role"])).toBe(0);
    expect(ws.counts().acquired).toBe(1);
  });

  it("writes nothing on a dry run, a held lock, or an over-long role", async () => {
    const ws = workspace();
    const labs = current(ws.database, "Fixture Labs");
    expect(await ws.run(["--profile", "demo", "--entry", labs.id.slice(0, 8), "--role", "Founding Software Engineer", "--dry-run"])).toBe(0);
    expect(ws.output.at(-1)).toBe(`would change ${labs.id.slice(0, 8)} "Fixture Labs" role "Co-Founder" → "Founding Software Engineer"`);
    expect(revisions(ws.database, labs.id)).toHaveLength(1);
    expect(await ws.run(["--profile", "demo", "--entry", labs.id.slice(0, 8), "--role", "x".repeat(161)])).toBe(1);
    expect(ws.output.at(-1)).toBe("The role is longer than 160 characters.");
    ws.failLock("another pass holds the pipeline lock.");
    expect(await ws.run(["--profile", "demo", "--entry", labs.id.slice(0, 8), "--role", "Founding Software Engineer"])).toBe(1);
    expect(ws.output.at(-1)).toBe("Not saved: another pass holds the pipeline lock.");
    expect(revisions(ws.database, labs.id)).toHaveLength(1);
    expect(entry(ws.database, labs.id).current.role).toBe("Co-Founder");
  });

  it("prints usage for bad flags and an empty role", async () => {
    const ws = workspace();
    for (const argv of [
      [],
      ["--profile", "other"],
      ["--profile", "demo", "--entry", "abcdef01"],
      ["--profile", "demo", "--role", "Fixture Role"],
      ["--profile", "demo", "--entry", "abcdef01", "--role", "   "],
      ["--profile", "demo", "--list", "--entry", "abcdef01", "--role", "Fixture Role"],
      ["--profile", "demo", "--dry-run"],
      ["--profile", "demo", "--bogus"],
      ["--profile", "demo", "--list", "--list"]
    ]) {
      expect(await ws.run(argv), argv.join(" ")).toBe(2);
      expect(ws.output.at(-1)).toMatch(/^Usage: pnpm profile:entries/);
    }
  });
});
