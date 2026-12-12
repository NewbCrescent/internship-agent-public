import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import type { PauseRecord, QuestionMapping } from "@internship-agent/domain";

import { planPauseMemory } from "../../packages/agent/src/question-answers";
import { withoutPauseReviewNote } from "../../packages/agent/src/question-mapper";

/**
 * (Track 234) The mapper maps a pause question without the AI pause review's note ('How should "…" be answered? AI review: …'),
 * so a confidentiality acknowledgment and other questions whose note says "AI review" never map to ai_screening_consent or another
 * key only the note suggests, while real AI screening and interview-recording consents still map.
 * fixture: captured 2026-12-12 for the confidentiality label and its two notes (stored pause records, read-only; no company name);
 * modelled for the other wordings. Company names are fictional; no candidate detail is used.
 */

const mapper = new DeterministicQuestionMapper();
const wrap = (label: string) => `How should "${label}" be answered?`;
const wrapNote = (label: string, note: string) => `${wrap(label)} AI review: ${note}`;
const isMappedTo = (mapping: QuestionMapping, key: string) => mapping.status === "MAPPED" && mapping.key === key;

const CONFIDENTIALITY = "This position requires confidentiality. Do you acknowledge that you would be able to maintain confidentiality if offered this position?";
const CONFIDENTIALITY_NOTES = [
  "Candidate must decide whether they can maintain confidentiality if offered this position.",
  "The candidate must decide whether to acknowledge the ability to maintain confidentiality."
];

describe("withoutPauseReviewNote (Track 234)", () => {
  it("strips the AI pause review's note after the planner's wrapper", () => {
    expect(withoutPauseReviewNote(wrapNote(CONFIDENTIALITY, CONFIDENTIALITY_NOTES[0]!))).toBe(wrap(CONFIDENTIALITY));
  });

  it.each([
    wrap(CONFIDENTIALITY),
    CONFIDENTIALITY,
    `Please explain why the form says "x" be answered? AI review: something.`
  ])("returns other text unchanged: %s", (text) => {
    expect(withoutPauseReviewNote(text)).toBe(text);
  });
});

describe("the confidentiality acknowledgment is not AI screening consent (Track 234)", () => {
  it.each(CONFIDENTIALITY_NOTES)("with the note %s", async (note) => {
    const noted = await mapper.map(wrapNote(CONFIDENTIALITY, note));
    expect(isMappedTo(noted, "ai_screening_consent")).toBe(false);
    expect(noted).toEqual(await mapper.map(wrap(CONFIDENTIALITY)));
  });

  it("the bare label and the note-less wrapper are ambiguous", async () => {
    expect((await mapper.map(CONFIDENTIALITY)).status).toBe("AMBIGUOUS");
    expect((await mapper.map(wrap(CONFIDENTIALITY))).status).toBe("AMBIGUOUS");
  });

  it("planPauseMemory uses the answer for this run only", async () => {
    const pause: PauseRecord = {
      fieldId: "Application Questions 1 of 2::formField-fixture",
      label: CONFIDENTIALITY,
      question: wrapNote(CONFIDENTIALITY, CONFIDENTIALITY_NOTES[0]!),
      suggestedKey: null,
      suggestedScope: null,
      safeguard: false,
      sensitive: false,
      upload: false,
      status: "open",
      answer: null,
      draft: null,
      fieldKind: "select",
      options: ["Select One", "Yes", "No"]
    };
    expect(await planPauseMemory(pause, { companyName: "Fixture Health", context: {} })).toEqual({ path: "once", reason: "ambiguous" });
  });
});

describe("a key only the note suggests is gone (Track 234)", () => {
  it.each([
    ["Are you authorized to work lawfully in the country to which you are applying?", "The candidate must confirm work authorization for the country of this position.", "ai_screening_consent"],
    ["Which onsite location would you like to apply to?", "The candidate must pick the office for this role.", "ai_screening_consent"],
    ["Do you acknowledge that you have read the job description?", "The candidate must acknowledge this.", "ai_screening_consent"],
    ["From", "Candidate must provide the start date of this role.", "available_start_date"],
    ["Can you work out of Springfield, VA for the duration of the internship?", "Candidate must confirm whether on-site work in Springfield for this position is possible.", "work_arrangement"]
  ])("%s", async (label, note, key) => {
    const noted = await mapper.map(wrapNote(label, note));
    expect(isMappedTo(noted, key)).toBe(false);
    expect(noted).toEqual(await mapper.map(wrap(label)));
  });
});

describe("real consents still map through a note (Track 234)", () => {
  it("AI screening consent", async () => {
    const label = "We use AI-assisted technology to screen applications. Do you consent?";
    const noted = await mapper.map(wrapNote(label, "The candidate must decide."));
    expect(noted).toMatchObject({ status: "MAPPED", key: "ai_screening_consent" });
    expect(noted).toEqual(await mapper.map(wrap(label)));
  });

  it("interview recording consent", async () => {
    const label = "Interview Recording Consent";
    const noted = await mapper.map(wrapNote(label, "The candidate must decide whether interviews may be recorded."));
    expect(noted).toMatchObject({ status: "MAPPED", key: "ai_interview_recording_consent" });
    expect(noted).toEqual(await mapper.map(wrap(label)));
  });
});
