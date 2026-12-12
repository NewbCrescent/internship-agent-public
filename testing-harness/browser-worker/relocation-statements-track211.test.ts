import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, type FieldResolution } from "@internship-agent/browser";

/**
 * (Track 211, 2026-12-11) The planner chooses the one relocation statement of a list with no Yes or No option from a saved
 * relocation Yes (or a saved on-site Yes with a saved U.S.-wide relocation Yes) when the saved address's state differs from
 * every posting place, holds it by rule otherwise, and holds a start date before the saved availability by rule. Shapes from
 * the stored pause options of IDT, Axon, and Mercury runs; every name, place, and date here is fictional or generic.
 */
const IDT_LABEL = "If you do not currently live within commuting distance of the Fixture Defense office for this position, are you willing to relocate?";
const IDT_OPTIONS = [
  "Select...",
  "I currently live within commuting distance of the Fixture Defense office for this position.",
  "I am willing to relocate.",
  "I am not willing to relocate."
];
const AXON_LABEL = "Are you able to work full-time on-site (Fixture City or Boston)?";
const AXON_OPTIONS = ["I am located near an office hub", "I am open to relocation with assistance", "I am looking for remote only"];
const MAY_10 = "Are you available to start the internship on May 10th, 2031 and commit to full-time work (40 hours per week) for 12-16 weeks?";

const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-000000000211/applications/new", title: "Apply", fields });
const select = (id: string, label: string, options: string[]): BrowserField => ({ id, label, kind: "select", required: true, options });
const resolved = (key: string, value: boolean | string, scope = "global", extra: Partial<Extract<FieldResolution, { status: "RESOLVED" }>> = {}): FieldResolution =>
  ({ status: "RESOLVED", key, scope, display: typeof value === "boolean" ? (value ? "Yes" : "No") : value, value, ...extra });

function decide(field: BrowserField, resolution: FieldResolution, options: { addressRegion?: string; postingLocations?: string[]; availability?: { start: string | null; end: string | null } } = {}) {
  const result = planAutofill(form(field), {
    profile: options.addressRegion ? { addressRegion: options.addressRegion } : {},
    resolutions: new Map([[field.id, resolution]]),
    packageAnswers: [],
    variantId: null,
    ...(options.postingLocations ? { postingLocations: options.postingLocations } : {}),
    ...(options.availability ? { availability: options.availability } : {})
  });
  return { decision: result.decisions[0]!, pauses: result.pauses };
}

describe("(Track 211) IDT-shaped relocation statement list", () => {
  const field = select("question_relocate", IDT_LABEL, IDT_OPTIONS);
  const relocate = resolved("willing_to_relocate", true, "country:US");

  it("chooses the relocation statement when the saved address is in another state than every posting place", () => {
    const { decision, pauses } = decide(field, relocate, { addressRegion: "CA", postingLocations: ["Mount Laurel, NJ", "Arlington, VA"] });
    expect(decision).toMatchObject({ action: "choose", value: "I am willing to relocate.", basis: { kind: "fact", key: "willing_to_relocate", scope: "country:US" }, pause: null });
    expect(pauses).toHaveLength(0);
  });

  it("holds by rule when the candidate may live near the posting", () => {
    for (const options of [
      { addressRegion: "NJ", postingLocations: ["Mount Laurel, NJ", "Arlington, VA"] },
      { postingLocations: ["Mount Laurel, NJ", "Arlington, VA"] },
      { addressRegion: "CA", postingLocations: ["Remote"] }
    ]) {
      const { decision, pauses } = decide(field, relocate, options);
      expect(decision.action).toBe("pause");
      expect(decision.pause).toMatchObject({ key: "willing_to_relocate", heldByRule: true });
      expect(pauses[0]?.heldByRule).toBe(true);
    }
  });
});

describe("(Track 211) Axon-shaped on-site list", () => {
  const field = select("question_onsite", AXON_LABEL, AXON_OPTIONS);
  const places = { addressRegion: "CA", postingLocations: ["Seattle, WA", "Boston, MA", "Washington, United States"] };

  it("chooses the relocation statement for a saved on-site Yes with a saved U.S.-wide relocation Yes", () => {
    const { decision } = decide(field, resolved("work_arrangement", true, "global", { usRelocation: true }), places);
    expect(decision).toMatchObject({ action: "choose", value: "I am open to relocation with assistance", basis: { kind: "fact", key: "work_arrangement", scope: "global" } });
  });

  it("does not choose it without the saved U.S.-wide relocation Yes", () => {
    const { decision } = decide(field, resolved("work_arrangement", true), places);
    expect(decision.action).toBe("pause");
  });
});

describe("(Track 211) start on a date before the saved availability", () => {
  it("holds the question by rule", () => {
    const { decision, pauses } = decide(select("question_start", MAY_10, ["Yes", "No"]), resolved("available_start_date", "2031-05-15"), { availability: { start: "2031-05-15", end: "2031-08-15" } });
    expect(decision.action).toBe("pause");
    expect(decision.pause).toMatchObject({ key: "available_start_date", heldByRule: true });
    expect(pauses[0]?.heldByRule).toBe(true);
  });
});
