import { describe, expect, it } from "vitest";

import { aiConsentTopic, standingStatementDecision } from "@internship-agent/domain";

/**
 * (Track 234) AI screening consent needs AI screening of the application or the candidate as its object: a job
 * confidentiality acknowledgment and acknowledgments about the job's own AI work (a role, job, or position alone, or what
 * this role involves or requires) are no AI screening consent, while plain AI screening consents still read ai_screening.
 * fixture: captured 2026-12-12 for the confidentiality wording (a stored pause label, no company name); modelled for the
 * job-duty wordings. No candidate detail is used.
 */

const CONFIDENTIALITY = "This position requires confidentiality. Do you acknowledge that you would be able to maintain confidentiality if offered this position?";

describe("acknowledgments about the job are not AI screening consent (Track 234)", () => {
  it.each([
    CONFIDENTIALITY,
    "Do you acknowledge that you have reviewed the job description for this AI-driven role?",
    "I acknowledge that this position works on AI systems and requires reviewing customer data.",
    "I acknowledge that this internship involves building AI tools that screen job applicants for our clients.",
    "I understand this role involves evaluating AI models for accuracy.",
    "Do you acknowledge that you may be asked to review AI-generated code as part of this position?",
    "Do you agree to maintain the confidentiality of AI models and tools you access in this position?",
    "I acknowledge that I have read the AI policy for this position.",
    "I acknowledge that the job requires experience with AI systems and machine learning.",
    "Do you acknowledge that this role supports our AI-powered hiring platform used by recruiters?",
    "I acknowledge that confidential information, including AI tools and candidate data, must not be shared."
  ])("%s", (text) => {
    expect(aiConsentTopic(text)).toBeNull();
  });

  it.each([
    "Do you acknowledge that the hiring team may use AI tools to review your application?",
    "We use AI-assisted technology to screen applications. Do you consent?",
    "I consent to the use of artificial intelligence to assess my application."
  ])("a plain AI screening consent still reads ai_screening: %s", (text) => {
    expect(aiConsentTopic(text)).toBe("ai_screening");
  });

  it("the confidentiality acknowledgment is not signed under the standing settings", () => {
    expect(standingStatementDecision(CONFIDENTIALITY, { acceptDataConsent: true, signAttestations: true })).toEqual({ verdict: "none" });
  });
});
