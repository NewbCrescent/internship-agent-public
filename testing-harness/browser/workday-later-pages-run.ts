/**
 * Workday's later pages (Track 95), in real Chromium against a fictional
 * fixture (fixtures/workday-later-pages.html; fixture: modelled from the
 * 2026-11-28 run trace screencast and workday-errors screenshot, no DOM was
 * captured) served on a fictional Workday host; every other request is
 * aborted, so no network is used. Drives the real Workday adapter
 * (createWorkdayPage) and step walker (walkWorkdayApplication) with a planner
 * stub built on planAutofill.
 * Proves:
 *   (a) a question Workday draws only after an answer ("What locations are you
 *       open to relocating to?", drawn once "Are you open to relocation?" is
 *       Yes) is read, planned, and paused on before Save and Continue is
 *       clicked, never as a Workday-error pause;
 *   (b) once answered, the walk fills it, saves the step, and reads Workday's
 *       race/ethnicity checkbox group as one checkbox field with its eight
 *       options in order; a fictional saved answer checks its one option and
 *       unchecks the box a saved draft had checked; the walk reaches Review;
 *   (c) the group's checked box is read as its current value;
 *   (d) (Track 111) on the Voluntary Disclosures step (a walk held there), a
 *       several-option choose leaves exactly its two options checked (the
 *       saved draft's box unchecked), and then one option leaves only it.
 * And, on the fixture's `?errors=1` variant (Track 122; fixture: modelled from
 * Copart <run id>'s trace, Samsung <run id>'s screencast, and littelfuse.wd1's
 * 2026-11-30 visible text):
 *   (e) a numbers-only box that drops the saved text answer, and a required
 *       list with no saved answer, pause the step before any save, on the
 *       fields themselves with their own labels, never as Workday errors;
 *   (f) with the candidate's fictional answers, a list choice Workday's model
 *       dropped is chosen again by the recovery round and the step saves on
 *       the second Save and Continue;
 *   (g) the same walk fills the CC-305 Self Identify step: the Name from the
 *       profile, the Date with today's date under the attestation setting, and
 *       the one disability box a fictional saved answer picks; it reaches Review;
 *   (h) without the attestation setting, the Date skipped as optional is
 *       refused ("Value required in field"), planned again as required, and
 *       paused on with its own label.
 * And (Track 135; fixture: modelled from Samsung <run id>'s 2026-12-03
 * workday-errors capture and trace, and Danaher <run id>'s trace):
 *   (i) in a submit walk, a revisited CC-305 Date that Workday's model lost
 *       while the boxes still show it is emptied and left, then typed again,
 *       by the recovery round; the step saves on the second Save and Continue
 *       and the walk submits;
 *   (j) a Review step drawn before its footer (the button reads "Next" for a
 *       moment) is submitted once the footer says Submit, with no click before.
 * And (Track 143), on the fixture's `&captured=1` variant (fixture: captured
 * 2026-12-03: the Date container from Member Solutions <run id>'s redacted
 * field-region capture; its 40 ms per-key drawing lag and its commit when
 * focus leaves the box are modelled from <run id>'s and Samsung <run id>'s
 * trace screencasts):
 *   (k) a first-visit fill walk reads the box back until it shows the whole
 *       date before leaving it, so Workday's model holds the date and Self
 *       Identify saves on the first Save and Continue; the walk reaches Review;
 *   (l) a submit walk on a box already showing the date (with no value in
 *       Workday's model) empties it, retypes it, saves once, and submits.
 * And (Track 174), on fixtures/workday-skills.html (fixture: modelled from
 * arkbluecross.wd1 run <run id>'s 2026-12-05 trace screencast and the existing
 * prompt markup; no DOM was captured), Workday's "Type to Add Skills" prompt:
 *   (m) read as a multi-select, a required prompt showing one chip takes a
 *       fictional saved answer's items, each searched and picked ("React"
 *       picks "React (JavaScript Library)", never "React Native"); the shown
 *       chip is never clicked (nothing toggled off), the item the list does
 *       not offer is left out, and the step saves once and reaches Review;
 *   (n) with no saved answer, the required prompt pauses before any save;
 *   (o) when the list offers none of the saved items, it pauses with
 *       WORKDAY_PROMPT_NONE_OFFERED_REASON, adds no chip, and saves nothing;
 *   (p) an optional prompt stays untouched (no search, no chip) and the step
 *       saves.
 * And (Track 204), on the `?errors=1` numbers-only box (fixture: modelled;
 * `&hourly=1` asks "What hourly rate are you seeking?"), with the salary
 * rule's fictional text answers:
 *   (q) "$25/hour" for the hourly question: the box drops the text, the walk
 *       types "25", and the decision record holds "25" with the digits-only
 *       note; no save is clicked (the list still pauses the step);
 *   (r) "$25–$30/hour": the box would keep "2530"; it is emptied and the field
 *       pauses with WORKDAY_TEXT_NOT_KEPT_REASON (no number from a range);
 *   (s) "$25/hour" for "What is your desired compensation?" (no unit): the box
 *       is emptied and the field pauses.
 *
 * Usage: pnpm test:browser:workday-later-pages
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { chromium } from "playwright-core";

import {
  createWorkdayPage,
  matchSelfIdentificationOption,
  planAutofill,
  walkWorkdayApplication,
  WORKDAY_DIGITS_ONLY_NOTE,
  WORKDAY_PROMPT_NONE_OFFERED_REASON,
  WORKDAY_TEXT_NOT_KEPT_REASON,
  type FieldResolution,
  type StandingInputs
} from "@internship-agent/browser";
import type { BrowserField, FillDecision, RecognizedForm, SelfIdentificationAnswers } from "@internship-agent/domain";

const PREFIX = "internship-agent-workday-later-pages-";
const HOST_PATH = "fixturecorp.wd1.myworkdayjobs.com/External/job/US-Remote/Fixture-Intern_R0001/apply/applyManually";
const URL_UNDER_TEST = `https://${HOST_PATH}`;
const RELOCATION_ID = "formField-openToRelocation";
const LOCATIONS_ID = "formField-relocationLocations";
const GROUP_ID = "formField-ethnicityMulti";
const RACES = [
  "American Indian or Alaska Native (United States of America)",
  "Asian (United States of America)",
  "Black or African American (United States of America)",
  "Hispanic or Latino (United States of America)",
  "Native Hawaiian or Other Pacific Islander (United States of America)",
  "Not Specified (United States of America)",
  "Two or More Races (United States of America)",
  "White (United States of America)"
];
/** Fictional saved answers; option tables only, not a candidate. */
const ANSWERS: SelfIdentificationAnswers = { eeo_race_ethnicity: "asian" };
const RELOCATION: FieldResolution = { status: "RESOLVED", key: "willing_to_relocate", scope: "country:US", display: "Yes", value: true };
const PROFILE = { legalFirstName: "Jordan", legalLastName: "Rivera", email: "jordan@example.test" };

type FixtureState = { step: number; saves: number; values: Record<string, string>; checked: string[] };
type ErrorsState = {
  step: number; saves: number; stepSaves: Record<string, number>; sgeClicks: number; model: Record<string, string | string[] | undefined>;
  submits?: number; earlyClicks?: number; dateCommits?: string[];
};
const COMP_ID = "formField-desiredCompensation";
const SGE_ID = "formField-specialGovernmentEmployee";
const DATE_ID = "formField-dateSignedOn";
const DISABILITY_ID = "formField-disabilityStatus";
const NO_DISABILITY = "No, I do not have a disability and have not had one in the past";
/** The salary rule's fictional text answer, which a numbers-only box drops. */
const SALARY: FieldResolution = { status: "RESOLVED", key: "salary_expectation", scope: "global", display: "Open to discussion", value: "Open to discussion" };
/** (Track 204) The salary rule's answer the errors planner gives the compensation box; scenarios (q)–(s) set it and restore SALARY. */
let salary: FieldResolution = SALARY;
const ERRORS_PROFILE = { ...PROFILE, fullName: "Jordan Rivera" };
// (Track 174) Workday's skills prompt fixture, on its own fictional posting.
const SKILLS_HOST_PATH = "fixturecorp.wd1.myworkdayjobs.com/External/job/US-Remote/Fixture-Skills_R0002/apply/applyManually";
const SKILLS_URL = `https://${SKILLS_HOST_PATH}`;
const SKILLS_ID = "formField-skills";
const SKILLS_ANSWER_ID = "00000000-0000-4000-8000-000000000174";
type SkillsState = { step: number; saves: number; skills: string[]; toggledOff: number; searches: number };

async function main(): Promise<void> {
  const temp = mkdtempSync(join(tmpdir(), PREFIX));
  const failures: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) failures.push(message); };
  const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const html = readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", "workday-later-pages.html"), "utf8");
    const skillsHtml = readFileSync(join(process.cwd(), "testing-harness/browser/fixtures", "workday-skills.html"), "utf8");
    const context = await browser.newContext();
    await context.route("**/*", async (route) => {
      const request = route.request();
      let url: URL | null = null;
      try { url = new URL(request.url()); } catch { /* not a URL */ }
      if (url && request.resourceType() === "document" && `${url.hostname}${url.pathname}` === HOST_PATH) {
        await route.fulfill({ status: 200, contentType: "text/html", body: html });
      } else if (url && request.resourceType() === "document" && `${url.hostname}${url.pathname}` === SKILLS_HOST_PATH) {
        await route.fulfill({ status: 200, contentType: "text/html", body: skillsHtml });
      } else {
        await route.abort();
      }
    });
    const tab = await context.newPage();
    await tab.goto(URL_UNDER_TEST);
    const workday = createWorkdayPage(tab);
    const state = () => tab.evaluate(() => (window as unknown as { fixture: FixtureState }).fixture);

    // The candidate's answers to paused questions, by field id (fictional).
    const candidateAnswers = new Map<string, string>();
    const seen = new Map<string, BrowserField>();
    const planStep = async (_step: unknown, form: RecognizedForm) => {
      const resolutions = new Map<string, FieldResolution>();
      for (const field of form.fields) {
        seen.set(field.id, field);
        if (field.id === RELOCATION_ID) {
          resolutions.set(field.id, RELOCATION);
          continue;
        }
        const saved = matchSelfIdentificationOption(field, ANSWERS);
        if (saved) resolutions.set(field.id, { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option });
      }
      const planned = planAutofill(form, { profile: PROFILE, resolutions, packageAnswers: [], variantId: null });
      const decisions = planned.decisions.map((decision) => {
        const answer = candidateAnswers.get(decision.fieldId);
        if (decision.action !== "pause" || !answer) return decision;
        return { ...decision, action: "fill" as const, value: answer, pause: null };
      });
      return { decisions, pauses: planned.pauses.filter((pause) => !candidateAnswers.has(pause.fieldId)), safeguardHalt: planned.safeguardHalt };
    };

    // (a) The first walk: Yes is chosen, the drawn question is read and paused on before any save.
    const first = await walkWorkdayApplication(workday, planStep, { mode: "fill" });
    const open = first.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId);
    check(first.outcome === "paused", `(a) outcome: ${first.outcome} (${first.errors.join(" | ")})`);
    check(JSON.stringify(open) === JSON.stringify([`Application Questions::${LOCATIONS_ID}`]), `(a) open pauses: ${open.join(" | ")}`);
    check(!first.pauses.some((pause) => pause.fieldId.includes("workday-error")), "(a) a Workday-error pause was recorded");
    check(Boolean(first.fieldLabels[`Application Questions::${LOCATIONS_ID}`]), "(a) the drawn question's label was not recorded");
    const afterFirst = await state();
    check(afterFirst.saves === 0, `(a) Save and Continue clicked ${afterFirst.saves} time(s)`);
    check(await tab.isChecked("#relocation-yes", { timeout: 1_000 }).catch(() => false), "(a) Yes is not checked (or the step was saved past)");
    check((await tab.inputValue("#relocation-locations", { timeout: 1_000 }).catch(() => "missing")) === "", "(a) the drawn text area is not empty (or missing)");

    // (b) The second walk, with the candidate's fictional answer: it is filled and saved, and the group is chosen.
    candidateAnswers.set(LOCATIONS_ID, "Fixture City");
    const second = await walkWorkdayApplication(workday, planStep, { mode: "fill" });
    check(second.outcome === "review", `(b) outcome: ${second.outcome} (${second.errors.join(" | ")} ${second.pauses.filter((pause) => pause.status === "open").map((pause) => pause.label).join(" | ")})`);
    const afterSecond = await state();
    check(afterSecond.values[LOCATIONS_ID] === "Fixture City", "(b) the drawn question was not saved with the answer");
    check(afterSecond.values[RELOCATION_ID] === "Yes", "(b) the relocation answer was not saved");
    const group = seen.get(GROUP_ID);
    check(group?.kind === "checkbox", `(b) the group's kind: ${group?.kind}`);
    check(JSON.stringify(group?.options) === JSON.stringify(RACES), `(b) the group's options: ${group?.options?.length ?? 0}`);
    check(JSON.stringify(afterSecond.checked) === JSON.stringify(["Asian (United States of America)"]), `(b) checked boxes: ${afterSecond.checked.length}, first: ${afterSecond.checked[0] === RACES[0]}`);
    const choice = second.decisions.find((decision) => decision.fieldId === `Voluntary Disclosures::${GROUP_ID}`);
    check(choice?.action === "choose" && choice.value === "Asian (United States of America)", `(b) the group's decision: ${choice?.action}`);

    // (c) The group's checked box (the saved draft's first box when the step was read) is its current value.
    check(group?.currentValue === RACES[0], "(c) the group's checked box was not read as its current value");

    // (d) (Track 111) A walk held on Voluntary Disclosures (the group's decision turned into an open pause), then exact sets.
    {
      const held = await context.newPage();
      await held.goto(URL_UNDER_TEST);
      const heldWorkday = createWorkdayPage(held);
      const planHeld = async (step: unknown, form: RecognizedForm) => {
        const planned = await planStep(step, form);
        const field = form.fields.find((entry) => entry.id === GROUP_ID);
        if (!field) return planned;
        const question = "Fixture hold on the group.";
        return {
          decisions: planned.decisions.map((decision) => (decision.fieldId === GROUP_ID
            ? { fieldId: GROUP_ID, action: "pause" as const, value: null, basis: null, reason: question, pause: { question, key: null, scope: null, safeguard: false } }
            : decision)),
          pauses: [...planned.pauses.filter((pause) => pause.fieldId !== GROUP_ID), {
            fieldId: GROUP_ID, label: field.label, question, suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false,
            upload: false, status: "open" as const, answer: null, draft: null, fieldKind: field.kind, options: field.options
          }],
          safeguardHalt: planned.safeguardHalt
        };
      };
      const walk = await walkWorkdayApplication(heldWorkday, planHeld, { mode: "fill" });
      check(walk.outcome === "paused", `(d) outcome: ${walk.outcome} (${walk.errors.join(" | ")})`);
      const groupField = seen.get(GROUP_ID);
      const checkedNow = () => held.evaluate((id) => Array.from(document.querySelectorAll(`[data-automation-id="${id}"] input[type=checkbox]`))
        .filter((box) => (box as HTMLInputElement).checked)
        .map((box) => document.querySelector(`label[for="${box.id}"]`)?.textContent ?? ""), GROUP_ID);
      check(JSON.stringify(await checkedNow()) === JSON.stringify([RACES[0]]), `(d) the saved draft's box: ${(await checkedNow()).length}`);
      if (groupField && heldWorkday.chooseOptions) {
        const two = [RACES[1]!, RACES[7]!];
        let error: unknown = null;
        await heldWorkday.chooseOptions(groupField, two).catch((thrown: unknown) => { error = thrown; });
        check(error === null && JSON.stringify(await checkedNow()) === JSON.stringify(two), `(d) two options: ${String(error)} ${(await checkedNow()).length}`);
        await heldWorkday.chooseOptions(groupField, [RACES[6]!]).catch((thrown: unknown) => { error = thrown; });
        check(error === null && JSON.stringify(await checkedNow()) === JSON.stringify([RACES[6]]), `(d) one option: ${String(error)} ${(await checkedNow()).length}`);
      } else {
        check(false, "(d) the group was not read or the Workday page cannot choose several options");
      }
      await held.close();
    }

    // (Track 122) The errors variant: a planner stub that applies the candidate's answer to any decision on its field,
    // as workday-run's answer-wins rule does, with the fictional saved answers and standing settings of each scenario.
    const errorAnswers = new Map<string, string>();
    let disability: SelfIdentificationAnswers = {};
    let standing: StandingInputs | undefined;
    const planErrors = async (_step: unknown, form: RecognizedForm) => {
      const resolutions = new Map<string, FieldResolution>();
      for (const field of form.fields) {
        if (field.id === COMP_ID) { resolutions.set(field.id, salary); continue; }
        const saved = matchSelfIdentificationOption(field, disability);
        if (saved) resolutions.set(field.id, { status: "SELF_IDENTIFIED", key: saved.key, option: saved.option });
      }
      const planned = planAutofill(form, { profile: ERRORS_PROFILE, resolutions, packageAnswers: [], variantId: null, ...(standing ? { standing } : {}) });
      const decisions = planned.decisions.map((decision): FillDecision => {
        const answer = errorAnswers.get(decision.fieldId);
        if (answer === undefined) return decision;
        const field = form.fields.find((entry) => entry.id === decision.fieldId);
        const choose = field?.kind === "select" || field?.kind === "radio" || field?.kind === "checkbox";
        return { fieldId: decision.fieldId, action: choose ? "choose" : "fill", value: answer, basis: null, reason: "The candidate's answer.", pause: null };
      });
      return { decisions, pauses: planned.pauses.filter((pause) => !errorAnswers.has(pause.fieldId)), safeguardHalt: planned.safeguardHalt };
    };
    const openIds = (walk: { pauses: Array<{ status: string; fieldId: string }> }) => walk.pauses.filter((pause) => pause.status === "open").map((pause) => pause.fieldId);
    {
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1`);
      const errorsWorkday = createWorkdayPage(tab);
      const errorsState = () => tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);

      // (e) No candidate answers: the dropped text and the unknown list pause the step before any save.
      const walkE = await walkWorkdayApplication(errorsWorkday, planErrors, { mode: "fill" });
      const openE = openIds(walkE);
      check(walkE.outcome === "paused", `(e) outcome: ${walkE.outcome} (${walkE.errors.join(" | ")})`);
      check(JSON.stringify([...openE].sort()) === JSON.stringify([`Application Questions::${COMP_ID}`, `Application Questions::${SGE_ID}`].sort()), `(e) open pauses: ${openE.join(" | ")}`);
      const comp = walkE.pauses.find((pause) => pause.fieldId === `Application Questions::${COMP_ID}`);
      check(comp?.label === "What is your desired compensation?" && comp.question.includes(WORKDAY_TEXT_NOT_KEPT_REASON), `(e) the compensation pause: ${comp?.label} / ${comp?.question}`);
      check(!walkE.pauses.some((pause) => pause.fieldId.includes("workday-error")), "(e) a Workday-error pause was recorded");
      check((await errorsState()).saves === 0, `(e) Save and Continue clicked ${(await errorsState()).saves} time(s)`);

      // (f) + (g) The candidate's fictional answers; the attestation setting and a fictional saved disability answer for Self Identify.
      errorAnswers.set(COMP_ID, "25");
      errorAnswers.set(SGE_ID, "No");
      disability = { eeo_disability_status: "no_disability" };
      standing = { acceptDataConsent: false, signAttestations: true, today: "2026-12-01" };
      const walkF = await walkWorkdayApplication(errorsWorkday, planErrors, { mode: "fill" });
      const afterF = await errorsState();
      check(afterF.stepSaves["Application Questions"] === 2, `(f) Application Questions saved after ${afterF.stepSaves["Application Questions"]} click(s)`);
      check(afterF.model.desiredCompensation === "25" && afterF.model.specialGovernmentEmployee === "No", `(f) the model: ${JSON.stringify([afterF.model.desiredCompensation, afterF.model.specialGovernmentEmployee])}`);
      check(afterF.sgeClicks === 2, `(f) list option clicks: ${afterF.sgeClicks}`);
      check(walkF.outcome === "review", `(g) outcome: ${walkF.outcome} (${walkF.errors.join(" | ")} ${openIds(walkF).join(" | ")})`);
      check(afterF.model.name === "Jordan Rivera", `(g) the Name: ${String(afterF.model.name)}`);
      check(afterF.model.date === "12/01/2026", `(g) the Date: ${String(afterF.model.date)}`);
      check(JSON.stringify(afterF.model.disability) === JSON.stringify([NO_DISABILITY]), `(g) the disability boxes checked: ${JSON.stringify(afterF.model.disability)?.length ?? 0}`);
      check(afterF.stepSaves["Self Identify"] === 1, `(g) Self Identify saved after ${afterF.stepSaves["Self Identify"]} click(s)`);
      const disabilityChoice = walkF.decisions.find((decision) => decision.fieldId === `Self Identify::${DISABILITY_ID}`);
      check(disabilityChoice?.action === "choose" && disabilityChoice.basis?.kind === "fact", `(g) the disability decision: ${disabilityChoice?.action}`);
      await tab.close();
    }
    {
      // (h) No attestation setting: the Date skipped as optional is refused, planned again as required, and paused on.
      errorAnswers.clear();
      disability = { eeo_disability_status: "no_disability" };
      standing = undefined;
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1&start=self`);
      const walkH = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "fill" });
      const afterH = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      const openH = openIds(walkH);
      check(walkH.outcome === "paused", `(h) outcome: ${walkH.outcome} (${walkH.errors.join(" | ")})`);
      check(JSON.stringify(openH) === JSON.stringify([`Self Identify::${DATE_ID}`]), `(h) open pauses: ${openH.join(" | ")}`);
      check(walkH.pauses.find((pause) => pause.fieldId === `Self Identify::${DATE_ID}`)?.label === "Date", "(h) the Date pause does not carry its own label");
      check(walkH.workdayErrors.length > 0, "(h) Workday's errors were not kept on the paused walk");
      check(afterH.stepSaves["Self Identify"] === 1, `(h) Self Identify saved ${afterH.stepSaves["Self Identify"]} time(s)`);
      check(JSON.stringify(afterH.model.disability) === JSON.stringify([NO_DISABILITY]), "(h) the disability box was not checked");
      await tab.close();
    }
    // (Track 135) Submit-mode walks with the attestation setting and a fictional saved disability answer.
    errorAnswers.clear();
    disability = { eeo_disability_status: "no_disability" };
    standing = { acceptDataConsent: false, signAttestations: true, today: "2026-12-01" };
    {
      // (i) A revisited CC-305 step whose Date Workday's model lost: the recovery round empties and leaves the box, then retypes it.
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1&start=self&revisit=1`);
      const walkI = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "submit" }).catch((error: unknown) => error);
      const afterI = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      if (walkI instanceof Error) {
        check(false, `(i) the walk threw: ${walkI.message}`);
      } else {
        const walk = walkI as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(walk.outcome === "submitted", `(i) outcome: ${walk.outcome} (${walk.errors.join(" | ")} ${openIds(walk).join(" | ")})`);
        check(openIds(walk).length === 0, `(i) open pauses: ${openIds(walk).join(" | ")}`);
      }
      check(afterI.stepSaves["Self Identify"] === 2, `(i) Self Identify saved after ${afterI.stepSaves["Self Identify"]} click(s)`);
      check(afterI.model.date === "12/01/2026", `(i) the Date in the model: ${String(afterI.model.date)}`);
      check(afterI.submits === 1, `(i) Submit clicks: ${afterI.submits}`);
      await tab.close();
    }
    {
      // (j) Review drawn before its footer: the submit reads the footer until it says Submit, and clicks only that.
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1&start=self&slowreview=1`);
      const walkJ = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "submit" }).catch((error: unknown) => error);
      const afterJ = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      if (walkJ instanceof Error) {
        check(false, `(j) the walk threw: ${walkJ.message}`);
      } else {
        const walk = walkJ as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(walk.outcome === "submitted", `(j) outcome: ${walk.outcome} (${walk.errors.join(" | ")} ${openIds(walk).join(" | ")})`);
      }
      check(afterJ.submits === 1, `(j) Submit clicks: ${afterJ.submits}`);
      check(afterJ.earlyClicks === 0, `(j) footer clicks before Submit was drawn: ${afterJ.earlyClicks}`);
      check(afterJ.stepSaves["Self Identify"] === 1, `(j) Self Identify saved after ${afterJ.stepSaves["Self Identify"]} click(s)`);
      await tab.close();
    }
    {
      // (k) (Track 143) The captured split date box draws each digit late and commits only when left: a fill walk waits for it.
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1&start=self&captured=1`);
      const walkK = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "fill" }).catch((error: unknown) => error);
      const afterK = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      if (walkK instanceof Error) {
        check(false, `(k) the walk threw: ${walkK.message}`);
      } else {
        const walk = walkK as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(walk.outcome === "review", `(k) outcome: ${walk.outcome} (${walk.errors.join(" | ")} ${openIds(walk).join(" | ")})`);
        check(openIds(walk).length === 0, `(k) open pauses: ${openIds(walk).join(" | ")}`);
      }
      check(afterK.stepSaves["Self Identify"] === 1, `(k) Self Identify saved after ${afterK.stepSaves["Self Identify"]} click(s)`);
      check(afterK.model.date === "12/01/2026", `(k) the Date in the model: ${String(afterK.model.date)}`);
      const commitsK = afterK.dateCommits ?? [];
      check(commitsK.length > 0 && commitsK[commitsK.length - 1] === "12/01/2026", `(k) the date commits: ${JSON.stringify(commitsK)}`);
      await tab.close();
    }
    {
      // (l) (Track 143) A box already showing the date, with none in Workday's model: emptied, retyped, saved once, submitted.
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}?errors=1&start=self&captured=1&prefilled=1`);
      const walkL = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "submit" }).catch((error: unknown) => error);
      const afterL = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      if (walkL instanceof Error) {
        check(false, `(l) the walk threw: ${walkL.message}`);
      } else {
        const walk = walkL as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(walk.outcome === "submitted", `(l) outcome: ${walk.outcome} (${walk.errors.join(" | ")} ${openIds(walk).join(" | ")})`);
        check(openIds(walk).length === 0, `(l) open pauses: ${openIds(walk).join(" | ")}`);
      }
      check(afterL.stepSaves["Self Identify"] === 1, `(l) Self Identify saved after ${afterL.stepSaves["Self Identify"]} click(s)`);
      check(afterL.model.date === "12/01/2026", `(l) the Date in the model: ${String(afterL.model.date)}`);
      check(afterL.submits === 1, `(l) Submit clicks: ${afterL.submits}`);
      await tab.close();
    }
    // (Track 204) The numbers-only box and the salary rule's text answer (fictional amounts): one whole-dollar hourly amount is typed
    // as its digits only when the question asks for an hourly figure; a range, or a question naming no unit, stays held, box empty.
    const salaryWalk = async (query: string, resolution: FieldResolution) => {
      errorAnswers.clear();
      disability = {};
      standing = undefined;
      salary = resolution;
      const tab = await context.newPage();
      await tab.goto(`${URL_UNDER_TEST}${query}`);
      const walk = await walkWorkdayApplication(createWorkdayPage(tab), planErrors, { mode: "fill" });
      const after = await tab.evaluate(() => (window as unknown as { fixture: ErrorsState }).fixture);
      const shown = await tab.inputValue("#desired-compensation", { timeout: 1_000 }).catch(() => "missing");
      await tab.close();
      salary = SALARY;
      return { walk, after, shown };
    };
    const hourlyPay = (text: string): FieldResolution => ({ status: "RESOLVED", key: "salary_expectation", scope: "global", display: text, value: text });
    const compKey = `Application Questions::${COMP_ID}`;
    {
      // (q) "What hourly rate are you seeking?" with "$25/hour": the box drops the text, then takes "25"; the list still pauses the step.
      const { walk, after, shown } = await salaryWalk("?errors=1&hourly=1", hourlyPay("$25/hour"));
      const decision = walk.decisions.find((entry) => entry.fieldId === compKey);
      check(walk.outcome === "paused", `(q) outcome: ${walk.outcome} (${walk.errors.join(" | ")})`);
      check(decision?.action === "fill" && decision.value === "25" && decision.reason.includes(WORKDAY_DIGITS_ONLY_NOTE), `(q) the compensation decision: ${decision?.action} ${decision?.value} / ${decision?.reason}`);
      check(!openIds(walk).includes(compKey), `(q) open pauses: ${openIds(walk).join(" | ")}`);
      check(shown === "25", `(q) the box shows: ${shown}`);
      check(after.saves === 0, `(q) Save and Continue clicked ${after.saves} time(s)`);
    }
    {
      // (r) A range: the box would keep "2530"; it is emptied and the field pauses, never with a number taken from the range.
      const { walk, after, shown } = await salaryWalk("?errors=1&hourly=1", hourlyPay("$25–$30/hour"));
      const pause = walk.pauses.find((entry) => entry.fieldId === compKey && entry.status === "open");
      check(Boolean(pause?.question.includes(WORKDAY_TEXT_NOT_KEPT_REASON)), `(r) the compensation pause: ${pause?.question}`);
      check(shown === "", `(r) the box shows: ${shown}`);
      check(after.saves === 0, `(r) Save and Continue clicked ${after.saves} time(s)`);
    }
    {
      // (s) "What is your desired compensation?" names no unit: "$25/hour" is not typed as digits; the box is emptied and the field pauses.
      const { walk, after, shown } = await salaryWalk("?errors=1", hourlyPay("$25/hour"));
      const pause = walk.pauses.find((entry) => entry.fieldId === compKey && entry.status === "open");
      check(Boolean(pause?.question.includes(WORKDAY_TEXT_NOT_KEPT_REASON)), `(s) the compensation pause: ${pause?.question}`);
      check(shown === "", `(s) the box shows: ${shown}`);
      check(after.saves === 0, `(s) Save and Continue clicked ${after.saves} time(s)`);
    }
    // (Track 174) Workday's skills prompt: a planner stub whose resolutions give the prompt the scenario's fictional saved answer.
    const skillsWalk = async (query: string, saved: string | null) => {
      const tab = await context.newPage();
      await tab.goto(`${SKILLS_URL}${query}`);
      let field: BrowserField | undefined;
      const planSkills = async (_step: unknown, form: RecognizedForm) => {
        const resolutions = new Map<string, FieldResolution>();
        for (const entry of form.fields) {
          if (entry.id !== SKILLS_ID) continue;
          field = entry;
          if (saved !== null) {
            resolutions.set(entry.id, { status: "REMEMBERED_ANSWER", answerId: SKILLS_ANSWER_ID, answer: saved, answerKey: saved.toLowerCase(), answerKind: "option" });
          }
        }
        const planned = planAutofill(form, { profile: PROFILE, resolutions, packageAnswers: [], variantId: null });
        return { decisions: planned.decisions, pauses: planned.pauses, safeguardHalt: planned.safeguardHalt };
      };
      const walk = await walkWorkdayApplication(createWorkdayPage(tab), planSkills, { mode: "fill" }).catch((error: unknown) => error);
      const after = await tab.evaluate(() => (window as unknown as { fixture: SkillsState }).fixture);
      await tab.close();
      return { walk, after, field };
    };
    const skillsDecision = (walk: Awaited<ReturnType<typeof walkWorkdayApplication>>) =>
      walk.decisions.find((decision) => decision.fieldId === `My Experience::${SKILLS_ID}`);
    {
      // (m) A required prompt showing a chip: each saved item is searched and picked, the shown one never clicked, the unoffered one left out.
      const { walk, after, field } = await skillsWalk("?preset=Java", "Python; JavaScript; React; Fortran; Java");
      if (walk instanceof Error) {
        check(false, `(m) the walk threw: ${walk.message}`);
      } else {
        const result = walk as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(result.outcome === "review", `(m) outcome: ${result.outcome} (${result.errors.join(" | ")} ${openIds(result).join(" | ")})`);
        check(openIds(result).length === 0, `(m) open pauses: ${openIds(result).join(" | ")}`);
        const decision = skillsDecision(result);
        check(decision?.action === "choose" && JSON.stringify(decision.values) === JSON.stringify(["Python", "JavaScript", "React", "Fortran", "Java"]) &&
          decision.basis?.kind === "question_answer", `(m) the skills decision: ${decision?.action} ${decision?.values?.length ?? 0} ${decision?.basis?.kind}`);
      }
      check(field?.multiple === true, `(m) the prompt was read with multiple: ${String(field?.multiple)}`);
      const expected = ["Java", "Python", "JavaScript", "React (JavaScript Library)"];
      check(after.skills.length === expected.length && expected.every((item) => after.skills.includes(item)), `(m) chips saved: ${JSON.stringify(after.skills)}`);
      check(after.toggledOff === 0, `(m) chips toggled off: ${after.toggledOff}`);
      check(after.saves === 1, `(m) Save and Continue clicked ${after.saves} time(s)`);
    }
    {
      // (n) A required prompt with no saved answer pauses on the field before any save.
      const { walk, after } = await skillsWalk("", null);
      if (walk instanceof Error) {
        check(false, `(n) the walk threw: ${walk.message}`);
      } else {
        const result = walk as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(result.outcome === "paused", `(n) outcome: ${result.outcome} (${result.errors.join(" | ")})`);
        check(JSON.stringify(openIds(result)) === JSON.stringify([`My Experience::${SKILLS_ID}`]), `(n) open pauses: ${openIds(result).join(" | ")}`);
      }
      check(after.saves === 0, `(n) Save and Continue clicked ${after.saves} time(s)`);
    }
    {
      // (o) A required prompt whose saved items the list never offers pauses with the fixed reason; no chip is added.
      const { walk, after } = await skillsWalk("", "Fortran; COBOL");
      if (walk instanceof Error) {
        check(false, `(o) the walk threw: ${walk.message}`);
      } else {
        const result = walk as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(result.outcome === "paused", `(o) outcome: ${result.outcome} (${result.errors.join(" | ")})`);
        const pause = result.pauses.find((entry) => entry.status === "open" && entry.fieldId === `My Experience::${SKILLS_ID}`);
        check(pause?.question.includes(WORKDAY_PROMPT_NONE_OFFERED_REASON) === true, `(o) the skills pause: ${pause?.question}`);
      }
      check(after.saves === 0, `(o) Save and Continue clicked ${after.saves} time(s)`);
      check(after.skills.length === 0, `(o) chips saved: ${after.skills.length}`);
    }
    {
      // (p) An optional prompt stays untouched: no search, no chip, and the step saves.
      const { walk, after } = await skillsWalk("?optional=1", "Python; Java");
      if (walk instanceof Error) {
        check(false, `(p) the walk threw: ${walk.message}`);
      } else {
        const result = walk as Awaited<ReturnType<typeof walkWorkdayApplication>>;
        check(result.outcome === "review", `(p) outcome: ${result.outcome} (${result.errors.join(" | ")} ${openIds(result).join(" | ")})`);
        check(skillsDecision(result)?.action === "skip", `(p) the skills decision: ${skillsDecision(result)?.action}`);
      }
      check(after.searches === 0, `(p) searches: ${after.searches}`);
      check(after.skills.length === 0, `(p) chips saved: ${after.skills.length}`);
    }
    await context.close();
  } finally {
    await browser.close();
    if (basename(temp).startsWith(PREFIX)) rmSync(temp, { recursive: true, force: true });
  }
  if (failures.length) {
    console.error(`WORKDAY_LATER_PAGES_REPORT {"status":"failed","failures":${JSON.stringify(failures)}}`);
    process.exit(1);
  }
  console.log(`WORKDAY_LATER_PAGES_REPORT {"status":"passed","scenarios":19}`);
}

main().catch((error) => {
  console.error(`WORKDAY_LATER_PAGES_REPORT {"status":"failed","failures":${JSON.stringify([error instanceof Error ? error.message : String(error)])}}`);
  process.exit(1);
});
