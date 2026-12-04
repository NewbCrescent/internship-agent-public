/**
 * Track 155: the dashboard's Sign-ins tab session in real Chromium against
 * fictional, modelled fixtures (fixture: modelled; no real site). The session
 * opens the agent's persistent profile (a temporary data directory) through
 * openSignInWindow at https://careers.fixture-signin.test/careers/apply?pid=1,
 * which shows sign-in choices shaped like Microsoft Careers' apply page until
 * its own cookie says the candidate signed in, and then an application form.
 * "Sign in using Microsoft" opens a popup to a fictional identity provider at
 * https://login.fixture-idp.test/authorize; "Sign in using Google" goes there
 * in the same tab; "Create an account" opens a create-account page (email and
 * password) on the apply host. Every host resolves to nothing, every document
 * is served by `context.route`, and every other request is aborted: no
 * network, no server process. HEADLESS=1. Every click and key below goes
 * through relaySignInInput, as the dashboard's input route sends them. Proves:
 * (a) popup: the page streams, the relayed click opens the popup and the
 *     stream follows it, the relayed email reaches the popup's field, and
 *     after Continue the stream is back on the apply page, which shows the
 *     form; the session ends by itself connected, the held job is requeued,
 *     the lock is released, nothing typed is stored outside the browser
 *     profile or in the database, and the profile still shows the form when
 *     opened again;
 * (b) same tab: Done while the host still shows only the choices (the tab is
 *     on the identity provider) records signed_out and requeues nothing;
 * (c) a create-account page with a password field on the apply host never
 *     ends the session by itself; Done then records the last decisive read.
 *
 * Usage: pnpm test:browser:sign-in-session
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { BrowserContext, Page } from "playwright-core";

import {
  closeSignInSession,
  currentSignInSession,
  openSignInWindow,
  readPipelineLock,
  relaySignInInput,
  resetSignInSessionForTests,
  SIGNED_IN_REQUEUE_PREFIX,
  signInChoicesReason,
  signInSessionFrame,
  startSignInSession,
  waitForSignInSession,
  type SignInSessionView
} from "@internship-agent/agent";
import { createDatabase, getBrowserSession, listApplicationEvents, logApplicationEvent, persistNormalizedPosting } from "@internship-agent/db";
import type { CaptchaInput } from "@internship-agent/domain";

process.env.HEADLESS = "1";

const PREFIX = "internship-agent-sign-in-session-";
const HOST = "careers.fixture-signin.test";
const IDP_HOST = "login.fixture-idp.test";
const STOP_URL = `https://${HOST}/careers/apply?pid=1`;
const SITE = `signin:${HOST}`;
const TYPED = "candidate@example.test";
const ARGS = ["--host-resolver-rules=MAP * ~NOTFOUND"];
const TIMING = { pollMs: 200, formReads: 2, idleMs: 120_000, lockPollMs: 50 };

const button = (id: string, top: number, label: string, onclick: string) =>
  `<button id="${id}" style="position:absolute;left:100px;top:${top}px;width:300px;height:50px" onclick="${onclick}">${label}</button>`;

const APPLY = `<!doctype html><html><head><title>Careers at Fixture Signin</title></head><body style="margin:0;font:16px sans-serif">
<div id="choices" style="display:none">
<h1>Sign in</h1><p>Select a method below to Sign in. This allows you to access your profile or begin a new application.</p>
${button("ms", 150, "Sign in using Microsoft", "window.open('https://login.fixture-idp.test/authorize?mode=popup', 'idp', 'width=800,height=600')")}
${button("google", 250, "Sign in using Google", "location.href = 'https://login.fixture-idp.test/authorize?mode=tab'")}
${button("create", 350, "First time here? Create an account", "location.href = '/careers/create'")}
</div>
<div id="form" style="display:none"><h1>Apply: Software Engineering Intern</h1>
<p><label>First name <input name="first"></label></p><p><label>Email <input type="email" name="email"></label></p></div>
<script>document.getElementById(document.cookie.indexOf("fixture_session=1") >= 0 ? "form" : "choices").style.display = "block";</script>
</body></html>`;

const CREATE = `<!doctype html><html><head><title>Create an account</title></head><body style="margin:0;font:16px sans-serif">
<h1>Create an account</h1><p>Enter your email and choose a password to create your Fixture Signin account.</p>
<p><label>Email <input type="email" name="email"></label></p><p><label>Password <input type="password" name="password"></label></p>
<button type="button">Create account</button></body></html>`;

const IDP = `<!doctype html><html><head><title>Fixture IdP</title></head><body style="margin:0;font:16px sans-serif">
<h1>Fixture IdP</h1><p>Sign in to Fixture IdP with your email.</p>
<input id="email" type="email" aria-label="Email" style="position:absolute;left:100px;top:400px;width:300px;height:40px">
${button("continue", 500, "Continue", "if (document.getElementById('email').value) location.href = 'https://careers.fixture-signin.test/callback?mode=' + new URLSearchParams(location.search).get('mode')")}
</body></html>`;

const CALLBACK = `<!doctype html><html><head><title>Signing in</title></head><body><script>
document.cookie = "fixture_session=1; path=/; max-age=3600";
if (new URLSearchParams(location.search).get("mode") === "popup" && window.opener) { window.opener.location.reload(); window.close(); }
else { location.href = "/careers/apply?pid=1"; }
</script></body></html>`;

async function route(context: BrowserContext): Promise<void> {
  await context.route("**/*", async (request) => {
    let url: URL | null = null;
    try { url = new URL(request.request().url()); } catch { url = null; }
    const html = (body: string) => request.fulfill({ status: 200, contentType: "text/html", body });
    if (url?.hostname === HOST && url.pathname === "/careers/apply") await html(APPLY);
    else if (url?.hostname === HOST && url.pathname === "/careers/create") await html(CREATE);
    else if (url?.hostname === HOST && url.pathname === "/callback") await html(CALLBACK);
    else if (url?.hostname === IDP_HOST && url.pathname === "/authorize") await html(IDP);
    else await request.abort();
  });
}

type Result = { name: string; ok: boolean; notes: string[] };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(read: () => T | null | undefined | false | Promise<T | null | undefined | false>, label: string, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await sleep(50);
  }
}

function hostOf(page: Page): string {
  try {
    return new URL(page.url()).hostname;
  } catch {
    return "";
  }
}

function workspace(temp: string, name: string): { database: DatabaseSync; dataDir: string; jobId: string } {
  const dataDir = mkdtempSync(join(temp, `${name}-data-`));
  const database = createDatabase(join(mkdtempSync(join(temp, `${name}-db-`)), "test.sqlite"));
  const title = "Software Engineering Intern";
  const sourceUrl = `https://${HOST}/careers/job/1`;
  const { jobId } = persistNormalizedPosting(database, {
    companyName: "Fixture Signin", title, employmentType: "INTERNSHIP", applicationType: "UNKNOWN",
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
  return { database, dataDir, jobId };
}

/** Starts a session through the real window, keeping the context so the fixture can check where the pages are (read-only). */
function start(database: DatabaseSync, dataDir: string): { session: SignInSessionView; context: () => BrowserContext } {
  let kept: BrowserContext | null = null;
  const session = startSignInSession(HOST, {
    database, dataDir, timing: TIMING,
    openWindow: (url, host, directory) => openSignInWindow(url, host, directory, {
      args: ARGS,
      prepare: async (context) => {
        kept = context;
        await route(context);
      }
    })
  });
  return { session, context: () => { if (!kept) throw new Error("The window did not open."); return kept; } };
}

async function latestFrame(id: string): Promise<{ seq: number; width: number; height: number }> {
  return until(() => signInSessionFrame(id, 0, 500), "a frame of the page");
}

/** The candidate's click at page coordinates (CSS pixels) on the newest frame, relayed as the tab sends it. */
async function click(id: string, x: number, y: number): Promise<string[]> {
  const frame = await latestFrame(id);
  const point = { x: x / frame.width, y: y / frame.height };
  const events: CaptchaInput[] = [{ type: "pointer", action: "down", ...point }, { type: "pointer", action: "up", ...point }];
  const result = await relaySignInInput(id, events);
  return result && result.accepted === 2 ? [] : [`a click at ${x},${y} was not relayed: ${JSON.stringify(result)}`];
}

function filesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : entry.isFile() ? [path] : [];
  });
}

const requeues = (database: DatabaseSync, jobId: string) =>
  listApplicationEvents(database, jobId).filter((event) => event.detail?.startsWith(SIGNED_IN_REQUEUE_PREFIX)).length;

async function popupFlow(temp: string): Promise<string[]> {
  const notes: string[] = [];
  const { database, dataDir, jobId } = workspace(temp, "a");
  const { session, context } = start(database, dataDir);
  await until(() => currentSignInSession()?.phase === "open", "the open session");
  if (readPipelineLock(dataDir)?.pid !== process.pid) notes.push("the session did not hold the pipeline lock");
  await latestFrame(session.id);
  if (currentSignInSession()?.frameSeq === 0) notes.push("no frame streamed");
  notes.push(...await click(session.id, 250, 175));
  const popup = await until(() => context().pages().find((page) => hostOf(page) === IDP_HOST), "the identity provider's popup");
  await popup.waitForSelector("#email");
  // The stream follows the popup: the candidate's click lands in its email field.
  let focused = false;
  for (let attempt = 0; attempt < 40 && !focused; attempt += 1) {
    const clicked = await click(session.id, 250, 420);
    focused = clicked.length === 0 && await popup.evaluate(() => document.activeElement?.id === "email").catch(() => false);
    if (!focused) await sleep(200);
  }
  if (!focused) notes.push("the stream did not follow the popup");
  const typed = await relaySignInInput(session.id, [{ type: "text", text: TYPED }]);
  if (typed?.accepted !== 1) notes.push(`the text was not relayed: ${JSON.stringify(typed)}`);
  if ((await popup.inputValue("#email").catch(() => "")) !== TYPED) notes.push("the popup's email field did not get the candidate's text");
  notes.push(...await click(session.id, 250, 525));
  const ended = await waitForSignInSession(session.id);
  if (ended.outcome?.result !== "connected") notes.push(`the session ended ${JSON.stringify(ended.outcome)}`);
  const recorded = getBrowserSession(database, SITE);
  if (recorded?.status !== "connected" || !recorded.detail.includes("the page showed an application form")) notes.push(`recorded ${JSON.stringify(recorded)}`);
  if (requeues(database, jobId) !== 1) notes.push("the held job was not requeued once");
  if (readPipelineLock(dataDir) !== null) notes.push("the pipeline lock was not released");
  for (const file of filesUnder(dataDir)) {
    if (relative(dataDir, file).split(/[\\/]/)[0] === "browser-profile") continue;
    if (readFileSync(file).includes(TYPED)) notes.push(`${relative(dataDir, file)} holds the typed text`);
  }
  for (const table of ["application_events", "browser_sessions"]) {
    const rows = database.prepare(`SELECT * FROM ${table}`).all();
    if (JSON.stringify(rows).includes(TYPED)) notes.push(`${table} holds the typed text`);
  }
  // The profile keeps the fixture's session: opened again, the apply page shows the form.
  const again = await openSignInWindow(STOP_URL, HOST, dataDir, { args: ARGS, prepare: route });
  try {
    const seen = await until(() => again.observe(), "a read of the reopened page", 10_000).catch(() => null);
    if (seen !== "form") notes.push(`the reopened profile showed ${String(seen)}`);
  } finally {
    await again.close();
  }
  database.close();
  return notes;
}

async function sameTabDone(temp: string): Promise<string[]> {
  const notes: string[] = [];
  const { database, dataDir, jobId } = workspace(temp, "b");
  const { session, context } = start(database, dataDir);
  await until(() => currentSignInSession()?.observed === "choices", "the choices read");
  notes.push(...await click(session.id, 250, 275));
  await until(() => context().pages().some((page) => hostOf(page) === IDP_HOST), "the identity provider in the same tab");
  if (context().pages().length !== 1) notes.push("the same-tab sign-in opened another page");
  await sleep(600);
  if (!closeSignInSession(session.id)) notes.push("Done was refused");
  const ended = await waitForSignInSession(session.id);
  if (ended.outcome?.result !== "signed-out") notes.push(`the session ended ${JSON.stringify(ended.outcome)}`);
  if (getBrowserSession(database, SITE)?.status !== "signed_out") notes.push("signed_out was not recorded");
  if (requeues(database, jobId) !== 0) notes.push("a job was requeued");
  if (readPipelineLock(dataDir) !== null) notes.push("the pipeline lock was not released");
  database.close();
  return notes;
}

async function createAccountPage(temp: string): Promise<string[]> {
  const notes: string[] = [];
  const { database, dataDir, jobId } = workspace(temp, "c");
  const { session, context } = start(database, dataDir);
  await until(() => currentSignInSession()?.observed === "choices", "the choices read");
  notes.push(...await click(session.id, 250, 375));
  await until(() => context().pages().some((page) => hostOf(page) === HOST && new URL(page.url()).pathname === "/careers/create"), "the create-account page");
  await sleep(TIMING.pollMs * 8);
  const view = currentSignInSession();
  if (view?.phase !== "open") notes.push(`the create-account page ended the session: ${JSON.stringify(view?.outcome)}`);
  if (view?.observed !== "choices") notes.push(`the create-account page read as ${String(view?.observed)}`);
  closeSignInSession(session.id);
  const ended = await waitForSignInSession(session.id);
  if (ended.outcome?.result !== "signed-out") notes.push(`Done ended ${JSON.stringify(ended.outcome)}`);
  if (requeues(database, jobId) !== 0) notes.push("a job was requeued");
  database.close();
  return notes;
}

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const results: Result[] = [];
  try {
    const scenarios: Array<[string, (directory: string) => Promise<string[]>]> = [
      ["a-popup-sign-in", popupFlow],
      ["b-same-tab-done", sameTabDone],
      ["c-create-account-page", createAccountPage]
    ];
    for (const [name, run] of scenarios) {
      resetSignInSessionForTests();
      try {
        const notes = await run(temp);
        results.push({ name, ok: notes.length === 0, notes });
      } catch (error) {
        results.push({ name, ok: false, notes: [error instanceof Error ? error.message : String(error)] });
      } finally {
        const open = currentSignInSession();
        if (open && open.phase !== "finished") {
          closeSignInSession(open.id);
          await waitForSignInSession(open.id).catch(() => undefined);
        }
      }
    }
  } finally {
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  const status = results.length > 0 && results.every((result) => result.ok) ? "passed" : "failed";
  const line = `SIGN_IN_SESSION_REPORT ${JSON.stringify({ schemaVersion: 1, status, scenarios: results })}`;
  if (status === "passed") {
    console.log(line);
  } else {
    console.error(line);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`SIGN_IN_SESSION_REPORT ${JSON.stringify({ schemaVersion: 1, status: "failed", scenarios: [], error: error instanceof Error ? error.message : String(error) })}`);
  process.exit(1);
});
