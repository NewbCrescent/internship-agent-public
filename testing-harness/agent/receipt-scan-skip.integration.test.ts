import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, describe, expect, it } from "vitest";

import {
  createDatabase, getBrowserRun, listApplicationReceiptAttempts, logApplicationEvent, persistNormalizedPosting, readApplicationReceiptCheck,
  readReceiptScanState, recordApplicationReceipt, saveBrowserRun
} from "@internship-agent/db";
import type { BrowserRun } from "@internship-agent/domain";

import { refreshApplicationHolds } from "../../packages/agent/src/application-holds";
import type { MailHeader } from "../../packages/agent/src/mail-outcomes";
import type { MailSession, MailSessionFactory } from "../../packages/agent/src/mail-watch";
import {
  checkPendingSubmissionReceipts, planReceiptScan, receiptAttemptsKey, receiptScanMode, workspaceReceiptScanState,
  type ReceiptScanStateValue
} from "../../packages/agent/src/submission-receipts";

/**
 * Track 221: a pass's receipt check reads the mailbox only when new mail arrived since the last complete check that
 * covered every pending attempt, and then only the new mail. Disposable SQLite and an in-memory read-only mailbox
 * (no IMAP, no Gmail, no network); fictional companies only.
 */

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function disposableDatabase(): DatabaseSync {
  return createDatabase(join(disposableDirectory("internship-agent-receipt-scan-"), "test.sqlite"));
}

const ADDRESS = "candidate@example.test";
const TITLE = "Software Engineering Intern";

/** A pipeline-started run whose approved submit failed with no confirmation a minute ago: an open possible submission. */
function possibleSubmission(database: DatabaseSync, dataDir: string, company: string): BrowserRun {
  const slug = company.toLowerCase().replace(/\W+/g, "-");
  const sourceUrl = `https://boards.greenhouse.io/${slug}/jobs/1`;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: company, title: TITLE, employmentType: "INTERNSHIP", applicationType: "EXTERNAL_ATS",
    sourceUrl, externalApplicationUrl: null, companyCareersUrl: null, contentHash: `hash-${sourceUrl}`,
    normalizedText: `${TITLE}\nFixture posting for the receipt scan.`, locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  logApplicationEvent(database, { jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "APPLYING", detail: "Browser run started automatically from the verified package." });
  database.prepare("UPDATE jobs SET status = 'APPLYING' WHERE id = ?").run(jobId);
  const packageId = randomUUID();
  database.prepare("INSERT INTO application_packages (id, job_id, created_at, package_json) VALUES (?, ?, ?, ?)").run(packageId, jobId, new Date().toISOString(), "{}");
  const now = new Date().toISOString();
  const run = saveBrowserRun(database, {
    id: randomUUID(), jobId, applicationUrl: sourceUrl, status: "failed", packageId, variantId: null,
    baseResumeId: null, applicationProfile: "default", atsKind: "greenhouse", atsConfidence: 1, suggestedAtsKind: null, atsConfirmed: true,
    decisions: [], pauses: [], submittedAnswers: null, confirmationText: null, submissionApprovedAt: new Date(Date.now() - 60_000).toISOString(),
    createdAt: now, updatedAt: now
  });
  refreshApplicationHolds(database, dataDir);
  return run;
}

type FakeMessage = Omit<MailHeader, "uid" | "messageId" | "bulk"> & { body: string };

/**
 * An in-memory read-only mailbox: UIDs in arrival order, UIDNEXT one past the last, mail can arrive between sessions,
 * and every read is counted. The session has no method that changes mail state.
 */
function fakeMailbox(initial: FakeMessage[]) {
  const stored: Array<{ header: MailHeader; body: string }> = [];
  let uidValidity = "1";
  const calls = { opens: 0, closes: 0, stateReads: 0, uidsAfter: [] as number[], headers: [] as number[][], bodies: 0 };
  const add = (message: FakeMessage) => {
    const { body, ...header } = message;
    const uid = stored.length + 1;
    stored.push({ header: { ...header, uid, messageId: `<scan-${uid}@example.test>`, bulk: false }, body });
  };
  for (const message of initial) add(message);
  const connect: MailSessionFactory = async () => {
    calls.opens += 1;
    const opened = { uidValidity, uidNext: stored.length + 1 };
    let close: () => void = () => {};
    const closed = new Promise<void>((resolve) => { close = resolve; });
    const session: MailSession = {
      get uidValidity() { calls.stateReads += 1; return opened.uidValidity; },
      get uidNext() { calls.stateReads += 1; return opened.uidNext; },
      uidsAfter: async (after, filter) => {
        calls.uidsAfter.push(after);
        return stored.filter(({ header }) => header.uid > after && (!filter?.since || header.receivedAt.getTime() >= filter.since.getTime()))
          .map(({ header }) => header.uid);
      },
      headers: async (uids) => {
        calls.headers.push([...uids]);
        return stored.filter(({ header }) => uids.includes(header.uid)).map(({ header }) => header);
      },
      bodyText: async (uid, maxBytes) => {
        calls.bodies += 1;
        return (stored.find(({ header }) => header.uid === uid)?.body ?? "").slice(0, maxBytes);
      },
      onNewMail: () => {},
      closed,
      close: async () => { calls.closes += 1; close(); }
    };
    return session;
  };
  return {
    connect, calls, arrive: add,
    setUidValidity: (value: string) => { uidValidity = value; },
    reset: () => { calls.opens = 0; calls.closes = 0; calls.stateReads = 0; calls.uidsAfter = []; calls.headers = []; calls.bodies = 0; }
  };
}

const unrelated = (run: BrowserRun, seconds: number): FakeMessage => ({
  fromAddress: "digest@newsletter.example.org", fromName: "Weekly Digest", subject: "This week in robotics",
  receivedAt: new Date(Date.parse(run.submissionApprovedAt!) + seconds * 1_000), body: "Nothing about applications."
});
const receipt = (run: BrowserRun, company: string, seconds: number): FakeMessage => ({
  fromAddress: "no-reply@us.greenhouse-mail.io", fromName: company, subject: `${company} — Application received`,
  receivedAt: new Date(Date.parse(run.submissionApprovedAt!) + seconds * 1_000), body: `We have received your application for ${TITLE}.`
});
const holdEvents = (database: DatabaseSync) => (database.prepare("SELECT COUNT(*) AS count FROM application_hold_events").get() as { count: number }).count;
/** Fixed check times, a whole number of minutes after the test file loaded (after every fixture's approval). */
const BASE = Date.now();
const minutesFromNow = (minutes: number) => new Date(BASE + minutes * 60_000);

describe("Track 221: the pass's receipt check reads only new mail", () => {
  it("builds an open possible submission for the fixtures", () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    possibleSubmission(database, dataDir, "Northstar Systems");
    expect(listApplicationReceiptAttempts(database).filter((attempt) => attempt.pending)).toHaveLength(1);
    database.close();
  });

  it("does not read the inbox again when no new mail arrived, and records nothing", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    const run = possibleSubmission(database, dataDir, "Northstar Systems");
    const box = fakeMailbox([unrelated(run, 5)]);
    const scanState = workspaceReceiptScanState(database, ADDRESS);
    const first = await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(1), scanState, mode: "incremental" });
    expect(first).toMatchObject({ pending: 1, mailbox: "checked", confirmed: [] });
    expect(box.calls.uidsAfter).toEqual([0]);
    const stored = readApplicationReceiptCheck(database, run.id);
    expect(stored).toMatchObject({ result: "absent", checkedAt: minutesFromNow(1).toISOString() });

    const eventsBefore = holdEvents(database);
    box.reset();
    const second = await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(7), scanState, mode: "incremental" });
    // The session was opened (its UIDVALIDITY and UIDNEXT read) and closed, and nothing else was read.
    expect(box.calls.uidsAfter).toEqual([]);
    expect(box.calls.headers).toEqual([]);
    expect(box.calls.bodies).toBe(0);
    expect(box.calls.opens).toBe(1);
    expect(box.calls.stateReads).toBeGreaterThanOrEqual(2);
    expect(box.calls.closes).toBe(1);
    expect(second).toEqual({ pending: 1, mailbox: "unchanged", confirmed: [], lastCheckAt: minutesFromNow(1).toISOString() });
    expect(readApplicationReceiptCheck(database, run.id)).toEqual(stored);
    expect(holdEvents(database)).toBe(eventsBefore);

    expect(first.scan).toBe("full");
    expect(scanState.read()).toMatchObject({ uidValidity: "1", uidNext: 2, scannedAt: minutesFromNow(1).toISOString() });
    // No address is stored: the mailbox key is a hash.
    const keys = database.prepare("SELECT mailbox_key FROM receipt_scan_state").all() as Array<{ mailbox_key: string }>;
    expect(keys).toHaveLength(1);
    expect(keys[0]!.mailbox_key).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(database.prepare("SELECT * FROM receipt_scan_state").all())).not.toContain("candidate");
    database.close();
  });

  it("reads only the mail that arrived since the last check, and a receipt in it confirms the run", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    const run = possibleSubmission(database, dataDir, "Northstar Systems");
    const box = fakeMailbox([unrelated(run, 5)]);
    const scanState = workspaceReceiptScanState(database, ADDRESS);
    await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(1), scanState, mode: "incremental" });

    box.arrive(unrelated(run, 10));
    box.reset();
    const later = minutesFromNow(7);
    const unrelatedOnly = await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: later, scanState, mode: "incremental" });
    expect(unrelatedOnly).toEqual({ pending: 1, mailbox: "checked", scan: "new-mail", confirmed: [] });
    expect(box.calls.uidsAfter).toEqual([1]);
    expect(box.calls.headers).toEqual([[2]]);
    expect(readApplicationReceiptCheck(database, run.id)).toMatchObject({ result: "absent", checkedAt: later.toISOString() });
    expect(scanState.read()).toMatchObject({ uidNext: 3, scannedAt: later.toISOString() });

    box.arrive(receipt(run, "Northstar Systems", 20));
    box.reset();
    const found = await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(13), scanState, mode: "incremental" });
    expect(found).toMatchObject({ pending: 1, mailbox: "checked", scan: "new-mail" });
    expect(found.confirmed.map((entry) => entry.runId)).toEqual([run.id]);
    expect(box.calls.uidsAfter).toEqual([2]);
    expect(box.calls.headers).toEqual([[3]]);
    expect(getBrowserRun(database, run.id)?.status).toBe("submitted");
    expect((database.prepare("SELECT status FROM jobs WHERE id = ?").get(run.jobId) as { status: string }).status).toBe("SUBMITTED");
    database.close();
  });

  it("reads the whole window again when a pending attempt lacks the complete check: a new attempt, or a later single-run result", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    const run = possibleSubmission(database, dataDir, "Northstar Systems");
    const box = fakeMailbox([unrelated(run, 5)]);
    const scanState = workspaceReceiptScanState(database, ADDRESS);
    await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(1), scanState, mode: "incremental" });
    box.reset();
    expect((await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(2), scanState, mode: "incremental" })).mailbox).toBe("unchanged");

    // A second possible submission appears: its definite check runs this pass, over the whole window.
    const other = possibleSubmission(database, dataDir, "Harbor Robotics");
    box.reset();
    const both = await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(3), scanState, mode: "incremental" });
    expect(box.calls.uidsAfter).toEqual([0]);
    expect(both).toEqual({ pending: 2, mailbox: "checked", scan: "full", confirmed: [] });
    for (const entry of [run, other]) expect(readApplicationReceiptCheck(database, entry.id)).toMatchObject({ result: "absent", checkedAt: minutesFromNow(3).toISOString() });

    // A single-run check that could not finish overwrote one target's result: the next pass reads everything.
    const target = listApplicationReceiptAttempts(database).find((attempt) => attempt.runId === other.id)!;
    recordApplicationReceipt(database, target, "truncated", null, target.attemptedAt, minutesFromNow(4).toISOString());
    box.reset();
    expect(await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(5), scanState, mode: "incremental" }))
      .toMatchObject({ mailbox: "checked", scan: "full" });
    expect(box.calls.uidsAfter).toEqual([0]);

    // A later absent check (for example `pnpm mail:scan --receipt`) at another time is not the pass's complete check either.
    recordApplicationReceipt(database, target, "absent", null, target.attemptedAt, minutesFromNow(6).toISOString());
    box.reset();
    expect(await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(7), scanState, mode: "incremental" }))
      .toMatchObject({ mailbox: "checked", scan: "full" });
    expect(box.calls.uidsAfter).toEqual([0]);
    box.reset();
    expect((await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(8), scanState, mode: "incremental" })).mailbox).toBe("unchanged");
    database.close();
  });

  it("reads the whole window after a UIDVALIDITY change, and every call in full mode (the state is still saved)", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    const run = possibleSubmission(database, dataDir, "Northstar Systems");
    const box = fakeMailbox([unrelated(run, 5)]);
    const scanState = workspaceReceiptScanState(database, ADDRESS);
    await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(1), scanState, mode: "incremental" });
    box.setUidValidity("2");
    box.reset();
    expect(await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(2), scanState, mode: "incremental" }))
      .toMatchObject({ mailbox: "checked", scan: "full" });
    expect(box.calls.uidsAfter).toEqual([0]);
    expect(scanState.read()?.uidValidity).toBe("2");

    for (const minutes of [3, 4]) {
      box.reset();
      expect(await checkPendingSubmissionReceipts({ database, dataDir, connect: box.connect, now: minutesFromNow(minutes), scanState, mode: "full" }))
        .toMatchObject({ mailbox: "checked", scan: "full" });
      expect(box.calls.uidsAfter).toEqual([0]);
      expect(scanState.read()?.scannedAt).toBe(minutesFromNow(minutes).toISOString());
    }
    expect(receiptScanMode({})).toBe("incremental");
    expect(receiptScanMode({ INTERNSHIP_AGENT_RECEIPT_SCAN: "full" })).toBe("full");
    expect(receiptScanMode({ INTERNSHIP_AGENT_RECEIPT_SCAN: "FULL " })).toBe("full");
    expect(receiptScanMode({ INTERNSHIP_AGENT_RECEIPT_SCAN: "fast" })).toBe("incremental");
    database.close();
  });

  it("records nothing and saves no state when the mailbox cannot be reached", async () => {
    const database = disposableDatabase();
    const dataDir = disposableDirectory("internship-agent-receipt-scan-data-");
    const run = possibleSubmission(database, dataDir, "Northstar Systems");
    const failing: MailSessionFactory = async () => { throw new Error("the mailbox is unreachable"); };
    const scanState = workspaceReceiptScanState(database, ADDRESS);
    expect(await checkPendingSubmissionReceipts({ database, dataDir, connect: failing, scanState, mode: "incremental" }))
      .toEqual({ pending: 1, mailbox: "unavailable", confirmed: [], reason: "the mailbox read failed" });
    expect(readApplicationReceiptCheck(database, run.id)).toBeNull();
    expect(scanState.read()).toBeNull();
    expect(readReceiptScanState(database, "anything")).toBeNull();
    database.close();
  });

  it("plans the read from the saved state, the attempts, and each target's stored check", () => {
    const scannedAt = "2026-12-11T07:00:00.000Z";
    const attemptedAt = "2026-12-11T06:00:00.000Z";
    const previous: ReceiptScanStateValue = { uidValidity: "9", uidNext: 50, attemptsKey: "k", scannedAt };
    const absent = { result: "absent" as const, attemptedAt, checkedAt: scannedAt };
    const base = {
      previous, uidValidity: "9", uidNext: 50, attemptsKey: "k", targets: [{ runId: "r1", attemptedAt }],
      check: () => absent, mode: "incremental" as const
    };
    expect(planReceiptScan(base)).toEqual({ kind: "skip", lastCheckAt: scannedAt });
    expect(planReceiptScan({ ...base, uidNext: 53 })).toEqual({ kind: "new-mail", afterUid: 49 });
    const full = { kind: "full" };
    expect(planReceiptScan({ ...base, mode: "full" })).toEqual(full);
    expect(planReceiptScan({ ...base, previous: null })).toEqual(full);
    expect(planReceiptScan({ ...base, uidValidity: "10" })).toEqual(full);
    expect(planReceiptScan({ ...base, attemptsKey: "other" })).toEqual(full);
    expect(planReceiptScan({ ...base, uidNext: 49 })).toEqual(full);
    expect(planReceiptScan({ ...base, uidNext: 0 })).toEqual(full);
    expect(planReceiptScan({ ...base, uidNext: Number.NaN })).toEqual(full);
    expect(planReceiptScan({ ...base, targets: [{ runId: null, attemptedAt }] })).toEqual(full);
    expect(planReceiptScan({ ...base, check: () => null })).toEqual(full);
    for (const result of ["truncated", "ambiguous", "unavailable", "confirmed"] as const) {
      expect(planReceiptScan({ ...base, check: () => ({ ...absent, result }) })).toEqual(full);
    }
    expect(planReceiptScan({ ...base, check: () => ({ ...absent, attemptedAt: "2026-12-11T06:30:00.000Z" }) })).toEqual(full);
    expect(planReceiptScan({ ...base, check: () => ({ ...absent, checkedAt: "2026-12-11T07:03:00.000Z" }) })).toEqual(full);
    // The attempts key changes with any attempt field and ignores order.
    const attempt = {
      jobId: "j1", runId: "r1", companyName: "Northstar Systems", title: TITLE, atsKind: "greenhouse", sourceUrl: "https://boards.greenhouse.io/northstar/jobs/1",
      applicationUrl: null, companyCareersUrl: null, attemptedAt, pending: 1
    };
    const second = { ...attempt, jobId: "j2", runId: "r2" };
    expect(receiptAttemptsKey([attempt, second])).toBe(receiptAttemptsKey([second, attempt]));
    expect(receiptAttemptsKey([attempt, second])).not.toBe(receiptAttemptsKey([attempt, { ...second, pending: 0 }]));
    expect(receiptAttemptsKey([attempt])).toMatch(/^[0-9a-f]{64}$/);
  });
});
