/**
 * Track 115: iCIMS's application behind the account step, walked page by
 * page (packages/browser/src/ats/icims-application.ts). Pure contracts (the
 * button rule, the already-applied notice) and walkIcimsApplication against an
 * in-memory iCIMS page; every host and value is fictional, and nothing
 * touches a browser or a database. The pages are modelled, not captured
 * (fixture: modelled; sources in the module's header).
 */
import { describe, expect, it } from "vitest";

import type { BrowserField, FillDecision, PauseRecord, RecognizedForm } from "@internship-agent/domain";
import {
  classifyIcimsButtonText,
  hasIcimsApplication,
  ICIMS_ALREADY_APPLIED,
  walkIcimsApplication,
  type IcimsApplicationPage,
  type IcimsStepButtons,
  type InvalidField,
  type RawControl,
  type SteppedPage,
  type SteppedStepPlan
} from "@internship-agent/browser";

const HOST = "https://careers-fixture.icims.com";
const NEXT: IcimsStepButtons = { next: "Next", submit: null, otherSubmit: null };
const LAST: IcimsStepButtons = { next: null, submit: "Submit", otherSubmit: null };

describe("classifyIcimsButtonText", () => {
  it("reads iCIMS's forward controls, its final submit, other submit words, and everything else", () => {
    for (const text of ["Next", "Continue", "Save & Continue", "Save and Continue", "Next Step", "Proceed", "Update Profile", "  next  "]) {
      expect(classifyIcimsButtonText(text)).toBe("next");
    }
    for (const text of ["Submit", "Submit Application", "submit my application"]) expect(classifyIcimsButtonText(text)).toBe("submit");
    for (const text of ["Submit Profile", "Submit and Finish Later"]) expect(classifyIcimsButtonText(text)).toBe("other-submit");
    for (const text of ["Finish Later", "Save as Draft", "Withdraw", "Back", "Previous", "Cancel", "My Computer", "Google Drive", "Dropbox", "OneDrive", ""]) {
      expect(classifyIcimsButtonText(text)).toBe("ignored");
    }
  });

  it("reads iCIMS's already-applied notice", () => {
    expect(ICIMS_ALREADY_APPLIED.test("You have already applied for this position.")).toBe(true);
    expect(ICIMS_ALREADY_APPLIED.test("You've already submitted an application.")).toBe(true);
    expect(ICIMS_ALREADY_APPLIED.test("Candidates who already applied to this job may update their profile.")).toBe(true);
    expect(ICIMS_ALREADY_APPLIED.test("Apply for this position")).toBe(false);
  });
});

type FakePage = {
  controls: RawControl[];
  buttons: IcimsStepButtons;
  body?: string;
  nested?: string[];
  /** Next marks these fields invalid and stays on the page. */
  invalidOnNext?: InvalidField[];
  /** Next does nothing. */
  stuck?: boolean;
};

/** An in-memory iCIMS application in its content frame: Next moves an internal page counter; nothing touches a browser. */
function icimsPage(pages: FakePage[]) {
  const state = {
    index: 0, nextClicks: [] as number[], submitClicks: 0, stepNextClicks: 0, stepButtonReads: 0, invalid: [] as InvalidField[], filled: new Map<string, string>()
  };
  const current = () => pages[Math.min(state.index, pages.length - 1)]!;
  const page: IcimsApplicationPage = {
    url: () => `${HOST}/jobs/9001/intern/login`,
    title: async () => "Fixture Robotics Careers",
    collectControls: async () => current().controls,
    bodyText: async () => current().body ?? "Candidate Profile",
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
    icimsApplication: {
      enter: async () => "frame",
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
      documentUrl: () => `${HOST}/jobs/9001/intern/candidate?in_iframe=1&page=${state.index + 1}`,
      nestedForms: async () => current().nested ?? []
    }
  };
  return { page, state };
}

const text = (id: string, label: string): RawControl => ({ tag: "input", type: "text", id, label, required: true });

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

describe("walkIcimsApplication", () => {
  it("walks profile, questions, and the submit page with one Next per page and never a submit or a generic step click", async () => {
    const { page, state } = icimsPage([
      { controls: [text("PersonProfileFields.FirstName", "First Name"), text("PersonProfileFields.Email", "Email")], buttons: NEXT, body: "Candidate Profile" },
      { controls: [text("q_authorized", "Are you authorized to work in the United States?")], buttons: NEXT, body: "Questions" },
      { controls: [text("signature", "Electronic Signature")], buttons: LAST, body: "Review and Submit" }
    ]);
    expect(hasIcimsApplication(page)).toBe(true);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("last-page");
    expect(walk.steps).toEqual([1, 2, 3]);
    expect(walk.decisions.map((decision) => decision.fieldId)).toEqual([
      "step-1::PersonProfileFields.FirstName", "step-1::PersonProfileFields.Email", "step-2::q_authorized", "step-3::signature"
    ]);
    expect(walk.last?.step).toBe(3);
    expect(state.nextClicks).toEqual([1, 2]);
    expect(state.submitClicks).toBe(0);
    expect(state.stepNextClicks).toBe(0);
    expect(state.stepButtonReads).toBe(0);
    expect(state.filled.get("3:signature")).toBe("fixture signature");
  });

  it("pauses on an open question without clicking Next on that page", async () => {
    const { page, state } = icimsPage([
      { controls: [text("first", "First Name")], buttons: NEXT },
      { controls: [text("team", "Unknown question"), text("city", "City")], buttons: NEXT },
      { controls: [], buttons: LAST }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("paused");
    expect(walk.pauses.map((pause) => pause.fieldId)).toEqual(["step-2::team"]);
    expect(state.nextClicks).toEqual([1]);
    expect(state.filled.get("2:city")).toBe("fixture city");
  });

  it("holds a page that shows both Next and Submit", async () => {
    const { page, state } = icimsPage([{ controls: [text("first", "First Name")], buttons: { next: "Next", submit: "Submit", otherSubmit: null } }]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe('page 1 shows both "Next" and "Submit"');
    expect(state.nextClicks).toEqual([]);
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page whose only submit is another submit control, such as Submit Profile", async () => {
    const { page, state } = icimsPage([{ controls: [text("first", "First Name")], buttons: { next: null, submit: null, otherSubmit: "Submit Profile" } }]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain('"Submit Profile", which the agent does not click');
    expect(state.nextClicks).toEqual([]);
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page that shows the final Submit beside another submit control, such as Submit Profile (round 2)", async () => {
    const { page, state } = icimsPage([
      { controls: [text("first", "First Name")], buttons: NEXT },
      { controls: [text("signature", "Electronic Signature")], buttons: { next: null, submit: "Submit Application", otherSubmit: "Submit Profile" } }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe('page 2: iCIMS shows both "Submit Application" and "Submit Profile"; the agent does not choose between submit controls');
    expect(walk.steps).toEqual([1, 2]);
    expect(state.nextClicks).toEqual([1]);
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page with a form in a nested frame before anything is filled there", async () => {
    const { page, state } = icimsPage([
      { controls: [text("first", "First Name")], buttons: NEXT },
      { controls: [text("veteran", "Veteran Status")], buttons: NEXT, nested: ["forms-fixture.icims.com"] }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain("nested frame from forms-fixture.icims.com");
    expect(walk.steps).toEqual([1]);
    expect([...state.filled.keys()]).toEqual(["1:first"]);
    expect(state.nextClicks).toEqual([1]);
  });

  it("holds iCIMS's already-applied notice with nothing filled or clicked", async () => {
    const { page, state } = icimsPage([{ controls: [text("first", "First Name")], buttons: NEXT, body: "You have already applied for this position." }]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain("already submitted");
    expect(walk.hold).not.toContain("position");
    expect(state.filled.size).toBe(0);
    expect(state.nextClicks).toEqual([]);
  });

  it("holds what looks like a confirmation after Next", async () => {
    const { page } = icimsPage([
      { controls: [text("first", "First Name")], buttons: NEXT },
      { controls: [], buttons: { next: null, submit: null, otherSubmit: null }, body: "Thank you for applying! Your application has been submitted successfully." }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain('after "Next" on page 1 iCIMS showed what looks like a confirmation');
  });

  it("holds a page that does not move on after Next", async () => {
    const { page } = icimsPage([{ controls: [text("first", "First Name")], buttons: NEXT, stuck: true }]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe('page 1 did not move on after "Next" and showed no field error');
  });

  it("pauses on a field iCIMS marks invalid after Next, with iCIMS's error", async () => {
    const { page, state } = icimsPage([
      { controls: [text("phone", "Phone")], buttons: NEXT, invalidOnNext: [{ ref: "phone", label: "Phone", error: "This field is required." }] },
      { controls: [], buttons: LAST }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), { settle: { timeoutMs: 1_500, pollMs: 20 } });
    expect(walk.outcome).toBe("paused");
    const pause = walk.pauses.find((entry) => entry.fieldId === "step-1::phone");
    expect(pause?.status).toBe("open");
    expect(pause?.question).toContain("This field is required.");
    expect(state.submitClicks).toBe(0);
  });

  it("holds a page that asks for a password", async () => {
    const { page, state } = icimsPage([{ controls: [{ tag: "input", type: "password", id: "pw", label: "Password", required: true }], buttons: NEXT }]);
    const walk = await walkIcimsApplication(page, fillAll(), QUICK);
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toContain("password");
    expect(state.filled.size).toBe(0);
  });

  it("holds an application with more pages than the limit", async () => {
    const { page } = icimsPage([
      { controls: [text("a", "A")], buttons: NEXT },
      { controls: [text("b", "B")], buttons: NEXT },
      { controls: [text("c", "C")], buttons: NEXT }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(), { ...QUICK, maxPages: 2 });
    expect(walk.outcome).toBe("held");
    expect(walk.hold).toBe("the application had more than 2 pages");
  });

  it("never plans a field filled on an earlier page again", async () => {
    const forms: Array<{ step: number; form: RecognizedForm }> = [];
    const { page } = icimsPage([
      { controls: [text("email", "Email")], buttons: NEXT },
      { controls: [text("email", "Email"), text("city", "City")], buttons: LAST }
    ]);
    const walk = await walkIcimsApplication(page, fillAll(forms), QUICK);
    expect(walk.outcome).toBe("last-page");
    expect(forms[1]!.form.fields.map((field) => field.id)).toEqual(["city"]);
  });

  it("is not offered on a plain several-page page", () => {
    const { page } = icimsPage([]);
    const plain: Partial<typeof page> = { ...page };
    delete plain.icimsApplication;
    expect(hasIcimsApplication(plain as SteppedPage)).toBe(false);
  });
});
