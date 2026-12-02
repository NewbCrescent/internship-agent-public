/**
 * Track 113: the dashboard's CAPTCHA handoff in real Chromium against
 * fictional, modelled fixtures (fixture: modelled; no real site): a "Fixture
 * Labs" application at https://jobs.fixture-ats.test/apply
 * (fixtures/captcha-handoff-application.html) and the "fixture challenge"
 * (fixtures/captcha-handoff-challenge.html) served as a cross-origin frame at
 * a reCAPTCHA-shaped address on challenge.fixture-captcha.test, so the DOM
 * read names it like a real one. Every host resolves to nothing, every
 * document is served by `context.route`, and every other request is aborted:
 * no network. The context is traced (screenshots on) as real runs are. Proves:
 * (a) before the click: the run's challenge read waits for the candidate; the
 *     page is streamed as JPEG frames over the DevTools protocol; nothing
 *     clicks the challenge by itself; a press on the form's Submit and a key
 *     are refused; a relayed press and release on the challenge's button is
 *     one trusted click that clears it, and the read then reports nothing;
 * (b) a turn without input gives up after its idle time and the challenge
 *     stays (the hold stays as it was);
 * (c) after the agent's submit click: the challenge appears, the candidate
 *     solves it, the site sends the form 6 s later, and submitAndConfirm
 *     still reads the confirmation (its wait restarts after the candidate's
 *     turn) with the agent's one click;
 * (d) watching: when the form is back with its Submit after the solve, the
 *     candidate's own relayed click on Submit sends it; the agent still
 *     clicked once and the page counted two clicks;
 * (e) a checkbox widget that stays visible after the solve counts as solved
 *     by its filled token box, while the page read without a handoff still
 *     reports it;
 * (f) Track 114 (fixture: modelled from the 2026-11-30 Lutron capture): an
 *     iCIMS-shaped account step (fixtures/icims-account.html?fixture=invisible
 *     inside its career-site wrapper) shows an invisible-hCaptcha-shaped
 *     challenge in the content frame after the agent's Next; the account step
 *     hands it to the candidate, nothing clicks it by itself, a click outside
 *     it is refused, the candidate's relayed click reaches the frame nested in
 *     the content frame, the site moves on by itself, and the agent creates the
 *     account and reaches the application without a second Next or create
 *     click;
 * (g) Track 114: the same step without the candidate's input gives up after
 *     its idle time and holds the host exactly as before (nothing created);
 * (h) Track 116, a Lever-shaped form (?lever=1, the frame at an
 *     hCaptcha-shaped address) whose solve fills its token box but sends
 *     nothing: under the policy's approval the agent clicks Submit exactly
 *     once more after the solve and reads the confirmation (two agent clicks,
 *     two page clicks, one trusted click on the challenge, none untrusted);
 * (i) Track 127 (fixture: modelled from the 2026-12-02 Lifeway
 *     trace/screenshot): an invisible-hCaptcha challenge on iCIMS's email step
 *     disables Next (`?fixture=invisible-disabled`) and clears without solving;
 *     when the retried email step sees Next still disabled, ensureIcimsAccount
 *     holds the host as `captcha` instead of `unexpected`.
 *
 * Usage: pnpm test:browser:captcha-handoff
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { chromium, type Browser, type BrowserContext, type Frame, type Page } from "playwright-core";

import {
  createApplicationPage,
  icimsChallengeHandOff,
  submitAndConfirm,
  withChallengeHandoff,
  type BrowserPage,
  type IcimsWaitOptions
} from "@internship-agent/browser";
import {
  createHandoffController,
  ensureIcimsAccount,
  getIcimsAccount,
  IcimsAccountHeld,
  type HandoffController,
  type IcimsAccountRuntime
} from "@internship-agent/agent";
import { createDatabase, seedDevelopmentData } from "@internship-agent/db";
import type { CaptchaInput } from "@internship-agent/domain";

const PREFIX = "internship-agent-captcha-handoff-";
const FORM = "https://jobs.fixture-ats.test/apply";
const CHALLENGE_HOST = "challenge.fixture-captcha.test";
const HCAPTCHA_HOST = "newassets.hcaptcha.com";
const ICIMS_EMAIL = "jordan@example.test";
/** Track 114: the challenge frame's click counts at the moment the fixture's create-profile submit runs, per iCIMS host. */
const countsAtCreate = new Map<string, { trusted: number; untrusted: number }>();

type Result = { name: string; ok: boolean; notes: string[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check: () => boolean | Promise<boolean>, label: string, ms = 15_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(50);
  }
}

function challengeFrame(page: Page): Frame | null {
  return page.frames().find((frame) => frame.url().includes(CHALLENGE_HOST)) ?? null;
}

async function frameCounts(page: Page): Promise<{ trusted: number; untrusted: number }> {
  const frame = challengeFrame(page);
  if (!frame) return { trusted: -1, untrusted: -1 };
  return frame.evaluate(() => {
    const counts = window as unknown as { __trusted: number; __untrusted: number };
    return { trusted: counts.__trusted, untrusted: counts.__untrusted };
  });
}

async function pageCounts(page: Page): Promise<{ submitClicks: number; posted: boolean }> {
  return page.evaluate(() => {
    const counts = window as unknown as { __submitClicks?: number; __posted?: boolean };
    return { submitClicks: counts.__submitClicks ?? -1, posted: counts.__posted ?? false };
  });
}

/** A page point as fractions of the controller's latest frame (the frames are CSS pixels of the viewport). */
function normalized(controller: HandoffController, point: { x: number; y: number }): { x: number; y: number } {
  const frame = controller.frame();
  if (!frame) throw new Error("no frame yet");
  return { x: point.x / frame.width, y: point.y / frame.height };
}

/** The center of the challenge frame's "I am the candidate" button, in page pixels. */
async function humanButtonCenter(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator("#challenge").boundingBox();
  if (!box) throw new Error("the challenge frame has no box");
  // The button sits at left 20, top 30, 200 x 50 inside the frame (fixtures/captcha-handoff-challenge.html).
  return { x: box.x + 1 + 20 + 100, y: box.y + 1 + 30 + 25 };
}

async function submitButtonCenter(page: Page): Promise<{ x: number; y: number }> {
  const box = await page.locator("#submit").boundingBox();
  if (!box) throw new Error("the Submit button has no box");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function click(point: { x: number; y: number }): CaptchaInput[] {
  return [
    { type: "pointer", action: "move", ...point },
    { type: "pointer", action: "down", ...point },
    { type: "pointer", action: "up", ...point }
  ];
}

type Opened = { page: Page; adapter: BrowserPage; controller: HandoffController; agentClicks: () => number };

async function open(context: BrowserContext, query: string, idleMs = 60_000): Promise<Opened> {
  const page = await context.newPage();
  await page.goto(FORM + query);
  const adapter = createApplicationPage(page);
  let clicks = 0;
  const clickSubmit = adapter.clickSubmit.bind(adapter);
  adapter.clickSubmit = async () => {
    clicks += 1;
    await clickSubmit();
  };
  const controller = createHandoffController({ idleMs, pollMs: 200 });
  withChallengeHandoff(adapter, controller);
  return { page, adapter, controller, agentClicks: () => clicks };
}

async function close(opened: Opened): Promise<void> {
  await opened.controller.close().catch(() => undefined);
  await opened.adapter.close().catch(() => undefined);
}

async function preClick(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "");
  const { page, adapter, controller } = opened;
  try {
    await until(() => challengeFrame(page) !== null, "the challenge frame");
    const read = adapter.visibleChallenge!();
    await until(() => controller.phase() === "challenge", "the candidate's turn");
    const frame = await controller.waitForFrame(0, 10_000);
    if (!frame || frame.jpeg[0] !== 0xff || frame.jpeg[1] !== 0xd8 || frame.width <= 0 || frame.height <= 0) notes.push("no JPEG frame of the page arrived");
    await sleep(2_000);
    const idle = await frameCounts(page);
    if (idle.trusted !== 0 || idle.untrusted !== 0) notes.push(`the challenge was clicked without the candidate: ${JSON.stringify(idle)}`);
    const submit = normalized(controller, await submitButtonCenter(page));
    const outside = await controller.relay([{ type: "pointer", action: "down", ...submit }]);
    if (outside.accepted !== 0 || outside.refused[0]?.reason !== "outside the CAPTCHA") notes.push(`a press on Submit was not refused: ${JSON.stringify(outside)}`);
    if ((await pageCounts(page)).submitClicks !== 0) notes.push("the form's Submit was clicked");
    const key = await controller.relay([{ type: "key", action: "down", key: "Enter" }]);
    if (key.refused[0]?.reason !== "typing is not relayed for this CAPTCHA") notes.push(`a key was not refused: ${JSON.stringify(key)}`);
    const relayed = await controller.relay(click(normalized(controller, await humanButtonCenter(page))));
    if (relayed.accepted !== 3) notes.push(`the candidate's click was not relayed: ${JSON.stringify(relayed)}`);
    const after = await Promise.race([read, sleep(10_000).then(() => "still waiting" as const)]);
    if (after !== null) notes.push(`the read after the solve was ${JSON.stringify(after)}`);
    const solved = await frameCounts(page);
    if (solved.trusted !== 1 || solved.untrusted !== 0) notes.push(`expected exactly one trusted click, got ${JSON.stringify(solved)}`);
    if (controller.turns() !== 1) notes.push(`expected one candidate turn, got ${controller.turns()}`);
    if (controller.phase() !== "running") notes.push(`the agent did not get the page back (${controller.phase()})`);
  } finally {
    await close(opened);
  }
  return notes;
}

async function timeout(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "", 1_500);
  const { page, adapter, controller } = opened;
  try {
    await until(() => challengeFrame(page) !== null, "the challenge frame");
    const started = Date.now();
    const seen = await adapter.visibleChallenge!();
    if (seen?.detail !== "a reCAPTCHA image challenge") notes.push(`the timed-out read returned ${JSON.stringify(seen)}`);
    if (Date.now() - started < 1_400) notes.push("the turn ended before its idle time");
    const again = await adapter.visibleChallenge!();
    if (again?.detail !== "a reCAPTCHA image challenge") notes.push("a second read after the timeout did not return the challenge at once");
    const counts = await frameCounts(page);
    if (counts.trusted !== 0 || counts.untrusted !== 0) notes.push(`the challenge was clicked: ${JSON.stringify(counts)}`);
    if (controller.phase() !== "running") notes.push(`phase ${controller.phase()} after the timeout`);
  } finally {
    await close(opened);
  }
  return notes;
}

async function afterClick(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "?after=1");
  const { page, adapter, controller } = opened;
  try {
    await page.fill("#name", "Fixture Candidate");
    const submitting = submitAndConfirm(adapter, { timeoutMs: 5_000, pollMs: 200 });
    await until(() => controller.phase() === "challenge", "the challenge after the click");
    if (!controller.afterSubmitClick()) notes.push("the turn did not know the agent had clicked Submit");
    await controller.waitForFrame(0, 10_000);
    const relayed = await controller.relay(click(normalized(controller, await humanButtonCenter(page))));
    if (relayed.accepted !== 3) notes.push(`the candidate's click was not relayed: ${JSON.stringify(relayed)}`);
    const confirmation = await submitting.catch((error: unknown) => `ERROR ${error instanceof Error ? error.message : String(error)}`);
    if (!/thank you for applying to fixture labs/i.test(confirmation)) notes.push(`no confirmation: ${confirmation.slice(0, 200)}`);
    if (opened.agentClicks() !== 1) notes.push(`the agent clicked Submit ${opened.agentClicks()} times`);
    await controller.endWatching();
  } finally {
    await close(opened);
  }
  return notes;
}

async function watching(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "?after=1&manual=1");
  const { page, adapter, controller } = opened;
  try {
    await page.fill("#name", "Fixture Candidate");
    const submitting = submitAndConfirm(adapter, { timeoutMs: 5_000, pollMs: 200 });
    await until(() => controller.phase() === "challenge", "the challenge after the click");
    await controller.waitForFrame(0, 10_000);
    await controller.relay(click(normalized(controller, await humanButtonCenter(page))));
    await until(() => controller.phase() === "watching", "the watching phase");
    const before = await pageCounts(page);
    if (before.submitClicks !== 1 || before.posted) notes.push(`before the candidate's click: ${JSON.stringify(before)}`);
    const relayed = await controller.relay(click(normalized(controller, await submitButtonCenter(page))));
    if (relayed.accepted !== 3) notes.push(`the candidate's click on Submit was not relayed: ${JSON.stringify(relayed)}`);
    const confirmation = await submitting.catch((error: unknown) => `ERROR ${error instanceof Error ? error.message : String(error)}`);
    if (!/thank you for applying to fixture labs/i.test(confirmation)) notes.push(`no confirmation: ${confirmation.slice(0, 200)}`);
    if (opened.agentClicks() !== 1) notes.push(`the agent clicked Submit ${opened.agentClicks()} times`);
    const counts = await page.evaluate(() => (window as unknown as { __submitClicks?: number }).__submitClicks ?? null).catch(() => null);
    // The confirmation replaced the form's body; its counter lives on in the window.
    if (counts !== 2) notes.push(`the page counted ${counts} Submit clicks, expected 2 (the agent's and the candidate's)`);
    await controller.endWatching();
    if (controller.phase() !== "running") notes.push("the stream did not stop after the run read the answer");
    // Track 116: without the policy's one-click option the tab asked the candidate to click.
    const asked = controller.resubmit();
    if (asked === null || asked === "deciding" || asked.by !== "candidate") notes.push(`the tab was not told to ask the candidate: ${JSON.stringify(asked)}`);
  } finally {
    await close(opened);
  }
  return notes;
}

async function leverResubmit(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "?after=1&lever=1");
  const { page, adapter, controller } = opened;
  try {
    await page.fill("#name", "Fixture Candidate");
    const fieldIds = (await adapter.readFields!()).filter((field) => /full name/i.test(field.label)).map((field) => field.id);
    if (fieldIds.length !== 1) notes.push(`the name field was read as ${JSON.stringify(fieldIds)}`);
    const submitting = submitAndConfirm(adapter, { timeoutMs: 5_000, pollMs: 200, resubmitAfterSolve: { fieldIds, settleMs: 1_000 } });
    await until(() => controller.phase() === "challenge", "the hCaptcha-shaped challenge after the click");
    if (controller.challenge()?.detail !== "an hCaptcha challenge") notes.push(`the challenge read as ${JSON.stringify(controller.challenge())}`);
    await controller.waitForFrame(0, 10_000);
    const relayed = await controller.relay(click(normalized(controller, await humanButtonCenter(page))));
    if (relayed.accepted !== 3) notes.push(`the candidate's click was not relayed: ${JSON.stringify(relayed)}`);
    const solved = await frameCounts(page);
    if (solved.trusted !== 1 || solved.untrusted !== 0) notes.push(`expected exactly one trusted click on the challenge, got ${JSON.stringify(solved)}`);
    await until(() => controller.phase() === "watching", "the watching phase");
    const sentBySolve = await pageCounts(page);
    if (sentBySolve.submitClicks !== 1 || sentBySolve.posted) notes.push(`the solve alone changed the form: ${JSON.stringify(sentBySolve)}`);
    const confirmation = await submitting.catch((error: unknown) => `ERROR ${error instanceof Error ? error.message : String(error)}`);
    if (!/thank you for applying to fixture labs/i.test(confirmation)) notes.push(`no confirmation: ${confirmation.slice(0, 200)}`);
    if (opened.agentClicks() !== 2) notes.push(`the agent clicked Submit ${opened.agentClicks()} times, expected 2 (the first and the one after the solve)`);
    const counts = await page.evaluate(() => (window as unknown as { __submitClicks?: number }).__submitClicks ?? null).catch(() => null);
    if (counts !== 2) notes.push(`the page counted ${counts} Submit clicks, expected 2`);
    const state = controller.resubmit();
    if (state === null || state === "deciding" || state.by !== "agent") notes.push(`the tab was not told the agent submits: ${JSON.stringify(state)}`);
    await controller.endWatching();
  } finally {
    await close(opened);
  }
  return notes;
}

async function widget(context: BrowserContext): Promise<string[]> {
  const notes: string[] = [];
  const opened = await open(context, "?widget=1");
  const { page, adapter, controller } = opened;
  try {
    await until(() => challengeFrame(page) !== null, "the widget frame");
    const read = adapter.visibleChallenge!();
    await until(() => controller.phase() === "challenge", "the widget's turn");
    const shown = controller.challenge();
    if (shown?.detail !== "a reCAPTCHA checkbox") notes.push(`the widget read as ${JSON.stringify(shown)}`);
    await controller.waitForFrame(0, 10_000);
    const relayed = await controller.relay(click(normalized(controller, await humanButtonCenter(page))));
    if (relayed.accepted !== 3) notes.push(`the candidate's click was not relayed: ${JSON.stringify(relayed)}`);
    const after = await Promise.race([read, sleep(10_000).then(() => "still waiting" as const)]);
    if (after !== null) notes.push(`a solved widget still read as ${JSON.stringify(after)}`);
    if (!(await page.locator("#challenge").isVisible())) notes.push("the widget frame was hidden; the fixture should keep it visible");
    const plain = await createApplicationPage(page).visibleChallenge!();
    if (plain?.detail !== "a reCAPTCHA checkbox") notes.push(`without a handoff the page read ${JSON.stringify(plain)}`);
  } finally {
    await close(opened);
  }
  return notes;
}

type IcimsFixtureState = { emailSubmits?: number; creates?: number; typedFirst?: string; captchaSolved?: boolean };

function hcaptchaFrame(page: Page): Frame | null {
  return page.frames().find((frame) => frame.url().includes(HCAPTCHA_HOST)) ?? null;
}

async function hcaptchaCounts(page: Page): Promise<{ trusted: number; untrusted: number }> {
  const frame = hcaptchaFrame(page);
  if (!frame) return { trusted: -1, untrusted: -1 };
  return frame.evaluate(() => {
    const counts = window as unknown as { __trusted: number; __untrusted: number };
    return { trusted: counts.__trusted, untrusted: counts.__untrusted };
  });
}

type IcimsOpened = {
  tab: Page;
  adapter: ReturnType<typeof createApplicationPage>;
  controller: HandoffController;
  file: string;
  events: () => string[];
  state: () => Promise<IcimsFixtureState>;
  content: () => Frame | null;
  outcome: Promise<{ result: string | null; error: Error | null }>;
};

/** Track 114: opens the framed iCIMS account step in invisible-CAPTCHA mode on a fresh host and starts the account step with the candidate handoff. */
async function openIcims(
  context: BrowserContext,
  temp: string,
  host: string,
  idleMs: number,
  options: { fixtureMode?: string; accountWait?: IcimsWaitOptions } = {}
): Promise<IcimsOpened> {
  const database = createDatabase(join(temp, `${host}.sqlite`));
  seedDevelopmentData(database);
  const jobId = (database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string }).id;
  const file = join(temp, `${host}-icims-accounts.json`);
  const runtime: IcimsAccountRuntime = {
    email: ICIMS_EMAIL,
    file,
    mailbox: null,
    accountWait: options.accountWait ?? { timeoutMs: 15_000, pollMs: 100 }
  };
  const tab = await context.newPage();
  const url = `https://${host}/jobs/9001/intern/login?fixture=${options.fixtureMode ?? "invisible"}`;
  await tab.goto(url);
  const controller = createHandoffController({ idleMs, pollMs: 200 });
  const adapter = withChallengeHandoff(createApplicationPage(tab), controller);
  const outcome = ensureIcimsAccount(adapter, {
    database, jobId, applicationUrl: url, company: "Fixture Robotics",
    candidate: { email: ICIMS_EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera" },
    runtime, acceptDataConsent: true, handOff: icimsChallengeHandOff(adapter)
  }).then(
    (result) => ({ result: result as string | null, error: null }),
    (error: unknown) => ({ result: null, error: error instanceof Error ? error : new Error(String(error)) })
  );
  return {
    tab, adapter, controller, file, outcome,
    events: () => (database.prepare("SELECT detail FROM application_events WHERE job_id = ?").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? ""),
    // The wrapper and the content frame share the host, so the top document reads the fixture's state.
    state: () => tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-icims-state") || "{}") as IcimsFixtureState),
    content: () => tab.frame({ name: "icims_content_iframe" })
  };
}

async function icimsAccountStep(context: BrowserContext, temp: string): Promise<string[]> {
  const notes: string[] = [];
  const host = "careers-fixture21.icims.com";
  const opened = await openIcims(context, temp, host, 60_000);
  const { tab, adapter, controller } = opened;
  try {
    await until(() => controller.phase() === "challenge", "the candidate's turn on iCIMS's CAPTCHA", 30_000);
    const shown = controller.challenge();
    if (shown?.kind !== "hcaptcha") notes.push(`the handed-over challenge was ${JSON.stringify(shown)}`);
    if (!hcaptchaFrame(tab)) notes.push("no challenge frame inside the content frame");
    await controller.waitForFrame(0, 10_000);
    await sleep(300);
    const idle = await hcaptchaCounts(tab);
    if (idle.trusted !== 0 || idle.untrusted !== 0) notes.push(`the challenge was clicked without the candidate: ${JSON.stringify(idle)}`);
    const content = opened.content();
    if (!content) throw new Error("the content frame is missing");
    const emailBox = await content.locator("#email").boundingBox();
    if (!emailBox) throw new Error("the email box has no box");
    const outside = await controller.relay([{ type: "pointer", action: "down", ...normalized(controller, { x: emailBox.x + emailBox.width / 2, y: emailBox.y + emailBox.height / 2 }) }]);
    if (outside.accepted !== 0 || outside.refused[0]?.reason !== "outside the CAPTCHA") notes.push(`a press outside the CAPTCHA was not refused: ${JSON.stringify(outside)}`);
    const box = await content.locator("#fixture-hcaptcha").boundingBox();
    if (!box) throw new Error("the challenge frame has no box");
    // The button sits at left 20, top 30, 200 x 50 inside the challenge frame (fixtures/captcha-handoff-challenge.html).
    const button = { x: box.x + 1 + 20 + 100, y: box.y + 1 + 30 + 25 };
    const viewport = tab.viewportSize();
    if (viewport && button.y >= viewport.height) notes.push(`the challenge button is below the viewport (${button.y})`);
    const relayed = await controller.relay(click(normalized(controller, button)));
    if (relayed.accepted !== 3) notes.push(`the candidate's click was not relayed: ${JSON.stringify(relayed)}`);
    const finished = await Promise.race([opened.outcome, sleep(45_000).then(() => ({ result: "still waiting", error: null }))]);
    if (finished.result !== "created") notes.push(`the account step ended ${finished.result ?? finished.error?.message}`);
    const entry = getIcimsAccount(opened.file, host);
    if (entry?.account !== "created" || entry.hold !== null) notes.push(`the accounts file holds ${JSON.stringify({ account: entry?.account, hold: entry?.hold })}`);
    const state = await opened.state();
    if (state.emailSubmits !== 1) notes.push(`the email step was submitted ${state.emailSubmits} times (the agent must not click Next again)`);
    if (state.creates !== 1) notes.push(`the create-profile form was submitted ${state.creates} times`);
    if (state.typedFirst !== "Jordan") notes.push(`the first name typed was ${JSON.stringify(state.typedFirst)}`);
    const counts = countsAtCreate.get(host);
    if (counts?.trusted !== 1 || counts.untrusted !== 0) notes.push(`expected exactly one trusted click on the challenge, got ${JSON.stringify(counts)}`);
    if (!/\/candidate\/?$/.test(new URL(opened.content()?.url() ?? "about:blank").pathname)) notes.push(`the content frame is not at the application (${opened.content()?.url()})`);
    if (!opened.events().includes(`iCIMS ${host}: account created with your email; the password is saved locally.`)) notes.push(`the timeline lacks the account entry: ${JSON.stringify(opened.events())}`);
    if (controller.turns() !== 1) notes.push(`expected one candidate turn, got ${controller.turns()}`);
  } finally {
    await opened.outcome;
    await controller.close().catch(() => undefined);
    await adapter.close().catch(() => undefined);
  }
  return notes;
}

async function icimsIdleTimeout(context: BrowserContext, temp: string): Promise<string[]> {
  const notes: string[] = [];
  const host = "careers-fixture22.icims.com";
  const opened = await openIcims(context, temp, host, 1_500);
  const { tab, adapter, controller } = opened;
  try {
    const finished = await Promise.race([opened.outcome, sleep(45_000).then(() => ({ result: "still waiting", error: null }))]);
    const expected = `iCIMS ${host}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${host} yourself.`;
    if (!(finished.error instanceof IcimsAccountHeld) || finished.error.message !== expected) {
      notes.push(`expected the CAPTCHA hold, got ${finished.result ?? finished.error?.message}`);
    }
    const entry = getIcimsAccount(opened.file, host);
    if (entry?.hold?.kind !== "captcha") notes.push(`the accounts file holds ${JSON.stringify(entry?.hold ?? null)}`);
    const state = await opened.state();
    if (state.creates !== 0 && state.creates !== undefined) notes.push(`the create-profile form was submitted ${state.creates} times`);
    if (state.emailSubmits !== 1) notes.push(`the email step was submitted ${state.emailSubmits} times`);
    const counts = await hcaptchaCounts(tab);
    if (counts.trusted !== 0 || counts.untrusted !== 0) notes.push(`the challenge was clicked: ${JSON.stringify(counts)}`);
    if (controller.phase() !== "running") notes.push(`phase ${controller.phase()} after the timeout`);
  } finally {
    await opened.outcome;
    await controller.close().catch(() => undefined);
    await adapter.close().catch(() => undefined);
  }
  return notes;
}

async function icimsDisabledAfterCaptcha(context: BrowserContext, temp: string): Promise<string[]> {
  const notes: string[] = [];
  const host = "careers-fixture23.icims.com";
  const opened = await openIcims(context, temp, host, 60_000, {
    fixtureMode: "invisible-disabled",
    accountWait: { timeoutMs: 1_500, pollMs: 100 }
  });
  const { adapter, controller } = opened;
  try {
    await until(() => controller.phase() === "challenge", "the candidate's turn on iCIMS's CAPTCHA", 30_000);
    await controller.waitForFrame(0, 10_000);
    const content = opened.content();
    if (!content) throw new Error("the content frame is missing");
    // Simulate hCaptcha's modal closing/expiring with no token while Next remains disabled.
    await content.evaluate(() => {
      document.getElementById("fixture-hcaptcha")?.remove();
    });
    const finished = await Promise.race([opened.outcome, sleep(45_000).then(() => ({ result: "still waiting", error: null }))]);
    const expected = `iCIMS ${host}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${host} yourself.`;
    if (!(finished.error instanceof IcimsAccountHeld) || finished.error.message !== expected) {
      notes.push(`expected the CAPTCHA hold, got ${finished.result ?? finished.error?.message}`);
    }
    const entry = getIcimsAccount(opened.file, host);
    if (entry?.hold?.kind !== "captcha") notes.push(`the accounts file holds ${JSON.stringify(entry?.hold ?? null)}`);
    const state = await opened.state();
    if (state.emailSubmits !== 1) notes.push(`the email step was submitted ${state.emailSubmits} times`);
    if (state.creates !== 0 && state.creates !== undefined) notes.push(`the create-profile form was submitted ${state.creates} times`);
    if (controller.phase() !== "running") notes.push(`phase ${controller.phase()} after the hold`);
  } finally {
    await opened.outcome;
    await controller.close().catch(() => undefined);
    await adapter.close().catch(() => undefined);
  }
  return notes;
}

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const results: Result[] = [];
  let browser: Browser | null = null;
  try {
    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const application = fixture("captcha-handoff-application.html");
    const challenge = fixture("captcha-handoff-challenge.html");
    const icimsFlow = fixture("icims-account.html");
    const icimsWrapper = fixture("icims-account-frame.html");
    browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"], tracesDir: temp });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.tracing.start({ screenshots: true, snapshots: false });
    // Track 114: the iCIMS fixture awaits this before its create-profile submit completes; the challenge frame still exists then.
    await context.exposeBinding("onFixtureIcimsSubmit", async (source, kind: string) => {
      if (kind !== "create") return;
      countsAtCreate.set(new URL(source.page.url()).hostname, await hcaptchaCounts(source.page).catch(() => ({ trusted: -2, untrusted: -2 })));
    });
    await context.route("**/*", async (route) => {
      let url: URL | null = null;
      try { url = new URL(route.request().url()); } catch { url = null; }
      if (url?.hostname === "jobs.fixture-ats.test" && url.pathname === "/apply") {
        await route.fulfill({ status: 200, contentType: "text/html", body: application });
      } else if (url?.hostname === CHALLENGE_HOST && /^\/(?:recaptcha\/api2\/(?:anchor|bframe)|hcaptcha\.com\/challenge)$/.test(url.pathname)) {
        await route.fulfill({ status: 200, contentType: "text/html", body: challenge });
      } else if (url && /^careers-fixture\d*\.icims\.com$/.test(url.hostname) && route.request().resourceType() === "document") {
        // As account-consent-run.ts: the wrapper for a login path without in_iframe=1, else the account flow.
        const wrapper = url.searchParams.get("in_iframe") !== "1" && /\/login\/?$/.test(url.pathname);
        await route.fulfill({ status: 200, contentType: "text/html", body: wrapper ? icimsWrapper : icimsFlow });
      } else if (url?.hostname === HCAPTCHA_HOST && url.pathname === "/captcha/v1/fixture/static/challenge.html") {
        await route.fulfill({ status: 200, contentType: "text/html", body: challenge });
      } else {
        await route.abort();
      }
    });
    const scenarios: Array<[string, (context: BrowserContext) => Promise<string[]>]> = [
      ["a-pre-click-relay", preClick],
      ["b-idle-timeout", timeout],
      ["c-after-click-restarted-wait", afterClick],
      ["d-watching-candidate-submit", watching],
      ["e-widget-token", widget],
      ["f-icims-account-step", (current) => icimsAccountStep(current, temp)],
      ["g-icims-idle-timeout", (current) => icimsIdleTimeout(current, temp)],
      ["h-lever-one-resubmit", leverResubmit],
      ["i-icims-disabled-after-captcha", (current) => icimsDisabledAfterCaptcha(current, temp)]
    ];
    for (const [name, run] of scenarios) {
      try {
        const notes = await run(context);
        results.push({ name, ok: notes.length === 0, notes });
      } catch (error) {
        results.push({ name, ok: false, notes: [error instanceof Error ? error.message : String(error)] });
      }
    }
    await context.tracing.stop().catch(() => undefined);
    await context.close();
  } finally {
    await browser?.close().catch(() => undefined);
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  const status = results.length > 0 && results.every((result) => result.ok) ? "passed" : "failed";
  const line = `CAPTCHA_HANDOFF_REPORT ${JSON.stringify({ schemaVersion: 1, status, scenarios: results })}`;
  if (status === "passed") {
    console.log(line);
  } else {
    console.error(line);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`CAPTCHA_HANDOFF_REPORT ${JSON.stringify({ schemaVersion: 1, status: "failed", scenarios: [], error: error instanceof Error ? error.message : String(error) })}`);
  process.exit(1);
});
