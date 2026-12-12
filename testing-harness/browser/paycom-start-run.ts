/**
 * Track 229: Paycom's "Getting You Started" step in real Chromium against the
 * routed, fictional fixtures/paycom-getting-you-started.html (the step's
 * labels, field ids, Confirm Email markup, and button text captured
 * 2026-11-28; the dialog container and every page after Continue To
 * Application modelled), served for
 * https://paycomonline.net/v4/ats/web.php/portal/0123456789abcdef0123456789abcdef/jobs/1000001.
 * Every host resolves to nothing (`--host-resolver-rules=MAP * ~NOTFOUND`),
 * every document is served by `context.route`, and every other request is
 * aborted, so no network is used; the data directory and SQLite databases are
 * temporary, and every name and value is fictional. Proves:
 * (1) `after=form`: an automatic start run follows Apply, types the saved
 *     legal first and last name and the email into both email boxes, clicks
 *     Continue To Application once (never Sign In, Create Account, the
 *     dialog's close, or Accept Cookies), fills the form behind it, and logs
 *     the pass (fails on the old code with the Track 77 wall);
 * (2)-(5) `after=password|code|captcha|stuck`: the run stops with the exact
 *     reason, no run saved, Continue clicked once, password and code boxes
 *     left empty;
 * (6) the screen reads "other" on the posting and "getting-started" once
 *     Apply opened the step; the hidden hCaptcha frames are not a challenge.
 *
 * Usage: pnpm test:browser:paycom-start
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { chromium, type Page } from "playwright-core";

import {
  AutomaticRunStopped,
  evaluateAndPersistMatch,
  getBrowserRuns,
  paycomStartPassedEvent,
  paycomStopReasons,
  prepareApplication,
  startBrowserRun
} from "@internship-agent/agent";
import { createApplicationPage, paycomStartSteps } from "@internship-agent/browser";
import {
  createDatabase,
  LOCAL_CANDIDATE_ID,
  listProjectEvidenceProfiles,
  reconcileProjectEvidence,
  registerGitHubRepository,
  reviewEvidenceClaim,
  saveCandidate,
  saveCandidateFact,
  seedDevelopmentData
} from "@internship-agent/db";

const PREFIX = "internship-agent-paycom-start-";
const EMAIL = "jordan@example.test";
const HOST = "paycomonline.net";
const PATH = "/v4/ats/web.php/portal/0123456789abcdef0123456789abcdef/jobs/1000001";
const POSTING = `https://${HOST}${PATH}`;
const STANDING = { acceptDataConsent: true, signAttestations: true };

type FixtureState = {
  continueClicks: number;
  signInClicks: number;
  createClicks: number;
  closeClicks: number;
  acceptCookieClicks: number;
  closeCookieClicks: number;
  submitClicks: number;
  values: { firstName: string | null; lastName: string | null; email: string | null; confirmEmail: string | null } | null;
};

type FactKey = "authorized_to_work" | "requires_sponsorship" | "available_start_date";

function saveFact(database: DatabaseSync, key: FactKey, scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting as an external application with fictional evidence and profile; prepared, not approved (automatic runs). */
function preparedJob(database: DatabaseSync): string {
  seedDevelopmentData(database);
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL'").run();
  saveFact(database, "authorized_to_work", { kind: "country", code: "US" }, true);
  saveFact(database, "requires_sponsorship", { kind: "country", code: "US" }, false);
  saveFact(database, "available_start_date", { kind: "global" }, "2027-06-01");
  const repository = registerGitHubRepository(database, {
    candidateId: LOCAL_CANDIDATE_ID, owner: "example", name: "evidence-demo", url: "https://github.com/example/evidence-demo",
    defaultBranch: "main", description: "Fixture evidence.", observedHeadSha: "sha-fixture"
  });
  const sha = "sha-fixture";
  reconcileProjectEvidence(database, {
    candidateId: LOCAL_CANDIDATE_ID, repositoryId: repository.id, name: "evidence-demo", summary: "Fixture project.", fullSnapshot: true,
    affectedPaths: ["README.md"],
    claims: [{
      kind: "technology", normalizedKey: "python", text: "Shipped Python services in production.", evidenceFingerprint: "tech-v1",
      evidence: [{
        kind: "readme", commitSha: sha, path: "README.md", startLine: 2, endLine: 2,
        sourceUrl: `https://github.com/example/evidence-demo/blob/${sha}/README.md#L2`, excerpt: "Python services in production.", excerptHash: "tech-excerpt-v1"
      }]
    }]
  });
  const tech = listProjectEvidenceProfiles(database, LOCAL_CANDIDATE_ID)[0]!.claims[0]!;
  if (!reviewEvidenceClaim(database, { claimId: tech.id, decision: "ALLOWED" })) throw new Error("the fixture evidence was not allowed");
  const row = database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string };
  database.prepare("UPDATE jobs SET application_type = 'EXTERNAL_ATS' WHERE id = ?").run(row.id);
  evaluateAndPersistMatch(row.id, { database, candidateId: LOCAL_CANDIDATE_ID });
  prepareApplication(row.id, { database });
  saveCandidate(database, LOCAL_CANDIDATE_ID, {
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: "+1 555 0100", addressCountry: "United States"
  });
  return row.id;
}

// Module scope, so a scenario that throws still reports the failures of the scenarios before it.
const failures: string[] = [];

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  let scenarios = 0;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const fixture = readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", "paycom-getting-you-started.html"), "utf8");
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && request.resourceType() === "document" && url.hostname === HOST && url.pathname === PATH) {
        await route.fulfill({ status: 200, contentType: "text/html", body: fixture });
        return;
      }
      await route.abort();
    });

    // The run closes its page; the kept tab stays open so its fixture state can be read after the run.
    const tabs: Page[] = [];
    const openPage = async (url: string) => {
      const tab = await context.newPage();
      tabs.push(tab);
      await tab.goto(url);
      return { ...createApplicationPage(tab), close: async () => undefined };
    };
    const renderPdf = async (_html: string, outputPath: string) => {
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, "%PDF-1.7\n% fixture resume\n%%EOF\n");
      return { pages: 1 };
    };
    const fixtureState = async (tab: Page | undefined): Promise<FixtureState | null> => tab
      ? tab.evaluate(() => (window as unknown as { __paycom?: FixtureState }).__paycom ?? null).catch(() => null)
      : null;
    const boxValue = async (tab: Page | undefined, id: string): Promise<string | null> => tab
      ? tab.evaluate((selector) => (document.getElementById(selector) as HTMLInputElement | null)?.value ?? null, id).catch(() => null)
      : null;
    const closeTabs = async () => { for (const tab of tabs.splice(0)) await tab.close(); };
    let databases = 0;
    const fresh = () => {
      databases += 1;
      const database = createDatabase(join(temp, `db-${databases}.sqlite`));
      const dataDir = join(temp, `data-${databases}`);
      return { database, jobId: preparedJob(database), dataDir };
    };
    const start = (setup: ReturnType<typeof fresh>, after: string) => startBrowserRun(setup.jobId, `${POSTING}?after=${after}`, {
      database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, voiceDrafter: null, pauseReviewer: null, automatic: true,
      standingConsent: STANDING
    });
    const caught = async (work: Promise<unknown>): Promise<Error | null> => {
      try {
        await work;
        return null;
      } catch (error) {
        return error instanceof Error ? error : new Error(String(error));
      }
    };
    const events = (database: DatabaseSync, jobId: string) =>
      (database.prepare("SELECT detail FROM application_events WHERE job_id = ? ORDER BY rowid").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");
    const untouched = (state: FixtureState | null) => state !== null
      && state.signInClicks === 0 && state.createClicks === 0 && state.closeClicks === 0 && state.acceptCookieClicks === 0 && state.submitClicks === 0;
    const typedOnce = (state: FixtureState | null) => state?.continueClicks === 1
      && JSON.stringify(state.values) === JSON.stringify({ firstName: "Jordan", lastName: "Rivera", email: EMAIL, confirmEmail: EMAIL });

    // (1) The step taken and the form behind it filled.
    scenarios += 1;
    {
      const setup = fresh();
      const error = await caught(start(setup, "form"));
      const tab = tabs.at(-1);
      const state = await fixtureState(tab);
      check(error === null, `(1) stop: ${error?.message ?? ""}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 1, "(1) no run was saved");
      check(typedOnce(state), `(1) state ${JSON.stringify(state)}`);
      check(untouched(state), `(1) other clicks ${JSON.stringify(state)}`);
      check(await boxValue(tab, "app-first") === "Jordan" && await boxValue(tab, "app-last") === "Rivera" && await boxValue(tab, "app-email") === EMAIL,
        "(1) the form behind the step was not filled with the saved name and email");
      const details = events(setup.database, setup.jobId);
      check(details.filter((detail) => detail === paycomStartPassedEvent(HOST)).length === 1, "(1) the pass was not logged once");
      check(!details.some((detail) => detail.includes(EMAIL)), "(1) an event carries the email");
      await closeTabs();
      setup.database.close();
    }

    // (2)-(5) A password box, a code box, a visible hCaptcha, and a dialog that stays each stop with their reason.
    const stops: Array<[string, string, string]> = [
      ["2", "password", paycomStopReasons.account(HOST)],
      ["3", "code", paycomStopReasons.code(HOST)],
      ["4", "captcha", paycomStopReasons.captchaAfter(HOST)],
      ["5", "stuck", paycomStopReasons.stuck(HOST)]
    ];
    for (const [number, after, reason] of stops) {
      scenarios += 1;
      const setup = fresh();
      const error = await caught(start(setup, after));
      const tab = tabs.at(-1);
      const state = await fixtureState(tab);
      check(error instanceof AutomaticRunStopped && error.message === reason, `(${number}) stop: ${error?.message ?? "none"}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 0, `(${number}) a run was saved`);
      check(typedOnce(state), `(${number}) state ${JSON.stringify(state)}`);
      check(untouched(state), `(${number}) other clicks ${JSON.stringify(state)}`);
      if (after === "password") check(await boxValue(tab, "password") === "" && await boxValue(tab, "confirmPassword") === "", "(2) a password box was typed into");
      if (after === "code") check(await boxValue(tab, "verificationCode") === "", "(3) the code box was typed into");
      await closeTabs();
      setup.database.close();
    }

    // (6) The screen on the posting and on the step; hidden hCaptcha frames are not a challenge.
    scenarios += 1;
    {
      const tab = await context.newPage();
      tabs.push(tab);
      await tab.goto(`${POSTING}?after=form`);
      const steps = paycomStartSteps(tab);
      const before = await steps.screen();
      await tab.locator("#apply").click();
      await tab.locator("#confirmEmail").waitFor({ state: "visible", timeout: 10_000 });
      const shown = await steps.screen();
      check(before === "other" && shown === "getting-started", `(6) screens ${before} then ${shown}`);
      await closeTabs();
    }

    await context.close();
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`PAYCOM_START_REPORT {"status":"failed","scenarios":${scenarios},"failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`PAYCOM_START_REPORT {"status":"passed","scenarios":${scenarios}}`);
}

main().catch((error) => {
  console.error(`PAYCOM_START_REPORT {"status":"failed","failures":${JSON.stringify([...failures, error instanceof Error ? error.stack ?? error.message : String(error)])}}`);
  process.exit(1);
});
