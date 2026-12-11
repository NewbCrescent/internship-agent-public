import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getBrowserRun,
  getJobPosting,
  listCurrentQuestionAnswers,
  listFitScores,
  LOCAL_CANDIDATE_ID,
  persistNormalizedPosting,
  getCurrentFact,
  saveApplicationPackage,
  saveBrowserRun
} from "@internship-agent/db";
import {
  answerInboxSubmissionSchema,
  STANDARD_ANSWER_KEYS,
  WORKDAY_REQUIRED_QUESTION_PREFIX,
  type AnswerInboxAnswer,
  type BrowserRun,
  type JobLocation,
  type PauseRecord
} from "@internship-agent/domain";
import {
  answeredContinueBlocker,
  answerInboxOrder,
  listAnswerInbox,
  openPauseRoute,
  readPipelineLock,
  submitInboxAnswers,
  type AnswerInboxApplication,
  type AnswerInboxSubmitResult
} from "@internship-agent/agent";

import { dashboardSystemdService } from "../../packages/agent/src/dashboard-schedule";
import { acquirePipelineLock } from "../../packages/agent/src/pipeline-lock";
import { runQuestionsCommand } from "../../packages/agent/src/run-answer";
import { approvedJobId, cleanupTemporaryDirectories, disposableWorkspace } from "./application-record-fixture";

/**
 * Track 110: the dashboard's answer inbox against disposable workspaces. It
 * lists held runs' open questions (with the same hints as pnpm run:questions),
 * orders applications by recent and AI fit, and submits a batch through
 * answerRunPause under the pipeline lock. Synthetic held runs and fictional
 * labels only; no browser, no network, no model.
 */

const TEXT_LABEL = "Which programming languages do you use most?";
const SELECT_LABEL = "Do you use Python?";
const TEXTAREA_LABEL = "Describe a fixture project you built at the Quokka Lab.";
const CHECKBOX_LABEL = "Willing to work at the fixture site on weekends?";
const UPLOAD_LABEL = "Fixture portfolio upload";
const GENDER_LABEL = "Gender";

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

function workspace(): Workspace {
  const { database, dataDir } = disposableWorkspace();
  return { database, dataDir, jobId: approvedJobId(database) };
}

function fixtureJob(ws: Workspace, company: string, locations: Array<Omit<JobLocation, "jobId">> = []): string {
  const unique = randomUUID().slice(0, 8);
  const { jobId } = persistNormalizedPosting(ws.database, {
    companyName: company, title: "Software Intern", employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl: `https://example.test/jobs/${unique}`, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `inbox-${unique}`,
    normalizedText: "Fixture posting for the answer inbox.",
    locations, compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  return jobId;
}

function questionPause(label: string, fieldId: string, overrides: Partial<PauseRecord> = {}): PauseRecord {
  return {
    fieldId, label, question: `How should "${label}" be answered?`, suggestedKey: null, suggestedScope: null,
    safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null,
    fieldKind: "select", options: ["Yes", "No"], ...overrides
  };
}

/** A held (or otherwise stopped) run with these pauses on `jobId` (the approved job by default). */
function heldRun(ws: Workspace, pauses: PauseRecord[], options: { jobId?: string; updatedAt?: string; status?: BrowserRun["status"] } = {}): BrowserRun {
  const jobId = options.jobId ?? ws.jobId;
  const at = options.updatedAt ?? new Date().toISOString();
  const packageId = randomUUID();
  saveApplicationPackage(ws.database, { id: packageId, jobId, createdAt: at, summary: "Fixture", answers: [], bullets: [], claims: [] });
  return saveBrowserRun(ws.database, {
    id: randomUUID(), jobId, applicationUrl: "https://example.test/apply/answer-inbox", status: options.status ?? "paused-needs-input", packageId,
    variantId: null, baseResumeId: null, applicationProfile: "default",
    atsKind: "greenhouse", atsConfidence: 1, atsConfirmed: true, suggestedAtsKind: null,
    decisions: pauses.map((pause) => ({
      fieldId: pause.fieldId, action: "pause" as const, value: null, basis: null, reason: "Needs the candidate.",
      pause: { question: pause.question, key: pause.suggestedKey, scope: pause.suggestedScope, safeguard: pause.safeguard }
    })),
    pauses, submittedAnswers: null, confirmationText: null, submissionApprovedAt: null,
    createdAt: at, updatedAt: at
  });
}

function application(applications: AnswerInboxApplication[], runId: string): AnswerInboxApplication {
  const found = applications.find((entry) => entry.runId === runId);
  if (!found) throw new Error(`Run ${runId} is not listed.`);
  return found;
}

function done(result: AnswerInboxSubmitResult): Extract<AnswerInboxSubmitResult, { status: "done" }> {
  if (result.status !== "done") throw new Error(`Expected done, got ${result.status}: ${result.message}`);
  return result;
}

/** Q<n> → hint from run:questions lines ("Q<n>…: "<label>" — <kind>… — <hint>"). */
async function questionHints(ws: Workspace, runId: string): Promise<Map<number, string>> {
  const output: string[] = [];
  const code = await runQuestionsCommand(["--run", runId, "--profile", "demo"], {
    open: () => ws.database, close: () => {}, dataDir: () => ws.dataDir, log: (line) => output.push(line)
  });
  expect(code).toBe(0);
  const hints = new Map<number, string>();
  for (const line of output) {
    const match = /^Q(\d+)\b/.exec(line);
    if (match) hints.set(Number(match[1]), line.slice(line.lastIndexOf(" — ") + 3));
  }
  return hints;
}

function mixedRun(ws: Workspace, options: { jobId?: string; updatedAt?: string } = {}): BrowserRun {
  return heldRun(ws, [
    questionPause(SELECT_LABEL, "python"),
    questionPause(TEXTAREA_LABEL, "project", {
      fieldKind: "textarea", options: undefined,
      draft: { text: "  A fixture suggestion from the AI review.  ", gate: null, reason: null, source: "pause_review" }
    }),
    questionPause(CHECKBOX_LABEL, "weekends", { fieldKind: "checkbox", options: undefined }),
    questionPause(UPLOAD_LABEL, "portfolio", { fieldKind: "file", options: undefined, upload: true }),
    questionPause(GENDER_LABEL, "gender", { sensitive: true, options: ["Male", "Female", "Decline To Self Identify"] })
  ], options);
}

describe("listing the answer inbox", () => {
  it("lists a held run's open questions with run:questions' numbers and hints, and keeps uploads for the browser", async () => {
    const ws = workspace();
    const run = mixedRun(ws);
    const inbox = await listAnswerInbox(ws.database);
    expect(inbox.unreadableRuns).toBe(0);
    expect(inbox.browserOnlyRuns).toBe(0);
    expect(inbox.applications).toHaveLength(1);
    const listed = application(inbox.applications, run.id);
    expect(listed).toMatchObject({
      runRef: run.id.slice(0, 8), jobId: ws.jobId, companyName: getJobPosting(ws.database, ws.jobId)!.companyName,
      atsKind: "greenhouse", recentAt: run.updatedAt, recentLabel: `${run.updatedAt.slice(0, 10)} ${run.updatedAt.slice(11, 16)} UTC`,
      fitScore: listFitScores(ws.database).get(ws.jobId) ?? null
    });
    expect(listed.questions.map((question) => [question.fieldId, question.number, question.input])).toEqual([
      ["python", 1, "choice"],
      ["project", 2, "textarea"],
      ["weekends", 3, "yesno"],
      ["gender", 5, "choice"]
    ]);
    expect(listed.questions[0]!.options).toEqual(["Yes", "No"]);
    expect(listed.questions[1]!.options).toEqual([]);
    expect(listed.questions[1]!.suggestion).toBe("A fixture suggestion from the AI review.");
    expect(listed.questions[0]!.suggestion).toBeNull();
    expect(listed.questions[0]!.heldBecause).toBe("Needs the candidate.");
    expect(listed.browserOnly).toEqual([{ number: 4, label: UPLOAD_LABEL, hint: "cannot be answered here; attach it in the browser" }]);

    const gender = listed.questions.find((question) => question.fieldId === "gender")!;
    expect(gender).toMatchObject({
      sensitive: true, shareKey: null, sharedWith: 0, memory: "once",
      heldBecause: "A demographic or self-identification question: never answered from memory, and your answer is used for this application only."
    });

    // Every hint is the one pnpm run:questions prints for the same Q number.
    const hints = await questionHints(ws, run.id);
    for (const question of listed.questions) expect(question.hint).toBe(hints.get(question.number));
    expect(listed.browserOnly[0]!.hint).toBe(hints.get(4));
    expect(hints.size).toBe(5);
  });

  it("lists a Workday error pause that says its field needs a value by the field's own label, as run:questions does (Track 122)", async () => {
    const ws = workspace();
    const salary = "What are your annual salary expectations?";
    const run = heldRun(ws, [
      questionPause(`${salary}: The field ${salary} is required and must have a value.`, "Application Questions 1 of 2::workday-error::formField-b165a1c01a8510013fa5bf3b11f10002", {
        fieldKind: "text", options: undefined, question: `${salary}: The field ${salary} is required and must have a value.`
      }),
      questionPause("Phone Extension", "My Information::workday-error::formField-phoneExtension", {
        fieldKind: "text", options: undefined, question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}The field Phone Extension is required and must have a value.`
      })
    ]);
    const listed = application((await listAnswerInbox(ws.database)).applications, run.id);
    expect(listed.questions.map((question) => [question.number, question.label])).toEqual([[1, salary], [2, "Phone Extension"]]);
    const output: string[] = [];
    expect(await runQuestionsCommand(["--run", run.id, "--profile", "demo"], {
      open: () => ws.database, close: () => {}, dataDir: () => ws.dataDir, log: (line) => output.push(line)
    })).toBe(0);
    expect(output.find((line) => line.startsWith("Q1"))).toContain(`"${salary}"`);
    expect(output.join("\n")).not.toContain("is required and must have a value");
  });

  it("does not list a held run with only browser steps, and counts it", async () => {
    const ws = workspace();
    heldRun(ws, [questionPause(UPLOAD_LABEL, "portfolio", { fieldKind: "file", options: undefined, upload: true })]);
    heldRun(ws, [questionPause("Fixture verification puzzle", "puzzle", { safeguard: true, fieldKind: "text", options: undefined })]);
    heldRun(ws, [questionPause(SELECT_LABEL, "python", { status: "answered", answer: "Yes" })]);
    const inbox = await listAnswerInbox(ws.database);
    expect(inbox.applications).toEqual([]);
    expect(inbox.browserOnlyRuns).toBe(2);
    expect(inbox.order).toEqual({ release: [], recent: [], fit: [] });
    expect(inbox.groups).toEqual([]);
  });

  it("marks a reusable question asked on several applications, never a sensitive one", async () => {
    const ws = workspace();
    const first = mixedRun(ws);
    const second = mixedRun(ws);
    const inbox = await listAnswerInbox(ws.database);
    for (const run of [first, second]) {
      const listed = application(inbox.applications, run.id);
      const python = listed.questions.find((question) => question.fieldId === "python")!;
      expect(python.memory).toBe("question");
      expect(python.shareKey).not.toBeNull();
      expect(python.sharedWith).toBe(1);
      const gender = listed.questions.find((question) => question.fieldId === "gender")!;
      expect(gender.shareKey).toBeNull();
      expect(gender.sharedWith).toBe(0);
    }
  });

  it("orders by recent and by AI fit with unknown scores last", async () => {
    const ws = workspace();
    const older = heldRun(ws, [questionPause(SELECT_LABEL, "python")], { updatedAt: "2026-11-01T10:00:00.000Z", jobId: fixtureJob(ws, "Fixture Older Co") });
    const newer = heldRun(ws, [questionPause(SELECT_LABEL, "python")], { updatedAt: "2026-11-20T10:00:00.000Z", jobId: fixtureJob(ws, "Fixture Newer Co") });
    const inbox = await listAnswerInbox(ws.database);
    expect(inbox.order.recent).toEqual([newer.id, older.id]);
    // No current AI fit on these fixture postings: both unknown, so AI order falls back to recent.
    expect(application(inbox.applications, older.id).fitScore).toBeNull();
    expect(inbox.order.fit).toEqual([newer.id, older.id]);
    // (Track 218) Both have one question, in one group that releases both, so the fewest-left order falls back to fit, then recent.
    expect(inbox.order.release).toEqual([newer.id, older.id]);

    const same = { questionsLeft: 1, browserSteps: 0, mostReleased: 0 };
    const entries = [
      { runId: "a", recentAt: "2026-11-01T00:00:00.000Z", fitScore: null, ...same },
      { runId: "b", recentAt: "2026-11-03T00:00:00.000Z", fitScore: 70, ...same },
      { runId: "c", recentAt: "2026-11-02T00:00:00.000Z", fitScore: 90, ...same },
      { runId: "d", recentAt: "2026-11-04T00:00:00.000Z", fitScore: null, ...same },
      { runId: "e", recentAt: "2026-11-05T00:00:00.000Z", fitScore: 70, ...same },
      { runId: "f", recentAt: "2026-11-05T00:00:00.000Z", fitScore: 70, ...same }
    ];
    expect(answerInboxOrder(entries)).toEqual({
      release: ["c", "e", "f", "b", "d", "a"],
      recent: ["e", "f", "d", "b", "c", "a"],
      fit: ["c", "e", "f", "b", "d", "a"]
    });
  });
});

describe("submitting the answer inbox", () => {
  it("saves a reusable answer, uses a once answer for this run only, and holds the pipeline lock while answering", async () => {
    const ws = workspace();
    const run = heldRun(ws, [
      questionPause(TEXT_LABEL, "langs", { fieldKind: "text", options: undefined }),
      questionPause(SELECT_LABEL, "python"),
      questionPause("Fixture favourite editor?", "editor", { fieldKind: "text", options: undefined })
    ]);
    let heldWhileAnswering = false;
    const result = done(await submitInboxAnswers([
      { runId: run.id, fieldId: "langs", answer: "ZebraQuokka42 and Go", once: false },
      { runId: run.id, fieldId: "python", answer: "No", once: true }
    ], {
      database: ws.database, dataDir: ws.dataDir,
      acquireLock: (dataDir) => {
        const release = acquirePipelineLock(dataDir);
        return () => {
          heldWhileAnswering = readPipelineLock(dataDir) !== null;
          release();
        };
      }
    }));
    expect(heldWhileAnswering).toBe(true);
    expect(readPipelineLock(ws.dataDir)).toBeNull();
    expect(result.runs).toHaveLength(1);
    const [runResult] = result.runs;
    // Used-once answers are answered first.
    expect(runResult!.answers.map((answer) => [answer.fieldId, answer.number, answer.outcome])).toEqual([
      ["python", 2, "used-once"],
      ["langs", 1, "saved"]
    ]);
    expect(runResult!.answers[1]!.detail).toBe("Saved for reuse.");
    expect(runResult!.answers[0]!.detail).toMatch(/^Used for this application only \(.+\)\.$/);
    expect(runResult!.stillOpen).toBe(1);
    expect(runResult!.next).toBe("1 question(s) still open here.");
    expect(result.message).toBe("Submitted 2 answer(s) on 1 application(s): 1 saved for reuse, 1 used once, 0 already answered, 0 not accepted.");
    const stored = getBrowserRun(ws.database, run.id)!;
    expect(stored.pauses.map((pause) => pause.status)).toEqual(["answered", "answered", "open"]);
    expect(listCurrentQuestionAnswers(ws.database, LOCAL_CANDIDATE_ID)).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("ZebraQuokka42");
  });

  it("answers used-once answers first, so a saved answer's re-check never pre-empts one the candidate typed", async () => {
    const ws = workspace();
    const saving = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const once = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const result = done(await submitInboxAnswers([
      { runId: saving.id, fieldId: "python", answer: "Yes", once: false },
      { runId: once.id, fieldId: "python", answer: "No", once: true }
    ], { database: ws.database, dataDir: ws.dataDir }));
    expect(result.runs.map((run) => [run.runId, run.answers[0]!.outcome])).toEqual([
      [once.id, "used-once"],
      [saving.id, "saved"]
    ]);
    expect(getBrowserRun(ws.database, once.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "No" });
  });

  it("reports a question a saved answer already answered on another held run", async () => {
    const ws = workspace();
    const first = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const second = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const result = done(await submitInboxAnswers([
      { runId: first.id, fieldId: "python", answer: "Yes", once: false },
      { runId: second.id, fieldId: "python", answer: "No", once: false }
    ], { database: ws.database, dataDir: ws.dataDir }));
    expect(result.rechecked).toBeGreaterThanOrEqual(1);
    const secondResult = result.runs.find((run) => run.runId === second.id)!;
    expect(secondResult.answers[0]).toMatchObject({
      outcome: "already-answered", detail: "Already answered by one of your saved answers; the answer typed here was not used."
    });
    expect(getBrowserRun(ws.database, second.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "Yes" });
    expect(result.message).toContain(`Your saved answers also answered ${result.rechecked} question(s) on other held applications.`);
  });

  it("refuses a wrong option, an unknown run, and a run that is not paused, and changes nothing else", async () => {
    const ws = workspace();
    const run = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const cancelled = heldRun(ws, [questionPause(SELECT_LABEL, "python")], { status: "cancelled" });
    const unknown = randomUUID();
    const result = done(await submitInboxAnswers([
      { runId: run.id, fieldId: "python", answer: "Maybe later", once: false },
      { runId: unknown, fieldId: "python", answer: "Yes", once: false },
      { runId: cancelled.id, fieldId: "python", answer: "Yes", once: false },
      { runId: run.id, fieldId: "gone", answer: "Yes", once: false }
    ], { database: ws.database, dataDir: ws.dataDir }));
    const byRun = new Map(result.runs.map((entry) => [entry.runId, entry]));
    expect(byRun.get(run.id)!.answers).toEqual([
      { fieldId: "python", number: 1, label: SELECT_LABEL, outcome: "refused", detail: "That answer is not one of the offered options for this question; pnpm run:questions lists them." },
      { fieldId: "gone", number: null, label: "", outcome: "refused", detail: "That question is no longer on this run." }
    ]);
    expect(byRun.get(unknown)!.answers[0]).toMatchObject({ outcome: "refused", detail: "This application's run no longer exists." });
    expect(byRun.get(unknown)!.next).toBe("The run no longer exists.");
    expect(byRun.get(cancelled.id)!.answers[0]).toMatchObject({ outcome: "refused", detail: "The run is cancelled; only paused runs take answers." });
    expect(byRun.get(cancelled.id)!.next).toBe("The run is cancelled.");
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    expect(getBrowserRun(ws.database, cancelled.id)!.pauses[0]!.status).toBe("open");
    expect(listCurrentQuestionAnswers(ws.database, LOCAL_CANDIDATE_ID)).toEqual([]);
    expect(result.message).toContain("4 not accepted");
  });

  it("returns busy and writes nothing while a pass holds the lock", async () => {
    const ws = workspace();
    const run = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    const result = await submitInboxAnswers([{ runId: run.id, fieldId: "python", answer: "Yes", once: false }], {
      database: ws.database, dataDir: ws.dataDir, lockWaitMs: 0,
      acquireLock: () => {
        throw new Error("A pipeline run is already in progress.");
      }
    });
    expect(result.status).toBe("busy");
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    expect(listCurrentQuestionAnswers(ws.database, LOCAL_CANDIDATE_ID)).toEqual([]);
  });

  it("waits for the lock and then answers", async () => {
    const ws = workspace();
    const run = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    let attempts = 0;
    const slept: number[] = [];
    const result = done(await submitInboxAnswers([{ runId: run.id, fieldId: "python", answer: "Yes", once: true }], {
      database: ws.database, dataDir: ws.dataDir, lockWaitMs: 60_000, lockPollMs: 5,
      sleep: async (ms) => {
        slept.push(ms);
      },
      acquireLock: (dataDir) => {
        attempts += 1;
        if (attempts < 3) throw new Error("A pipeline run is already in progress.");
        return acquirePipelineLock(dataDir);
      }
    }));
    expect(slept).toEqual([5, 5]);
    expect(result.runs[0]!.answers[0]!.outcome).toBe("used-once");
  });

  it("refuses in manual checklist mode and writes nothing", async () => {
    const ws = workspace();
    const run = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    process.env.INTERNSHIP_AGENT_MANUAL_ONLY = "1";
    const result = await submitInboxAnswers([{ runId: run.id, fieldId: "python", answer: "Yes", once: false }], { database: ws.database, dataDir: ws.dataDir });
    expect(result).toEqual({ status: "refused", message: "Not submitted: manual checklist mode is on; browser runs are off." });
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
  });

  it("says what happens next once every question is answered, and never returns an answer", async () => {
    const ws = workspace();
    const run = heldRun(ws, [
      questionPause("Fixture favourite editor?", "editor", { fieldKind: "text", options: undefined }),
      questionPause(TEXTAREA_LABEL, "project", { fieldKind: "textarea", options: undefined })
    ]);
    const answers: AnswerInboxAnswer[] = [
      { runId: run.id, fieldId: "editor", answer: "QuokkaEdit 9000", once: true },
      { runId: run.id, fieldId: "project", answer: "I built the ZebraLantern fixture tracker.", once: true }
    ];
    const result = done(await submitInboxAnswers(answers, { database: ws.database, dataDir: ws.dataDir }));
    const now = getBrowserRun(ws.database, run.id)!;
    const blocker = answeredContinueBlocker(ws.database, ws.dataDir, now);
    expect(result.runs[0]!.stillOpen).toBe(0);
    expect(result.runs[0]!.next).toBe(blocker === null
      ? "Every question is answered; the next pipeline pass continues this application."
      : `Every question is answered, but the pipeline will not continue it: ${blocker}`);
    const text = JSON.stringify(result);
    for (const entry of answers) expect(text).not.toContain(entry.answer);
    expect(text).not.toContain("QuokkaEdit");
    expect(text).not.toContain("ZebraLantern");
  });

  it("points at the browser when only browser steps remain", async () => {
    const ws = workspace();
    const run = heldRun(ws, [
      questionPause(SELECT_LABEL, "python"),
      questionPause(UPLOAD_LABEL, "portfolio", { fieldKind: "file", options: undefined, upload: true })
    ]);
    const result = done(await submitInboxAnswers([{ runId: run.id, fieldId: "python", answer: "Yes", once: true }], { database: ws.database, dataDir: ws.dataDir }));
    expect(result.runs[0]!.next).toBe("Every question you can answer here is answered; the rest needs the browser (see the application page).");
  });
});

describe("answer inbox contracts", () => {
  it("validates the submission payload", () => {
    const runId = randomUUID();
    const valid = { answers: [{ runId, fieldId: "python", answer: "Yes", once: false }] };
    expect(answerInboxSubmissionSchema.safeParse(valid).success).toBe(true);
    expect(answerInboxSubmissionSchema.safeParse({ answers: [{ ...valid.answers[0], runId: "not-a-uuid" }] }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ answers: [{ ...valid.answers[0], answer: "" }] }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ answers: [{ ...valid.answers[0], answer: "   " }] }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ answers: [{ ...valid.answers[0], extra: 1 }] }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ ...valid, extra: 1 }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ answers: [] }).success).toBe(false);
    expect(answerInboxSubmissionSchema.safeParse({ answers: Array.from({ length: 1_001 }, () => valid.answers[0]) }).success).toBe(false);
  });

  it("writes a loopback-only systemd user service that restarts on failure", () => {
    const unit = dashboardSystemdService({ repository: "/tmp/repo with space" });
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("exec pnpm dashboard:serve");
    expect(unit).toContain("cd '/tmp/repo with space'");
    expect(unit).toContain("WantedBy=default.target");
    expect(unit).toContain("StartLimitBurst=3");
    expect(unit).not.toContain("Environment=");
    const withOrigin = dashboardSystemdService({ repository: "/tmp/repo", origin: "pcpcpcpc.example.ts.net" });
    expect(withOrigin).toContain("Environment=INTERNSHIP_AGENT_DASHBOARD_ORIGINS=pcpcpcpc.example.ts.net\n");
    expect(() => dashboardSystemdService({ repository: "/tmp/repo", origin: "*.ts.net" })).toThrow();
  });
});

describe("check-all-that-apply questions in the inbox (Track 111)", () => {
  // The options are the shape of a held Ashby question (an Amplify posting); the answers are fictional.
  const LANGUAGES = ["JavaScript / TypeScript", "Python", "Java", "C++", "Go / Rust", "HTML / CSS", "None of the Above"];
  const LANGUAGES_LABEL = "Which programming languages do you have experience using through coursework, personal projects, or prior internships/co-ops?";
  const languages = (overrides: Partial<PauseRecord> = {}) => questionPause(LANGUAGES_LABEL, "ia-control-2", { fieldKind: "checkbox", options: LANGUAGES, ...overrides });

  it("lists a checkbox group as several choices with its exclusive option, and the skill-set hint", async () => {
    const ws = workspace();
    // An older pause recorded without the flag still lists as several choices.
    const run = heldRun(ws, [languages()]);
    const inbox = await listAnswerInbox(ws.database);
    const [question] = application(inbox.applications, run.id).questions;
    expect(question).toMatchObject({
      fieldId: "ia-control-2", input: "choices", options: LANGUAGES, exclusive: ["None of the Above"], memory: "fact",
      hint: "would be saved as programming languages you have used"
    });
    const radio = heldRun(ws, [questionPause(SELECT_LABEL, "python")]);
    expect(application((await listAnswerInbox(ws.database)).applications, radio.id).questions[0]).toMatchObject({ input: "choice", exclusive: [] });
  });

  it("saves a set of choices, and refuses None combined with another without changing anything", async () => {
    const ws = workspace();
    const run = heldRun(ws, [languages({ multiple: true })]);
    const refused = done(await submitInboxAnswers([{ runId: run.id, fieldId: "ia-control-2", answer: "Python; None of the Above", once: false }], { database: ws.database, dataDir: ws.dataDir }));
    expect(refused.runs[0]!.answers[0]).toMatchObject({ outcome: "refused", detail: "\"None of the Above\" cannot be combined with other choices." });
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]!.status).toBe("open");
    expect(getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "programming_languages", { kind: "global" })).toBeNull();

    const saved = done(await submitInboxAnswers([{ runId: run.id, fieldId: "ia-control-2", answer: "Python; Java", once: false }], { database: ws.database, dataDir: ws.dataDir }));
    expect(saved.runs[0]!.answers[0]).toMatchObject({ outcome: "saved" });
    expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "Python; Java" });
    expect(getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "programming_languages", { kind: "global" })?.value).toBe("Python; Java");
    expect(JSON.stringify(saved)).not.toContain("Python; Java");
  });
});

describe("fewest questions left first and one answer for identical questions (Track 218)", () => {
  const RELOCATE_LABEL = "Are you willing to relocate?";
  const CITIZEN_LABEL = "Are you a U.S. citizen?";
  const located = (raw: string, countryCode: string): Omit<JobLocation, "jobId"> => ({
    raw, city: null, region: null, countryCode, workMode: "ONSITE", span: { start: 0, end: raw.length, excerpt: raw }
  });
  const relocate = () => questionPause(RELOCATE_LABEL, "relocate", { fieldKind: "radio", question: RELOCATE_LABEL });

  it("orders fewest questions left first, then no browser step, most released, AI fit, and recent", () => {
    const entries = [
      { runId: "a", questionsLeft: 2, browserSteps: 0, mostReleased: 0, fitScore: 90, recentAt: "2026-11-05T00:00:00.000Z" },
      { runId: "b", questionsLeft: 1, browserSteps: 0, mostReleased: 1, fitScore: null, recentAt: "2026-11-01T00:00:00.000Z" },
      { runId: "c", questionsLeft: 1, browserSteps: 0, mostReleased: 3, fitScore: 50, recentAt: "2026-11-02T00:00:00.000Z" },
      { runId: "d", questionsLeft: 1, browserSteps: 1, mostReleased: 0, fitScore: 99, recentAt: "2026-11-04T00:00:00.000Z" },
      { runId: "e", questionsLeft: 1, browserSteps: 0, mostReleased: 1, fitScore: 70, recentAt: "2026-11-03T00:00:00.000Z" },
      { runId: "f", questionsLeft: 1, browserSteps: 0, mostReleased: 1, fitScore: 70, recentAt: "2026-11-04T00:00:00.000Z" }
    ];
    expect(answerInboxOrder(entries).release).toEqual(["c", "f", "e", "b", "d", "a"]);
  });

  it("counts the applications each question releases and groups an identical reusable question", async () => {
    const ws = workspace();
    const r1 = heldRun(ws, [questionPause(SELECT_LABEL, "python")], { updatedAt: "2026-11-02T10:00:00.000Z" });
    const r2 = heldRun(ws, [questionPause(SELECT_LABEL, "python")], { updatedAt: "2026-11-03T10:00:00.000Z" });
    const r3 = heldRun(ws, [
      questionPause(SELECT_LABEL, "python"),
      questionPause("Fixture favourite editor?", "editor", { fieldKind: "text", options: undefined })
    ]);
    const r4 = heldRun(ws, [
      questionPause(SELECT_LABEL, "python"),
      questionPause(UPLOAD_LABEL, "portfolio", { fieldKind: "file", options: undefined, upload: true })
    ]);
    const inbox = await listAnswerInbox(ws.database);
    const pythons = [r1, r2, r3, r4].map((run) => application(inbox.applications, run.id).questions.find((question) => question.fieldId === "python")!);
    const shareKey = pythons[0]!.shareKey;
    expect(shareKey).not.toBeNull();
    for (const python of pythons) expect(python).toMatchObject({ memory: "question", shareKey, sharedWith: 3, releases: 2 });
    expect(application(inbox.applications, r3.id).questions.find((question) => question.fieldId === "editor")!.releases).toBe(0);
    expect(inbox.order.release).toEqual([r2.id, r1.id, r4.id, r3.id]);
    expect(inbox.groups).toHaveLength(1);
    expect(inbox.groups[0]).toMatchObject({ shareKey, label: SELECT_LABEL, memory: "question", applications: 4, releases: 2 });
    expect(inbox.groups[0]!.members.map((member) => member.runId)).toEqual([r2.id, r1.id, r4.id, r3.id]);
    expect(inbox.groups[0]!.members.every((member) => member.fieldId === "python")).toBe(true);
  });

  it("groups a fact question only within one fact scope", async () => {
    const ws = workspace();
    const us = fixtureJob(ws, "Fixture States Co", [located("Fixture City, NY", "US")]);
    const ca = fixtureJob(ws, "Fixture Maple Co", [located("Fixture Town, ON", "CA")]);
    const first = heldRun(ws, [relocate()], { jobId: us });
    const second = heldRun(ws, [relocate()], { jobId: us });
    const canadian = heldRun(ws, [relocate()], { jobId: ca });
    const inbox = await listAnswerInbox(ws.database);
    const [a, b, c] = [first, second, canadian].map((run) => application(inbox.applications, run.id).questions[0]!);
    // Precondition: the question routes to fact memory.
    for (const question of [a, b, c]) expect(question.memory).toBe("fact");
    expect(a!.shareKey).toContain("country:US");
    expect(b!.shareKey).toBe(a!.shareKey);
    expect(a!.sharedWith).toBe(1);
    expect(b!.sharedWith).toBe(1);
    expect(c!.shareKey).not.toBeNull();
    expect(c!.shareKey).not.toBe(a!.shareKey);
    expect(c!.sharedWith).toBe(0);
    expect(inbox.groups).toHaveLength(1);
    expect(inbox.groups[0]!.members.map((member) => member.runId).sort()).toEqual([first.id, second.id].sort());
  });

  it("never groups a standard-answer or a sensitive question", async () => {
    const ws = workspace();
    const citizen = () => questionPause(CITIZEN_LABEL, "citizen", { fieldKind: "radio", question: CITIZEN_LABEL });
    // Precondition: the label routes to a standard-answer fact, which the inbox uses once.
    const route = await openPauseRoute(citizen(), "question", getJobPosting(ws.database, ws.jobId));
    expect(route).toMatchObject({ answerable: true, memory: "fact" });
    expect(route.answerable && route.factKey !== null && STANDARD_ANSWER_KEYS.has(route.factKey)).toBe(true);
    const runs = [heldRun(ws, [citizen()]), heldRun(ws, [citizen()]), mixedRun(ws), mixedRun(ws)];
    const inbox = await listAnswerInbox(ws.database);
    for (const run of runs.slice(0, 2)) {
      expect(application(inbox.applications, run.id).questions[0]).toMatchObject({ fieldId: "citizen", shareKey: null, sharedWith: 0 });
    }
    expect(inbox.groups.length).toBeGreaterThan(0);
    for (const group of inbox.groups) {
      expect(group.label).not.toBe(CITIZEN_LABEL);
      expect(group.members.some((member) => member.fieldId === "gender" || member.fieldId === "citizen")).toBe(false);
    }
  });

  it("submits a group's one answer for one application, and the saved answer's re-check answers the rest", async () => {
    const ws = workspace();
    const runs = [heldRun(ws, [questionPause(SELECT_LABEL, "python")]), heldRun(ws, [questionPause(SELECT_LABEL, "python")])];
    const listed = await listAnswerInbox(ws.database);
    expect(listed.groups).toHaveLength(1);
    const representative = listed.groups[0]!.members[0]!;
    const result = done(await submitInboxAnswers([{ runId: representative.runId, fieldId: "python", answer: "Yes", once: false }], { database: ws.database, dataDir: ws.dataDir }));
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]!.answers[0]!.outcome).toBe("saved");
    expect(result.rechecked).toBeGreaterThanOrEqual(1);
    for (const run of runs) expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "Yes" });
    const after = await listAnswerInbox(ws.database);
    expect(after.applications).toEqual([]);
    expect(after.groups).toEqual([]);
  });

  it("submits a fact group's one answer and saves it under the group's scope, answering every member", async () => {
    const ws = workspace();
    const us = fixtureJob(ws, "Fixture States Co", [located("Fixture City, NY", "US")]);
    const runs = [heldRun(ws, [relocate()], { jobId: us }), heldRun(ws, [relocate()], { jobId: us })];
    const listed = await listAnswerInbox(ws.database);
    expect(listed.groups).toHaveLength(1);
    const representative = listed.groups[0]!.members[0]!;
    const result = done(await submitInboxAnswers([{ runId: representative.runId, fieldId: "relocate", answer: "No", once: false }], { database: ws.database, dataDir: ws.dataDir }));
    expect(result.runs[0]!.answers[0]!.outcome).toBe("saved");
    for (const run of runs) expect(getBrowserRun(ws.database, run.id)!.pauses[0]).toMatchObject({ status: "answered", answer: "No" });
    expect(getCurrentFact(ws.database, LOCAL_CANDIDATE_ID, "willing_to_relocate", { kind: "country", code: "US" })?.value).toBe(false);
  });

  it("returns no answer value and no protected question in the groups", async () => {
    const ws = workspace();
    const answered = heldRun(ws, [
      questionPause("Fixture favourite editor?", "editor", { fieldKind: "text", options: undefined }),
      questionPause(SELECT_LABEL, "python")
    ]);
    mixedRun(ws);
    mixedRun(ws);
    done(await submitInboxAnswers([{ runId: answered.id, fieldId: "editor", answer: "QuokkaEdit 9000", once: true }], { database: ws.database, dataDir: ws.dataDir }));
    const inbox = await listAnswerInbox(ws.database);
    expect(inbox.groups.length).toBeGreaterThan(0);
    const text = JSON.stringify(inbox.groups);
    expect(text).not.toContain("QuokkaEdit");
    expect(text).not.toContain("A fixture suggestion from the AI review.");
    expect(text).not.toContain(`"label":"${GENDER_LABEL}"`);
    for (const group of inbox.groups) expect(group.members.some((member) => member.fieldId === "gender")).toBe(false);
  });
});
