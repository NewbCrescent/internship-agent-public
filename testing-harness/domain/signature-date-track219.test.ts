import { describe, expect, it } from "vitest";

import { isNamedSignatureDateLabel, isSignatureDateLabel, isSignatureLabel } from "@internship-agent/domain";

/**
 * Track 219 regressions (2026-12-11): Piper Sandler's Workday application questions ask "Candidate Signature Date" as a
 * date box with no signature box beside it. The anchored signature-date pattern missed the label, and the signature-name
 * pattern read it as the signature box itself, so a text box with that label would have been typed the candidate's name.
 * A label naming the candidate's or applicant's own signature date is that signature's date box, never the name box.
 */

describe("a label naming the signer's signature date (Track 219)", () => {
  it.each([
    "Candidate Signature Date",
    "Candidate Signature Date:",
    "Applicant's Signature Date",
    "Applicant’s Signature Date",
    "Date of Applicant's Signature",
    "Your Signature Date (MM/DD/YYYY)"
  ])("reads %s as a signature date box, never as the signature box", (label) => {
    expect(isSignatureDateLabel(label)).toBe(true);
    expect(isNamedSignatureDateLabel(label)).toBe(true);
    expect(isSignatureLabel(label)).toBe(false);
  });

  it.each(["Date", "Signature Date", "Date signed", "Candidate Signature", "Candidate start date", "Date of birth"])(
    "does not read %s as naming the signer's signature date",
    (label) => {
      expect(isNamedSignatureDateLabel(label)).toBe(false);
    }
  );

  it("keeps the plain date labels as date boxes beside a signature", () => {
    expect(isSignatureDateLabel("Date")).toBe(true);
    expect(isSignatureDateLabel("Signature Date")).toBe(true);
    expect(isSignatureDateLabel("Date signed")).toBe(true);
    expect(isSignatureDateLabel("Candidate start date")).toBe(false);
    expect(isSignatureDateLabel("Date of birth")).toBe(false);
  });

  it("still reads a signature box as the signature box", () => {
    expect(isSignatureLabel("Candidate Signature")).toBe(true);
    expect(isSignatureLabel("Applicant's Signature")).toBe(true);
  });
});
