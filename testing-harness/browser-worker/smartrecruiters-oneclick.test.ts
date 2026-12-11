/**
 * Track 210: SmartRecruiters' one-click application, walked page by page
 * (packages/browser/src/ats/smartrecruiters-oneclick.ts). Pure contracts (the
 * one-click address test, the footer button words) and
 * walkSmartRecruitersOneClick against an in-memory one-click page; every
 * company and value is fictional, and nothing touches a browser or a
 * database. The pages are modelled, not captured (fixture: modelled; sources
 * in smartrecruiters-oneclick-controls.ts's header).
 */
import { describe, expect, it } from "vitest";

import type { BrowserField, FillDecision, PauseRecord, RecognizedForm } from "@internship-agent/domain";
import {
  classifySmartRecruitersButtonText,
  hasSmartRecruitersOneClick,
  isSmartRecruitersOneClickUrl,
  walkSmartRecruitersOneClick,
  type InvalidField,
  type RawControl,
  type SmartRecruitersOneClickPage,
  type SmartRecruitersStepButtons,
  type SteppedPage,
  type SteppedStepPlan
} from "@internship-agent/browser";

const ONE_CLICK = "https://jobs.smartrecruiters.com/oneclick-ui/company/FixtureCo/publication/00000000-0000-4000-8000-000000000001?dcr_ci=FixtureCo";
const NEXT: SmartRecruitersStepButtons = { next: "Next", submit: null };
const LAST: SmartRecruitersStepButtons = { next: null, submit: "Submit" };

describe("isSmartRecruitersOneClickUrl", () => {
  it("reads only SmartRecruiters' one-click application over https", () => {
    expect(isSmartRecruitersOneClickUrl(ONE_CLICK)).toBe(true);
    expect(isSmartRecruitersOneClickUrl(ONE_CLICK.replace("https:", "http:"))).toBe(false);
    expect(isSmartRecruitersOneClickUrl("https://jobs.smartrecruiters.com/FixtureCo/123-intern")).toBe(false);
    expect(isSmartRecruitersOneClickUrl("https://careers.smartrecruiters.com/oneclick-ui/company/FixtureCo/publication/x")).toBe(false);
    expect(isSmartRecruitersOneClickUrl("https://jobs.smartrecruiters.com.evil.example/oneclick-ui/x")).toBe(false);
    expect(isSmartRecruitersOneClickUrl("not a url")).toBe(false);
    expect(isSmartRecruitersOneClickUrl("")).toBe(false);
  });
});

describe("classifySmartRecruitersButtonText", () => {
  it("reads the footer's Next and Submit, and ignores every other control", () => {
    for (const text of ["Next", "Continue", "  next  "]) expect(classifySmartRecruitersButtonText(text)).toBe("next");
    for (const text of ["Submit", "Submit application", "Submit my application"]) expect(classifySmartRecruitersButtonText(text)).toBe("submit");
    for (const text of ["Back", "Apply With Indeed", "Add", "Cancel", ""]) expect(classifySmartRecruitersButtonText(text)).toBe("ignored");
  });
});

type FakePage = {
  controls: RawControl[];
  buttons: SmartRecruitersStepButtons;
  body?: string;
  /** Next marks these fields invalid and stays on the page. */
  invalidOnNext?: InvalidField[];
  /** Next does nothing. */
  stuck?: boolean;
};

/** An in-memory one-click application: Next moves an internal page counter in place (same address); nothing touches a browser. */
function oneClickPage(pages: FakePage[]) {
  const state = {
    index: 0, nextClicks: [] as number[], submitClicks: 0, stepNextClicks: 0, stepButtonReads: 0, invalid: [] as InvalidField[], filled: new Map<string, string>()
  };
  const current = () => pages[Math.min(state.index, pages.length - 1)]!;
  const page: SmartRecruitersOneClickPage = {
    url: () => ONE_CLICK,
    title: async () => "FixtureCo - Apply",
    collectControls: async () => current().controls,
    bodyText: async () => current().body ?? "Personal information",
    fillField: async (field: BrowserField, value: string) => { state.filled.set(`${state.index + 1}:${field.id}`, value); },
    chooseOption: async (field: BrowserField, option: string) => { state.filled.set(`${state.index + 1}:${field.id}`, option); },
    setChecked: async (field: BrowserField, checked: boolean) => { state.filled.set(`${state.index + 1}:${field.id}`, String(checked)); },
    uploadFile: async () => {},
    clickSubmit: async () => { state.submitClicks += 1; },
    screenshot: async () => {},
    close: async () => {},
    invalidFields: async () => state.invalid,
    stepButtons: async () => {
      state.stepButtonReads += 1;
      return { submit: false, next: "Next" };
    },
    clickStepNext: async () => {
      state.stepNextClicks += 1;
      return true;
    },
    smartRecruitersOneClick: {
      enter: () => undefined,
      buttons: async () => current().buttons,
      clickNext: async (text: string) => {
        state.nextClicks.push(state.index + 1);
        const shown = current();
        if (text !== shown.buttons.next) return false;
        if (shown.invalidOnNext) {
          state.invalid = shown.invalidOnNext;
          return true;
        }
        if (shown.stuck) return true;
        state.index += 1;
        return true;
      },
      waitForFields: async () => true
    }
  };
  return { page, state };
}

const text = (ref: string, label: string): RawControl => ({ tag: "input", type: "text", ref, label, required: true });

/** Fills every field with a fictional value, except a field labelled "Unknown question", which pauses. */
function fillAll(seenForms: Array<{ step: number; form: RecognizedForm }> = []) {
  return async (step: number, form: RecognizedForm): Promise<SteppedStepPlan> => {
    seenForms.push({ step, form });
    const decisions: FillDecision[] = [];
    const pauses: PauseRecord[] = [];
    for (const field of form.fields) {
      if (field.label === "Unknown question") {
        const question = `Please answer "${field.label}".`;
        decisions.push({ fieldId: field.id, action: "pause", value: null, basis: null, reason: question, pause: { question, key: null, scope: null, safeguard: false } });
        pauses.push({
          fieldId: field.id, label: field.label, question, suggestedKey: null, suggestedScope: null,
          safeguard: false, sensitive: false, upload: false, status: "open", answer: null, draft: null
        });
      } else {
        decisions.push({ fieldId: field.id, action: "fill", value: `fixture ${field.id}`, basis: null, reason: "Fixture value.", pause: null });
      }
    }
    return { decisions, pauses, safeguardHalt: false };
  };
}

const QUICK = { settle: { timeoutMs: 400, pollMs: 20 } };

describe("walkSmartRecruitersOneClick", () => {
  it("walks personal information and screening with one Next and never a submit or a generic step click", async () => {
    const { page, state } = oneClickPage([
      { controls: [text("sr-first-name-input", "First name"), text("sr-email-input", "Email")], buttons: NEXT },
      { controls: [text("sr-screening-team", "Which team interests you?")], buttons: LAST, body: "Screening questions" }
    ]);
    expect(hasSmartRecruitersOneClick(page)).toBe(true);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("last-page");
    expect(walk.steps).toEqual([1, 2]);
    expect(walk.decisions.map((decision) => decision.fieldId)).toEqual(["step-1::sr-first-name-input", "step-1::sr-email-input", "step-2::sr-screening-team"]);
    expect(state.nextClicks).toEqual([1]);
    expect(state.submitClicks).toBe(0);
    expect(state.stepNextClicks).toBe(0);
    expect(state.stepButtonReads).toBe(0);
    expect(state.filled.get("2:sr-screening-team")).toBe("fixture sr-screening-team");
  });

  it("ends on a first page that shows Submit with no Next click", async () => {
    const { page, state } = oneClickPage([{ controls: [text("sr-first-name-input", "First name")], buttons: LAST }]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("last-page");
    expect(state.nextClicks).toEqual([]);
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page that shows both Next and Submit", async () => {
    const { page, state } = oneClickPage([{ controls: [text("sr-first-name-input", "First name")], buttons: { next: "Next", submit: "Submit" } }]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe('page 1 shows both "Next" and "Submit"');
    expect(state.nextClicks).toEqual([]);
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page that shows neither Next nor Submit", async () => {
    const { page, state } = oneClickPage([{ controls: [text("sr-first-name-input", "First name")], buttons: { next: null, submit: null } }]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe(`page 1 shows neither a "Next" nor a "Submit" control of SmartRecruiters' application`);
    expect(state.submitClicks).toBe(0);
  });

  it("pauses on an open question without clicking Next on that page", async () => {
    const { page, state } = oneClickPage([
      { controls: [text("sr-first-name-input", "First name"), text("sr-q", "Unknown question")], buttons: NEXT },
      { controls: [], buttons: LAST }
    ]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("paused");
    expect(walk.pauses.map((pause) => pause.fieldId)).toEqual(["step-1::sr-q"]);
    expect(state.nextClicks).toEqual([]);
    expect(state.filled.get("1:sr-first-name-input")).toBe("fixture sr-first-name-input");
  });

  it("pauses on a field SmartRecruiters marks invalid after Next, with the site's error", async () => {
    const { page, state } = oneClickPage([
      { controls: [text("sr-phone", "Phone number")], buttons: NEXT, invalidOnNext: [{ ref: "sr-phone", label: "Phone number", error: "Enter a valid phone number." }] },
      { controls: [], buttons: LAST }
    ]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), { settle: { timeoutMs: 1_500, pollMs: 20 } });
    expect(walk.outcome).toBe("paused");
    const pause = walk.pauses.find((entry) => entry.fieldId === "step-1::sr-phone");
    expect(pause?.status).toBe("open");
    expect(pause?.question).toContain("Enter a valid phone number.");
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page that does not move on after Next", async () => {
    const { page } = oneClickPage([{ controls: [text("sr-first-name-input", "First name")], buttons: NEXT, stuck: true }]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe('page 1 did not move on after "Next" and showed no field error');
  });

  it("holds a page that asks for a password with nothing filled", async () => {
    const { page, state } = oneClickPage([{ controls: [{ tag: "input", type: "password", ref: "sr-pw", label: "Password", required: true }], buttons: NEXT }]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain("password");
    expect(state.filled.size).toBe(0);
  });

  it("holds an application with more pages than the limit", async () => {
    const { page } = oneClickPage([
      { controls: [text("sr-a", "A")], buttons: NEXT },
      { controls: [text("sr-b", "B")], buttons: NEXT },
      { controls: [text("sr-c", "C")], buttons: NEXT }
    ]);
    const walk = await walkSmartRecruitersOneClick(page, fillAll(), { ...QUICK, maxPages: 2 });
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe("the application had more than 2 pages");
  });

  it("is not offered on a plain several-page page", () => {
    const { page } = oneClickPage([]);
    const plain: Partial<typeof page> = { ...page };
    delete plain.smartRecruitersOneClick;
    expect(hasSmartRecruitersOneClick(plain as SteppedPage)).toBe(false);
  });
});
