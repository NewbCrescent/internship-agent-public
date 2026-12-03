import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  getCandidate,
  getCurrentFact,
  getCurrentFacts,
  LOCAL_CANDIDATE_ID,
  saveCandidate,
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";

import { runProfileFacts } from "../../packages/agent/src/profile-facts";

/**
 * `pnpm profile:facts` against a disposable workspace. The protected values
 * here are neutral fixtures, never anyone's real answers.
 */
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function workspace() {
  const directory = mkdtempSync(join(tmpdir(), "internship-agent-profile-facts-"));
  temporaryDirectories.push(directory);
  const database = createDatabase(join(directory, "test.sqlite"));
  seedDevelopmentData(database);
  const files = new Map<string, string>();
  const output: string[] = [];
  let closes = 0;
  const run = (argv: string[]) => runProfileFacts(argv, {
    open: () => database,
    close: () => { closes += 1; },
    readFile: (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error("missing");
      return text;
    },
    log: (line) => { output.push(line); }
  });
  return { database, files, output, run, closes: () => closes };
}

const factCount = (database: DatabaseSync) =>
  (database.prepare("SELECT COUNT(*) AS count FROM candidate_facts").get() as { count: number }).count;

const PROTECTED_FIXTURES = ["female", "asian", "protected_veteran", "has_disability", "never_served"];
const FULL_FILE = {
  facts: [
    { key: "how_heard", value: "Company website" },
    { key: "previously_worked_here", value: false },
    { key: "previously_worked_here", scope: { kind: "company", name: "Vandelay" }, value: true, note: "Interned there before." },
    { key: "age_18_or_older", value: true },
    { key: "pronouns", value: "they/them" },
    { key: "relatives_at_company", value: false },
    { key: "available_end_date", value: "2030-08-15" },
    { key: "work_arrangement", value: true },
    { key: "willing_to_relocate", scope: { kind: "country", code: "US" }, value: true },
    { key: "eeo_gender", value: "female" },
    { key: "eeo_race_ethnicity", value: "asian" },
    { key: "eeo_veteran_status", value: "protected_veteran" },
    { key: "eeo_disability_status", value: "has_disability" },
    // (Track 134) U.S. military service, a protected self-identification answer.
    { key: "eeo_military_service", value: "never_served" }
  ]
};

describe("pnpm profile:facts", () => {
  it("writes every fact with user provenance, supersedes the global relocation answer, and never prints protected values", async () => {
    const { database, files, output, run, closes } = workspace();
    const legacy = saveCandidateFact(database, {
      candidateId: LOCAL_CANDIDATE_ID,
      key: "willing_to_relocate",
      scope: { kind: "global" },
      value: true,
      source: "user",
      sourceDetail: { kind: "remembered_answer", question: "Relocate?" },
      confidence: 1,
      rememberedAt: "2026-01-01T00:00:00.000Z"
    });
    files.set("facts.json", JSON.stringify(FULL_FILE));

    expect(await run(["--profile", "demo", "--set-file", "facts.json"])).toBe(0);
    expect(closes()).toBe(1);
    const country = getCurrentFact(database, LOCAL_CANDIDATE_ID, "willing_to_relocate", { kind: "country", code: "US" })!;
    expect(getCurrentFact(database, LOCAL_CANDIDATE_ID, "willing_to_relocate", { kind: "global" })).toBeNull();
    expect(database.prepare("SELECT superseded_by_id FROM candidate_facts WHERE id = ?").get(legacy.id)).toEqual({ superseded_by_id: country.id });
    expect(output).toContain("superseded willing_to_relocate [global] by [country:US]");
    expect(output).toContain("set previously_worked_here [company:vandelay]: Yes");
    expect(output).toContain("set how_heard [global]: Company website");
    for (const key of ["eeo_gender", "eeo_race_ethnicity", "eeo_veteran_status", "eeo_disability_status", "eeo_military_service"]) {
      expect(output).toContain(`set ${key} [global]: set`);
    }
    const printed = output.join("\n").toLowerCase();
    for (const value of PROTECTED_FIXTURES) expect(printed).not.toContain(value);

    const facts = getCurrentFacts(database, LOCAL_CANDIDATE_ID);
    expect(facts).toHaveLength(FULL_FILE.facts.length);
    for (const fact of facts) {
      expect(fact.source).toBe("user");
      expect(fact.sourceDetail.kind).toBe("profile");
    }
    expect(facts.find((fact) => fact.key === "previously_worked_here" && fact.scope.kind === "company")?.sourceDetail.question).toBe("Interned there before.");

    output.length = 0;
    expect(await run(["--profile", "demo"])).toBe(0);
    expect(output).toContain("eeo_gender [global]: set");
    expect(output).toContain("eeo_military_service [global]: set");
    for (const value of PROTECTED_FIXTURES) expect(output.join("\n").toLowerCase()).not.toContain(value);

    output.length = 0;
    const before = factCount(database);
    expect(await run(["--profile", "demo", "--set-file", "facts.json"])).toBe(0);
    expect(output.filter((line) => line.startsWith("unchanged "))).toHaveLength(FULL_FILE.facts.length);
    expect(factCount(database)).toBe(before);
    database.close();
  });

  it("writes nothing on a dry run", async () => {
    const { database, files, output, run } = workspace();
    files.set("facts.json", JSON.stringify(FULL_FILE));
    const before = factCount(database);
    expect(await run(["--profile", "demo", "--set-file", "facts.json", "--dry-run"])).toBe(0);
    expect(factCount(database)).toBe(before);
    expect(output.every((line) => line.startsWith("would "))).toBe(true);
    database.close();
  });

  it("validates the whole file first and never echoes a rejected protected value", async () => {
    const { database, files, output, run } = workspace();
    const before = factCount(database);
    files.set("bad-protected.json", JSON.stringify({ facts: [{ key: "how_heard", value: "Company website" }, { key: "eeo_gender", value: "x-invalid-x" }] }));
    expect(await run(["--profile", "demo", "--set-file", "bad-protected.json"])).toBe(1);
    expect(factCount(database)).toBe(before);
    expect(output.join("\n")).not.toContain("x-invalid-x");
    expect(output).toContain("invalid: eeo_gender [global]: value or scope not allowed");
    // (Track 134) An unlisted military service value fails without being echoed.
    files.set("bad-service.json", JSON.stringify({ facts: [{ key: "eeo_military_service", value: "OPTION-PELICAN" }] }));
    expect(await run(["--profile", "demo", "--set-file", "bad-service.json"])).toBe(1);
    expect(output.join("\n")).not.toContain("OPTION-PELICAN");
    expect(output).toContain("invalid: eeo_military_service [global]: value or scope not allowed");

    files.set("global-yes.json", JSON.stringify({ facts: [{ key: "previously_worked_here", value: true }] }));
    expect(await run(["--profile", "demo", "--set-file", "global-yes.json"])).toBe(1);
    files.set("unknown-key.json", JSON.stringify({ facts: [{ key: "favorite_color", value: "x-secret-x" }] }));
    expect(await run(["--profile", "demo", "--set-file", "unknown-key.json"])).toBe(1);
    files.set("not-json.json", "{ facts: x-secret-x");
    expect(await run(["--profile", "demo", "--set-file", "not-json.json"])).toBe(1);
    expect(output.join("\n")).not.toContain("x-secret-x");
    expect(factCount(database)).toBe(before);

    expect(await run(["--set-file", "global-yes.json"])).toBe(2);
    expect(await run(["--profile", "staging"])).toBe(2);
    expect(output.at(-1)).toMatch(/^Usage: pnpm profile:facts --profile real\|demo/);
    database.close();
  });

  it("revokes a saved answer", async () => {
    const { database, files, output, run } = workspace();
    files.set("set.json", JSON.stringify({ facts: [{ key: "eeo_gender", value: "female" }] }));
    expect(await run(["--profile", "demo", "--set-file", "set.json"])).toBe(0);
    files.set("revoke.json", JSON.stringify({ revoke: [{ key: "eeo_gender" }, { key: "pronouns" }] }));
    expect(await run(["--profile", "demo", "--set-file", "revoke.json"])).toBe(0);
    expect(output).toContain("revoked eeo_gender [global]");
    expect(output).toContain("not found pronouns [global]");
    expect(getCurrentFact(database, LOCAL_CANDIDATE_ID, "eeo_gender", { kind: "global" })).toBeNull();
    database.close();
  });

  it("accepts the 2026-11-24 keys and never prints the new protected values", async () => {
    const { database, files, output, run } = workspace();
    files.set("new.json", JSON.stringify({
      facts: [
        { key: "willing_background_check", scope: { kind: "global" }, value: true },
        { key: "willing_to_relocate_at_own_expense", scope: { kind: "country", code: "US" }, value: true },
        { key: "eeo_sexual_orientation", scope: { kind: "global" }, value: "asexual" },
        { key: "eeo_transgender", scope: { kind: "global" }, value: "not_transgender" }
      ]
    }));
    expect(await run(["--profile", "demo", "--set-file", "new.json"])).toBe(0);
    expect(output).toContain("set willing_background_check [global]: Yes");
    expect(output).toContain("set willing_to_relocate_at_own_expense [country:US]: Yes");
    expect(output).toContain("set eeo_sexual_orientation [global]: set");
    expect(output).toContain("set eeo_transgender [global]: set");
    const printed = output.join("\n").toLowerCase();
    expect(printed).not.toContain("asexual");
    expect(printed).not.toContain("not_transgender");
    expect(getCurrentFact(database, LOCAL_CANDIDATE_ID, "eeo_sexual_orientation", { kind: "global" })?.sensitivity).toBe("protected");
    expect(getCurrentFact(database, LOCAL_CANDIDATE_ID, "willing_to_relocate_at_own_expense", { kind: "country", code: "US" })?.value).toBe(true);

    output.length = 0;
    const before = factCount(database);
    files.set("bad.json", JSON.stringify({ facts: [{ key: "eeo_sexual_orientation", value: "x-unlisted-x" }] }));
    expect(await run(["--profile", "demo", "--set-file", "bad.json"])).toBe(1);
    expect(output.join("\n")).not.toContain("x-unlisted-x");
    expect(output).toContain("invalid: eeo_sexual_orientation [global]: value or scope not allowed");
    files.set("bad-scope.json", JSON.stringify({ facts: [{ key: "eeo_transgender", scope: { kind: "country", code: "US" }, value: "transgender" }] }));
    expect(await run(["--profile", "demo", "--set-file", "bad-scope.json"])).toBe(1);
    expect(factCount(database)).toBe(before);
    database.close();
  });

  it("refuses relevant coursework, which is saved only with pnpm profile:coursework", async () => {
    const { database, files, output, run } = workspace();
    const before = factCount(database);
    files.set("coursework.json", JSON.stringify({ facts: [{ key: "relevant_coursework", value: "x" }] }));
    expect(await run(["--profile", "demo", "--set-file", "coursework.json"])).toBe(1);
    expect(output.some((line) => line.startsWith("Invalid fact file at facts.0.key"))).toBe(true);
    files.set("revoke.json", JSON.stringify({ revoke: [{ key: "relevant_coursework" }] }));
    expect(await run(["--profile", "demo", "--set-file", "revoke.json"])).toBe(1);
    expect(factCount(database)).toBe(before);
    database.close();
  });

  it("fills only the high school's missing details from a highSchool file, and never prints a value", async () => {
    const { database, files, output, run } = workspace();
    saveCandidate(database, LOCAL_CANDIDATE_ID, {
      fullName: "Jordan Rivera", highSchoolName: "Northwind High School", highSchoolStartYear: "2021", highSchoolEndYear: "2025"
    });
    const updatedAt = () => getCandidate(database, LOCAL_CANDIDATE_ID)?.updatedAt;
    const before = { facts: factCount(database), updatedAt: updatedAt() };
    const values = ["Springfield", "Oregon", "97477", "Northwind", "The fixture's statement of 2026-11-26"];
    const school = { school: "Northwind High School", city: "Springfield", region: "Oregon", postalCode: "97477", startYear: "2021", source: "The fixture's statement of 2026-11-26" };
    files.set("high-school.json", JSON.stringify({ highSchool: school }));

    expect(await run(["--profile", "demo", "--set-file", "high-school.json", "--dry-run"])).toBe(0);
    expect(output.splice(0)).toEqual([
      "would set high school city [profile]: set",
      "would set high school state [profile]: set",
      "would set high school ZIP code [profile]: set",
      "unchanged high school start year [profile]: set",
      "would record the high school's source [profile]"
    ]);
    expect(getCandidate(database, LOCAL_CANDIDATE_ID)).toMatchObject({ highSchoolCity: undefined, highSchoolSource: undefined });
    expect(updatedAt()).toBe(before.updatedAt);

    expect(await run(["--profile", "demo", "--set-file", "high-school.json"])).toBe(0);
    const lines = output.splice(0);
    expect(lines).toEqual([
      "set high school city [profile]: set",
      "set high school state [profile]: set",
      "set high school ZIP code [profile]: set",
      "unchanged high school start year [profile]: set",
      "recorded the high school's source [profile]"
    ]);
    expect(getCandidate(database, LOCAL_CANDIDATE_ID)).toMatchObject({
      highSchoolName: "Northwind High School", highSchoolStartYear: "2021", highSchoolEndYear: "2025",
      highSchoolCity: "Springfield", highSchoolRegion: "Oregon", highSchoolPostalCode: "97477", highSchoolSource: school.source
    });
    expect(factCount(database)).toBe(before.facts);

    // A saved value that differs is kept, never overwritten.
    files.set("differs.json", JSON.stringify({ highSchool: { ...school, city: undefined, region: undefined, postalCode: undefined, startYear: "2020" } }));
    expect(await run(["--profile", "demo", "--set-file", "differs.json"])).toBe(0);
    expect(output.splice(0)).toEqual(["kept high school start year [profile]: the saved value differs and is not overwritten"]);
    expect(getCandidate(database, LOCAL_CANDIDATE_ID)?.highSchoolStartYear).toBe("2021");

    // Another school, or an unknown key, writes nothing.
    const saved = getCandidate(database, LOCAL_CANDIDATE_ID);
    files.set("other.json", JSON.stringify({ highSchool: { ...school, school: "Southwind High School", endYear: "2024" } }));
    expect(await run(["--profile", "demo", "--set-file", "other.json"])).toBe(1);
    expect(output.splice(0)).toEqual(["The saved high school is not the one the file names; nothing was written."]);
    files.set("unknown.json", JSON.stringify({ highSchool: { ...school, county: "Lane" } }));
    expect(await run(["--profile", "demo", "--set-file", "unknown.json"])).toBe(1);
    expect(output.splice(0)).toEqual(["Invalid high school file at highSchool."]);
    expect(getCandidate(database, LOCAL_CANDIDATE_ID)).toEqual(saved);

    for (const line of lines) {
      for (const value of values) expect(line).not.toContain(value);
    }
    database.close();
  });
});
