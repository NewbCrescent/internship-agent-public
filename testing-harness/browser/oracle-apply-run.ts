/**
 * Oracle Cloud HCM Candidate Experience's email and one-time-code step in
 * real Chromium against routed fictional pages (testing-harness/browser/
 * fixtures: oracle-candidate-experience.html, oracle-ce-email.html,
 * oracle-ce-section.html, oracle-ce-address.html). Every host resolves to nothing
 * (`--host-resolver-rules=MAP * ~NOTFOUND`), every document is served by
 * `context.route`, and every other request is aborted, so no network is
 * used. Never reads process.env for Gmail; the mailbox is a fake.
 *
 * Proves: the screens are told apart (posting, email, PIN, section form,
 * identity check, already applied, an unknown page); the email is typed, the
 * terms box ticked through its span, and Next clicked once, never Resend;
 * declined terms and a visible hCaptcha leave the email box empty; the right
 * code passes the PIN with one Verify click and a wrong one stops after one;
 * Oracle Digital Assistant's chatbot box is never a field (fails on the old
 * code); a start run passes the email step and fills the single-section form
 * with the consent logged (fails on the old code, which stopped at the email
 * step); a returning candidate's emailed code is entered and the
 * several-section form then stops the run, with the code in no console line,
 * database row, or error; and Oracle's default terms label proceeds exactly
 * when the standing data-consent rule covers it.
 *
 * Track 63 (each fails on the old code): the one-page section's "Import your
 * profile" box gets no file, its read-only email is left as it is, its
 * "+1 (United States)" country code is chosen, and its Address Line 1
 * type-ahead with no suggestions keeps the saved address; the quick email
 * verification on the job page (its `data-route`) is the email step, with
 * its Next in the form or a disabled round icon button outside it; and a
 * section page drawn late, after the email step or opened directly, is
 * read once its form is drawn.
 *
 * Track 103 (oracle-ce-address.html: the phone row captured, the popups
 * derived from Oracle's public CE bundle, the geography lists modelled):
 * in the grid release (15) and the listbox release (16) the "+1 (United
 * States)" country code is chosen though the box then shows only "+1", the
 * 500-row ZIP Code and City lists are searched by typing and their one
 * matching row picked, the saved county's "<County>, <ST>" row and the state
 * are chosen, and the run holds no pause (each fails on the old code); a ZIP
 * two places share pauses, never guessed (17); and a country code the site
 * does not keep pauses with its list closed, so Address Line 1 still keeps
 * the typed address (18, fails on the old code).
 *
 * Track 104 (oracle-ce-address.html: the address block's markup captured
 * 2026-11-27/29, its dependent lists derived from Oracle's public CE bundle
 * 2607.26, timings modelled): in (15) and (16) the ZIP row picked sets City,
 * County, and State through Oracle's loading placeholders, and those lists are
 * read back, never chosen again, while Oracle Maps' Address Line 1 keeps the
 * typed address though it shows suggestions (each fails on the old code); a
 * ZIP two places share picks the row naming the saved city (17, fails on the
 * old code); two rows naming the saved city still pause on the ZIP alone,
 * and the City row then fills County and State (17b); and a geography search
 * slower than 6 s is waited for (19, fails on the old code).
 *
 * Track 105 (oracle-ce-checkbox.html: the question markup captured from the
 * 2026-11-29 stop capture and the CSS from the tenant's public stylesheet, the
 * Knockout binding derived from Oracle's public CE bundle 2607.26): a check
 * decision on Oracle's zero-size hidden-control checkbox clicks its own label
 * once and reads the box back, while a skipped box and a box already checked
 * are never clicked (fails on the old code, which waited out the 10 s
 * timeout); a box the site puts back unchecked pauses after that one click,
 * never clicked again (20).
 *
 * Track 106 (oracle-ce-pills.html: question texts and layout captured
 * 2026-11-29 from a refused submit's evidence, pill markup derived from
 * Oracle's public CE bundle 2607.26; each fails on the old code): Oracle's
 * single-choice pill questions are read as radio questions once their
 * buttons are drawn (required from the label's class, Title optional), a
 * choice clicks its pill once and reads it back, a chosen pill is never
 * clicked, and a pill the site does not keep is unfillable after one click
 * (21); a start run answers 18+, work authorization, and sponsorship from
 * saved facts, leaves the current-employment and Covered DoD questions to
 * the candidate, leaves Title empty, and pauses on a required multi-select
 * pill question, so auto-submit is blocked (22); and Oracle's refused
 * submit names the questions it marked as invalid fields, a field-errors
 * hold, not a refusal (23). Track 111: the required multi-select pill question
 * (`cx-multiselectlist`, `__UNREAD__=1`) is read as one required multi-select
 * checkbox question (`oracle-multi-…`), no longer an unread question; a set
 * of two options presses both pills and a set of one leaves only it pressed,
 * read back (21), and its run pause is an ordinary open question (22).
 *
 * Track 120 (oracle-ce-easy-apply.html: the quick email step's markup and its
 * Next and cookie-notice geometry captured read-only 2026-12-01, the PIN, Easy
 * Apply, and already-applied pages derived from Oracle's public CE bundle
 * 2607.26): the email step at `/job/<id>/easy-apply/email` is read as the email
 * step, and its Next, whose centre sits under an accept-only cookie notice, is
 * clicked once at a point of it the page shows, never the notice (24, fails on
 * the old code); a start run then reaches the Easy Apply flow (25), a
 * returning candidate's code is entered once first (26), and a run may open
 * at the flow (27), as Track 142 below; and `/easy-apply/submission-exists`
 * is the already-applied screen (28).
 *
 * Track 126 (oracle-ce-email.html: Cantor Fitzgerald's 2026-12-02 capture of
 * the cookie banner's classes and labels, with fixed overlay, dismiss, and
 * late-reveal behaviour modelled): a direct `/apply/email` start run rejects
 * `I DECLINE` (never `I CONSENT`), logs `"I agree with the recruitment privacy
 * terms"` once, clicks `Next` once, and fills the section (29, fails on the
 * old code); and a late `I CONSENT` / `I DECLINE` banner revealed after the
 * terms toggle so it covers `Next` is rejected via `clickVisible` (`I DECLINE`
 * once, `I CONSENT` 0, `Next` once) and advances to `"form"` (30, fails on
 * the old code).
 *
 * Track 142 (oracle-ce-easy-apply.html: the undrawn Easy Apply shell captured
 * 2026-12-02, the drawn "Import your profile" and contact-information screens
 * and Oracle's link to its standard application derived from Oracle's public
 * CE bundle 2607.26, behaviour modelled; each fails on the old code): a start
 * run waits for the flow drawn 2.5 s late, clicks the standard-application
 * link once (nothing typed or uploaded in the flow) and fills the section,
 * with the consent and the link logged once (25); a returning candidate's
 * code is entered once first, and the code reaches no row, error, or console
 * line (26); a run opened at the flow takes the link (27); with no link the
 * run stops with the Track 120 reason and a capture of the drawn flow with
 * its parts and no typed email (31); and a link that does not open the form
 * is clicked once and stops with its fixed reason and a capture (32).
 *
 * Track 178 (oracle-ce-easy-apply.html's __COOKIEMODE__, modelled from
 * Worthington's 2026-12-05 run trace, where the accept-only notice's pulse
 * intercepted every click on Next): under the data-consent setting a notice
 * whose pulse covers all of Next is accepted once and Next clicked once
 * (33); with the setting off nothing is accepted and the step stops with
 * the Next-button reason (34, the setting-off guard, which passes on old and
 * new code); a notice shown only when the pointer reaches Next refuses the
 * first click, is accepted, and the click is tried once more (35); and a
 * start run behind the covering notice logs the acceptance once with the
 * button, heading, and notice text (36). (33), (35), and (36) fail on the
 * old code.
 *
 * Track 197 (oracle-ce-address.html's __LAYOUT__=flat, modelled on Lazard's
 * 2026-12-07 address block, run <run id>'s stop capture and pause records):
 * City and Postal Code lists whose rows read "<City>, <ST>" and
 * "<ZIP>, <City>, <ST>" and whose first page shows fewer than 500 distinct
 * rows are searched by typing and the saved city's and ZIP's rows picked
 * (37, fails on the old code, which paused both as plain lists); and a City
 * row naming another state is never picked (38, fails without the ZIP-only
 * typed-piece fallback).
 *
 * Usage: pnpm test:browser:oracle-apply
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { chromium, type Page } from "playwright-core";

import {
  approveApplication,
  evaluateAndPersistMatch,
  getBrowserRuns,
  prepareApplication,
  startBrowserRun,
  type MailMessage,
  type VerificationMailboxFactory
} from "@internship-agent/agent";
import {
  applyDecisions,
  choicesNotTaken,
  createApplicationPage,
  createPlaywrightPage,
  invalidFieldPauses,
  ensureNameShim,
  OracleApplyStepError,
  oracleApplySteps,
  readOracleInspectionIn,
  recognizeForm,
  stopEvidenceRoot,
  submitAndConfirm,
  SubmissionNeedsInput,
  type InvalidField,
  type OracleCookieAcceptance
} from "@internship-agent/browser";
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
import { autoSubmitBlockers, standingStatementDecision, type FillDecision, type StandingConsentSettings } from "@internship-agent/domain";

const PREFIX = "internship-agent-oracle-apply-";
const EMAIL = "jordan@example.test";
const CODE = "482913";
const HOST = "fixture.fa.ocs.oraclecloud.com";
const JOB = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/10001`;
/** A job page that asks for the email itself (the quick email verification, Track 63). */
const QUICK_JOB = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/10002`;
const QUICK_ROUTE = "job-details.quick-email-verification";
const QUICK_LABEL = "What's your email?";
const ADDRESS = "1 Example Way";
/** Oracle draws a late section this long after load; STEP_WAIT (8 s) waits well beyond it. */
const LATE_MS = 2_500;
const EMAIL_STEP = `${JOB}/apply/email`;
const SECTION_PATH = "/hcmUI/CandidateExperience/en/sites/CX_1/job/10001/apply/section/1";
const TENANT_TERMS = "I agree with the terms and conditions and consent to the processing of my personal data";
const DEFAULT_TERMS = "I agree with the terms and conditions";
const RECRUITMENT_TERMS = "I agree with the recruitment privacy terms";
const ODA = "oda-work-summary-text-area|input";
const DATA: StandingConsentSettings = { acceptDataConsent: true, signAttestations: false };
const STEP_WAIT = { timeoutMs: 8_000, pollMs: 100 };
/** (Track 106) The pill questions' field ids in oracle-ce-pills.html and their (fictional) texts. */
const PILL = {
  title: "oracle-choice-title-25", q1: "oracle-choice-FIXQ1-41", q2: "oracle-choice-FIXQ2-42", q3: "oracle-choice-FIXQ3-43",
  q4: "oracle-choice-FIXQ4-44", q5: "oracle-choice-FIXQ5-45"
};
const Q1 = "Are you currently employed by Examplar Group or one of Examplar Group’s operating companies?";
const Q2 = "Are you, or have you been in the last 2 years, a “Covered DoD official”?";
const Q3 = "Are you 18 years of age or older?";
const Q4 = "Are you currently legally authorized to work in the United States?";
const Q5 = "Do you now or will you in the future require sponsorship for a work visa?";
const UNREAD_LABEL = "Which fixture teams interest you?";
/** (Track 120) A job whose quick email step leads to Oracle's Easy Apply flow (oracle-ce-easy-apply.html). */
const EASY_JOB = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/10003`;
const EASY_EMAIL = `${EASY_JOB}/easy-apply/email`;
const EASY_PATH = "/hcmUI/CandidateExperience/en/sites/CX_1/job/10003/easy-apply";
const EASY_AFTER_EMAIL = `Oracle Cloud HCM at ${HOST} opened its Easy Apply application after the email step (at ${EASY_PATH}), which the agent does not fill yet; nothing else was entered. Apply in your own browser.`;
/** (Track 142) The base section Oracle's standard-application link leads to from the Easy Apply flow. */
const EASY_SECTION_PATH = "/hcmUI/CandidateExperience/en/sites/CX_1/job/10003/apply/section/1";
const EASY_LINK_STUCK = `Oracle Cloud HCM at ${HOST}: the link from its Easy Apply application to its standard application did not open the application form (at ${EASY_PATH}); nothing was entered. Apply in your own browser.`;
const EASY_OPENED_EVENT = `Opened the standard application from Oracle's Easy Apply application (Oracle Cloud HCM at ${HOST})`;

type Scenario = {
  flow: "new" | "pin" | "identity" | "already" | "stuck" | "captcha-after"; terms: string | null; captcha: boolean; pagination: "single" | "multi";
  route?: string; emailLabel?: string; nextMode?: "form" | "outside"; delay?: number; sessionEmail?: string;
  /** (Track 103) The section served: the base one (oracle-ce-section.html), the phone-and-address one (oracle-ce-address.html),
   * (Track 105) the one with Oracle's hidden-control checkboxes (oracle-ce-checkbox.html), or (Track 106) the one with
   * Oracle's pill questions (oracle-ce-pills.html). */
  section?: "base" | "address" | "checkbox" | "pills"; popup?: "grid" | "listbox"; keep?: boolean;
  /** (Track 106) The pills section adds a required multi-select pill question. */
  unread?: boolean;
  /** (Track 104) 1: a second place shares the ZIP; 2: a second row names the saved city with another county. */
  sharedZip?: 0 | 1 | 2;
  /** (Track 104) How long a typed geography search shows it is loading, and how long a parent list's loading placeholder stays (ms). */
  searchMs?: number; cascadeMs?: number;
  /** (Track 197) The address block's layout: State > County > City > ZIP (the default), or flat (Lazard's: no County,
   * "<City>, <ST>" and "<ZIP>, <City>, <ST>" rows, fewer than 500 distinct rows on opening). */
  layout?: "county" | "flat";
  /** (Track 126) Cantor-shaped cookie banner covering Next on /apply/email (immediate or revealed on terms toggle). */
  cookie?: "decline-over-next" | "late-decline-over-next";
};
type FixtureState = {
  email: string; terms: boolean; nextClicks: number; verifyClicks: number; resendClicks: number; codeRequests: number;
  consentAcceptClicks?: number; consentDeclineClicks?: number;
};
/** (Track 120) oracle-ce-easy-apply.html's record: the email page's extra counters and the honeypot's value. */
type EasyFixtureState = FixtureState & { phoneClicks: number; cookieClicks: number; honeypot: string };

function saveFact(database: DatabaseSync, key: "authorized_to_work" | "requires_sponsorship" | "available_start_date" | "county" | "age_18_or_older", scope: { kind: "country"; code: string } | { kind: "global" }, value: boolean | string) {
  saveCandidateFact(database, {
    candidateId: LOCAL_CANDIDATE_ID, key, scope, value, source: "user",
    sourceDetail: { kind: "remembered_answer", question: "Seeded for tests." }, confidence: 1, rememberedAt: "2026-09-22T12:00:00.000Z"
  });
}

/** The seeded posting as an approved external application (fictional evidence and profile); `place` adds a fictional city, state, ZIP, and county (Track 103). */
function approvedJob(database: DatabaseSync, place = false): string {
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
  approveApplication(row.id, { database });
  saveCandidate(database, LOCAL_CANDIDATE_ID, {
    fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: "+1 555 0100", addressCountry: "United States",
    addressLine1: ADDRESS, ...(place ? { addressCity: "Fixtureville", addressRegion: "CA", addressPostalCode: "95999" } : {})
  });
  if (place) saveFact(database, "county", { kind: "global" }, "Example County");
  return row.id;
}

function dumpTables(database: DatabaseSync): string {
  const tables = (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((row) => row.name);
  return JSON.stringify(tables.map((table) => database.prepare(`SELECT * FROM "${table}"`).all()));
}
const occurrences = (text: string, needle: string) => text.split(needle).length - 1;

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  const captured: string[] = [];
  const originals = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  let scenarios = 0;
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const posting = fixture("oracle-candidate-experience.html");
    const emailTemplate = fixture("oracle-ce-email.html");
    const sectionTemplate = fixture("oracle-ce-section.html");
    const addressTemplate = fixture("oracle-ce-address.html");
    const checkboxTemplate = fixture("oracle-ce-checkbox.html");
    const pillsTemplate = fixture("oracle-ce-pills.html");
    const easyTemplate = fixture("oracle-ce-easy-apply.html");
    /** (Track 120) What the Easy Apply email step's Next leads to: the flow, or the PIN first (a returning candidate). */
    let easyFlow: "new" | "pin" = "new";
    /** (Track 142) The Easy Apply screen drawn, its standard-application link, and how long after load it is drawn. */
    let easyView: "import" | "fixer" = "import";
    let easyLink: "1" | "0" | "stuck" = "1";
    let easyDrawMs = LATE_MS;
    /** (Track 178) The cookie notice on the Easy Apply email step: the captured geometry, covering all of Next, or shown only when the pointer reaches Next. */
    let easyCookie: "partial" | "covering" | "late" = "partial";
    const EASY_ROUTES = { email: "job-details.quick-email-verification", pin: "job-details.quick-pin-verification", flow: "quick-apply-flow", exists: "job-details.quick-existing-submission" } as const;
    const easyDocument = (page: keyof typeof EASY_ROUTES) => {
      let html = easyTemplate;
      for (const other of Object.keys(EASY_ROUTES)) {
        if (other !== page) html = html.replace(new RegExp(`<!--PAGE:${other}-->[\\s\\S]*?<!--/PAGE:${other}-->`), "");
      }
      return html.replaceAll("__PAGE__", page).replaceAll("__ROUTE__", EASY_ROUTES[page]).replaceAll("__FLOW__", easyFlow).replaceAll("__CODE__", CODE)
        .replaceAll("__EASYVIEW__", easyView).replaceAll("__EASYLINK__", easyLink).replaceAll("__DRAWMS__", String(easyDrawMs))
        .replaceAll("__COOKIEMODE__", easyCookie);
    };
    let scenario: Scenario = { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single" };
    const cookieMarkup = (mode: Scenario["cookie"]) => {
      if (!mode) return "";
      const attr = mode === "late-decline-over-next" ? ' data-cookie="late"' : "";
      return [
        `<div class="cookie-consent-modal cookie-consent-site narrow"${attr}>`,
        '  <div class="cookie-consent__pulse">',
        '    <div class="cookie-consent__content" role="dialog" aria-label="Cookie Consent Message">',
        '      <div id="cookieConsentMessage">',
        '        <p>This site uses cookies to operate and improve your experience. <a class="cookie-consent__read-more" href="#cookie-policy">Learn more</a></p>',
        '      </div>',
        '      <div class="cookie-consent__buttons">',
        '        <button type="button" class="cookie-consent__button button accept app-dialog__footer-button large">I CONSENT</button>',
        '        <button type="button" class="cookie-consent__button button decline app-dialog__footer-button large">I DECLINE</button>',
        '      </div>',
        '    </div>',
        '  </div>',
        '</div>'
      ].join("\n");
    };
    const emailDocument = () => {
      let html = emailTemplate
        .replaceAll("__ROUTE__", scenario.route ?? "")
        .replaceAll("__EMAIL_LABEL__", scenario.emailLabel ?? "Email Address")
        .replaceAll("__NEXT_MODE__", scenario.nextMode ?? "form")
        .replaceAll("__FLOW__", scenario.flow)
        .replaceAll("__CODE__", CODE)
        .replaceAll("__CAPTCHA__", scenario.captcha ? '<iframe class="captcha-frame" src="https://newassets.hcaptcha.com/captcha/v1/fixture"></iframe>' : "")
        .replaceAll("<!--COOKIE-->", cookieMarkup(scenario.cookie));
      if (scenario.terms === null) html = html.replace(/<!--TERMS-->[\s\S]*?<!--\/TERMS-->/, "");
      else html = html.replaceAll("__TERMS__", scenario.terms);
      return html;
    };
    const sectionDocument = () => scenario.section === "pills" ? pillsTemplate
      .replaceAll("__KEEP__", scenario.keep === false ? "0" : "1")
      .replaceAll("__UNREAD__", scenario.unread ? "1" : "0")
      : scenario.section === "checkbox" ? checkboxTemplate.replaceAll("__KEEP__", scenario.keep === false ? "0" : "1")
      : scenario.section === "address" ? addressTemplate
      .replaceAll("__LAYOUT__", scenario.layout ?? "county")
      .replaceAll("__POPUP__", scenario.popup ?? "grid")
      .replaceAll("__KEEP__", scenario.keep === false ? "0" : "1")
      .replaceAll("__SHAREDZIP__", String(scenario.sharedZip ?? 0))
      .replaceAll("__SEARCHMS__", String(scenario.searchMs ?? 300))
      .replaceAll("__CASCADEMS__", String(scenario.cascadeMs ?? 1200))
      .replaceAll("__SESSION_EMAIL__", scenario.sessionEmail ?? "") : sectionTemplate
      .replaceAll("__PAGINATION__", scenario.pagination)
      .replaceAll("__DELAY__", String(scenario.delay ?? 0))
      .replaceAll("__SESSION_EMAIL__", scenario.sessionEmail ?? "");
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && url.hostname === HOST && request.resourceType() === "document") {
        const path = url.pathname.replace(/\/$/, "");
        const body = path === `${EASY_PATH}/email` ? easyDocument("email")
          : path === `${EASY_PATH}/pin` ? easyDocument("pin")
          : path === `${EASY_PATH}/submission-exists` ? easyDocument("exists")
          : path === EASY_PATH ? easyDocument("flow")
          : path === new URL(JOB).pathname ? posting
          : path.endsWith("/apply/email") || path === new URL(QUICK_JOB).pathname ? emailDocument()
            : path.endsWith("/apply/section/1") ? sectionDocument()
              : path.endsWith("/apply/unknown") ? "<!doctype html><html><head><title>Fixture</title></head><body><main><p>Loading your application.</p></main></body></html>"
                : null;
        if (body !== null) {
          await route.fulfill({ status: 200, contentType: "text/html", body });
          return;
        }
      }
      await route.abort();
    });
    // The code "arrives" in the fake mailbox only once the fixture asked Oracle for it.
    let codeRequestedAt: Date | null = null;
    await context.exposeBinding("fixtureOracleCodeRequested", () => { codeRequestedAt = new Date(); });
    const mailbox: VerificationMailboxFactory = async () => ({
      messagesSince: async (_since, relevant) => {
        if (!codeRequestedAt) return [];
        const message: MailMessage = {
          from: "Fixture Robotics Careers <fixture.fa.sender@workflow.mail.us2.cloud.oracle.com>", subject: "Confirm your identity",
          receivedAt: new Date(codeRequestedAt.getTime() + 1_000), text: `Your verification code is ${CODE}. It expires in 10 minutes.`, html: ""
        };
        return [message].filter((entry) => relevant({ from: entry.from, subject: entry.subject }));
      },
      close: async () => undefined
    });
    context.on("console", (message) => captured.push(message.text()));
    for (const level of ["log", "warn", "error", "info", "debug"] as const) {
      console[level] = (...args: unknown[]) => { captured.push(args.map(String).join(" ")); };
    }

    const state = (tab: Page) => tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-oracle") || "{}") as FixtureState);
    const imports = (tab: Page) => tab.evaluate(() => (JSON.parse(localStorage.getItem("fixture-oracle-section") || "{}") as { imported?: number }).imported ?? -1);
    const value = (tab: Page, selector: string) => tab.evaluate((query) => (document.querySelector(query) as HTMLInputElement | null)?.value ?? null, selector);
    const open = async (next: Partial<Scenario>, url = EMAIL_STEP) => {
      scenario = { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", ...next };
      codeRequestedAt = null;
      const tab = await context.newPage();
      await tab.goto(url);
      return tab;
    };
    const always = () => true;

    // (1) The screens.
    scenarios += 1;
    {
      const tab = await open({}, JOB);
      const steps = oracleApplySteps(tab);
      const screen = await steps.screen();
      check(screen !== "email" && screen !== "form", `screens: the posting reads as ${screen}`);
      await tab.goto(EMAIL_STEP);
      check((await steps.screen()) === "email", `screens: the email step reads as ${await steps.screen()}`);
      await tab.goto(`https://${HOST}${SECTION_PATH}`);
      check((await steps.screen()) === "form", `screens: the section reads as ${await steps.screen()}`);
      await tab.goto(`${JOB}/apply/unknown`);
      check((await steps.screen()) === "other", `screens: an unknown page reads as ${await steps.screen()}`);
      await tab.close();
      for (const [flow, expected] of [["pin", "pin"], ["identity", "identity"], ["already", "already-applied"]] as const) {
        const flowTab = await open({ flow });
        const result = await oracleApplySteps(flowTab).submitEmail(EMAIL, always, STEP_WAIT);
        check(result.result === "next" && result.screen === expected, `screens: ${flow} after Next reads as ${JSON.stringify(result)}`);
        check((await oracleApplySteps(flowTab).screen()) === expected, `screens: ${flow} screen() reads as ${await oracleApplySteps(flowTab).screen()}`);
        await flowTab.close();
      }
    }

    // (2) A new candidate: the email typed, the terms ticked through the span, Next clicked once.
    scenarios += 1;
    {
      const tab = await open({ flow: "new" });
      const statements: string[] = [];
      const result = await oracleApplySteps(tab).submitEmail(EMAIL, (statement) => { statements.push(statement); return true; }, STEP_WAIT);
      check(result.result === "next" && result.screen === "form" && result.accepted === TENANT_TERMS, `new: ${JSON.stringify(result)}`);
      check(statements.length === 1 && statements[0] === TENANT_TERMS, `new: the terms statement read was ${JSON.stringify(statements)}`);
      check(new URL(tab.url()).pathname === SECTION_PATH, `new: not on the section (${tab.url()})`);
      const after = await state(tab);
      check(after.email === EMAIL && after.terms && after.nextClicks === 1 && after.resendClicks === 0, `new: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (3) Terms declined: nothing typed, Next never clicked.
    scenarios += 1;
    {
      const tab = await open({ flow: "new" });
      const result = await oracleApplySteps(tab).submitEmail(EMAIL, () => false, STEP_WAIT);
      check(result.result === "terms-declined" && result.statement === TENANT_TERMS, `declined: ${JSON.stringify(result)}`);
      check((await value(tab, "#primary-email-0")) === "", "declined: the email was typed");
      check((await state(tab)).nextClicks === 0, "declined: Next was clicked");
      await tab.close();
    }

    // (4) A visible hCaptcha on the email step: nothing typed.
    scenarios += 1;
    {
      const tab = await open({ flow: "new", captcha: true });
      const result = await oracleApplySteps(tab).submitEmail(EMAIL, always, STEP_WAIT);
      check(result.result === "captcha", `captcha: ${JSON.stringify(result)}`);
      check((await value(tab, "#primary-email-0")) === "", "captcha: the email was typed");
      check((await state(tab)).nextClicks === 0, "captcha: Next was clicked");
      await tab.close();
    }

    // (5) The PIN: the right code passes with one Verify; a wrong one stops after one, never Resend.
    scenarios += 1;
    {
      const tab = await open({ flow: "pin", terms: null });
      const steps = oracleApplySteps(tab);
      const emailed = await steps.submitEmail(EMAIL, always, STEP_WAIT);
      check(emailed.result === "next" && emailed.screen === "pin" && emailed.accepted === null, `pin: ${JSON.stringify(emailed)}`);
      const entered = await steps.enterCode(CODE, STEP_WAIT);
      check(entered.result === "next" && entered.screen === "form", `pin right: ${JSON.stringify(entered)}`);
      const after = await state(tab);
      check(after.verifyClicks === 1 && after.resendClicks === 0, `pin right: fixture state ${JSON.stringify(after)}`);
      await tab.close();

      const wrongTab = await open({ flow: "pin", terms: null });
      const wrongSteps = oracleApplySteps(wrongTab);
      await wrongSteps.submitEmail(EMAIL, always, STEP_WAIT);
      const refused = await wrongSteps.enterCode("111111", STEP_WAIT);
      check(refused.result === "wrong-code", `pin wrong: ${JSON.stringify(refused)}`);
      const wrongState = await state(wrongTab);
      check(wrongState.verifyClicks === 1 && wrongState.resendClicks === 0, `pin wrong: fixture state ${JSON.stringify(wrongState)}`);
      check(!(await wrongTab.locator("#keep-signed-in").isChecked()), "pin wrong: keep-signed-in was checked");
      await wrongTab.close();
    }

    // (6) Oracle Digital Assistant's chatbot box is never a field (email step and section).
    scenarios += 1;
    {
      for (const url of [EMAIL_STEP, `https://${HOST}${SECTION_PATH}`]) {
        const tab = await open({ flow: "new" }, url);
        const controls = await createPlaywrightPage(tab).collectControls();
        const form = recognizeForm(tab.url(), await tab.title(), controls);
        check(!controls.some((control) => control.id === ODA), `oda: ${url} reports the chatbot box as a control`);
        check(!form.fields.some((field) => field.id === ODA || field.id.includes("oda-work-summary")), `oda: ${url} reports the chatbot box as a field`);
        await tab.close();
      }
    }

    // The run closes its page; the kept tab stays open so the DOM can be read after the run.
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
    /** The section's values by their first-drawn ids (an import redraw renames them, so they read null). */
    const sectionValues = (tab: Page) => tab.evaluate(() => {
      const read = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? null;
      return {
        first: read("firstName-1"), last: read("lastName-2"), email: read("email-3"), phone: read("phoneNumber-4"),
        countryCode: read("phoneCountryCode-6"), address: read("addressLine1-7"),
        emailReadOnly: (document.getElementById("email-3") as HTMLInputElement | null)?.readOnly === true,
        resume: (document.getElementById("attachment-upload-5") as HTMLInputElement | null)?.files?.length ?? 0,
        importFiles: (document.getElementById("profile-import-upload") as HTMLInputElement | null)?.files?.length ?? 0,
        oda: (document.getElementById("oda-work-summary-text-area|input") as HTMLTextAreaElement | null)?.value ?? null
      };
    });
    /** A start run from `url` in a fresh database; the report, or the error it stopped with. */
    const startRun = async (name: string, url: string, next: Scenario, place = false, extra?: (database: DatabaseSync) => void) => {
      scenario = next;
      codeRequestedAt = null;
      const database = createDatabase(join(temp, `${name}.sqlite`));
      const jobId = approvedJob(database, place);
      extra?.(database);
      try {
        const report = await startBrowserRun(jobId, url, {
          database, dataDir: join(temp, `data-${name}`), openPage, renderPdf, voiceDrafter: null,
          standingConsent: DATA, oracleEmailStep: { mailbox, mailboxAddress: EMAIL, codeWait: { pollMs: 50, timeoutMs: 3_000 }, stepWait: STEP_WAIT }
        });
        return { database, jobId, report, error: null };
      } catch (error) {
        return { database, jobId, report: null, error: error instanceof Error ? error : new Error(String(error)) };
      }
    };

    // (7) A start run: the email step passed, the single-section form filled, the consent logged.
    scenarios += 1;
    {
      scenario = { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single" };
      codeRequestedAt = null;
      const database = createDatabase(join(temp, "start.sqlite"));
      const jobId = approvedJob(database);
      try {
        const report = await startBrowserRun(jobId, JOB, {
          database, dataDir: join(temp, "data-start"), openPage, renderPdf, voiceDrafter: null,
          standingConsent: DATA, oracleEmailStep: { mailbox, mailboxAddress: EMAIL, codeWait: { pollMs: 50, timeoutMs: 3_000 }, stepWait: STEP_WAIT }
        });
        check(report.run.status === "awaiting-approval", `start: run status ${report.run.status} (pauses ${report.run.pauses.map((pause) => pause.label).join(" | ")})`);
        check(report.run.applicationUrl === EMAIL_STEP, `start: saved address ${report.run.applicationUrl}`);
        const events = (database.prepare("SELECT detail FROM application_events WHERE job_id = ?").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");
        check(events.includes(`Accepted data consent: '${TENANT_TERMS}' (Oracle Cloud HCM email step at ${HOST})`), "start: no consent event");
        const tab = tabs.at(-1)!;
        check(new URL(tab.url()).pathname === SECTION_PATH, `start: the page is at ${tab.url()}`);
        const dom = await sectionValues(tab);
        check(dom.first === "Jordan" && dom.last === "Rivera" && dom.email === EMAIL && Boolean(dom.phone), `start: section values ${JSON.stringify(dom)}`);
        check(dom.resume === 1, `start: ${dom.resume} resume files uploaded`);
        check(dom.oda === "", "start: the chatbot box was typed into");
        check((await state(tab)).nextClicks === 1, "start: Next was not clicked exactly once");
        // Track 63: the import box, the read-only email, the "+1 (United States)" code, and the address type-ahead.
        check((await imports(tab)) === 0, `start: the profile import box received ${await imports(tab)} files`);
        check(dom.importFiles === 0, "start: a file sits in the profile import box");
        check(dom.emailReadOnly, "start: the email box is no longer read-only");
        check(dom.countryCode === "+1 (United States)", `start: the country code shows ${JSON.stringify(dom.countryCode)}`);
        check(dom.address === ADDRESS, `start: Address Line 1 holds ${JSON.stringify(dom.address)}`);
        check(report.run.pauses.length === 0, `start: paused on ${report.run.pauses.map((pause) => pause.label).join(" | ")}`);
      } catch (error) {
        failures.push(`start: ${error instanceof Error ? error.message : String(error)}`);
      }
      for (const tab of tabs.splice(0)) await tab.close();
      database.close();
    }

    // (8) A returning candidate: the emailed code entered, then the several-section form stops the run.
    scenarios += 1;
    {
      scenario = { flow: "pin", terms: null, captcha: false, pagination: "multi" };
      codeRequestedAt = null;
      const database = createDatabase(join(temp, "pin.sqlite"));
      const jobId = approvedJob(database);
      const before = occurrences(dumpTables(database), CODE);
      let caught: Error | null = null;
      try {
        await startBrowserRun(jobId, JOB, {
          database, dataDir: join(temp, "data-pin"), openPage, renderPdf, voiceDrafter: null,
          standingConsent: DATA, oracleEmailStep: { mailbox, mailboxAddress: EMAIL, codeWait: { pollMs: 50, timeoutMs: 5_000 }, stepWait: STEP_WAIT }
        });
      } catch (error) {
        caught = error instanceof Error ? error : new Error(String(error));
      }
      check(codeRequestedAt !== null, "pin run: the fixture never asked for a code");
      check(caught !== null && caught.message.includes(`The application at ${HOST} continues over several pages`), `pin run: ${caught?.message ?? "no stop"}`);
      check(getBrowserRuns(jobId, database).length === 0, "pin run: a run was saved");
      const pinTab = tabs.at(-1);
      check(pinTab !== undefined && (await state(pinTab)).verifyClicks === 1 && (await state(pinTab)).resendClicks === 0, "pin run: Verify was not clicked exactly once, or Resend was clicked");
      for (const tab of tabs.splice(0)) await tab.close();
      check(occurrences(dumpTables(database), CODE) === before, "pin run: the code reached the database");
      check(!(caught?.message ?? "").includes(CODE), "pin run: the code reached the error");
      database.close();
    }

    // (9) Oracle's default terms label is accepted under the standing data-consent setting (terms-of-use group) and declined without it.
    scenarios += 1;
    {
      const tab = await open({ flow: "new", terms: DEFAULT_TERMS });
      const result = await oracleApplySteps(tab).submitEmail(EMAIL, (statement) => standingStatementDecision(statement, DATA).verdict === "accept", STEP_WAIT);
      check(result.result === "next" && result.screen === "form" && result.accepted === DEFAULT_TERMS, `default terms (data consent on): ${JSON.stringify(result)}`);
      check((await state(tab)).email === EMAIL, "default terms (data consent on): the email was not submitted");
      await tab.close();
      const noConsent: StandingConsentSettings = { ...DATA, acceptDataConsent: false };
      const declinedTab = await open({ flow: "new", terms: DEFAULT_TERMS });
      const declined = await oracleApplySteps(declinedTab).submitEmail(EMAIL, (statement) => standingStatementDecision(statement, noConsent).verdict === "accept", STEP_WAIT);
      check(declined.result === "terms-declined" && declined.statement === DEFAULT_TERMS, `default terms (data consent off): ${JSON.stringify(declined)}`);
      check((await value(declinedTab, "#primary-email-0")) === "", "default terms (data consent off): the email was typed");
      check((await state(declinedTab)).nextClicks === 0, "default terms (data consent off): Next was clicked");
      await declinedTab.close();
    }

    // (10) The quick email verification on the job page (its data-route) is the email step: typed, Next clicked once.
    scenarios += 1;
    {
      const tab = await open({ flow: "new", route: QUICK_ROUTE, emailLabel: QUICK_LABEL }, QUICK_JOB);
      const steps = oracleApplySteps(tab);
      check((await steps.screen()) === "email", `quick: the job page's email step reads as ${await steps.screen()}`);
      const result = await steps.submitEmail(EMAIL, always, STEP_WAIT);
      check(result.result === "next" && result.screen === "form" && result.accepted === TENANT_TERMS, `quick: ${JSON.stringify(result)}`);
      const after = await state(tab);
      check(after.email === EMAIL && after.nextClicks === 1 && after.resendClicks === 0, `quick: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (11) Its Next outside the form, disabled until the email and the terms are given: clicked once; declined terms type nothing.
    scenarios += 1;
    {
      const quick: Partial<Scenario> = { flow: "new", route: QUICK_ROUTE, emailLabel: QUICK_LABEL, nextMode: "outside" };
      const tab = await open(quick, QUICK_JOB);
      check((await tab.locator(".apply-flow-pagination__round-button").isDisabled()), "quick outside: the round Next starts enabled");
      const result = await oracleApplySteps(tab).submitEmail(EMAIL, always, STEP_WAIT);
      check(result.result === "next" && result.screen === "form", `quick outside: ${JSON.stringify(result)}`);
      const after = await state(tab);
      check(after.email === EMAIL && after.nextClicks === 1, `quick outside: fixture state ${JSON.stringify(after)}`);
      await tab.close();
      const declinedTab = await open(quick, QUICK_JOB);
      const declined = await oracleApplySteps(declinedTab).submitEmail(EMAIL, () => false, STEP_WAIT);
      check(declined.result === "terms-declined", `quick outside declined: ${JSON.stringify(declined)}`);
      check((await value(declinedTab, "#primary-email-0")) === "", "quick outside declined: the email was typed");
      check((await state(declinedTab)).nextClicks === 0, "quick outside declined: Next was clicked");
      await declinedTab.close();
    }

    // (12) A start run from the quick job page passes its email step and fills the section.
    scenarios += 1;
    {
      const { database, jobId, report, error } = await startRun("quick", QUICK_JOB, { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", route: QUICK_ROUTE, emailLabel: QUICK_LABEL, nextMode: "outside" });
      check(error === null, `quick run: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `quick run: run status ${report?.run.status} (pauses ${report?.run.pauses.map((pause) => pause.label).join(" | ")})`);
      check(getBrowserRuns(jobId, database).length === 1, "quick run: no run was saved");
      const tab = tabs.at(-1);
      const dom = tab ? await sectionValues(tab) : null;
      check(dom?.first === "Jordan" && dom.email === EMAIL, `quick run: section values ${JSON.stringify(dom)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (13) A section Oracle draws late after the email step is read once drawn.
    scenarios += 1;
    {
      const { database, jobId, report, error } = await startRun("late", JOB, { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", delay: LATE_MS });
      check(error === null, `late section: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `late section: run status ${report?.run.status} (pauses ${report?.run.pauses.map((pause) => pause.label).join(" | ")})`);
      check(getBrowserRuns(jobId, database).length === 1, "late section: no run was saved");
      const tab = tabs.at(-1);
      const dom = tab ? await sectionValues(tab) : null;
      check(dom?.first === "Jordan" && dom.last === "Rivera" && dom.resume === 1 && dom.importFiles === 0, `late section: section values ${JSON.stringify(dom)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (14) A run opened at a late section (a signed-in session skips the email step) is read once drawn.
    scenarios += 1;
    {
      const { database, jobId, report, error } = await startRun("direct", `https://${HOST}${SECTION_PATH}`, {
        flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", delay: LATE_MS, sessionEmail: EMAIL
      });
      check(error === null, `direct section: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `direct section: run status ${report?.run.status} (pauses ${report?.run.pauses.map((pause) => pause.label).join(" | ")})`);
      check(getBrowserRuns(jobId, database).length === 1, "direct section: no run was saved");
      const tab = tabs.at(-1);
      const dom = tab ? await sectionValues(tab) : null;
      check(dom?.first === "Jordan" && dom.resume === 1 && dom.importFiles === 0, `direct section: section values ${JSON.stringify(dom)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // Track 103: the phone-and-address section's boxes, the full option each list recorded, and whether the country-code list is open.
    const addressValues = (tab: Page) => tab.evaluate(() => {
      const read = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value ?? null;
      const popup = document.getElementById("country-codes-dropdownphoneNumber-listbox");
      return {
        code: read("country-codes-dropdownphoneNumber"), zip: read("postalCode-1"), city: read("city-1"), county: read("region1-1"),
        state: read("region2-1"), address: read("addressLine1-1"),
        codeListOpen: (popup !== null && popup.getClientRects().length > 0)
          || document.getElementById("country-codes-dropdownphoneNumber")?.getAttribute("aria-expanded") !== "false",
        choices: JSON.parse(localStorage.getItem("fixture-oracle-address") || "{}") as Record<string, string>,
        // (Track 104) The lists Oracle set from a chosen row, and the loading placeholders still drawn.
        cascade: JSON.parse(localStorage.getItem("fixture-oracle-address-cascade") || "{}") as Record<string, string>,
        placeholders: document.querySelectorAll(".cx-select--loading").length
      };
    });
    const addressScenario = (popup: "grid" | "listbox", extra: Partial<Scenario> = {}): Scenario => ({
      flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", section: "address", popup, ...extra
    });
    const pauseLine = (pauses: Array<{ label: string; question: string }> | undefined) => (pauses ?? []).map((pause) => `${pause.label}: ${pause.question}`).join(" | ");
    const CODE_LIST = "country-codes-dropdownphoneNumber";

    // (15)–(16) Track 103: the grid and listbox releases: the country code and the ZIP chosen, no pause. Track 104: the ZIP row
    // sets City, County, and State (Oracle's dependent lists), which are read back and never chosen again; Address Line 1
    // (Oracle Maps) keeps the typed address though it shows suggestions.
    for (const popup of ["grid", "listbox"] as const) {
      scenarios += 1;
      const name = `address-${popup}`;
      const { database, report, error } = await startRun(name, JOB, addressScenario(popup), true);
      check(error === null, `${name}: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval" && report.run.pauses.length === 0,
        `${name}: run status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom?.choices[CODE_LIST] === "+1 (United States)" && dom.code === "+1", `${name}: country code ${JSON.stringify(dom?.choices[CODE_LIST])} shown ${JSON.stringify(dom?.code)}`);
      check(dom?.choices["postalCode-1"] === "95999, Fixtureville, Example, CA" && dom.zip === "95999", `${name}: ZIP ${JSON.stringify(dom?.choices["postalCode-1"])}`);
      check(dom?.city === "Fixtureville" && dom.cascade["city-1"] === "Fixtureville" && dom.choices["city-1"] === undefined,
        `${name}: City shown ${JSON.stringify(dom?.city)} cascade ${JSON.stringify(dom?.cascade["city-1"])} chosen ${JSON.stringify(dom?.choices["city-1"])}`);
      check(dom?.county === "Example" && dom.cascade["region1-1"] === "Example" && dom.choices["region1-1"] === undefined,
        `${name}: County shown ${JSON.stringify(dom?.county)} cascade ${JSON.stringify(dom?.cascade["region1-1"])} chosen ${JSON.stringify(dom?.choices["region1-1"])}`);
      check(dom?.state === "CA" && dom.cascade["region2-1"] === "CA" && dom.choices["region2-1"] === undefined,
        `${name}: State shown ${JSON.stringify(dom?.state)} cascade ${JSON.stringify(dom?.cascade["region2-1"])} chosen ${JSON.stringify(dom?.choices["region2-1"])}`);
      check(dom?.address === ADDRESS && dom.choices["addressLine1-1"] === ADDRESS, `${name}: Address Line 1 holds ${JSON.stringify(dom?.address)}`);
      check(dom?.placeholders === 0, `${name}: ${dom?.placeholders} loading placeholders left`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (17) Track 104: a ZIP two places share picks the row naming the saved city, never the other; no pause.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-shared-zip", JOB, addressScenario("listbox", { sharedZip: 1 }), true);
      check(error === null, `shared ZIP: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval" && report.run.pauses.length === 0, `shared ZIP: pauses ${pauseLine(report?.run.pauses)}`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom?.choices["postalCode-1"] === "95999, Fixtureville, Example, CA" && dom.zip === "95999", `shared ZIP: ZIP ${JSON.stringify(dom?.choices["postalCode-1"])}`);
      check(dom?.city === "Fixtureville" && dom.county === "Example" && dom.state === "CA", `shared ZIP: boxes ${JSON.stringify([dom?.city, dom?.county, dom?.state])}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (17b) Track 104: two ZIP rows naming the saved city pause on the ZIP, never guessed; the City row then sets County and State.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-shared-zip-city", JOB, addressScenario("grid", { sharedZip: 2 }), true);
      check(error === null, `shared ZIP and city: stopped: ${error?.message ?? ""}`);
      const zipPause = report?.run.pauses.find((pause) => pause.label === "ZIP Code");
      check(zipPause !== undefined && zipPause.question.includes("no suggestion matched"), `shared ZIP and city: pauses ${pauseLine(report?.run.pauses)}`);
      check((report?.run.pauses.length ?? 0) === 1, `shared ZIP and city: other pauses ${pauseLine(report?.run.pauses)}`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom !== null && dom.choices["postalCode-1"] === undefined, `shared ZIP and city: a ZIP was chosen: ${JSON.stringify(dom?.choices["postalCode-1"])}`);
      check(dom?.choices["city-1"] === "Fixtureville, Example, CA" && dom.city === "Fixtureville", `shared ZIP and city: City ${JSON.stringify(dom?.choices["city-1"])}`);
      check(dom?.state === "CA" && dom.cascade["region2-1"] === "CA" && dom.choices["region2-1"] === undefined
        && dom.county === "Example" && dom.cascade["region1-1"] === "Example" && dom.choices["region1-1"] === undefined,
        `shared ZIP and city: State and County ${JSON.stringify({ state: dom?.state, county: dom?.county, cascade: dom?.cascade, choices: dom?.choices })}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (18) A country code the site does not keep pauses with its list closed; Address Line 1 still keeps the typed address.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-not-kept", JOB, addressScenario("listbox", { keep: false }), true);
      check(error === null, `code not kept: stopped: ${error?.message ?? ""}`);
      const codePause = report?.run.pauses.find((pause) => pause.label === "Country code");
      check(codePause !== undefined && codePause.question.includes("the site did not keep the choice"), `code not kept: pauses ${pauseLine(report?.run.pauses)}`);
      check(!report?.run.pauses.some((pause) => pause.label === "Address Line 1"), `code not kept: Address Line 1 paused (${pauseLine(report?.run.pauses)})`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom !== null && !dom.codeListOpen, "code not kept: the country-code list was left open");
      check(dom?.address === ADDRESS, `code not kept: Address Line 1 holds ${JSON.stringify(dom?.address)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (19) Track 104: a geography search that shows it is loading for 7 s (beyond the old 6 s wait) is waited for.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-slow-search", JOB, addressScenario("grid", { searchMs: 7_000 }), true);
      check(error === null, `slow search: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval" && report.run.pauses.length === 0, `slow search: pauses ${pauseLine(report?.run.pauses)}`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom?.choices["postalCode-1"] === "95999, Fixtureville, Example, CA", `slow search: ZIP ${JSON.stringify(dom?.choices["postalCode-1"])}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (20) Track 105: Oracle's zero-size hidden-control checkboxes are set through their own label, clicked once, and read
    // back; a box left unchecked and a box already checked are never clicked; a box the site puts back pauses after one click.
    scenarios += 1;
    for (const keep of [true, false]) {
      const name = keep ? "hidden checkbox" : "hidden checkbox not kept";
      const tab = await open({ section: "checkbox", keep }, `https://${HOST}${SECTION_PATH}`);
      const page = createPlaywrightPage(tab);
      const form = recognizeForm(tab.url(), await tab.title(), await page.collectControls());
      const ids = ["dq-option-101", "dq-option-102", "dq-option-103"];
      const fields = ids.map((id) => form.fields.find((field) => field.id === id));
      check(fields.every((field) => field?.kind === "checkbox"), `${name}: fields ${JSON.stringify(form.fields.map((field) => [field.id, field.kind, field.label]))}`);
      const started = Date.now();
      const result = await applyDecisions(page, form, [
        { fieldId: "dq-option-101", action: "check", value: "true", basis: null, reason: "Fixture answer", pause: null },
        { fieldId: "dq-option-102", action: "skip", value: null, basis: null, reason: "Fixture answer", pause: null },
        { fieldId: "dq-option-103", action: "check", value: "true", basis: null, reason: "Fixture answer", pause: null }
      ]);
      const elapsed = Date.now() - started;
      await tab.waitForTimeout(300);
      const record = await tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-oracle-checkbox") || "{}") as
        { values: Record<string, string[]>; changes: number; labelClicks: Record<string, number> });
      const boxes = await tab.evaluate((list) => list.map((id) => (document.getElementById(id) as HTMLInputElement).checked), ids);
      if (keep) {
        check(result.unfilled.length === 0 && result.applied === 2 && result.skipped === 1, `${name}: ${JSON.stringify(result)}`);
        check(JSON.stringify(boxes) === "[true,false,true]", `${name}: boxes ${JSON.stringify(boxes)}`);
        check(JSON.stringify(record.values) === JSON.stringify({ one: ["101"], two: [], three: ["103"] }), `${name}: model ${JSON.stringify(record.values)}`);
      } else {
        check(result.applied === 1 && JSON.stringify(result.unfilled) === JSON.stringify([{ fieldId: "dq-option-101", reason: "the site did not keep the choice" }]),
          `${name}: ${JSON.stringify(result)}`);
        check(JSON.stringify(boxes) === "[false,false,true]", `${name}: boxes ${JSON.stringify(boxes)}`);
      }
      check(JSON.stringify(record.labelClicks) === JSON.stringify({ "dq-option-101": 1 }) && record.changes === 1, `${name}: clicks ${JSON.stringify(record.labelClicks)}, changes ${record.changes}`);
      check(elapsed < 8_000, `${name}: the fill took ${elapsed} ms`);
      await tab.close();
    }

    // Track 106: the pills section's record (localStorage "fixture-oracle-pills").
    type PillRecord = { values: Record<string, string>; clicks: Record<string, number>; submitClicks: number };
    const pillRecord = (tab: Page) => tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-oracle-pills") || "{}") as PillRecord);
    const decide = (fieldId: string, action: FillDecision["action"], value: string | null): FillDecision =>
      ({ fieldId, action, value, basis: null, reason: "Fixture answer", pause: null });
    const pillsScenario = (extra: Partial<Scenario> = {}): Scenario => ({
      flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", section: "pills", ...extra
    });

    // (21) Track 106: Oracle's single-choice pill questions are read as radio questions once Preact drew their buttons; a
    // choice clicks its pill once and reads it back, a chosen pill is never clicked, a pill the site does not keep is
    // unfillable after one click; a required multi-select pill question is an unread question.
    scenarios += 1;
    for (const keep of [true, false]) {
      const name = keep ? "pills" : "pills not kept";
      const tab = await open({ section: "pills", keep }, `https://${HOST}${SECTION_PATH}`);
      check(await oracleApplySteps(tab).formReady(STEP_WAIT), `${name}: the section never read as drawn`);
      const page = createPlaywrightPage(tab);
      const form = recognizeForm(tab.url(), await tab.title(), await page.collectControls());
      const fieldLine = JSON.stringify(form.fields.map((field) => [field.id, field.kind, field.label, field.required, field.options, field.currentValue]));
      const expected: Array<[string, string, boolean, string[], string | undefined]> = [
        [PILL.title, "Title", false, ["Doctor", "Miss", "Mr.", "Mrs.", "Ms."], undefined],
        [PILL.q1, Q1, true, ["Yes", "No"], undefined],
        [PILL.q2, Q2, true, ["Yes", "No"], undefined],
        [PILL.q3, Q3, true, ["Yes", "No"], undefined],
        [PILL.q4, Q4, true, ["Yes", "No"], "Yes"],
        [PILL.q5, Q5, true, ["Yes", "No"], undefined]
      ];
      for (const [id, label, required, options, current] of expected) {
        const field = form.fields.find((candidate) => candidate.id === id);
        check(field?.kind === "radio" && field.label === label && field.required === required
          && JSON.stringify(field.options) === JSON.stringify(options) && field.currentValue === current, `${name}: ${id} read as ${JSON.stringify(field)} (fields ${fieldLine})`);
      }
      check(!form.fields.some((field) => ["Yes", "No", "Doctor"].includes(field.label)), `${name}: a pill read as its own field (${fieldLine})`);
      check(!form.fields.some((field) => field.id.startsWith("unread-question-")), `${name}: an unread question was read (${fieldLine})`);
      const decisions = [
        decide(PILL.q3, "choose", "Yes"), decide(PILL.q4, "choose", "Yes"), decide(PILL.q5, "choose", "No"),
        decide(PILL.title, "skip", null), decide(PILL.q1, "choose", "Maybe")
      ];
      const started = Date.now();
      const result = await applyDecisions(page, form, decisions);
      const elapsed = Date.now() - started;
      await tab.waitForTimeout(300);
      const record = await pillRecord(tab);
      const q1Unfilled = { fieldId: PILL.q1, reason: "the option was not found" };
      if (keep) {
        check(result.applied === 3 && result.skipped === 1 && JSON.stringify(result.unfilled) === JSON.stringify([q1Unfilled]), `${name}: ${JSON.stringify(result)}`);
        check(record.values.q3 === "Yes" && record.values.q4 === "Yes" && record.values.q5 === "No" && record.values.q1 === undefined && record.values.title === undefined,
          `${name}: model ${JSON.stringify(record.values)}`);
        const notTaken = await choicesNotTaken(page, form, decisions.filter((decision) => decision.fieldId !== PILL.q1));
        check(notTaken.length === 0, `${name}: choices not taken ${JSON.stringify(notTaken)}`);
      } else {
        check(result.unfilled.some((entry) => entry.fieldId === PILL.q3 && entry.reason === "the site did not keep the choice")
          && result.unfilled.some((entry) => entry.fieldId === PILL.q1 && entry.reason === q1Unfilled.reason), `${name}: ${JSON.stringify(result)}`);
        check(record.values.q3 === undefined, `${name}: model ${JSON.stringify(record.values)}`);
      }
      check(JSON.stringify(record.clicks) === JSON.stringify({ q3: 1, q5: 1 }), `${name}: clicks ${JSON.stringify(record.clicks)}`);
      check(elapsed < 8_000, `${name}: the fill took ${elapsed} ms`);
      await tab.close();
    }
    {
      const name = "pills unread";
      const tab = await open({ section: "pills", unread: true }, `https://${HOST}${SECTION_PATH}`);
      check(await oracleApplySteps(tab).formReady(STEP_WAIT), `${name}: the section never read as drawn`);
      const form = recognizeForm(tab.url(), await tab.title(), await createPlaywrightPage(tab).collectControls());
      const fieldLine = JSON.stringify(form.fields.map((field) => [field.id, field.kind, field.label, field.required]));
      const unread = form.fields.filter((field) => field.id.startsWith("unread-question-"));
      // (Track 111) The multi-select pill question is read as one required multi-select checkbox question, not unread.
      check(unread.length === 0, `${name}: unread ${fieldLine}`);
      check(!form.fields.some((field) => field.kind === "radio" && field.label === UNREAD_LABEL), `${name}: the multi-select read as a radio (${fieldLine})`);
      check(form.fields.filter((field) => field.id.startsWith("oracle-choice-")).length === 6, `${name}: pill questions ${fieldLine}`);
      const multi = form.fields.find((field) => field.label === UNREAD_LABEL);
      check(multi?.kind === "checkbox" && multi.multiple === true && multi.required && multi.id.startsWith("oracle-multi-")
        && multi.options?.join("|") === "Robotics|Platform" && multi.currentValue === undefined, `${name}: multi-select ${JSON.stringify(multi)}`);
      const page = createPlaywrightPage(tab);
      const set = (values: string[]) => applyDecisions(page, form, [{ ...decide(multi?.id ?? "missing-multi", "choose", values.join("; ")), values }]);
      const both = await set(["Robotics", "Platform"]);
      check(both.unfilled.length === 0 && (await pillRecord(tab)).values.q6 === "Robotics, Platform", `${name}: two options ${JSON.stringify({ both, values: (await pillRecord(tab)).values })}`);
      const one = await set(["Platform"]);
      check(one.unfilled.length === 0 && (await pillRecord(tab)).values.q6 === "Platform", `${name}: one option ${JSON.stringify({ one, values: (await pillRecord(tab)).values })}`);
      const pressed = await tab.locator('ul[role="list"] button[aria-pressed="true"]').allInnerTexts();
      check(pressed.map((text) => text.trim()).join("|") === "Platform", `${name}: pressed ${JSON.stringify(pressed)}`);
      await tab.close();
    }

    // (22) Track 106: a start run answers 18+, work authorization, and sponsorship from saved facts, leaves the
    // current-employment and Covered DoD questions to the candidate and Title empty, so auto-submit is blocked; a required
    // multi-select pill question it cannot read pauses too.
    for (const unread of [false, true]) {
      scenarios += 1;
      const name = unread ? "pills-unread" : "pills";
      const { database, report, error } = await startRun(name, JOB, pillsScenario({ unread }), false,
        (db) => saveFact(db, "age_18_or_older", { kind: "global" }, true));
      check(error === null, `${name} run: stopped: ${error?.message ?? ""}`);
      const pauses = (report?.run.pauses ?? []).filter((pause) => pause.status === "open");
      const pillIds = new Set(Object.values(PILL));
      const pillPauses = pauses.filter((pause) => pillIds.has(pause.fieldId));
      check(JSON.stringify(pillPauses.map((pause) => [pause.fieldId, pause.label])) === JSON.stringify([[PILL.q1, Q1], [PILL.q2, Q2]]),
        `${name} run: pill pauses ${pauseLine(pillPauses)}`);
      const expectedLabels = unread ? [Q1, Q2, UNREAD_LABEL] : [Q1, Q2];
      check(JSON.stringify(pauses.map((pause) => pause.label).sort()) === JSON.stringify([...expectedLabels].sort()), `${name} run: pauses ${pauseLine(pauses)}`);
      if (unread) {
        const unreadPause = pauses.find((pause) => pause.label === UNREAD_LABEL);
        // (Track 111) An ordinary open question on a multi-select field, no longer an unread question.
        check(unreadPause !== undefined && unreadPause.fieldId.startsWith("oracle-multi-") && unreadPause.fieldKind === "checkbox"
          && unreadPause.multiple === true && unreadPause.options?.join("|") === "Robotics|Platform", `${name} run: multi-select pause ${pauseLine(unreadPause ? [unreadPause] : [])}`);
      }
      const decisions = report?.run.decisions ?? [];
      const decisionOf = (id: string) => decisions.find((decision) => decision.fieldId === id);
      check(decisionOf(PILL.q3)?.action === "choose" && decisionOf(PILL.q3)?.value === "Yes", `${name} run: 18+ ${JSON.stringify(decisionOf(PILL.q3))}`);
      check(decisionOf(PILL.q4)?.action === "choose" && decisionOf(PILL.q4)?.value === "Yes", `${name} run: work authorization ${JSON.stringify(decisionOf(PILL.q4))}`);
      check(decisionOf(PILL.q5)?.action === "choose" && decisionOf(PILL.q5)?.value === "No", `${name} run: sponsorship ${JSON.stringify(decisionOf(PILL.q5))}`);
      check(decisionOf(PILL.title)?.action === "skip", `${name} run: Title ${JSON.stringify(decisionOf(PILL.title))}`);
      check(!decisions.some((decision) => (decision.fieldId === PILL.q1 || decision.fieldId === PILL.q2) && (decision.action === "choose" || decision.action === "fill")),
        `${name} run: a statement of fact was answered ${JSON.stringify(decisions.filter((decision) => decision.fieldId === PILL.q1 || decision.fieldId === PILL.q2))}`);
      const tab = tabs.at(-1);
      const record = tab ? await pillRecord(tab) : null;
      check(record?.values.q3 === "Yes" && record.values.q4 === "Yes" && record.values.q5 === "No" && record.values.q1 === undefined && record.values.q2 === undefined
        && record.values.title === undefined, `${name} run: model ${JSON.stringify(record?.values)}`);
      check(JSON.stringify(record?.clicks) === JSON.stringify({ q3: 1, q5: 1 }) && record?.submitClicks === 0, `${name} run: clicks ${JSON.stringify(record)}`);
      const blockers = report ? autoSubmitBlockers(report.run) : [];
      check(blockers.includes("The form has unanswered questions waiting for you."), `${name} run: auto-submit blockers ${JSON.stringify(blockers)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (23) Track 106: Oracle's refused submit (its validation summary and the rows it marks invalid) names the pill
    // questions as invalid fields: a field-errors hold with a pause per question, never a refusal.
    scenarios += 1;
    {
      const name = "pills refused";
      const tab = await open({ section: "pills" }, `https://${HOST}${SECTION_PATH}`);
      check(await oracleApplySteps(tab).formReady(STEP_WAIT), `${name}: the section never read as drawn`);
      const page = createPlaywrightPage(tab);
      const form = recognizeForm(tab.url(), await tab.title(), await page.collectControls());
      const decisions = [decide("lastName-23", "fill", "Rivera"), decide("firstName-24", "fill", "Jordan"), decide(PILL.q3, "choose", "Yes")];
      await applyDecisions(page, form, decisions);
      let caught: unknown = null;
      try {
        await submitAndConfirm(page, { timeoutMs: 1_500, pollMs: 100 });
      } catch (error) {
        caught = error;
      }
      check(caught instanceof SubmissionNeedsInput, `${name}: the submit threw ${caught instanceof Error ? `${caught.constructor.name}: ${caught.message}` : String(caught)}`);
      if (caught instanceof SubmissionNeedsInput) {
        const invalid: InvalidField[] = caught.invalidFields;
        check(caught.evidence.outcome === "field-errors", `${name}: outcome ${caught.evidence.outcome}`);
        check(JSON.stringify(invalid.map((field) => [field.ref, field.label])) === JSON.stringify([[PILL.q1, Q1], [PILL.q2, Q2], [PILL.q5, Q5]])
          && invalid.every((field) => field.error.startsWith("This info is required.")), `${name}: invalid fields ${JSON.stringify(invalid)}`);
        const held = invalidFieldPauses(form, decisions, [], invalid);
        check(JSON.stringify(held.pauses.map((pause) => pause.fieldId)) === JSON.stringify([PILL.q1, PILL.q2, PILL.q5]), `${name}: pauses ${pauseLine(held.pauses)}`);
      }
      check((await pillRecord(tab)).submitClicks === 1, `${name}: submit clicks ${(await pillRecord(tab)).submitClicks}`);
      await tab.close();
    }

    // Track 120: oracle-ce-easy-apply.html's records.
    const easyState = (tab: Page) => tab.evaluate(() => JSON.parse(localStorage.getItem("fixture-oracle") || "{}") as EasyFixtureState);
    /** (Track 142) The Easy Apply page's record: typing, profile imports, and standard-application link clicks. */
    const easyRecord = (tab: Page) => tab.evaluate(() => {
      const record = JSON.parse(localStorage.getItem("fixture-oracle-easy") || "{}") as { typed?: number; imports?: number; standardClicks?: number };
      return { typed: record.typed ?? 0, imports: record.imports ?? 0, standardClicks: record.standardClicks ?? 0 };
    });
    const openEasy = async (url: string, flow: "new" | "pin" = "new", cookie: typeof easyCookie = "partial") => {
      easyFlow = flow;
      easyCookie = cookie;
      codeRequestedAt = null;
      const tab = await context.newPage();
      await tab.goto(url);
      return tab;
    };
    /**
     * A start run from `url` in a fresh database (Track 120); the report or the error it stopped with, the events, and
     * its capture folders. Track 142: the Easy Apply screen drawn, its link, and its delay; the link's section is the
     * single-section base form (showing `sessionEmail` in its read-only email box, as a signed-in session does); the
     * fixture's records are wiped first.
     */
    const startEasy = async (
      name: string, url: string, flow: "new" | "pin", view: "import" | "fixer" = "import", link: "1" | "0" | "stuck" = "1", drawMs = LATE_MS,
      sessionEmail?: string, cookie: typeof easyCookie = "partial"
    ) => {
      easyFlow = flow;
      easyCookie = cookie;
      easyView = view;
      easyLink = link;
      easyDrawMs = drawMs;
      scenario = { flow: "new", terms: TENANT_TERMS, captcha: false, pagination: "single", ...(sessionEmail ? { sessionEmail } : {}) };
      codeRequestedAt = null;
      const wipe = await context.newPage();
      await wipe.goto(`${EASY_JOB}/easy-apply/submission-exists`);
      await wipe.evaluate(() => {
        localStorage.removeItem("fixture-oracle");
        localStorage.removeItem("fixture-oracle-easy");
        localStorage.removeItem("fixture-oracle-section");
      });
      await wipe.close();
      const database = createDatabase(join(temp, `${name}.sqlite`));
      const jobId = approvedJob(database);
      const before = occurrences(dumpTables(database), CODE);
      const dataDir = join(temp, `data-${name}`);
      let caught: Error | null = null;
      let report: Awaited<ReturnType<typeof startBrowserRun>> | null = null;
      try {
        report = await startBrowserRun(jobId, url, {
          database, dataDir, openPage, renderPdf, voiceDrafter: null,
          standingConsent: DATA, oracleEmailStep: { mailbox, mailboxAddress: EMAIL, codeWait: { pollMs: 50, timeoutMs: 5_000 }, stepWait: STEP_WAIT }
        });
      } catch (error) {
        caught = error instanceof Error ? error : new Error(String(error));
      }
      const events = (database.prepare("SELECT detail FROM application_events WHERE job_id = ?").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");
      const root = stopEvidenceRoot(dataDir, jobId);
      const captures = existsSync(root) ? readdirSync(root) : [];
      return { database, jobId, caught, report, events, captures, root, before };
    };
    const EASY_CONSENT = `Accepted data consent: '${DEFAULT_TERMS}' (Oracle Cloud HCM email step at ${HOST})`;

    // (24) Track 120: the captured Easy Apply email step: read as the email step, its Next clicked once at a point the
    // accept-only cookie notice leaves visible, never the notice.
    scenarios += 1;
    {
      const tab = await openEasy(EASY_EMAIL);
      const steps = oracleApplySteps(tab);
      check((await steps.screen()) === "email", `easy email: the step reads as ${await steps.screen()}`);
      await ensureNameShim(tab);
      const inspection = await tab.locator("body").evaluate(readOracleInspectionIn);
      check(inspection.termsStatement === DEFAULT_TERMS && inspection.emailNext, `easy email: inspection ${JSON.stringify(inspection)}`);
      try {
        const result = await steps.submitEmail(EMAIL, (statement) => standingStatementDecision(statement, DATA).verdict === "accept", STEP_WAIT);
        check(result.result === "next" && result.screen === "easy-apply" && result.accepted === DEFAULT_TERMS, `easy email: ${JSON.stringify(result)}`);
      } catch (error) {
        failures.push(`easy email: ${error instanceof Error ? error.message : String(error)}`);
      }
      const after = await easyState(tab);
      check(after.email === EMAIL && after.terms && after.nextClicks === 1 && after.phoneClicks === 0 && after.cookieClicks === 0 && after.honeypot === "",
        `easy email: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (25) Track 142: a start run passes the Easy Apply email step, waits for the flow drawn 2.5 s late, clicks Oracle's
    // standard-application link once (nothing typed or uploaded in the flow), and fills the section.
    scenarios += 1;
    {
      const { database, jobId, caught, report, events, captures } = await startEasy("easy", EASY_EMAIL, "new");
      check(caught === null, `easy run: stopped: ${caught?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `easy run: status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      check(events.filter((detail) => detail === EASY_CONSENT).length === 1, `easy run: consent events ${JSON.stringify(events.filter((detail) => detail.startsWith("Accepted")))}`);
      check(events.filter((detail) => detail === EASY_OPENED_EVENT).length === 1, `easy run: link events ${JSON.stringify(events.filter((detail) => detail.startsWith("Opened")))}`);
      const tab = tabs.at(-1);
      check(tab !== undefined && new URL(tab.url()).pathname === EASY_SECTION_PATH, `easy run: the page is at ${tab?.url()}`);
      const dom = tab ? await sectionValues(tab) : null;
      check(dom?.first === "Jordan" && dom.last === "Rivera" && dom.email === EMAIL && dom.resume === 1, `easy run: section values ${JSON.stringify(dom)}`);
      const record = tab ? await easyRecord(tab) : null;
      check(record?.typed === 0 && record.imports === 0 && record.standardClicks === 1, `easy run: Easy Apply record ${JSON.stringify(record)}`);
      const after = tab ? await easyState(tab) : null;
      check(after?.nextClicks === 1 && after.cookieClicks === 0, `easy run: fixture state ${JSON.stringify(after)}`);
      check(!captures.some((folder) => folder.endsWith("-step-transition")), `easy run: captures ${JSON.stringify(captures)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (26) Track 142: a returning candidate's emailed code is entered once, then the link is taken and the run saved.
    scenarios += 1;
    {
      const { database, jobId, caught, report, before } = await startEasy("easy-pin", EASY_EMAIL, "pin");
      check(codeRequestedAt !== null, "easy pin run: the fixture never asked for a code");
      check(caught === null, `easy pin run: stopped: ${(caught?.message ?? "").replaceAll(CODE, "[code]")}`);
      check(report?.run.status === "awaiting-approval", `easy pin run: status ${report?.run.status}`);
      check(getBrowserRuns(jobId, database).length === 1, "easy pin run: no run was saved");
      const tab = tabs.at(-1);
      const after = tab ? await easyState(tab) : null;
      check(after?.verifyClicks === 1 && after.resendClicks === 0, `easy pin run: fixture state ${JSON.stringify(after)}`);
      const record = tab ? await easyRecord(tab) : null;
      check(record?.standardClicks === 1 && record.typed === 0, `easy pin run: Easy Apply record ${JSON.stringify(record)}`);
      for (const each of tabs.splice(0)) await each.close();
      check(occurrences(dumpTables(database), CODE) === before, "easy pin run: the code reached the database");
      check(!(caught?.message ?? "").includes(CODE), "easy pin run: the code reached the error");
      database.close();
    }

    // (27) Track 142: a run opened at the Easy Apply flow (a signed-in session, whose section shows the session's email)
    // takes the standard-application link.
    scenarios += 1;
    {
      const { database, caught, report, events } = await startEasy("easy-direct", `${EASY_JOB}/easy-apply`, "new", "fixer", "1", 0, EMAIL);
      check(caught === null, `easy direct: stopped: ${caught?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `easy direct: status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      const tab = tabs.at(-1);
      check(tab !== undefined && new URL(tab.url()).pathname === EASY_SECTION_PATH, `easy direct: the page is at ${tab?.url()}`);
      const record = tab ? await easyRecord(tab) : null;
      check(record?.standardClicks === 1 && record.typed === 0, `easy direct: Easy Apply record ${JSON.stringify(record)}`);
      check(events.filter((detail) => detail === EASY_OPENED_EVENT).length === 1, `easy direct: link events ${JSON.stringify(events.filter((detail) => detail.startsWith("Opened")))}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (28) Track 120: the Easy Apply submission-exists page is the already-applied screen.
    scenarios += 1;
    {
      const tab = await openEasy(`${EASY_JOB}/easy-apply/submission-exists`);
      check((await oracleApplySteps(tab).screen()) === "already-applied", `easy exists: reads as ${await oracleApplySteps(tab).screen()}`);
      await tab.close();
    }

    // (29) Track 126: direct /apply/email start run with Cantor's recruitment privacy terms and an I CONSENT / I DECLINE
    // banner covering 100% of Next: rejects I DECLINE once (never I CONSENT), logs consent once, clicks Next once, fills section.
    scenarios += 1;
    {
      const { database, jobId, report, error } = await startRun("cantor-cookie", EMAIL_STEP, {
        flow: "new", terms: RECRUITMENT_TERMS, captcha: false, pagination: "single", cookie: "decline-over-next"
      });
      check(error === null, `cantor cookie run: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval" && report.run.pauses.length === 0,
        `cantor cookie run: status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      check(report?.run.applicationUrl === EMAIL_STEP, `cantor cookie run: saved address ${report?.run.applicationUrl}`);
      const events = (database.prepare("SELECT detail FROM application_events WHERE job_id = ?").all(jobId) as Array<{ detail: string | null }>).map((row) => row.detail ?? "");
      const expectedConsent = `Accepted data consent: '${RECRUITMENT_TERMS}' (Oracle Cloud HCM email step at ${HOST})`;
      check(events.filter((detail) => detail === expectedConsent).length === 1,
        `cantor cookie run: consent events ${JSON.stringify(events.filter((detail) => detail.startsWith("Accepted")))}`);
      const tab = tabs.at(-1);
      const after = tab ? await state(tab) : null;
      check(after?.consentDeclineClicks === 1 && after.consentAcceptClicks === 0 && after.email === EMAIL && after.nextClicks === 1,
        `cantor cookie run: fixture state ${JSON.stringify(after)}`);
      const dom = tab ? await sectionValues(tab) : null;
      check(dom?.first === "Jordan" && dom.last === "Rivera" && dom.email === EMAIL && dom.resume === 1,
        `cantor cookie run: section values ${JSON.stringify(dom)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (30) Track 126: late I CONSENT / I DECLINE banner appearing after email/terms fill (covering 100% of Next):
    // clickVisible falls back to rejectCookieConsent, clicks I DECLINE once (never I CONSENT), clicks Next once, advances to "form".
    scenarios += 1;
    {
      const tab = await open({ flow: "new", terms: RECRUITMENT_TERMS, captcha: false, pagination: "single", cookie: "late-decline-over-next" });
      try {
        const result = await oracleApplySteps(tab).submitEmail(
          EMAIL,
          (statement) => standingStatementDecision(statement, DATA).verdict === "accept",
          STEP_WAIT
        );
        check(result.result === "next" && result.screen === "form" && result.accepted === RECRUITMENT_TERMS,
          `cantor late cookie: ${JSON.stringify(result)}`);
      } catch (error) {
        failures.push(`cantor late cookie: ${error instanceof Error ? error.message : String(error)}`);
      }
      const after = await state(tab);
      check(after.consentDeclineClicks === 1 && after.consentAcceptClicks === 0 && after.email === EMAIL && after.nextClicks === 1,
        `cantor late cookie: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (31) Track 142: a drawn flow with no standard-application link stops with the Track 120 reason, and its capture
    // holds the drawn flow and its parts, never the email Oracle shows in it.
    scenarios += 1;
    {
      const { database, jobId, caught, captures, root } = await startEasy("easy-nolink", EASY_EMAIL, "new", "fixer", "0", LATE_MS);
      check(caught?.message === EASY_AFTER_EMAIL, `easy no link: ${caught?.message ?? "no stop"}`);
      check(getBrowserRuns(jobId, database).length === 0, "easy no link: a run was saved");
      const tab = tabs.at(-1);
      const record = tab ? await easyRecord(tab) : null;
      check(record?.typed === 0 && record.standardClicks === 0, `easy no link: Easy Apply record ${JSON.stringify(record)}`);
      const folders = captures.filter((folder) => folder.endsWith("-job-step-transition"));
      check(folders.length === 1, `easy no link: captures ${JSON.stringify(captures)}`);
      if (folders.length === 1) {
        const raw = readFileSync(join(root, folders[0]!, "evidence.json"), "utf8");
        const stored = JSON.parse(raw) as { region: { html: string } | null; parts: Array<{ label: string }> | null };
        check(Boolean(stored.region?.html.includes("apply-flow-block") && stored.region.html.includes("First Name")), `easy no link: region ${stored.region?.html.slice(0, 300) ?? "none"}`);
        const labels = Array.isArray(stored.parts) ? stored.parts.map((part) => part.label) : [];
        check(labels.includes("block 1") && labels.includes("pagination 1"), `easy no link: parts ${JSON.stringify(labels)}`);
        check(!raw.includes(EMAIL), "easy no link: the capture holds the email");
      }
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (32) Track 142: a standard-application link that does not open the form is clicked once, then the run stops with
    // its fixed reason and a capture.
    scenarios += 1;
    {
      const { database, jobId, caught, captures } = await startEasy("easy-stuck", EASY_EMAIL, "new", "import", "stuck", LATE_MS);
      check(caught?.message === EASY_LINK_STUCK, `easy stuck: ${caught?.message ?? "no stop"}`);
      check(getBrowserRuns(jobId, database).length === 0, "easy stuck: a run was saved");
      const tab = tabs.at(-1);
      const record = tab ? await easyRecord(tab) : null;
      check(record?.standardClicks === 1 && record.typed === 0 && record.imports === 0, `easy stuck: Easy Apply record ${JSON.stringify(record)}`);
      check(captures.some((folder) => folder.endsWith("-job-step-transition")), `easy stuck: captures ${JSON.stringify(captures)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // Track 178: the fixture's accept-only notice text (the collapsed text of its dialog).
    const EASY_NOTICE = "fixture-robotics.example uses cookies to store information on your computer. Learn more Accept";
    const EASY_COOKIE_ACCEPTED: OracleCookieAcceptance = { control: "next", text: "Accept", heading: "Cookie Consent Message", notice: EASY_NOTICE };

    // (33) Track 178: an accept-only notice whose pulse covers all of Next is accepted once under the data-consent
    // setting, and Next is clicked once.
    scenarios += 1;
    {
      const tab = await openEasy(EASY_EMAIL, "new", "covering");
      const accepted: OracleCookieAcceptance[] = [];
      try {
        const result = await oracleApplySteps(tab).submitEmail(EMAIL, (statement) => standingStatementDecision(statement, DATA).verdict === "accept", STEP_WAIT,
          { acceptOnly: true, onAccepted: (each) => accepted.push(each) });
        check(result.result === "next" && result.screen === "easy-apply" && result.accepted === DEFAULT_TERMS, `easy covering cookie: ${JSON.stringify(result)}`);
      } catch (error) {
        failures.push(`easy covering cookie: ${error instanceof Error ? error.message : String(error)}`);
      }
      check(JSON.stringify(accepted) === JSON.stringify([EASY_COOKIE_ACCEPTED]), `easy covering cookie: acceptances ${JSON.stringify(accepted)}`);
      const after = await easyState(tab);
      check(after.cookieClicks === 1 && after.nextClicks === 1 && after.email === EMAIL && after.terms, `easy covering cookie: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (34) Track 178: with the setting off the same notice is never accepted, and the step stops with the Next-button reason.
    scenarios += 1;
    {
      const tab = await openEasy(EASY_EMAIL, "new", "covering");
      const accepted: OracleCookieAcceptance[] = [];
      let thrown: unknown = null;
      try {
        const result = await oracleApplySteps(tab).submitEmail(EMAIL, (statement) => standingStatementDecision(statement, DATA).verdict === "accept", STEP_WAIT,
          { acceptOnly: false, onAccepted: (each) => accepted.push(each) });
        failures.push(`easy covering cookie off: the step went on: ${JSON.stringify(result)}`);
      } catch (error) {
        thrown = error;
      }
      check(thrown instanceof OracleApplyStepError && thrown.message === "the email step's Next button could not be clicked",
        `easy covering cookie off: ${thrown instanceof Error ? thrown.message : String(thrown)}`);
      check(accepted.length === 0, `easy covering cookie off: acceptances ${JSON.stringify(accepted)}`);
      const after = await easyState(tab);
      check(after.cookieClicks === 0 && after.nextClicks === 0, `easy covering cookie off: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (35) Track 178: a notice shown only when the pointer reaches Next refuses the first click; it is accepted under the
    // setting, and the click is tried once more.
    scenarios += 1;
    {
      const tab = await openEasy(EASY_EMAIL, "new", "late");
      const accepted: OracleCookieAcceptance[] = [];
      try {
        const result = await oracleApplySteps(tab).submitEmail(EMAIL, (statement) => standingStatementDecision(statement, DATA).verdict === "accept", STEP_WAIT,
          { acceptOnly: true, onAccepted: (each) => accepted.push(each) });
        check(result.result === "next" && result.screen === "easy-apply" && result.accepted === DEFAULT_TERMS, `easy late cookie: ${JSON.stringify(result)}`);
      } catch (error) {
        failures.push(`easy late cookie: ${error instanceof Error ? error.message : String(error)}`);
      }
      check(JSON.stringify(accepted) === JSON.stringify([EASY_COOKIE_ACCEPTED]), `easy late cookie: acceptances ${JSON.stringify(accepted)}`);
      const after = await easyState(tab);
      check(after.cookieClicks === 1 && after.nextClicks === 1 && after.email === EMAIL && after.terms, `easy late cookie: fixture state ${JSON.stringify(after)}`);
      await tab.close();
    }

    // (36) Track 178: a start run behind the covering notice accepts it once, logs the acceptance with the button, heading,
    // and notice text, and goes on to the section.
    scenarios += 1;
    {
      const { database, caught, report, events } = await startEasy("easy-cookie", EASY_EMAIL, "new", "import", "1", LATE_MS, undefined, "covering");
      check(caught === null, `easy cookie run: stopped: ${caught?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval", `easy cookie run: status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      const cookieEvent = `Accepted data consent: 'Accept' on the cookie notice "Cookie Consent Message" covering the email step's Next (Oracle Cloud HCM email step at ${HOST}; the notice offered no reject, necessary-only, or close choice). Notice text: '${EASY_NOTICE}'`;
      const acceptedEvents = JSON.stringify(events.filter((detail) => detail.startsWith("Accepted")));
      check(events.filter((detail) => detail === EASY_CONSENT).length === 1, `easy cookie run: consent events ${acceptedEvents}`);
      check(events.filter((detail) => detail === cookieEvent).length === 1, `easy cookie run: cookie events ${acceptedEvents}`);
      check(events.filter((detail) => detail === EASY_OPENED_EVENT).length === 1, `easy cookie run: link events ${JSON.stringify(events.filter((detail) => detail.startsWith("Opened")))}`);
      const tab = tabs.at(-1);
      const after = tab ? await easyState(tab) : null;
      check(after?.cookieClicks === 1 && after.nextClicks === 1, `easy cookie run: fixture state ${JSON.stringify(after)}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (37) Track 197: a flat address block (Lazard's) whose City and Postal Code lists show fewer than 500 distinct
    // "<City>, <ST>" and "<ZIP>, <City>, <ST>" rows on opening: both are searched by typing and the saved place's rows picked.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-flat", JOB, addressScenario("grid", { layout: "flat" }), true);
      check(error === null, `flat address: stopped: ${error?.message ?? ""}`);
      check(report?.run.status === "awaiting-approval" && report.run.pauses.length === 0,
        `flat address: run status ${report?.run.status} (pauses ${pauseLine(report?.run.pauses)})`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom?.choices["city-1"] === "Fixtureville, CA" && dom.city === "Fixtureville",
        `flat address: City ${JSON.stringify(dom?.choices["city-1"])} shown ${JSON.stringify(dom?.city)}`);
      check(dom?.state === "CA" && dom.cascade["region2-1"] === "CA" && dom.choices["region2-1"] === undefined,
        `flat address: State shown ${JSON.stringify(dom?.state)} cascade ${JSON.stringify(dom?.cascade["region2-1"])} chosen ${JSON.stringify(dom?.choices["region2-1"])}`);
      check(dom?.choices["postalCode-1"] === "95999, Fixtureville, CA" && dom.zip === "95999",
        `flat address: Postal Code ${JSON.stringify(dom?.choices["postalCode-1"])} shown ${JSON.stringify(dom?.zip)}`);
      check(dom?.county === null, `flat address: a County box was drawn: ${JSON.stringify(dom?.county)}`);
      check(dom?.placeholders === 0, `flat address: ${dom?.placeholders} loading placeholders left`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    // (38) Track 197: a saved city whose only same-named row names another state is never picked: the City pauses.
    scenarios += 1;
    {
      const { database, report, error } = await startRun("address-flat-other-state", JOB, addressScenario("grid", { layout: "flat" }), true, (db) => saveCandidate(db, LOCAL_CANDIDATE_ID, {
        fullName: "Jordan Rivera", email: EMAIL, legalFirstName: "Jordan", legalLastName: "Rivera", phone: "+1 555 0100", addressCountry: "United States",
        addressLine1: ADDRESS, addressCity: "Fixtureville Heights", addressRegion: "MO", addressPostalCode: "95999"
      }));
      check(error === null, `flat address, other state: stopped: ${error?.message ?? ""}`);
      const cityPause = report?.run.pauses.find((pause) => pause.label === "City");
      check(cityPause !== undefined && cityPause.question.includes("no suggestion matched"), `flat address, other state: pauses ${pauseLine(report?.run.pauses)}`);
      const tab = tabs.at(-1);
      const dom = tab ? await addressValues(tab) : null;
      check(dom !== null && dom.choices["city-1"] === undefined, `flat address, other state: a City row was chosen: ${JSON.stringify(dom?.choices["city-1"])}`);
      for (const each of tabs.splice(0)) await each.close();
      database.close();
    }

    if (captured.some((line) => line.includes(CODE))) failures.push("the code reached the console");
    await context.close();
  } finally {
    Object.assign(console, originals);
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`ORACLE_APPLY_REPORT {"status":"failed","scenarios":${scenarios},"failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`ORACLE_APPLY_REPORT {"status":"passed","scenarios":${scenarios}}`);
}

main().catch((error) => {
  console.error(`ORACLE_APPLY_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.message : String(error)])}}`);
  process.exit(1);
});
