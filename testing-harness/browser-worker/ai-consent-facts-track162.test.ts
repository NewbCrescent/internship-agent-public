import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { fillDecisionSchema } from "@internship-agent/domain";
import { CONSENT_QUESTION, planAutofill, type FieldResolution, type StandingInputs } from "@internship-agent/browser";

/**
 * (Track 162, the candidate's decision 2026-12-05: "I do consent to AI screening and AI interview recording.") The planner
 * answers a consent only about AI screening or only about interview recording from the saved explicit fact, logs the exact
 * text in the decision basis, and holds everything else. Held runs' wordings with fictional companies; values are booleans.
 */
const BOTH: StandingInputs = { acceptDataConsent: true, signAttestations: true, today: "2026-12-05" };

const KLA = "As part of the recruiting process, Fixture Corporation may use artificial intelligence to match your candidate information to the requirements of the role you have applied for. All selection decisions will always be made by a member of the hiring team. As a candidate, you can choose to opt out of the use of artificial intelligence, and this will not negatively impact your application.";
const NOTETAKER = "As part of our interview process, we may use AI notetakers to transcribe conversations for accuracy and efficiency. Please see our candidate privacy policy for more information on how we process your data. Your decision to opt in or out of this tooling will not impact your candidacy.";
const AI_BOX = "I consent to Fixture Corporation using artificial intelligence to process my application information to assess how it matches the role requirements.";
const RECORDING_BOX = "Interview recording: I consent to my interview being recorded and transcribed by an AI notetaker.";
const KLA_OPTIONS = ["Select One", "Yes, I opt-in", "No, I opt-out"];

const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://fixture.wd1.myworkdayjobs.com/careers/job/7000001/apply", title: "Apply", fields });
/** A question as recognition records it: a label of at most 300 characters ("…" when clipped) and, for a longer one, its whole text. */
const asRead = (text: string): Pick<BrowserField, "label" | "fullLabel"> =>
  text.length < 300 ? { label: text } : { label: `${text.slice(0, 299)}…`, fullLabel: text };
const list = (id: string, text: string, options: string[], extra: Partial<BrowserField> = {}): BrowserField =>
  ({ id, ...asRead(text), kind: "select", required: true, options, ...extra });
const box = (id: string, label: string, required = true): BrowserField => ({ id, label, kind: "checkbox", required });
const resolved = (key: string, value: boolean | string): FieldResolution => ({ status: "RESOLVED", key, scope: "global", display: typeof value === "boolean" ? (value ? "Yes" : "No") : value, value });

function decide(field: BrowserField, resolution?: FieldResolution, standing: StandingInputs = BOTH) {
  const result = planAutofill(form(field), {
    profile: {},
    resolutions: new Map(resolution ? [[field.id, resolution]] : []),
    packageAnswers: [],
    variantId: null,
    standing
  });
  const decision = result.decisions[0]!;
  expect(fillDecisionSchema.safeParse(decision).success).toBe(true);
  return { decision, pauses: result.pauses };
}

describe("(Track 162) a saved AI consent answers a clean AI consent question", () => {
  it("chooses the consent option of a list for a saved Yes, and the decline option for a saved No, with the exact text", () => {
    expect(decide(list("kla", KLA, KLA_OPTIONS), resolved("ai_screening_consent", true)).decision).toEqual({
      fieldId: "kla", action: "choose", value: "Yes, I opt-in",
      basis: { kind: "fact", key: "ai_screening_consent", scope: "global", statement: KLA },
      reason: "Consented under your saved AI screening answer (your decision, 2026-12-05).", pause: null
    });
    expect(decide(list("kla", KLA, KLA_OPTIONS), resolved("ai_screening_consent", false)).decision).toMatchObject({ action: "choose", value: "No, I opt-out" });
  });

  it("chooses Opt-In and a single Yes", () => {
    expect(decide(list("opt", KLA, ["Select One", "Opt-In", "Opt-Out"]), resolved("ai_screening_consent", true)).decision)
      .toMatchObject({ action: "choose", value: "Opt-In" });
    const single = "I understand that Fixture Exchange may use AI tools to assist in the application and interview process.";
    expect(decide(list("single", single, ["Yes"]), resolved("ai_screening_consent", true)).decision)
      .toMatchObject({ action: "choose", value: "Yes", basis: { statement: single } });
  });

  it("answers an interview-recording radio set", () => {
    const radio: BrowserField = { id: "notes", ...asRead(NOTETAKER), kind: "radio", required: true, options: ["Yes, I consent", "No, I do not consent"] };
    expect(decide(radio, resolved("ai_interview_recording_consent", true)).decision)
      .toMatchObject({ action: "choose", value: "Yes, I consent", basis: { key: "ai_interview_recording_consent", statement: NOTETAKER } });
  });

  it("checks a consent box the consent-checkbox rule used to pause, leaves an optional one unchecked for a No, and pauses a required No", () => {
    expect(decide(box("ai-box", AI_BOX)).decision.pause?.question).toBe(CONSENT_QUESTION);
    expect(decide(box("ai-box", AI_BOX), resolved("ai_screening_consent", true)).decision).toMatchObject({
      action: "check", value: "true", basis: { kind: "fact", key: "ai_screening_consent", statement: AI_BOX }
    });
    expect(decide(box("ai-box", AI_BOX, false), resolved("ai_screening_consent", false)).decision).toMatchObject({ action: "skip", value: null });
    expect(decide(box("ai-box", AI_BOX), resolved("ai_screening_consent", false)).decision).toMatchObject({ action: "pause", pause: { heldByRule: true } });
    expect(decide(box("rec-box", RECORDING_BOX), resolved("ai_interview_recording_consent", true)).decision).toMatchObject({
      action: "check", value: "true", basis: { key: "ai_interview_recording_consent", statement: RECORDING_BOX }
    });
  });

  it("chooses the one never-held option of a clearance-status list for a saved No", () => {
    const status = list("clearance", "What is your current or most recent security clearance status?", ["PUBLIC TRUST", "SECRET", "TS", "TS/SCI", "TS/SCI W/ CI POLY",
      "TS/SCI W/ FULL SCOPE POLY", "Previously held Secret", "Previously held TS", "Previously held Public Trust", "Never held a clearance"]);
    expect(decide(status, resolved("security_clearance_ever_held", false)).decision).toMatchObject({ action: "choose", value: "Never held a clearance" });
  });
});

describe("(Track 162) what a saved AI consent never answers", () => {
  it("pauses a cut-off question and an option naming biometric processing", () => {
    const clipped: BrowserField = { id: "kla", label: `${KLA.slice(0, 299)}…`, kind: "select", required: true, options: KLA_OPTIONS };
    expect(decide(clipped, resolved("ai_screening_consent", true)).decision).toMatchObject({ action: "pause", pause: { heldByRule: true } });
    expect(decide(list("bio", KLA, ["Select One", "Yes, I consent to AI review and biometric processing", "No"]), resolved("ai_screening_consent", true)).decision)
      .toMatchObject({ action: "pause" });
  });

  it("never accepts an AI consent from the standing settings alone", () => {
    expect(decide(list("kla", KLA, KLA_OPTIONS)).decision.action).toBe("pause");
    expect(decide(list("kla", KLA, KLA_OPTIONS), { status: "NEEDS_INPUT", key: "ai_screening_consent", scope: "global" }).decision.action).toBe("pause");
  });

  it("pauses when the saved consent is for the other topic", () => {
    const radio: BrowserField = { id: "notes", ...asRead(NOTETAKER), kind: "radio", required: true, options: ["Yes, I consent", "No, I do not consent"] };
    expect(decide(radio, resolved("ai_screening_consent", true)).decision).toMatchObject({ action: "pause", pause: { heldByRule: true } });
  });
});
