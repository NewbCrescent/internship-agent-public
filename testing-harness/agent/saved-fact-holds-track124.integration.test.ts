import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getBrowserRun, getJobPosting, LOCAL_CANDIDATE_ID, saveBrowserRun, saveCandidateFact, type SaveCandidateFactInput } from "@internship-agent/db";
import type { BrowserRun, PauseRecord } from "@internship-agent/domain";
import { answerRunPause, recheckRunPauses, resolveCandidateQuestion, startBrowserRun } from "@internship-agent/agent";

import { acquirePipelineLock } from "../../packages/agent/src/pipeline-lock";
import { buildScoreboard } from "../../packages/agent/src/pipeline-scoreboard";
import { runQuestionsRecheckCommand } from "../../packages/agent/src/run-answer";
import { postingQuestionContext } from "../../packages/agent/src/saved-answers";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * Track 124 against disposable workspaces: the stop re-check refreshes the saved-fact link of open stops today's
 * rules tie to a different saved fact (or none) or hold by rule, so the board files them as the candidate's
 * questions instead of "saved fact not used". Wordings modelled on stored pause labels (captured 2026-12-02); every
 * name, place, and date is fictional. No browser, no network, no model.
 */

type Workspace = { database: DatabaseSync; dataDir: string; jobId: string };

const savedManual = process.env.INTERNSHIP_AGENT_MANUAL_ONLY;

beforeEach(() => {
  delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("No network in this suite.");
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (savedManual === undefined) delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  else process.env.INTERNSHIP_AGENT_MANUAL_ONLY = savedManual;
  cleanupTemporaryDirectories();
});

function saveFact(database: DatabaseSync, input: Pick<SaveCandidateFactInput, "key" | "scope" | "value">) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, source: "user", sourceDetail: { kind: "profile" }, confidence: 1, rememberedAt: "2026-12-02T00:00:00.000Z", ...input
  });
}

/** A workspace whose posting is in Fixture City, U.S., with a fictional graduation date and a U.S.-wide relocation Yes. */
function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  const jobId = approvedJobId(database);
  database.prepare("UPDATE job_locations SET city = 'Fixture City', country_code = 'US' WHERE job_id = ?").run(jobId);
  saveFact(database, { key: "graduation_date", scope: { kind: "global" }, value: "2032-05-15" });
  saveFact(database, { key: "willing_to_relocate", scope: { kind: "country", code: "US" }, value: true });
  return { database, dataDir, jobId };
}

const FULL_TIME = "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment (not internship employment) at Fixture Co?";
const FULL_TIME_OPTIONS = ["Before July 2032", "July 2032 - December 2032", "2033 or later"];
const PERMANENT = "If offered a full-time role upon completion of your degree, would you be willing to relocate permanently to the role's primary site location?";

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

/** A label clipped at the pause record's 300-character limit. */
function clipped(label: string): string {
  const padded = `${label} Fixture Co reviews every application with care and will reach out about next steps after the review. ${"Fixture Co values every applicant. ".repeat(6)}`;
  return `${padded.slice(0, 299)}…`;
}

async function heldRun(ws: Workspace, pauses: PauseRecord[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000124/apply", {
    database: ws.database,
    dataDir: ws.dataDir,
    openPage: async () => fakePage({ controls: [{ tag: "select", id: "python", label: "Do you use Python? *", required: true, options: ["Yes", "No"] }, { tag: "button", label: "Submit application" }] }),
    voiceDrafter: null,
    pauseReviewer: null
  });
  const now = new Date().toISOString();
  return saveBrowserRun(ws.database, {
    ...report.run,
    id: randomUUID(),
    status: "paused-needs-input",
    decisions: pauses.map((pause) => ({
      fieldId: pause.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: pause.question, key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: false }
    })),
    pauses,
    submissionApprovedAt: null,
    createdAt: now,
    updatedAt: now
  });
}

const runRows = (ws: Workspace) => ws.database.prepare("SELECT id, updated_at, pauses_json FROM browser_runs ORDER BY id").all();
const blockerFor = (ws: Workspace, company: RegExp | string) => buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 })
  .blockers.map(({ label, kind, category }) => ({ label, kind, category }))
  .filter((blocker) => (typeof company === "string" ? blocker.label.includes(company) : company.test(blocker.label)));

describe("the stop re-check refreshes stale saved-fact links (Track 124)", () => {
  it("clears a key today's rules no longer tie to the stop, writing only with apply, and the board then files the question", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    expect(blockerFor(ws, "graduation_date")).toEqual([{ label: "saved fact not used: graduation_date", kind: "saved-fact-unused", category: "needs-fix" }]);

    const before = runRows(ws);
    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches).toEqual([]);
    expect(dry.refreshed).toEqual([{ index: 0, label: FULL_TIME }]);
    expect(runRows(ws)).toEqual(before);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 0, label: FULL_TIME }]);
    const pause = getBrowserRun(ws.database, held.id)!.pauses[0]!;
    expect(pause).toMatchObject({ status: "open", answer: null, suggestedKey: null, suggestedScope: null });
    expect(blockerFor(ws, "graduation_date")).toEqual([]);
    expect(blockerFor(ws, /earliest you are eligible/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);

    // A second re-check finds nothing left to refresh.
    expect((await recheckRunPauses(ws.database, held.id, { apply: false })).refreshed).toEqual([]);
    ws.database.close();
  });

  it("adds heldByRule to a stop the resolver holds, keeping its key and scope", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(PERMANENT, "permanent", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US" })]);
    expect(blockerFor(ws, "willing_to_relocate")).toEqual([{ label: "saved fact not used: willing_to_relocate", kind: "saved-fact-unused", category: "needs-fix" }]);

    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 0, label: PERMANENT }]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({
      status: "open", suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true
    });
    expect(blockerFor(ws, "willing_to_relocate")).toEqual([]);
    expect(blockerFor(ws, /relocate permanently/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    ws.database.close();
  });

  it("leaves a clipped label whose key changed untouched, and only adds the flag to one whose key and scope match", async () => {
    const ws = workspace();
    const stale = clipped(FULL_TIME);
    const holding = clipped(PERMANENT);
    expect(stale.length).toBe(300);
    const held = await heldRun(ws, [
      questionPause(stale, "stale", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" }),
      questionPause(holding, "holding", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US" })
    ]);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([{ index: 1, label: holding }]);
    const [first, second] = getBrowserRun(ws.database, held.id)!.pauses;
    expect(first).toMatchObject({ suggestedKey: "graduation_date", suggestedScope: "global" });
    expect(first!.heldByRule).toBeUndefined();
    expect(second).toMatchObject({ suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true });
    ws.database.close();
  });

  it("does not list a stop whose link is already current", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [
      questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS }),
      questionPause(PERMANENT, "permanent", { fieldKind: "radio", suggestedKey: "willing_to_relocate", suggestedScope: "country:US", heldByRule: true })
    ]);
    const before = runRows(ws);
    const applied = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(applied.refreshed).toEqual([]);
    expect(runRows(ws)).toEqual(before);
    ws.database.close();
  });

  it("writes nothing when the run moves while it is re-checked", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    const pending = recheckRunPauses(ws.database, held.id, { apply: true });
    // The run was read before the first await; it moves before the write.
    ws.database.prepare("UPDATE browser_runs SET updated_at = ? WHERE id = ?").run(new Date(Date.now() + 60_000).toISOString(), held.id);
    const result = await pending;
    expect(result.refreshed).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ suggestedKey: "graduation_date", suggestedScope: "global" });
    ws.database.close();
  });

  it("prints the refreshed count only when there is one, never a saved value", async () => {
    const ws = workspace();
    const held = await heldRun(ws, [questionPause(FULL_TIME, "fulltime", { options: FULL_TIME_OPTIONS, suggestedKey: "graduation_date", suggestedScope: "global" })]);
    const output: string[] = [];
    const deps = {
      openReadOnly: () => ws.database, closeReadOnly: () => {}, open: () => ws.database, close: () => {},
      dataDir: () => ws.dataDir, acquireLock: (dataDir: string) => acquirePipelineLock(dataDir), log: (line: string) => output.push(line)
    };
    expect(await runQuestionsRecheckCommand(["--profile", "demo"], deps)).toBe(0);
    const posting = getJobPosting(ws.database, ws.jobId)!;
    expect(output[0]).toBe(`Run ${held.id.slice(0, 8)}: ${posting.companyName} — ${posting.title}: Q1 reclassified`);
    expect(output[output.length - 1]).toBe("Stale question classifications that would be refreshed: 1 (today's rules tie them to a different saved fact, or none, or say the saved fact does not settle them).");
    expect(output.join("\n")).not.toContain("2032-05-15");

    output.length = 0;
    expect(await runQuestionsRecheckCommand(["--profile", "demo", "--apply"], deps)).toBe(0);
    expect(output[output.length - 1]).toMatch(/^Stale question classifications refreshed: 1 \(/);

    output.length = 0;
    expect(await runQuestionsRecheckCommand(["--profile", "demo"], deps)).toBe(0);
    expect(output.some((line) => line.startsWith("Stale question classifications"))).toBe(false);
    expect(output.some((line) => line.includes("reclassified"))).toBe(false);
    ws.database.close();
  });
});

describe("rechecking application-specific saved-answer holds (Track 125)", () => {
  const global = { kind: "global" } as const;
  const us = { kind: "country", code: "US" } as const;
  const unrestricted = "Are you legally authorized to work in the United States without restrictions for any employer (such as U.S. citizen, lawful permanent resident, asylee, or refugee?)?";
  const unrestrictedYes = "Yes, I have the authorization to work in the United States without any restrictions";
  const unrestrictedNo = "No, I do not have the authorization to work in the United States without any restrictions";
  const authorization = "Are you legally authorized to work in the United States?";
  const permitOptions = [
    "YES: If you currently hold a valid work permit (such as OPT, CPT, or an existing H-1B transfer).",
    "NO: If you do not have any active, legal authorization to work in the country right now."
  ];
  const office = "This internship is based in California. Are you able to work in our office 3 days/week throughout the internship? Please select the best office location option below. (Please note that we will not provide relocation support or housing assistance, and ask that our interns reside in the office location.)".slice(0, 300);
  const cities = ["Fixture City", "Fictional Grove", "None of these"];
  const government = clipped("Certain federal law may require that you inform your federal agency of contacts regarding prospective employment with federal contractors including Fixture Space and all affiliated companies. Fixture Space requires all prospective employees to comply with applicable conflict of interest laws.");
  const statuses = ["Select One", "A current", "A former", "Not a current or former"];
  const checklist = "The following statements are intended to preliminarily identify potential conflicts of interest that may arise as a result of your government service. (Select all that apply)";
  const activities = ["I am/was an official involved with contracts where Fixture Space is/was a bidder or offeror.",
    "I am/was otherwise involved with Fixture Space while employed by the government.", "None of the above."];
  const authLink = { suggestedKey: "authorized_to_work", suggestedScope: "country:US" };
  const officeLink = { suggestedKey: "willing_to_relocate_at_own_expense", suggestedScope: "country:US" };
  const conflictLink = { suggestedKey: "conflict_of_interest", suggestedScope: "global" };

  function saveChoiceFacts(ws: Workspace) {
    saveFact(ws.database, { key: "authorized_to_work", scope: us, value: true });
    saveFact(ws.database, { key: "us_citizen", scope: global, value: true });
    saveFact(ws.database, { key: "willing_to_relocate_at_own_expense", scope: us, value: true });
    saveFact(ws.database, { key: "conflict_of_interest", scope: global, value: false });
    saveFact(ws.database, { key: "how_heard", scope: global, value: "Job board" });
  }

  function replayPauses() {
    return [
      questionPause(unrestricted, "unrestricted", { ...authLink, options: ["Select One", unrestrictedYes, unrestrictedNo] }),
      questionPause("How Did You Hear About Us?", "source", { suggestedKey: "how_heard", suggestedScope: "global",
        options: ["Select One", "Employee/Advisor Referral", "Other/Non-Referral"] }),
      questionPause(authorization, "permit-one", { ...authLink, fieldKind: "radio", options: permitOptions }),
      questionPause(authorization, "permit-two", { ...authLink, fieldKind: "radio", options: permitOptions }),
      questionPause(office, "office-one", { ...officeLink, fieldKind: "checkbox", options: cities }),
      questionPause(office, "office-two", { ...officeLink, fieldKind: "checkbox", options: cities }),
      questionPause(government, "government", { ...conflictLink, options: statuses }),
      questionPause(checklist, "activities", { ...conflictLink, options: activities, multiple: true })
    ];
  }

  const memoryRows = (ws: Workspace) => [
    ws.database.prepare("SELECT * FROM candidate_facts ORDER BY id").all(),
    ws.database.prepare("SELECT * FROM candidate_question_answers ORDER BY id").all(),
    ws.database.prepare("SELECT * FROM candidate_question_aliases ORDER BY id").all()
  ];

  it("settles only verified matches and reclassifies the narrower choices without recording aliases for the holds", async () => {
    const ws = workspace();
    saveChoiceFacts(ws);
    const initialPauses = replayPauses();
    const held = await heldRun(ws, initialPauses);
    const before = runRows(ws);
    const beforeMemory = memoryRows(ws);
    for (const key of ["authorized_to_work", "how_heard", "willing_to_relocate_at_own_expense", "conflict_of_interest"]) {
      // (Track 149) Both office stops carry a label clipped at 300 characters, so their blocker is "question read cut off".
      expect(blockerFor(ws, key)).toContainEqual(key === "willing_to_relocate_at_own_expense"
        ? { label: `question read cut off: ${key}`, kind: "clipped-question", category: "needs-fix" }
        : { label: `saved fact not used: ${key}`, kind: "saved-fact-unused", category: "needs-fix" });
    }

    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([
      ["unrestricted", "standard_answer"], ["source", "saved_fact"]
    ]);
    expect(dry.refreshed.map(({ index }) => index)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(dry.left.filter(({ aiEligible }) => !aiEligible).map(({ index }) => index)).toEqual([4, 5, 6, 7]);
    expect(runRows(ws)).toEqual(before);
    expect(memoryRows(ws)).toEqual(beforeMemory);

    expect(await recheckRunPauses(ws.database, held.id, { apply: true })).toEqual(dry);
    const pauses = getBrowserRun(ws.database, held.id)!.pauses;
    expect(pauses[0]).toMatchObject({ status: "answered", answer: unrestrictedYes, suggestedKey: "unrestricted_us_work_authorization", suggestedScope: "global" });
    expect(pauses[1]).toMatchObject({ status: "answered", answer: "Other/Non-Referral" });
    expect(pauses.slice(2)).toEqual(initialPauses.slice(2).map((pause) => ({ ...pause, heldByRule: true })));
    const after = memoryRows(ws);
    expect(after.slice(0, 2)).toEqual(beforeMemory.slice(0, 2));
    expect(after[2]).toHaveLength((beforeMemory[2]?.length ?? 0) + 2);
    expect(buildScoreboard({ database: ws.database, dataDir: ws.dataDir, now: new Date(), days: 7 }).blockers
      .filter((blocker) => blocker.kind === "saved-fact-unused")).toEqual([]);
    expect(blockerFor(ws, /internship is based in california/)).toEqual([expect.objectContaining({ kind: "question", category: "needs-candidate" })]);
    const second = await recheckRunPauses(ws.database, held.id, { apply: true });
    expect(second.matches).toEqual([]);
    expect(second.refreshed).toEqual([]);
    expect(memoryRows(ws)).toEqual(after);
    ws.database.close();
  });

  it("uses office and government answers for one run even on older holds", async () => {
    const ws = workspace();
    saveChoiceFacts(ws);
    const pauses = replayPauses().slice(4);
    const held = await heldRun(ws, pauses);
    const before = memoryRows(ws);
    const values = [cities[0]!, cities[1]!, statuses[1]!, activities[2]!];
    for (const [index, pause] of pauses.entries()) {
      const result = await answerRunPause(held.id, pause.fieldId, values[index]!, true, { database: ws.database });
      expect(result.outcome).toMatchObject({ saved: false, reason: "fact_rule" });
      expect(result.run.pauses[index]).toMatchObject({ status: "answered", answer: values[index] });
    }
    expect(memoryRows(ws)).toEqual(before);
    ws.database.close();
  });

  it("does not preserve an incompatible link on a clipped office question", async () => {
    const ws = workspace();
    saveChoiceFacts(ws);
    const held = await heldRun(ws, [
      questionPause(office, "office", { suggestedKey: "willing_to_relocate_at_own_expense", suggestedScope: "country:CA", fieldKind: "checkbox", options: cities })
    ]);
    expect((await recheckRunPauses(ws.database, held.id, { apply: true })).refreshed).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ suggestedScope: "country:CA", status: "open" });
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]!.heldByRule).toBeUndefined();
    ws.database.close();
  });

  it.each([
    { status: null, citizenship: null, authorized: true, expected: "NEEDS_INPUT" },
    { status: "A lawful permanent resident of the United States", citizenship: null, authorized: null, expected: "RESOLVED", answer: "Yes" },
    { status: "A U.S. citizen or national", citizenship: null, authorized: null, expected: "RESOLVED", answer: "Yes" },
    { status: "U.S. person (protected individual)", citizenship: null, authorized: true, expected: "NEEDS_INPUT" },
    { status: "I am not a permanent resident", citizenship: null, authorized: true, expected: "NEEDS_INPUT" },
    { status: null, citizenship: true, authorized: false, expected: "NEEDS_INPUT" },
    { status: null, citizenship: null, authorized: false, expected: "RESOLVED", answer: "No" },
    { status: null, citizenship: true, authorized: null, expected: "REQUIRES_CONFIRMATION", confirm: true }
  ])("uses strict user-sourced unrestricted-work evidence ($expected, $status)", async ({ status, citizenship, authorized, expected, answer, confirm }) => {
    const ws = workspace();
    if (status !== null) saveFact(ws.database, { key: "us_person_export_controls", scope: global, value: status });
    if (citizenship !== null) saveFact(ws.database, { key: "us_citizen", scope: global, value: citizenship });
    if (authorized !== null) saveFact(ws.database, { key: "authorized_to_work", scope: us, value: authorized });
    if (confirm) ws.database.prepare("UPDATE candidate_facts SET reuse_policy = 'confirm' WHERE key = 'us_citizen'").run();
    const result = await resolveCandidateQuestion(unrestricted, { countryCode: "US" }, { database: ws.database });
    expect(result.status).toBe(expected);
    if (answer) expect(result).toMatchObject({ displayAnswer: answer, fact: { key: "unrestricted_us_work_authorization", source: "user" } });
    ws.database.close();
  });
});

// Track 204 (2026-12-07): the any-employer wording naming the posting's country without naming it (captured from
// Underwriters Laboratories' Workday pause record); postings, places, and answers are fictional.
describe("rechecking the any-employer question in the posting's country (Track 204)", () => {
  const LABEL = "Are you legally authorized to work for any employer in the country to which you are applying?";
  const pause = () => questionPause(LABEL, "any-employer", { options: ["Select One", "Yes", "No"], heldByRule: true });
  const memoryRows = (ws: Workspace) => [
    ws.database.prepare("SELECT * FROM candidate_facts ORDER BY id").all(),
    ws.database.prepare("SELECT * FROM candidate_question_answers ORDER BY id").all()
  ];
  const postingCountry = (ws: Workspace) => postingQuestionContext(getJobPosting(ws.database, ws.jobId)).postingCountryCode;

  it("answers it on a U.S. posting from a user-saved citizenship, writing only with apply", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "us_citizen", scope: { kind: "global" }, value: true });
    expect(postingCountry(ws)).toBe("US");
    const held = await heldRun(ws, [pause()]);
    const before = runRows(ws);
    const beforeMemory = memoryRows(ws);

    const dry = await recheckRunPauses(ws.database, held.id, { apply: false });
    expect(dry.matches.map(({ fieldId, kind }) => [fieldId, kind])).toEqual([["any-employer", "standard_answer"]]);
    expect(runRows(ws)).toEqual(before);
    expect(memoryRows(ws)).toEqual(beforeMemory);

    expect(await recheckRunPauses(ws.database, held.id, { apply: true })).toEqual(dry);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({
      status: "answered", answer: "Yes", suggestedKey: "unrestricted_us_work_authorization", suggestedScope: "global"
    });
    ws.database.close();
  });

  it("holds it when the posting states no country", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "us_citizen", scope: { kind: "global" }, value: true });
    ws.database.prepare("UPDATE job_locations SET raw = 'Remote', city = 'Remote', region = NULL, country_code = NULL WHERE job_id = ?").run(ws.jobId);
    expect(postingCountry(ws)).toBeUndefined();
    const held = await heldRun(ws, [pause()]);
    expect((await recheckRunPauses(ws.database, held.id, { apply: true })).matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("holds it when the posting is in two countries", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "us_citizen", scope: { kind: "global" }, value: true });
    ws.database.prepare(`INSERT INTO job_locations (id, job_id, raw, city, region, country_code, work_mode, span_start, span_end, span_excerpt)
      SELECT ?, job_id, 'Fixture Harbor, Canada', 'Fixture Harbor', NULL, 'CA', work_mode, span_start, span_end, span_excerpt FROM job_locations WHERE job_id = ? LIMIT 1`)
      .run(randomUUID(), ws.jobId);
    expect(postingCountry(ws)).toBeUndefined();
    const held = await heldRun(ws, [pause()]);
    expect((await recheckRunPauses(ws.database, held.id, { apply: true })).matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });

  it("never answers it from ordinary work authorization alone", async () => {
    const ws = workspace();
    saveFact(ws.database, { key: "authorized_to_work", scope: { kind: "country", code: "US" }, value: true });
    const held = await heldRun(ws, [pause()]);
    expect((await recheckRunPauses(ws.database, held.id, { apply: true })).matches).toEqual([]);
    expect(getBrowserRun(ws.database, held.id)!.pauses[0]).toMatchObject({ status: "open", answer: null });
    ws.database.close();
  });
});
