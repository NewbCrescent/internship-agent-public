import { describe, expect, it } from "vitest";

import {
  academicStanding,
  autoSubmitBlockers,
  cleanMissingItem,
  dateFormats,
  derivedAnswerLabel,
  derivedAnswerReason,
  durationValues,
  gpaValues,
  ID_OR_SECRET,
  isDerivedAnswerReason,
  isNegativeAnswer,
  isNotApplicableOption,
  mentionsProtectedTopic,
  missingItemKeyFor,
  namesIdOrSecret,
  spanMisreadGuard,
  spanTier,
  spanValueCheck,
  tierAEntailment,
  type CandidateFact,
  type SpanCitedItem
} from "@internship-agent/domain";

/**
 * (Track 160) Span answering's pure rules, with fictional values only: the protected filter, tiers, misread guards,
 * the whitelisted transforms, the value check ("no ai writing basically"), the derived-answer reason, the Tier A
 * entailment table, the missing-item key and text, and the auto-submit blocker for a derived answer with no citations.
 */

const TODAY = "2026-12-04";
const entry: SpanCitedItem = {
  kind: "resume_entry",
  values: ["Fixture Code Academy", "Programming Tutor", "Example City, CA", "2024-06", "2025-08"],
  derive: { dates: ["2024-06", "2025-08"], duration: { start: "2024-06", end: "2025-08" } }
};
const current: SpanCitedItem = { kind: "resume_entry", values: ["Fixture Robotics Co", "Co-founder", "2025-09"], derive: { dates: ["2025-09"], duration: { start: "2025-09", end: null } } };
const bullet: SpanCitedItem = { kind: "resume_bullet", values: ["Taught weekly Python lessons to middle school students."] };
const skills: SpanCitedItem = { kind: "resume_bullet", values: ["Python, TypeScript, Go", "Python", "TypeScript", "Go"] };
const graduation: SpanCitedItem = { kind: "profile", values: ["2029-05-15"], derive: { dates: ["2029-05-15"], graduationDate: "2029-05-15" } };
const gpa: SpanCitedItem = { kind: "profile", values: ["3.691"], derive: { gpa: "3.691" } };

const text = (answer: string, cited: SpanCitedItem[], kind: "text" | "number" | "url" = "text") => spanValueCheck({ kind, answer, cited, today: TODAY });

describe("span answering: protected topics never reach a model (Track 160)", () => {
  it("catches protected self-identification in labels and options, also outside EEO wording", () => {
    for (const label of ["Have you ever served in the U.S. military?", "Are you a protected veteran?", "Do you have a disability?", "What is your gender?", "Sexual orientation", "Are you Hispanic or Latino?", "Transgender identity", "Your pronouns"]) {
      expect(mentionsProtectedTopic(label), label).toBe(true);
    }
    expect(mentionsProtectedTopic("Which of these describes you?", ["White", "Asian", "Two or more races"])).toBe(true);
    expect(mentionsProtectedTopic("Select one", ["Male", "Female"])).toBe(true);
    for (const label of ["Please upload your transcript", "Are you a transfer student?", "Have you tutored or TA'd for any classes?", "Current company"]) {
      expect(mentionsProtectedTopic(label), label).toBe(false);
    }
  });

  it("names IDs and secrets so they never enter the basis", () => {
    for (const label of ["Student ID number", "Student ID", "Employee #", "Social Security", "Password", "API key", "Driver's license number"]) {
      expect(ID_OR_SECRET.test(label), label).toBe(true);
    }
    expect(namesIdOrSecret("Favorite editor", "my token is fixture")).toBe(true);
    expect(namesIdOrSecret("Have you used Rust?", "Yes")).toBe(false);
  });
});

describe("span answering: tiers and misread guards (Track 160)", () => {
  it("puts statements of fact in tier A, open-ended prompts out of span, and closed factual questions in tier B", () => {
    expect(spanTier({ label: "Do you hold any other citizenship?", kind: "select" })).toBe("A");
    expect(spanTier({ label: "Are you a U.S. person under export control rules?", kind: "select" })).toBe("A");
    expect(spanTier({ label: "Are you bound by a non-compete agreement?", kind: "radio" })).toBe("A");
    expect(spanTier({ label: "Do you hold an active security clearance?", kind: "select" })).toBe("A");
    expect(spanTier({ label: "Tell us about a project you are proud of", kind: "textarea" })).toBe("open-ended");
    expect(spanTier({ label: "Tell us about a project you are proud of", kind: "text" })).toBe("open-ended");
    expect(spanTier({ label: "Why do you want to intern with us?", kind: "text" })).toBe("open-ended");
    expect(spanTier({ label: "Describe your role", kind: "text" })).toBe("open-ended");
    expect(spanTier({ label: "Have you tutored or TA'd for any classes?", kind: "radio" })).toBe("B");
    expect(spanTier({ label: "Current company", kind: "text" })).toBe("B");
  });

  it("routes negated and compound wordings to the candidate", () => {
    expect(spanMisreadGuard("Are you not currently enrolled in a degree program?")).toBe("negated wording");
    expect(spanMisreadGuard("You haven't worked here before, right?")).toBe("negated wording");
    expect(spanMisreadGuard("Have you used Python? Have you used Go?")).toBe("compound question");
    expect(spanMisreadGuard("List your degree; list your graduation year")).toBe("compound question");
    expect(spanMisreadGuard("Have you tutored or TA'd for any classes?")).toBeNull();
    expect(isNegativeAnswer("No")).toBe(true);
    expect(isNegativeAnswer("I have not")).toBe(true);
    expect(isNegativeAnswer("N/A")).toBe(true);
    expect(isNegativeAnswer("North campus")).toBe(false);
  });
});

describe("span answering: whitelisted transforms (Track 160)", () => {
  it("formats dates and the class year", () => {
    expect(dateFormats("2029-05-15", { classYear: true })).toEqual(expect.arrayContaining([
      "2029-05-15", "05/15/2029", "5/15/2029", "2029-05", "05/2029", "5/2029", "May 2029", "May 2029", "May 15, 2029", "2029", "Class of 2029"
    ]));
    expect(dateFormats("2029-05-15")).not.toContain("Class of 2029");
    expect(dateFormats("2024-06")).toEqual(expect.arrayContaining(["2024-06", "06/2024", "6/2024", "June 2024", "Jun 2024", "2024"]));
    expect(dateFormats("not a date")).toEqual([]);
  });

  it("gives the academic standing only for a spring graduation, switching in July", () => {
    expect(academicStanding("2029-05-15", "2026-06-30")).toBe("Freshman");
    expect(academicStanding("2029-05-15", "2026-07-01")).toBe("Sophomore");
    expect(academicStanding("2029-05-15", "2028-12-01")).toBe("Senior");
    expect(academicStanding("2029-12-15", "2026-12-01")).toBeNull();
    expect(academicStanding("2035-05-15", "2026-12-01")).toBeNull();
  });

  it("counts an entry's months inclusively and whole years", () => {
    expect(durationValues("2024-06", "2025-05", TODAY)).toEqual(["12", "12 months", "1", "1 year"]);
    expect(durationValues("2024-06", "2024-08", TODAY)).toEqual(["3", "3 months"]);
    expect(durationValues("2026-11", null, TODAY)).toEqual(["2", "2 months"]);
  });

  it("rounds a GPA half-up to one and two decimals", () => {
    expect(gpaValues("3.691")).toEqual(["3.691", "3.69", "3.7"]);
    expect(gpaValues("3.95")).toEqual(["3.95", "4.0"]);
    expect(gpaValues("3.7")).toEqual(["3.7", "3.70"]);
  });
});

describe("span answering: the value check, no AI writing (Track 160)", () => {
  it("accepts values copied verbatim, lists of them, and transform outputs", () => {
    expect(text("Fixture Code Academy", [entry])).toBeNull();
    expect(text("fixture code academy", [entry])).toBeNull();
    expect(text("Fixture Robotics Co", [current])).toBeNull();
    expect(text("Python, TypeScript", [skills])).toBeNull();
    expect(text("Python; Go", [skills])).toBeNull();
    expect(text("Class of 2029", [graduation])).toBeNull();
    expect(text("May 15, 2029", [graduation])).toBeNull();
    expect(text("Sophomore", [graduation])).toBeNull();
    expect(text("Freshman", [graduation])).toBe("not a basis value");
    expect(text("3.7", [gpa], "number")).toBeNull();
    expect(text("15 months", [entry])).toBeNull();
  });

  it("rejects prose, an invented employer, a fragment of a bullet, and an invented number", () => {
    expect(text("I tutored students in Python. They improved a lot.", [entry, bullet])).toBe("prose");
    expect(text("Taught Python lessons\nweekly", [bullet])).toBe("prose");
    expect(text("Fixture Code Academy Holdings", [entry])).toBe("not a basis value");
    expect(text("Taught weekly Python lessons", [bullet])).toBe("not a basis value");
    expect(text("3.8", [gpa], "number")).toBe("not a basis value");
    expect(text("Class of 2029", [entry])).toBe("not a basis value");
    expect(text("Python, Rust", [skills])).toBe("not a basis value");
  });

  it("exempts only plain Yes and No options; option details must come from the cited items", () => {
    const yesNo = { kind: "radio" as const, options: ["Yes", "No"], today: TODAY };
    expect(spanValueCheck({ ...yesNo, answer: "Yes", cited: [entry] })).toBeNull();
    const detailed = ["Yes, I can work in Austin in May 2027", "No"];
    expect(spanValueCheck({ kind: "radio", options: detailed, answer: detailed[0]!, cited: [entry], today: TODAY })).toBe("unsupported option detail");
    const supported: SpanCitedItem = { kind: "fact", values: ["Austin", "May 2027"] };
    expect(spanValueCheck({ kind: "radio", options: detailed, answer: detailed[0]!, cited: [supported], today: TODAY })).toBeNull();
    const languages = ["Python", "Go", "Rust"];
    expect(spanValueCheck({ kind: "checkbox", options: languages, answer: "Python; Go", cited: [skills], today: TODAY })).toBeNull();
    expect(spanValueCheck({ kind: "checkbox", options: languages, answer: "Python; Rust", cited: [skills], today: TODAY })).toBe("unsupported option detail");
  });
});

describe("span answering: decision text, Tier A table, and auto-submit (Track 160)", () => {
  it("marks a derived answer as not the candidate's words and reads the label back", () => {
    const reason = derivedAnswerReason('Have you tutored "or" TA\'d for any classes?');
    expect(reason).toBe("Derived from your saved information for \"Have you tutored 'or' TA'd for any classes?\"; not your own words.");
    expect(derivedAnswerLabel(reason)).toBe("Have you tutored 'or' TA'd for any classes?");
    expect(isDerivedAnswerReason(reason)).toBe(true);
    expect(isDerivedAnswerReason("The candidate answered this pause during review.")).toBe(false);
  });

  it("entails U.S. person only from a saved U.S. citizen Yes", () => {
    const fact = (value: boolean) => ({ key: "us_citizen", value } as unknown as CandidateFact);
    expect(tierAEntailment("us_person", (key) => (key === "us_citizen" ? fact(true) : null))?.rule.id).toBe("us_person_from_us_citizen");
    expect(tierAEntailment("us_person", (key) => (key === "us_citizen" ? fact(false) : null))).toBeNull();
    expect(tierAEntailment("us_person", () => null)).toBeNull();
    expect(tierAEntailment("us_citizen_or_national", (key) => (key === "us_citizen" ? fact(true) : null))).toBeNull();
  });

  it("does not hold auto-submit for a cited derived answer, and holds one that cites nothing", () => {
    const run = (citations: unknown[] | undefined) => ({
      status: "awaiting-approval", atsConfirmed: true, atsKind: "greenhouse", pauses: [],
      decisions: [
        { action: "upload", basis: { kind: "variant" } },
        { action: "fill", basis: { kind: "derived", ...(citations ? { citations } : {}) }, reason: derivedAnswerReason("Current company") }
      ]
    });
    expect(autoSubmitBlockers(run(["entry:fixture#0123456789abcdef"]))).toEqual([]);
    expect(autoSubmitBlockers(run([]))).toContain("A derived answer cites none of your saved information; you review those.");
    expect(autoSubmitBlockers(run(undefined))).toContain("A derived answer cites none of your saved information; you review those.");
  });
});

describe("span answering: missing basis items for Track 161", () => {
  it("prefers the pause's catalog key, then a catalog key the model named, then a slug", () => {
    expect(missingItemKeyFor({ suggestedKey: "willing_to_relocate", modelKey: "other_citizenship" })).toBe("willing_to_relocate");
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: "Other Citizenship!" })).toBe("other_citizenship");
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: "other-citizenship" })).toBe("other_citizenship");
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: "us_person" })).toBe("us_person");
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: "US Person" })).toBe("us_person");
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: "military service" })).toBeNull();
    expect(missingItemKeyFor({ suggestedKey: null, modelKey: null })).toBeNull();
  });

  it("keeps a neutral question and drops one with a basis value, an email, a number, or a protected word", () => {
    const forbidden = ["Fixture Code Academy", "fixture.person@example.com"];
    expect(cleanMissingItem("Does the candidate hold a citizenship other than U.S.?", forbidden)).toBe("Does the candidate hold a citizenship other than U.S.?");
    expect(cleanMissingItem("Did the candidate teach at Fixture Code Academy?", forbidden)).toBeNull();
    expect(cleanMissingItem("Is fixture.person@example.com the candidate's email?", forbidden)).toBeNull();
    expect(cleanMissingItem("Was the candidate employed in 2024?", forbidden)).toBeNull();
    expect(cleanMissingItem("Has the candidate served in the military?", forbidden)).toBeNull();
    expect(cleanMissingItem("   ", forbidden)).toBeNull();
  });
});

describe("span answering: not-applicable options (Track 194)", () => {
  const GPA = ["Other/Not Applicable", "4.0 out of 4.0", "3.9 out of 4.0", "Below 3.0 out of 4.0"];
  const level: SpanCitedItem = { kind: "fact", values: ["Some college"] };

  it("reads not-applicable options and nothing else", () => {
    for (const option of ["Other/Not Applicable", "Not applicable/Do not recall", "N/A", "Not Applicable", "Not applicable / Other"]) {
      expect(isNotApplicableOption(option), option).toBe(true);
    }
    for (const option of ["Other", "Not applicable to my degree program", "Applicable", "None of the above", "No"]) {
      expect(isNotApplicableOption(option), option).toBe(false);
    }
  });

  it("does not ask a cited value to name the words of a not-applicable option", () => {
    expect(spanValueCheck({ kind: "select", options: GPA, answer: "Other/Not Applicable", cited: [level], today: TODAY })).toBeNull();
  });

  it("still traces every other option detail", () => {
    const detailed = ["Other/Not Applicable", "Yes, in Example City"];
    expect(spanValueCheck({ kind: "select", options: detailed, answer: "Yes, in Example City", cited: [level], today: TODAY })).toBe("unsupported option detail");
  });
});
