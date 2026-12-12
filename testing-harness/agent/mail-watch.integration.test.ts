import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  closeProfileDatabase,
  createDatabase,
  getJobStatus,
  listApplicationEvents,
  resolveProfileDatabasePath,
  resolveProfileDataDirectory,
  type ApplicationReceiptAttempt
} from "@internship-agent/db";

import type { DiscordFetch } from "../../packages/agent/src/discord-notify";
import { readReceiptBody, type ReceiptBodyReader } from "../../packages/agent/src/gmail-mailbox";
import type { MailHeader } from "../../packages/agent/src/mail-outcomes";
import {
  addNotifiedKeys,
  mailWatchStatePath,
  MailAuthFailed,
  processNewMail,
  readMailWatchState,
  runMailWatch,
  scanUids,
  workspaceMailStore,
  writeMailWatchState,
  type MailContext,
  type MailSession
} from "../../packages/agent/src/mail-watch";
import { catchUpSubmissionReceipt, checkSubmissionReceipt, type ReceiptStore } from "../../packages/agent/src/submission-receipts";
import { MailboxUnavailable } from "../../packages/agent/src/workday-verification-mail";

/**
 * The Gmail IDLE watcher against a fake IMAP session (in-memory messages
 * that push "new mail" like IDLE's EXISTS), a disposable workspace, and an
 * injected Discord fetch. Nothing connects to Gmail or Discord.
 */
const TOKEN = "tok-SECRET-123";
const APP_PASSWORD = "app-SECRET-pass";
const USER_ID = "123456789012345678";
const ACME_ID = "a1c3e000-0000-4000-8000-000000000001";
const GLOBEX_ID = "9b0be000-0000-4000-8000-000000000002";
const sentinel = (uid: number) => `BODY-SENTINEL-${uid}-zq`;
const mailEnv = ["INTERNSHIP_AGENT_GMAIL_ADDRESS", "INTERNSHIP_AGENT_GMAIL_APP_PASSWORD", "INTERNSHIP_AGENT_DISCORD_BOT_TOKEN",
  "INTERNSHIP_AGENT_DISCORD_USER_ID"];

type FakeMessage = Omit<MailHeader, "uid"> & { uid: number; body: string };
type Draft = Partial<Omit<FakeMessage, "uid">>;

let directory = "";
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "internship-agent-mail-"));
  saved = Object.fromEntries(["INTERNSHIP_AGENT_DATA_DIR", ...mailEnv].map((name) => [name, process.env[name]]));
  process.env.INTERNSHIP_AGENT_DATA_DIR = directory;
  for (const name of mailEnv) delete process.env[name];
  const seed = createDatabase(resolveProfileDatabasePath("real"));
  const now = new Date().toISOString();
  const insert = seed.prepare(`
    INSERT INTO jobs (id, company_name, title, employment_type, application_type, source_url, external_application_url,
      company_careers_url, status, created_at, updated_at)
    VALUES (?, ?, ?, 'INTERNSHIP', 'EXTERNAL_ATS', ?, ?, NULL, ?, ?, ?)
  `);
  insert.run(ACME_ID, "Acme Robotics", "Software Engineering Intern", "https://boards.greenhouse.io/acmerobotics/jobs/1", null, "SUBMITTED", now, now);
  insert.run(GLOBEX_ID, "Globex", "Data Science Intern", "https://example.test/lists/globex",
    "https://globex.wd5.myworkdayjobs.com/en-US/careers/job/2", "APPLYING", now, now);
  seed.close();
});

afterEach(() => {
  closeProfileDatabase("real");
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(directory, { recursive: true, force: true });
});

/** An in-memory INBOX shared by the sessions that connect to it. */
class FakeMailbox {
  messages: FakeMessage[] = [];
  nextUid = 1;
  bodyReads = new Map<number, number>();
  constructor(public uidValidity = "1") {}

  add(draft: Draft): FakeMessage {
    const uid = this.nextUid++;
    const message: FakeMessage = {
      uid, messageId: `<m${uid}@example.test>`, fromName: "", fromAddress: "someone@example.test", subject: `Message ${uid}`,
      receivedAt: new Date(), bulk: false, body: `Hello. ${sentinel(uid)}`, ...draft
    };
    this.messages.push(message);
    return message;
  }

  session(): MailSession & { deliver(draft: Draft): FakeMessage; ring(): void; drop(): void } {
    let listener: (() => void) | null = null;
    let live = true;
    let resolveClosed = () => undefined as void;
    const closed = new Promise<void>((resolve) => { resolveClosed = resolve; });
    const end = () => { live = false; resolveClosed(); };
    const check = () => { if (!live) throw new Error("connection closed"); };
    return {
      uidValidity: this.uidValidity,
      uidNext: this.nextUid,
      uidsAfter: async (after, options) => {
        check();
        // IMAP SINCE is day-granular: mail up to a day before `since` still comes back.
        const since = options?.since ? options.since.getTime() - 86_400_000 : null;
        const found = this.messages.filter((message) => message.uid > after && (since === null || message.receivedAt.getTime() >= since));
        // `UID n:*` returns the highest message even when n is past it.
        if (found.length === 0 && this.messages.length > 0 && !options?.since) return [this.messages[this.messages.length - 1]!.uid];
        return found.map((message) => message.uid);
      },
      headers: async (uids) => {
        check();
        return this.messages.filter((message) => uids.includes(message.uid)).map(({ body: _body, ...header }) => header);
      },
      bodyText: async (uid) => {
        check();
        this.bodyReads.set(uid, (this.bodyReads.get(uid) ?? 0) + 1);
        return this.messages.find((message) => message.uid === uid)?.body ?? "";
      },
      onNewMail: (callback) => { listener = callback; },
      closed,
      close: async () => end(),
      deliver: (draft) => {
        const message = this.add(draft);
        listener?.();
        return message;
      },
      ring: () => listener?.(),
      drop: end
    };
  }
}

const HACKERRANK: Draft = {
  fromName: "Acme Robotics Hiring Team",
  fromAddress: "no-reply@hackerrankforwork.com",
  subject: "Acme Robotics coding test invitation",
  body: `Please complete the test by Wednesday, November 25, 2026 at 11:59 PM PST. ${sentinel(0)}`
};
const REJECTION: Draft = {
  fromName: "Acme Robotics",
  fromAddress: "no-reply@us.greenhouse-mail.io",
  subject: "Your application to Acme Robotics",
  body: `Unfortunately we will not be moving forward. ${sentinel(0)}`
};
const NEWSLETTER: Draft = {
  fromName: "Career Digest",
  fromAddress: "digest@careers-weekly.example",
  subject: "Five interview tips",
  bulk: true,
  body: `Schedule an interview with confidence. ${sentinel(0)}`
};
const GLOBEX_INTERVIEW: Draft = {
  fromAddress: "globex@myworkday.com",
  subject: "Interview invitation",
  body: `We would like to interview you. ${sentinel(0)}`
};

function harness(options: { failing?: boolean } = {}) {
  const lines: string[] = [];
  const contents: string[] = [];
  const state = { failing: options.failing ?? false };
  const fetch: DiscordFetch = async (url, init) => {
    if (state.failing) return new Response("{}", { status: 500 });
    if (url.endsWith("/users/@me/channels")) return new Response(JSON.stringify({ id: "987654321" }), { status: 200 });
    contents.push(String((JSON.parse(String(init.body)) as { content: unknown }).content));
    return new Response("{}", { status: 200 });
  };
  const ctx: MailContext = {
    dataDir: resolveProfileDataDirectory("real"),
    log: (line) => lines.push(line),
    discord: { token: TOKEN, userId: USER_ID },
    transport: { fetch },
    candidateAddress: "candidate@example.test",
    secrets: [TOKEN, APP_PASSWORD],
    store: workspaceMailStore("real")
  };
  return { ctx, lines, contents, state };
}

/** Waits for runMailWatch rounds through its onRound observer. */
function rounds() {
  const results: Array<{ checked: number; notified: number; retry: boolean }> = [];
  const waiters: Array<() => void> = [];
  return {
    results,
    onRound: (result: { checked: number; notified: number; retry: boolean }) => {
      results.push(result);
      for (const wake of waiters.splice(0)) wake();
    },
    async waitFor(count: number) {
      while (results.length < count) await new Promise<void>((resolve) => { waiters.push(resolve); });
    }
  };
}

function expectPrivate(box: FakeMailbox, lines: string[], contents: string[]) {
  const everything = [...lines, ...contents].join("\n");
  expect(everything).not.toMatch(/BODY-SENTINEL/);
  expect(everything).not.toContain(TOKEN);
  expect(everything).not.toContain(APP_PASSWORD);
  const log = lines.join("\n");
  for (const message of box.messages) expect(log).not.toContain(message.subject);
}

function workspaceEvents(jobId: string) {
  const database = createDatabase(resolveProfileDatabasePath("real"));
  try {
    return { events: listApplicationEvents(database, jobId), status: getJobStatus(database, jobId) };
  } finally {
    database.close();
  }
}

describe("submission receipt checks", () => {
  const attemptedAt = "2026-11-22T10:00:00Z";
  const now = new Date("2026-11-22T11:00:00Z");
  const attempt: ApplicationReceiptAttempt = {
    jobId: ACME_ID, runId: "fixture-run", companyName: "Acme Robotics", title: "Software Engineering Intern",
    atsKind: "greenhouse", sourceUrl: "https://boards.greenhouse.io/acmerobotics/jobs/123456",
    applicationUrl: null, companyCareersUrl: null, attemptedAt, pending: 1
  };
  const receipt: Draft = {
    fromAddress: "accounts@greenhouse-mail.io", fromName: "Acme Robotics",
    receivedAt: new Date("2026-11-22T10:05:00Z"), subject: "Acme Robotics — Application received",
    body: "We have received your application for Software Engineering Intern. PRIVATE_RECEIPT_TEXT."
  };

  it("checks receipt messages before outcome filtering and never sends their content", async () => {
    const box = new FakeMailbox();
    const message = box.add(receipt);
    const { ctx, contents } = harness();
    const seen: unknown[] = [];
    const receipts: ReceiptStore = {
      attempts: () => [attempt],
      record: (target, result, proof) => seen.push({ id: target.runId, result, proof })
    };
    const session = box.session();
    const report = await scanUids(session, [message.uid], { ...ctx, receipts }, { dryRun: false });
    expect(report.items).toEqual([]);
    expect(contents).toEqual([]);
    expect(seen).toEqual([{ id: attempt.runId, result: "confirmed", proof: expect.stringMatching(/^[a-f0-9]{32}$/) }]);
    expect(JSON.stringify(seen)).not.toContain("PRIVATE_RECEIPT_TEXT");
    await session.close();
  });

  it("does not advance beyond an unrecorded receipt while unrelated outcome delivery succeeds", async () => {
    const box = new FakeMailbox();
    const pending = box.add(receipt);
    const later = box.add(HACKERRANK);
    const { ctx, contents } = harness();
    let failed = true;
    const receipts: ReceiptStore = {
      attempts: () => [attempt],
      record: () => { if (failed) throw new Error("local trace unavailable"); }
    };
    const session = box.session();
    const scan = () => scanUids(session, [pending.uid, later.uid], { ...ctx, receipts }, { dryRun: false });
    expect((await scan()).lastProcessedUid).toBe(pending.uid - 1);
    expect(contents).toHaveLength(1);
    failed = false;
    expect((await scan()).lastProcessedUid).toBe(later.uid);
    expect(contents).toHaveLength(1);
    await session.close();
  });

  it("keeps an ambiguous older attempt and an unavailable mailbox unresolved", async () => {
    const box = new FakeMailbox();
    box.add(receipt);
    const outcomes: string[] = [];
    const store: ReceiptStore = {
      attempts: () => [attempt, { ...attempt, runId: "older-submitted", pending: 0, attemptedAt: "2026-11-21T10:00:00Z" }],
      record: (_target, result) => outcomes.push(result)
    };
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: async () => box.session(), now })).toBe("ambiguous");
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: null, now })).toBe("unavailable");
    expect(outcomes).toEqual(["ambiguous", "unavailable"]);
  });

  it("does not accept pre-attempt mail, generic thanks, or incomplete body reads", async () => {
    const box = new FakeMailbox();
    box.add({ ...receipt, receivedAt: new Date("2026-11-22T09:00:00Z") });
    box.add({ ...receipt, subject: "Thank you", body: "Thanks for your interest in Software Engineering Intern." });
    box.add({ ...receipt, subject: "Software Engineering Intern", body: "We have not yet received your application for Software Engineering Intern at Acme Robotics." });
    box.add({ ...receipt, subject: "No application received", body: "There is no application received for Software Engineering Intern at Acme Robotics." });
    const store: ReceiptStore = { attempts: () => [attempt], record: () => undefined };
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: async () => box.session(), now })).toBe("absent");
    box.add({ ...receipt, body: receipt.body + "x".repeat(20_001) });
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: async () => box.session(), now })).toBe("truncated");
  });

  /**
   * Track 100: receipt wordings captured from real employer mail on 2026-11-28 (company, names, and roles replaced),
   * receipts that name only the company, and Workable's sender.
   */
  async function receiptResult(drafts: Draft[], attempts: ApplicationReceiptAttempt[], runId = "fixture-run"): Promise<string | null> {
    const box = new FakeMailbox();
    for (const draft of drafts) box.add(draft);
    const store: ReceiptStore = { attempts: () => attempts, record: () => undefined };
    return catchUpSubmissionReceipt({ runId, store, connect: async () => box.session(), now });
  }
  const ashbyAttempt: ApplicationReceiptAttempt = {
    ...attempt, atsKind: "ashby", sourceUrl: "https://jobs.ashbyhq.com/acmerobotics/0b6c1f1e-4c1a-4f37-9d3e-2f0a7c1d5e11",
    applicationUrl: "https://jobs.ashbyhq.com/acmerobotics/0b6c1f1e-4c1a-4f37-9d3e-2f0a7c1d5e11/application"
  };
  const roleless: Draft = {
    ...receipt, subject: "Thank you for applying to Acme Robotics",
    body: "Hi there, thanks for applying to Acme Robotics. Your application has been received and we will review it right away."
  };

  it.each<[string, Draft, ApplicationReceiptAttempt]>([
    ["a role-less \"Thanks for applying to\" receipt", roleless, attempt],
    ["Ashby's \"Thank you for your application to\" receipt", {
      ...receipt, fromAddress: "no-reply@ashbyhq.com", subject: "Thank you for your application to Acme Robotics!",
      body: "Hi there, Thank you for your application to Acme Robotics! We'll be in touch."
    }, ashbyAttempt],
    ["\"Your application is in\"", {
      ...receipt, subject: "Thanks for applying to Acme Robotics",
      body: "Thanks for applying to Acme Robotics. Your application is in, and our team will be taking a closer look."
    }, attempt],
    ["Workable's sender", {
      ...receipt, fromAddress: "noreply@candidates.workablemail.com", subject: "Thanks for applying to Acme Robotics",
      body: "Thank you for your interest and your application to Acme Robotics! We will review it soon."
    }, { ...attempt, atsKind: "workable", sourceUrl: "https://apply.workable.com/acme-robotics/j/0A1B2C3D4E/", applicationUrl: null }]
  ])("confirms %s for the one attempt at that company", async (_name, draft, target) => {
    expect(await receiptResult([draft], [target])).toBe("confirmed");
  });

  it("keeps a receipt naming only the company ambiguous with two attempts there, and a title still decides", async () => {
    const other: ApplicationReceiptAttempt = { ...attempt, runId: "other-run", title: "Hardware Test Intern", sourceUrl: "https://boards.greenhouse.io/acmerobotics/jobs/654321" };
    expect(await receiptResult([roleless], [attempt, other])).toBe("ambiguous");
    expect(await receiptResult([{ ...roleless, body: `${roleless.body} Role: Hardware Test Intern.` }], [attempt, other], "other-run")).toBe("confirmed");
    expect(await receiptResult([{ ...roleless, body: `${roleless.body} Role: Hardware Test Intern.` }], [attempt, other])).toBe("absent");
  });

  it("does not read interest alone, or an application in progress, as a receipt", async () => {
    expect(await receiptResult([{ ...receipt, subject: "Acme Robotics", body: "Thank you for your interest in Acme Robotics!" }], [attempt])).toBe("absent");
    expect(await receiptResult([{ ...receipt, subject: "Acme Robotics", body: "Your application is in progress. Finish it any time." }], [attempt])).toBe("absent");
  });

  /**
   * Track 163: an employer that sends its Workday receipts from its own domain, named like its Workday tenant but not
   * like its company name (fictional "FDC" at tenant "fixturedatacenters"; modelled on a receipt seen 2026-12-04).
   */
  const workdayAttempt: ApplicationReceiptAttempt = {
    ...attempt, companyName: "FDC", title: "Data Center Operations Intern", atsKind: "workday",
    sourceUrl: "https://fixturedatacenters.wd5.myworkdayjobs.com/en-US/FDC_Careers/job/Fixture-City/Data-Center-Operations-Intern",
    applicationUrl: "https://fixturedatacenters.wd5.myworkdayjobs.com/en-US/FDC_Careers/job/Fixture-City/Data-Center-Operations-Intern/apply"
  };
  const tenantReceipt: Draft = {
    fromAddress: "recruiting@jobalerts.talentacquisition.fixturedatacenters.com", fromName: "Recruiting",
    receivedAt: new Date("2026-11-22T10:05:00Z"), subject: "We have received your application!",
    body: "Hello, We have received your application! Our recruiting team will review it soon."
  };

  it("confirms a Workday receipt from the employer's own domain named like its Workday tenant, sent after the attempt", async () => {
    expect(await receiptResult([tenantReceipt], [workdayAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...tenantReceipt, fromAddress: "recruiting@fixture-datacenters.com" }], [workdayAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...tenantReceipt, receivedAt: new Date("2026-11-22T09:00:00Z") }], [workdayAttempt])).toBe("absent");
  });

  it.each([
    ["a brand that contains the tenant", "recruiting@fixturedatacentersx.com"],
    ["a lookalike brand", "recruiting@evil-fixturedatacenters.com"],
    ["a brand the tenant contains", "recruiting@fixturedata.com"],
    ["the tenant as a subdomain of another brand", "recruiting@fixturedatacenters.evil.com"]
  ])("does not trust %s as the Workday tenant's sender", async (_name, fromAddress) => {
    expect(await receiptResult([{ ...tenantReceipt, fromAddress }], [workdayAttempt])).toBe("absent");
  });

  it("does not count a Workday tenant shorter than 4 characters, or a tenant on a non-Workday host", async () => {
    const short: ApplicationReceiptAttempt = {
      ...workdayAttempt, sourceUrl: "https://fdc.wd5.myworkdayjobs.com/en-US/FDC_Careers/job/Fixture-City/Data-Center-Operations-Intern",
      applicationUrl: null
    };
    expect(await receiptResult([{ ...tenantReceipt, fromAddress: "recruiting@fdc.com" }], [{ ...short, companyName: "Fixture Holdings" }])).toBe("absent");
    const greenhouse: ApplicationReceiptAttempt = {
      ...workdayAttempt, atsKind: "greenhouse", sourceUrl: "https://boards.greenhouse.io/fixturedatacenters/jobs/123456", applicationUrl: null
    };
    expect(await receiptResult([tenantReceipt], [greenhouse])).toBe("absent");
  });

  /**
   * Track 183: Oracle Recruiting Cloud's receipt from the tenant's workflow sender (fictional "Fixture Instruments" at
   * tenant "fxtrten"; shape modelled on a real receipt seen 2026-12-05).
   */
  const oracleAttempt: ApplicationReceiptAttempt = {
    ...attempt, companyName: "Fixture Instruments", title: "Software Engineering (Robotics) Intern (Summer 2027)", atsKind: "oracle",
    sourceUrl: "https://fxtrten.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40512",
    applicationUrl: "https://fxtrten.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40512/apply/email"
  };
  const oracleReceipt: Draft = {
    fromAddress: "fxtrten.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com", fromName: "",
    receivedAt: new Date("2026-11-22T10:00:38Z"),
    subject: "Your recent job application for Software Engineering (Robotics) Intern (Summer 2027) - 40512",
    body: "Hello, Sam Doe, We received your job application for Software Engineering (Robotics) Intern (Summer 2027) - 40512. If your profile corresponds to our requirements, a member of our Recruiting team will contact you."
  };

  it("confirms Oracle's \"We received your job application\" receipt from the tenant's workflow sender, sent after the attempt", async () => {
    expect(await receiptResult([oracleReceipt], [oracleAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...oracleReceipt, fromName: "Fixture Instruments" }], [oracleAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...oracleReceipt, receivedAt: new Date("2026-11-22T09:59:00Z") }], [oracleAttempt])).toBe("absent");
  });

  it("tells same-titled Oracle postings apart by the /job/ requisition, never the CX_ site number", async () => {
    const a: ApplicationReceiptAttempt = { ...oracleAttempt, title: "Software Engineering Intern (Summer 2027)" };
    const b: ApplicationReceiptAttempt = {
      ...a, runId: "other-run",
      sourceUrl: "https://fxtrten.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40513",
      applicationUrl: "https://fxtrten.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40513/apply/email"
    };
    const named = (requisition: string): Draft => ({
      ...oracleReceipt,
      subject: `Your recent job application for Software Engineering Intern (Summer 2027) - ${requisition}`,
      body: `Hello, Sam Doe, We received your job application for Software Engineering Intern (Summer 2027) - ${requisition}. If your profile corresponds to our requirements, a member of our Recruiting team will contact you.`
    });
    expect(await receiptResult([named("40513")], [a, b], "other-run")).toBe("confirmed");
    expect(await receiptResult([named("40513")], [a, b])).toBe("absent");
    expect(await receiptResult([named("1001")], [a, b])).toBe("ambiguous");
  });

  it.each([
    ["another tenant's sender", "othertnt.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com"],
    ["a lookalike tenant", "fxtrtenx.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com"],
    ["the tenant's local part on another domain", "fxtrten.fa.sender@workflow.example.com"],
    ["the bare tenant", "fxtrten@workflow.email.us-ashburn-1.ocs.oraclecloud.com"]
  ])("does not trust %s as the Oracle tenant's sender", async (_name, fromAddress) => {
    expect(await receiptResult([{ ...oracleReceipt, fromAddress }], [oracleAttempt])).toBe("absent");
  });

  it("does not count an Oracle tenant shorter than 4 characters", async () => {
    const short: ApplicationReceiptAttempt = {
      ...oracleAttempt, companyName: "Quillmark Holdings",
      sourceUrl: "https://fxt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40512",
      applicationUrl: "https://fxt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/40512/apply/email"
    };
    expect(await receiptResult([{ ...oracleReceipt, fromAddress: "fxt.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com" }], [short])).toBe("absent");
  });

  it("never reads Oracle's identity, continue-to-apply, marketing, or negated mail from the tenant's sender as a receipt", async () => {
    const drafts: Draft[] = [
      {
        ...oracleReceipt, subject: "Confirm your identity",
        body: "Hello, Sam Doe, We received your job application request for Software Engineering (Robotics) Intern (Summer 2027) - 40512. Enter this code to confirm your identity: 123456."
      },
      {
        ...oracleReceipt, subject: "Continue to apply for the job Software Engineering (Robotics) Intern (Summer 2027) - 40512",
        body: "Thank you for applying for the Software Engineering (Robotics) Intern (Summer 2027) - 40512 job. Continue to apply for the job using the link below."
      },
      {
        ...oracleReceipt, subject: "Jobs you may be interested in at Fixture Instruments",
        body: "Thank you for your interest in Fixture Instruments. New jobs match your profile.", bulk: true
      },
      { ...oracleReceipt, body: "Hello, Sam Doe, We have not yet received your job application for Software Engineering (Robotics) Intern (Summer 2027) - 40512." },
      { ...oracleReceipt, body: "Once we have received your job application for Software Engineering (Robotics) Intern (Summer 2027) - 40512, we will review it." }
    ];
    for (const draft of drafts) expect(await receiptResult([draft], [oracleAttempt])).toBe("absent");
  });

  it("reads a target's addressed receipt before other companies' mail on the same ATS sender uses up the body budget", async () => {
    const others: Draft[] = Array.from({ length: 101 }, (_, i) => ({
      fromAddress: "othertnt.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com", fromName: "",
      subject: "Your recent job application for Data Analyst Intern - 7001",
      body: "Hello, We received your job application for Data Analyst Intern - 7001.",
      receivedAt: new Date(Date.parse("2026-11-22T10:01:00Z") + i * 1_000)
    }));
    const newest: Draft = { ...oracleReceipt, receivedAt: new Date("2026-11-22T10:40:00Z") };
    expect(await receiptResult([...others, newest], [oracleAttempt])).toBe("confirmed");
    expect(await receiptResult([oracleReceipt, ...others], [oracleAttempt])).toBe("confirmed");
  });

  it("still reads a receipt whose header names neither the company nor the title when the budget allows", async () => {
    const plain: Draft = { ...receipt, fromName: "", subject: "Application received", body: "We have received your application for Software Engineering Intern at Acme Robotics." };
    expect(await receiptResult([plain], [attempt])).toBe("confirmed");
  });

  /**
   * Track 189: Workday's "Thank You for Your Application!" receipt from the tenant's own myworkday.com sender (fictional
   * "FXV Systems" at the 3-character tenant "fxv"; shape modelled on a real receipt seen 2026-12-06, with Workday's space
   * before the period).
   */
  const fxvAttempt: ApplicationReceiptAttempt = {
    ...attempt, companyName: "FXV Systems", title: "Software Engineer Intern", atsKind: "workday",
    sourceUrl: "https://fxv.wd1.myworkdayjobs.com/ext_us/job/Fixture-City/Software-Engineer-Intern--_R0012345-3",
    applicationUrl: "https://fxv.wd1.myworkdayjobs.com/ext_us/job/Fixture-City/Software-Engineer-Intern--_R0012345-3"
  };
  const fxvReceipt: Draft = {
    fromAddress: "fxv@myworkday.com", fromName: "FXV Systems Workday",
    receivedAt: new Date("2026-11-22T10:00:41Z"), subject: "Thank You for Your Application!",
    body: "Dear Sam, Thank you for your interest in the position Software Engineer Intern . We will give careful consideration to your application by reviewing the details you provided against the position requirements."
  };

  it("confirms Workday's \"Thank You for Your Application!\" receipt from the tenant's myworkday.com sender, sent after the attempt", async () => {
    expect(await receiptResult([fxvReceipt], [fxvAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...fxvReceipt, fromName: "" }], [fxvAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...fxvReceipt, receivedAt: new Date("2026-11-22T09:59:59Z") }], [fxvAttempt])).toBe("absent");
    expect(await receiptResult([{ ...fxvReceipt, fromAddress: "othr@myworkday.com", fromName: "" }], [fxvAttempt])).toBe("absent");
  });

  it("never reads Workday's account, verification, job-alert, started-application, incomplete, or interest-only mail as a receipt", async () => {
    const drafts: Draft[] = [
      { ...fxvReceipt, subject: "Verify your account", body: "Thank you for your application! Verify your account to continue." },
      { ...fxvReceipt, subject: "Your candidate account has been created", body: "Thank you for creating an account with FXV Systems." },
      { ...fxvReceipt, subject: "Thank You for Your Application!", body: "Please verify your email to finish your application for Software Engineer Intern ." },
      {
        ...fxvReceipt, subject: "Job Alert: new Software Engineer Intern jobs", bulk: true,
        body: "Thank you for your interest in the position Software Engineer Intern . New jobs match your alert."
      },
      {
        ...fxvReceipt, subject: "You started an application",
        body: "Thank you for starting your application for Software Engineer Intern . Complete your application before the posting closes."
      },
      { ...fxvReceipt, subject: "Thank You for Your Application!", body: "Your application is incomplete. Sign in to finish it." },
      { ...fxvReceipt, subject: "Software Engineer Intern", body: fxvReceipt.body },
      { ...fxvReceipt, subject: "Thank you for your application", body: "! Software Engineer Intern at FXV Systems is saved as a draft." }
    ];
    for (const draft of drafts) expect(await receiptResult([draft], [fxvAttempt])).toBe("absent");
  });

  /**
   * Track 198: an employer that sends its receipts from its own domain while its postings sit on an ATS host and it has no
   * careers URL (fictional "Quorvane" on the Oracle tenant "fxqtnt"; shape modelled on a real receipt seen 2026-12-07).
   */
  const quorvaneAttempt: ApplicationReceiptAttempt = {
    ...attempt, companyName: "Quorvane", title: "2027 AI Engineer Summer Internship", atsKind: "oracle", companyCareersUrl: null,
    sourceUrl: "https://fxqtnt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/QuorvaneStudentCareers/job/6606",
    applicationUrl: "https://fxqtnt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/QuorvaneStudentCareers/job/6606/apply/email"
  };
  const quorvaneReceipt: Draft = {
    fromAddress: "onehr@notifications.quorvane.com", fromName: "Quorvane Careers",
    receivedAt: new Date("2026-11-22T10:00:36Z"), subject: "Quorvane Application Confirmation - 2027 AI Engineer Summer Internship",
    body: "Hi Sam, Thank you for your interest in Quorvane! We received your application and will be in touch on next steps. To learn more about Quorvane, please click here. Sincerely, Quorvane Recruiting Team"
  };

  it("confirms a receipt from the company's own domain on an ATS-hosted posting with no careers URL, sent after the attempt", async () => {
    expect(await receiptResult([quorvaneReceipt], [quorvaneAttempt])).toBe("confirmed");
    expect(await receiptResult([{ ...quorvaneReceipt, fromAddress: "careers@quorvane.com", fromName: "" }], [quorvaneAttempt])).toBe("confirmed");
    expect(await receiptResult([quorvaneReceipt], [{ ...quorvaneAttempt, companyName: "Quorvane LLC" }])).toBe("confirmed");
    expect(await receiptResult([quorvaneReceipt], [{ ...quorvaneAttempt, companyName: "The Quorvane Group" }])).toBe("confirmed");
    expect(await receiptResult([{ ...quorvaneReceipt, receivedAt: new Date("2026-11-22T09:59:00Z") }], [quorvaneAttempt])).toBe("absent");
  });

  it("confirms a multi-word company's receipt from its joined-name domain, never a hyphenated or one-word form of it", async () => {
    const multi: ApplicationReceiptAttempt = {
      ...attempt, companyName: "Fixture Brightwell Inc.", title: "Data Engineering Intern", atsKind: "workable", companyCareersUrl: null,
      sourceUrl: "https://apply.workable.com/fixture-brightwell/j/0A1B2C3D4E/", applicationUrl: null
    };
    const draft: Draft = {
      ...quorvaneReceipt, fromAddress: "talent@fixturebrightwell.com", fromName: "Talent Team",
      subject: "Application received", body: "We received your application for Data Engineering Intern."
    };
    expect(await receiptResult([draft], [multi])).toBe("confirmed");
    expect(await receiptResult([{ ...draft, fromAddress: "talent@fixture-brightwell.com" }], [multi])).toBe("absent");
    expect(await receiptResult([{ ...draft, fromAddress: "talent@brightwell.com" }], [multi])).toBe("absent");
  });

  it.each([
    ["a hyphenated lookalike", "onehr@quorvane-careers.com"],
    ["a label that only contains the key", "onehr@notquorvane.com"],
    ["a label that starts with the key", "onehr@quorvanex.com"],
    ["a label the key contains", "onehr@quorv.com"],
    ["a hyphen inside the key", "onehr@quor-vane.com"],
    ["the company's domain inside another domain", "onehr@quorvane.com.evil.io"],
    ["the key as a subdomain of another domain", "onehr@quorvane.evil.com"]
  ])("does not trust %s as the company's own domain", async (_name, fromAddress) => {
    expect(await receiptResult([{ ...quorvaneReceipt, fromAddress }], [quorvaneAttempt])).toBe("absent");
  });

  it.each<[string, string, string]>([
    ["an ATS domain", "Greenhouse Labs", "noreply@greenhouse.io"],
    ["a free-mail domain", "Outlook Labs", "recruiting@outlook.com"],
    ["a job-board domain", "Dice Labs", "jobs@dice.com"],
    ["an assessment domain", "Codility Labs", "noreply@codility.com"]
  ])("does not trust %s named like the company", async (_name, companyName, fromAddress) => {
    expect(await receiptResult([{ ...quorvaneReceipt, fromAddress }], [{ ...quorvaneAttempt, companyName }])).toBe("absent");
  });

  it("does not count a company key shorter than 4 characters", async () => {
    expect(await receiptResult([{ ...quorvaneReceipt, fromAddress: "onehr@qrv.com" }], [{ ...quorvaneAttempt, companyName: "QRV Inc" }])).toBe("absent");
  });

  it("still needs receipt language from the company's domain, and the title decides between two attempts there", async () => {
    const other: ApplicationReceiptAttempt = {
      ...quorvaneAttempt, runId: "other-run", title: "2027 Quant Research Summer Internship",
      sourceUrl: "https://fxqtnt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/QuorvaneStudentCareers/job/6607",
      applicationUrl: "https://fxqtnt.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/QuorvaneStudentCareers/job/6607/apply/email"
    };
    expect(await receiptResult([quorvaneReceipt], [quorvaneAttempt, other])).toBe("confirmed");
    expect(await receiptResult([quorvaneReceipt], [quorvaneAttempt, other], "other-run")).toBe("absent");
    expect(await receiptResult([{ ...quorvaneReceipt, subject: "Quorvane Application Confirmation" }], [quorvaneAttempt, other])).toBe("ambiguous");
    const drafts: Draft[] = [
      { ...quorvaneReceipt, subject: "Quorvane Careers", body: "Thank you for your interest in Quorvane! New roles match your profile." },
      { ...quorvaneReceipt, subject: "Complete your application", body: "Complete your application for 2027 AI Engineer Summer Internship before the deadline." },
      { ...quorvaneReceipt, subject: "Confirm your identity", body: "We received your application request. Enter this code: 123456." }
    ];
    for (const draft of drafts) expect(await receiptResult([draft], [quorvaneAttempt])).toBe("absent");
  });

  it("reads the company's own-domain receipt before other companies' mail on the same ATS sender uses up the body budget", async () => {
    const others: Draft[] = Array.from({ length: 101 }, (_, i) => ({
      fromAddress: "othertnt.fa.sender@workflow.email.us-ashburn-1.ocs.oraclecloud.com", fromName: "",
      subject: "Your recent job application for Data Analyst Intern - 7001",
      body: "Hello, We received your job application for Data Analyst Intern - 7001.",
      receivedAt: new Date(Date.parse("2026-11-22T10:01:00Z") + i * 1_000)
    }));
    const plain: Draft = { ...quorvaneReceipt, fromName: "", subject: "Application Confirmation", body: "Hi Sam, We received your application and will be in touch on next steps." };
    expect(await receiptResult([plain, ...others], [quorvaneAttempt])).toBe("confirmed");
  });

  /**
   * Track 224 (fixture: modelled on the 2026-12-11 KLA- and NVIDIA-shaped Workday receipts; fictional companies): a
   * 3-character tenant's receipts from the employer's own domain, two of them in one thread, and Workday's
   * "your application for the <req> <title> role has been received" from the tenant's myworkday.com sender.
   */
  const qlxSoftware: ApplicationReceiptAttempt = {
    ...attempt, runId: "fixture-run", companyName: "QLX", title: "Software Applications Engineering Intern", atsKind: "workday",
    sourceUrl: "https://qlx.wd1.myworkdayjobs.com/Search/job/Fixture-City/Software-Applications-Engineering-Intern_2600001-1",
    applicationUrl: "https://qlx.wd1.myworkdayjobs.com/Search/job/Fixture-City/Software-Applications-Engineering-Intern_2600001-1",
    attemptedAt: "2026-11-22T10:00:00Z"
  };
  const qlxRobotics: ApplicationReceiptAttempt = {
    ...qlxSoftware, runId: "qlx-robotics", title: "Engineering AI Analytics for Robotics Intern",
    sourceUrl: "https://qlx.wd1.myworkdayjobs.com/UR/job/Fixture-City/Engineering-AI-Analytics-for-Robotics-Intern_2600002",
    applicationUrl: "https://qlx.wd1.myworkdayjobs.com/UR/job/Fixture-City/Engineering-AI-Analytics-for-Robotics-Intern_2600002",
    attemptedAt: "2026-11-22T10:01:30Z"
  };
  const novaAttempt: ApplicationReceiptAttempt = {
    ...attempt, companyName: "Fixture Nova", title: "Finance AI Engineering Intern - Summer 2027", atsKind: "workday",
    sourceUrl: "https://fxnova.wd5.myworkdayjobs.com/FixtureNovaCareers/job/US-CA-Fixture-City/Finance-AI-Engineering-Intern---Summer-2027_JR0001234",
    applicationUrl: "https://fxnova.wd5.myworkdayjobs.com/FixtureNovaCareers/job/US-CA-Fixture-City/Finance-AI-Engineering-Intern---Summer-2027_JR0001234"
  };
  const qlxSoftwareReceipt: Draft = {
    fromAddress: "noreply@workday.qlx.example", fromName: "QLX Careers", subject: "Thank you for your application!",
    receivedAt: new Date("2026-11-22T10:00:48Z"),
    body: "Dear Sam, Thank you for applying to our Software Applications Engineering Intern position, 2600001-1. We will review your application and contact you if your qualifications match our needs."
  };
  const qlxRoboticsReceipt: Draft = {
    ...qlxSoftwareReceipt, receivedAt: new Date("2026-11-22T10:02:25Z"),
    body: "Dear Sam, Thank you for applying to our Engineering AI Analytics for Robotics Intern position, 2600002. We will review your application and contact you if your qualifications match our needs."
  };
  const novaReceipt: Draft = {
    fromAddress: "fxnova@myworkday.com", fromName: "Fixture Nova", subject: "Thank you for your interest in Fixture Nova",
    receivedAt: new Date("2026-11-22T10:00:42Z"),
    body: "Dear Sam, your application for the JR0001234 Finance AI Engineering Intern - Summer 2027 role has been received. We will review it and contact you about next steps."
  };

  it("confirms Workday's 'your application for the <req> <title> role has been received' receipt from the tenant's myworkday.com sender (Track 224)", async () => {
    expect(await receiptResult([novaReceipt], [novaAttempt])).toBe("confirmed");
    expect(await receiptResult([{
      ...novaReceipt, body: "Once your application for the JR0001234 Finance AI Engineering Intern - Summer 2027 role has been received, we will review it."
    }], [novaAttempt])).toBe("absent");
    expect(await receiptResult([{
      ...novaReceipt, body: "Dear Sam, your application for the JR0001234 Finance AI Engineering Intern - Summer 2027 role has not been received."
    }], [novaAttempt])).toBe("absent");
    expect(await receiptResult([{ ...novaReceipt, body: "Thank you for your interest in Fixture Nova" }], [novaAttempt])).toBe("absent");
  });

  it("confirms a 3-character Workday tenant's receipt from the employer's own domain when the company has the same name (Track 224)", async () => {
    expect(await receiptResult([qlxSoftwareReceipt], [qlxSoftware])).toBe("confirmed");
    expect(await receiptResult([{ ...qlxSoftwareReceipt, fromAddress: "careers@qlx.example" }], [qlxSoftware])).toBe("confirmed");
    expect(await receiptResult([qlxSoftwareReceipt], [{ ...qlxSoftware, companyName: "Fixture Holdings" }])).toBe("absent");
    for (const fromAddress of ["noreply@qlxx.example", "noreply@qlx-careers.example", "noreply@qlx.evil.example"]) {
      expect(await receiptResult([{ ...qlxSoftwareReceipt, fromAddress }], [qlxSoftware])).toBe("absent");
    }
    expect(await receiptResult([{ ...qlxSoftwareReceipt, receivedAt: new Date("2026-11-22T09:59:00Z") }], [qlxSoftware])).toBe("absent");
  });

  it("matches each of two receipts in one thread to its own run by requisition and title (Track 224)", async () => {
    const both = [qlxSoftwareReceipt, qlxRoboticsReceipt];
    expect(await receiptResult(both, [qlxSoftware, qlxRobotics], "fixture-run")).toBe("confirmed");
    expect(await receiptResult(both, [qlxSoftware, qlxRobotics], "qlx-robotics")).toBe("confirmed");
    expect(await receiptResult([qlxRoboticsReceipt], [qlxSoftware, qlxRobotics], "fixture-run")).toBe("absent");
    expect(await receiptResult([qlxSoftwareReceipt], [qlxSoftware, qlxRobotics], "qlx-robotics")).toBe("absent");
  });

  it("never confirms a receipt naming a different posting at the same company (Track 224)", async () => {
    const other: Draft = {
      ...fxvReceipt, subject: "Thank You for Your Application!",
      body: "Dear Sam, Thank you for applying to our Hardware Design Intern position, 7654321. We will review your application."
    };
    expect(await receiptResult([other], [fxvAttempt])).toBe("absent");
    const same: Draft = { ...other, body: "Dear Sam, Thank you for applying to our Software Engineer Intern position. We will review your application." };
    expect(await receiptResult([same], [{ ...fxvAttempt, title: "Software Engineer Intern - Summer 2027" }])).toBe("confirmed");
    const runOn: Draft = { ...other, body: "Thanks for applying to the team and we will be in touch about the role." };
    expect(await receiptResult([runOn], [fxvAttempt])).toBe("confirmed");
  });

  /**
   * Track 212: a receipt check ends found or not found whenever the mailbox search can be completed, and a check that
   * cannot finish names why (in-memory mailboxes; fixture: modelled).
   */
  const unrelated = (count: number, from: string): Draft[] => Array.from({ length: count }, (_, i) => ({
    fromAddress: "news@example.test", fromName: "", subject: "Weekly news", body: "Nothing here.",
    receivedAt: new Date(Date.parse(from) + i * 1_000)
  }));
  async function check(drafts: Draft[], at = now, wrap?: (session: MailSession) => MailSession) {
    const box = new FakeMailbox();
    for (const draft of drafts) box.add(draft);
    const store: ReceiptStore = { attempts: () => [attempt], record: () => undefined };
    return checkSubmissionReceipt({ runId: "fixture-run", store, connect: async () => (wrap ? wrap(box.session()) : box.session()), now: at });
  }

  it("reads past 300 newer messages: no receipt among 350 unrelated messages after the attempt is absent, not truncated", async () => {
    expect(await receiptResult(unrelated(350, "2026-11-22T10:06:00Z"), [attempt])).toBe("absent");
  });

  it("finds a receipt older than 300 newer messages", async () => {
    expect(await receiptResult([receipt, ...unrelated(350, "2026-11-22T10:06:00Z")], [attempt])).toBe("confirmed");
  });

  it("a single-run check of an attempt older than 14 days still ends found or not found", async () => {
    const later = new Date(Date.parse(attemptedAt) + 15 * 86_400_000);
    const store: ReceiptStore = { attempts: () => [attempt], record: () => undefined };
    const full = new FakeMailbox();
    full.add(receipt);
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: async () => full.session(), now: later })).toBe("confirmed");
    const empty = new FakeMailbox();
    expect(await catchUpSubmissionReceipt({ runId: "fixture-run", store, connect: async () => empty.session(), now: later })).toBe("absent");
    expect(await checkSubmissionReceipt({ runId: "fixture-run", store, connect: async () => empty.session(), now: later }))
      .toEqual({ result: "absent", detail: null });
  });

  it("5,001 messages: the newest 5,000 reaching back before the attempt end absent; otherwise truncated with the reason", async () => {
    const reaching: Draft[] = [
      { ...unrelated(1, "2026-11-22T09:58:00Z")[0]! }, { ...unrelated(1, "2026-11-22T09:59:00Z")[0]! },
      ...unrelated(4_999, "2026-11-22T10:00:01Z")
    ];
    expect(await check(reaching)).toEqual({ result: "absent", detail: null });
    const short = await check([{ ...unrelated(1, "2026-11-22T09:59:00Z")[0]! }, ...unrelated(5_000, "2026-11-22T10:00:01Z")]);
    expect(short?.result).toBe("truncated");
    expect(short?.detail).toContain("more than 5000 messages arrived since");
  });

  it("a body budget that runs out names it", async () => {
    const updates: Draft[] = Array.from({ length: 201 }, (_, i) => ({
      fromAddress: "no-reply@us.greenhouse-mail.io", fromName: "", subject: "Application update", body: "An update on your application.",
      receivedAt: new Date(Date.parse("2026-11-22T10:01:00Z") + i * 1_000)
    }));
    const result = await check(updates);
    expect(result?.result).toBe("truncated");
    expect(result?.detail).toContain("the 200-message body budget ran out with 1 message(s)");
  });

  it("a body read the mailbox reports as cut names the sender and why", async () => {
    const result = await check([receipt], now, (session) => ({
      ...session, bodyForReceipt: async () => ({ body: "", truncated: true, reason: "its text part is 262144 bytes or larger" })
    }));
    expect(result?.result).toBe("truncated");
    expect(result?.detail).toContain(
      "a message from greenhouse-mail.io received 2026-11-22T10:05:00.000Z could not be read in full (its text part is 262144 bytes or larger)");
  });
});

/** Track 212: Gmail receipt body reads over an imapflow-shaped fake (fixture: modelled; no real message captured). */
describe("Track 212: Gmail receipt body reads", () => {
  type Node = { type: string; part?: string; childNodes?: Node[] };
  function reader(content: string | null, expectedSize: number, fetched: Node = { type: "text/plain", part: "1" }): ReceiptBodyReader {
    return {
      download: async () => (content === null ? {} : { meta: { expectedSize }, content: Readable.from([Buffer.from(content)]) }),
      fetchOne: async () => ({ uid: 7, bodyStructure: fetched })
    } as unknown as ReceiptBodyReader;
  }
  const alternative: Node = { type: "multipart/alternative", childNodes: [{ type: "text/plain", part: "1" }, { type: "text/html", part: "2" }] };

  it("does not read a small text part as cut because the whole message is large", async () => {
    const text = `We have received your application. ${"Details. ".repeat(220)}`.slice(0, 2_048);
    expect(await readReceiptBody(reader(text, 300_000), 7, alternative, 65_536)).toEqual({ body: text, truncated: false });
  });

  it("reads a text part that reaches the read limit as cut, with the reason", async () => {
    const result = await readReceiptBody(reader("x".repeat(1_000), 1_000), 7, alternative, 1_000);
    expect(result.truncated).toBe(true);
    expect(result.reason).toBe("its text part is 1000 bytes or larger");
  });

  it("reads a download without content as cut", async () => {
    expect(await readReceiptBody(reader(null, 0), 7, alternative, 65_536)).toEqual({ body: "", truncated: true, reason: "the download returned no content" });
  });

  it("fetches a structure the session no longer holds", async () => {
    expect(await readReceiptBody(reader("Application received.", 500), 7, null, 65_536)).toEqual({ body: "Application received.", truncated: false });
  });

  it("converts an HTML-only part to text", async () => {
    const result = await readReceiptBody(reader("<p>We have received your application</p>", 500), 7, { type: "text/html" }, 65_536);
    expect(result.body).toContain("We have received your application");
    expect(result.truncated).toBe(false);
  });
});

describe("Gmail IDLE watcher", () => {
  it("starts at UIDNEXT, DMs a new assessment from the IDLE push once, and notes it on the job's timeline", async () => {
    const box = new FakeMailbox();
    box.add(REJECTION);
    box.add(NEWSLETTER);
    box.add({ subject: "Lunch?" });
    const session = box.session();
    const { ctx, lines, contents } = harness();
    const controller = new AbortController();
    const watch = rounds();
    const done = runMailWatch({ ...ctx, connect: async () => session, signal: controller.signal, onRound: watch.onRound });

    await watch.waitFor(1);
    expect(contents).toEqual([]);
    expect(readMailWatchState(ctx.dataDir)).toMatchObject({ uidValidity: "1", lastUid: 3 });
    expect(lines).toContain("Gmail: watching new mail from here.");

    const invite = session.deliver(HACKERRANK);
    await watch.waitFor(2);
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain("URGENT: online assessment");
    expect(contents[0]).toContain("• Deadline: Wednesday, November 25, 2026 at 11:59 PM PST, Acme Robotics — Software Engineering Intern");
    expect(contents[0]).toContain("from hackerrankforwork.com");

    session.ring();
    await watch.waitFor(3);
    expect(contents).toHaveLength(1);
    expect(box.bodyReads.get(invite.uid)).toBe(1);

    controller.abort();
    await done;
    const state = readMailWatchState(ctx.dataDir);
    expect(state.lastUid).toBe(invite.uid);
    expect(state.notified).toHaveLength(1);
    expect(statSync(mailWatchStatePath(ctx.dataDir)).mode & 0o777).toBe(0o600);
    const { events, status } = workspaceEvents(ACME_ID);
    expect(events.map((event) => event.detail)).toContain(
      "Email received: Online assessment (deadline Wednesday, November 25, 2026 at 11:59 PM PST) from hackerrankforwork.com: \"Acme Robotics coding test invitation\""
    );
    expect(status).toBe("SUBMITTED");
    expect(lines).toContain("Gmail: sent 1 update(s) in 1 message(s).");
    expectPrivate(box, lines, contents);
  });

  it("ignores unrelated mail without reading its body, and never DMs one Message-ID twice", async () => {
    const box = new FakeMailbox();
    const session = box.session();
    const { ctx, lines, contents } = harness();
    await processNewMail(session, ctx);

    const newsletter = box.add(NEWSLETTER);
    const chat = box.add({ fromAddress: "friend@example.test", subject: "Weekend plans" });
    await processNewMail(session, ctx);
    expect(contents).toEqual([]);
    expect(box.bodyReads.get(newsletter.uid) ?? 0).toBe(0);
    expect(box.bodyReads.get(chat.uid) ?? 0).toBe(0);
    expect(readMailWatchState(ctx.dataDir).lastUid).toBe(chat.uid);

    const first = box.add({ ...GLOBEX_INTERVIEW, messageId: "<SAME@example.test>" });
    await processNewMail(session, ctx);
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain(`Globex — Data Science Intern (job ${GLOBEX_ID.slice(0, 8)}, started)`);
    const again = box.add({ ...GLOBEX_INTERVIEW, messageId: " <same@example.test> " });
    const result = await processNewMail(session, ctx);
    expect(result.notified).toBe(0);
    expect(contents).toHaveLength(1);
    expect(readMailWatchState(ctx.dataDir).lastUid).toBe(again.uid);
    expect(first.uid).toBeLessThan(again.uid);
    expect(workspaceEvents(GLOBEX_ID).status).toBe("APPLYING");
    expectPrivate(box, lines, contents);
  });

  it("notes a security-code email on the timeline without a DM, never keeps the code, and still DMs a real reply beside it", async () => {
    const box = new FakeMailbox();
    const session = box.session();
    const { ctx, lines, contents } = harness();
    await processNewMail(session, ctx);

    const code = box.add({
      fromAddress: "no-reply@us.greenhouse-mail.io", subject: "Security code for your application to Globex",
      body: `Copy and paste this code into the security code field on your application: Qz8Lm3Xp ${sentinel(0)}`
    });
    const onlyCode = await processNewMail(session, ctx);
    expect(onlyCode).toMatchObject({ notified: 0, retry: false });
    expect(contents).toEqual([]);
    expect(readMailWatchState(ctx.dataDir)).toMatchObject({ lastUid: code.uid });
    expect(readMailWatchState(ctx.dataDir).notified).toHaveLength(1);
    const detail = "Email received: Verification code from us.greenhouse-mail.io: \"Security code for your application to Globex\"";
    expect(workspaceEvents(GLOBEX_ID).events.map((event) => event.detail)).toEqual([detail]);
    expect(lines).toContain("Gmail: noted 1 verification email(s) on the timeline; not sent.");

    // A second copy of the same message is neither DMed nor noted twice.
    box.add({ fromAddress: "no-reply@us.greenhouse-mail.io", subject: "Security code for your application to Globex", messageId: code.messageId, body: "Code: Qz8Lm3Xp" });
    box.add(REJECTION);
    const beside = await processNewMail(session, ctx);
    expect(beside.notified).toBe(1);
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain("Rejection");
    expect(contents[0]).not.toContain("Security code");
    expect(workspaceEvents(GLOBEX_ID).events.map((event) => event.detail)).toEqual([detail]);
    expect([...lines, ...contents, ...workspaceEvents(GLOBEX_ID).events.map((event) => event.detail ?? "")].join("\n")).not.toContain("Qz8Lm3Xp");
    expectPrivate(box, lines, contents);
  });

  it("restarts from new mail when UIDVALIDITY changes, without a flood", async () => {
    const { ctx, lines, contents } = harness();
    writeMailWatchState(ctx.dataDir, { version: 1, uidValidity: "1", lastUid: 50, notified: [], authAlertSent: false });
    const box = new FakeMailbox("2");
    box.add({ subject: "Quarterly team photo" });
    box.add(REJECTION);
    box.add({ subject: "Library book due" });
    box.add({ subject: "Gym schedule" });
    box.add({ subject: "Dinner reservation" });
    const session = box.session();
    expect(session.uidNext).toBe(6);
    await processNewMail(session, ctx);
    expect(contents).toEqual([]);
    expect(readMailWatchState(ctx.dataDir)).toMatchObject({ uidValidity: "2", lastUid: 5 });
    expect(lines).toContain("Gmail: mailbox UIDVALIDITY changed; starting from new mail.");

    box.add(HACKERRANK);
    await processNewMail(session, ctx);
    expect(contents).toHaveLength(1);
    expect(readMailWatchState(ctx.dataDir).lastUid).toBe(6);
    expectPrivate(box, lines, contents);
  });

  it("catches up on mail that arrived while disconnected", async () => {
    const box = new FakeMailbox();
    const { ctx, lines, contents } = harness();
    const controller = new AbortController();
    const watch = rounds();
    const sleeps: number[] = [];
    const sessions: Array<ReturnType<FakeMailbox["session"]>> = [];
    const connect = async () => { const session = box.session(); sessions.push(session); return session; };
    const done = runMailWatch({
      ...ctx, connect, signal: controller.signal, onRound: watch.onRound, now: () => 0,
      sleep: async (ms) => { sleeps.push(ms); }
    });
    await watch.waitFor(1);
    box.add(REJECTION);
    sessions[0]!.drop();
    await watch.waitFor(2);
    expect(sessions).toHaveLength(2);
    expect(sleeps).toEqual([5_000]);
    expect(lines).toContain("Gmail: connection closed; reconnecting in 5 s.");
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain("Rejection");
    expect(contents[0]).toContain("\"Your application to Acme Robotics\" from us.greenhouse-mail.io");
    controller.abort();
    await done;
    expect(workspaceEvents(ACME_ID).events.map((event) => event.detail)).toContain(
      "Email received: Rejection from us.greenhouse-mail.io: \"Your application to Acme Robotics\""
    );
    expect(workspaceEvents(ACME_ID).status).toBe("SUBMITTED");
    expectPrivate(box, lines, contents);
  });

  it("DMs once when the sign-in stops working, waits 30 minutes, and resets after a good sign-in", async () => {
    const box = new FakeMailbox();
    const { ctx, lines, contents } = harness();
    const controller = new AbortController();
    const watch = rounds();
    const sleeps: number[] = [];
    let attempts = 0;
    const connect = async () => {
      attempts += 1;
      if (attempts <= 2) throw new MailAuthFailed();
      return box.session();
    };
    const done = runMailWatch({ ...ctx, connect, signal: controller.signal, onRound: watch.onRound, sleep: async (ms) => { sleeps.push(ms); } });
    await watch.waitFor(1);
    expect(sleeps).toEqual([1_800_000, 1_800_000]);
    expect(contents).toEqual(["Internship agent: Gmail access stopped working; check the app password (INTERNSHIP_AGENT_GMAIL_APP_PASSWORD)."]);
    expect(lines.filter((line) => line === "Gmail: auth failed; retrying in 30 min.")).toHaveLength(2);
    expect(readMailWatchState(ctx.dataDir).authAlertSent).toBe(false);
    controller.abort();
    await done;
    expectPrivate(box, lines, contents);
  });

  it("keeps a failed DM for the next round without advancing", async () => {
    const box = new FakeMailbox();
    const session = box.session();
    const { ctx, lines, contents, state } = harness({ failing: true });
    await processNewMail(session, ctx);
    const before = readMailWatchState(ctx.dataDir);
    box.add(GLOBEX_INTERVIEW);
    const failed = await processNewMail(session, ctx);
    expect(failed.retry).toBe(true);
    expect(lines).toContain("Gmail: Discord notify failed: 500");
    expect(readMailWatchState(ctx.dataDir)).toEqual(before);

    state.failing = false;
    const delivered = await processNewMail(session, ctx);
    expect(delivered).toMatchObject({ notified: 1, retry: false });
    expect(contents).toHaveLength(1);
    expect(readMailWatchState(ctx.dataDir).lastUid).toBe(1);
    expectPrivate(box, lines, contents);
  });

  it("with --since on the first run, scans only the window", async () => {
    const box = new FakeMailbox();
    const now = Date.now();
    const since = new Date(now - 3 * 86_400_000);
    box.add({ ...REJECTION, subject: "Old: your application to Acme Robotics", receivedAt: new Date(now - 6 * 86_400_000) });
    box.add({ ...REJECTION, subject: "Slack: your application to Acme Robotics", receivedAt: new Date(since.getTime() - 2 * 3_600_000) });
    box.add({ ...REJECTION, subject: "New: your application to Acme Robotics", receivedAt: new Date(now - 86_400_000) });
    const session = box.session();
    const { ctx, lines, contents } = harness();
    await processNewMail(session, ctx, { since });
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain("New: your application to Acme Robotics");
    expect(contents[0]).not.toContain("Slack:");
    expect(contents[0]).not.toContain("Old:");
    expect(box.bodyReads.get(1) ?? 0).toBe(0);
    expect(box.bodyReads.get(2) ?? 0).toBe(0);
    expect(readMailWatchState(ctx.dataDir)).toMatchObject({ uidValidity: "1", lastUid: 3 });
    expectPrivate(box, lines, contents);
  });

  it("strips the token and app password from DMs", async () => {
    const box = new FakeMailbox();
    const session = box.session();
    const { ctx, lines, contents } = harness();
    await processNewMail(session, ctx);
    box.add({ ...GLOBEX_INTERVIEW, subject: `Interview invitation ${APP_PASSWORD} ${TOKEN}` });
    await processNewMail(session, ctx);
    expect(contents).toHaveLength(1);
    expect(contents[0]).toContain("Interview invitation [redacted] [redacted]");
    expect(contents.join("\n")).not.toContain(APP_PASSWORD);
    expect(contents.join("\n")).not.toContain(TOKEN);
    expect(lines.join("\n")).not.toContain("Interview invitation");
  });

  it("backs off on connection errors: 5 s, then 10 s", async () => {
    const { ctx, lines, contents } = harness();
    const controller = new AbortController();
    const sleeps: number[] = [];
    const connect = async (): Promise<MailSession> => { throw new MailboxUnavailable("the mailbox could not be reached"); };
    await runMailWatch({
      ...ctx, connect, signal: controller.signal,
      sleep: async (ms) => { sleeps.push(ms); if (sleeps.length === 2) controller.abort(); }
    });
    expect(sleeps).toEqual([5_000, 10_000]);
    expect(lines).toContain("Gmail: could not connect (the mailbox could not be reached); reconnecting in 5 s.");
    expect(lines).toContain("Gmail: could not connect (the mailbox could not be reached); reconnecting in 10 s.");
    expect(contents).toEqual([]);
  });

  it("adds a scan's notified keys without touching the watcher's position", () => {
    const { ctx } = harness();
    writeMailWatchState(ctx.dataDir, { version: 1, uidValidity: "42", lastUid: 17, notified: ["k1"], authAlertSent: true });
    addNotifiedKeys(ctx.dataDir, ["k2", "k1"]);
    expect(readMailWatchState(ctx.dataDir)).toEqual({ version: 1, uidValidity: "42", lastUid: 17, notified: ["k2", "k1"], authAlertSent: true });
    writeFileSync(mailWatchStatePath(ctx.dataDir), "not json");
    expect(readMailWatchState(ctx.dataDir)).toEqual({ version: 1, uidValidity: null, lastUid: 0, notified: [], authAlertSent: false });
  });
});
