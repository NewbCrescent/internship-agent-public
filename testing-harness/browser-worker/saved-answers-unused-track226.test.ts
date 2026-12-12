import { describe, expect, it } from "vitest";

import type { BrowserField } from "@internship-agent/domain";
import { isWorkdayUploadStatus, planAutofill, type FieldResolution } from "@internship-agent/browser";

/**
 * (Track 226) Workday's "<file>.pdf: Successfully Uploaded!" alert (Arkansas Blue Cross <run id>, 2026-12-12) is upload
 * status, never an error; the planner holds Tinder <run id>'s office choice worded "select the best option below" and
 * PatientPoint <run id>'s graduation question naming a degree whose field is blank by rule.
 * fixture: captured 2026-12-12 (stored pause texts; file, company, and place names are fictional).
 */

const plan = (input: BrowserField, saved: FieldResolution) =>
  planAutofill({ url: "https://example.test/apply", title: "Apply", fields: [input] }, {
    profile: {}, resolutions: new Map([[input.id, saved]]), packageAnswers: [], variantId: null
  }).decisions[0];

describe("Workday upload status with a colon after the file name (Track 226)", () => {
  it("reads \"<file>.pdf: Successfully Uploaded!\" as upload status", () => {
    expect(isWorkdayUploadStatus("Fixture Name - Resume.pdf: Successfully Uploaded!")).toBe(true);
    expect(isWorkdayUploadStatus("Resume/CV: Fixture Name - Resume.pdf: Successfully Uploaded!")).toBe(true);
  });

  it("still reads failures and the required-field error as errors", () => {
    for (const text of ["resume.pdf: upload failed", "Your document can't be uploaded.", "Error: The field Resume/CV is required and must have a value."]) {
      expect(isWorkdayUploadStatus(text), text).toBe(false);
    }
  });
});

describe("the planner holds the two Track 226 wordings by rule", () => {
  const office = "This internship is based in Fixture City or Fixture Harbor. Are you able to work in our office 3 days/week throughout the internship? Please select the best option below. (Please note that we will not provide relocation support or housing assistance, and ask that our interns reside in the office location for which they are applying.)";
  const relocation: FieldResolution = { status: "RESOLVED", key: "willing_to_relocate_at_own_expense", scope: "country:US", value: true, display: "Yes" };
  const radio: BrowserField = {
    id: "cards[fixture][field0]", label: `${office.slice(0, 299)}…`, fullLabel: office, kind: "radio", required: true,
    options: ["Fixture City", "Prefer Fixture Town, Fixture State", "None of these"]
  };

  it("holds the office choice worded \"select the best option below\" for the candidate", () => {
    expect(plan(radio, relocation)).toMatchObject({
      action: "pause", pause: { key: "willing_to_relocate_at_own_expense", scope: "country:US", heldByRule: true }
    });
    expect(plan({ ...radio, required: false }, relocation)).toMatchObject({ action: "skip" });
  });

  const graduation: FieldResolution = { status: "RESOLVED", key: "graduation_date", scope: "global", value: "2030-05-15", display: "2030-05-15" };
  const select = (label: string): BrowserField => ({ id: "question_2260006", label, kind: "select", required: true, options: ["Yes", "No"] });

  it("holds a graduation question naming a degree whose field is blank", () => {
    const blank = "Are you currently pursuing a bachelor’s or master’s degree in with an anticipated graduation date of June 2030 or earlier?";
    expect(plan(select(blank), graduation)).toMatchObject({ action: "pause", pause: { key: "graduation_date", scope: "global", heldByRule: true } });
  });

  it("does not hold a graduation question naming the degree's field by the new rule", () => {
    const named = "Are you currently pursuing a bachelor’s or master’s degree in Computer Science with an anticipated graduation date of June 2030 or earlier?";
    expect(plan(select(named), graduation)?.pause?.heldByRule).toBeUndefined();
  });
});
