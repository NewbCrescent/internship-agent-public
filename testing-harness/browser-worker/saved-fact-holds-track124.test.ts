import { describe, expect, it } from "vitest";

import type { BrowserField, RecognizedForm } from "@internship-agent/domain";
import { planAutofill, type EducationInputs, type FieldResolution } from "@internship-agent/browser";

/**
 * (Track 124) The planner marks a pause `heldByRule` when a saved fact exists but the deterministic rules leave the
 * question to the candidate, and answers two shapes it missed (a month/year graduation list and a dated session start
 * list with one session inside the saved window). Shapes captured 2026-12-02 from stored pause options; every name,
 * place, and date here is fictional (Fixture Co, Fixture City, 2031–2033).
 */
const WINDOW = { start: "2031-05-15", end: "2031-08-15" };
const MONTH_YEAR = [
  ...Array.from({ length: 24 }, (_, index) => `${String((index % 12) + 1).padStart(2, "0")}/${2031 + Math.floor(index / 12)}`),
  "Not Listed"
];
const SESSIONS = [
  "Monday, May 10, 2031- July 30, 2031",
  "Monday, May 17, 2031- August 6, 2031",
  "Monday, May 31, 2031- August 20, 2031",
  "Monday, June 14, 2031- September 3, 2031"
];
const BACHELOR: EducationInputs = { school: "Fixture State University", degree: "Bachelor of Science" };

const form = (...fields: BrowserField[]): RecognizedForm => ({ url: "https://jobs.lever.co/fixtureco/00000000-0000-4000-8000-000000000124/apply", title: "Apply", fields });
const select = (id: string, label: string, options: string[], required = true): BrowserField => ({ id, label, kind: "select", required, options });
const radio = (id: string, label: string, options: string[]): BrowserField => ({ id, label, kind: "radio", required: true, options });
const resolved = (key: string, value: boolean | string, scope = "global", extra: Partial<Extract<FieldResolution, { status: "RESOLVED" }>> = {}): FieldResolution =>
  ({ status: "RESOLVED", key, scope, display: String(value), value, ...extra });

function decide(field: BrowserField, resolution: FieldResolution, options: { education?: EducationInputs; availability?: { start: string | null; end: string | null } } = {}) {
  const result = planAutofill(form(field), {
    profile: {},
    resolutions: new Map([[field.id, resolution]]),
    packageAnswers: [],
    variantId: null,
    ...(options.education ? { education: options.education } : {}),
    ...(options.availability ? { availability: options.availability } : {})
  });
  return { decision: result.decisions[0]!, pauses: result.pauses };
}

describe("(Track 124) graduation date lists", () => {
  const graduation = resolved("graduation_date", "2031-05-20");

  it("answers a bachelor's month/year list from the saved graduation date", () => {
    const { decision } = decide(select("bachelor", "Select your anticipated bachelor's degree graduation date", MONTH_YEAR), graduation, { education: BACHELOR });
    expect(decision).toMatchObject({ action: "choose", value: "05/2031", basis: { kind: "fact", key: "graduation_date", scope: "global" } });
  });

  it("never answers a master's graduation question from a bachelor's student's saved date", () => {
    const { decision, pauses } = decide(select("master", "Select your anticipated master's degree graduation date", MONTH_YEAR), graduation, { education: BACHELOR });
    expect(decision.action).toBe("pause");
    expect(decision.value).toBeNull();
    expect(decision.pause).toMatchObject({ key: "graduation_date", scope: "global", heldByRule: true });
    expect(pauses[0]).toMatchObject({ suggestedKey: "graduation_date", heldByRule: true });
    expect(JSON.stringify(decision)).not.toContain("05/2031");
    const optional = decide(select("master", "Select your anticipated master's degree graduation date", MONTH_YEAR, false), graduation, { education: BACHELOR });
    expect(optional.decision.action).toBe("skip");
  });

  it("holds by rule when every offered term leaves out the saved date (no bare Other)", () => {
    const later = resolved("graduation_date", "2033-05-15");
    for (const field of [
      radio("years", "What is your expected graduation year?", ["2031", "2032", "Already graduated"])
    ]) {
      const { decision, pauses } = decide(field, later);
      expect(decision.action).toBe("pause");
      expect(decision.pause?.heldByRule).toBe(true);
      expect(pauses[0]?.heldByRule).toBe(true);
    }
    // (Track 141) Every term reads and leaves out the date, and the list offers one bare "Other": it takes "Other".
    const spans = decide(select("spans", "When is your expected graduation term?", ["Sept - Dec 2031", "Jan - April 2032", "May - Aug 2032", "Sept - Dec 2032", "Other"]), later);
    expect(spans.decision).toMatchObject({ action: "choose", value: "Other", basis: { kind: "fact", key: "graduation_date" } });
  });

  it("keeps an unread option list a possible reuse gap (no heldByRule)", () => {
    const { decision, pauses } = decide(select("class", "Which graduating class are you in?", ["Class A", "Class B"]), resolved("graduation_date", "2033-05-15"));
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBeUndefined();
    expect(pauses[0]?.heldByRule).toBeUndefined();
  });
});

describe("(Track 124) dated session start lists", () => {
  const start = resolved("available_start_date", "2031-05-15");

  it("chooses the one session inside the saved availability", () => {
    const { decision } = decide(select("session", "Preferred Internship/Co-Op Start Date", SESSIONS), start, { availability: WINDOW });
    expect(decision).toMatchObject({ action: "choose", value: "Monday, May 17, 2031- August 6, 2031", basis: { kind: "fact", key: "available_start_date" } });
  });

  it("holds by rule when two offered dates both lie inside the saved availability (a preference)", () => {
    const field = radio("prefer", "What would be your preferred start date? (or both, if you're available for either)", ["Monday May 31st, 2031", "Monday, June 7th, 2031"]);
    const { decision, pauses } = decide(field, start, { availability: WINDOW });
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(pauses[0]).toMatchObject({ fieldId: "prefer", heldByRule: true });
  });

  it("holds by rule when a saved date would be typed into a number box", () => {
    const field: BrowserField = { id: "row_start_month", label: "Start date", kind: "number", required: true };
    const { decision, pauses } = decide(field, start);
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(pauses[0]?.heldByRule).toBe(true);
  });
});

describe("(Track 124) relocation and export-control holds", () => {
  it("holds by rule when every Yes option of a commuting list states more than the saved relocation answer", () => {
    const field = radio("commute", "Do you live within commuting distance of our Fixture City office?", [
      "Yes — I live within commuting distance of Fixture City and can work on site",
      "Yes — I do not currently live within commuting distance of Fixture City but will relocate",
      "No — I cannot work on site in Fixture City"
    ]);
    const { decision, pauses } = decide(field, resolved("willing_to_relocate", true, "country:US", { usRelocation: true }), { availability: WINDOW });
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(pauses[0]?.heldByRule).toBe(true);
  });

  it("flags a resolver hold with a key, and not one without a key", () => {
    const field = radio("relocate", "If offered a full-time role, would you relocate permanently to Fixture City?", ["Yes", "No"]);
    const keyed = decide(field, { status: "NEEDS_INPUT", key: "willing_to_relocate", scope: "country:US" });
    expect(keyed.decision.pause).toMatchObject({ key: "willing_to_relocate", scope: "country:US", heldByRule: true });
    expect(keyed.pauses[0]?.heldByRule).toBe(true);
    const unkeyed = decide(field, { status: "NEEDS_INPUT", key: null, scope: null });
    expect(unkeyed.decision.pause?.heldByRule).toBeUndefined();
    expect(unkeyed.pauses[0]?.heldByRule).toBeUndefined();
  });

  it("holds by rule on a U.S.-person question that names dual citizenship, never echoing the saved status", () => {
    const field = select("export", "Fixture Co products are subject to export controls. Are you: a United States citizen without dual citizenship, or an alien who is lawfully admitted for permanent residence, or a refugee?", ["Select One", "Yes", "No"]);
    const { decision, pauses } = decide(field, resolved("us_person_export_controls", "U.S. citizen"));
    expect(decision.action).toBe("pause");
    expect(decision.pause?.heldByRule).toBe(true);
    expect(pauses[0]?.heldByRule).toBe(true);
    expect(decision.pause?.question).not.toContain("U.S. citizen\"");
    expect(pauses[0]?.question).not.toMatch(/remembered answer is/);
  });
});
