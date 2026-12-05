import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  getBrowserRun,
  getCurrentFact,
  getJobPosting,
  listApplicationEvents,
  LOCAL_CANDIDATE_ID,
  revokeCandidateFact,
  saveCandidateFact,
  updateBrowserRun
} from "@internship-agent/db";
import type { RawControl } from "@internship-agent/browser";
import type { BrowserRun, FactScope, FillDecision, PauseRecord } from "@internship-agent/domain";
import { continueBrowserRun, startBrowserRun } from "@internship-agent/agent";

import { acquirePipelineLock } from "../../packages/agent/src/pipeline-lock";
import { runAnswerCommand, type RunCommandDeps } from "../../packages/agent/src/run-answer";
import { revokedFactDecision } from "../../packages/agent/src/stale-fact-decisions";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace, fakePage } from "./application-record-fixture";

/**
 * (Track 169) Held-run answers against disposable workspaces with fake pages (no browser, no network, no model):
 * `run:answer --replace` replaces an answered question on a held run that is not approved, never a submitted or
 * approved one, and continues only with --continue; and a continue plans again a fill whose saved fact was removed,
 * while a field the candidate answered through a pause keeps that answer. Fictional data only.
 */

const HANDSHAKE_URL = "https://app.joinhandshake.com/apply/900001";
const LANGS_LABEL = "Which programming languages do you use most?";
const PYTHON_LABEL = "Do you use Python? *";
const TALLGRASS = "8. Are you a relative of a \"non-US government official\"? See Disclosure of Non-U.S. Government Official Status and Relationships for definitions.";
const COINBASE = "Are you a relative of a current government official or of someone who was a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?";
const COINBASE_OPTIONS = ["No, I am not a relative of a government official.", "Yes, I am a relative of a current Government Official", "Yes, I am a relative of a former Government Official"];
const NON_COMPETE = "Are you subject to a non-compete agreement?";
const CONFLICT = "Do you have any potential conflicts of interest?";
const ANSWERS = ["FixtureLangAlpha", "FixtureLangBeta", "FixtureLangGamma", "FixtureLangDelta"];
const REMOVED = "was removed; it is planned again with your current answers.";

type Workspace = { database: DatabaseSync; dataDir: string; jobId: string };

const savedManual = process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
beforeEach(() => {
  delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
});
afterEach(() => {
  if (savedManual === undefined) delete process.env.INTERNSHIP_AGENT_MANUAL_ONLY;
  else process.env.INTERNSHIP_AGENT_MANUAL_ONLY = savedManual;
  cleanupTemporaryDirectories();
});

function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  return { database, dataDir, jobId: approvedJobId(database) };
}

function save(ws: Workspace, key: Parameters<typeof saveCandidateFact>[1]["key"], value: boolean | string, scope: FactScope = { kind: "global" }) {
  return saveCandidateFact(ws.database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "profile", question: "Fixture candidate statement." }, confidence: 1, rememberedAt: new Date().toISOString()
  });
}

async function start(ws: Workspace, controls: RawControl[]): Promise<BrowserRun> {
  const report = await startBrowserRun(ws.jobId, HANDSHAKE_URL, { database: ws.database, dataDir: ws.dataDir, openPage: async () => fakePage({ controls }), voiceDrafter: null });
  return report.run;
}

async function continueRun(ws: Workspace, runId: string, controls: RawControl[]): Promise<BrowserRun> {
  const report = await continueBrowserRun(runId, { database: ws.database, dataDir: ws.dataDir, openPage: async () => fakePage({ controls }), voiceDrafter: null, pauseReviewer: null });
  return report.run;
}

function deps(ws: Workspace, controls: RawControl[], output: string[], continued: string[]): Partial<RunCommandDeps> {
  return {
    open: () => ws.database,
    close: () => {},
    dataDir: () => ws.dataDir,
    log: (line) => output.push(line),
    acquireLock: (dataDir) => acquirePipelineLock(dataDir),
    continueRun: async (runId, options) => {
      continued.push(runId);
      return continueBrowserRun(runId, { ...options, openPage: async () => fakePage({ controls }) });
    }
  };
}

const select = (id: string, label: string, options: string[] = ["Yes", "No"]): RawControl => ({ tag: "select", id, label, required: true, options });
const langs: RawControl = { tag: "input", type: "text", id: "langs", label: LANGS_LABEL, required: true };
const submit: RawControl = { tag: "button", label: "Submit application" };

function q(run: BrowserRun, label: string): number {
  const index = run.pauses.findIndex((pause) => pause.label.startsWith(label.replace(/ \*$/, "")));
  if (index < 0) throw new Error(`No pause for ${label}`);
  return index + 1;
}

function fieldOf(run: BrowserRun, label: string): string {
  const decision = run.decisions.find((entry) => entry.field?.label?.startsWith(label.replace(/ \*$/, "")) || entry.reason.includes(label));
  const pause = run.pauses.find((entry) => entry.label.startsWith(label.replace(/ \*$/, "")));
  const id = pause?.fieldId ?? decision?.fieldId;
  if (!id) throw new Error(`No field for ${label}`);
  return id;
}

const events = (ws: Workspace) => listApplicationEvents(ws.database, ws.jobId).map((event) => event.detail ?? "");

describe("run:answer --replace (Track 169)", () => {
  const controls = [select("python", PYTHON_LABEL), langs, submit];

  it("replaces an answered question on a held run, and continues only with --continue", async () => {
    const ws = workspace();
    let run = await start(ws, controls);
    expect(run.status).toBe("paused-needs-input");
    const output: string[] = [];
    const continued: string[] = [];
    const io = deps(ws, controls, output, continued);
    const ref = run.id.slice(0, 8);
    const langsQ = String(q(run, LANGS_LABEL));
    const pythonQ = String(q(run, PYTHON_LABEL));

    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[0]!, "--once"], io)).toBe(0);
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[1]!], io)).toBe(1);
    expect(output.at(-1)).toContain("This pause is already answered; continue the run.");

    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[1]!, "--replace", "--once"], io)).toBe(0);
    expect(output).toContain(`Q${langsQ} replaced: "${LANGS_LABEL}"`);
    expect(output.at(-1)).toBe("Not continued: add --continue to refill the form now.");
    expect(continued).toEqual([]);
    run = getBrowserRun(ws.database, run.id)!;
    expect(run.pauses[Number(langsQ) - 1]).toMatchObject({ status: "answered", answer: ANSWERS[1] });
    const replacedLines = events(ws).filter((line) => line.includes("replaced by you before submission"));
    expect(replacedLines).toEqual([`Answer to "${LANGS_LABEL}" replaced by you before submission; the earlier answer is not used.`]);

    // Answering the last open question continues the run; it then waits for approval with the replaced answer.
    expect(await runAnswerCommand(["--run", ref, "--q", pythonQ, "--answer", "Yes", "--once"], io)).toBe(0);
    expect(continued).toHaveLength(1);
    run = getBrowserRun(ws.database, run.id)!;
    expect(run.status).toBe("awaiting-approval");
    const langsField = run.pauses[Number(langsQ) - 1]!.fieldId;
    expect(run.decisions.find((decision) => decision.fieldId === langsField)).toMatchObject({ action: "fill", value: ANSWERS[1] });

    // An awaiting-approval run takes a replacement: the field waits again and the run is held for input.
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[2]!, "--replace", "--once"], io)).toBe(0);
    run = getBrowserRun(ws.database, run.id)!;
    expect(run.status).toBe("paused-needs-input");
    expect(run.decisions.find((decision) => decision.fieldId === langsField)).toMatchObject({ action: "pause" });
    expect(continued).toHaveLength(1);

    // With --continue it refills the form now.
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[3]!, "--replace", "--once", "--continue"], io)).toBe(0);
    expect(continued).toHaveLength(2);
    run = getBrowserRun(ws.database, run.id)!;
    expect(run.decisions.find((decision) => decision.fieldId === langsField)).toMatchObject({ action: "fill", value: ANSWERS[3] });
    for (const answer of ANSWERS) expect(output.join("\n")).not.toContain(answer);
    for (const answer of ANSWERS) expect(events(ws).join("\n")).not.toContain(answer);
  });

  it("refuses approved, submitted, cancelled, and failed runs, open and derived pauses, and bad flags", async () => {
    const ws = workspace();
    const run = await start(ws, controls);
    const output: string[] = [];
    const continued: string[] = [];
    const io = deps(ws, controls, output, continued);
    const ref = run.id.slice(0, 8);
    const langsQ = String(q(run, LANGS_LABEL));

    // An open pause has nothing to replace.
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[0]!, "--replace", "--once"], io)).toBe(1);
    expect(output.at(-1)).toContain("This pause is not answered yet; answer it without --replace.");
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[0]!, "--once"], io)).toBe(0);

    // A derived answer is revoked, not replaced.
    const answered = getBrowserRun(ws.database, run.id)!;
    const derivedPauses: PauseRecord[] = answered.pauses.map((pause, index) => index === Number(langsQ) - 1
      ? { ...pause, span: { tier: "B", outcome: "derived", check: null, verifier: "agree", citations: ["fixture:item"], basisVersion: null, at: new Date().toISOString() } }
      : pause);
    const plain = answered.pauses;
    updateBrowserRun(ws.database, run.id, { pauses: derivedPauses });
    expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[1]!, "--replace", "--once"], io)).toBe(1);
    expect(output.at(-1)).toContain("--revoke-derived");
    updateBrowserRun(ws.database, run.id, { pauses: plain });

    const before = getBrowserRun(ws.database, run.id)!;
    for (const patch of [
      { status: "paused-needs-input" as const, submissionApprovedAt: new Date().toISOString() },
      { status: "submitted" as const, submissionApprovedAt: null },
      { status: "cancelled" as const, submissionApprovedAt: null },
      { status: "failed" as const, submissionApprovedAt: null }
    ]) {
      updateBrowserRun(ws.database, run.id, patch);
      const snapshot = JSON.stringify(getBrowserRun(ws.database, run.id)!.pauses);
      expect(await runAnswerCommand(["--run", ref, "--q", langsQ, "--answer", ANSWERS[1]!, "--replace", "--once"], io), patch.status).toBe(1);
      expect(output.at(-1)).toContain("only a held run whose submission is not approved can have an answer replaced.");
      expect(JSON.stringify(getBrowserRun(ws.database, run.id)!.pauses)).toBe(snapshot);
    }
    updateBrowserRun(ws.database, run.id, { status: before.status, submissionApprovedAt: null });

    for (const argv of [
      ["--run", ref, "--replace", "--answer", "x"],
      ["--run", ref, "--q", langsQ, "--replace"],
      ["--run", ref, "--q", langsQ, "--replace", "--answer", "  "],
      ["--run", ref, "--q", langsQ, "--replace", "--use-draft"],
      ["--run", ref, "--q", langsQ, "--replace", "--answer", "x", "--use-draft"],
      ["--run", ref, "--q", langsQ, "--replace", "--answer", "x", "--revoke-derived"]
    ]) expect(await runAnswerCommand(argv, io), argv.join(" ")).toBe(2);
    expect(continued).toEqual([]);
    for (const answer of ANSWERS) expect(output.join("\n")).not.toContain(answer);
  });
});

describe("continue plans again a fill whose saved fact was removed (Track 169)", () => {
  it("re-plans the removed fact's field, keeps existing facts and the candidate's pause answers", async () => {
    const ws = workspace();
    save(ws, "relative_government_official", false);
    save(ws, "non_compete", false);
    const controls = [select("tallgrass", TALLGRASS, ["Select One", "No", "Yes"]), select("noncompete", NON_COMPETE), select("conflict", CONFLICT), langs, submit];
    let run = await start(ws, controls);
    const tallgrassField = run.decisions.find((decision) => decision.basis?.kind === "fact" && decision.basis.key === "relative_government_official")?.fieldId;
    expect(tallgrassField).toBeDefined();
    const nonCompeteField = run.decisions.find((decision) => decision.basis?.kind === "fact" && decision.basis.key === "non_compete")!.fieldId;
    expect(run.decisions.find((decision) => decision.fieldId === tallgrassField)).toMatchObject({ action: "choose", value: "No" });

    // The candidate answers the conflict question once (no fact saved); a continue fills it with a fact basis.
    const output: string[] = [];
    const continued: string[] = [];
    expect(await runAnswerCommand(["--run", run.id.slice(0, 8), "--q", String(q(run, CONFLICT)), "--answer", "No", "--once"], deps(ws, controls, output, continued))).toBe(0);
    run = await continueRun(ws, run.id, controls);
    const conflictField = fieldOf(run, CONFLICT);
    const conflictDecision = run.decisions.find((decision) => decision.fieldId === conflictField)!;
    expect(conflictDecision).toMatchObject({ action: "choose", value: "No", basis: { kind: "fact", key: "conflict_of_interest" } });
    expect(getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "conflict_of_interest", { kind: "global" })).toBeNull();
    const before = events(ws).filter((line) => line.includes(REMOVED)).length;
    expect(before).toBe(0);

    // The saved relative answer is revoked; the next continue plans its field again (it now waits for the candidate).
    revokeCandidateFact(ws.database, LOCAL_CANDIDATE_ID, getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "relative_government_official", { kind: "global" })!.id);
    run = await continueRun(ws, run.id, controls);
    expect(run.decisions.find((decision) => decision.fieldId === tallgrassField)).toMatchObject({ action: "pause" });
    expect(run.pauses.find((pause) => pause.fieldId === tallgrassField)).toMatchObject({ status: "open" });
    expect(run.decisions.find((decision) => decision.fieldId === nonCompeteField)).toMatchObject({ action: "choose", value: "No", basis: { kind: "fact", key: "non_compete" } });
    expect(run.decisions.find((decision) => decision.fieldId === conflictField)).toMatchObject({ action: "choose", value: "No" });
    const removed = events(ws).filter((line) => line.includes(REMOVED));
    expect(removed).toHaveLength(1);
    expect(removed[0]).toContain("non-US government official");
    expect(removed.join("\n")).not.toMatch(/"No"|Yes/);
  });

  it("chooses from a newly saved answer for a stale pre-Track-169 decision", async () => {
    const ws = workspace();
    save(ws, "relative_government_employee", true);
    const controls = [select("coinbase", COINBASE, COINBASE_OPTIONS), langs, submit];
    let run = await start(ws, controls);
    const coinbaseField = run.decisions.find((decision) => decision.basis?.kind === "fact" && decision.basis.key === "relative_government_employee")!.fieldId;
    // Model the held run as it was saved before Track 169: a No from the (since revoked) relative_government_official fact.
    const stale: FillDecision = { ...run.decisions.find((decision) => decision.fieldId === coinbaseField)!, action: "choose", value: COINBASE_OPTIONS[0]!, basis: { kind: "fact", key: "relative_government_official", scope: "global" } };
    updateBrowserRun(ws.database, run.id, { decisions: run.decisions.map((decision) => decision.fieldId === coinbaseField ? stale : decision) });
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, stale)).toBe(true);
    run = await continueRun(ws, run.id, controls);
    expect(run.decisions.find((decision) => decision.fieldId === coinbaseField)).toMatchObject({ action: "choose", value: COINBASE_OPTIONS[1] });
    expect(events(ws).filter((line) => line.includes(REMOVED))).toHaveLength(1);
    expect(getJobPosting(ws.database, ws.jobId)).not.toBeNull();
  });

  it("detects only removed stored facts", () => {
    const ws = workspace();
    const fact = save(ws, "conflict_of_interest", false);
    const decision: FillDecision = { fieldId: "f", action: "choose", value: "No", basis: { kind: "fact", key: "conflict_of_interest", scope: "global" }, reason: "Fixture.", pause: null };
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, decision)).toBe(false);
    revokeCandidateFact(ws.database, LOCAL_CANDIDATE_ID, fact.id);
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, decision)).toBe(true);
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, { ...decision, action: "pause" })).toBe(false);
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, { ...decision, basis: { kind: "fact", key: "currently_employed", scope: "global" } })).toBe(false);
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, { ...decision, basis: { kind: "fact", key: "conflict_of_interest", scope: "nonsense" } })).toBe(false);
    expect(revokedFactDecision(ws.database, LOCAL_CANDIDATE_ID, { ...decision, basis: { kind: "profile", field: "email" } })).toBe(false);
  });
});
