import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDatabase, getBrowserSession, listApplicationEvents, logApplicationEvent, persistNormalizedPosting } from "@internship-agent/db";
import type { CandidateSurface, ScreenFrame, SurfaceInput } from "@internship-agent/browser";
import {
  closeSignInSession,
  currentSignInSession,
  readPipelineLock,
  REFUSED_NO_FRAME,
  REFUSED_NO_PRESS,
  relaySignInInput,
  resetSignInSessionForTests,
  SIGNED_IN_REQUEUE_PREFIX,
  signInChoicesReason,
  signInObservation,
  SignInSessionRefused,
  signInSessionFrame,
  startSignInSession,
  waitForSignInSession,
  type SignInObservation,
  type SignInSessionOptions,
  type SignInWindow
} from "@internship-agent/agent";

/**
 * Track 155: the dashboard's Sign-ins tab session against disposable SQLite
 * and data directories, with a stub window and surface (no browser, no
 * network). The session waits for the pipeline lock, streams the window's
 * page, relays only the candidate's input, ends by itself once the host shows
 * an application form, records `signin:{host}` by the last decisive read, and
 * requeues the host's held jobs after a confirmed sign-in. Nothing the
 * candidate typed is stored anywhere.
 */

const HOST = "careers.fixturesoft.example";
const SITE = `signin:${HOST}`;
const STOP_URL = `https://${HOST}/careers/apply?pid=0000000000001`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const temporaryDirectories: string[] = [];

beforeEach(() => resetSignInSessionForTests());

afterEach(async () => {
  const open = currentSignInSession();
  if (open && open.phase !== "finished") {
    closeSignInSession(open.id);
    await waitForSignInSession(open.id);
  }
  resetSignInSessionForTests();
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function disposableDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function workspace(): { database: DatabaseSync; dataDir: string } {
  return {
    database: createDatabase(join(disposableDirectory("internship-agent-sign-in-db-"), "test.sqlite")),
    dataDir: disposableDirectory("internship-agent-sign-in-data-")
  };
}

/** A ready "Fixture Soft" job held by a sign-in-choices stop at the host. */
function heldJob(database: DatabaseSync, index = 1): string {
  const title = "Software Engineering Intern";
  const sourceUrl = `https://${HOST}/careers/job/${index}`;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: "Fixture Soft", title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
    sourceUrl, externalApplicationUrl: null, companyCareersUrl: null,
    contentHash: `hash-${sourceUrl}`, normalizedText: `${title}\nFixture posting for the sign-in session.`,
    locations: [], compensation: null, requirements: [], technologies: [],
    constraints: { graduation: null, authorization: null, sponsorship: null, availability: null }
  });
  database.prepare("UPDATE jobs SET status = 'READY_FOR_REVIEW' WHERE id = ?").run(jobId);
  logApplicationEvent(database, {
    jobId, fromStatus: "READY_FOR_REVIEW", toStatus: "READY_FOR_REVIEW",
    detail: "Automatic browser run needs you: " + signInChoicesReason(STOP_URL, ["Sign in using Microsoft", "Sign in using Google"])
  });
  return jobId;
}

type StubSurface = CandidateSurface & { dispatched: SurfaceInput[]; starts: number; stops: number; closed: boolean; emit(width?: number, height?: number): void };

function stubSurface(): StubSurface {
  let onFrame: ((frame: ScreenFrame) => void) | null = null;
  const surface: StubSurface = {
    dispatched: [], starts: 0, stops: 0, closed: false,
    emit: (width = 1000, height = 800) => onFrame?.({ jpeg: JPEG, width, height }),
    startFrames: async (handler) => {
      surface.starts += 1;
      onFrame = handler;
    },
    stopFrames: async () => {
      surface.stops += 1;
      onFrame = null;
    },
    dispatch: async (input) => {
      surface.dispatched.push(input);
    },
    challengeRegions: async () => [],
    close: async () => {
      surface.closed = true;
    }
  };
  return surface;
}

type StubWindow = SignInWindow & {
  opened: Array<{ url: string; host: string; dataDir: string }>;
  queue: SignInObservation[];
  idle: SignInObservation;
  surfaces: StubSurface[];
  shown: number;
  closed: boolean;
};

/** A window whose reads come from `queue`, then repeat `idle`; it shows `surfaces[shown]`. */
function stubWindow(idle: SignInObservation, queue: SignInObservation[] = []): StubWindow {
  const window: StubWindow = {
    opened: [], queue: [...queue], idle, surfaces: [stubSurface()], shown: 0, closed: false,
    surface: async () => window.surfaces[window.shown]!,
    observe: async () => (window.queue.length ? window.queue.shift()! : window.idle),
    isClosed: () => window.closed,
    close: async () => {
      window.closed = true;
    }
  };
  return window;
}

function options(database: DatabaseSync, dataDir: string, window: StubWindow, timing: SignInSessionOptions["timing"] = {}): SignInSessionOptions {
  return {
    database, dataDir, env: { HEADLESS: "1" },
    openWindow: async (url, host, directory) => {
      window.opened.push({ url, host, dataDir: directory });
      return window;
    },
    timing: { pollMs: 5, lockPollMs: 5, formReads: 2, ...timing }
  };
}

async function until<T>(read: () => T | null | undefined | false, label: string, ms = 10_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const requeues = (database: DatabaseSync, jobId: string) =>
  listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(SIGNED_IN_REQUEUE_PREFIX));

function filesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : entry.isFile() ? [path] : [];
  });
}

describe("sign-in observation (Track 155)", () => {
  const page = (overrides: Partial<{ readyState: string; bodyText: string; fieldCount: number; passwordCount: number }>) => ({
    readyState: "complete", bodyText: "", fieldCount: 0, passwordCount: 0, ...overrides
  });

  it("reads the choices, the form, another page, and nothing decisive", () => {
    expect(signInObservation(page({ bodyText: "Select a method below to Sign in.\nSign in using Microsoft\nSign in using Google", fieldCount: 1 }))).toBe("choices");
    expect(signInObservation(page({ readyState: "loading", fieldCount: 3 }))).toBeNull();
    expect(signInObservation(page({ fieldCount: 2 }))).toBe("form");
    expect(signInObservation(page({ bodyText: "Your profile. Continue your application for the Software Engineering Intern role." }))).toBe("other");
    expect(signInObservation(page({ bodyText: "Loading…" }))).toBeNull();
  });

  it("never reads a page with a visible password field as the application form", () => {
    expect(signInObservation(page({ fieldCount: 1, passwordCount: 1, bodyText: "Create an account. Email. Password. Create account and continue." }))).toBeNull();
    expect(signInObservation(page({ fieldCount: 0, passwordCount: 1, bodyText: "Sign in to your account with your email and password." }))).toBeNull();
  });
});

describe("sign-in session (Track 155)", () => {
  it("refuses with no hold at the host, a second session, and a service with no display", async () => {
    const { database, dataDir } = workspace();
    expect(() => startSignInSession(HOST, options(database, dataDir, stubWindow("choices")))).toThrow(SignInSessionRefused);
    expect(() => startSignInSession(HOST, options(database, dataDir, stubWindow("choices")))).toThrow(`No application is held by a sign-in at ${HOST} any more.`);
    heldJob(database);
    if (process.platform === "linux") {
      expect(() => startSignInSession(HOST, { database, dataDir, env: {} }))
        .toThrow("The dashboard service has no display for the agent's browser.");
    }
    const window = stubWindow("choices");
    const first = startSignInSession(HOST, options(database, dataDir, window));
    expect(first).toMatchObject({ host: HOST, jobs: 1, companies: ["Fixture Soft"] });
    expect(() => startSignInSession(HOST, options(database, dataDir, stubWindow("choices")))).toThrow("A sign-in session is already open; finish or close it first.");
    await until(() => currentSignInSession()?.phase === "open", "the open session");
    expect(window.opened).toEqual([{ url: STOP_URL, host: HOST, dataDir }]);
    expect(closeSignInSession(first.id)).toBe(true);
    await waitForSignInSession(first.id);
    database.close();
  });

  it("waits for the pipeline lock; Cancel there opens and records nothing", async () => {
    const { database, dataDir } = workspace();
    const jobId = heldJob(database);
    writeFileSync(join(dataDir, "pipeline.lock"), JSON.stringify({ pid: process.ppid, startedAt: new Date().toISOString() }));
    const events = listApplicationEvents(database, jobId).length;
    const window = stubWindow("form");
    const first = startSignInSession(HOST, options(database, dataDir, window));
    expect(first.phase).toBe("waiting-for-lock");
    expect(first.message).toBe("A pipeline pass is using the agent's browser; the sign-in opens when it finishes.");
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(currentSignInSession()?.phase).toBe("waiting-for-lock");
    expect(closeSignInSession(first.id)).toBe(true);
    const ended = await waitForSignInSession(first.id);
    expect(ended.outcome).toEqual({ result: "cancelled", text: "Cancelled before the browser opened; nothing changed." });
    expect(window.opened).toEqual([]);
    expect(getBrowserSession(database, SITE)).toBeNull();
    expect(listApplicationEvents(database, jobId)).toHaveLength(events);
    expect(readPipelineLock(dataDir)?.pid).toBe(process.ppid);
    database.close();
  });

  it("relays only the candidate's input, ends by itself on the form, records the sign-in, requeues the held job, and releases the lock", async () => {
    const { database, dataDir } = workspace();
    const jobId = heldJob(database);
    const window = stubWindow("choices");
    const session = startSignInSession(HOST, options(database, dataDir, window));
    await until(() => currentSignInSession()?.phase === "open", "the open session");
    expect(readPipelineLock(dataDir)?.pid).toBe(process.pid);
    expect(getBrowserSession(database, SITE)).toMatchObject({ status: "unknown" });
    expect(currentSignInSession()?.message).toContain("Only your clicks and keys reach the page");

    await until(() => window.surfaces[0]!.starts > 0, "the frames");
    expect(await relaySignInInput(session.id, [{ type: "pointer", action: "down", x: 0.5, y: 0.25 }]))
      .toEqual({ accepted: 0, refused: [{ index: 0, reason: REFUSED_NO_FRAME }] });
    window.surfaces[0]!.emit();
    const frame = await signInSessionFrame(session.id, 0, 500);
    expect(frame).toMatchObject({ seq: 1, width: 1000, height: 800 });
    expect(await relaySignInInput(session.id, [
      { type: "pointer", action: "up", x: 0.5, y: 0.25 },
      { type: "pointer", action: "down", x: 0.5, y: 0.25 },
      { type: "pointer", action: "up", x: 0.9, y: 0.95 },
      { type: "key", action: "down", key: "Enter" },
      { type: "key", action: "up", key: "Enter" },
      { type: "text", text: "candidate@example.test" }
    ])).toEqual({ accepted: 5, refused: [{ index: 0, reason: REFUSED_NO_PRESS }] });
    expect(window.surfaces[0]!.dispatched).toEqual([
      { kind: "mouse", type: "mousePressed", x: 500, y: 200, buttons: 1 },
      { kind: "mouse", type: "mouseReleased", x: 900, y: 760, buttons: 0 },
      { kind: "key", type: "keyDown", key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
      { kind: "key", type: "keyUp", key: "Enter", code: "Enter", keyCode: 13 },
      { kind: "text", text: "candidate@example.test" }
    ]);
    expect(currentSignInSession()?.observed).toBe("choices");
    expect(requeues(database, jobId)).toEqual([]);

    // The candidate signed in: one unreadable read, then the form twice in a row.
    window.queue.push(null, "form", "form");
    window.idle = "choices";
    const ended = await waitForSignInSession(session.id);
    expect(ended.outcome).toEqual({ result: "connected", text: `Signed in at ${HOST}. 1 held application(s) start again on the next pass.` });
    expect(getBrowserSession(database, SITE)).toMatchObject({
      status: "connected",
      detail: `Signed in at ${HOST} in the agent's browser: the page showed an application form. The session is saved in this profile's browser data.`
    });
    expect(requeues(database, jobId)).toHaveLength(1);
    expect(readPipelineLock(dataDir)).toBeNull();
    expect(window.closed).toBe(true);
    expect(window.surfaces[0]!.closed).toBe(true);
    expect(await relaySignInInput(session.id, [{ type: "text", text: "late" }])).toBeNull();
    expect(await signInSessionFrame(session.id, 0, 10)).toBeNull();
    database.close();
  });

  it("records Done by the last decisive read: the choices sign out, another page connects, nothing read is unknown", async () => {
    for (const [idle, status, requeued] of [["choices", "signed_out", 0], ["other", "connected", 1], [null, "unknown", 0]] as const) {
      resetSignInSessionForTests();
      const { database, dataDir } = workspace();
      const jobId = heldJob(database);
      const window = stubWindow(idle);
      const session = startSignInSession(HOST, options(database, dataDir, window));
      await until(() => currentSignInSession()?.phase === "open", "the open session");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(closeSignInSession(session.id)).toBe(true);
      const ended = await waitForSignInSession(session.id);
      expect(getBrowserSession(database, SITE)?.status).toBe(status);
      expect(requeues(database, jobId)).toHaveLength(requeued);
      expect(ended.outcome?.result).toBe(status === "signed_out" ? "signed-out" : status);
      if (idle === "other") expect(getBrowserSession(database, SITE)?.detail).toContain("no longer showed only sign-in choices (no form field was seen)");
      expect(readPipelineLock(dataDir)).toBeNull();
      expect(window.closed).toBe(true);
      database.close();
    }
  });

  it("ends by itself after the idle time without input", async () => {
    const { database, dataDir } = workspace();
    heldJob(database);
    const window = stubWindow("choices");
    const session = startSignInSession(HOST, options(database, dataDir, window, { idleMs: 60 }));
    const ended = await waitForSignInSession(session.id);
    expect(ended.outcome?.result).toBe("signed-out");
    expect(getBrowserSession(database, SITE)?.status).toBe("signed_out");
    expect(window.closed).toBe(true);
    database.close();
  });

  it("restarts the frames on a switched page (a sign-in popup) and sends later input there", async () => {
    const { database, dataDir } = workspace();
    heldJob(database);
    const window = stubWindow("choices");
    const session = startSignInSession(HOST, options(database, dataDir, window));
    await until(() => window.surfaces[0]!.starts > 0, "the frames");
    window.surfaces[0]!.emit();
    await signInSessionFrame(session.id, 0, 500);
    const popup = stubSurface();
    window.surfaces.push(popup);
    window.shown = 1;
    await until(() => popup.starts > 0, "the popup's frames");
    expect(window.surfaces[0]!.stops).toBeGreaterThan(0);
    expect(await relaySignInInput(session.id, [{ type: "text", text: "a" }])).toEqual({ accepted: 0, refused: [{ index: 0, reason: REFUSED_NO_FRAME }] });
    popup.emit(800, 600);
    expect(await signInSessionFrame(session.id, 1, 500)).toMatchObject({ seq: 2, width: 800, height: 600 });
    expect(await relaySignInInput(session.id, [{ type: "pointer", action: "down", x: 0.5, y: 0.5 }, { type: "pointer", action: "up", x: 0.5, y: 0.5 }]))
      .toEqual({ accepted: 2, refused: [] });
    expect(popup.dispatched).toEqual([
      { kind: "mouse", type: "mousePressed", x: 400, y: 300, buttons: 1 },
      { kind: "mouse", type: "mouseReleased", x: 400, y: 300, buttons: 0 }
    ]);
    expect(window.surfaces[0]!.dispatched).toEqual([]);
    closeSignInSession(session.id);
    await waitForSignInSession(session.id);
    database.close();
  });

  it("stores nothing the candidate typed: no event, no session detail, no view, no file", async () => {
    const { database, dataDir } = workspace();
    const jobId = heldJob(database);
    const window = stubWindow("choices");
    const session = startSignInSession(HOST, options(database, dataDir, window));
    await until(() => window.surfaces[0]!.starts > 0, "the frames");
    window.surfaces[0]!.emit();
    await signInSessionFrame(session.id, 0, 500);
    const SECRET = "fixture-secret-7";
    expect(await relaySignInInput(session.id, [{ type: "text", text: SECRET }])).toEqual({ accepted: 1, refused: [] });
    expect(JSON.stringify(currentSignInSession())).not.toContain(SECRET);
    window.idle = "form";
    const ended = await waitForSignInSession(session.id);
    expect(ended.outcome?.result).toBe("connected");
    expect(JSON.stringify(ended)).not.toContain(SECRET);
    expect(listApplicationEvents(database, jobId).some((event) => event.detail?.includes(SECRET))).toBe(false);
    const sessions = database.prepare("SELECT site, detail FROM browser_sessions").all() as Array<{ site: string; detail: string }>;
    expect(sessions.some((row) => row.detail.includes(SECRET))).toBe(false);
    const rows = database.prepare("SELECT detail FROM application_events").all() as Array<{ detail: string | null }>;
    expect(rows.some((row) => row.detail?.includes(SECRET))).toBe(false);
    for (const file of filesUnder(dataDir)) expect(readFileSync(file).includes(SECRET)).toBe(false);
    database.close();
  });
});
