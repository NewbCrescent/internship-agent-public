import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, recognizeFields, type FieldResolution } from "@internship-agent/browser";

/**
 * (Track 152) Recognition keeps a long question's whole text as fullLabel beside the unchanged 300-character label, and
 * the planner reads it for the statement-of-fact rules, holding export-control and conflict-of-interest questions the
 * saved answer does not settle as asked, before any option is matched. Shapes captured 2026-12-04 from stored run
 * traces (a sanctioned-residence question after an export policy, a no-conflict option speaking for extended family)
 * and TRI's public Lever form; every name and value here is fictional.
 */
const PREAMBLE = "Fixture Co products and technology are subject to U.S. export control and economic regulations, and Fixture Co screens every hire for compliance with those rules before employment begins. ";
const POLICY = `${PREAMBLE}${"Fixture Co keeps records of each screening step for its compliance office and reviews them every year. ".repeat(6)}`;
const RESIDENCE = `${POLICY}Are you currently located in or residing in Cuba, Iran, North Korea, or Syria?`;
const FAMILY_NO_CONFLICT =
  "To the best of my knowledge, I have no conflict of interest. Neither I, nor a member of my extended family, is in a position to award or influence contracts with Fixture Co or its customers.";
const POSSIBLE_CONFLICT = "I have a possible conflict of interest. I understand I may be contacted to provide further information.";

const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000152/apply", title: "Apply", fields });
const resolved = (key: string, value: boolean | string): FieldResolution => ({ status: "RESOLVED", key, scope: "global", display: String(value), value });

function decide(field: BrowserField, resolution: FieldResolution) {
  const result = planAutofill(form(field), {
    profile: {},
    resolutions: new Map([[field.id, resolution]]),
    packageAnswers: [],
    variantId: null
  });
  return { decision: result.decisions[0]!, pauses: result.pauses };
}

describe("(Track 152) recognizeFields keeps the whole question text", () => {
  it("keeps a long label's whole text beside the clipped label", () => {
    const whole = `${"Fixture notice sentence. ".repeat(48)}Do you agree?`;
    const [field] = recognizeFields([{ tag: "select", id: "long", label: `${whole} *`, options: ["Yes", "No"] }]);
    expect(field!.label).toHaveLength(300);
    expect(field!.label.endsWith("…")).toBe(true);
    expect(field!.fullLabel).toBe(whole);
    expect(field!.required).toBe(true);
  });

  it("keeps no fullLabel for a short label", () => {
    const [field] = recognizeFields([{ tag: "select", id: "short", label: "x".repeat(200), options: ["Yes", "No"] }]);
    expect(field!.fullLabel).toBeUndefined();
  });

  it("keeps the collector's fuller reading of a label cut in the page, with the label unchanged", () => {
    const whole = "Fixture deemed export notice. ".repeat(30);
    const cut = whole.slice(0, 300);
    const [field] = recognizeFields([{ tag: "input", type: "radio", id: "lever", label: cut, fullLabel: whole, options: ["I have read and understand the fixture criteria."] }]);
    expect(field!.label).toBe(cut.trim());
    expect(field!.label.endsWith("…")).toBe(false);
    expect(field!.fullLabel).toBe(whole.trim());
  });

  it("bounds the whole text to 4,000 characters", () => {
    const [field] = recognizeFields([{ tag: "select", id: "huge", label: "y".repeat(5_000), options: ["Yes", "No"] }]);
    expect(field!.fullLabel).toHaveLength(4_000);
    expect(field!.fullLabel!.endsWith("…")).toBe(true);
  });

  it("ignores a collector fullLabel when the label came from the placeholder", () => {
    const [field] = recognizeFields([{ tag: "input", type: "text", id: "placeholder", placeholder: "Your answer", fullLabel: "z".repeat(900) }]);
    expect(field!.label).toBe("Your answer");
    expect(field!.fullLabel).toBeUndefined();
  });
});

describe("(Track 152) the planner reads the whole question for statement-of-fact holds", () => {
  it("holds an export question whose whole text asks sanctioned-country residence and keeps the whole text on the pause", () => {
    const [field] = recognizeFields([{ tag: "select", id: "export", label: RESIDENCE, options: ["Yes", "No"], required: true }]);
    expect(field!.label.length).toBeLessThanOrEqual(300);
    expect(field!.label.endsWith("…")).toBe(true);
    expect(field!.fullLabel).toBe(RESIDENCE);
    const { decision, pauses } = decide(field!, resolved("us_person_export_controls", "U.S. citizen"));
    expect(decision.action).toBe("pause");
    expect(decision.pause).toMatchObject({ key: "us_person_export_controls", scope: "global", heldByRule: true });
    expect(pauses[0]).toMatchObject({ label: field!.label, fullLabel: RESIDENCE, heldByRule: true });
    expect(JSON.stringify(pauses)).not.toContain("U.S. citizen\"");
  });

  it("holds a conflict-of-interest radio whose no-conflict option speaks for extended family", () => {
    const field: BrowserField = { id: "conflict", label: "Conflict of interest disclosure", kind: "radio", required: true, options: [FAMILY_NO_CONFLICT, POSSIBLE_CONFLICT] };
    const { decision, pauses } = decide(field, resolved("conflict_of_interest", false));
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(pauses[0]?.heldByRule).toBe(true);
  });

  it("holds a 'No, … neither I nor my family …' option before option matching, never choosing it", () => {
    const field: BrowserField = {
      id: "conflict-no",
      label: "Do you have a conflict of interest?",
      kind: "radio",
      required: true,
      options: ["No, I have no conflict of interest; neither I nor any member of my family holds such a position.", "Yes, I may have a conflict of interest."]
    };
    const { decision, pauses } = decide(field, resolved("conflict_of_interest", false));
    expect(decision.action).toBe("pause");
    expect(decision.pause).toMatchObject({ key: "conflict_of_interest", scope: "global", heldByRule: true });
    expect(pauses[0]?.heldByRule).toBe(true);
  });
});
