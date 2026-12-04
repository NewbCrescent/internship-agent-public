import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { chromium, type BrowserContext, type Page } from "playwright-core";
import { z } from "zod";

import { saveBrowserSession } from "@internship-agent/db";
import { createCandidateSurface, shouldRunHeadless, signInChoicesNotice, type CandidateSurface, type ScreenFrame } from "@internship-agent/browser";
import { CAPTCHA_KEYS, scaleCaptchaPoint, signInSiteKey, type BrowserSessionStatus, type CaptchaInput, type SignInPhase } from "@internship-agent/domain";

import { refreshApplicationHolds } from "./application-holds";
import { REFUSED_NO_FRAME, REFUSED_NO_PRESS, REFUSED_PAGE_ERROR, REFUSED_TOO_MANY, type CaptchaFrame, type CaptchaInputResult } from "./captcha-handoff";
import { acquirePipelineLock } from "./pipeline-lock";
import { listSignInHolds, requeueSignInHolds } from "./sign-in-holds";
import { browserProfileBusy } from "./workday-session-service";

/**
 * Track 155: a candidate sign-in session started from the dashboard's
 * Sign-ins tab, for a host whose apply page offered only sign-in choices. One
 * session at a time per process. It waits for the agent's browser (the
 * pipeline lock), opens the agent's persistent profile at that host's stop
 * page, and streams the newest open page to the tab (a sign-in popup while it
 * is open). Only the candidate's own clicks, scrolls, keys, and text reach the
 * page; the agent never signs in, types, or reads a credential, and nothing
 * about the input or the page is logged or stored. The session ends by itself
 * once the host shows an application form on two reads in a row, when the
 * candidate presses Done, after 10 minutes without input, or after 30
 * minutes; the last decisive read records `signin:{host}` in
 * browser_sessions, and a confirmed sign-in requeues the host's held jobs.
 * The browser profile keeps the session; no trace is recorded.
 */

/** What a read of the host's page saw: an application form, another page, the sign-in choices, or nothing decisive. */
export type SignInObservation = "form" | "other" | "choices" | null;

/**
 * Reads one page of the host (pure). Sign-in choices win; an unfinished page or any visible password field (a sign-in or
 * create-account form on the apply host) is never the application form; any other visible field is; enough text
 * without a field means the page no longer shows only the choices.
 */
export function signInObservation(page: { readyState: string; bodyText: string; fieldCount: number; passwordCount: number }): SignInObservation {
  if (signInChoicesNotice(page.bodyText)) return "choices";
  if (page.readyState !== "complete") return null;
  if (page.passwordCount > 0) return null;
  if (page.fieldCount > 0) return "form";
  if (page.bodyText.replace(/\s+/g, " ").trim().length >= 40) return "other";
  return null;
}

export type SignInWindow = {
  /** The streamed page's surface: the newest open page's, recreated when that page changes. */
  surface(): Promise<CandidateSurface>;
  observe(): Promise<SignInObservation>;
  isClosed(): boolean;
  close(): Promise<void>;
};
export type SignInWindowFactory = (url: string, host: string, dataDir: string) => Promise<SignInWindow>;

const pageReadSchema = z.object({
  readyState: z.string().max(40),
  bodyText: z.string().max(20_000),
  fieldCount: z.number().int().min(0),
  passwordCount: z.number().int().min(0)
});

// A string, so no bundler helper ends up inside the page. It reads text and counts only: never input values or cookies.
const PAGE_READ = `(() => {
  const visible = (element) => {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const skipped = new Set(["hidden", "submit", "button", "image", "reset", "search", "password"]);
  let fieldCount = 0;
  let passwordCount = 0;
  for (const input of Array.from(document.querySelectorAll("input"))) {
    if (!visible(input)) continue;
    const type = String(input.type || "text").toLowerCase();
    if (type === "password") passwordCount += 1;
    else if (!skipped.has(type)) fieldCount += 1;
  }
  for (const element of Array.from(document.querySelectorAll("select, textarea"))) if (visible(element)) fieldCount += 1;
  return { readyState: String(document.readyState), bodyText: String(document.body ? document.body.innerText : "").slice(0, 20000), fieldCount, passwordCount };
})()`;

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Opens the agent's persistent browser profile (the same profile and launch posture as runs, with no trace) at the
 * stop page. `hooks` are for the browser fixture only (extra launch arguments, request routing before the first page).
 */
export async function openSignInWindow(
  url: string, host: string, dataDir: string, hooks: { args?: string[]; prepare?(context: BrowserContext): Promise<void> } = {}
): Promise<SignInWindow> {
  const profile = join(dataDir, "browser-profile");
  mkdirSync(profile, { recursive: true });
  const context = await chromium.launchPersistentContext(profile, {
    headless: shouldRunHeadless(),
    args: ["--no-sandbox", "--disable-dev-shm-usage", ...(hooks.args ?? [])]
  });
  let contextClosed = false;
  context.on("close", () => {
    contextClosed = true;
  });
  try {
    await hooks.prepare?.(context);
    const first = context.pages()[0] ?? await context.newPage();
    await first.goto(url);
  } catch (error) {
    await context.close().catch(() => undefined);
    throw error;
  }
  const openPages = (): Page[] => (contextClosed ? [] : context.pages().filter((page) => !page.isClosed()));
  let cached: { page: Page; surface: CandidateSurface } | null = null;
  const wanted = host.toLowerCase();
  return {
    surface: async () => {
      const shown = openPages().at(-1);
      if (!shown) throw new Error("The sign-in window has no open page.");
      if (cached && cached.page === shown) return cached.surface;
      if (cached) await cached.surface.close().catch(() => undefined);
      cached = null;
      await shown.bringToFront().catch(() => undefined);
      const surface = await createCandidateSurface(shown);
      cached = { page: shown, surface };
      return surface;
    },
    observe: async () => {
      const page = openPages().reverse().find((entry) => hostnameOf(entry.url()) === wanted);
      if (!page) return null;
      const raw: unknown = await page.evaluate(PAGE_READ).catch(() => null);
      const read = pageReadSchema.safeParse(raw);
      return read.success ? signInObservation(read.data) : null;
    },
    isClosed: () => openPages().length === 0,
    close: async () => {
      if (cached) await cached.surface.close().catch(() => undefined);
      cached = null;
      await context.close().catch(() => undefined);
    }
  };
}

export class SignInSessionRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignInSessionRefused";
  }
}

export type SignInSessionOutcome = {
  result: "connected" | "signed-out" | "unknown" | "cancelled" | "refused" | "failed";
  text: string;
};

/** What the tab shows: no frames, cookies, page text, or input. */
export type SignInSessionView = {
  id: string;
  host: string;
  jobs: number;
  companies: string[];
  phase: SignInPhase;
  message: string;
  observed: SignInObservation;
  idleDeadline: string | null;
  startedAt: string;
  finishedAt: string | null;
  outcome: SignInSessionOutcome | null;
  frameSeq: number;
};

export type SignInSessionOptions = {
  database: DatabaseSync;
  dataDir: string;
  openWindow?: SignInWindowFactory;
  env?: Record<string, string | undefined>;
  timing?: { pollMs?: number; idleMs?: number; maxMs?: number; formReads?: number; lockWaitMs?: number; lockPollMs?: number; maxInputsPerSecond?: number };
};

type Timing = Required<NonNullable<SignInSessionOptions["timing"]>>;

type SessionState = {
  id: string;
  host: string;
  jobs: number;
  companies: string[];
  phase: SignInPhase;
  observed: SignInObservation;
  closed: boolean;
  ending: boolean;
  lastInputAt: number;
  timing: Timing;
  surface: CandidateSurface | null;
  latest: CaptchaFrame | null;
  seq: number;
  waiters: Array<() => void>;
  pressed: boolean;
  recent: number[];
  chain: Promise<unknown>;
  wake: (() => void) | null;
  startedAt: string;
  finishedAt: string | null;
  outcome: SignInSessionOutcome | null;
  done: Promise<SignInSessionView>;
};

type Registry = { current: SessionState | null };
const REGISTRY_KEY = Symbol.for("internship-agent.sign-in-session.v1");

/** Shared by the dashboard's server actions and route handlers, which run in one Node process. */
function registry(): Registry {
  const shared = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Registry };
  shared[REGISTRY_KEY] ??= { current: null };
  return shared[REGISTRY_KEY];
}

const WAITING_MESSAGE = "A pipeline pass is using the agent's browser; the sign-in opens when it finishes.";
const OPEN_MESSAGE = "Sign in below with your own account. Only your clicks and keys reach the page; the agent never sees or stores your password. The session ends by itself once the page shows the application form, or press Done.";
const NO_DISPLAY = "The dashboard service has no display for the agent's browser. Reinstall it with pnpm dashboard:schedule install --origin <tailnet host> (it then runs on an Xvfb virtual screen) and restart it.";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function view(state: SessionState): SignInSessionView {
  const open = state.phase === "open";
  return {
    id: state.id, host: state.host, jobs: state.jobs, companies: [...state.companies], phase: state.phase,
    message: state.phase === "waiting-for-lock" ? WAITING_MESSAGE : open ? OPEN_MESSAGE : state.outcome?.text ?? "The session ended.",
    observed: state.observed,
    idleDeadline: open ? new Date(state.lastInputAt + state.timing.idleMs).toISOString() : null,
    startedAt: state.startedAt, finishedAt: state.finishedAt, outcome: state.outcome,
    frameSeq: open ? state.latest?.seq ?? 0 : 0
  };
}

function notify(state: SessionState): void {
  const current = state.waiters;
  state.waiters = [];
  for (const resolve of current) resolve();
}

function finish(state: SessionState, outcome: SignInSessionOutcome): void {
  if (state.phase === "finished") return;
  state.outcome = outcome;
  state.finishedAt = new Date().toISOString();
  state.phase = "finished";
  state.surface = null;
  state.latest = null;
  notify(state);
}

/** A sleep the candidate's Done or Cancel cuts short. */
function sleepFor(state: SessionState, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { state.wake = null; resolve(); }, ms);
    state.wake = () => { clearTimeout(timer); state.wake = null; resolve(); };
  });
}

/**
 * Starts a sign-in session for a host held by a sign-in-choices stop and returns its first view; the session then runs
 * in the background. Throws SignInSessionRefused when one is already open, no application is held by a sign-in at the
 * host, or the service has no display for the browser.
 */
export function startSignInSession(host: string, options: SignInSessionOptions): SignInSessionView {
  const shared = registry();
  if (shared.current && shared.current.phase !== "finished") {
    throw new SignInSessionRefused("A sign-in session is already open; finish or close it first.");
  }
  const wanted = host.toLowerCase();
  const hold = listSignInHolds(options.database).find((entry) => entry.host === wanted);
  if (!hold) throw new SignInSessionRefused(`No application is held by a sign-in at ${wanted} any more.`);
  const env = options.env ?? process.env;
  if (!options.openWindow && process.platform === "linux" && env.HEADLESS !== "1" && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
    throw new SignInSessionRefused(NO_DISPLAY);
  }
  const timing: Timing = {
    pollMs: options.timing?.pollMs ?? 1_000,
    idleMs: options.timing?.idleMs ?? 600_000,
    maxMs: options.timing?.maxMs ?? 1_800_000,
    formReads: Math.max(1, options.timing?.formReads ?? 2),
    lockWaitMs: options.timing?.lockWaitMs ?? 1_800_000,
    lockPollMs: options.timing?.lockPollMs ?? 3_000,
    maxInputsPerSecond: options.timing?.maxInputsPerSecond ?? 120
  };
  const state: SessionState = {
    id: randomUUID(), host: wanted, jobs: hold.jobs.length, companies: [...new Set(hold.jobs.map((job) => job.company))].slice(0, 5),
    phase: "waiting-for-lock", observed: null, closed: false, ending: false, lastInputAt: Date.now(), timing,
    surface: null, latest: null, seq: 0, waiters: [], pressed: false, recent: [], chain: Promise.resolve(), wake: null,
    startedAt: new Date().toISOString(), finishedAt: null, outcome: null,
    done: Promise.resolve(null as unknown as SignInSessionView)
  };
  shared.current = state;
  state.done = drive(state, options)
    .catch((error: unknown) => {
      finish(state, { result: "failed", text: `The sign-in session failed: ${messageOf(error).split("\n")[0]!.slice(0, 300)}` });
    })
    .then(() => view(state));
  return view(state);
}

function record(database: DatabaseSync, host: string, status: BrowserSessionStatus, detail: string): void {
  saveBrowserSession(database, { site: signInSiteKey(host), status, detail: detail.slice(0, 500), checkedAt: new Date().toISOString() });
}

async function drive(state: SessionState, options: SignInSessionOptions): Promise<void> {
  const { database, dataDir } = options;
  const { timing, host } = state;

  // One browser at a time: wait for a pipeline pass (or another sign-in window) to finish, then hold the lock like a pass.
  let release: (() => void) | null = null;
  const lockDeadline = Date.now() + timing.lockWaitMs;
  while (!release) {
    if (state.closed) {
      finish(state, { result: "cancelled", text: "Cancelled before the browser opened; nothing changed." });
      return;
    }
    if (!browserProfileBusy(dataDir)) {
      try {
        release = acquirePipelineLock(dataDir);
        break;
      } catch {
        // Taken in between: keep waiting.
      }
    }
    if (Date.now() >= lockDeadline) {
      finish(state, { result: "refused", text: "A pipeline pass kept the agent's browser busy for 30 minutes; try again later." });
      return;
    }
    await sleepFor(state, timing.lockPollMs);
  }

  let window: SignInWindow | null = null;
  try {
    const hold = listSignInHolds(database).find((entry) => entry.host === host);
    if (!hold) {
      finish(state, { result: "refused", text: `No application is held by a sign-in at ${host} any more.` });
      return;
    }
    state.jobs = hold.jobs.length;
    if (state.closed) {
      finish(state, { result: "cancelled", text: "Cancelled before the browser opened; nothing changed." });
      return;
    }
    record(database, host, "unknown", `A sign-in session for ${host} is open on the dashboard's Sign-ins page. Sign in there yourself; the agent never sees or stores your password.`);
    try {
      window = await (options.openWindow ?? openSignInWindow)(hold.url, host, dataDir);
    } catch (error) {
      const text = `The sign-in window could not open: ${messageOf(error).split("\n")[0]!.slice(0, 300)}`;
      record(database, host, "unknown", text);
      finish(state, { result: "failed", text });
      return;
    }

    state.phase = "open";
    state.lastInputAt = Date.now();
    const openedAt = Date.now();
    let last: SignInObservation = null;
    let formReads = 0;
    for (;;) {
      if (state.closed || window.isClosed()) break;
      const now = Date.now();
      if (now >= state.lastInputAt + timing.idleMs || now >= openedAt + timing.maxMs) break;
      await refreshSurface(state, window);
      const seen = await window.observe().catch(() => null);
      if (seen !== null) {
        last = seen;
        state.observed = seen;
      }
      formReads = seen === "form" ? formReads + 1 : 0;
      if (formReads >= timing.formReads) break;
      await sleepFor(state, timing.pollMs);
    }

    state.ending = true;
    const surface = state.surface;
    if (surface) {
      await surface.stopFrames().catch(() => undefined);
      await surface.close().catch(() => undefined);
    }
    await window.close().catch(() => undefined);
    window = null;
    finish(state, conclude(database, dataDir, host, last));
  } finally {
    if (window) await window.close().catch(() => undefined);
    release();
  }
}

/** Records the session by its last decisive read and, after a confirmed sign-in, requeues the host's held jobs. */
function conclude(database: DatabaseSync, dataDir: string, host: string, last: SignInObservation): SignInSessionOutcome {
  if (last === "form" || last === "other") {
    record(database, host, "connected", last === "form"
      ? `Signed in at ${host} in the agent's browser: the page showed an application form. The session is saved in this profile's browser data.`
      : `Signed in at ${host} in the agent's browser: the page no longer showed only sign-in choices (no form field was seen). The session is saved in this profile's browser data.`);
    const requeued = requeueSignInHolds(database, host);
    try {
      refreshApplicationHolds(database, dataDir);
    } catch {
      // The next pass refreshes the holds.
    }
    return { result: "connected", text: `Signed in at ${host}. ${requeued.length} held application(s) start again on the next pass.` };
  }
  if (last === "choices") {
    const text = `The sign-in session ended while ${host} still showed only sign-in choices. Open the sign-in again to finish.`;
    record(database, host, "signed_out", text);
    return { result: "signed-out", text };
  }
  const text = `The sign-in session ended before a page at ${host} could be read.`;
  record(database, host, "unknown", text);
  return { result: "unknown", text };
}

/** Streams the window's newest page: a different surface (a popup opened or closed) restarts the frames on it. */
async function refreshSurface(state: SessionState, window: SignInWindow): Promise<void> {
  const next = await window.surface().catch(() => null);
  if (!next || next === state.surface) return;
  if (state.surface) await state.surface.stopFrames().catch(() => undefined);
  state.surface = next;
  state.latest = null;
  state.pressed = false;
  await next.startFrames((frame: ScreenFrame) => {
    if (state.surface !== next || state.phase !== "open") return;
    state.seq += 1;
    state.latest = { seq: state.seq, jpeg: frame.jpeg, width: frame.width, height: frame.height };
    notify(state);
  }).catch(() => undefined);
}

function live(state: SessionState): boolean {
  return state.phase === "open" && !state.ending;
}

async function relayOne(state: SessionState, event: CaptchaInput): Promise<string | null> {
  const frame = state.latest;
  const target = state.surface;
  if (!live(state) || !frame || !target) return REFUSED_NO_FRAME;
  const at = Date.now();
  state.recent = state.recent.filter((time) => time > at - 1_000);
  if (state.recent.length >= state.timing.maxInputsPerSecond) return REFUSED_TOO_MANY;
  state.recent.push(at);
  try {
    if (event.type === "pointer") {
      const point = scaleCaptchaPoint(event, frame);
      if (event.action === "down") {
        await target.dispatch({ kind: "mouse", type: "mousePressed", x: point.x, y: point.y, buttons: 1 });
        state.pressed = true;
      } else if (event.action === "up") {
        if (!state.pressed) return REFUSED_NO_PRESS;
        state.pressed = false;
        await target.dispatch({ kind: "mouse", type: "mouseReleased", x: point.x, y: point.y, buttons: 0 });
      } else {
        await target.dispatch({ kind: "mouse", type: "mouseMoved", x: point.x, y: point.y, buttons: state.pressed ? 1 : 0 });
      }
    } else if (event.type === "wheel") {
      const point = scaleCaptchaPoint(event, frame);
      await target.dispatch({ kind: "wheel", x: point.x, y: point.y, deltaX: event.deltaX, deltaY: event.deltaY });
    } else if (event.type === "key") {
      const entry = CAPTCHA_KEYS[event.key];
      if (!entry) return REFUSED_PAGE_ERROR;
      const down = event.action === "down";
      await target.dispatch({
        kind: "key", type: down ? (entry.text ? "keyDown" : "rawKeyDown") : "keyUp", key: event.key, code: entry.code, keyCode: entry.keyCode,
        ...(down && entry.text ? { text: entry.text } : {})
      });
    } else {
      await target.dispatch({ kind: "text", text: event.text });
    }
    state.lastInputAt = Date.now();
    return null;
  } catch {
    return REFUSED_PAGE_ERROR;
  }
}

function liveSession(id: string): SessionState | null {
  const state = registry().current;
  return state && state.id === id && live(state) ? state : null;
}

/** The open (or last finished) session's view, or null when none was started in this process. */
export function currentSignInSession(): SignInSessionView | null {
  const state = registry().current;
  return state ? view(state) : null;
}

/** Done (an open session ends and is recorded by its last read) or Cancel (a waiting one opens nothing); false when it is not the active one. */
export function closeSignInSession(id: string): boolean {
  const state = registry().current;
  if (!state || state.id !== id || state.phase === "finished") return false;
  state.closed = true;
  state.wake?.();
  return true;
}

/** Relays the candidate's own input to the open session's page, in order; null when the id is not the open session. */
export async function relaySignInInput(id: string, events: CaptchaInput[]): Promise<CaptchaInputResult | null> {
  const state = liveSession(id);
  if (!state) return null;
  const run = state.chain.then(async () => {
    const result: CaptchaInputResult = { accepted: 0, refused: [] };
    for (const [index, event] of events.entries()) {
      const reason = await relayOne(state, event);
      if (reason === null) result.accepted += 1;
      else result.refused.push({ index, reason });
    }
    return result;
  });
  state.chain = run.catch(() => undefined);
  return run;
}

/** The open session's newest frame after `after`, waiting up to waitMs (at most 2 s); null when none. Frames stay in memory only. */
export async function signInSessionFrame(id: string, after: number, waitMs: number): Promise<CaptchaFrame | null> {
  const state = liveSession(id);
  if (!state) return null;
  const newer = (): CaptchaFrame | null => (live(state) && state.latest && state.latest.seq > after ? state.latest : null);
  if (newer()) return newer();
  await new Promise<void>((resolve) => {
    const done = (): void => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      state.waiters = state.waiters.filter((entry) => entry !== done);
      resolve();
    }, Math.min(Math.max(waitMs, 0), 2_000));
    state.waiters.push(done);
  });
  return newer();
}

/** Tests: resolves with the session's final view. */
export async function waitForSignInSession(id: string): Promise<SignInSessionView> {
  const state = registry().current;
  if (!state || state.id !== id) throw new Error("No such sign-in session.");
  return state.done;
}

/** Tests: forgets the session (a finished one; an open one keeps running unseen). */
export function resetSignInSessionForTests(): void {
  registry().current = null;
}
