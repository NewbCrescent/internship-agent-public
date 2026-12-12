import { describe, expect, it } from "vitest";

import { applicationChoiceFactKey, savedFactOptionHold } from "@internship-agent/domain";

/**
 * (Track 226) applicationChoiceFactKey reads "select the best option below" after "work in our office" (Tinder <run id>,
 * 2026-12-12), and savedFactOptionHold holds a graduation question naming a degree whose field the site left blank
 * (PatientPoint <run id>, 2026-12-12). fixture: captured 2026-12-12 (stored pause texts; place names and values are fictional).
 */

const OFFICE = "This internship is based in Fixture City or Fixture Harbor. Are you able to work in our office 3 days/week throughout the internship? Please select the best option below. (Please note that we will not provide relocation support or housing assistance, and ask that our interns reside in the office location for which they are applying.)";
const CITIES = ["Fixture City", "Prefer Fixture Town, Fixture State", "None of these"];

describe("an office choice worded \"select the best option below\" (Track 226)", () => {
  it("is the relocation-at-own-expense application choice", () => {
    expect(applicationChoiceFactKey(OFFICE, "radio", CITIES)).toBe("willing_to_relocate_at_own_expense");
  });

  it("needs \"work in our office\" and non-Yes/No options", () => {
    const noOffice = "Which shift suits you? Please select the best option below. (Please note that we will not provide relocation support or housing assistance.)";
    expect(applicationChoiceFactKey(noOffice, "radio", CITIES)).toBeNull();
    expect(applicationChoiceFactKey(OFFICE, "radio", ["Yes", "No"])).toBeNull();
  });
});

describe("a graduation question naming a degree whose field is blank (Track 226)", () => {
  const blank = "Are you currently pursuing a bachelor’s or master’s degree in with an anticipated graduation date of June 2030 or earlier?";

  it("is held for the candidate", () => {
    expect(savedFactOptionHold({ key: "graduation_date", value: "2030-05-15", question: blank, options: ["Yes", "No"] })).toEqual(expect.any(String));
  });

  it("is not held when the field is named", () => {
    for (const question of [
      "Are you currently pursuing a bachelor’s or master’s degree in Computer Science with an anticipated graduation date of June 2030 or earlier?",
      "Are you pursuing a degree in data, engineering, or a related field with graduation by June 2030?",
      "Are you pursuing a degree in information technology and graduating by June 2030?"
    ]) {
      expect(savedFactOptionHold({ key: "graduation_date", value: "2030-05-15", question, options: ["Yes", "No"] }), question).toBeNull();
    }
  });
});
