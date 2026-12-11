/**
 * Track 210: SmartRecruiters' one-click application in real Chromium against
 * the routed, fictional, MODELLED fixtures/smartrecruiters-oneclick.html
 * (spl-* web components with open shadow roots; light DOM from LLNL's
 * 2026-11-27 stop capture, shadow templates from SmartRecruiters' public
 * one-click bundles; never captured whole, so fixture: modelled), served for
 * https://jobs.smartrecruiters.com/oneclick-ui/company/FixtureCo/publication/<uuid>,
 * one publication per scenario. Every host resolves to nothing
 * (`--host-resolver-rules=MAP * ~NOTFOUND`), every document is served by
 * `context.route`, and every other request is aborted, so no network is
 * used; the data directory and SQLite databases are temporary, and every name
 * and value is fictional. Proves:
 * (a) the page adapter reads the one-click fields inside the shadow roots
 *     (sr- refs: First name, Last name, Email, Confirm your email, City as a
 *     type-ahead, Phone number as tel, Resume as a required file, Message to
 *     the Hiring Team, LinkedIn, Website) and never the Easy Apply box or
 *     "Apply With Indeed";
 * (b) an automatic run fills page 1 (names, both emails, City's suggestion,
 *     the resume in the resume box, never the Easy Apply box), clicks Next
 *     once, and waits at the screening page's Submit for the candidate's
 *     approval, with SmartRecruiters suggested, unconfirmed, and blocked from
 *     the auto-submit policy; Submit and "Apply With Indeed" are never
 *     clicked;
 * (c) the auto-submit policy's approval of that run is refused naming
 *     SmartRecruiters, with no approval saved and nothing clicked;
 * (d) the candidate's confirmation and approval reopen the one-click address,
 *     walk it again, click the footer Submit once (never Back or "Apply With
 *     Indeed"), and record the run as submitted with the success page's text;
 * (e) `screening=0`: page 1 shows Submit, and the automatic run waits there
 *     with no Next or Submit click;
 * (f) `experience=required`: a required Experience section with no entry
 *     pauses the run on page 1 (`step-1::unread-question-sr-experience`) with
 *     no Next click;
 * (g) `radio=1`: a required radio question the agent does not read pauses the
 *     run on page 2 (an `unread-question-sr-` field) with no Submit click;
 * (h) DataDome's page on the one-click address still stops the run with the
 *     challenge reason, nothing typed and no run saved.
 *
 * Usage: pnpm test:browser:smartrecruiters-oneclick
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { chromium, type Page } from "playwright-core";

import {
  approveRunSubmission,
  approveRunSubmissionAutomatically,
  AutomaticRunStopped,
  confirmRunAts,
  evaluateAndPersistMatch,
  getBrowserRuns,
  prepareApplication,
  startBrowserRun,
  submitBrowserRun
} from "@internship-agent/agent";
import { createApplicationPage, type RawControl } from "@internship-agent/browser";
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
import { autoSubmitBlockers } from "@internship-agent/domain";

const PREFIX = "internship-agent-smartrecruiters-oneclick-";
const EMAIL = "jordan@example.test";
const STANDING = { acceptDataConsent: true, signAttestations: true };
const ONE_CLICK = "https://jobs.smartrecruiters.com/oneclick-ui/company/FixtureCo/publication/";

type AppState = {
  values: Record<string, string>;
  nextClicks: number;
  submitClicks: number;
  backClicks: number;
  indeedClicks: number;
  easyApplyUploads: number;
  resumeName: string;
};

type FactKey = "authorized_to_work" | "requires_sponsorship" | "available_start_date";

function saveFact(database: DatabaseSync, key: FactKey, scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting as an external application with fictional evidence, profile, and saved answers; prepared, not approved (automatic runs). */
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
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: "+1 555 0100",
    addressCity: "Seattle", addressRegion: "WA", addressCountry: "United States"
  });
  return row.id;
}

/** SmartRecruiters' DataDome page as the agent's browser saw it (site-navigation-run.ts DATADOME_PAGE). */
const DATADOME_PAGE = `<!doctype html><html><head><title>smartrecruiters.com</title></head><body style="margin:0">
  <iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=FIXTURE" title="DataDome CAPTCHA" width="100%" height="600" frameborder="0"></iframe></body></html>`;

// Module scope, so a scenario that throws still reports the failures of the scenarios before it.
const failures: string[] = [];

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  let scenarios = 0;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const page = readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", "smartrecruiters-oneclick.html"), "utf8");
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && request.resourceType() === "document" && url.hostname === "jobs.smartrecruiters.com" && url.pathname.startsWith("/oneclick-ui/company/FixtureCo/publication/")) {
        await route.fulfill({ status: 200, contentType: "text/html", body: url.searchParams.get("datadome") === "1" ? DATADOME_PAGE : page });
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
    const appState = async (tab: Page | undefined): Promise<AppState | null> => tab
      ? tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-sr-oneclick:" + location.pathname) || "null") as AppState | null).catch(() => null)
      : null;
    const closeTabs = async () => { for (const tab of tabs.splice(0)) await tab.close(); };
    let databases = 0;
    const fresh = () => {
      databases += 1;
      const database = createDatabase(join(temp, `db-${databases}.sqlite`));
      const dataDir = join(temp, `data-${databases}`);
      return { database, jobId: preparedJob(database), dataDir };
    };
    const address = (n: number, query = "") => `${ONE_CLICK}00000000-0000-4000-8000-${String(n).padStart(12, "0")}?dcr_ci=FixtureCo${query}`;
    const start = (setup: ReturnType<typeof fresh>, url: string) => startBrowserRun(setup.jobId, url, {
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
    const pauses = (run: { pauses: Array<{ fieldId: string; status: string; question: string }> }) =>
      run.pauses.filter((pause) => pause.status === "open").map((pause) => `${pause.fieldId}: ${pause.question}`).join(" | ");
    const openIds = (run: { pauses: Array<{ fieldId: string; status: string }> }) => run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId);

    // (a) The adapter reads the one-click fields inside the shadow roots, never the Easy Apply box or Apply With Indeed.
    scenarios += 1;
    {
      const tab = await context.newPage();
      await tab.goto(address(1));
      const adapter = createApplicationPage(tab);
      let controls: RawControl[] = [];
      for (let attempt = 0; attempt < 20 && controls.length === 0; attempt += 1) {
        controls = (await adapter.collectControls()).filter((control) => (control.ref ?? "").startsWith("sr-"));
        if (controls.length === 0) await tab.waitForTimeout(100);
      }
      const byLabel = new Map(controls.map((control) => [control.label, control]));
      for (const label of ["First name", "Last name", "Email", "Confirm your email", "City", "Phone number", "Resume", "Message to the Hiring Team", "LinkedIn", "Website"]) {
        check(byLabel.has(label), `(a) no sr- control labelled ${label} (read: ${controls.map((control) => `${control.ref}=${control.label}`).join(", ")})`);
      }
      check(byLabel.get("City")?.widget === "autocomplete", `(a) City widget ${byLabel.get("City")?.widget}`);
      check(byLabel.get("Phone number")?.type === "tel", `(a) Phone type ${byLabel.get("Phone number")?.type}`);
      check(byLabel.get("Resume")?.type === "file" && byLabel.get("Resume")?.required === true, `(a) Resume ${JSON.stringify(byLabel.get("Resume"))}`);
      check(byLabel.get("First name")?.required === true && byLabel.get("LinkedIn")?.required === false, "(a) required flags");
      check(byLabel.get("Resume")?.ref === "sr-resume-upload", `(a) Resume ref ${byLabel.get("Resume")?.ref}`);
      check(controls.filter((control) => control.type === "file").length === 1, `(a) file controls ${controls.filter((control) => control.type === "file").map((control) => control.ref).join(", ")}`);
      check(!controls.some((control) => /indeed|easy apply|apply-with-resume/i.test(`${control.label} ${control.ref}`)), "(a) the Easy Apply box or Apply With Indeed was read");
      check(controls.every((control) => control.id === undefined && control.name === undefined), "(a) an sr- control carries an id or a name");
      check(controls.every((control) => control.type !== "unread-question"), `(a) unread questions ${controls.filter((control) => control.type === "unread-question").map((control) => control.id).join(", ")}`);
      await tab.close();
    }

    // (b), (c), and (d): an automatic run waits at Submit; the policy is refused; the candidate's approval submits it.
    scenarios += 3;
    {
      const setup = fresh();
      const url = address(2);
      const report = await start(setup, url);
      const state = await appState(tabs.at(-1));
      check(report.run.status === "awaiting-approval", `(b) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      check(report.run.decisions.every((decision) => decision.fieldId.startsWith("step-")), `(b) decision ids ${report.run.decisions.map((decision) => decision.fieldId).join(", ")}`);
      check(state?.values["first-name-input"] === "Jordan" && state.values["last-name-input"] === "Rivera", `(b) names ${JSON.stringify(state?.values)}`);
      check(state?.values["email-input"] === EMAIL && state.values["confirm-email-input"] === EMAIL, `(b) emails ${JSON.stringify(state?.values)}`);
      check(state?.values["location-autocomplete"] === "Seattle, WA, USA", `(b) City ${state?.values["location-autocomplete"]}`);
      check((state?.values["spl-form-element_5"] ?? "").replace(/\D/g, "").endsWith("5550100"), `(b) phone ${state?.values["spl-form-element_5"]}`);
      check(!state?.values["linkedin-input"] && !state?.values["website-input"] && !state?.values["hiring-manager-message-input"], `(b) optional boxes with no saved answer were typed into ${JSON.stringify(state?.values)}`);
      check((state?.resumeName ?? "").length > 0 && state?.values["resume-upload"] === state?.resumeName, `(b) resume ${state?.resumeName}`);
      check(state?.easyApplyUploads === 0 && state.indeedClicks === 0, `(b) Easy Apply uploads ${state?.easyApplyUploads}, Indeed clicks ${state?.indeedClicks}`);
      check(state?.nextClicks === 1 && state.submitClicks === 0 && state.backClicks === 0, `(b) clicks ${JSON.stringify(state)}`);
      check(report.run.applicationUrl === url, `(b) saved address ${report.run.applicationUrl}`);
      check(report.run.suggestedAtsKind === "smartrecruiters" && !report.run.atsConfirmed, `(b) site type ${report.run.suggestedAtsKind} confirmed ${report.run.atsConfirmed}`);
      const blockers = autoSubmitBlockers(report.run);
      check(blockers.some((blocker) => blocker.includes("SmartRecruiters")), `(b) blockers ${blockers.join(" | ")}`);

      const refused = await caught(Promise.resolve().then(() => approveRunSubmissionAutomatically(report.run.id, ["fixture"], { database: setup.database })));
      const afterPolicy = getBrowserRuns(setup.jobId, setup.database).find((run) => run.id === report.run.id);
      check(refused !== null && refused.message.includes("SmartRecruiters"), `(c) policy approval: ${refused?.message ?? "accepted"}`);
      check(afterPolicy?.submissionApprovedAt === null && afterPolicy.suggestedAtsKind === "smartrecruiters", `(c) run approved ${afterPolicy?.submissionApprovedAt}, site ${afterPolicy?.suggestedAtsKind}`);
      check((await appState(tabs.at(-1)))?.submitClicks === 0, "(c) Submit was clicked");

      confirmRunAts(report.run.id, "smartrecruiters", { database: setup.database });
      approveRunSubmission(report.run.id, undefined, { database: setup.database });
      const before = tabs.length;
      const outcome = await caught(submitBrowserRun(report.run.id, {
        database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, applicationRecord: null,
        submitWait: { timeoutMs: 10_000, pollMs: 200 }, standingConsent: STANDING
      }));
      const submitTab = tabs.at(-1);
      const submitState = await appState(submitTab);
      const after = getBrowserRuns(setup.jobId, setup.database).find((run) => run.id === report.run.id);
      check(tabs.length === before + 1 && submitTab?.url() === url, `(d) the submit opened ${tabs.length - before} tab(s) at ${submitTab?.url()}`);
      check(outcome === null && after?.status === "submitted" && (after.confirmationText ?? "").includes("Application submitted"),
        `(d) ${after?.status}: ${outcome?.message ?? after?.confirmationText}`);
      check(submitState?.submitClicks === 1 && submitState.indeedClicks === 0 && submitState.backClicks === 0 && submitState.easyApplyUploads === 0,
        `(d) clicks ${JSON.stringify(submitState)}`);
      await closeTabs();
      setup.database.close();
    }

    // (e) screening=0: page 1 shows Submit; the run waits there with no Next or Submit click.
    scenarios += 1;
    {
      const setup = fresh();
      const report = await start(setup, address(3, "&screening=0"));
      const state = await appState(tabs.at(-1));
      check(report.run.status === "awaiting-approval", `(e) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      check(state?.nextClicks === 0 && state.submitClicks === 0 && state.indeedClicks === 0, `(e) clicks ${JSON.stringify(state)}`);
      check(state?.values["location-autocomplete"] === "Seattle, WA, USA" && (state.resumeName ?? "").length > 0, `(e) state ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    // (f) experience=required: a required Experience section with no entry pauses page 1 with no Next click.
    scenarios += 1;
    {
      const setup = fresh();
      const report = await start(setup, address(4, "&experience=required"));
      const state = await appState(tabs.at(-1));
      const open = openIds(report.run);
      check(report.run.status === "paused-needs-input" && open.includes("step-1::unread-question-sr-experience"), `(f) run ${report.run.status}, open ${open.join(", ")}`);
      check(open.length === 1, `(f) open pauses ${pauses(report.run)}`);
      check(state?.nextClicks === 0 && state.submitClicks === 0, `(f) clicks ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    // (g) radio=1: a required radio question the agent does not read pauses page 2 with no Submit click.
    scenarios += 1;
    {
      const setup = fresh();
      const report = await start(setup, address(5, "&radio=1"));
      const state = await appState(tabs.at(-1));
      const open = openIds(report.run);
      check(report.run.status === "paused-needs-input" && open.length === 1 && open[0]!.startsWith("step-2::unread-question-sr-"), `(g) run ${report.run.status}, open ${open.join(", ")}`);
      check(state?.nextClicks === 1 && state.submitClicks === 0, `(g) clicks ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    // (h) DataDome on the one-click address: today's challenge stop, nothing typed, no run saved.
    scenarios += 1;
    {
      const setup = fresh();
      const error = await caught(start(setup, address(6, "&datadome=1")));
      const state = await appState(tabs.at(-1));
      check(error instanceof AutomaticRunStopped && /showed .*; the agent never solves CAPTCHAs, so start this application yourself\./.test(error.message), `(h) stop: ${error?.message ?? "none"}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 0, "(h) a run was saved");
      check(state === null || Object.keys(state.values).length === 0, `(h) state ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    await context.close();
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`SMARTRECRUITERS_ONECLICK_REPORT {"status":"failed","scenarios":${scenarios},"failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`SMARTRECRUITERS_ONECLICK_REPORT {"status":"passed","scenarios":${scenarios}}`);
}

main().catch((error) => {
  console.error(`SMARTRECRUITERS_ONECLICK_REPORT {"status":"failed","failures":${JSON.stringify([...failures, error instanceof Error ? error.stack ?? error.message : String(error)])}}`);
  process.exit(1);
});
