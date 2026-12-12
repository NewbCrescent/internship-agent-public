/**
 * Navigation on sites the agent has no adapter for, and reject-first cookie
 * consent, in real Chromium against synthetic fixtures served on their host
 * names inside one browser context (every other request is aborted and every
 * host resolves to nothing, so no network is used). Proves:
 * (i) a OneTrust-shaped banner offering "Accept All Cookies" and "Reject
 * All" is rejected, never accepted, by the shared helper both on its own
 * (dismissCookieBanner) and on the posting's Apply-entry path
 * (followApplyEntry); a banner offering only accept gets no click; the
 * preference center's toggles, vendor search, filter and "switch" boxes, the
 * read-only copy-link box, and a "Leave this field blank" honeypot are never
 * controls. (ii) a posting on an unrecognized site is walked consent →
 * Apply → "Apply as guest" to its one-page form (never "Sign in", "Create
 * account", or "Apply with LinkedIn"), whose identity fields and resume are
 * filled from a fictional profile while the honeypot is no field. (iii) the
 * first page of a several-page form reads "Next" and no submit. (iv) the
 * Paylocity reconstruction (fixtures from the 2026-11-24 read-only capture):
 * its posting has no application field, the walk closes its accept-only
 * banner (never accepting) and follows Apply to the application page, which
 * is classified paylocity (confirm flow), fills First Name, Last Name, Email
 * Address, and Mobile Number, uploads the resume to the resume input only,
 * pauses the County it has no answer for, and reads "Next Step" and no
 * submit, so the several-page stop applies; the SmartRecruiters
 * reconstruction (a WeChat share box with neither id nor name) is walked
 * through "I'm interested" to the DataDome page and stops on the challenge;
 * the Oracle Cloud HCM reconstruction gives no field on its posting (its
 * copy-link box is skipped) and is walked through Apply Now to the email step,
 * named as a wall. (v) a careers page that embeds a Greenhouse application
 * (a cross-origin iframe, or only Greenhouse's embed script plus the page's
 * gh_jid) is opened at the embed's own address by followApplyEntry and by the
 * walker (an "embed" hop), whose form shows First Name and Email; an Oracle
 * posting whose Apply Now button is drawn 2.5 s after the load event is still
 * followed to its email step; an Eightfold-style Apply Now that opens the
 * employer's Workday posting in a new tab is followed there, the tab closed,
 * and the walker stops as "adapter"; a gh_jid careers page whose only
 * controls are a Subscribe block and a footer newsletter form (reduced from
 * the 2026-11-27 Lucid Motors and Amperity fetches) has no application field
 * and is followed, and walked, to its Greenhouse embed, while an application
 * section in a "subscription" container that holds an upload is still read;
 * a careers page whose iframe src is on boards.greenhouse.io while Greenhouse
 * redirects the frame to job-boards.greenhouse.io (Zipline's shape, 2026-11-28,
 * Track 97) is one application, followed and walked to the live frame's address;
 * a careers page under CookieYes's opt-out banner and hidden opt-out center
 * (captured from zipline.com 2026-11-28, Track 102) reads no field, its banner
 * is closed (never Do Not Sell), and it is followed and walked to its
 * Greenhouse embed, while real fields beside the banner are still read.
 * (vi) a closed iCIMS job whose notice
 * sits only in its same-host content frame is read as closed
 * (readClosedPostingNotice and the application page's postingClosedNotice)
 * while the top document's text never says so, with no Apply entry followed
 * and no walker hop (never "Log back in!", a job-title link, or "Search"),
 * and another host's frame is never read. (vii) Ashby's not-found page on
 * jobs.ashbyhq.com is read as closed. (viii) Rippling's job board shown for a
 * removed posting (?rr_message=job_not_found) is read as closed by its address
 * although it shows fields. (ix) (Track 184) Paylocity's address type-aheads
 * (react-select drawn without a classNamePrefix inside wrapping labels) read
 * "Country" and "State", not their shown value or placeholder; a Country
 * already showing the profile country is kept, never retyped; State picks the
 * one suggestion matching the profile region; and with that state not offered
 * State is left unfilled ("no suggestion matched"), never guessed. (x) Greenhouse's redirect of a job it no longer lists to its board's error=true
 * address, whose board then redirects in a loop (DriveWealth's chain, read 2026-12-06, Track 186; board and job
 * fictional; served over http by a local server both Greenhouse hosts resolve to), makes gotoNoticingClosedJobRedirect
 * throw ClosedJobRedirect naming that hop over Chromium's net::ERR_TOO_MANY_REDIRECTS, a loop with no error=true hop
 * rethrows Playwright's own error, and an error=true board that opens is no error. (xi) (Track
 * 187) Paylocity's react-widgets DropdownLists (shaped from run <run id>'s stop
 * captures) read their own options ("--", "Yes", "No") and no shown value for
 * "--", and a pick the widget shows counts as kept; Address Line 1 (an
 * `input role="combobox"` whose suggestion list is drawn only once typed) reads
 * as a text type-ahead, never borrowing a closed list's options, and keeps the
 * typed street without a suggestion picked; State, Paylocity's own Select
 * (modelled from its public bundle: USPS-code options in a body-level
 * `role="list"`), is picked by the state's code, and with that state not
 * offered is left unfilled ("no suggestion matched"), never guessed. (Track 195)
 * Paylocity's education entry "Did you Graduate?" (the same react-widgets list)
 * reads its options with no shown value for "--" (or "Yes" with Degree Obtained
 * and Graduation Date drawn, as the resume parse leaves it, `?parsed=1`), is
 * answered No from a graduation date still ahead, never kept at Yes, the pick is
 * kept, and Degree Obtained and Graduation Date are no longer drawn. (xii)
 * (Track 211) Pinpoint's application form (markup reduced from a read-only
 * render captured 2026-12-11; list behaviour and the placeholder covering the
 * input modelled) draws each list twice, a react-select and a nameless hidden
 * `<select>` copy: the copies are never fields, State reads "State" and its
 * options although its react-select menu draws them without role="option",
 * the relocation question reads its question, and State and the one relocation
 * statement a saved relocation Yes picks are chosen and kept after a click on
 * the covered input falls back to the react-select control. (xiii) (Track
 * 235) Pinpoint's custom questions (section fieldset, question mounts and their
 * props captured 2026-12-12; the Boolean radios, the summary box, and the POST
 * re-render modelled) read each Yes/No question's own title, never the
 * "3.Questions" section legend, and required from the title's required class
 * or the props; an undrawn conditional mount gives nothing and a drawn required
 * mount with no control pauses as an unread question; the one-option accuracy
 * certification is signed under the attestation setting with its whole text;
 * and after the click Pinpoint's "Please select at least 1 option to the
 * question '…'" summary (whole or clipped quote) and a "<question> can't be
 * blank" line naming an empty question are field errors naming those
 * questions, one naming a question the page does not show a site-error
 * safeguard, while no summary stays an unknown outcome. No followed
 * page reaches another site.
 *
 * Usage: pnpm test:browser:site-navigation
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { chromium, type Page } from "playwright-core";

import {
  applyDecisions,
  atsFlowFor,
  classifyAts,
  createApplicationPage,
  createPlaywrightPage,
  dismissCookieBanner,
  ClosedJobRedirect,
  gotoNoticingClosedJobRedirect,
  hasApplicationFields,
  invalidFieldPauses,
  multiStepStopReason,
  planAutofill,
  readClosedPostingNotice,
  recognizeCurrentForm,
  ripplingClosedPostingNotice,
  siteWallReason,
  submitAndConfirm,
  SubmissionNeedsInput,
  SubmissionUnconfirmed,
  textMessageConsentDecision
} from "@internship-agent/browser";

const PREFIX = "internship-agent-site-navigation-";
const VARIANT_ID = "11111111-1111-4111-8111-111111111111";
const CONSENT_POSTING = "https://careers.fixturerobotics.example/jobs/3001";
const GUEST_POSTING = "https://careers.fixturerobotics.example/jobs/2001";
const MULTISTEP = "https://careers.fixturerobotics.example/jobs/4001/apply";
const PAYLOCITY_POSTING = "https://recruiting.paylocity.com/Recruiting/Jobs/Details/1000001";
const PAYLOCITY_APPLY = "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/1000001";
/** (Track 184) Paylocity's address block with react-select Country and State type-aheads (`?states=short` drops the wanted state). */
const PAYLOCITY_TYPE_AHEADS = "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/1000003";
/** (Track 187) Paylocity's react-widgets lists, Address Line 1 type-ahead, and its own State Select of USPS codes (`?states=short` drops OR). */
const PAYLOCITY_LISTS = "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/1000004";
/** (Track 211) Pinpoint's application form: react-select lists drawn twice (a nameless hidden `<select>` copy), the placeholder covering the input. */
const PINPOINT_APPLY = "https://fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d1/applications/new";
/** (Track 235) Pinpoint's custom questions (React-on-Rails question mounts) and, after the POST, its validation summary at /applications. */
const PINPOINT_QUESTIONS_APPLY = "https://fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d2/applications/new";
const SMARTRECRUITERS_POSTING = "https://jobs.smartrecruiters.com/FixtureRobotics/744000000000002-robotics-software-intern";
const ORACLE_POSTING = "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001";
const LATE_ORACLE_POSTING = "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10002";
const EMBED_POSTING = "https://careers.fixturehealth.example/careers/jobs/7000002-robotics-intern?gh_jid=7000002";
const EMBED_APPLICATION = "https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000002";
const SCRIPT_EMBED_POSTING = "https://careers.fixturehealth.example/careers/jobs/7000003-robotics-intern?gh_jid=7000003";
/** A gh_jid careers page whose only form controls are a Subscribe block and a footer newsletter form (Track 77). */
const NEWSLETTER_POSTING = "https://careers.fixturehealth.example/careers/jobs/7000004-robotics-intern?gh_jid=7000004";
/** An application form inside a container whose class says "subscription" (it holds an upload). */
const SUBSCRIPTION_APPLICATION = "https://careers.fixturerobotics.example/jobs/6001/apply";
const EIGHTFOLD_POSTING = "https://jobs.fixturechips.example/careers/job/900001";
const WORKDAY_POSTING = "https://fixturechips.wd5.myworkdayjobs.com/External/job/US-CA-Santa-Clara/Robotics-Intern_JR1000001?source=Eightfold";
const ICIMS_CLOSED_POSTING = "https://careers-fixture.icims.com/jobs/9002/job";
const ASHBY_NOT_FOUND = "https://jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c1/application";
/** Rippling's job board as shown for a removed posting (Track 181). */
const RIPPLING_REMOVED_BOARD = "https://ats.rippling.com/fixturerobotics/jobs?rr_message=job_not_found";
const CROSS_HOST_FRAME_POSTING = "https://careers.fixturerobotics.example/jobs/5001";
/** A posting page embedding another host's frame, whose words must never count as the posting's. */
const CROSS_HOST_FRAME_PAGE = `<!doctype html><html><head><title>Robotics Intern</title></head><body><h1>Robotics Intern</h1>
  <iframe src="https://widgets.fixturenews.example/jobs-feed" title="Jobs feed"></iframe></body></html>`;
const CROSS_HOST_FRAME = "<!doctype html><html><body><p>This job is no longer available.</p></body></html>";
/** A careers page whose only Greenhouse trace is the embed script (aborted here; its src stays in the page). */
const SCRIPT_EMBED_PAGE = `<!doctype html><html><head><title>Robotics Intern - Fixture Health</title></head><body><h1>Robotics Intern</h1>
  <script src="https://boards.greenhouse.io/embed/job_board/js?for=fixturehealth"></script><div id="grnhse_app"></div></body></html>`;
/** A careers page embedding Greenhouse with an iframe src on boards.greenhouse.io, which Greenhouse redirects to job-boards.greenhouse.io (Zipline's shape, Track 97). */
const TWO_HOST_EMBED_POSTING = "https://careers.fixturedrones.example/open-roles/7000005?gh_jid=7000005";
const TWO_HOST_EMBED_APPLICATION = "https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005";
/** A careers page under CookieYes's opt-out banner and hidden opt-out center, embedding Greenhouse (Zipline's CookieYes shape, Track 102). */
const COOKIEYES_POSTING = "https://careers.fixturedrones.example/open-roles/7000006?gh_jid=7000006";
const COOKIEYES_APPLICATION = "https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000006";
const TWO_HOST_EMBED_PAGE = `<!doctype html><html><head><title>Drone Software Intern</title></head><body>
  <main><div class="greenhouse-embed"><iframe id="grnhse_iframe" title="Greenhouse Job Application" width="100%" height="900" src="https://boards.greenhouse.io/embed/job_app?for=fixturedrones&amp;token=7000005&amp;b=https%3A%2F%2Fcareers.fixturedrones.example%2Fopen-roles%2F7000005"></iframe></div></main></body></html>`;
/** A client-side stand-in for Greenhouse's redirect of the legacy embed host (a fulfilled 302 in a cross-origin iframe ends at chrome-error). */
const LEGACY_EMBED_REDIRECT = `<!doctype html><script>location.replace("https://job-boards.greenhouse.io/embed/job_app" + location.search)</script>`;
/** A minimal Workday posting page behind the Eightfold-style posting. */
const WORKDAY_PAGE = `<!doctype html><html><head><title>Robotics Intern</title></head><body><h1>Robotics Intern</h1>
  <a data-automation-id="adventureButton" href="#" role="button">Apply</a></body></html>`;
/** The fictional candidate profile the forms are filled from. */
const PROFILE = { fullName: "Jordan Rivera", legalFirstName: "Jordan", legalLastName: "Rivera", email: "jordan@example.test", phone: "+1 555 555 0100" };
/** The DataDome page the read-only capture browsers met on SmartRecruiters' application page, reduced. */
const DATADOME_PAGE = `<!doctype html><html><head><title>smartrecruiters.com</title></head><body style="margin:0">
  <iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=FIXTURE" title="DataDome CAPTCHA" width="100%" height="600" frameborder="0"></iframe></body></html>`;
const NOT_CONTROLS = /^(?:ot-|vendor-search-handler$|chkbox-id$|switch$|select-all-|copy-link-|website-confirm$|hp_field$)/;

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const byPath: Record<string, string> = {
      "careers.fixturerobotics.example/jobs/3001": fixture("consent-banner-posting.html"),
      "careers.fixturerobotics.example/jobs/3001/apply": fixture("multistep-application.html"),
      "careers.fixturerobotics.example/jobs/2001": fixture("guest-posting.html"),
      "careers.fixturerobotics.example/jobs/2001/apply": fixture("guest-choice.html"),
      "careers.fixturerobotics.example/jobs/4001/apply": fixture("multistep-application.html"),
      "recruiting.paylocity.com/Recruiting/Jobs/Details/1000001": fixture("paylocity-posting.html"),
      "recruiting.paylocity.com/Recruiting/Jobs/Apply/1000001": fixture("paylocity-application.html"),
      "recruiting.paylocity.com/Recruiting/Jobs/Apply/1000003": fixture("paylocity-address-type-aheads.html"),
      "recruiting.paylocity.com/Recruiting/Jobs/Apply/1000004": fixture("paylocity-application-lists.html"),
      "fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d1/applications/new": fixture("pinpoint-application.html"),
      "fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d2/applications/new": fixture("pinpoint-questions.html"),
      "fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d2/applications": fixture("pinpoint-questions.html"),
      "jobs.smartrecruiters.com/FixtureRobotics/744000000000002-robotics-software-intern": fixture("smartrecruiters-share-posting.html"),
      "fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001": fixture("oracle-candidate-experience.html"),
      "fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001/apply/email": fixture("oracle-apply-email.html"),
      "fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10002": fixture("late-apply-posting.html"),
      "careers.fixturehealth.example/careers/jobs/7000002-robotics-intern": fixture("greenhouse-embed-posting.html"),
      "careers.fixturehealth.example/careers/jobs/7000003-robotics-intern": SCRIPT_EMBED_PAGE,
      "careers.fixturehealth.example/careers/jobs/7000004-robotics-intern": fixture("newsletter-footer-posting.html"),
      "careers.fixturerobotics.example/jobs/6001/apply": fixture("subscription-application.html"),
      "job-boards.greenhouse.io/embed/job_app": fixture("greenhouse-embed-application.html"),
      "careers.fixturedrones.example/open-roles/7000005": TWO_HOST_EMBED_PAGE,
      "careers.fixturedrones.example/open-roles/7000006": fixture("cookieyes-posting.html"),
      "boards.greenhouse.io/embed/job_app": LEGACY_EMBED_REDIRECT,
      "jobs.fixturechips.example/careers/job/900001": fixture("eightfold-posting.html"),
      "fixturechips.wd5.myworkdayjobs.com/External/job/US-CA-Santa-Clara/Robotics-Intern_JR1000001": WORKDAY_PAGE,
      "jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c1/application": fixture("ashby-not-found.html"),
      "ats.rippling.com/fixturerobotics/jobs": fixture("rippling-job-not-found-board.html"),
      "careers.fixturerobotics.example/jobs/5001": CROSS_HOST_FRAME_PAGE,
      "widgets.fixturenews.example/jobs-feed": CROSS_HOST_FRAME
    };
    const documentRequests: string[] = [];
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      // Main-frame documents only: the DataDome page's own CAPTCHA frame is not a followed entry (it is aborted).
      // A new tab's first navigation is issued before its frame exists: it is a main-frame document too.
      const mainFrame = (() => {
        try { return request.frame().parentFrame() === null; } catch { return request.isNavigationRequest(); }
      })();
      if (url && request.resourceType() === "document" && mainFrame) documentRequests.push(url.href);
      // iCIMS serves the outer page and its content frame at one path; byPath ignores the query, so the frame is routed here.
      const body = url && request.resourceType() === "document"
        ? (url.hostname === "jobs.smartrecruiters.com" && url.pathname.startsWith("/oneclick-ui/") ? DATADOME_PAGE
          : url.hostname === "careers-fixture.icims.com" && url.pathname === "/jobs/9002/job"
            ? fixture(url.searchParams.get("in_iframe") === "1" ? "icims-closed-frame.html" : "icims-closed-posting.html")
            : byPath[`${url.hostname}${url.pathname}`])
        : undefined;
      if (body) await route.fulfill({ status: 200, contentType: "text/html", body });
      else await route.abort();
    });
    const open = async (url: string): Promise<Page> => {
      const tab = await context.newPage();
      await tab.goto(url);
      return tab;
    };
    const resumePdf = join(temp, "resume.pdf");
    writeFileSync(resumePdf, "%PDF-1.7\n% fixture resume\n%%EOF\n");

    // (i) The cookie banner is rejected, never accepted; consent, copy-link, and honeypot controls are never fields.
    {
      const tab = await open(CONSENT_POSTING);
      const controls = await createPlaywrightPage(tab).collectControls();
      const leaked = controls.filter((control) => NOT_CONTROLS.test(control.id ?? control.name ?? ""));
      check(leaked.length === 0, `consent, copy-link, or honeypot controls were read: ${leaked.map((control) => control.id ?? control.name).join(", ")}`);
      check(!controls.some((control) => /cookie|leave this field blank/i.test(control.label ?? "")), `a cookie button or the honeypot was read: ${controls.map((control) => control.label).join("|")}`);
      check(await dismissCookieBanner(tab), "the banner with a Reject All button was not dismissed");
      const consent = await tab.evaluate(() => (window as unknown as { fixture: { consent: string | null } }).fixture.consent);
      check(consent === "rejected", `the banner's choice was ${consent}, not rejected`);
      await tab.close();

      const acceptOnly = await open(`${CONSENT_POSTING}?acceptOnly=1`);
      check(!(await dismissCookieBanner(acceptOnly)), "a banner offering only accept was clicked");
      const untouched = await acceptOnly.evaluate(() => (window as unknown as { fixture: { consent: string | null } }).fixture.consent);
      check(untouched === null, `the accept-only banner's choice was ${untouched}`);
      await acceptOnly.close();

      // The posting's Apply-entry path shares the reject-first helper.
      const entryTab = await open(CONSENT_POSTING);
      const reached = await createPlaywrightPage(entryTab).followApplyEntry!();
      check(reached === `${CONSENT_POSTING}/apply`, `Apply entry followed to: ${reached}`);
      const entryConsent = await entryTab.evaluate(() => sessionStorage.getItem("consent"));
      check(entryConsent === "rejected", `followApplyEntry left the banner ${entryConsent}, not rejected`);
      await entryTab.close();
    }

    // (ii) A guest-apply flow on an unrecognized site: consent → Apply → Apply as guest → the form.
    {
      const tab = await open(GUEST_POSTING);
      const page = createApplicationPage(tab);
      const outcome = await page.advanceToApplicationForm();
      check(outcome.stop === "form", `guest walk stopped at ${outcome.stop} (${outcome.url})`);
      check(JSON.stringify(outcome.hops.map((hop) => hop.kind)) === JSON.stringify(["consent", "apply", "guest"]), `guest walk hops: ${JSON.stringify(outcome.hops)}`);
      check(outcome.moved && outcome.url === `${GUEST_POSTING}/apply`, `guest walk ended at ${outcome.url}`);
      check(await tab.evaluate(() => sessionStorage.getItem("consent")) === "rejected", "the guest posting's banner was not rejected");
      const clicks = await tab.evaluate(() => (window as unknown as { fixture: { clicks: Record<string, number> } }).fixture.clicks);
      check(clicks.signIn === 0 && clicks.createAccount === 0 && clicks.guest === 1, `choice clicks: ${JSON.stringify(clicks)}`);
      const form = await recognizeCurrentForm(page);
      const labels = form.fields.map((field) => field.label);
      check(["First Name", "Last Name", "Email", "Phone", "Resume"].every((label) => labels.includes(label)), `guest form fields: ${labels.join("|")}`);
      check(!form.fields.some((field) => field.id === "hp_field" || /leave this field blank/i.test(field.label)), "the honeypot was read as a field");
      check(hasApplicationFields(form.fields), "the guest form has no application field");
      const plan = planAutofill(form, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const applied = await applyDecisions(page, form, plan.decisions, (decision) => (decision.action === "upload" ? resumePdf : null));
      check(applied.unfilled.length === 0, `guest form unfilled: ${JSON.stringify(applied.unfilled)}`);
      const values = await tab.evaluate(() => Object.fromEntries(["first_name", "last_name", "email", "phone", "hp_field"].map((id) => [id, (document.getElementById(id) as HTMLInputElement).value])));
      check(values.first_name === "Jordan" && values.last_name === "Rivera" && values.email === PROFILE.email && values.phone === PROFILE.phone && values.hp_field === "",
        `guest form values: ${JSON.stringify(values)}`);
      check(await tab.evaluate(() => (document.getElementById("resume") as HTMLInputElement).files?.[0]?.name ?? null) === "resume.pdf", "the resume was not attached");
      check(!(await tab.evaluate(() => (window as unknown as { fixture: { submitted: boolean } }).fixture.submitted)), "the guest form was submitted");
      await tab.close();
    }

    // (iii) The first page of a several-page form: "Next" and no submit.
    {
      const tab = await open(MULTISTEP);
      const buttons = await createApplicationPage(tab).stepButtons();
      check(buttons.submit === false && buttons.next === "Next", `several-page buttons: ${JSON.stringify(buttons)}`);
      check(multiStepStopReason(tab.url(), buttons)?.startsWith("The application at careers.fixturerobotics.example continues over several pages") === true,
        `several-page stop: ${multiStepStopReason(tab.url(), buttons)}`);
      await tab.close();
    }

    // (iv) Paylocity: the posting's accept-only banner is closed, Apply is followed, and the five-step form stops at its first page.
    {
      const tab = await open(PAYLOCITY_POSTING);
      const page = createApplicationPage(tab);
      const posting = await recognizeCurrentForm(page);
      check(!hasApplicationFields(posting.fields) && posting.fields.length === 0, `Paylocity posting fields: ${posting.fields.map((field) => `${field.id}:${field.label}`).join("|")}`);
      const outcome = await page.advanceToApplicationForm();
      check(outcome.stop === "form" && outcome.url === PAYLOCITY_APPLY, `Paylocity walk: ${outcome.stop} at ${outcome.url}`);
      check(JSON.stringify(outcome.hops.map((hop) => hop.kind)) === JSON.stringify(["consent", "apply"]), `Paylocity hops: ${JSON.stringify(outcome.hops)}`);
      check(await tab.evaluate(() => sessionStorage.getItem("consent")) === "closed", "the Paylocity banner was not closed (or was accepted)");
      const form = await recognizeCurrentForm(page);
      const kind = classifyAts(tab.url(), await tab.title(), await page.bodyText());
      check(kind.kind === "paylocity" && atsFlowFor(kind) === "confirm", `Paylocity kind: ${kind.kind} (${atsFlowFor(kind)})`);
      const labels = form.fields.map((field) => field.label);
      check(["First Name", "Last Name", "Email Address", "Mobile Number"].every((label) => labels.includes(label)), `Paylocity labels: ${labels.join("|")}`);
      check(!labels.some((label) => /\(required\)|\*$/.test(label)), `a Paylocity label kept its marker: ${labels.join("|")}`);
      const plan = planAutofill(form, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const byId = (id: string) => plan.decisions.find((decision) => decision.fieldId === id);
      const expected: Record<string, [string, string | null]> = {
        "info.firstName": ["fill", "Jordan"], "info.lastName": ["fill", "Rivera"], "info.email": ["fill", PROFILE.email], "info.cellPhone": ["fill", PROFILE.phone], "btn-resume": ["upload", null]
      };
      for (const [id, [action, value]] of Object.entries(expected)) {
        const decision = byId(id);
        check(decision?.action === action && (value === null || decision.value === value), `Paylocity ${id}: ${JSON.stringify(decision)}`);
      }
      check(plan.decisions.filter((decision) => decision.action === "upload").map((decision) => decision.fieldId).join("|") === "btn-resume",
        `Paylocity uploads: ${plan.decisions.filter((decision) => decision.action === "upload").map((decision) => decision.fieldId).join("|")}`);
      check(byId("public-site-address-county")?.action === "pause", `Paylocity County: ${JSON.stringify(byId("public-site-address-county"))}`);
      const applied = await applyDecisions(page, form, plan.decisions, (decision) => (decision.action === "upload" ? resumePdf : null));
      check(applied.unfilled.length === 0, `Paylocity unfilled: ${JSON.stringify(applied.unfilled)}`);
      const state = await tab.evaluate(() => (window as unknown as { fixture: { uploads: Record<string, string | null>; nextClicked: boolean } }).fixture);
      check(JSON.stringify(state.uploads) === JSON.stringify({ "btn-resume": "resume.pdf" }), `Paylocity upload state: ${JSON.stringify(state.uploads)}`);
      const buttons = await page.stepButtons();
      check(buttons.submit === false && buttons.next === "Next Step", `Paylocity step buttons: ${JSON.stringify(buttons)}`);
      check(multiStepStopReason(tab.url(), buttons) !== null, "the several-page stop does not apply to Paylocity's first step");
      check(await page.visibleChallenge!() === null, "Paylocity's form shows a challenge");
      check(!state.nextClicked, "Paylocity's Next Step was clicked");
      await tab.close();
    }

    // (iv) SmartRecruiters: the share box is no application field; I'm interested leads to DataDome, a challenge.
    {
      const tab = await open(SMARTRECRUITERS_POSTING);
      const page = createApplicationPage(tab);
      const posting = await recognizeCurrentForm(page);
      check(!hasApplicationFields(posting.fields), `SmartRecruiters posting fields: ${posting.fields.map((field) => field.label).join("|")}`);
      const outcome = await page.advanceToApplicationForm();
      check(outcome.stop === "challenge" && new URL(outcome.url).pathname.startsWith("/oneclick-ui/"), `SmartRecruiters walk: ${outcome.stop} at ${outcome.url}`);
      check(JSON.stringify(outcome.hops) === JSON.stringify([{ kind: "apply", text: "I'm interested" }]), `SmartRecruiters hops: ${JSON.stringify(outcome.hops)}`);
      await tab.close();
    }

    // (iv) Oracle Cloud HCM: no field on the posting; Apply Now reaches the email step, a wall.
    {
      const tab = await open(ORACLE_POSTING);
      const page = createApplicationPage(tab);
      const posting = await recognizeCurrentForm(page);
      check(posting.fields.length === 0, `Oracle posting fields: ${posting.fields.map((field) => `${field.id}:${field.label}`).join("|")}`);
      const outcome = await page.advanceToApplicationForm();
      check(outcome.stop === "wall" && outcome.url === `${ORACLE_POSTING}/apply/email`, `Oracle walk: ${outcome.stop} at ${outcome.url}`);
      const email = await recognizeCurrentForm(page);
      check(siteWallReason(tab.url(), email.fields)?.startsWith("Oracle Cloud HCM asks for your email at fixture.fa.ocs.oraclecloud.com") === true,
        `Oracle wall: ${siteWallReason(tab.url(), email.fields)}`);
      await tab.close();
    }

    // (v) A careers page embedding a Greenhouse application: followed to the embed's own address.
    {
      const tab = await open(EMBED_POSTING);
      const reached = await createPlaywrightPage(tab).followApplyEntry!();
      check(reached === EMBED_APPLICATION, `Greenhouse embed followed to: ${reached}`);
      const form = await recognizeCurrentForm(createApplicationPage(tab));
      const labels = form.fields.map((field) => field.label);
      check(["First Name", "Email"].every((label) => labels.includes(label)), `Greenhouse embed fields: ${labels.join("|")}`);
      await tab.close();

      const walked = await open(EMBED_POSTING);
      const outcome = await createApplicationPage(walked).advanceToApplicationForm();
      check(outcome.stop === "form" && outcome.url === EMBED_APPLICATION, `Greenhouse embed walk: ${outcome.stop} at ${outcome.url}`);
      check(JSON.stringify(outcome.hops.map((hop) => hop.kind)) === JSON.stringify(["embed"]), `Greenhouse embed hops: ${JSON.stringify(outcome.hops)}`);
      await walked.close();

      const scripted = await open(SCRIPT_EMBED_POSTING);
      const fromScript = await createPlaywrightPage(scripted).followApplyEntry!();
      check(fromScript === "https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000003", `Greenhouse embed script followed to: ${fromScript}`);
      await scripted.close();

      // One job embedded at two Greenhouse hosts (the iframe's src and the redirected frame) is one application (Track 97).
      const openTwoHost = async (): Promise<Page> => {
        const tab = await open(TWO_HOST_EMBED_POSTING);
        const deadline = Date.now() + 5_000;
        while (!tab.frames().some((frame) => frame.url().startsWith("https://job-boards.greenhouse.io/embed/job_app")) && Date.now() < deadline) await tab.waitForTimeout(100);
        return tab;
      };
      const twoHost = await openTwoHost();
      const fromTwoHosts = await createPlaywrightPage(twoHost).followApplyEntry!();
      check(fromTwoHosts === TWO_HOST_EMBED_APPLICATION, `Greenhouse embed at two hosts followed to: ${fromTwoHosts}`);
      await twoHost.close();
      const twoHostWalked = await openTwoHost();
      const twoHostOutcome = await createApplicationPage(twoHostWalked).advanceToApplicationForm();
      check(twoHostOutcome.stop === "form" && twoHostOutcome.url === TWO_HOST_EMBED_APPLICATION, `Greenhouse embed at two hosts walk: ${twoHostOutcome.stop} at ${twoHostOutcome.url}`);
      check(JSON.stringify(twoHostOutcome.hops.map((hop) => hop.kind)) === JSON.stringify(["embed"]), `Greenhouse embed at two hosts hops: ${JSON.stringify(twoHostOutcome.hops)}`);
      await twoHostWalked.close();
    }

    // (v) CookieYes (Track 102): its hidden opt-out box is no field, so the Apply/embed polling runs; its banner is
    // closed, never "Do Not Sell"; the page is followed and walked to its Greenhouse embed; real fields beside it are read.
    {
      const tab = await open(COOKIEYES_POSTING);
      const form = await recognizeCurrentForm(createApplicationPage(tab));
      const described = form.fields.map((field) => `${field.id}:${field.kind}:${field.label}`).join("|");
      check(!form.fields.some((field) => field.id === "ckyCCPAOptOut"), `CookieYes's opt-out box was read as a field: ${described}`);
      check(!form.fields.some((field) => field.kind !== "unknown"), `the CookieYes posting has a field, so followApplyEntry would be skipped: ${described}`);
      check(await dismissCookieBanner(tab), "the CookieYes banner was not dismissed");
      const consent = await tab.evaluate(() => (window as unknown as { fixture: { consent: string | null } }).fixture.consent);
      check(consent === "closed", `the CookieYes banner's choice was ${consent}, not closed`);
      await tab.close();

      const followed = await open(COOKIEYES_POSTING);
      const reached = await createPlaywrightPage(followed).followApplyEntry!();
      check(reached === COOKIEYES_APPLICATION, `CookieYes posting followed to: ${reached}`);
      await followed.close();

      const walked = await open(COOKIEYES_POSTING);
      const outcome = await createApplicationPage(walked).advanceToApplicationForm();
      check(outcome.stop === "form" && outcome.url === COOKIEYES_APPLICATION, `CookieYes posting walk: ${outcome.stop} at ${outcome.url}`);
      check(JSON.stringify(outcome.hops.map((hop) => hop.kind)) === JSON.stringify(["consent", "embed"]), `CookieYes posting hops: ${JSON.stringify(outcome.hops)}`);
      await walked.close();

      const withForm = await open(`${COOKIEYES_POSTING}&form=1`);
      const read = await recognizeCurrentForm(createApplicationPage(withForm));
      const ids = read.fields.map((field) => field.id);
      check(ids.includes("first_name") && ids.includes("email") && !ids.includes("ckyCCPAOptOut"),
        `fields beside the CookieYes banner: ${read.fields.map((field) => `${field.id}:${field.label}`).join("|")}`);
      await withForm.close();
    }

    // (v) Newsletter and subscribe boxes (Lucid's Subscribe block, Amperity's footer newsletter form; Track 77) are
    // never application fields, so the page's Greenhouse embed is followed; an application section in a container
    // whose class says "subscription" but holds an upload is still read.
    {
      const tab = await open(NEWSLETTER_POSTING);
      const form = await recognizeCurrentForm(createApplicationPage(tab));
      const signup = form.fields.filter((field) => ["email", "footer-form-email", "footer-form-website"].includes(field.id));
      check(signup.length === 0, `newsletter boxes read as fields: ${signup.map((field) => `${field.id}:${field.label}`).join("|")}`);
      check(!hasApplicationFields(form.fields), `newsletter posting has application fields: ${form.fields.map((field) => `${field.id}:${field.label}`).join("|")}`);
      const reached = await createPlaywrightPage(tab).followApplyEntry!();
      check(reached === "https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000004", `newsletter posting followed to: ${reached}`);
      await tab.close();

      const walked = await open(NEWSLETTER_POSTING);
      const outcome = await createApplicationPage(walked).advanceToApplicationForm();
      check(outcome.stop === "form" && outcome.url === "https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000004"
        && JSON.stringify(outcome.hops.map((hop) => hop.kind)) === JSON.stringify(["embed"]),
        `newsletter posting walk: ${outcome.stop} at ${outcome.url} (${JSON.stringify(outcome.hops)})`);
      await walked.close();

      const application = await open(SUBSCRIPTION_APPLICATION);
      const read = await recognizeCurrentForm(createApplicationPage(application));
      const ids = read.fields.map((field) => field.id);
      check(ids.includes("applicant_email") && read.fields.some((field) => field.kind === "file" && field.id === "resume"),
        `an application section in a "subscription" container was dropped: ${read.fields.map((field) => `${field.id}:${field.label}`).join("|")}`);
      await application.close();
    }

    // (v) An Oracle posting whose Apply Now is drawn after the load event: still followed to the email step.
    {
      const tab = await open(LATE_ORACLE_POSTING);
      const reached = await createPlaywrightPage(tab).followApplyEntry!();
      check(reached === `${LATE_ORACLE_POSTING}/apply/email`, `late Apply Now followed to: ${reached}`);
      const email = await recognizeCurrentForm(createApplicationPage(tab));
      check(siteWallReason(tab.url(), email.fields)?.startsWith("Oracle Cloud HCM asks for your email at fixture.fa.ocs.oraclecloud.com") === true,
        `late Oracle wall: ${siteWallReason(tab.url(), email.fields)}`);
      await tab.close();
    }

    // (v) An Eightfold-style Apply Now opening the employer's Workday posting in a new tab.
    {
      const tab = await open(EIGHTFOLD_POSTING);
      const pagesBefore = context.pages().length;
      const reached = await createPlaywrightPage(tab).followApplyEntry!();
      check(reached === WORKDAY_POSTING, `Eightfold Apply Now followed to: ${reached}`);
      check(context.pages().length === pagesBefore, `the new tab was left open: ${context.pages().length} pages, ${pagesBefore} before`);
      await tab.close();

      const walked = await open(EIGHTFOLD_POSTING);
      const outcome = await createApplicationPage(walked).advanceToApplicationForm();
      check(outcome.stop === "adapter" && outcome.url === WORKDAY_POSTING, `Eightfold walk: ${outcome.stop} at ${outcome.url}`);
      check(JSON.stringify(outcome.hops) === JSON.stringify([{ kind: "apply", text: "Apply Now" }]), `Eightfold hops: ${JSON.stringify(outcome.hops)}`);
      await walked.close();
    }

    // (vi) A closed iCIMS job: the notice sits only in the same-host content frame; nothing on it is followed.
    {
      const tab = await open(ICIMS_CLOSED_POSTING);
      const topText = await createPlaywrightPage(tab).bodyText();
      check(!/no longer open/i.test(topText), `the iCIMS outer page's own text says the job is closed: ${topText}`);
      const CLOSED = "The job that you were looking for either does not exist or is no longer open";
      const notice = await readClosedPostingNotice(tab);
      check(notice === CLOSED, `iCIMS closed notice read: ${notice}`);
      const fromPage = await createApplicationPage(tab).postingClosedNotice();
      check(fromPage === CLOSED, `iCIMS postingClosedNotice: ${fromPage}`);
      const entry = await createPlaywrightPage(tab).followApplyEntry!();
      check(entry === null, `an Apply entry was followed on the closed iCIMS job: ${entry}`);
      await tab.close();

      const walked = await open(ICIMS_CLOSED_POSTING);
      const outcome = await createApplicationPage(walked).advanceToApplicationForm();
      check(!outcome.moved, `the walker moved on the closed iCIMS job: ${outcome.stop} at ${outcome.url} (${JSON.stringify(outcome.hops)})`);
      await walked.close();

      const crossHost = await open(CROSS_HOST_FRAME_POSTING);
      const crossNotice = await readClosedPostingNotice(crossHost);
      check(crossNotice === null, `another host's frame was read as the posting's closed notice: ${crossNotice}`);
      await crossHost.close();
    }

    // (vii) Ashby's not-found page on its own host reads as closed.
    {
      const tab = await open(ASHBY_NOT_FOUND);
      const notice = await readClosedPostingNotice(tab);
      check(notice === "The page you requested was not found", `Ashby not-found notice read: ${notice}`);
      await tab.close();
    }

    // (viii) Rippling's job board shown for a removed posting (Track 181): it shows fields, yet its address reads as closed.
    {
      const tab = await open(RIPPLING_REMOVED_BOARD);
      const form = await recognizeCurrentForm(createApplicationPage(tab));
      check(form.fields.length > 0, `the Rippling board showed no field: ${form.fields.length}`);
      const NOTICE = "This job post is no longer available";
      check(await readClosedPostingNotice(tab) === NOTICE, `Rippling board closed notice read: ${await readClosedPostingNotice(tab)}`);
      check(await createApplicationPage(tab).postingClosedNotice() === NOTICE, "Rippling board postingClosedNotice");
      check(ripplingClosedPostingNotice(tab.url(), await createPlaywrightPage(tab).bodyText()) === NOTICE, `Rippling board read at ${tab.url()}`);
      await tab.close();
    }

    // (ix) (Track 184) Paylocity's react-select address type-aheads: labels without the shown value, Country kept, State picked strictly.
    {
      type TypeAheadState = { values: { country: string | null; state: string | null }; keys: { country: number; state: number } };
      const addressProfile = { ...PROFILE, addressCity: "Fixtureville", addressRegion: "OR", addressCountry: "United States" };
      const tab = await open(PAYLOCITY_TYPE_AHEADS);
      const page = createApplicationPage(tab);
      const form = await recognizeCurrentForm(page);
      const field = (id: string) => form.fields.find((candidate) => candidate.id === id);
      const country = field("public-site-address-country");
      const state = field("public-site-address-us-state");
      check(country?.label === "Country" && country.currentValue === "United States", `Paylocity Country read: ${JSON.stringify(country)}`);
      check(state?.label === "State" && !state.currentValue, `Paylocity State read: ${JSON.stringify(state)}`);
      check(field("public-site-address-city")?.label === "City", `Paylocity City read: ${JSON.stringify(field("public-site-address-city"))}`);
      const plan = planAutofill(form, { profile: addressProfile, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const byId = (id: string) => plan.decisions.find((decision) => decision.fieldId === id);
      check(byId("public-site-address-country")?.action === "keep", `Paylocity Country decision: ${JSON.stringify(byId("public-site-address-country"))}`);
      check(byId("public-site-address-us-state")?.action === "choose" && byId("public-site-address-us-state")?.value === "Oregon",
        `Paylocity State decision: ${JSON.stringify(byId("public-site-address-us-state"))}`);
      const applied = await applyDecisions(page, form, plan.decisions, () => null);
      const addressUnfilled = applied.unfilled.filter((entry) => /^public-site-address-(?:country|us-state)$/.test(entry.fieldId));
      check(addressUnfilled.length === 0, `Paylocity address unfilled: ${JSON.stringify(addressUnfilled)}`);
      const picked = await tab.evaluate(() => (window as unknown as { fixture: TypeAheadState }).fixture);
      check(picked.values.state === "Oregon" && picked.values.country === "United States" && picked.keys.country === 0,
        `Paylocity type-ahead state: ${JSON.stringify(picked)}`);
      await tab.close();

      // Strictness: with the wanted state not offered, State is left unfilled, never guessed.
      const shortTab = await open(`${PAYLOCITY_TYPE_AHEADS}?states=short`);
      const shortPage = createApplicationPage(shortTab);
      const shortForm = await recognizeCurrentForm(shortPage);
      const shortPlan = planAutofill(shortForm, { profile: addressProfile, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const shortApplied = await applyDecisions(shortPage, shortForm, shortPlan.decisions, () => null);
      const stateUnfilled = shortApplied.unfilled.find((entry) => entry.fieldId === "public-site-address-us-state");
      check(stateUnfilled !== undefined && /no suggestion matched/.test(stateUnfilled.reason), `Paylocity short State unfilled: ${JSON.stringify(shortApplied.unfilled)}`);
      const shortState = await shortTab.evaluate(() => (window as unknown as { fixture: TypeAheadState }).fixture);
      check(shortState.values.state === null, `Paylocity short State picked: ${JSON.stringify(shortState)}`);
      await shortTab.close();
    }

    // (xi) (Track 187) Paylocity's react-widgets lists read and kept, Address Line 1 typed as a type-ahead, State picked by its USPS code.
    {
      type ListsState = {
        values: { sms: string | null; worked: string | null; address: string; state: string | null };
        picked: { address: boolean };
      };
      const listsProfile = { ...PROFILE, addressLine1: "100 Fixture Way", addressCity: "Fixtureville", addressRegion: "OR", addressCountry: "United States" };
      const tab = await open(PAYLOCITY_LISTS);
      const page = createApplicationPage(tab);
      const form = await recognizeCurrentForm(page);
      const field = (id: string) => form.fields.find((candidate) => candidate.id === id);
      const worked = field("info.haveYouWorkedWithUsBefore");
      check(worked?.kind === "select" && JSON.stringify(worked.options) === JSON.stringify(["--", "Yes", "No"]) && !worked.currentValue,
        `Paylocity worked-before read: ${JSON.stringify(worked)}`);
      const sms = field("info.smsOptedIn");
      check(JSON.stringify(sms?.options) === JSON.stringify(["--", "Yes*", "No"]) && !sms?.currentValue, `Paylocity SMS read: ${JSON.stringify(sms)}`);
      const line1 = field("public-site-address-address-1");
      check(line1?.label === "Address Line 1" && line1.kind === "text" && line1.widget === "autocomplete" && !line1.options?.length,
        `Paylocity Address Line 1 read: ${JSON.stringify(line1)}`);
      check(field("public-site-address-us-state")?.label === "State", `Paylocity State read: ${JSON.stringify(field("public-site-address-us-state"))}`);
      const plan = planAutofill(form, { profile: listsProfile, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const byId = (id: string) => plan.decisions.find((decision) => decision.fieldId === id);
      const line1Decision = byId("public-site-address-address-1");
      const stateDecision = byId("public-site-address-us-state");
      const workedDecision = byId("info.haveYouWorkedWithUsBefore");
      check(line1Decision?.action === "choose" && line1Decision.value === "100 Fixture Way", `Paylocity Address Line 1 decision: ${JSON.stringify(line1Decision)}`);
      check(stateDecision?.action === "choose" && stateDecision.value === "Oregon", `Paylocity State decision: ${JSON.stringify(stateDecision)}`);
      // The SMS question ("during the hiring process") is decided by the candidate's text-message rule (2026-11-20): texts about this application take Yes.
      const smsDecision = byId("info.smsOptedIn");
      const smsRule = sms ? textMessageConsentDecision(sms) : null;
      check(smsRule?.action === "choose" && smsRule.value === "Yes*" && smsDecision?.action === "choose" && smsDecision.value === "Yes*"
        && smsDecision.basis === null && smsDecision.reason === smsRule.reason && !plan.pauses.some((pause) => pause.fieldId === "info.smsOptedIn"),
        `Paylocity SMS decision: ${JSON.stringify(smsDecision)}, rule ${JSON.stringify(smsRule)}`);
      const decisions = [smsDecision, line1Decision, stateDecision, workedDecision ? { ...workedDecision, action: "choose" as const, value: "No", reason: "fixture", pause: null } : undefined]
        .filter((decision): decision is NonNullable<typeof decision> => decision !== undefined);
      check(decisions.length === 4, `Paylocity lists decisions missing: ${JSON.stringify(decisions.map((decision) => decision.fieldId))}`);
      const applied = await applyDecisions(page, form, decisions, () => null);
      check(applied.unfilled.length === 0, `Paylocity lists unfilled: ${JSON.stringify(applied.unfilled)}`);
      const state = await tab.evaluate(() => (window as unknown as { fixture: ListsState }).fixture);
      check(state.values.address === "100 Fixture Way" && state.picked.address === false && state.values.state === "OR"
        && state.values.worked === "No" && state.values.sms === "Yes*", `Paylocity lists state: ${JSON.stringify(state)}`);
      await tab.close();

      // Strictness: with OR not offered, State is left unfilled, never guessed.
      const shortTab = await open(`${PAYLOCITY_LISTS}?states=short`);
      const shortPage = createApplicationPage(shortTab);
      const shortForm = await recognizeCurrentForm(shortPage);
      const shortPlan = planAutofill(shortForm, { profile: listsProfile, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID });
      const shortState = shortPlan.decisions.filter((decision) => decision.fieldId === "public-site-address-us-state");
      check(shortState.length === 1, `Paylocity short lists State decision: ${JSON.stringify(shortState)}`);
      const shortApplied = await applyDecisions(shortPage, shortForm, shortState, () => null);
      const stateUnfilled = shortApplied.unfilled.find((entry) => entry.fieldId === "public-site-address-us-state");
      check(stateUnfilled !== undefined && /no suggestion matched/.test(stateUnfilled.reason), `Paylocity short lists State unfilled: ${JSON.stringify(shortApplied.unfilled)}`);
      const shortValues = await shortTab.evaluate(() => (window as unknown as { fixture: ListsState }).fixture);
      check(shortValues.values.state === null, `Paylocity short lists State picked: ${JSON.stringify(shortValues)}`);
      await shortTab.close();

      // (Track 195) "Did you Graduate?" in Paylocity's education entry follows the saved graduation date (still ahead: No), whatever the site shows.
      type GraduatedState = { values: { graduated: string | null } };
      const education = { school: "Fixture State University", graduation: { date: "2031-05-15", basis: { kind: "profile" as const, field: "graduationDate" } } };
      const standing = { acceptDataConsent: false, signAttestations: false, today: "2026-12-06" };
      for (const parsed of [false, true]) {
        const gradTab = await open(parsed ? `${PAYLOCITY_LISTS}?parsed=1` : PAYLOCITY_LISTS);
        const gradPage = createApplicationPage(gradTab);
        const gradForm = await recognizeCurrentForm(gradPage);
        const graduated = gradForm.fields.find((candidate) => candidate.id === "educationHistory.didYouGraduate.0");
        check(graduated?.label === "Did you Graduate?" && graduated.kind === "select" && JSON.stringify(graduated.options) === JSON.stringify(["--", "Yes", "No"])
          && (parsed ? graduated.currentValue === "Yes" : !graduated.currentValue), `Paylocity Did you Graduate? read (parsed ${parsed}): ${JSON.stringify(graduated)}`);
        check(gradForm.fields.some((candidate) => candidate.id === "educationHistory.graduationDate.0") === parsed, `Paylocity Graduation Date drawn (parsed ${parsed}): ${JSON.stringify(gradForm.fields.map((candidate) => candidate.id))}`);
        const gradPlan = planAutofill(gradForm, { profile: listsProfile, resolutions: new Map(), packageAnswers: [], variantId: VARIANT_ID, education, standing });
        const gradDecision = gradPlan.decisions.find((decision) => decision.fieldId === "educationHistory.didYouGraduate.0");
        check(gradDecision?.action === "choose" && gradDecision.value === "No" && JSON.stringify(gradDecision.basis) === JSON.stringify(education.graduation.basis)
          && !gradPlan.pauses.some((pause) => pause.fieldId === "educationHistory.didYouGraduate.0"), `Paylocity Did you Graduate? decision (parsed ${parsed}): ${JSON.stringify(gradDecision)}`);
        const gradApplied = await applyDecisions(gradPage, gradForm, gradDecision ? [gradDecision] : [], () => null);
        check(gradApplied.unfilled.length === 0, `Paylocity Did you Graduate? unfilled (parsed ${parsed}): ${JSON.stringify(gradApplied.unfilled)}`);
        const gradState = await gradTab.evaluate(() => (window as unknown as { fixture: GraduatedState }).fixture);
        const detailsGone = await gradTab.evaluate(() => !document.getElementById("educationHistory.degreeId.0") && !document.getElementById("educationHistory.graduationDate.0"));
        check(gradState.values.graduated === "No" && detailsGone, `Paylocity Did you Graduate? kept (parsed ${parsed}): ${JSON.stringify(gradState)}, details gone ${detailsGone}`);
        await gradTab.close();
      }
    }

    // (xii) (Track 211) Pinpoint's react-select lists drawn twice: the hidden copies are never fields, State reads its label and
    // options, and State and the one relocation statement a saved relocation Yes picks are chosen through the covered input.
    {
      type PinpointState = { values: { country: string | null; town: string | null; relocate: string | null; disability: string | null } };
      const RELOCATE_ID = "application_form_application_answers_attributes_21_text_answer";
      const RELOCATE_LABEL = "If you do not currently live within commuting distance of the Fixture Defense office for this position, are you willing to relocate?";
      const RELOCATE_OPTIONS = ["I currently live within commuting distance of the Fixture Defense office for this position.", "I am willing to relocate.", "I am not willing to relocate."];
      const TOWN_ID = "application_form[application][town]";
      const tab = await open(PINPOINT_APPLY);
      const page = createApplicationPage(tab);
      const form = await recognizeCurrentForm(page);
      const field = (id: string) => form.fields.find((candidate) => candidate.id === id);
      const unlabeled = form.fields.filter((candidate) => /^Unlabeled /.test(candidate.label));
      check(unlabeled.length === 0, `Pinpoint fields read unlabeled: ${JSON.stringify(unlabeled)}`);
      const copies = form.fields.filter((candidate) => candidate.id.endsWith("_mobile_select") || candidate.id === "application_form_equality_monitoring_Disability Status");
      check(copies.length === 0, `Pinpoint hidden list copies read as fields: ${JSON.stringify(copies)}`);
      check(form.fields.filter((candidate) => candidate.id === TOWN_ID).length === 1, `Pinpoint State fields: ${JSON.stringify(form.fields.filter((candidate) => candidate.id === TOWN_ID))}`);
      const town = field(TOWN_ID);
      check(town?.label === "State" && town.kind === "select" && town.widget === undefined
        && JSON.stringify(town.options) === JSON.stringify(["Alabama", "California", "New Jersey", "Virginia"]), `Pinpoint State read: ${JSON.stringify(town)}`);
      const relocate = field(RELOCATE_ID);
      check(relocate?.label === RELOCATE_LABEL && JSON.stringify(relocate.options) === JSON.stringify(RELOCATE_OPTIONS), `Pinpoint relocation read: ${JSON.stringify(relocate)}`);
      const disability = field("application_form_equality_monitoring_disability_status");
      check(disability?.label === "Disability Status", `Pinpoint Disability Status read: ${JSON.stringify(disability)}`);
      const plan = planAutofill(form, {
        profile: { ...PROFILE, addressCity: "Fixtureville", addressRegion: "CA", addressCountry: "United States" },
        resolutions: new Map([[RELOCATE_ID, { status: "RESOLVED" as const, key: "willing_to_relocate", scope: "country:US", display: "Yes", value: true }]]),
        packageAnswers: [],
        variantId: VARIANT_ID,
        postingLocations: ["Mount Laurel, NJ"]
      });
      const stateDecision = plan.decisions.find((decision) => decision.fieldId === TOWN_ID);
      const relocationDecision = plan.decisions.find((decision) => decision.fieldId === RELOCATE_ID);
      check(stateDecision?.action === "choose" && stateDecision.value === "California", `Pinpoint State decision: ${JSON.stringify(stateDecision)}`);
      check(relocationDecision?.action === "choose" && relocationDecision.value === "I am willing to relocate.", `Pinpoint relocation decision: ${JSON.stringify(relocationDecision)}`);
      const chosen = [stateDecision, relocationDecision].filter((decision): decision is NonNullable<typeof decision> => decision !== undefined);
      const applied = await applyDecisions(page, form, chosen, () => null);
      check(applied.unfilled.length === 0, `Pinpoint unfilled: ${JSON.stringify(applied.unfilled)}`);
      const values = await tab.evaluate(() => (window as unknown as { fixture: PinpointState }).fixture.values);
      check(values.town === "California" && values.relocate === "I am willing to relocate.", `Pinpoint kept values: ${JSON.stringify(values)}`);
      await tab.close();
    }

    // (xiii) (Track 235) Pinpoint's custom questions: each Yes/No question reads its own title (never the "3.Questions"
    // section legend) and required from the title's required class or the mount's props; the certification is signed under
    // the attestation setting with its whole text; and Pinpoint's validation summary after the click names the questions
    // it refused, so the run pauses on them instead of staying an unknown (possible) submission.
    {
      const CITIZEN_ID = "application_form[application][answers_attributes][5][boolean_answer]";
      const MILITARY_ID = "application_form[application][answers_attributes][10][boolean_answer]";
      const FORMER_ID = "application_form[application][answers_attributes][3][boolean_answer]";
      const DISCLOSURE_ID = "application_form_application_answers_attributes_6_text_answer";
      const CERTIFY_ID = "application_form_application_answers_attributes_22_text_answer";
      const START_ID = "application_form_application_answers_attributes_20_text_answer";
      const DISCLOSURE = "Mandatory Disclosure of Prior or Current Federal Government Employment";
      const FORMER = "Are you a former Fixture Defense employee? (You were on Fixture Defense payroll in the past)";
      const INCIDENT = "Is there currently a security incident report open involving you?";
      const CERTIFICATION = "I certify that my answers on this application are true and complete to the best of my knowledge. I also certify that the information on the resume and other documents I have submitted is true and accurate. If the application process leads to employment, I understand that providing false or misleading information on application documents or in an interview may result in my release.";
      const PINPOINT_LINE = /^Please select at least 1 option to the question/;
      const tab = await open(PINPOINT_QUESTIONS_APPLY);
      const page = createApplicationPage(tab);
      const form = await recognizeCurrentForm(page);
      const field = (id: string) => form.fields.find((candidate) => candidate.id === id);
      const legendLabelled = form.fields.filter((candidate) => /questions$/i.test(candidate.label));
      check(legendLabelled.length === 0, `Pinpoint fields labelled by the section legend: ${JSON.stringify(legendLabelled)}`);
      const citizen = field(CITIZEN_ID);
      check(citizen?.label === "Are you a U.S. Citizen?" && citizen.kind === "radio" && citizen.required
        && JSON.stringify(citizen.options) === JSON.stringify(["Yes", "No"]), `Pinpoint citizenship read: ${JSON.stringify(citizen)}`);
      const military = field(MILITARY_ID);
      check(military?.label === "Military Service" && military.required, `Pinpoint Military Service read: ${JSON.stringify(military)}`);
      const former = field(FORMER_ID);
      check(former?.label === FORMER && former.required, `Pinpoint former-employee read (props): ${JSON.stringify(former)}`);
      const disclosure = field(DISCLOSURE_ID);
      check(disclosure?.label === DISCLOSURE && disclosure.required && JSON.stringify(disclosure.options) === JSON.stringify([
        "Yes, I have been employed by the federal government.", "No, I have not been employed by the federal government."
      ]), `Pinpoint disclosure read: ${JSON.stringify(disclosure)}`);
      const certify = field(CERTIFY_ID);
      check(certify !== undefined && certify.required && certify.label.endsWith("…") && certify.fullLabel === CERTIFICATION
        && JSON.stringify(certify.options) === JSON.stringify(["I certify"]), `Pinpoint certification read: ${JSON.stringify(certify)}`);
      check(!form.fields.some((candidate) => /referral name/i.test(candidate.label)), `Pinpoint undrawn conditional mount read: ${JSON.stringify(form.fields.map((candidate) => candidate.label))}`);
      const unread = form.fields.filter((candidate) => candidate.id.startsWith("unread-question-"));
      check(unread.length === 1 && unread[0]!.label === INCIDENT && unread[0]!.required, `Pinpoint unread questions: ${JSON.stringify(unread)}`);
      const start = field(START_ID);
      check(start?.label === "Preferred start date" && start.required, `Pinpoint Preferred start date read: ${JSON.stringify(start)}`);

      const plan = planAutofill(form, {
        profile: PROFILE,
        resolutions: new Map([[CITIZEN_ID, { status: "RESOLVED" as const, key: "us_citizen", scope: "global", display: "Yes", value: true }]]),
        packageAnswers: [],
        variantId: VARIANT_ID,
        standing: { acceptDataConsent: true, signAttestations: true, signatureName: "Jordan Rivera", today: "2026-12-12" }
      });
      const decision = (id: string) => plan.decisions.find((candidate) => candidate.fieldId === id);
      const certifyDecision = decision(CERTIFY_ID);
      check(certifyDecision?.action === "choose" && certifyDecision.value === "I certify" && JSON.stringify(certifyDecision.basis) === JSON.stringify({
        kind: "standing_consent", setting: "sign_attestations", group: "accuracy-certification", statement: `${CERTIFICATION} — I certify`
      }), `Pinpoint certification decision: ${JSON.stringify(certifyDecision)}`);
      const citizenDecision = decision(CITIZEN_ID);
      check(citizenDecision?.action === "choose" && citizenDecision.value === "Yes", `Pinpoint citizenship decision: ${JSON.stringify(citizenDecision)}`);
      for (const id of [DISCLOSURE_ID, FORMER_ID, MILITARY_ID, unread[0]?.id ?? "unread-question-missing", START_ID]) {
        check(decision(id)?.action === "pause" && plan.pauses.some((pause) => pause.fieldId === id), `Pinpoint ${id} not paused: ${JSON.stringify(decision(id))}`);
      }

      // After the click: Pinpoint re-renders the form at /applications with its summary naming the refused questions.
      const chosen = [certifyDecision, citizenDecision].filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== undefined);
      const applied = await applyDecisions(page, form, chosen, () => null);
      check(applied.unfilled.length === 0, `Pinpoint questions unfilled: ${JSON.stringify(applied.unfilled)}`);
      const outcome = await submitAndConfirm(page, { timeoutMs: 1_500, pollMs: 100 }).then(() => null, (error: unknown) => error);
      const refused = outcome instanceof SubmissionNeedsInput ? outcome : null;
      check(refused !== null && refused.evidence.outcome === "field-errors"
        && JSON.stringify(refused.invalidFields.map((entry) => entry.ref)) === JSON.stringify([DISCLOSURE_ID, CERTIFY_ID])
        && refused.invalidFields.every((entry) => PINPOINT_LINE.test(entry.error)), `Pinpoint summary outcome: ${String(outcome)} ${JSON.stringify(refused?.invalidFields ?? (outcome as { evidence?: unknown })?.evidence)}`);
      if (refused) {
        const paused = invalidFieldPauses(form, plan.decisions, plan.pauses, refused.invalidFields);
        const ids = paused.pauses.filter((pause) => pause.question.includes("Please select at least 1 option to the question")).map((pause) => pause.fieldId);
        check(JSON.stringify(ids) === JSON.stringify([DISCLOSURE_ID, CERTIFY_ID]) && !paused.pauses.some((pause) => pause.fieldId.startsWith("site-error-")),
          `Pinpoint summary pauses: ${JSON.stringify(paused.pauses.map((pause) => pause.fieldId))}`);
      }
      await tab.close();

      // The other summaries, each on a fresh form whose action names it; nothing is filled.
      const submitWith = async (summary: string): Promise<unknown> => {
        const summaryTab = await open(PINPOINT_QUESTIONS_APPLY);
        await summaryTab.evaluate((mode) => {
          const element = document.getElementById("application-form") as HTMLFormElement;
          element.action = `${element.getAttribute("action")}?summary=${mode}`;
        }, summary);
        const result = await submitAndConfirm(createPlaywrightPage(summaryTab), { timeoutMs: 1_500, pollMs: 100 }).then(() => null, (error: unknown) => error);
        await summaryTab.close();
        return result;
      };
      // The certification quoted with a "…" cut is still the one question whose title starts with the quote.
      const clipped = await submitWith("clipped");
      check(clipped instanceof SubmissionNeedsInput
        && JSON.stringify(clipped.invalidFields.map((entry) => entry.ref)) === JSON.stringify([DISCLOSURE_ID, CERTIFY_ID]), `Pinpoint clipped summary outcome: ${String(clipped)} ${JSON.stringify((clipped as SubmissionNeedsInput)?.invalidFields)}`);
      // A "<question> can't be blank" line names an empty question on the page; "Yes / no answers to questions can't be blank." names none.
      const generic = await submitWith("generic");
      check(generic instanceof SubmissionNeedsInput
        && JSON.stringify(generic.invalidFields.map((entry) => entry.ref)) === JSON.stringify([START_ID]), `Pinpoint generic summary outcome: ${String(generic)} ${JSON.stringify((generic as SubmissionNeedsInput)?.invalidFields)}`);
      // A summary naming a question the page does not show is a site-error safeguard.
      const missing = await submitWith("missing");
      check(missing instanceof SubmissionNeedsInput && missing.invalidFields.length === 1 && missing.invalidFields[0]!.ref === null,
        `Pinpoint missing-question summary outcome: ${String(missing)} ${JSON.stringify((missing as SubmissionNeedsInput)?.invalidFields)}`);
      if (missing instanceof SubmissionNeedsInput) {
        const paused = invalidFieldPauses(form, plan.decisions, plan.pauses, missing.invalidFields);
        check(paused.pauses.some((pause) => pause.fieldId === "site-error-1" && pause.safeguard), `Pinpoint missing-question pauses: ${JSON.stringify(paused.pauses.map((pause) => pause.fieldId))}`);
      }
      // No summary: the outcome stays unknown, held as a possible submission as before.
      const none = await submitWith("none");
      check(none instanceof SubmissionUnconfirmed && none.evidence.outcome === "unknown", `Pinpoint no-summary outcome: ${String(none)}`);
    }

    const thirdParty = documentRequests.filter((href) => {
      const host = new URL(href).hostname;
      return ![
        "careers.fixturerobotics.example", "recruiting.paylocity.com", "jobs.smartrecruiters.com", "fixture.fa.ocs.oraclecloud.com",
        "careers.fixturehealth.example", "job-boards.greenhouse.io", "jobs.fixturechips.example", "fixturechips.wd5.myworkdayjobs.com",
        "careers-fixture.icims.com", "jobs.ashbyhq.com", "careers.fixturedrones.example", "ats.rippling.com", "fixturedefense.pinpointhq.com"
      ].includes(host);
    });
    check(thirdParty.length === 0, `a followed entry reached another site: ${thirdParty.join(", ")}`);
    await context.close();

    // (x) Greenhouse's closed-job redirect behind a failed navigation (Track 186). DriveWealth's chain (read with curl
    // 2026-12-06; board and job fictional): boards.greenhouse.io/<board>/jobs/<id> 301 to job-boards, which 302s a job it
    // no longer lists to /<board>?error=true, which 302s to boards.greenhouse.io/<board>, which 301s back to job-boards,
    // and so on until Chromium gives up. "loopboard" loops without the error=true hop; "openboard" serves its error board.
    // Chromium does not route the requests a fulfilled redirect leads to, so the chain is served over http by a local
    // server that both Greenhouse hosts resolve to in a browser of its own (the reader does not check the protocol).
    {
      const server = createServer((request, response) => {
        const host = (request.headers.host ?? "").split(":")[0] ?? "";
        const address = new URL(request.url ?? "/", "http://fixture.invalid");
        const redirect = (status: number, location: string) => { response.writeHead(status, { location }); response.end(); };
        const job = /^\/([a-z]+)\/jobs\/(\d+)$/.exec(address.pathname);
        const board = /^\/([a-z]+)$/.exec(address.pathname)?.[1];
        if (host !== "boards.greenhouse.io" && host !== "job-boards.greenhouse.io") { response.writeHead(404); response.end(); return; }
        if (job && host === "boards.greenhouse.io") return redirect(301, `http://job-boards.greenhouse.io${address.pathname}${address.search}`);
        if (job) return redirect(302, job[1] === "loopboard" ? "http://boards.greenhouse.io/loopboard" : `http://job-boards.greenhouse.io/${job[1]}?error=true`);
        if (board === "openboard" && address.searchParams.get("error") === "true") {
          response.writeHead(200, { "content-type": "text/html" });
          response.end("<!doctype html><title>Jobs at Fixture Open</title><h1>Current openings</h1>");
          return;
        }
        if (board && host === "boards.greenhouse.io") return redirect(301, `http://job-boards.greenhouse.io/${board}`);
        if (board) return redirect(302, `http://boards.greenhouse.io/${board}`);
        response.writeHead(404);
        response.end();
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as AddressInfo).port;
      const greenhouseBrowser = await chromium.launch({
        args: [`--host-resolver-rules=MAP boards.greenhouse.io 127.0.0.1:${port}, MAP job-boards.greenhouse.io 127.0.0.1:${port}, MAP * ~NOTFOUND`]
      });
      try {
        const outcome = async (address: string): Promise<unknown> => {
          const tab = await greenhouseBrowser.newPage();
          try {
            await gotoNoticingClosedJobRedirect(tab, address);
            return null;
          } catch (error) {
            return error;
          } finally {
            await tab.close();
          }
        };
        const closed = await outcome("http://boards.greenhouse.io/fixtureboard/jobs/4000001?gh_jid=4000001");
        check(closed instanceof ClosedJobRedirect && closed.url === "http://job-boards.greenhouse.io/fixtureboard?error=true",
          `Greenhouse closed-job redirect: ${closed instanceof Error ? `${closed.constructor.name}: ${closed.message}` : String(closed)}`);
        const cause = closed instanceof ClosedJobRedirect ? closed.cause : null;
        check(cause instanceof Error && cause.message.includes("net::ERR_TOO_MANY_REDIRECTS"),
          `Greenhouse closed-job redirect cause: ${cause instanceof Error ? cause.message.slice(0, 200) : String(cause)}`);
        const looped = await outcome("http://boards.greenhouse.io/loopboard/jobs/4000002");
        check(looped instanceof Error && !(looped instanceof ClosedJobRedirect) && looped.message.includes("net::ERR_TOO_MANY_REDIRECTS"),
          `Greenhouse loop without error=true: ${looped instanceof Error ? `${looped.constructor.name}: ${looped.message.slice(0, 200)}` : String(looped)}`);
        const opened = await outcome("http://job-boards.greenhouse.io/openboard/jobs/4000003");
        check(opened === null, `Greenhouse error=true board that opens: ${opened instanceof Error ? opened.message.slice(0, 200) : String(opened)}`);
      } finally {
        await greenhouseBrowser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`SITE_NAVIGATION_REPORT {"status":"failed","failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`SITE_NAVIGATION_REPORT {"status":"passed","scenarios":18}`);
}

main().catch((error) => {
  console.error(`SITE_NAVIGATION_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.message : String(error)])}}`);
  process.exit(1);
});
