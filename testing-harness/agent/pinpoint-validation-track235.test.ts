import { describe, expect, it } from "vitest";

import { mapStandardQuestion } from "../../packages/agent/src/standard-question-mapper";
import { judgeSubmitCapture, NEVER_TAKEN_TEXT, PINPOINT_VALIDATION_LINE } from "../../packages/agent/src/unsubmitted-evidence";

/**
 * (Track 235) A stored post-submit capture showing Pinpoint's form re-rendered with its own validation summary ("Please
 * select at least 1 option to the question '…'.") and its Submit Application control still on the form reads as never
 * taken (pinpoint-validation-evidence), so `pnpm pipeline:retry --reopen-unsubmitted` may reopen such a run after its own
 * receipt check. Captures are shaped like IDT runs <run id>, <run id>, and <run id>'s evidence (2026-12-12): outcome
 * "unknown" with no detail, no invalid fields, no alert text, at /applications after the run's /applications/new. Every
 * host, posting, and value here is fictional.
 */
const POSTING = "00000000-0000-4000-8000-0000000002d2";
const RUN_URL = `https://fixturedefense.pinpointhq.com/en/postings/${POSTING}/applications/new`;
const EVIDENCE_URL = `https://fixturedefense.pinpointhq.com/en/postings/${POSTING}/applications`;
const DISCLOSURE = "Mandatory Disclosure of Prior or Current Federal Government Employment";
const CERTIFICATION = "I certify that my answers on this application are true and complete to the best of my knowledge. I also certify that the information on the resume and other documents I have submitted is true and accurate. If the application process leads to employment, I understand that providing false or misleading information on application documents or in an interview may result in my release.";
const SUMMARY = [
  `Please select at least 1 option to the question '${DISCLOSURE}'.`,
  `Please select at least 1 option to the question '${CERTIFICATION}'.`,
  "Yes / no answers to questions can't be blank.",
  "Multiple choice answers to questions can't be blank."
];
const FORM = [
  "Software Intern",
  "Apply",
  ...SUMMARY,
  "1.Personal Details",
  "First Name",
  "Last Name",
  "3.Questions",
  "Are you a U.S. Citizen?",
  "Yes",
  "No",
  DISCLOSURE,
  "Select...",
  "5. Submit Application",
  "Submit Application",
  "Powered by"
].join("\n");

type Capture = Parameters<typeof judgeSubmitCapture>[1];
const capture = (overrides: Partial<Capture> = {}): Capture => ({
  outcome: "unknown", url: EVIDENCE_URL, invalidFields: [], alertText: "", challenge: null, text: FORM, detail: null, ...overrides
});
const run = { applicationUrl: RUN_URL };

describe("(Track 235) Pinpoint's validation summary after the submit click", () => {
  it("reads the summary sentence, with a whole or a clipped quote", () => {
    expect(PINPOINT_VALIDATION_LINE.test(SUMMARY[0]!)).toBe(true);
    expect(PINPOINT_VALIDATION_LINE.test(SUMMARY[1]!)).toBe(true);
    expect(PINPOINT_VALIDATION_LINE.test("Please select at least 1 option to the question 'I certify that my answers…'.")).toBe(true);
    expect(PINPOINT_VALIDATION_LINE.test(SUMMARY[2]!)).toBe(false);
  });

  it("reads the three runs' capture shape as never taken", () => {
    expect(judgeSubmitCapture(run, capture())).toEqual({ kind: "pinpoint-validation-evidence", text: NEVER_TAKEN_TEXT["pinpoint-validation-evidence"] });
  });

  it("reads a field-errors capture with the invalid fields named as never taken", () => {
    expect(judgeSubmitCapture(run, capture({
      outcome: "field-errors",
      invalidFields: [{ ref: "application_form_application_answers_attributes_6_text_answer", label: DISCLOSURE, error: SUMMARY[0]! }]
    }))).toMatchObject({ kind: "pinpoint-validation-evidence" });
  });

  it.each<[string, Partial<Capture>, RegExp]>([
    ["another posting", { url: "https://fixturedefense.pinpointhq.com/en/postings/00000000-0000-4000-8000-0000000002d3/applications" }, /another address/],
    ["another Pinpoint host", { url: `https://otherfixture.pinpointhq.com/en/postings/${POSTING}/applications` }, /another address/],
    ["a host that is not Pinpoint's", { url: `https://fixturedefense.example/en/postings/${POSTING}/applications` }, /only on an Ashby or Dover application page/],
    ["no summary sentence", { text: FORM.split("\n").filter((line) => !line.startsWith("Please select")).join("\n") }, /does not show Pinpoint's validation summary/],
    ["a confirmation", { text: `${FORM}\nThank you for applying` }, /shows confirmation text/],
    ["a challenge", { challenge: "a Cloudflare Turnstile challenge" }, /shows a challenge/],
    ["no Submit Application control", { text: FORM.split("\n").filter((line) => line !== "Submit Application").join("\n") }, /does not show the submit control \("Submit Application"\)/],
    ["outcome refused", { outcome: "refused" }, /records the outcome "refused"/],
    ["an unknown outcome with a detail", { detail: "Ashby's busy notice" }, /records the outcome "unknown" with a detail/]
  ])("refuses %s", (_name, overrides, refusal) => {
    const verdict = judgeSubmitCapture(run, capture(overrides));
    expect(verdict).toHaveProperty("refusal");
    expect((verdict as { refusal: string }).refusal).toMatch(refusal);
  });

  it("leaves the federal-employment disclosure to the candidate (never mapped to a saved fact)", () => {
    const mapping = mapStandardQuestion(DISCLOSURE, {});
    expect(mapping?.status).not.toBe("MAPPED");
  });
});
