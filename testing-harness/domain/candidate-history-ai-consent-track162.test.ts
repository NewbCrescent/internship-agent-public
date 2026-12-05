import { describe, expect, it } from "vitest";

import {
  aiConsentOption,
  aiConsentTopic,
  candidateFactSchema,
  DERIVED_STANDARD_KEYS,
  factDefinitions,
  isAiConsentFactKey,
  parseFactAnswer,
  savedYesNoOption,
  STANDARD_ANSWER_KEYS,
  standardAnswerOption,
  standingStatementDecision,
  type CandidateFactKey
} from "@internship-agent/domain";

/**
 * (Track 162) The candidate's 2026-12-05 history and AI consent facts. Wordings are the held runs' wordings with
 * fictional companies (Fixture Corporation, Fixture Exchange, Fixture Hire, Fixture Notes); values are booleans only.
 */
const BOTH = { acceptDataConsent: true, signAttestations: true };

const STORED: CandidateFactKey[] = [
  "government_employment_ever",
  "military_service_ever",
  "security_clearance_ever_held",
  "security_clearance_ever_denied_or_revoked",
  "referred_to_job",
  "ai_screening_consent",
  "ai_interview_recording_consent"
];

function fact(key: string, scope: unknown, value: boolean | string, source: "user" | "verified_evidence" = "user") {
  const definition = factDefinitions[key as keyof typeof factDefinitions];
  return candidateFactSchema.safeParse({
    id: "fact-162",
    candidateId: "candidate-1",
    key,
    scope,
    value,
    valueType: definition.valueType,
    source,
    sourceDetail: { kind: "profile" },
    confidence: 1,
    sensitivity: definition.sensitivity,
    reusePolicy: definition.reusePolicy,
    rememberedAt: "2026-12-05T12:00:00.000Z",
    createdAt: "2026-12-05T12:00:00.000Z",
    supersededAt: null,
    supersededById: null,
    revokedAt: null
  });
}

const KLA = "As part of the recruiting process, Fixture Corporation may use artificial intelligence to match your candidate information to the requirements of the role you have applied for. All selection decisions will always be made by a member of the hiring team. As a candidate, you can choose to opt out of the use of artificial intelligence, and this will not negatively impact your application.";
const HIRED_SCORE = "Do you agree to the use of an automated recruiting screening tool using artificial intelligence to help our team review your qualifications? This technology supports recruiters by assigning a preliminary grade based on your profile and the requirements in the job requisition; no final hiring or rejection decision is based solely on this AI-driven system. New York City residents are automatically opted out regardless of answer. How we process your personal information is described in our Employee and Applicant/Applicant Data Privacy Notice and our Fixture Pre-use notice.";
const MOTOROLA_OPT_IN = "Opt-In: To provide you with the most effective recruiting process, Fixture Corporation requests your consent to use artificial intelligence (AI) to create insights on how your candidate information compares to the requirements of the role you have applied to.";
const COINBASE = "I understand that Fixture Exchange may use AI tools to assist in the application and interview process.";
const NOTETAKER = "As part of our interview process, we may use AI notetakers to transcribe conversations for accuracy and efficiency. Please see our candidate privacy policy for more information on how we process your data. Your decision to opt in or out of this tooling will not impact your candidacy.";
const METAVIEW = "We use Fixture Notes, an AI notetaking tool, to streamline interviews by recording and summarizing discussions, enabling interviewers to be fully present without manual notetaking. With your approval, it silently records notes during interviews. Can Fixture Notes transcribe all your interviews?";
const BRIGHTHIRE = "I consent to my interview being recorded via Fixture Hire, Inc. (United States) to assist in our recruiting efforts.";
const APEX = "AI Employment Candidate Notice and Consent Form Notice: Use of AI in Our Hiring Process Fixture Analytics uses artificial intelligence (AI) tools to help us review applications and conduct interviews more efficiently and fairly. We use AI technology to: Sort and rank applications – AI reviews your resume and application to help us identify candidates whose skills match the job requirements. Record and analyze interviews – Video/audio interviews may be recorded and analyzed by AI to create summaries for our hiring team. Verify identity – AI may compare your face during video interviews to your ID to prevent fraud. By submitting your application and checking the boxes below, you consent to: Recording and AI analysis of interviews; Biometric information processing.";
const STRIPE = "To ensure we can focus fully on our conversation, we use Fixture Hire to record and transcribe interviews. This helps us get to know you better without the distraction of note-taking. We also use Fixture Hire to help us analyze interview notes and for internal Fixture interview quality training and assurance. Do you consent to Fixture Hire recording your interviews?";
const FUTURE_JOBS = "Fixture Corporation would like to consider you for additional and future job openings using AI tools that may compare your application and other relevant information to the requirements of those job openings. If a match is found, our recruiters may contact you about these opportunities. Your consent is voluntary.";
const RETAIN = "Would you like Fixture Corporation to retain your application to consider you for future job opportunities and contact you should a possible match arise? Fixture Corporation may use artificial intelligence (AI) to create insights on how your prior submitted candidate information compares to the requirements of the role.";
const BOTH_TOPICS = "I consent to Fixture Corporation using artificial intelligence to review my application, and to AI notetakers recording my interviews.";

describe("(Track 162) candidate history and AI consent fact definitions", () => {
  it("saves each new key only from the candidate (source user, global scope)", () => {
    for (const key of STORED) {
      expect(fact(key, { kind: "global" }, false).success, key).toBe(true);
      expect(fact(key, { kind: "global" }, false, "verified_evidence").success, key).toBe(false);
      expect(parseFactAnswer(key, "no")).toBe(false);
      expect(parseFactAnswer(key, "Yes")).toBe(true);
    }
  });

  it("takes a referral Yes only for a named company, and a No globally", () => {
    expect(fact("referred_to_job", { kind: "global" }, true).success).toBe(false);
    expect(fact("referred_to_job", { kind: "company", name: "Fixture Corporation" }, true).success).toBe(true);
    expect(fact("referred_to_job", { kind: "global" }, false).success).toBe(true);
    expect(fact("government_employment_ever", { kind: "company", name: "Fixture Corporation" }, false).success).toBe(false);
  });

  it("builds government_or_military_service_ever at resolve time and keeps referred_to_job out of the standard answers", () => {
    expect(DERIVED_STANDARD_KEYS.has("government_or_military_service_ever")).toBe(true);
    for (const key of ["government_employment_ever", "military_service_ever", "government_or_military_service_ever", "security_clearance_ever_held",
      "security_clearance_ever_denied_or_revoked", "ai_screening_consent", "ai_interview_recording_consent"] as const) {
      expect(STANDARD_ANSWER_KEYS.has(key), key).toBe(true);
    }
    expect(STANDARD_ANSWER_KEYS.has("referred_to_job")).toBe(false);
    expect(isAiConsentFactKey("ai_screening_consent")).toBe(true);
    expect(isAiConsentFactKey("ai_interview_recording_consent")).toBe(true);
    expect(isAiConsentFactKey("holds_security_clearance")).toBe(false);
  });
});

describe("(Track 162) aiConsentTopic", () => {
  it.each([
    [KLA, "ai_screening"],
    [HIRED_SCORE, "ai_screening"],
    [MOTOROLA_OPT_IN, "ai_screening"],
    [COINBASE, "ai_screening"],
    [NOTETAKER, "ai_interview_recording"],
    [METAVIEW, "ai_interview_recording"],
    [BRIGHTHIRE, "ai_interview_recording"],
    ["Interview Recording Consent", "ai_interview_recording"]
  ])("reads a clean consent: %s", (text, topic) => {
    expect(aiConsentTopic(text)).toBe(topic);
  });

  it.each([
    ["the biometric bundle", APEX],
    ["recording for training", STRIPE],
    ["other and future jobs", FUTURE_JOBS],
    ["keeping the application", RETAIN],
    ["both topics at once", BOTH_TOPICS]
  ])("holds a consent bundling something else: %s", (_name, text) => {
    expect(aiConsentTopic(text)).toBe("held");
  });

  it.each([
    "To ensure a fair and accurate assessment of each candidate's unique capabilities, Fixture prohibits the use of unauthorized outside assistance during the interview process. This includes, but is not limited to, artificial intelligence (AI) tools, generative software, or third-party resources.",
    "Which of the following best describes how you use AI tools today?",
    "HireVue OnDemand: Do you have access to an internet connected device with a camera and microphone? Depending on the position, you may be invited to complete a recorded video interview via email.",
    "Do you acknowledge and agree to comply with Fixture's AI policy during the interview process?",
    "Fixture AI provides technology, services, and support to the United States military and allied forces with their various missions.",
    "I consent to receive telephone calls and/or text messages from Fixture to any and all phone numbers I have provided. I understand that these calls and texts may be sent via an automatic telephone dialing system and/or include prerecorded messages.",
    "Candidate AI Usage Attestation:",
    "Fixture Hire AI Employment Candidate Notice and Consent Form",
    "I agree that I will complete all interview assessments, technical questions, and written exercises without the aid of AI tools, code generation platforms, online forums, or any other external sources unless I am explicitly permitted."
  ])("is not a saved-consent question: %s", (text) => {
    expect(aiConsentTopic(text)).toBeNull();
  });

  it("leaves the Track 151 standing veto unchanged: the standing settings alone never accept AI consent", () => {
    expect(standingStatementDecision(KLA, BOTH)).toEqual({ verdict: "none" });
    expect(standingStatementDecision(NOTETAKER, BOTH)).toEqual({ verdict: "none" });
  });
});

describe("(Track 162) aiConsentOption", () => {
  it.each([
    [["Select One", "Yes, I opt-in", "No, I opt-out"], "Yes, I opt-in", "No, I opt-out"],
    [["Select One", "Yes, Opt - In", "No, Opt - Out"], "Yes, Opt - In", "No, Opt - Out"],
    [["Select One", "Yes, I agree", "No, I do not agree"], "Yes, I agree", "No, I do not agree"],
    [["Yes, I consent", "No, I do not consent"], "Yes, I consent", "No, I do not consent"],
    [["Yes – I consent to the use of automated tools for the initial review of my application.", "No – I prefer my application to be reviewed by a recruiter without the use of automated tools."],
      "Yes – I consent to the use of automated tools for the initial review of my application.",
      "No – I prefer my application to be reviewed by a recruiter without the use of automated tools."],
    [["Yes, I consent to be recorded", "Opt out of recording"], "Yes, I consent to be recorded", "Opt out of recording"],
    [["Select One", "Opt-In", "Opt-Out"], "Opt-In", "Opt-Out"],
    [["Yes"], "Yes", null]
  ])("picks the one consent or decline option of %j", (options, yes, no) => {
    expect(aiConsentOption(true, options)).toBe(yes);
    expect(aiConsentOption(false, options)).toBe(no);
  });

  it("never picks a qualified option or one naming biometric processing", () => {
    expect(aiConsentOption(true, ["Yes, but only for screening", "No"])).toBeNull();
    expect(aiConsentOption(true, ["Yes, I consent to biometric processing of my interview", "No"])).toBeNull();
  });
});

describe("(Track 162) clearance-history and referral options", () => {
  const STATUS = ["PUBLIC TRUST", "SECRET", "TS", "TS/SCI", "TS/SCI W/ CI POLY", "TS/SCI W/ FULL SCOPE POLY", "Previously held Secret", "Previously held TS",
    "Previously held Public Trust", "Never held a clearance"];

  it("takes the one never-held option of a clearance-status list for a saved No to ever holding one", () => {
    expect(standardAnswerOption("security_clearance_ever_held", false, STATUS)).toBe("Never held a clearance");
    expect(standardAnswerOption("security_clearance_ever_held", false, ["Select One", "Yes", "No"])).toBe("No");
    expect(standardAnswerOption("security_clearance_ever_held", true, STATUS)).toBeNull();
    expect(standardAnswerOption("security_clearance_ever_held", false, ["Secret", "Top Secret", "None"])).toBe("None");
  });

  it("picks the referral sentence No", () => {
    expect(savedYesNoOption("referred_to_job", false, ["Yes, I was referred", "No, I was not referred"])).toBe("No, I was not referred");
  });
});
