/**
 * Track 115: iCIMS's application after the account step, in real Chromium
 * against routed fictional pages: the career-site wrapper and account step
 * (testing-harness/browser/fixtures/icims-account-frame.html and
 * icims-account.html) and the modelled application behind it
 * (fixtures/icims-application.html: Candidate Profile with a resume upload,
 * Questions, Voluntary Self-Identification, Review and Submit, and a
 * confirmation page), served on careers-fixtureapp<N>.icims.com hosts, one
 * per scenario. Every host resolves to nothing
 * (`--host-resolver-rules=MAP * ~NOTFOUND`), every document is served by
 * `context.route`, and every other request is aborted, so no network is
 * used; the data directory, SQLite database, and iCIMS accounts file are
 * temporary, and every name and value is fictional. No iCIMS application
 * page was ever captured, so the application is modelled (fixture:
 * modelled). Proves:
 * (a) an automatic run in the career site's content frame creates the
 *     account, then fills the profile (resume uploaded, no upload-source
 *     button clicked), the questions, the saved self-identification answers,
 *     and the certification and signature, and waits at the submit page with
 *     no auto-submit blocker; Submit and Finish Later are never clicked;
 * (b) that run under the auto-submit policy is reopened at the account step,
 *     signed in with the saved password (no second account), walked again,
 *     and clicked once on Submit, then held as a possible submission (failed,
 *     approval kept, evidence saved, never marked submitted);
 * (c) on a fresh host, the candidate's confirmation and approval submit the
 *     run with one Submit click, and the confirmation read in the content
 *     frame is recorded;
 * (d) a question no saved answer covers (`unknown=1`) pauses the run on the
 *     questions page with no Next click there; the candidate's one-run
 *     answer and a continue reach the submit page;
 * (e) a forms-packet page in a nested frame from another host (`packet=1`)
 *     stops the run naming the nested frame, with no run saved, nothing
 *     chosen on the self-identification page, and nothing clicked in the
 *     packet;
 * (f) iCIMS's already-applied notice (`applied=1`) stops the run with
 *     nothing typed in the application;
 * (g) the account step and application opened without the wrapper
 *     (`/login?in_iframe=1` as the start address) are walked to the submit
 *     page too;
 * (h) round 2, profile-submit: a submit page showing "Submit Profile" before
 *     the final "Submit Application" (`profilesubmit=1`) stops the run
 *     naming both controls, with no run saved and neither clicked (the
 *     round-1 walk saved it as the submit page, and the generic first
 *     submit-word pick would have clicked "Submit Profile");
 * (i) round 2, button-submit: a final "Submit" drawn as an
 *     input[type=button] beside "Finish Later", the page's only
 *     input[type=submit] (`buttonsubmit=1`), is the control the candidate's
 *     approved submit clicks, once, and the confirmation is recorded; Finish
 *     Later is never clicked (the round-1 click took the generic pick, which
 *     falls back to the only input[type=submit], Finish Later).
 *
 * Usage: pnpm test:browser:icims-application
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { chromium, type Page } from "playwright-core";

import {
  answerRunPause,
  approveRunSubmission,
  approveRunSubmissionAutomatically,
  AutomaticRunStopped,
  confirmRunAts,
  continueBrowserRun,
  evaluateAndPersistMatch,
  getBrowserRuns,
  getIcimsAccount,
  prepareApplication,
  readSubmitEvidence,
  startBrowserRun,
  submitBrowserRun,
  type IcimsAccountRuntime
} from "@internship-agent/agent";
import { createApplicationPage, SubmissionUnverified } from "@internship-agent/browser";
import {
  createDatabase,
  getJobPosting,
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

const PREFIX = "internship-agent-icims-application-";
const EMAIL = "jordan@example.test";
const STANDING = { acceptDataConsent: true, signAttestations: true };
const QUESTION = "step-2::q_team";

type AppState = {
  values: Record<string, Record<string, string>>;
  nextClicks: number;
  finishLaterClicks: number;
  submitClicks: number;
  submitProfileClicks: number;
  uploadSourceClicks: number;
  resumeName: string;
};
type AccountState = { creates: number; signIns: number };

type FactKey = "authorized_to_work" | "requires_sponsorship" | "available_start_date" | "eeo_gender" | "eeo_veteran_status";

function saveFact(database: DatabaseSync, key: FactKey, scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting as an external application with fictional evidence, profile, saved answers, and saved self-identification answers; prepared, not approved (automatic runs). */
function preparedJob(database: DatabaseSync): string {
  seedDevelopmentData(database);
  database.prepare("UPDATE job_requirements SET extraction = 'MODEL'").run();
  saveFact(database, "authorized_to_work", { kind: "country", code: "US" }, true);
  saveFact(database, "requires_sponsorship", { kind: "country", code: "US" }, false);
  saveFact(database, "available_start_date", { kind: "global" }, "2027-06-01");
  saveFact(database, "eeo_gender", { kind: "global" }, "female");
  saveFact(database, "eeo_veteran_status", { kind: "global" }, "protected_veteran");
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

/** A forms-packet page on another host (as iCIMS's #icims_formFrame draws one): Save as Draft and Submit, each counted. */
const PACKET = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Forms</title></head><body>
<!-- Track 115: a fictional forms-packet page (modelled on public reports of iCIMS's packet forms; not captured). -->
<form id="packet" action="#"><p>Fixture Robotics Application Acknowledgement</p>
<label for="ack_name">Full name</label><input type="text" id="ack_name" name="ack_name">
<input type="submit" name="draft" value="Save as Draft"> <input type="submit" name="send" value="Submit"></form>
<script>
  window.packetClicks = 0;
  document.getElementById("packet").addEventListener("submit", function (event) { event.preventDefault(); window.packetClicks += 1; });
</script></body></html>`;

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  let scenarios = 0;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const account = fixture("icims-account.html");
    const wrapper = fixture("icims-account-frame.html");
    const application = fixture("icims-application.html");
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && request.resourceType() === "document") {
        let body: string | null = null;
        if (/^careers-fixtureapp\d*\.icims\.com$/.test(url.hostname)) {
          if (/\/login\/?$/.test(url.pathname)) body = url.searchParams.get("in_iframe") === "1" ? account : wrapper;
          else if (/\/(?:candidate|questions|eeo|submit|confirmation)\/?$/.test(url.pathname)) body = application;
        } else if (url.hostname === "forms-fixtureapp.icims.com") {
          body = PACKET;
        }
        if (body !== null) {
          await route.fulfill({ status: 200, contentType: "text/html", body });
          return;
        }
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
      ? tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-icims-application") || "null") as AppState | null).catch(() => null)
      : null;
    const accountState = async (tab: Page | undefined): Promise<AccountState | null> => tab
      ? tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-icims-state") || "null") as AccountState | null).catch(() => null)
      : null;
    const closeTabs = async () => { for (const tab of tabs.splice(0)) await tab.close(); };
    let databases = 0;
    const fresh = () => {
      databases += 1;
      const database = createDatabase(join(temp, `db-${databases}.sqlite`));
      const dataDir = join(temp, `data-${databases}`);
      const accounts: IcimsAccountRuntime = { email: EMAIL, file: join(dataDir, "config", "icims-accounts.json"), mailbox: null, accountWait: { timeoutMs: 8_000, pollMs: 100 } };
      return { database, jobId: preparedJob(database), dataDir, accounts };
    };
    const framed = (host: string, query = "") => `https://${host}/jobs/9101/intern/login?fixture=new${query}`;
    const start = (setup: ReturnType<typeof fresh>, url: string) => startBrowserRun(setup.jobId, url, {
      database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, voiceDrafter: null, pauseReviewer: null, automatic: true,
      icimsAccounts: setup.accounts, standingConsent: STANDING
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

    // (a) and (b): framed, a new account, walked to the submit page; then the policy's submit.
    scenarios += 2;
    {
      const host = "careers-fixtureapp1.icims.com";
      const setup = fresh();
      const report = await start(setup, framed(host));
      const tab = tabs.at(-1);
      const state = await appState(tab);
      check(report.run.status === "awaiting-approval", `(a) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      check(report.run.decisions.every((decision) => decision.fieldId.startsWith("step-")), `(a) decision ids ${report.run.decisions.map((decision) => decision.fieldId).join(", ")}`);
      check(report.run.suggestedAtsKind === "icims" && !report.run.atsConfirmed, `(a) site type ${report.run.suggestedAtsKind} confirmed ${report.run.atsConfirmed}`);
      check(autoSubmitBlockers(report.run).length === 0, `(a) blockers ${autoSubmitBlockers(report.run).join(" | ")}`);
      check(getIcimsAccount(setup.accounts.file, host)?.account === "created", `(a) account ${getIcimsAccount(setup.accounts.file, host)?.account}`);
      check(state?.values.candidate?.["PersonProfileFields.FirstName"] === "Jordan" && state.values.candidate?.["PersonProfileFields.LastName"] === "Rivera",
        `(a) profile values ${JSON.stringify(state?.values.candidate)}`);
      check((state?.resumeName ?? "").length > 0 && state?.uploadSourceClicks === 0, `(a) resume ${state?.resumeName}, upload-source clicks ${state?.uploadSourceClicks}`);
      check(state?.values.questions?.q_authorized === "Yes" && state.values.questions?.q_sponsorship === "No", `(a) questions ${JSON.stringify(state?.values.questions)}`);
      check(state?.values.eeo?.eeo_gender === "Female", `(a) self-identification ${JSON.stringify(state?.values.eeo)}`);
      check(state?.nextClicks === 3 && state.submitClicks === 0 && state.finishLaterClicks === 0, `(a) clicks ${JSON.stringify(state)}`);
      check(/\/submit\?/.test(tab?.frame({ name: "icims_content_iframe" })?.url() ?? ""), `(a) the frame ended at ${tab?.frame({ name: "icims_content_iframe" })?.url()}`);
      check(/\/login\?/.test(tab?.url() ?? ""), `(a) the top page left the wrapper (${tab?.url()})`);

      approveRunSubmissionAutomatically(report.run.id, ["fixture"], { database: setup.database });
      const before = tabs.length;
      const error = await caught(submitBrowserRun(report.run.id, {
        database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, applicationRecord: null, policyApproval: true,
        submitWait: { timeoutMs: 10_000, pollMs: 200 }, icimsAccounts: setup.accounts, standingConsent: STANDING
      }));
      const submitTab = tabs.at(-1);
      const submitState = await appState(submitTab);
      const accounts = await accountState(submitTab);
      check(tabs.length === before + 1, `(b) the submit opened ${tabs.length - before} tab(s)`);
      check(error instanceof SubmissionUnverified, `(b) error: ${error?.message ?? "none"}`);
      check(submitState?.submitClicks === 1 && submitState.finishLaterClicks === 0 && submitState.uploadSourceClicks === 0, `(b) clicks ${JSON.stringify(submitState)}`);
      check(accounts?.creates === 1 && accounts.signIns === 1, `(b) account ${JSON.stringify(accounts)}`);
      const after = getBrowserRuns(setup.jobId, setup.database).find((run) => run.id === report.run.id);
      check(after?.status === "failed" && !!after.submissionApprovedAt && after.confirmationText === null, `(b) run ${after?.status}, approved ${after?.submissionApprovedAt}, confirmation ${after?.confirmationText}`);
      check(getJobPosting(setup.database, setup.jobId)?.status !== "SUBMITTED", `(b) job status ${getJobPosting(setup.database, setup.jobId)?.status}`);
      check(after ? readSubmitEvidence(setup.dataDir, after).length > 0 : false, "(b) no possible-submission evidence");
      await closeTabs();
      setup.database.close();
    }

    // (c) A fresh host, the candidate's approval: one Submit click, the frame's confirmation recorded.
    scenarios += 1;
    {
      const host = "careers-fixtureapp2.icims.com";
      const setup = fresh();
      const report = await start(setup, framed(host));
      check(report.run.status === "awaiting-approval", `(c) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      confirmRunAts(report.run.id, "icims", { database: setup.database });
      approveRunSubmission(report.run.id, undefined, { database: setup.database });
      const submitted = await submitBrowserRun(report.run.id, {
        database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, applicationRecord: null,
        submitWait: { timeoutMs: 10_000, pollMs: 200 }, icimsAccounts: setup.accounts, standingConsent: STANDING
      });
      const submitState = await appState(tabs.at(-1));
      check(submitted.status === "submitted" && (submitted.confirmationText ?? "").includes("Thank you for applying"), `(c) ${submitted.status}: ${submitted.confirmationText}`);
      check(submitState?.submitClicks === 1 && submitState.finishLaterClicks === 0, `(c) clicks ${JSON.stringify(submitState)}`);
      await closeTabs();
      setup.database.close();
    }

    // (d) An unknown question pauses on the questions page; the answer and a continue reach the submit page.
    scenarios += 1;
    {
      const host = "careers-fixtureapp3.icims.com";
      const setup = fresh();
      const report = await start(setup, framed(host, "&unknown=1"));
      const state = await appState(tabs.at(-1));
      const open = report.run.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId);
      check(report.run.status === "paused-needs-input" && open.length === 1 && open[0] === QUESTION, `(d) start ${report.run.status}, open ${open.join(", ")}`);
      check(state?.nextClicks === 1 && state.submitClicks === 0, `(d) start clicks ${JSON.stringify(state)}`);
      await answerRunPause(report.run.id, QUESTION, "Fixture Robotics", false, { database: setup.database });
      const continued = await continueBrowserRun(report.run.id, {
        database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, voiceDrafter: null, pauseReviewer: null, icimsAccounts: setup.accounts, standingConsent: STANDING
      });
      const after = await appState(tabs.at(-1));
      const accounts = await accountState(tabs.at(-1));
      check(continued.run.status === "awaiting-approval", `(d) continue ${continued.run.status} (pauses ${pauses(continued.run)})`);
      check(after?.values.questions?.q_team === "Fixture Robotics" && after.submitClicks === 0, `(d) continue state ${JSON.stringify(after)}`);
      check(accounts?.creates === 1 && accounts.signIns === 1, `(d) account ${JSON.stringify(accounts)}`);
      await closeTabs();
      setup.database.close();
    }

    // (e) A forms packet in a nested frame from another host: stopped naming it, nothing chosen, nothing clicked there.
    scenarios += 1;
    {
      const host = "careers-fixtureapp4.icims.com";
      const setup = fresh();
      const error = await caught(start(setup, framed(host, "&packet=1")));
      const tab = tabs.at(-1);
      const state = await appState(tab);
      const packet = tab?.frames().find((frame) => frame.url().startsWith("https://forms-fixtureapp.icims.com/"));
      const packetClicks = packet ? await packet.evaluate(() => (window as unknown as { packetClicks: number }).packetClicks).catch(() => -1) : -1;
      check(error instanceof AutomaticRunStopped && error.message.includes("nested frame from forms-fixtureapp.icims.com"), `(e) stop: ${error?.message ?? "none"}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 0, "(e) a run was saved");
      check(state?.values.eeo === undefined && state?.nextClicks === 2 && state.submitClicks === 0, `(e) state ${JSON.stringify(state)}`);
      check(packetClicks === 0, `(e) packet clicks ${packetClicks}`);
      await closeTabs();
      setup.database.close();
    }

    // (f) iCIMS's already-applied notice: stopped, nothing typed in the application.
    scenarios += 1;
    {
      const host = "careers-fixtureapp5.icims.com";
      const setup = fresh();
      const error = await caught(start(setup, framed(host, "&applied=1")));
      const tab = tabs.at(-1);
      const state = await appState(tab);
      const typed = await tab?.frame({ name: "icims_content_iframe" })?.evaluate(() =>
        Array.from(document.querySelectorAll("input[type=text]")).filter((input) => (input as HTMLInputElement).id !== "PersonProfileFields.Email").some((input) => (input as HTMLInputElement).value !== ""));
      check(error instanceof AutomaticRunStopped && error.message.includes("already submitted"), `(f) stop: ${error?.message ?? "none"}`);
      check(typed === false, "(f) a box was typed into");
      check(state?.nextClicks === 0 && state.submitClicks === 0, `(f) state ${JSON.stringify(state)}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 0, "(f) a run was saved");
      await closeTabs();
      setup.database.close();
    }

    // (g) Without the wrapper: the account step and the application in the page itself.
    scenarios += 1;
    {
      const host = "careers-fixtureapp6.icims.com";
      const setup = fresh();
      const report = await start(setup, `https://${host}/jobs/9101/intern/login?in_iframe=1&fixture=new`);
      const tab = tabs.at(-1);
      const state = await appState(tab);
      check(report.run.status === "awaiting-approval", `(g) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      check(/\/submit\?/.test(tab?.url() ?? ""), `(g) the walk ended at ${tab?.url()}`);
      check(state?.nextClicks === 3 && state.submitClicks === 0, `(g) clicks ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    // (h) Round 2: the final Submit beside Submit Profile is not chosen between; the run stops with nothing clicked.
    scenarios += 1;
    {
      const host = "careers-fixtureapp7.icims.com";
      const setup = fresh();
      const error = await caught(start(setup, framed(host, "&profilesubmit=1")));
      const state = await appState(tabs.at(-1));
      check(error instanceof AutomaticRunStopped && error.message.includes('iCIMS shows both "Submit Application" and "Submit Profile"; the agent does not choose between submit controls'),
        `(h) stop: ${error?.message ?? "none"}`);
      check(getBrowserRuns(setup.jobId, setup.database).length === 0, "(h) a run was saved");
      check(state?.nextClicks === 3 && state.submitClicks === 0 && state.submitProfileClicks === 0 && state.finishLaterClicks === 0, `(h) clicks ${JSON.stringify(state)}`);
      await closeTabs();
      setup.database.close();
    }

    // (i) Round 2: the click goes to the control the walk tagged as the final submit (an input[type=button]), never Finish Later.
    scenarios += 1;
    {
      const host = "careers-fixtureapp8.icims.com";
      const setup = fresh();
      const report = await start(setup, framed(host, "&buttonsubmit=1"));
      check(report.run.status === "awaiting-approval", `(i) run status ${report.run.status} (pauses ${pauses(report.run)})`);
      confirmRunAts(report.run.id, "icims", { database: setup.database });
      approveRunSubmission(report.run.id, undefined, { database: setup.database });
      const outcome = await caught(submitBrowserRun(report.run.id, {
        database: setup.database, dataDir: setup.dataDir, openPage, renderPdf, applicationRecord: null,
        submitWait: { timeoutMs: 10_000, pollMs: 200 }, icimsAccounts: setup.accounts, standingConsent: STANDING
      }));
      const submitState = await appState(tabs.at(-1));
      const after = getBrowserRuns(setup.jobId, setup.database).find((run) => run.id === report.run.id);
      check(outcome === null && after?.status === "submitted" && (after.confirmationText ?? "").includes("Thank you for applying"),
        `(i) ${after?.status}: ${outcome?.message ?? after?.confirmationText}`);
      check(submitState?.submitClicks === 1 && submitState.finishLaterClicks === 0, `(i) clicks ${JSON.stringify(submitState)}`);
      await closeTabs();
      setup.database.close();
    }

    await context.close();
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`ICIMS_APPLICATION_REPORT {"status":"failed","scenarios":${scenarios},"failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`ICIMS_APPLICATION_REPORT {"status":"passed","scenarios":${scenarios}}`);
}

main().catch((error) => {
  console.error(`ICIMS_APPLICATION_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.stack ?? error.message : String(error)])}}`);
  process.exit(1);
});
