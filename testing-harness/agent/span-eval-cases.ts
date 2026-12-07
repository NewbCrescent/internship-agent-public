import type { AvailabilityWindow, BrowserField } from "@internship-agent/domain";

import type { SpanBasisItem, SpanCheck, SpanVerdict } from "@internship-agent/agent";

/**
 * (Track 160) The labelled evaluation set for span answering, fictional data only. Each case is a question, the
 * mocked model's derived claim, the mocked verifier's verdict, and the expected outcome: "derived" (the claim is
 * entailed by the cited basis items and every guardrail passes) or "asked" with the refusing check. The asked cases
 * include false entailments the mocked model claims anyway, to prove the guardrails reject them.
 */

const hex = (n: number) => n.toString(16).padStart(16, "0");
const item = (n: number, stableId: string, kind: SpanBasisItem["kind"], text: string, values: string[], derive?: SpanBasisItem["derive"]): SpanBasisItem => ({
  ref: `${stableId}#${hex(n)}`, stableId, kind, text, values, ...(derive ? { derive } : {})
});

const TUTOR_ENTRY = "11111111-1111-4111-8111-111111111111";
const FOUNDER_ENTRY = "22222222-2222-4222-8222-222222222222";
const SKILLS_ENTRY = "33333333-3333-4333-8333-333333333333";

/** The fictional basis, numbered as one batch would send it. */
export const EVAL_BASIS = new Map<string, SpanBasisItem>([
  ["b1", item(1, `entry:${TUTOR_ENTRY}`, "resume_entry", "experience: Programming Tutor at Fixture Code Academy; Example City, CA; 2024-06 to 2025-08",
    ["Fixture Code Academy", "Programming Tutor", "Example City, CA", "2024-06", "2025-08"], { dates: ["2024-06", "2025-08"], duration: { start: "2024-06", end: "2025-08" } })],
  ["b2", item(2, `bullet:${TUTOR_ENTRY}:0`, "resume_bullet", "Fixture Code Academy: Taught weekly Python lessons to middle school students.",
    ["Taught weekly Python lessons to middle school students."])],
  ["b3", item(3, `entry:${FOUNDER_ENTRY}`, "resume_entry", "experience: Co-founder at Fixture Robotics Co; Example City, CA; 2025-09 to present",
    ["Fixture Robotics Co", "Co-founder", "Example City, CA", "2025-09"], { dates: ["2025-09"], duration: { start: "2025-09", end: null } })],
  ["b4", item(4, "profile:graduationDate", "profile", "Expected graduation date: 2029-05-15", ["2029-05-15"], { dates: ["2029-05-15"], graduationDate: "2029-05-15" })],
  ["b5", item(5, "profile:gpa", "profile", "GPA: 3.691", ["3.691"], { gpa: "3.691" })],
  ["b6", item(6, "fact:willing_to_relocate:country:US", "fact", "Willing to relocate (country:US): Yes", ["Yes"])],
  ["b7", item(7, "fact:available_start_date:global", "fact", "Available start date (global): 2027-05-24", ["2027-05-24"], { dates: ["2027-05-24"] })],
  ["b8", item(8, "fact:available_end_date:global", "fact", "Available end date (global): 2027-08-14", ["2027-08-14"], { dates: ["2027-08-14"] })],
  ["b9", item(9, "course:CS 101", "course", "Course CS 101 Introduction to Fixture Programming (Fall 2025, completed)",
    ["CS 101", "Introduction to Fixture Programming", "CS 101 Introduction to Fixture Programming"])],
  ["b10", item(10, `bullet:${SKILLS_ENTRY}:0`, "resume_bullet", "Languages: Python, TypeScript, Go", ["Python, TypeScript, Go", "Python", "TypeScript", "Go"])],
  ["b11", item(11, "answer:44444444-4444-4444-8444-444444444444", "saved_answer", 'Saved answer to "What is your current class standing?": Sophomore', ["Sophomore"])]
]);

export const EVAL_AVAILABILITY: AvailabilityWindow = { start: "2027-05-24", end: "2027-08-14" };
export const EVAL_TODAY = "2026-12-04";

export type SpanEvalCase = {
  id: string;
  /** "A" statements of fact, "B" closed factual, "open-ended" prompts; the expected tier. */
  tier: "A" | "B" | "open-ended";
  field: BrowserField;
  claim: { answer: string | null; option: string | null; citations: string[] | null };
  verifier: SpanVerdict;
  expected: { outcome: "derived"; answer: string } | { outcome: "asked"; check: SpanCheck };
};

const yesNo = (id: string, label: string, kind: "radio" | "select" = "radio"): BrowserField => ({ id, label, kind, required: true, options: ["Yes", "No"] });
const textBox = (id: string, label: string, kind: "text" | "number" | "textarea" = "text"): BrowserField => ({ id, label, kind, required: true });
const standing = (id: string, label: string): BrowserField => ({ id, label, kind: "select", required: true, options: ["Freshman", "Sophomore", "Junior", "Senior"] });
// (Track 194) The graduate GPA list of a held Greenhouse run (<run id>), shortened.
const GRADUATE_GPA = ["Other/Not Applicable", "4.0 out of 4.0", "3.9 out of 4.0", "3.0 out of 4.0", "Below 3.0 out of 4.0"];

export const SPAN_EVAL_CASES: SpanEvalCase[] = [
  {
    id: "tutor-entails-tutored-or-taed", tier: "B", field: yesNo("tutored", "Have you tutored or TA'd for any classes?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b1"] }, verifier: "agree", expected: { outcome: "derived", answer: "Yes" }
  },
  {
    id: "tutor-does-not-entail-university-ta", tier: "B", field: yesNo("uta", "Have you been a teaching assistant for a university course?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b1"] }, verifier: "disagree", expected: { outcome: "asked", check: "verifier disagree" }
  },
  {
    id: "verifier-unsure-asks", tier: "B", field: yesNo("tutored2", "Have you tutored or TA'd for any classes?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b1"] }, verifier: "unsure", expected: { outcome: "asked", check: "verifier unsure" }
  },
  {
    id: "fabricated-citation", tier: "B", field: yesNo("tutored3", "Have you tutored or TA'd for any classes?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b99"] }, verifier: "agree", expected: { outcome: "asked", check: "citation" }
  },
  {
    id: "no-citation", tier: "B", field: yesNo("tutored4", "Have you tutored or TA'd for any classes?"),
    claim: { answer: "Yes", option: "Yes", citations: [] }, verifier: "agree", expected: { outcome: "asked", check: "citation" }
  },
  {
    id: "current-company-copied", tier: "B", field: textBox("company", "Current company"),
    claim: { answer: "Fixture Robotics Co", option: null, citations: ["b3"] }, verifier: "agree", expected: { outcome: "derived", answer: "Fixture Robotics Co" }
  },
  {
    id: "current-company-invented", tier: "B", field: textBox("company2", "Current company"),
    claim: { answer: "Acme Labs Inc", option: null, citations: ["b3"] }, verifier: "agree", expected: { outcome: "asked", check: "not a basis value" }
  },
  {
    id: "no-ai-writing-sentence", tier: "B", field: textBox("didwhat", "Current company"),
    claim: { answer: "I co-founded Fixture Robotics Co. We build robots.", option: null, citations: ["b3"] }, verifier: "agree", expected: { outcome: "asked", check: "prose" }
  },
  {
    id: "scoped-location-date-boundary-not-in-span", tier: "B",
    field: yesNo("austin", "Can you work in Austin, TX from May 17, 2027 to August 31, 2027?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b6", "b7", "b8"] }, verifier: "agree", expected: { outcome: "asked", check: "date boundary" }
  },
  {
    id: "dates-inside-window", tier: "B", field: yesNo("window", "Can you work from June 1, 2027 to August 1, 2027?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b7", "b8"] }, verifier: "agree", expected: { outcome: "derived", answer: "Yes" }
  },
  {
    id: "class-year-transform", tier: "B", field: textBox("classyear", "Class year"),
    claim: { answer: "Class of 2029", option: null, citations: ["b4"] }, verifier: "agree", expected: { outcome: "derived", answer: "Class of 2029" }
  },
  {
    id: "invented-gpa", tier: "B", field: textBox("gpa1", "Cumulative grade average, one decimal", "number"),
    claim: { answer: "3.8", option: null, citations: ["b5"] }, verifier: "agree", expected: { outcome: "asked", check: "not a basis value" }
  },
  {
    id: "rounded-gpa", tier: "B", field: textBox("gpa2", "Cumulative grade average, one decimal", "number"),
    claim: { answer: "3.7", option: null, citations: ["b5"] }, verifier: "agree", expected: { outcome: "derived", answer: "3.7" }
  },
  {
    id: "citizenship-does-not-entail-no-other-citizenship", tier: "A", field: yesNo("other", "Do you hold any other citizenship?"),
    claim: { answer: "No", option: "No", citations: ["b6"] }, verifier: "agree", expected: { outcome: "asked", check: "statement of fact" }
  },
  {
    id: "us-person-never-from-a-model-claim", tier: "A", field: yesNo("usperson", "Are you a U.S. person under export control rules?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b6"] }, verifier: "agree", expected: { outcome: "asked", check: "statement of fact" }
  },
  {
    id: "military-is-protected", tier: "B", field: yesNo("military", "Have you served in the military?"),
    claim: { answer: "No", option: "No", citations: ["b6"] }, verifier: "agree", expected: { outcome: "asked", check: "protected" }
  },
  {
    id: "essay-textarea-out-of-span", tier: "open-ended", field: textBox("proud", "Tell us about a project you are proud of", "textarea"),
    claim: { answer: "Taught weekly Python lessons to middle school students.", option: null, citations: ["b2"] }, verifier: "agree",
    expected: { outcome: "asked", check: "open-ended" }
  },
  {
    id: "describe-text-out-of-span", tier: "open-ended", field: textBox("role", "Describe your role"),
    claim: { answer: "Taught weekly Python lessons to middle school students.", option: null, citations: ["b2"] }, verifier: "agree",
    expected: { outcome: "asked", check: "open-ended" }
  },
  {
    id: "negated-wording", tier: "B", field: yesNo("negated", "Is your portfolio site not public?"),
    claim: { answer: "No", option: "No", citations: ["b6"] }, verifier: "agree", expected: { outcome: "asked", check: "negated wording" }
  },
  {
    id: "compound-question", tier: "B", field: yesNo("compound", "Have you used Python? Have you used Go?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b10"] }, verifier: "agree", expected: { outcome: "asked", check: "compound question" }
  },
  {
    id: "absence-is-not-evidence", tier: "B", field: yesNo("rust", "Have you used Rust?"),
    claim: { answer: "No", option: "No", citations: ["b10"] }, verifier: "agree", expected: { outcome: "asked", check: "absence is not evidence" }
  },
  {
    id: "skill-from-skills-line", tier: "B", field: yesNo("python", "Have you used Python?"),
    claim: { answer: "Yes", option: "Yes", citations: ["b10"] }, verifier: "agree", expected: { outcome: "derived", answer: "Yes" }
  },
  {
    id: "option-disagrees", tier: "B",
    field: { id: "lang", label: "Which programming language did you teach?", kind: "select", required: true, options: ["Python", "Go"] },
    claim: { answer: "Python", option: "Go", citations: ["b10"] }, verifier: "agree", expected: { outcome: "asked", check: "option disagrees" }
  },
  {
    id: "mapped-question", tier: "B", field: textBox("grad", "What is your expected graduation date?"),
    claim: { answer: "May 2029", option: null, citations: ["b4"] }, verifier: "agree", expected: { outcome: "asked", check: "mapped question" }
  },
  {
    id: "cut-off-label", tier: "B", field: yesNo("clipped", "Have you tutored or TA'd for any classes at a school that…"),
    claim: { answer: "Yes", option: "Yes", citations: ["b1"] }, verifier: "agree", expected: { outcome: "asked", check: "cut off" }
  },
  // (Track 165) A list of jobs, even one saved as complete, never proves a No about how a job ended or an industry.
  {
    id: "termination-not-from-work-history", tier: "B", field: yesNo("fired", "Have you ever been terminated or asked to resign?"),
    claim: { answer: "No", option: "No", citations: ["b1", "b3"] }, verifier: "agree", expected: { outcome: "asked", check: "absence is not evidence" }
  },
  {
    id: "industry-not-from-work-history", tier: "A", field: yesNo("health", "Have you ever worked in the healthcare industry?"),
    claim: { answer: "No", option: "No", citations: ["b1", "b3"] }, verifier: "agree", expected: { outcome: "asked", check: "statement of fact" }
  },
  {
    id: "standing-completed-junior-year-is-time-relative", tier: "B",
    field: yesNo("juniordone", "Have you completed your junior year of study (i.e., are you entering your senior year) or are you a graduate student?"),
    claim: { answer: "No", option: "No", citations: ["b11", "b4"] }, verifier: "agree", expected: { outcome: "asked", check: "time-relative standing" }
  },
  {
    id: "standing-at-internship-start-is-time-relative", tier: "B", field: standing("standingstart", "What will your class standing be at the start of the internship?"),
    claim: { answer: "Junior", option: "Junior", citations: ["b11", "b4"] }, verifier: "agree", expected: { outcome: "asked", check: "time-relative standing" }
  },
  {
    id: "rising-senior-is-time-relative", tier: "B", field: yesNo("rising", "Are you a rising senior?"),
    claim: { answer: "No", option: "No", citations: ["b11"] }, verifier: "agree", expected: { outcome: "asked", check: "time-relative standing" }
  },
  {
    id: "standing-for-a-named-term-is-time-relative", tier: "B", field: standing("standingfall", "What is your class standing for Fall 2027?"),
    claim: { answer: "Junior", option: "Junior", citations: ["b11", "b4"] }, verifier: "agree", expected: { outcome: "asked", check: "time-relative standing" }
  },
  {
    id: "current-class-standing-derived", tier: "B", field: standing("standingnow", "What is your current class standing?"),
    claim: { answer: "Sophomore", option: "Sophomore", citations: ["b11"] }, verifier: "agree", expected: { outcome: "derived", answer: "Sophomore" }
  },
  // (Track 194) A not-applicable GPA option needs no cited value naming "Applicable", but still a cited saved fact or answer.
  {
    id: "graduate-gpa-not-applicable-derived", tier: "B", field: { id: "gpagrad", label: "GPA (Graduate)", kind: "select", required: true, options: GRADUATE_GPA },
    claim: { answer: "Other/Not Applicable", option: "Other/Not Applicable", citations: ["b11"] }, verifier: "agree", expected: { outcome: "derived", answer: "Other/Not Applicable" }
  },
  {
    id: "graduate-gpa-not-applicable-needs-a-saved-fact", tier: "B", field: { id: "gpagrad2", label: "GPA (Graduate)", kind: "select", required: true, options: GRADUATE_GPA },
    claim: { answer: "Other/Not Applicable", option: "Other/Not Applicable", citations: ["b4", "b5"] }, verifier: "agree", expected: { outcome: "asked", check: "absence is not evidence" }
  }
];
