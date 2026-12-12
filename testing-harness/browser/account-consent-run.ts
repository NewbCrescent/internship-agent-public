/**
 * iCIMS accounts, Jobvite's Data Consent step, and standing attestations in
 * real Chromium against routed fictional pages (testing-harness/browser/
 * fixtures: icims-account.html, icims-account-frame.html, jobvite-posting.html, jobvite-consent-policy
 * .html, jobvite-application.html, attestation-application.html). Every host
 * resolves to nothing (`--host-resolver-rules=MAP * ~NOTFOUND`), every
 * document is served by `context.route`, and every other request is aborted,
 * so no network is used. Never reads process.env for accounts or Gmail.
 *
 * Proves: a new iCIMS account is created with the data-consent box ticked and
 * logged, the job-alerts box untouched, the password saved (0600, pending)
 * at the moment of the create submit, and the legal name typed; a second call
 * signs in with the saved password; an existing account with no saved
 * password, a CAPTCHA, the consent setting off, and a refused saved password
 * hold before anything is typed (and a refused password is never typed
 * again); a verification link from a fake mailbox is opened before signing
 * in; the same flow when iCIMS draws its account screens inside the career
 * site's same-host content frame (created, signed in again, and a CAPTCHA
 * inside the frame held before anything is typed); a privacy-notice
 * acknowledgment whose legal text sits in the box's own block (iCIMS's
 * #gdpr_container) is read whole, without iCIMS's screen-reader-only
 * description, ticked under the attestation setting and logged "Accepted
 * attestation", and held as attestation-setting with the data-consent setting
 * alone; a box with empty legal text and no description ("I accept") stays held as
 * consent-unknown. Track 117 (markup captured 2026-12-01 at three iCIMS career sites, names fictional): a bare "I accept" or
 * "I agree" box under linked privacy notices (in the content frame), a personal-data notice, or a privacy policy in its own
 * block is ticked under the data-consent setting and logged with the whole block's text, the policy without that setting holds
 * as consent-setting, and a notice asserting citizenship (modelled) holds as consent-unknown, nothing typed. Track 119 (markup captured
 * 2026-12-01 at two iCIMS career sites, names fictional): a bare "I accept" with empty legal text described only by iCIMS's
 * consent-to-processing sentence (in the content frame) is ticked under the data-consent setting and logged with that sentence,
 * held as consent-setting without it, and held as consent-unknown with another description; the framed email step with an
 * hCaptcha after Next holds as a CAPTCHA, not an unrecognized page (the Garmin and IDEMIA path). Track 133 (markup captured
 * 2026-12-02 at three iCIMS career sites, names fictional): Publicis's described box beside a notice and iCIMS's data-retention
 * preference list is ticked under the data-consent setting with the list answered "this job opportunity only" (held, nothing typed
 * or chosen, without the setting), TRC's acknowledgement is read past the stray </p>'s empty paragraph, and Keysight's long
 * statement bundling a promotional-email consent holds as the candidate's choice. Track 164 (wrapper structure captured 2026-12-04 at an iCIMS career site, names fictional): a login wrapper that never draws iCIMS's content frame holds with "iCIMS's sign-in form never appeared" after the content wait, nothing typed; the same wrapper drawing the frame a second late (modelled) is waited for and the account created; and a host another run held for a CAPTCHA keeps that hold unchanged, nothing typed. Track 213 (markup captured 2026-12-11 at two iCIMS career sites, names fictional): iCIMS's residency box is checked for a saved address in the state it names and its revealed CCPA notice accepted under the data-consent setting, left unchecked for another state, the two-region box checked, a missing address held as a profile gap, and the revealed notice held as consent-setting without that setting, nothing typed. Jobvite's residence follows the profile country and Accept is clicked,
 * with no click when no option matches. An attestation form is signed and
 * dated under the settings, and nothing is checked without them. The password
 * never reaches database rows, console output, or caught errors.
 * Track 228 (markup captured 2026-12-12 at an iCIMS career site, names fictional): a bare "I accept" under an employer's applicant notice link and iCIMS's acceptance prompt, described by iCIMS's consent-to-processing sentence, is ticked under both settings and logged with the whole block and the description, and holds as attestation-setting or consent-setting when either setting is off, nothing typed.
 *
 * Usage: pnpm test:browser:account-consent
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { chromium, type Page } from "playwright-core";

import {
  ensureIcimsAccount,
  getIcimsAccount,
  IcimsAccountHeld,
  putIcimsAccount,
  readIcimsAccounts,
  type IcimsAccountRuntime,
  type MailMessage,
  type VerificationMailboxFactory
} from "@internship-agent/agent";
import {
  applyDecisions,
  chooseResidenceOption,
  createApplicationPage,
  createPlaywrightPage,
  planAutofill,
  recognizeCurrentForm,
  type StandingInputs
} from "@internship-agent/browser";
import { createDatabase, seedDevelopmentData } from "@internship-agent/db";

const PREFIX = "internship-agent-account-consent-";
const EMAIL = "jordan@example.test";
const COMPANY = "Fixture Robotics";
const CANDIDATE = { email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: null };
const VARIANT_ID = "11111111-1111-4111-8111-111111111111";
const PASSWORD_RULE = /^(?=.*[A-HJ-NP-Z])(?=.*[a-km-z])(?=.*[2-9])(?=.*[!@#$%^&*])[A-HJ-NP-Za-km-z2-9!@#$%^&*]{16}$/;
const JOBVITE_POSTING = "https://jobs.jobvite.com/fixturerobotics/job/oFixture2";
const ATTESTATION_FORM = "https://careers.fixturerobotics.com/jobs/1003/apply";

type FixtureIcims = { gdprChecked: boolean; alertsChecked: boolean; emailSubmits: number; creates: number; signIns: number; typedFirst: string; typedLast: string; consentType?: string; euResident?: boolean };
/** Track 213: the candidate with a fictional saved address (iCIMS's residency box). */
type FixtureCandidate = typeof CANDIDATE & { addressRegion?: string | null; addressCountry?: string | null };

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  const captured: string[] = [];
  const caughtMessages: string[] = [];
  const originals = { log: console.log, warn: console.warn, error: console.error };
  let scenarios = 0;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const database = createDatabase(join(temp, "test.sqlite"));
    seedDevelopmentData(database);
    const jobId = (database.prepare("SELECT id FROM jobs LIMIT 1").get() as { id: string }).id;
    const file = join(temp, "config", "icims-accounts.json");
    let mail: () => Promise<MailMessage[]> = async () => [];
    const mailbox: VerificationMailboxFactory = async () => ({ messagesSince: () => mail(), close: async () => undefined });
    const runtime: IcimsAccountRuntime = { email: EMAIL, file, mailbox, mailPollMs: 50, mailTimeoutMs: 500, accountWait: { timeoutMs: 8_000, pollMs: 100 }, contentWait: { timeoutMs: 4_000, pollMs: 100 } };

    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const icimsFlow = fixture("icims-account.html");
    const icimsWrapper = fixture("icims-account-frame.html");
    const icimsBlankWrapper = fixture("icims-account-blank-wrapper.html");
    const documents: Record<string, string> = {
      "jobs.jobvite.com/fixturerobotics/job/oFixture2": fixture("jobvite-posting.html").replaceAll("oFixture1", "oFixture2"),
      "jobs.jobvite.com/fixturerobotics/job/oFixture2/apply": fixture("jobvite-consent-policy.html"),
      "jobs.jobvite.com/fixturerobotics/job/oFixture2/apply/consent": fixture("jobvite-application.html"),
      "careers.fixturerobotics.com/jobs/1003/apply": fixture("attestation-application.html")
    };
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && request.resourceType() === "document") {
        if (/^careers-fixture\d*\.icims\.com$/.test(url.hostname)) {
          const wrapper = url.searchParams.get("in_iframe") !== "1" && /\/login\/?$/.test(url.pathname);
          const blank = wrapper && url.searchParams.get("wrapper") === "blank";
          await route.fulfill({ status: 200, contentType: "text/html", body: blank ? icimsBlankWrapper : wrapper ? icimsWrapper : icimsFlow });
          return;
        }
        const body = documents[`${url.hostname}${url.pathname.replace(/\/$/, "")}`];
        if (body) {
          await route.fulfill({ status: 200, contentType: "text/html", body });
          return;
        }
      }
      await route.abort();
    });
    // At the moment of a create submit, the accounts file must already hold the pending password.
    const savedBeforeSubmit = new Map<string, boolean>();
    await context.exposeBinding("onFixtureIcimsSubmit", async (source, kind: string) => {
      if (kind !== "create") return;
      const host = new URL(source.page.url()).hostname;
      const entry = (() => { try { return getIcimsAccount(file, host); } catch { return null; } })();
      savedBeforeSubmit.set(host, entry?.account === "pending" && typeof entry.password === "string" && PASSWORD_RULE.test(entry.password));
    });
    context.on("console", (message) => captured.push(message.text()));
    for (const level of ["log", "warn", "error"] as const) {
      console[level] = (...args: unknown[]) => { captured.push(args.map(String).join(" ")); };
    }

    const events = () => (database.prepare("SELECT detail FROM application_events WHERE job_id = ?").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");
    const fixtureState = (tab: Page) => tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-icims-state") || "{}") as FixtureIcims);
    const loginUrl = (host: string, mode: string) => `https://${host}/jobs/9001/intern/login?in_iframe=1&fixture=${mode}`;
    const framedLoginUrl = (host: string, mode: string) => `https://${host}/jobs/9001/intern/login?fixture=${mode}`;
    const inputValue = (tab: Page, selector: string) => tab.evaluate((query) => (document.querySelector(query) as HTMLInputElement | null)?.value ?? null, selector);
    const contentFrame = (tab: Page) => tab.frame({ name: "icims_content_iframe" });
    const frameInputValue = async (tab: Page, selector: string) => {
      const frame = contentFrame(tab);
      if (!frame) return null;
      return frame.evaluate((query) => (document.querySelector(query) as HTMLInputElement | null)?.value ?? null, selector);
    };

    async function icims(name: string, host: string, mode: string, acceptDataConsent = true, framed = false, signAttestations = false, extraQuery = "", candidate?: FixtureCandidate): Promise<{ tab: Page; result: string | null; error: Error | null }> {
      scenarios += 1;
      const tab = await context.newPage();
      const applicationUrl = (framed ? framedLoginUrl(host, mode) : loginUrl(host, mode)) + extraQuery;
      await tab.goto(applicationUrl);
      const page = createApplicationPage(tab);
      try {
        const result = await ensureIcimsAccount(page, {
          database, jobId, applicationUrl, company: COMPANY, candidate: candidate ?? CANDIDATE, runtime, acceptDataConsent, signAttestations
        });
        return { tab, result, error: null };
      } catch (error) {
        const caught = error instanceof Error ? error : new Error(String(error));
        caughtMessages.push(caught.message);
        if (!(caught instanceof IcimsAccountHeld)) failures.push(`${name}: unexpected ${caught.name}: ${caught.message}`);
        return { tab, result: null, error: caught };
      }
    }
    const heldWith = (name: string, outcome: { error: Error | null; result: string | null }, text: string) => {
      if (!(outcome.error instanceof IcimsAccountHeld)) failures.push(`${name}: expected a hold, got ${outcome.result ?? outcome.error?.message}`);
      else if (!outcome.error.message.includes(text)) failures.push(`${name}: the hold does not say "${text}": ${outcome.error.message}`);
    };

    // A new account: consent ticked and logged, alerts untouched, password saved first, legal name typed.
    const newHost = "careers-fixture.icims.com";
    const created = await icims("new", newHost, "new");
    check(created.result === "created", `new: expected "created", got ${created.result ?? created.error?.message}`);
    check(savedBeforeSubmit.get(newHost) === true, "new: the password was not saved (pending) before the create submit");
    check((statSync(file).mode & 0o777) === 0o600, `new: accounts file mode ${(statSync(file).mode & 0o777).toString(8)}`);
    const newEntry = getIcimsAccount(file, newHost);
    check(newEntry?.account === "created" && newEntry.hold === null, `new: entry is ${newEntry?.account} / ${newEntry?.hold?.kind}`);
    check(Boolean(newEntry?.password && PASSWORD_RULE.test(newEntry.password)), "new: the saved password breaks the password policy");
    const newState = await fixtureState(created.tab);
    check(newState.gdprChecked && !newState.alertsChecked, `new: gdpr ${newState.gdprChecked}, alerts ${newState.alertsChecked}`);
    check(newState.typedFirst === "Jordan" && newState.typedLast === "Rivera", "new: the legal name was not typed");
    check(/\/candidate\?/.test(created.tab.url()), `new: not on the application (${created.tab.url()})`);
    check(events().some((detail) => detail.startsWith("Accepted data consent: 'I consent to Fixture Robotics collecting, processing and storing my personal data") && detail.endsWith(`(iCIMS email step at ${newHost})`)), "new: no data-consent event");
    check(events().includes(`iCIMS ${newHost}: account created with your email; the password is saved locally.`), "new: no account-created event");
    await created.tab.close();

    // The same host again: signed in with the saved password, nothing created.
    const again = await icims("again", newHost, "new");
    check(again.result === "signed-in", `again: expected "signed-in", got ${again.result ?? again.error?.message}`);
    const againState = await fixtureState(again.tab);
    check(againState.creates === 1 && againState.signIns === 1, `again: ${againState.creates} creates, ${againState.signIns} sign-ins`);
    check(events().includes(`iCIMS ${newHost}: signed in with the saved account.`), "again: no signed-in event");
    await again.tab.close();

    // An existing account with no saved password: held with the exact text, the password box untouched.
    const existingHost = "careers-fixture2.icims.com";
    const existing = await icims("existing", existingHost, "existing");
    heldWith("existing", existing, `iCIMS ${existingHost}: an iCIMS account exists for your email at ${existingHost} but no password is saved.`);
    check((await inputValue(existing.tab, "#loginPassword")) === "", "existing: something was typed into the password box");
    check(getIcimsAccount(file, existingHost)?.hold?.kind === "exists-no-password", "existing: the hold is not exists-no-password");
    await existing.tab.close();

    // hCaptcha: held before anything is typed.
    const captchaHost = "careers-fixture3.icims.com";
    const captcha = await icims("captcha", captchaHost, "captcha");
    heldWith("captcha", captcha, "the agent never solves CAPTCHAs");
    check((await inputValue(captcha.tab, "#email")) === "", "captcha: the email was typed");
    check(getIcimsAccount(file, captchaHost)?.hold?.kind === "captcha", "captcha: the hold is not captcha");
    await captcha.tab.close();

    // Email verification: the emailed link is opened, then the agent signs in.
    const verifyHost = "careers-fixture4.icims.com";
    mail = async () => [{
      from: "Fixture Robotics via iCIMS <no-reply@icims.com>", subject: "Verify your email address", receivedAt: new Date(),
      text: `Verify your account: https://${verifyHost}/jobs/9001/intern/verify?token=fixture-token`, html: ""
    }];
    const verified = await icims("verify", verifyHost, "verify");
    mail = async () => [];
    check(verified.result === "created", `verify: expected "created", got ${verified.result ?? verified.error?.message}`);
    check(events().includes(`iCIMS ${verifyHost}: verification email found and opened.`), "verify: no verification event");
    const verifyState = await fixtureState(verified.tab);
    check(verifyState.creates === 1 && verifyState.signIns === 1, `verify: ${verifyState.creates} creates, ${verifyState.signIns} sign-ins`);
    await verified.tab.close();

    // The data-consent setting off: held, the email never submitted.
    const consentHost = "careers-fixture5.icims.com";
    const consent = await icims("consent-off", consentHost, "new", false);
    heldWith("consent-off", consent, "only under your standing data-consent setting");
    check(getIcimsAccount(file, consentHost)?.hold?.kind === "consent-setting", "consent-off: the hold is not consent-setting");
    check((await fixtureState(consent.tab)).emailSubmits === undefined || (await fixtureState(consent.tab)).emailSubmits === 0, "consent-off: the email was submitted");
    check((await inputValue(consent.tab, "#email")) === "", "consent-off: the email was typed");
    await consent.tab.close();

    // A saved password iCIMS refuses: held once, and never typed again.
    const wrongHost = "careers-fixture6.icims.com";
    const stamp = new Date().toISOString();
    putIcimsAccount(file, { host: wrongHost, email: EMAIL, password: "Saved-Pass-1234!", account: "created", hold: null, createdAt: stamp, updatedAt: stamp });
    const wrong = await icims("wrong-password", wrongHost, "wrongpw");
    heldWith("wrong-password", wrong, "iCIMS refused the saved password");
    check(getIcimsAccount(file, wrongHost)?.hold?.kind === "wrong-password", "wrong-password: the hold is not wrong-password");
    await wrong.tab.close();
    const wrongAgain = await icims("wrong-password again", wrongHost, "wrongpw");
    heldWith("wrong-password again", wrongAgain, "iCIMS refused the saved password");
    check((await fixtureState(wrongAgain.tab)).signIns === 1, "wrong-password again: the refused password was typed again");
    check((await inputValue(wrongAgain.tab, "#email")) === "", "wrong-password again: the email was typed again");
    await wrongAgain.tab.close();

    // iCIMS's account screens inside the career site's same-host content frame: created, consent logged, legal name typed.
    const framedHost = "careers-fixture7.icims.com";
    const framed = await icims("framed new", framedHost, "new", true, true);
    check(framed.result === "created", `framed new: expected "created", got ${framed.result ?? framed.error?.message}`);
    check(savedBeforeSubmit.get(framedHost) === true, "framed new: the password was not saved (pending) before the create submit");
    const framedEntry = getIcimsAccount(file, framedHost);
    check(framedEntry?.account === "created" && framedEntry.hold === null, `framed new: entry is ${framedEntry?.account} / ${framedEntry?.hold?.kind}`);
    const framedState = await fixtureState(framed.tab);
    check(framedState.gdprChecked && !framedState.alertsChecked, `framed new: gdpr ${framedState.gdprChecked}, alerts ${framedState.alertsChecked}`);
    check(framedState.typedFirst === "Jordan" && framedState.typedLast === "Rivera", "framed new: the legal name was not typed");
    check(/\/login\?/.test(framed.tab.url()), `framed new: the top page left the wrapper (${framed.tab.url()})`);
    check(/\/candidate\?/.test(contentFrame(framed.tab)?.url() ?? ""), `framed new: the content frame is not on the application (${contentFrame(framed.tab)?.url()})`);
    check(events().some((detail) => detail.startsWith("Accepted data consent: 'I consent to Fixture Robotics collecting") && detail.endsWith(`(iCIMS email step at ${framedHost})`)), "framed new: no data-consent event");
    await framed.tab.close();

    // The framed host again: signed in with the saved password, nothing created.
    const framedAgain = await icims("framed again", framedHost, "new", true, true);
    check(framedAgain.result === "signed-in", `framed again: expected "signed-in", got ${framedAgain.result ?? framedAgain.error?.message}`);
    const framedAgainState = await fixtureState(framedAgain.tab);
    check(framedAgainState.creates === 1 && framedAgainState.signIns === 1, `framed again: ${framedAgainState.creates} creates, ${framedAgainState.signIns} sign-ins`);
    await framedAgain.tab.close();

    // A privacy-notice acknowledgment beside the box (the box's own block): read whole, ticked under the attestation setting.
    const ackHost = "careers-fixture9.icims.com";
    const ack = await icims("ack", ackHost, "ack", true, false, true);
    check(ack.result === "created", `ack: expected "created", got ${ack.result ?? ack.error?.message}`);
    const ackEvent = events().find((detail) => detail.endsWith(`(iCIMS email step at ${ackHost})`)) ?? "";
    check(ackEvent.startsWith("Accepted attestation: 'Please review the Fixture Robotics Applicant Privacy Notice"), `ack: the event is ${ackEvent}`);
    check(ackEvent.includes("I acknowledge I have reviewed and understand the Fixture Robotics Applicant Privacy Notice."), `ack: the event misses the acknowledgment: ${ackEvent}`);
    check(!ackEvent.includes("You must indicate"), `ack: the screen-reader description was read as the statement: ${ackEvent}`);
    check((await fixtureState(ack.tab)).gdprChecked, "ack: the acknowledgment box was not ticked");
    await ack.tab.close();

    // The same acknowledgment with the data-consent setting alone: held as attestation-setting, nothing typed.
    const ackOffHost = "careers-fixture10.icims.com";
    const ackOff = await icims("ack without attestations", ackOffHost, "ack", true, false, false);
    heldWith("ack without attestations", ackOff, "only under your standing attestation setting");
    check(getIcimsAccount(file, ackOffHost)?.hold?.kind === "attestation-setting", `ack without attestations: the hold is ${getIcimsAccount(file, ackOffHost)?.hold?.kind}`);
    check(((await fixtureState(ackOff.tab)).emailSubmits ?? 0) === 0, "ack without attestations: the email was submitted");
    check((await inputValue(ackOff.tab, "#email")) === "", "ack without attestations: the email was typed");
    await ackOff.tab.close();

    // A box with empty legal text and no description ("I accept"): held as consent-unknown with both settings on, nothing typed.
    const blankHost = "careers-fixture11.icims.com";
    const blank = await icims("blank", blankHost, "blank", true, false, true);
    heldWith("blank", blank, `asks you to agree to "I accept"`);
    check(getIcimsAccount(file, blankHost)?.hold?.kind === "consent-unknown", `blank: the hold is ${getIcimsAccount(file, blankHost)?.hold?.kind}`);
    check((await inputValue(blank.tab, "#email")) === "", "blank: the email was typed");
    await blank.tab.close();

    // Track 117 (markup captured 2026-12-01 at three iCIMS career sites; names fictional): a bare agreement box under a notice in its own block.
    const noticeHost = "careers-fixture12.icims.com";
    const notice = await icims("notice", noticeHost, "notice", true, true, false);
    check(notice.result === "created", `notice: expected "created", got ${notice.result ?? notice.error?.message}`);
    const noticeEvent = events().find((detail) => detail.endsWith(`(iCIMS email step at ${noticeHost})`)) ?? "";
    check(noticeEvent.startsWith("Accepted data consent: 'Fixture Finance’s Privacy Statement: https://www.example.test/legal/privacy-statement/"), `notice: the event is ${noticeEvent}`);
    check(noticeEvent.endsWith(`agree to the above-linked disclosures and consents. I accept' (iCIMS email step at ${noticeHost})`), `notice: the event is ${noticeEvent}`);
    check(!noticeEvent.includes("You must indicate"), `notice: the screen-reader description was read: ${noticeEvent}`);
    check((await fixtureState(notice.tab)).gdprChecked, "notice: the box was not ticked");
    await notice.tab.close();

    const processingHost = "careers-fixture13.icims.com";
    const processing = await icims("processing", processingHost, "processing", true, false, false);
    check(processing.result === "created", `processing: expected "created", got ${processing.result ?? processing.error?.message}`);
    const processingEvent = events().find((detail) => detail.endsWith(`(iCIMS email step at ${processingHost})`)) ?? "";
    check(processingEvent.startsWith("Accepted data consent: 'When you apply for a position at Fixture Mission Systems, we will collect and process personal information"), `processing: the event is ${processingEvent}`);
    check(processingEvent.endsWith(`before you can continue to submit your profile. I agree' (iCIMS email step at ${processingHost})`), `processing: the event is ${processingEvent}`);
    check(!processingEvent.includes("You must indicate"), `processing: the screen-reader description was read: ${processingEvent}`);
    check((await fixtureState(processing.tab)).gdprChecked, "processing: the box was not ticked");
    await processing.tab.close();

    const policyHost = "careers-fixture14.icims.com";
    const policy = await icims("policy", policyHost, "policy", true, false, false);
    check(policy.result === "created", `policy: expected "created", got ${policy.result ?? policy.error?.message}`);
    const policyEvent = events().find((detail) => detail.endsWith(`(iCIMS email step at ${policyHost})`)) ?? "";
    check(policyEvent.startsWith("Accepted data consent: 'Fixture Homecare Privacy Policy Our Privacy Policy governs"), `policy: the event is ${policyEvent}`);
    check(policyEvent.endsWith(`please contact privacy@example.test. I accept' (iCIMS email step at ${policyHost})`), `policy: the event is ${policyEvent}`);
    check((await fixtureState(policy.tab)).gdprChecked, "policy: the box was not ticked");
    await policy.tab.close();

    const policyOffHost = "careers-fixture15.icims.com";
    const policyOff = await icims("policy without data consent", policyOffHost, "policy", false, false, true);
    heldWith("policy without data consent", policyOff, "only under your standing data-consent setting");
    check(getIcimsAccount(file, policyOffHost)?.hold?.kind === "consent-setting", `policy without data consent: the hold is ${getIcimsAccount(file, policyOffHost)?.hold?.kind}`);
    check((await inputValue(policyOff.tab, "#email")) === "", "policy without data consent: the email was typed");
    await policyOff.tab.close();

    const citizenHost = "careers-fixture16.icims.com";
    const citizen = await icims("citizen notice", citizenHost, "citizen", true, false, true);
    heldWith("citizen notice", citizen, "which is not a data-processing consent the agent may accept");
    check(getIcimsAccount(file, citizenHost)?.hold?.kind === "consent-unknown", `citizen notice: the hold is ${getIcimsAccount(file, citizenHost)?.hold?.kind}`);
    check((await inputValue(citizen.tab, "#email")) === "", "citizen notice: the email was typed");
    await citizen.tab.close();

    // Track 128 (modelled Dec-02 TRC shape; names fictional): the acknowledgement sits in div/span containers with
    // no readable row sibling, so only the div/span fallback reads it; it ticks under the data-consent setting alone.
    const trcAckHost = "careers-fixture21.icims.com";
    const trcAck = await icims("trc acknowledgement", trcAckHost, "trc-acknowledgement", true, false, false);
    check(trcAck.result === "created", `trc acknowledgement: expected "created", got ${trcAck.result ?? trcAck.error?.message}`);
    const trcAckEvent = events().find((detail) => detail.endsWith(`(iCIMS email step at ${trcAckHost})`)) ?? "";
    check(trcAckEvent.startsWith("Accepted data consent: 'Acknowledgement"), `trc acknowledgement: the event is ${trcAckEvent}`);
    check(trcAckEvent.includes("terms and coniditions of the Privacy Notice above. I accept'"), `trc acknowledgement: the event is ${trcAckEvent}`);
    check((await fixtureState(trcAck.tab)).gdprChecked, "trc acknowledgement: the box was not ticked");
    await trcAck.tab.close();

    // Track 128 (modelled Dec-02 Keysight shape; names fictional): a multi-thousand-character statement whose last
    // paragraph bundles a promo-email sentence stays held as marketing with both settings on, nothing typed.
    const longNoticeHost = "careers-fixture22.icims.com";
    const longNotice = await icims("long notice", longNoticeHost, "long-notice", true, false, true);
    // Track 133: a bundled marketing opt-in holds as the candidate's choice.
    heldWith("long notice", longNotice, "which bundles a marketing opt-in the agent never accepts");
    check(getIcimsAccount(file, longNoticeHost)?.hold?.kind === "consent-unknown", `long notice: the hold is ${getIcimsAccount(file, longNoticeHost)?.hold?.kind}`);
    check((await inputValue(longNotice.tab, "#email")) === "", "long notice: the email was typed");
    await longNotice.tab.close();

    // Track 133 (markup captured 2026-12-02 at three iCIMS career sites; names fictional). Publicis: a bare "I accept"
    // described by iCIMS's consent-to-processing sentence beside a notice and iCIMS's data-retention preference list, in the
    // content frame: ticked under the data-consent setting, the list answered with its this-job-only option, both logged.
    const SR_TEXT = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
    const PUB_NOTICE = "Please review our privacy notice here: Fixture Groupe Global Privacy Notice *Should you wish to be contacted for further positions, your personal data will be kept for a period of 2 years from the end of the recruitment process. You can withdraw your consent any time from the Data Subject Requests page on your candidate dashboard. Please indicate your preference regarding your application.";
    const consentTypeHost = "careers-fixture23.icims.com";
    const consentType = await icims("consent type", consentTypeHost, "consent-type", true, true, false);
    check(consentType.result === "created", `consent type: expected "created", got ${consentType.result ?? consentType.error?.message}`);
    const consentTypeState = await fixtureState(consentType.tab);
    check(consentTypeState.gdprChecked && !consentTypeState.alertsChecked, `consent type: gdpr ${consentTypeState.gdprChecked}, alerts ${consentTypeState.alertsChecked}`);
    check(consentTypeState.consentType === "37002057002", `consent type: the preference is "${consentTypeState.consentType}"`);
    const consentTypeEvents = events().filter((detail) => detail.includes(`(iCIMS email step at ${consentTypeHost}`));
    const consentTypeAccepted = `Accepted data consent: '${SR_TEXT}' (iCIMS email step at ${consentTypeHost}; box "I accept", described by iCIMS's screen-reader text under the notice '${PUB_NOTICE}')`;
    const consentTypeChose = `Chose 'I’m applying for this job opportunity only.' in iCIMS's data-retention preference (iCIMS email step at ${consentTypeHost}); the agent never agrees to be contacted for further positions.`;
    check(consentTypeEvents.includes(consentTypeAccepted), `consent type: the events are ${JSON.stringify(consentTypeEvents)}`);
    check(consentTypeEvents.includes(consentTypeChose), `consent type: no preference event in ${JSON.stringify(consentTypeEvents)}`);
    await consentType.tab.close();

    // The same step without the data-consent setting: held before anything is typed or chosen.
    const consentTypeOffHost = "careers-fixture24.icims.com";
    const consentTypeOff = await icims("consent type without data consent", consentTypeOffHost, "consent-type", false, true, true);
    heldWith("consent type without data consent", consentTypeOff, "only under your standing data-consent setting");
    check(getIcimsAccount(file, consentTypeOffHost)?.hold?.kind === "consent-setting", `consent type without data consent: the hold is ${getIcimsAccount(file, consentTypeOffHost)?.hold?.kind}`);
    check((await frameInputValue(consentTypeOff.tab, "#email")) === "", "consent type without data consent: the email was typed");
    check((await frameInputValue(consentTypeOff.tab, "#gdpr_consent_type")) === "", "consent type without data consent: a preference was chosen");
    check(((await fixtureState(consentTypeOff.tab)).consentType ?? "") === "", "consent type without data consent: a preference was submitted");
    await consentTypeOff.tab.close();

    // TRC: the acknowledgement paragraph is read past the empty paragraph iCIMS's stray </p> leaves, under the data-consent setting alone.
    const trcCapturedHost = "careers-fixture25.icims.com";
    const trcCaptured = await icims("trc captured", trcCapturedHost, "trc-captured", true, false, false);
    check(trcCaptured.result === "created", `trc captured: expected "created", got ${trcCaptured.result ?? trcCaptured.error?.message}`);
    const trcCapturedExpected = `Accepted data consent: 'I have reviewed and agree with the terms and coniditions of the Privacy Notice above. I accept' (iCIMS email step at ${trcCapturedHost})`;
    check(events().includes(trcCapturedExpected), `trc captured: the events are ${JSON.stringify(events().filter((detail) => detail.includes(trcCapturedHost)))}`);
    check((await fixtureState(trcCaptured.tab)).gdprChecked, "trc captured: the box was not ticked");
    await trcCaptured.tab.close();

    // Keysight: a long statement bundling a promotional-email consent holds as the candidate's choice with both settings on, nothing typed.
    const keysightHost = "careers-fixture26.icims.com";
    const keysight = await icims("keysight captured", keysightHost, "keysight-captured", true, false, true);
    heldWith("keysight captured", keysight, "which bundles a marketing opt-in the agent never accepts");
    check(getIcimsAccount(file, keysightHost)?.hold?.kind === "consent-unknown", `keysight captured: the hold is ${getIcimsAccount(file, keysightHost)?.hold?.kind}`);
    check((await inputValue(keysight.tab, "#email")) === "", "keysight captured: the email was typed");
    check(!(await fixtureState(keysight.tab)).gdprChecked, "keysight captured: the box was ticked");
    await keysight.tab.close();

    // Track 138 (consent label naming company initials; names fictional): ticked under the data-consent setting alone, held without it.
    const initialsHost = "careers-fixture27.icims.com";
    const initials = await icims("policy initials", initialsHost, "policy-initials", true, false, false);
    check(initials.result === "created", `policy initials: expected "created", got ${initials.result ?? initials.error?.message}`);
    const initialsExpected = `Accepted data consent: 'Yes, I agree to W. R. Fixture Corporation Candidate Data Privacy Policy' (iCIMS email step at ${initialsHost})`;
    check(events().includes(initialsExpected), `policy initials: the events are ${JSON.stringify(events().filter((detail) => detail.includes(initialsHost)))}`);
    check((await fixtureState(initials.tab)).gdprChecked, "policy initials: the box was not ticked");
    await initials.tab.close();

    const initialsOffHost = "careers-fixture28.icims.com";
    const initialsOff = await icims("policy initials without data consent", initialsOffHost, "policy-initials", false, false, true);
    heldWith("policy initials without data consent", initialsOff, "only under your standing data-consent setting");
    check(getIcimsAccount(file, initialsOffHost)?.hold?.kind === "consent-setting", `policy initials without data consent: the hold is ${getIcimsAccount(file, initialsOffHost)?.hold?.kind}`);
    check((await inputValue(initialsOff.tab, "#email")) === "", "policy initials without data consent: the email was typed");
    check(!(await fixtureState(initialsOff.tab)).gdprChecked, "policy initials without data consent: the box was ticked");
    await initialsOff.tab.close();

    // Track 119 (Lifeway's email step, markup captured 2026-12-01; names fictional): a bare "I accept" with empty legal text,
    // described only by iCIMS's consent-to-processing sentence, in the content frame.
    const SR = "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue.";
    const describedHost = "careers-fixture17.icims.com";
    const described = await icims("described", describedHost, "described", true, true, false);
    check(described.result === "created", `described: expected "created", got ${described.result ?? described.error?.message}`);
    const describedEvent = events().find((detail) => detail.includes(`(iCIMS email step at ${describedHost}`)) ?? "";
    const describedExpected = `Accepted data consent: '${SR}' (iCIMS email step at ${describedHost}; box "I accept", described only by iCIMS's screen-reader text)`;
    check(describedEvent === describedExpected, `described: the event is ${describedEvent}`);
    const describedState = await fixtureState(described.tab);
    check(describedState.gdprChecked && !describedState.alertsChecked, `described: gdpr ${describedState.gdprChecked}, alerts ${describedState.alertsChecked}`);
    await described.tab.close();

    const describedOffHost = "careers-fixture18.icims.com";
    const describedOff = await icims("described without data consent", describedOffHost, "described", false, true, true);
    heldWith("described without data consent", describedOff, "only under your standing data-consent setting");
    check(getIcimsAccount(file, describedOffHost)?.hold?.kind === "consent-setting", `described without data consent: the hold is ${getIcimsAccount(file, describedOffHost)?.hold?.kind}`);
    check((await frameInputValue(describedOff.tab, "#email")) === "", "described without data consent: the email was typed");
    await describedOff.tab.close();

    const describedPolicyHost = "careers-fixture19.icims.com";
    const describedPolicy = await icims("described policy wording", describedPolicyHost, "described-policy", true, true, true);
    heldWith("described policy wording", describedPolicy, "which is not a data-processing consent the agent may accept");
    check(getIcimsAccount(file, describedPolicyHost)?.hold?.kind === "consent-unknown", `described policy wording: the hold is ${getIcimsAccount(file, describedPolicyHost)?.hold?.kind}`);
    check((await frameInputValue(describedPolicy.tab, "#email")) === "", "described policy wording: the email was typed");
    await describedPolicy.tab.close();

    // Track 228 (an iCIMS career site's email step, markup captured 2026-12-12; names fictional): a bare "I accept" under an
    // employer's applicant notice and iCIMS's acceptance prompt, described by iCIMS's consent-to-processing sentence.
    const APPLICANT = "Fixture Foods Applicant Notice Please indicate your acceptance below: I accept";
    const applicantHost = "careers-fixture2280.icims.com";
    const applicant = await icims("applicant notice", applicantHost, "applicant-notice", true, false, true);
    check(applicant.result === "created", `applicant notice: expected "created", got ${applicant.result ?? applicant.error?.message}`);
    const applicantExpected = `Accepted data consent and attestation: '${APPLICANT}' (iCIMS email step at ${applicantHost}; the box is described by iCIMS's screen-reader text '${SR}')`;
    const applicantEvent = events().find((detail) => detail.includes(`(iCIMS email step at ${applicantHost}`)) ?? "";
    check(applicantEvent === applicantExpected, `applicant notice: the event is ${applicantEvent}`);
    check((await fixtureState(applicant.tab)).gdprChecked, "applicant notice: the box was not ticked");
    await applicant.tab.close();

    const applicantDataHost = "careers-fixture2281.icims.com";
    const applicantData = await icims("applicant notice without attestations", applicantDataHost, "applicant-notice", true, false, false);
    heldWith("applicant notice without attestations", applicantData, "only under your standing attestation setting");
    check(getIcimsAccount(file, applicantDataHost)?.hold?.kind === "attestation-setting", `applicant notice without attestations: the hold is ${getIcimsAccount(file, applicantDataHost)?.hold?.kind}`);
    check((await inputValue(applicantData.tab, "#email")) === "", "applicant notice without attestations: the email was typed");
    check(!(await fixtureState(applicantData.tab)).gdprChecked, "applicant notice without attestations: the box was ticked");
    await applicantData.tab.close();

    const applicantAttestHost = "careers-fixture2282.icims.com";
    const applicantAttest = await icims("applicant notice without data consent", applicantAttestHost, "applicant-notice", false, false, true);
    heldWith("applicant notice without data consent", applicantAttest, "only under your standing data-consent setting");
    check(getIcimsAccount(file, applicantAttestHost)?.hold?.kind === "consent-setting", `applicant notice without data consent: the hold is ${getIcimsAccount(file, applicantAttestHost)?.hold?.kind}`);
    check((await inputValue(applicantAttest.tab, "#email")) === "", "applicant notice without data consent: the email was typed");
    await applicantAttest.tab.close();

    // Track 119: the Garmin and IDEMIA path (captures 2026-11-21/22 and 2026-11-30, screenshots only): the framed email step is
    // read and its hCaptcha after Next holds as a CAPTCHA, not an unrecognized page.
    const framedInvisibleHost = "careers-fixture20.icims.com";
    const framedInvisible = await icims("framed invisible", framedInvisibleHost, "invisible", true, true);
    heldWith("framed invisible", framedInvisible, "the agent never solves CAPTCHAs");
    check(getIcimsAccount(file, framedInvisibleHost)?.hold?.kind === "captcha", `framed invisible: the hold is ${getIcimsAccount(file, framedInvisibleHost)?.hold?.kind}`);
    check((await fixtureState(framedInvisible.tab)).emailSubmits === 1, `framed invisible: ${(await fixtureState(framedInvisible.tab)).emailSubmits} email submits`);
    await framedInvisible.tab.close();

    // hCaptcha inside the content frame: held before anything is typed.
    const framedCaptchaHost = "careers-fixture8.icims.com";
    const framedCaptcha = await icims("framed captcha", framedCaptchaHost, "captcha", true, true);
    heldWith("framed captcha", framedCaptcha, "the agent never solves CAPTCHAs");
    check(getIcimsAccount(file, framedCaptchaHost)?.hold?.kind === "captcha", "framed captcha: the hold is not captcha");
    check((await frameInputValue(framedCaptcha.tab, "#email")) === "", "framed captcha: the email was typed");
    await framedCaptcha.tab.close();

    // Track 164 (wrapper structure and text captured 2026-12-04 from an iCIMS career site's icims-account evidence and run trace;
    // names fictional): a login wrapper that never draws iCIMS's content frame is read again for the content wait, then holds
    // with a reason naming the missing frame instead of an unrecognized page; nothing is typed.
    const blankWrapperHost = "careers-fixture29.icims.com";
    const blankWrapper = await icims("blank wrapper", blankWrapperHost, "new", true, true, false, "&wrapper=blank");
    heldWith("blank wrapper", blankWrapper, `iCIMS ${blankWrapperHost}: the account step stopped (iCIMS's sign-in form never appeared; the page showed no iCIMS frame and no form). Finish the step at ${blankWrapperHost} yourself.`);
    check(getIcimsAccount(file, blankWrapperHost)?.hold?.kind === "unexpected", `blank wrapper: the hold is ${getIcimsAccount(file, blankWrapperHost)?.hold?.kind}`);
    check(contentFrame(blankWrapper.tab) === null, "blank wrapper: a content frame was drawn");
    check(((await fixtureState(blankWrapper.tab)).emailSubmits ?? 0) === 0, "blank wrapper: the email was submitted");
    await blankWrapper.tab.close();

    // Track 164 (the one-second delay modelled): the same wrapper drawing iCIMS's content frame after it loads is waited for,
    // and the account is created in the frame.
    const lateFrameHost = "careers-fixture30.icims.com";
    const lateFrame = await icims("late frame", lateFrameHost, "new", true, true, false, "&wrapper=blank&frame=late");
    check(lateFrame.result === "created", `late frame: expected "created", got ${lateFrame.result ?? lateFrame.error?.message}`);
    check(/\/candidate\?/.test(contentFrame(lateFrame.tab)?.url() ?? ""), `late frame: the content frame is not on the application (${contentFrame(lateFrame.tab)?.url()})`);
    check(getIcimsAccount(file, lateFrameHost)?.account === "created", `late frame: entry is ${getIcimsAccount(file, lateFrameHost)?.account}`);
    await lateFrame.tab.close();

    // Track 164: a host another run held for a CAPTCHA after the pass checked it keeps that hold unchanged; nothing is typed.
    const heldHost = "careers-fixture31.icims.com";
    const heldReason = `iCIMS ${heldHost}: iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs. Finish the step at ${heldHost} yourself.`;
    const heldAt = new Date(Date.now() - 13_000).toISOString();
    putIcimsAccount(file, { host: heldHost, email: EMAIL, password: null, account: null, hold: { kind: "captcha", reason: heldReason, at: heldAt, attempts: 1 }, createdAt: heldAt, updatedAt: heldAt });
    const heldCaptcha = await icims("held for a CAPTCHA", heldHost, "new", true, true);
    heldWith("held for a CAPTCHA", heldCaptcha, heldReason);
    const heldEntry = getIcimsAccount(file, heldHost);
    check(heldEntry?.hold?.kind === "captcha" && heldEntry.hold.attempts === 1 && heldEntry.hold.at === heldAt && heldEntry.password === null,
      `held for a CAPTCHA: the entry changed (${heldEntry?.hold?.kind}, ${heldEntry?.hold?.attempts}, ${heldEntry?.hold?.at === heldAt}, password ${heldEntry?.password === null ? "none" : "saved"})`);
    const heldState = await fixtureState(heldCaptcha.tab);
    check((heldState.emailSubmits ?? 0) === 0 && (heldState.creates ?? 0) === 0, `held for a CAPTCHA: ${heldState.emailSubmits} email submits, ${heldState.creates} creates`);
    await heldCaptcha.tab.close();

    // Track 213 (markup captured 2026-12-11 at two iCIMS career sites; region, law name, and links fictional): iCIMS's residency box
    // (#eu_resident) is answered from the saved address; checking it reveals a CCPA notice above a bare "I accept".
    const hostEvents = (host: string) => events().filter((detail) => detail.includes(`(iCIMS email step at ${host})`));
    const residencyLine = (label: string, checked: boolean, host: string) =>
      `Answered iCIMS's residency box "${label}" from your saved address: ${checked ? "checked" : "left unchecked"} (iCIMS email step at ${host}).`;
    const ONE_STATE = "If you are a Colorado resident, please check this box";
    const TWO_REGIONS = "If you are a resident of Colorado or the United Kingdom, please click here for important privacy policy information.";

    const residentHost = "careers-fixture32.icims.com";
    const resident = await icims("residency resident", residentHost, "residency", true, false, false, "", { ...CANDIDATE, addressRegion: "CO", addressCountry: "United States" });
    check(resident.result === "created", `residency resident: expected "created", got ${resident.result ?? resident.error?.message}`);
    const residentState = await fixtureState(resident.tab);
    check(residentState.euResident === true && residentState.gdprChecked, `residency resident: euResident ${residentState.euResident}, gdpr ${residentState.gdprChecked}`);
    check(hostEvents(residentHost).includes(residencyLine(ONE_STATE, true, residentHost)), `residency resident: the events are ${JSON.stringify(hostEvents(residentHost))}`);
    check(hostEvents(residentHost).includes(`Accepted data consent: 'Colorado residents please click on this link to receive an important Notice regarding the Fixture State Consumer Privacy Act. I accept' (iCIMS email step at ${residentHost})`),
      `residency resident: no CCPA acceptance in ${JSON.stringify(hostEvents(residentHost))}`);
    await resident.tab.close();

    const elsewhereHost = "careers-fixture33.icims.com";
    const elsewhere = await icims("residency elsewhere", elsewhereHost, "residency", true, false, false, "", { ...CANDIDATE, addressRegion: "Texas", addressCountry: "United States" });
    check(elsewhere.result === "created", `residency elsewhere: expected "created", got ${elsewhere.result ?? elsewhere.error?.message}`);
    const elsewhereState = await fixtureState(elsewhere.tab);
    check(elsewhereState.euResident === false && !elsewhereState.gdprChecked, `residency elsewhere: euResident ${elsewhereState.euResident}, gdpr ${elsewhereState.gdprChecked}`);
    check(hostEvents(elsewhereHost).includes(residencyLine(ONE_STATE, false, elsewhereHost)), `residency elsewhere: the events are ${JSON.stringify(hostEvents(elsewhereHost))}`);
    check(!hostEvents(elsewhereHost).some((detail) => detail.startsWith("Accepted")), `residency elsewhere: something was accepted: ${JSON.stringify(hostEvents(elsewhereHost))}`);
    await elsewhere.tab.close();

    const twoRegionsHost = "careers-fixture34.icims.com";
    const twoRegions = await icims("residency two regions", twoRegionsHost, "residency-two", true, false, false, "", { ...CANDIDATE, addressRegion: "Colorado", addressCountry: "United States" });
    check(twoRegions.result === "created", `residency two regions: expected "created", got ${twoRegions.result ?? twoRegions.error?.message}`);
    const twoRegionsState = await fixtureState(twoRegions.tab);
    check(twoRegionsState.euResident === true && twoRegionsState.gdprChecked, `residency two regions: euResident ${twoRegionsState.euResident}, gdpr ${twoRegionsState.gdprChecked}`);
    check(hostEvents(twoRegionsHost).includes(residencyLine(TWO_REGIONS, true, twoRegionsHost)), `residency two regions: the events are ${JSON.stringify(hostEvents(twoRegionsHost))}`);
    check(hostEvents(twoRegionsHost).some((detail) => detail.startsWith("Accepted data consent: 'Colorado residents please click on this link") && detail.includes("UK Applicant Data Protection Notice I accept'")),
      `residency two regions: no notice acceptance in ${JSON.stringify(hostEvents(twoRegionsHost))}`);
    await twoRegions.tab.close();

    const noAddressHost = "careers-fixture35.icims.com";
    const noAddress = await icims("residency no address", noAddressHost, "residency", true, false, false, "", { ...CANDIDATE, addressRegion: null, addressCountry: null });
    heldWith("residency no address", noAddress, "your saved address does not answer it");
    check(getIcimsAccount(file, noAddressHost)?.hold?.kind === "profile", `residency no address: the hold is ${getIcimsAccount(file, noAddressHost)?.hold?.kind}`);
    check((await inputValue(noAddress.tab, "#email")) === "", "residency no address: the email was typed");
    check(((await fixtureState(noAddress.tab)).euResident ?? false) === false && ((await fixtureState(noAddress.tab)).emailSubmits ?? 0) === 0, "residency no address: the residency box was submitted");
    check(!(await noAddress.tab.locator("#eu_resident").isChecked()), "residency no address: the residency box was checked");
    await noAddress.tab.close();

    const residencyOffHost = "careers-fixture36.icims.com";
    const residencyOff = await icims("residency without data consent", residencyOffHost, "residency", false, false, false, "", { ...CANDIDATE, addressRegion: "CO", addressCountry: "United States" });
    heldWith("residency without data consent", residencyOff, "only under your standing data-consent setting");
    check(getIcimsAccount(file, residencyOffHost)?.hold?.kind === "consent-setting", `residency without data consent: the hold is ${getIcimsAccount(file, residencyOffHost)?.hold?.kind}`);
    check((await inputValue(residencyOff.tab, "#email")) === "", "residency without data consent: the email was typed");
    check(((await fixtureState(residencyOff.tab)).emailSubmits ?? 0) === 0, "residency without data consent: the email was submitted");
    await residencyOff.tab.close();

    // Jobvite: the posting's Apply, then the residence from the profile country and Accept.
    scenarios += 1;
    const jobviteTab = await context.newPage();
    await jobviteTab.goto(JOBVITE_POSTING);
    const jobvite = createApplicationPage(jobviteTab);
    const reached = await jobvite.followApplyEntry!();
    check(reached === `${JOBVITE_POSTING}/apply`, `jobvite: Apply followed to ${reached}`);
    const accepted = await jobvite.jobviteConsent((options) => chooseResidenceOption("United States", options));
    check(accepted.result === "accepted" && accepted.residence === "US Based Applicants (English)", `jobvite: ${JSON.stringify(accepted)}`);
    check(accepted.result === "accepted" && accepted.policyText.includes("processes and stores your application data"), "jobvite: the policy text was not read");
    const behind = await recognizeCurrentForm(jobvite);
    check(behind.fields.some((field) => field.label === "First Name"), `jobvite: the form behind the consent step: ${behind.fields.map((field) => field.label).join(", ")}`);
    for (const [fieldId, option, controlId] of [["work", "Yes", "jv-work-yes"], ["visa", "No", "jv-visa-no"]]) {
      const field = behind.fields.find((entry) => entry.id === fieldId);
      check(field?.options?.includes(option) === true, `jobvite: ${fieldId} should expose ${option}`);
      check(await jobviteTab.locator(`#${controlId}`).evaluate((input) => input.classList.contains("ng-invalid")), `jobvite: ${fieldId} should start with ng-invalid`);
      const result = await applyDecisions(jobvite, behind, [
        { fieldId, action: "choose", value: option, basis: null, reason: "Fixture answer", pause: null }
      ]);
      check(result.applied === 1 && await jobviteTab.locator(`#${controlId}`).isChecked(), `jobvite: ${fieldId} should select ${option} by its visible label`);
      check(await jobviteTab.locator(`#${controlId}`).evaluate((input) => input.classList.contains("ng-valid") && !input.classList.contains("ng-invalid")), `jobvite: ${fieldId} should trigger Angular ng-valid`);
    }
    // Styled radio without an associated label: falls back to dispatching click on target and triggers ng-valid.
    await jobviteTab.locator('label[for="jv-visa-yes"]').evaluate((label) => label.remove());
    const dispatchResult = await applyDecisions(jobvite, behind, [
      { fieldId: "visa", action: "choose", value: "Yes", basis: null, reason: "Fixture answer", pause: null }
    ]);
    check(dispatchResult.applied === 1 && await jobviteTab.locator("#jv-visa-yes").isChecked(), "jobvite: visa should select Yes via dispatched click when no label is found");
    check(await jobviteTab.locator("#jv-visa-yes").evaluate((input) => input.classList.contains("ng-valid")), "jobvite: dispatched click should trigger Angular ng-valid");
    await jobviteTab.locator('label[for="jv-work-no"]').evaluate((label) => { label.textContent = "Yes"; });
    const ambiguous = await recognizeCurrentForm(jobvite);
    const refused = await applyDecisions(jobvite, ambiguous, [
      { fieldId: "work", action: "choose", value: "Yes", basis: null, reason: "Fixture answer", pause: null }
    ]);
    check(refused.applied === 0 && refused.unfilled.length === 1, "jobvite: duplicate labels must leave the radio group unchanged");
    await jobviteTab.close();

    scenarios += 1;
    const canadaTab = await context.newPage();
    await canadaTab.goto(`${JOBVITE_POSTING}/apply`);
    const canada = await createApplicationPage(canadaTab).jobviteConsent((options) => chooseResidenceOption("Canada", options));
    check(canada.result === "no-residence", `jobvite canada: ${JSON.stringify(canada)}`);
    const clicks = await canadaTab.evaluate(() => (window as unknown as { fixtureJobvite: { acceptClicks: number } }).fixtureJobvite.acceptClicks);
    check(clicks === 0 && /\/apply$/.test(canadaTab.url()), `jobvite canada: ${clicks} Accept clicks, at ${canadaTab.url()}`);
    await canadaTab.close();

    // An attestation form, with the settings on and off.
    const signedName = "Jordan Rivera";
    const fillAttestations = async (standing: StandingInputs | undefined) => {
      scenarios += 1;
      const tab = await context.newPage();
      await tab.goto(ATTESTATION_FORM);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const plan = planAutofill(form, {
        profile: { fullName: signedName, email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera" },
        resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID, standing
      });
      await applyDecisions(page, form, plan.decisions);
      const dom = await tab.evaluate(() => {
        const value = (id: string) => (document.getElementById(id) as HTMLInputElement).value;
        const checked = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;
        return {
          signature: value("signature"), date: value("signature_date"),
          certify: checked("certify"), background: checked("background"), retain: checked("retain"), usPerson: checked("us_person"), marketing: checked("marketing")
        };
      });
      await tab.close();
      return { plan, dom };
    };
    const signed = await fillAttestations({ acceptDataConsent: true, signAttestations: true, signatureName: signedName, today: "2026-11-20" });
    check(signed.dom.signature === signedName && signed.dom.date === "11/20/2026", `attestation: signature "${signed.dom.signature}", date "${signed.dom.date}"`);
    check(signed.dom.certify && signed.dom.background && signed.dom.retain, `attestation: boxes ${JSON.stringify(signed.dom)}`);
    check(!signed.dom.usPerson && !signed.dom.marketing, "attestation: the export-control or marketing box was checked");
    check(signed.plan.pauses.map((pause) => pause.fieldId).join(",") === "us_person", `attestation: pauses ${signed.plan.pauses.map((pause) => pause.fieldId).join(",")}`);
    const unsigned = await fillAttestations(undefined);
    check(!unsigned.dom.certify && !unsigned.dom.background && !unsigned.dom.retain && !unsigned.dom.usPerson && !unsigned.dom.marketing, `no settings: boxes ${JSON.stringify(unsigned.dom)}`);
    check(unsigned.dom.signature === "" && unsigned.dom.date === "", "no settings: the signature or date was filled");
    const unsignedPauses = new Set(unsigned.plan.pauses.map((pause) => pause.fieldId));
    check(["certify", "signature", "signature_date", "background", "retain", "us_person"].every((id) => unsignedPauses.has(id)), `no settings: pauses ${[...unsignedPauses].join(",")}`);

    // No password anywhere it must not be.
    const passwords = Object.values(readIcimsAccounts(file)).map((entry) => entry.password).filter((value): value is string => Boolean(value));
    check(passwords.length >= 3, `expected at least 3 saved passwords, found ${passwords.length}`);
    const rows = JSON.stringify(["application_events", "browser_sessions", "browser_runs"].map((table) => database.prepare(`SELECT * FROM ${table}`).all()));
    for (const password of passwords) {
      if (rows.includes(password)) failures.push("a password reached the database");
      if (captured.some((line) => line.includes(password))) failures.push("a password reached the console");
      if (caughtMessages.some((message) => message.includes(password))) failures.push("a password reached an error message");
    }
    if (caughtMessages.some((message) => message.includes(EMAIL))) failures.push("the account email reached an error message");
    if (captured.some((line) => line.includes("Rivera"))) failures.push("the legal name reached the console");
    database.close();
    await context.close();
  } finally {
    Object.assign(console, originals);
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`ACCOUNT_CONSENT_RUN_REPORT {"status":"failed","failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`ACCOUNT_CONSENT_RUN_REPORT {"status":"passed","scenarios":${scenarios}}`);
}

main().catch((error) => {
  console.error(`ACCOUNT_CONSENT_RUN_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.message : String(error)])}}`);
  process.exit(1);
});
