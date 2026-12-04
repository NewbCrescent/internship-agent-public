/**
 * Forms on sites with no adapter (Track 35, 2026-11-25), in real Chromium
 * against three fictional, derived fixtures served on `.example` hosts; every
 * other request is aborted, so no network is used. Proves:
 * (a) Eightfold-style ARIA lists (fixtures/aria-list-application.html, an
 *     `input role="combobox"` naming a listbox drawn only while open) are read
 *     by opening them: every list that shows its options becomes a plain list
 *     (the editable "How did you hear" list too, Track 37), the
 *     phone picker shows "+1", and no menu is left open; with fictional saved
 *     answers the plan chooses each list's option (pronoun prefix, saved
 *     "Sex" answer on its one matching option, the profile country on the
 *     picker), only the age question pauses, and every choice is kept;
 * (b) Rippling-style uploads and questions inside `label[aria-labelledby]`
 *     (fixtures/labelledby-application.html) take that label, never "Upload"
 *     or the random name, the resume upload is planned, and the phone
 *     popover's "Search" box is skipped;
 * (c) a Phenom-style posting's job-alert email box
 *     (fixtures/job-alert-posting.html) is not the application form: the walk
 *     follows Apply Now to the form, and the box is left empty;
 * Track 37 (2026-11-25), fixtures derived from read-only captures of live forms:
 * (d) the live-shaped Eightfold form (fixtures/eightfold-application.html):
 *     with its welcome dialog up, every editable Octuple list and the phone
 *     picker are read as plain lists (the dialog is closed by its own close
 *     button), the picker that already shows the profile's country is kept,
 *     fictional saved answers choose every list by clicking, and only the age
 *     question pauses;
 * (e) the same form with a layer that takes every trusted click once a resume
 *     is chosen (`?blocked=1`): the lists are still chosen and shown; with a
 *     modal "session expired" dialog instead (`?blocked=dialog`), nothing is
 *     clicked through and the lists are left unfilled; the first one hands
 *     over one evidence capture (Track 39) holding the page text, the
 *     query-stripped URL, and the dialog's text, role, aria attributes, and
 *     button labels, read without clicking either of its buttons;
 * (f) a picker that shows another country (`?country=ca`) is chosen to the
 *     profile's;
 * (g) a Phenom-style "Country Phone Code" select (fixtures/phenom-application.html)
 *     takes the profile country ("USA");
 * (h) Rippling-style custom questions (fixtures/rippling-application.html) read
 *     as their question text, never the random name or "Unlabeled …", and the
 *     Pronouns list takes the one single-set option the saved pronouns start.
 * Track 38 (2026-11-25), derived from a read-only capture of a live Phenom step 1 behind an Osano banner:
 * (i) a Phenom-style step 1 that mentions Workday (fixtures/phenom-steps-application.html) reads as an
 *     unknown site, never Workday; with the banner shown, dismissed (hidden, box kept), or absent, no
 *     submit control is found, so the banner's typeless Accept and the step's explicit-submit "Next" are
 *     never clicked as submit; the walk denies the banner, and the page is held as not at its last step.
 * Track 40 (2026-11-25), the Eightfold form with a consent dialog once a resume
 * is chosen (`?blocked=privacy|marketing|attest|clipped`):
 * (j) a privacy notice and system-use dialog (derived from a live run's
 *     capture) is agreed to with its one "I Agree" button right after the
 *     upload, under both standing settings, before any list is chosen, and
 *     handed over with its exact statement and full text (its closed sections
 *     included); on a covered list it is agreed to and the list chosen on the
 *     second try. With the settings off, with only data consent on, and for a
 *     marketing, a citizenship, a clipped, or the session dialog, nothing in
 *     it is clicked, the list is left with "a dialog covers the form", the
 *     Track 39 capture is taken, and (settings on) the reason it was left is
 *     handed over once.
 * Track 148 (2026-12-04), modelled on APEX Analytix run 12239918's trace:
 * (k) the Rippling-style race list whose last option a toast covers is chosen
 *     and shown when the site takes the option while the agent's click is
 *     still blocked (a stand-in for a trusted click that lands as its time
 *     runs out; before Track 148 the dispatched click then waited on a gone
 *     option and the list was left with "the field did not respond in time"),
 *     and when the toast stays for the whole click (the dispatched click
 *     chooses it); the toast's close button is never clicked.
 * Track 151 (2026-12-04), modelled on APEX Analytix run <run id>'s trace text,
 * screenshot, and failure note (fixtures/rippling-custom-questions.html; no DOM
 * was captured):
 * (l) Rippling's input-less `div role="combobox"` lists, its button-group
 *     radios (`div role="radiogroup"` of `div role="radio"`), and its custom
 *     radio question with hidden native radios and a CSS-drawn required star
 *     are read with their question text and required flags, never "Unlabeled
 *     …", a UUID, or "sms_opt_in"; with both standing settings on the plan
 *     pauses the AI consent list, the location question, and the referral
 *     question; on that unanswered form the submit gate finds Apply kept
 *     aria-disabled and names exactly those three questions, and Apply is never
 *     clicked; with fixture-only choices the three are filled and read back,
 *     Apply turns enabled, and the gate lets the submit through.
 *     Track 156 (2026-12-04; fixture: captured — question markup from a
 *     read-only capture of APEX Analytix's live form and run <run id>'s
 *     stop-evidence region): the AI consent list sits one wrapper deeper than
 *     Track 151 modelled (its question block seven ancestors up) and is read
 *     with its title and notice, never "Unlabeled …"; with both standing
 *     settings on the AI and biometric veto keeps it paused.
 *
 * Usage: pnpm test:browser:unrecognized-forms
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { chromium, type Page } from "playwright-core";

import {
  applyDecisions,
  atsFlowFor,
  classifyAts,
  COVERING_DIALOG_REASON,
  classifyUploadRole,
  createApplicationPage,
  createPlaywrightPage,
  hasApplicationFields,
  matchSelfIdentificationOption,
  planAutofill,
  UNLABELED_CONTROL_LABEL,
  recognizeCurrentForm,
  requiredFieldsWithoutAnswer,
  SUBMIT_DISABLED_PREFIX,
  submitDisabledHold,
  submitDisabledMessage,
  submitTargetHoldReason,
  textMessageConsentDecision,
  type FieldResolution,
  type PostSubmitEvidence,
  type StandingDialogAcceptance,
  type StandingDialogLeaveReason
} from "@internship-agent/browser";
import { classifyStandingStatement, questionTextOf } from "@internship-agent/domain";

const PREFIX = "internship-agent-unrecognized-forms-";
const ARIA_URL = "https://careers.fixtureaero.example/careers/apply?pid=1001";
const LABELLED_URL = "https://jobs.fixturehire.example/fixture/jobs/1/apply";
const POSTING_URL = "https://careers.fixturelabs.example/us/en/job/R100001/robotics-intern";
const APPLY_URL = "https://careers.fixturelabs.example/us/en/apply?jobSeqNo=R100001";
const PICKER = "Contact_Information_phone-country-code-picker";
const EIGHTFOLD_URL = "https://careers.fixtureaero.example/careers/apply?pid=2002";
const PHENOM_URL = "https://careers.fixturelabs.example/us/en/apply?jobSeqNo=R200002&step=1&stepname=personalInformation";
const RIPPLING_URL = "https://jobs.fixturehire.example/fixture/jobs/2/apply";
const RIPPLING_CUSTOM_URL = "https://jobs.fixturehire.example/fixture/jobs/3/apply";
const PHENOM_STEPS_URL = "https://careers.fixturelabs.example/us/en/apply?jobSeqNo=R300003&step=1&stepname=personalInformation";
const US_PICKER = "🇺🇸 (+1) United States of America";
/** Fictional saved answers for the live-shaped Eightfold form (Track 37); never a candidate's. */
const EIGHTFOLD_EXPECTED: Record<string, string> = {
  "input-7": "She/Her/Hers",
  "input-10": "Job Board/Job Search Site",
  "input-16": "No",
  "input-19": "Yes",
  "input-22": "No",
  "input-58": "Female"
};
/** Fictional profile and saved answers; never a candidate's. */
const PROFILE = { legalFirstName: "Jordan", legalLastName: "Rivera", email: "jordan@example.test", addressCountry: "United States" };
const EXPECTED: Record<string, string> = {
  [PICKER]: "United States (+1)",
  "input-7": "Yes",
  "input-11": "No",
  "input-19": "They/Them/Theirs",
  "input-23": "Female",
  "input-27": "Job Board"
};

type FixtureState = { chosen: Record<string, string>; opened: number; dialogClicks?: number; agreed?: number; chosenAtAgree?: number; toast?: string | null; toastCloses?: number; applyClicks?: number };

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const fixture = (name: string) => readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", name), "utf8");
    const byPath: Record<string, string> = {
      "careers.fixtureaero.example/careers/apply": fixture("aria-list-application.html"),
      "jobs.fixturehire.example/fixture/jobs/1/apply": fixture("labelledby-application.html"),
      "careers.fixturelabs.example/us/en/job/R100001/robotics-intern": fixture("job-alert-posting.html"),
      "careers.fixturelabs.example/us/en/apply": fixture("job-alert-posting.html"),
      // Track 37: the live-shaped fixtures; a pid or jobSeqNo picks them on a path Track 35's fixtures share.
      "careers.fixtureaero.example/careers/apply?pid=2002": fixture("eightfold-application.html"),
      "careers.fixturelabs.example/us/en/apply?jobSeqNo=R200002": fixture("phenom-application.html"),
      "jobs.fixturehire.example/fixture/jobs/2/apply": fixture("rippling-application.html"),
      // Track 151: Rippling's input-less lists and button-group questions (modelled).
      "jobs.fixturehire.example/fixture/jobs/3/apply": fixture("rippling-custom-questions.html"),
      // Track 38: picked by jobSeqNo, so the `&banner=0` variant routes here too.
      "careers.fixturelabs.example/us/en/apply?jobSeqNo=R300003": fixture("phenom-steps-application.html")
    };
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      const pick = url && (url.searchParams.get("pid") ? `?pid=${url.searchParams.get("pid")}` : url.searchParams.get("jobSeqNo") ? `?jobSeqNo=${url.searchParams.get("jobSeqNo")}` : "");
      const body = url && request.resourceType() === "document"
        ? byPath[`${url.hostname}${url.pathname}${pick}`] ?? byPath[`${url.hostname}${url.pathname}`]
        : undefined;
      if (body) await route.fulfill({ status: 200, contentType: "text/html", body });
      else await route.abort();
    });
    const open = async (url: string) => {
      const tab = await context.newPage();
      await tab.goto(url);
      return tab;
    };

    // (a) Eightfold-style ARIA lists.
    {
      const tab = await open(ARIA_URL);
      const page = createPlaywrightPage(tab);
      const menusOpen = () => tab.locator('[role="listbox"]').filter({ visible: true }).count();
      const form = await recognizeCurrentForm(page);
      const byId = (id: string) => form.fields.find((field) => field.id === id);
      for (const id of [PICKER, "input-7", "input-11", "input-19", "input-23", "input-27", "input-31"]) {
        const field = byId(id);
        check(field?.kind === "select" && field.widget === undefined && (field.options?.length ?? 0) >= 2,
          `${id} was not read as a plain list: ${JSON.stringify(field && { kind: field.kind, widget: field.widget, options: field.options })}`);
      }
      check(JSON.stringify(byId("input-19")?.options) === JSON.stringify(["He/Him/His", "She/Her/Hers", "They/Them/Theirs", "Prefer not to say"]),
        `pronoun options: ${JSON.stringify(byId("input-19")?.options)}`);
      check(byId("input-27")?.options?.length === 4, `how-heard options: ${JSON.stringify(byId("input-27")?.options)}`);
      check(byId(PICKER)?.currentValue === "+1", `picker shows ${JSON.stringify(byId(PICKER)?.currentValue)}`);
      check(byId("input-7")?.required === true && byId("input-31")?.required === true, "a starred list is not required");
      check(await menusOpen() === 0, "a list menu was left open after reading the lists");

      const resolutions = new Map<string, FieldResolution>([
        ["input-7", { status: "RESOLVED", key: "authorized_to_work", scope: "country:US", display: "Yes", value: true }],
        ["input-11", { status: "RESOLVED", key: "requires_sponsorship", scope: "country:US", display: "No", value: false }],
        ["input-19", { status: "RESOLVED", key: "pronouns", scope: "global", display: "they/them", value: "they/them" }],
        // A fictional saved how-heard answer: the suite does not depend on the job-board fallback.
        ["input-27", { status: "RESOLVED", key: "how_heard", scope: "global", display: "Job Board", value: "Job Board" }]
      ]);
      const sex = byId("input-23");
      const saved = sex ? matchSelfIdentificationOption(sex, { eeo_gender: "female" }) : null;
      check(saved?.option === "Female", `the saved answer matched ${JSON.stringify(saved)}`);
      if (saved) resolutions.set("input-23", { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option });
      const plan = planAutofill(form, { profile: PROFILE, resolutions, packageAnswers: [], variantId: null });
      for (const [id, value] of Object.entries(EXPECTED)) {
        const decision = plan.decisions.find((entry) => entry.fieldId === id);
        check(decision?.action === "choose" && decision.value === value, `${id} decision: ${JSON.stringify(decision && { action: decision.action, value: decision.value })}`);
      }
      check(plan.pauses.length === 1 && plan.pauses[0]!.fieldId === "input-31", `pauses: ${plan.pauses.map((pause) => pause.label).join(" | ")}`);

      const applied = await applyDecisions(page, form, plan.decisions);
      check(applied.unfilled.length === 0, `unfilled: ${applied.unfilled.map((entry) => `${entry.fieldId}: ${entry.reason}`).join(" | ")}`);
      const state = await tab.evaluate(() => (window as unknown as { fixture: FixtureState }).fixture);
      check(JSON.stringify(Object.keys(state.chosen).sort()) === JSON.stringify(Object.keys(EXPECTED).sort()), `lists chosen: ${Object.keys(state.chosen).join(", ")}`);
      for (const [id, value] of Object.entries(EXPECTED)) check(state.chosen[id] === value, `${id} was not given its fixture option`);
      const shown = await tab.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, (document.getElementById(id) as HTMLInputElement).value])), Object.keys(EXPECTED));
      for (const [id, value] of Object.entries(EXPECTED)) {
        const wanted = id === PICKER ? "+1" : value;
        check(shown[id] === wanted, `${id} shows ${JSON.stringify(shown[id])}, not ${JSON.stringify(wanted)}`);
      }
      check(await tab.evaluate(() => (document.getElementById("input-31") as HTMLInputElement).value) === "", "the age list was answered");
      check(await menusOpen() === 0, "a list menu was left open after filling");
      await tab.close();
    }

    // (b) Rippling-style label[aria-labelledby] uploads and questions.
    {
      const tab = await open(LABELLED_URL);
      const form = await recognizeCurrentForm(createPlaywrightPage(tab));
      const byId = (id: string) => form.fields.find((field) => field.id === id);
      const resume = byId("field-60");
      check(resume?.kind === "file" && resume.label === "Resume" && resume.required === true && classifyUploadRole(resume.label, resume.id) === "resume",
        `upload read as ${JSON.stringify(resume && { label: resume.label, required: resume.required })}`);
      check(byId("field-94")?.label === "What is your expected graduation date?", `custom question read as ${JSON.stringify(byId("field-94")?.label)}`);
      check(!form.fields.some((field) => field.label === "cn8cnAwlo2" || field.label === "Xk3pQ9wL_z"), "a generated name labelled a field");
      const plan = planAutofill(form, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: "variant-fixture" });
      check(plan.decisions.find((decision) => decision.fieldId === "field-60")?.action === "upload", "the resume upload was not planned");
      check(plan.decisions.find((decision) => decision.fieldId === "field-38")?.action === "skip", "the list's Search box was not skipped");
      check(!plan.pauses.some((pause) => pause.fieldId === "field-38" || pause.fieldId === "field-60"), `pauses: ${plan.pauses.map((pause) => pause.label).join(" | ")}`);
      await tab.close();
    }

    // (c) A Phenom-style posting's job-alert box is not the form.
    {
      const tab = await open(POSTING_URL);
      const posting = await recognizeCurrentForm(createPlaywrightPage(tab));
      // Its `aside.job-alert` container makes it a signup box, which is not read at all (Track 77); isSignupField's
      // read-and-skip of the bare notifiedEmail id is covered by the fast and local suites.
      check(!posting.fields.some((field) => field.id === "notifiedEmail"), "the job-alert box was read as a field");
      check(!hasApplicationFields(posting.fields), "the posting's job-alert box counted as an application field");
      const skipped = planAutofill(posting, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: null });
      check(!skipped.decisions.some((decision) => decision.fieldId === "notifiedEmail" && decision.action !== "skip"), "the job-alert box was not left empty");
      check(!skipped.pauses.some((pause) => pause.fieldId === "notifiedEmail"), "the job-alert box paused");
      const outcome = await createApplicationPage(tab).advanceToApplicationForm();
      check(outcome.stop === "form" && outcome.moved && outcome.hops.some((hop) => hop.kind === "apply") && outcome.url === APPLY_URL,
        `walk: ${JSON.stringify(outcome)}`);
      const form = await recognizeCurrentForm(createPlaywrightPage(tab));
      check(["First Name", "Last Name", "Email", "Resume"].every((label) => form.fields.some((field) => field.label === label)),
        `apply form fields: ${form.fields.map((field) => field.label).join("|")}`);
      await tab.close();
    }

    // Track 37: a fictional resume, written to the suite's own temp directory.
    const resumePath = join(temp, "fixture-resume.pdf");
    writeFileSync(resumePath, "%PDF-1.4\n% fictional fixture resume\n%%EOF\n");
    const listsOpen = (tab: Page) => tab.locator('[role="listbox"]').filter({ visible: true }).count();
    const shownValues = (tab: Page, ids: string[]) =>
      tab.evaluate((list) => Object.fromEntries(list.map((id) => [id, (document.getElementById(id) as HTMLInputElement | null)?.value ?? null])), ids);
    const fixtureState = (tab: Page) => tab.evaluate(() => (window as unknown as { fixture: FixtureState }).fixture);

    // (d) The live-shaped Eightfold form, its welcome dialog up.
    {
      const tab = await open(EIGHTFOLD_URL);
      const page = createPlaywrightPage(tab);
      check(await tab.locator("#welcomeModal").isVisible(), "the welcome dialog was not shown on load");
      const form = await recognizeCurrentForm(page);
      const byId = (id: string) => form.fields.find((field) => field.id === id);
      for (const id of [PICKER, "input-7", "input-10", "input-13", "input-16", "input-19", "input-22", "input-58"]) {
        const field = byId(id);
        check(field?.kind === "select" && field.widget === undefined && (field.options?.length ?? 0) >= 2,
          `(d) ${id} was not read as a plain list: ${JSON.stringify(field && { kind: field.kind, widget: field.widget, options: field.options })}`);
      }
      check(JSON.stringify(byId(PICKER)?.options) === JSON.stringify([US_PICKER, "🇨🇦 (+1) Canada", "🇲🇽 (+52) Mexico"]), `(d) picker options: ${JSON.stringify(byId(PICKER)?.options)}`);
      check(byId(PICKER)?.currentValue === US_PICKER, `(d) picker shows ${JSON.stringify(byId(PICKER)?.currentValue)}`);
      check(byId("input-10")?.options?.length === 4, `(d) how-heard options: ${JSON.stringify(byId("input-10")?.options)}`);
      check(!(await tab.locator("#welcomeModal").isVisible()), "(d) the welcome dialog was still shown after reading the form");
      check(await listsOpen(tab) === 0, "(d) a list was left open after reading the form");

      const resolutions = new Map<string, FieldResolution>([
        ["input-7", { status: "RESOLVED", key: "pronouns", scope: "global", display: "she/her", value: "she/her" }],
        ["input-10", { status: "RESOLVED", key: "how_heard", scope: "global", display: "Job Board/Job Search Site", value: "Job Board/Job Search Site" }],
        ["input-16", { status: "RESOLVED", key: "previously_employed_here", scope: "global", display: "No", value: false }],
        ["input-19", { status: "RESOLVED", key: "authorized_to_work", scope: "country:US", display: "Yes", value: true }],
        ["input-22", { status: "RESOLVED", key: "requires_sponsorship", scope: "country:US", display: "No", value: false }]
      ]);
      const sex = byId("input-58");
      const saved = sex ? matchSelfIdentificationOption(sex, { eeo_gender: "female" }) : null;
      check(saved?.option === "Female", `(d) the saved answer matched ${JSON.stringify(saved)}`);
      if (saved) resolutions.set("input-58", { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option });
      const plan = planAutofill(form, { profile: { ...PROFILE, phone: "555-0100" }, resolutions, packageAnswers: [], variantId: "variant-fixture" });
      for (const [id, value] of Object.entries(EIGHTFOLD_EXPECTED)) {
        const decision = plan.decisions.find((entry) => entry.fieldId === id);
        check(decision?.action === "choose" && decision.value === value, `(d) ${id} decision: ${JSON.stringify(decision && { action: decision.action, value: decision.value })}`);
      }
      const kept = plan.decisions.find((entry) => entry.fieldId === PICKER);
      check(kept?.action === "keep" && kept.value === US_PICKER, `(d) picker decision: ${JSON.stringify(kept && { action: kept.action, value: kept.value })}`);
      check(plan.pauses.length === 1 && plan.pauses[0]!.fieldId === "input-13", `(d) pauses: ${plan.pauses.map((pause) => pause.label).join(" | ")}`);

      const applied = await applyDecisions(page, form, plan.decisions, (decision) => decision.action === "upload" ? resumePath : null);
      check(applied.unfilled.length === 0, `(d) unfilled: ${applied.unfilled.map((entry) => `${entry.fieldId}: ${entry.reason}`).join(" | ")}`);
      const state = await fixtureState(tab);
      check(JSON.stringify(Object.keys(state.chosen).sort()) === JSON.stringify(Object.keys(EIGHTFOLD_EXPECTED).sort()), `(d) lists chosen: ${Object.keys(state.chosen).join(", ")}`);
      const shown = await shownValues(tab, [...Object.keys(EIGHTFOLD_EXPECTED), PICKER, "input-13"]);
      for (const [id, value] of Object.entries(EIGHTFOLD_EXPECTED)) {
        check(state.chosen[id] === value, `(d) ${id} was not given its fixture option`);
        check(shown[id] === value, `(d) ${id} shows ${JSON.stringify(shown[id])}, not ${JSON.stringify(value)}`);
      }
      check(shown[PICKER] === US_PICKER, `(d) the picker shows ${JSON.stringify(shown[PICKER])}`);
      check(shown["input-13"] === "", "(d) the age list was answered");
      check(await listsOpen(tab) === 0, "(d) a list was left open after filling");
      await tab.close();
    }

    // (e) Trusted clicks stop landing once a resume is chosen; a modal "session expired" dialog is never clicked through.
    {
      const tab = await open(`${EIGHTFOLD_URL}&blocked=1&welcome=0`);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      await tab.locator("#Resume_CV_resume").setInputFiles(resumePath);
      const decisions = [
        { fieldId: "input-19", action: "choose" as const, value: "Yes", basis: null, reason: "fixture", pause: null },
        { fieldId: "input-22", action: "choose" as const, value: "No", basis: null, reason: "fixture", pause: null }
      ];
      const applied = await applyDecisions(page, form, decisions);
      check(applied.unfilled.length === 0, `(e) unfilled behind the layer: ${applied.unfilled.map((entry) => `${entry.fieldId}: ${entry.reason}`).join(" | ")}`);
      const state = await fixtureState(tab);
      const shown = await shownValues(tab, ["input-19", "input-22"]);
      check(state.chosen["input-19"] === "Yes" && state.chosen["input-22"] === "No", `(e) chosen behind the layer: ${JSON.stringify(state.chosen)}`);
      check(shown["input-19"] === "Yes" && shown["input-22"] === "No", `(e) shown behind the layer: ${JSON.stringify(shown)}`);
      await tab.close();
    }
    {
      const tab = await open(`${EIGHTFOLD_URL}&blocked=dialog&welcome=0`);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      check((await page.coveringDialogs!()).length === 0, "(e) a covering dialog was read before the resume was chosen");
      await tab.locator("#Resume_CV_resume").setInputFiles(resumePath);
      // Track 39: the first field the dialog leaves unfilled hands over one capture of it, read while it is up; nothing in it is clicked.
      const captures: PostSubmitEvidence[] = [];
      const applied = await applyDecisions(page, form, [
        { fieldId: "input-19", action: "choose", value: "Yes", basis: null, reason: "fixture", pause: null },
        { fieldId: "input-22", action: "choose", value: "No", basis: null, reason: "fixture", pause: null }
      ], undefined, { onCoveringDialog: async (evidence) => { captures.push(evidence); } });
      check(applied.unfilled.length === 2 && applied.unfilled.every((entry) => entry.reason === COVERING_DIALOG_REASON) && applied.unfilled[0]!.fieldId === "input-19",
        `(e) under the session dialog: ${JSON.stringify(applied.unfilled)}`);
      const state = await fixtureState(tab);
      check(state.chosen["input-19"] === undefined && state.chosen["input-22"] === undefined, `(e) a list was chosen through the session dialog: ${JSON.stringify(state.chosen)}`);
      check(state.dialogClicks === 0, `(e) the session dialog's buttons were clicked ${state.dialogClicks} time(s)`);
      check(await tab.locator(".expired").isVisible(), "(e) the session dialog was closed");
      check(captures.length === 1, `(e) covering-dialog captures: ${captures.length}, expected 1`);
      const capture = captures[0];
      const label19 = form.fields.find((field) => field.id === "input-19")?.label ?? "";
      check(capture?.outcome === "covering-dialog" && Boolean(label19) && (capture.detail ?? "").includes(label19),
        `(e) capture outcome and detail: ${JSON.stringify({ outcome: capture?.outcome, detail: capture?.detail })}`);
      check((capture?.bodyText ?? "").includes("Your session has expired"), "(e) the capture's visible text misses the dialog");
      check(capture?.url === EIGHTFOLD_URL.split("?")[0], `(e) the capture's URL keeps its query: ${capture?.url}`);
      const dialog = capture?.coveringDialogs?.length === 1 ? capture.coveringDialogs[0]! : null;
      const aria = Object.fromEntries((dialog?.ariaAttributes ?? []).map((attribute) => [attribute.name, attribute.value]));
      check(dialog !== null && dialog.tag === "div" && dialog.role === "dialog" && dialog.label === "Your session has expired"
        && dialog.description === "Reload the page to continue." && dialog.text.includes("Your session has expired")
        && aria["aria-modal"] === "true" && aria["aria-labelledby"] === "expiredTitle" && aria["aria-describedby"] === "expiredText",
        `(e) the covering dialog as read: ${JSON.stringify(capture?.coveringDialogs)}`);
      const buttons = (dialog?.buttons ?? []).map((button) => `${button.text}|${button.ariaLabel}|${button.title}|${button.disabled}`);
      check(JSON.stringify(buttons) === JSON.stringify(["Sign in again|||false", "×|Close|Close|false"]), `(e) the dialog's buttons as read: ${JSON.stringify(buttons)}`);
      await tab.close();
    }

    // (f) A picker showing another country is chosen to the profile's.
    {
      const tab = await open(`${EIGHTFOLD_URL}&country=ca&welcome=0`);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const picker = form.fields.find((field) => field.id === PICKER);
      check(picker?.currentValue === "🇨🇦 (+1) Canada", `(f) picker shows ${JSON.stringify(picker?.currentValue)}`);
      const plan = planAutofill(form, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: null });
      const decision = plan.decisions.find((entry) => entry.fieldId === PICKER);
      check(decision?.action === "choose" && decision.value === US_PICKER, `(f) picker decision: ${JSON.stringify(decision && { action: decision.action, value: decision.value })}`);
      const applied = await applyDecisions(page, form, decision ? [decision] : []);
      check(applied.unfilled.length === 0, `(f) unfilled: ${JSON.stringify(applied.unfilled)}`);
      const shown = await shownValues(tab, [PICKER]);
      check(shown[PICKER] === US_PICKER && (await fixtureState(tab)).chosen[PICKER] === US_PICKER, `(f) the picker shows ${JSON.stringify(shown[PICKER])}`);
      await tab.close();
    }

    // (g) A Phenom-style "Country Phone Code" select takes the profile country.
    {
      const tab = await open(PHENOM_URL);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const code = form.fields.find((field) => field.id === "phoneWidget.countryPhoneCode");
      check(code?.kind === "select" && code.label === "Country Phone Code", `(g) phone code read as ${JSON.stringify(code && { kind: code.kind, label: code.label })}`);
      const plan = planAutofill(form, { profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: null });
      const decision = plan.decisions.find((entry) => entry.fieldId === "phoneWidget.countryPhoneCode");
      check(decision?.action === "choose" && decision.value === "USA" && decision.basis?.kind === "profile" && decision.basis.field === "addressCountry",
        `(g) phone code decision: ${JSON.stringify(decision && { action: decision.action, value: decision.value, basis: decision.basis })}`);
      check(!plan.pauses.some((pause) => pause.fieldId === "phoneWidget.countryPhoneCode"), "(g) the phone code paused");
      const applied = await applyDecisions(page, form, decision ? [decision] : []);
      check(applied.unfilled.length === 0, `(g) unfilled: ${JSON.stringify(applied.unfilled)}`);
      const picked = await tab.evaluate(() => {
        const select = document.getElementById("phoneWidget.countryPhoneCode") as HTMLSelectElement;
        return select.options[select.selectedIndex]?.text ?? "";
      });
      check(picked === "USA", `(g) the phone code shows ${JSON.stringify(picked)}`);
      await tab.close();
    }

    // (h) Rippling-style custom questions and the Pronouns list.
    {
      const tab = await open(RIPPLING_URL);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const byId = (id: string) => form.fields.find((field) => field.id === id);
      check(byId("field-90")?.label === "What is your expected graduation date?", `(h) field-90 read as ${JSON.stringify(byId("field-90")?.label)}`);
      check(byId("field-94")?.label === "Which city would you prefer to work in?", `(h) field-94 read as ${JSON.stringify(byId("field-94")?.label)}`);
      check(byId("field-124")?.kind === "textarea" && (byId("field-124")?.label ?? "").startsWith("Why are you interested in Fixture Hire?"),
        `(h) field-124 read as ${JSON.stringify(byId("field-124")?.label)}`);
      check(byId("field-8")?.label === "First name", `(h) field-8 read as ${JSON.stringify(byId("field-8")?.label)}`);
      const tokens = new Set(["Qm7rTz2pLk", "Vb8nWq1sYe", "Lp4wXc9_Rd", "Ty2-hBn6Qa"]);
      check(!form.fields.some((field) => tokens.has(field.label) || UNLABELED_CONTROL_LABEL.test(field.label)),
        `(h) labels: ${form.fields.map((field) => field.label).join(" | ")}`);
      const pronouns = byId("field-20");
      check(pronouns?.kind === "select" && pronouns.widget === undefined && pronouns.options?.length === 7 && pronouns.label === "Pronouns",
        `(h) pronouns read as ${JSON.stringify(pronouns && { kind: pronouns.kind, widget: pronouns.widget, label: pronouns.label, options: pronouns.options })}`);
      const resolutions = new Map<string, FieldResolution>([
        ["field-20", { status: "RESOLVED", key: "pronouns", scope: "global", display: "she/her", value: "she/her" }]
      ]);
      const plan = planAutofill(form, { profile: PROFILE, resolutions, packageAnswers: [], variantId: null });
      const decision = plan.decisions.find((entry) => entry.fieldId === "field-20");
      check(decision?.action === "choose" && decision.value === "She/her/hers", `(h) pronouns decision: ${JSON.stringify(decision && { action: decision.action, value: decision.value })}`);
      const applied = await applyDecisions(page, form, decision ? [decision] : []);
      check(applied.unfilled.length === 0, `(h) unfilled: ${JSON.stringify(applied.unfilled)}`);
      const shown = await shownValues(tab, ["field-20"]);
      check(shown["field-20"] === "She/her/hers" && (await fixtureState(tab)).chosen["field-20"] === "She/her/hers", `(h) pronouns show ${JSON.stringify(shown["field-20"])}`);
      check(await listsOpen(tab) === 0, "(h) a list was left open after filling");
      await tab.close();
    }

    // (i) Track 38: a Phenom-style step 1 that mentions Workday, behind an Osano-style banner.
    {
      type StepsState = { accepted: boolean; denied: boolean; next: boolean };
      const stepsState = (tab: Page) => tab.evaluate(() => (window as unknown as { fixture: StepsState }).fixture);
      const clickResult = (page: ReturnType<typeof createPlaywrightPage>) =>
        page.clickSubmit().then(() => "clicked", (error: unknown) => (error instanceof Error ? error.message : String(error)));
      const tab = await open(PHENOM_STEPS_URL);
      // A click that waits on a hidden control fails fast instead of after 30 s.
      tab.setDefaultTimeout(5_000);
      const page = createPlaywrightPage(tab);
      const classification = classifyAts(tab.url(), await tab.title(), await page.bodyText());
      check(classification.kind === "unknown" && atsFlowFor(classification) === "generic",
        `(i) classified as ${JSON.stringify({ kind: classification.kind, confidence: classification.confidence, flow: atsFlowFor(classification) })}`);
      check(await page.submitControlShown?.() === false, "(i) a submit control was found with the banner shown");
      const shownClick = await clickResult(page);
      check(shownClick === "No submit control was found.", `(i) submit with the banner shown: ${shownClick}`);
      let state = await stepsState(tab);
      check(!state.accepted && !state.next, `(i) banner shown: ${JSON.stringify(state)}`);
      const walk = await createApplicationPage(tab).advanceToApplicationForm();
      state = await stepsState(tab);
      check(walk.stop === "form" && walk.hops.some((hop) => hop.kind === "consent") && state.denied && !state.accepted,
        `(i) walk: ${JSON.stringify({ stop: walk.stop, hops: walk.hops, state })}`);
      check(await page.submitControlShown?.() === false, "(i) a submit control was found with the banner dismissed");
      const hiddenClick = await clickResult(page);
      check(hiddenClick === "No submit control was found.", `(i) submit with the banner dismissed: ${hiddenClick}`);
      state = await stepsState(tab);
      check(!state.accepted && !state.next, `(i) banner dismissed: ${JSON.stringify(state)}`);
      const stepButtons = await createApplicationPage(tab).stepButtons();
      check(stepButtons.submit === false && stepButtons.next === "Next", `(i) step buttons: ${JSON.stringify(stepButtons)}`);
      const held = submitTargetHoldReason({ url: tab.url(), submitShown: false, stepButtons });
      check(held?.startsWith("The application at careers.fixturelabs.example still shows") === true, `(i) hold reason: ${held}`);
      await tab.close();

      const bare = await open(`${PHENOM_STEPS_URL}&banner=0`);
      bare.setDefaultTimeout(5_000);
      const barePage = createPlaywrightPage(bare);
      check(await barePage.submitControlShown?.() === false, "(i) a submit control was found with no banner");
      const bareClick = await clickResult(barePage);
      check(bareClick === "No submit control was found.", `(i) submit with no banner: ${bareClick}`);
      check(!(await stepsState(bare)).next, "(i) the step's Next was clicked as submit with no banner");
      await bare.close();
    }

    // (j) Track 40: a consent dialog the resume upload opens, under the standing settings.
    {
      const BOTH = { acceptDataConsent: true, signAttestations: true };
      const AGREE = "By clicking I Agree, you acknowledge that you have read and understand this notice and the Job Applicant Privacy Notice and consent to the collection and processing of your personal information as described above and in our Job Applicant Privacy Notice.";
      const choose19 = { fieldId: "input-19", action: "choose" as const, value: "Yes", basis: null, reason: "fixture", pause: null };
      const choose22 = { fieldId: "input-22", action: "choose" as const, value: "No", basis: null, reason: "fixture", pause: null };
      const consentRun = async (
        mode: string,
        settings: { acceptDataConsent: boolean; signAttestations: boolean },
        decisions: Parameters<typeof applyDecisions>[2],
        uploadInDecisions: boolean
      ) => {
        const tab = await open(`${EIGHTFOLD_URL}&welcome=0&blocked=${mode}`);
        const page = createPlaywrightPage(tab);
        const form = await recognizeCurrentForm(page);
        if (!uploadInDecisions) await tab.locator("#Resume_CV_resume").setInputFiles(resumePath);
        const captures: PostSubmitEvidence[] = [];
        const accepted: StandingDialogAcceptance[] = [];
        const left: Array<{ label: string; reason: StandingDialogLeaveReason }> = [];
        const applied = await applyDecisions(page, form, decisions, (decision) => decision.action === "upload" ? resumePath : null, {
          onCoveringDialog: async (evidence) => { captures.push(evidence); },
          standingDialogs: { settings, onAccepted: (acceptance) => { accepted.push(acceptance); }, onLeft: (entry) => { left.push(entry); } }
        });
        const state = await fixtureState(tab);
        const shown = await shownValues(tab, ["input-19", "input-22"]);
        const dialogShown = await tab.locator(".consent, .expired").isVisible();
        await tab.close();
        return { applied, captures, accepted, left, state, shown, dialogShown };
      };

      // j1: agreed right after the upload, before any list is chosen.
      {
        const upload = { fieldId: "Resume_CV_resume", action: "upload" as const, value: null, basis: null, reason: "fixture", pause: null };
        const run = await consentRun("privacy", BOTH, [upload, choose19, choose22], true);
        check(run.applied.unfilled.length === 0, `(j1) unfilled: ${JSON.stringify(run.applied.unfilled)}`);
        const acceptance = run.accepted.length === 1 ? run.accepted[0]! : null;
        check(acceptance !== null && acceptance.button === "I Agree" && acceptance.setting === "both" && acceptance.outcome === "accepted"
          && JSON.stringify(acceptance.statements) === JSON.stringify([AGREE])
          && acceptance.text.includes("System Use Acknowledgment") && acceptance.text.includes("Fixture Aero reads your resume/CV")
          && acceptance.label === "Privacy Notice and Security Agreement",
          `(j1) acceptances: ${JSON.stringify(run.accepted)}`);
        check(run.state.agreed === 1 && run.state.dialogClicks === 1 && run.state.chosenAtAgree === 0,
          `(j1) fixture: agreed ${run.state.agreed}, clicks ${run.state.dialogClicks}, lists chosen before agreeing ${run.state.chosenAtAgree}`);
        check(run.state.chosen["input-19"] === "Yes" && run.state.chosen["input-22"] === "No" && run.shown["input-19"] === "Yes" && run.shown["input-22"] === "No",
          `(j1) lists: ${JSON.stringify({ chosen: run.state.chosen, shown: run.shown })}`);
        check(!run.dialogShown, "(j1) the privacy dialog was still shown");
        check(run.captures.length === 0 && run.left.length === 0, `(j1) captures ${run.captures.length}, left ${JSON.stringify(run.left)}`);
      }

      // j2: agreed when it leaves a list unfilled; the list is chosen on the second try.
      {
        const run = await consentRun("privacy", BOTH, [choose19, choose22], false);
        check(run.applied.unfilled.length === 0, `(j2) unfilled: ${JSON.stringify(run.applied.unfilled)}`);
        check(run.accepted.length === 1 && run.state.agreed === 1 && run.state.dialogClicks === 1,
          `(j2) acceptances ${run.accepted.length}, agreed ${run.state.agreed}, clicks ${run.state.dialogClicks}`);
        check(run.state.chosen["input-19"] === "Yes" && run.state.chosen["input-22"] === "No", `(j2) lists chosen: ${JSON.stringify(run.state.chosen)}`);
        check(run.captures.length === 0, `(j2) captures: ${run.captures.length}`);
      }

      // j3–i8: left to the candidate; nothing in the dialog is clicked.
      const leftCases: Array<{ name: string; mode: string; settings: { acceptDataConsent: boolean; signAttestations: boolean }; reason: StandingDialogLeaveReason | null }> = [
        { name: "j3 settings off", mode: "privacy", settings: { acceptDataConsent: false, signAttestations: false }, reason: null },
        { name: "j4 marketing", mode: "marketing", settings: BOTH, reason: "marketing" },
        { name: "j5 citizenship attestation", mode: "attest", settings: BOTH, reason: "fact" },
        { name: "j6 clipped", mode: "clipped", settings: BOTH, reason: "clipped" },
        { name: "j7 session dialog", mode: "dialog", settings: BOTH, reason: "safeguard" },
        { name: "j8 data consent only", mode: "privacy", settings: { acceptDataConsent: true, signAttestations: false }, reason: "needs-setting" }
      ];
      for (const entry of leftCases) {
        const run = await consentRun(entry.mode, entry.settings, [choose19], false);
        check(run.applied.unfilled.length === 1 && run.applied.unfilled[0]!.fieldId === "input-19" && run.applied.unfilled[0]!.reason === COVERING_DIALOG_REASON,
          `(${entry.name}) unfilled: ${JSON.stringify(run.applied.unfilled)}`);
        check(run.state.dialogClicks === 0, `(${entry.name}) the dialog's buttons were clicked ${run.state.dialogClicks} time(s)`);
        check(run.dialogShown, `(${entry.name}) the dialog was closed`);
        check(run.accepted.length === 0, `(${entry.name}) acceptances: ${JSON.stringify(run.accepted)}`);
        check(run.captures.length === 1, `(${entry.name}) covering-dialog captures: ${run.captures.length}, expected 1`);
        const expectedLeft = entry.reason === null ? [] : [entry.reason];
        check(JSON.stringify(run.left.map((item) => item.reason)) === JSON.stringify(expectedLeft), `(${entry.name}) left: ${JSON.stringify(run.left)}`);
      }
    }

    // (k) Track 148: Rippling's toast over the race list's last option (APEX Analytix run 12239918).
    for (const mode of ["chosen", "covers"] as const) {
      const tab = await open(RIPPLING_URL);
      // Before Track 148 the dispatched click waited the default timeout on a gone option; 8 s keeps a revert proof quick.
      tab.setDefaultTimeout(8_000);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const race = form.fields.find((field) => field.id === "field-82");
      check(race?.kind === "select" && race.label === "Please identify your race" && race.options?.length === 8 && race.options[7] === "Choose not to disclose",
        `(k ${mode}) race list read as ${JSON.stringify(race && { kind: race.kind, label: race.label, options: race.options })}`);
      await tab.evaluate((value) => { (window as unknown as { fixture: FixtureState }).fixture.toast = value; }, mode);
      const applied = await applyDecisions(page, form, [
        { fieldId: "field-82", action: "choose", value: "Choose not to disclose", basis: null, reason: "fixture", pause: null }
      ]);
      check(applied.unfilled.length === 0, `(k ${mode}) unfilled: ${JSON.stringify(applied.unfilled)}`);
      const state = await fixtureState(tab);
      const shown = await shownValues(tab, ["field-82"]);
      check(shown["field-82"] === "Choose not to disclose" && state.chosen["field-82"] === "Choose not to disclose", `(k ${mode}) the race list shows ${JSON.stringify(shown["field-82"])}`);
      check((state.toastCloses ?? 0) === 0, `(k ${mode}) the toast's close button was clicked`);
      check(await listsOpen(tab) === 0, `(k ${mode}) a list was left open after filling`);
      await tab.close();
    }

    // (l) Track 151: Rippling's input-less lists and button-group questions (APEX Analytix run <run id>); Track 156: the
    // question markup is captured from APEX Analytix's live form (run <run id>), the AI consent list one wrapper deeper.
    {
      const tab = await open(RIPPLING_CUSTOM_URL);
      const page = createPlaywrightPage(tab);
      const form = await recognizeCurrentForm(page);
      const byId = (id: string) => form.fields.find((field) => field.id === id);
      const shape = (id: string) => { const field = byId(id); return field && { kind: field.kind, required: field.required, label: field.label, options: field.options }; };
      const consent = byId("field-55");
      check(consent?.kind === "select" && consent.required && JSON.stringify(consent.options) === JSON.stringify(["Yes, I consent", "No, I do not consent"])
        && consent.label.startsWith("AI Employment Candidate Notice and Consent Form"), `(l) consent list read as ${JSON.stringify(shape("field-55"))}`);
      // The location question's native radios share a UUID name, which names the field (the fixture's group id is field-61).
      const WHERE_ID = "customQuestions.fixture.5b3e9f0c-cf91-4ae2-9a7f-ad4f492f78ac";
      const where = byId(WHERE_ID);
      check(where?.kind === "radio" && where.required && where.label === "Are you able to work in Fixtureville, ST May 2027 through August 2027?"
        && JSON.stringify(where.options) === JSON.stringify(["Yes", "No", "I plan to relocate."]), `(l) location question read as ${JSON.stringify(shape(WHERE_ID))}`);
      const referral = byId("input-70");
      check(referral?.kind === "radio" && referral.required && referral.label === "Did an employee refer you to this position?"
        && JSON.stringify(referral.options) === JSON.stringify(["Strong No", "No", "Yes", "Strong Yes"]), `(l) referral question read as ${JSON.stringify(shape("input-70"))}`);
      // (Track 152's rule) The long consent notice keeps its whole text as fullLabel; the label stays at 300 characters.
      check(consent?.fullLabel !== undefined && consent.fullLabel.length > consent.label.length && consent.fullLabel.includes("fictional recruiting team")
        && consent.fullLabel.includes("facial geometry and voice characteristics") && consent.fullLabel.endsWith("consent to the activities it describes.")
        && consent.label.startsWith("AI Employment Candidate Notice and Consent Form") && consent.label.length <= 300,
      `(l) consent list fullLabel ${JSON.stringify(consent && { label: consent.label.length, fullLabel: consent.fullLabel?.length ?? null })}`);
      check(where !== undefined && where.fullLabel === undefined && referral !== undefined && referral.fullLabel === undefined,
        `(l) short questions got a fullLabel: ${JSON.stringify({ where: where?.fullLabel ?? null, referral: referral?.fullLabel ?? null })}`);
      const gender = byId("field-76");
      check(gender?.kind === "select" && !gender.required && gender.label === "Gender" && gender.options?.length === 4, `(l) gender list read as ${JSON.stringify(shape("field-76"))}`);
      const sms = form.fields.find((field) => field.label.startsWith("Check Yes or No to indicate your agreement to receive text message"));
      check(sms !== undefined && !sms.required, `(l) text-message question read as ${JSON.stringify(sms && shape(sms.id))}`);
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const badLabels = form.fields.filter((field) => UNLABELED_CONTROL_LABEL.test(field.label) || /^unlabeled\b/i.test(field.label)
        || UUID.test(field.label) || field.label === "sms_opt_in").map((field) => `${field.id}: ${field.label}`);
      check(badLabels.length === 0, `(l) fields without their question: ${JSON.stringify(badLabels)}`);
      check(await listsOpen(tab) === 0, "(l) a list menu was left open after reading the form");

      const REQUIRED = ["field-55", WHERE_ID, "input-70"];
      const plan = planAutofill(form, {
        profile: PROFILE, resolutions: new Map(), packageAnswers: [], variantId: null, standing: { acceptDataConsent: true, signAttestations: true }
      });
      const paused = plan.pauses.map((pause) => pause.fieldId);
      check(REQUIRED.every((id) => paused.includes(id)), `(l) pauses: ${JSON.stringify(paused)}`);
      const answered = plan.decisions.filter((decision) => REQUIRED.includes(decision.fieldId) && decision.action !== "pause");
      check(answered.length === 0, `(l) a required question was answered: ${JSON.stringify(answered.map(({ fieldId, action }) => ({ fieldId, action })))}`);
      // (Track 156) The AI and biometric veto fires on the list's real question text, so the standing settings never accept it.
      check(consent !== undefined && classifyStandingStatement(questionTextOf(consent)).aiOrBiometric, "(l) the AI and biometric veto did not fire on the consent list's question text");
      const consentPause = plan.pauses.find((pause) => pause.fieldId === "field-55");
      const consentDecision = plan.decisions.find((decision) => decision.fieldId === "field-55");
      check(consentPause !== undefined && consentPause.question.includes("AI Employment Candidate Notice and Consent Form") && consentDecision !== undefined && consentDecision.basis === null,
        `(l) consent pause ${JSON.stringify(consentPause && consentPause.question.slice(0, 80))}, basis ${JSON.stringify(consentDecision?.basis ?? null)}`);
      // The optional gender list has no saved self-identification answer here, so the existing demographic rule pauses it
      // for the candidate (never the standing settings, never an answer).
      const genderDecision = plan.decisions.find((decision) => decision.fieldId === "field-76");
      check(genderDecision?.action === "pause" && plan.pauses.some((pause) => pause.fieldId === "field-76" && pause.sensitive),
        `(l) gender decision: ${JSON.stringify(genderDecision && { action: genderDecision.action, basis: genderDecision.basis })}`);
      if (sms) {
        // The candidate's text-message rule (2026-11-20) decides this optional question; it never pauses it.
        const decision = plan.decisions.find((entry) => entry.fieldId === sms.id);
        const rule = textMessageConsentDecision(sms);
        check(!paused.includes(sms.id) && decision !== undefined && decision.action !== "pause"
          && decision.action === rule?.action && decision.value === rule.value,
          `(l) text-message decision ${JSON.stringify(decision && { action: decision.action, value: decision.value })}, rule ${JSON.stringify(rule && { action: rule.action, value: rule.value })}`);
      }

      // The submit gate on the unanswered form: Apply stays aria-disabled, so nothing is clicked.
      const clip = (label: string) => { const text = label.replace(/\s+/g, " ").trim(); return text.length > 80 ? `${text.slice(0, 79)}…` : text; };
      const held = await submitDisabledHold(page, { form, decisions: plan.decisions, waitMs: 500 });
      const expectedLabels = REQUIRED.map((id) => clip(byId(id)?.label ?? id));
      check(held !== null && held.message.startsWith(SUBMIT_DISABLED_PREFIX) && held.message === submitDisabledMessage(expectedLabels)
        && JSON.stringify(requiredFieldsWithoutAnswer(form, plan.decisions)) === JSON.stringify(expectedLabels),
        `(l) submit gate on the unanswered form: ${JSON.stringify(held?.message ?? null)}`);
      check(((await fixtureState(tab)).applyClicks ?? 0) === 0, "(l) Apply was clicked on the unanswered form");

      // Fill mechanics with fixture-only choices (not candidate facts).
      const choices = [
        { fieldId: "field-55", action: "choose" as const, value: "Yes, I consent", basis: null, reason: "fixture", pause: null },
        { fieldId: WHERE_ID, action: "choose" as const, value: "No", basis: null, reason: "fixture", pause: null },
        { fieldId: "input-70", action: "choose" as const, value: "No", basis: null, reason: "fixture", pause: null }
      ];
      const applied = await applyDecisions(page, form, choices);
      check(applied.unfilled.length === 0, `(l) unfilled: ${JSON.stringify(applied.unfilled)}`);
      const state = await fixtureState(tab);
      check(state.chosen["field-55"] === "Yes, I consent" && state.chosen["field-61"] === "No" && state.chosen["input-70"] === "No",
        `(l) chosen: ${JSON.stringify(state.chosen)}`);
      const shown = await tab.evaluate(() => ({
        referralNo: document.querySelector('#input-70 [aria-label="No"]')?.getAttribute("aria-checked") ?? null,
        consent: (document.getElementById("field-55")?.textContent ?? "").replace(/\s+/g, " ").trim(),
        apply: document.querySelector('[data-testid="Apply"]')?.getAttribute("aria-disabled") ?? null
      }));
      check(shown.referralNo === "true" && shown.consent === "Yes, I consent" && shown.apply === "false", `(l) page shows ${JSON.stringify(shown)}`);
      check(await listsOpen(tab) === 0, "(l) a list was left open after filling");
      const cleared = await submitDisabledHold(page, { form, decisions: [...plan.decisions.filter((decision) => !REQUIRED.includes(decision.fieldId)), ...choices], waitMs: 500 });
      check(cleared === null, `(l) the submit gate held an enabled Apply: ${JSON.stringify(cleared?.message ?? null)}`);
      check(((await fixtureState(tab)).applyClicks ?? 0) === 0, "(l) Apply was clicked by the submit gate");
      await tab.close();
    }
    await context.close();
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`UNRECOGNIZED_FORMS_REPORT {"status":"failed","failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`UNRECOGNIZED_FORMS_REPORT {"status":"passed","scenarios":12}`);
}

main().catch((error) => {
  console.error(`UNRECOGNIZED_FORMS_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.message : String(error)])}}`);
  process.exit(1);
});
