import { describe, expect, it } from "vitest";

import {
  answerKindFor,
  checkboxAnswer,
  genericSaveBlocker,
  matchOfferedOption,
  normalizeAnswerText,
  normalizeQuestionText,
  notSavedReasonText,
  questionAnswerNotSavedReasonSchema,
  isWorkdayRequiredErrorText,
  isWorkdayRequiredFieldPause,
  isWorkdaySafeguardHaltPause,
  isWorkdaySignatureDateErrorPause,
  questionReuseBlocked,
  questionSaveBlocker,
  WORKDAY_REQUIRED_QUESTION_PREFIX,
  workdayErrorLabelAnswerKey,
  workdayRequiredFieldLabel
} from "@internship-agent/domain";

// Question memory keys are exact: these cases pin what counts as "the same question".
describe("question-memory normalization", () => {
  it("treats case, punctuation, and a trailing required marker as the same question", () => {
    expect(normalizeQuestionText("Do you have experience with Python? *"))
      .toBe(normalizeQuestionText("do you have experience with python"));
    expect(normalizeQuestionText("Do you have experience with Python? *")).toBe("do you have experience with python");
  });

  it("drops trailing (optional), (required), - required, and repeated * markers", () => {
    expect(normalizeQuestionText("Python experience (Optional)")).toBe("python experience");
    expect(normalizeQuestionText("Python experience (required)")).toBe("python experience");
    expect(normalizeQuestionText("Years of experience - required")).toBe("years of experience");
    expect(normalizeQuestionText("Years of experience * *")).toBe("years of experience");
    expect(normalizeQuestionText("Years of experience (optional) *")).toBe("years of experience");
  });

  it("keeps a required that is part of the question", () => {
    expect(normalizeQuestionText("Is a visa required for travel")).toBe("is a visa required for travel");
  });

  it("removes accents and collapses whitespace", () => {
    expect(normalizeQuestionText("Résumé gaps?")).toBe("resume gaps");
    expect(normalizeQuestionText("  Which   tools\n do you   use?  ")).toBe("which tools do you use");
  });

  it("is idempotent", () => {
    for (const text of ["Do you have experience with Python? *", "Résumé gaps?", "C++ or C#? (optional)", "Years - required"]) {
      const once = normalizeQuestionText(text);
      expect(normalizeQuestionText(once)).toBe(once);
      expect(normalizeAnswerText(normalizeAnswerText(text))).toBe(normalizeAnswerText(text));
    }
  });

  it("keeps C++ and C# apart from C", () => {
    expect(normalizeQuestionText("Experience with C++?")).not.toBe(normalizeQuestionText("Experience with C?"));
    expect(normalizeQuestionText("Experience with C#?")).not.toBe(normalizeQuestionText("Experience with C?"));
    expect(normalizeQuestionText("Experience with C#?")).not.toBe(normalizeQuestionText("Experience with C++?"));
    expect(normalizeAnswerText("C++")).toBe("c plus plus");
    expect(normalizeAnswerText("C#")).toBe("c sharp");
  });
});

describe("exact option matching", () => {
  it("matches exactly one option by normalized text", () => {
    expect(matchOfferedOption(["Yes", "No"], "yes")).toBe("Yes");
    expect(matchOfferedOption(["Yes", "No"], " NO. ")).toBe("No");
  });

  it("never matches a similar option, several options, nothing, or an empty answer", () => {
    expect(matchOfferedOption(["Yes, 2+ years", "No"], "Yes")).toBeNull();
    expect(matchOfferedOption(["Yes", "yes."], "YES")).toBeNull();
    expect(matchOfferedOption([], "Yes")).toBeNull();
    expect(matchOfferedOption(["Yes", "No"], "")).toBeNull();
    expect(matchOfferedOption(["Yes", "No"], "?!")).toBeNull();
  });

  it("reads checkbox answers as yes or no only", () => {
    for (const yes of ["yes", "Y", "true", "checked", "Agree", "I agree"]) expect(checkboxAnswer(yes)).toBe("Yes");
    for (const no of ["no", "N", "false", "unchecked"]) expect(checkboxAnswer(no)).toBe("No");
    expect(checkboxAnswer("maybe")).toBeNull();
    expect(checkboxAnswer("")).toBeNull();
  });

  it("stores select, radio, and checkbox answers as options", () => {
    expect(answerKindFor("select")).toBe("option");
    expect(answerKindFor("radio")).toBe("option");
    expect(answerKindFor("checkbox")).toBe("option");
    expect(answerKindFor("text")).toBe("text");
    expect(answerKindFor(undefined)).toBe("text");
  });
});

describe("never-save rules", () => {
  const base = { fieldId: "q", fieldKind: "text" as const };
  const reason = (label: string, extra: Partial<Parameters<typeof genericSaveBlocker>[0]> = {}) =>
    genericSaveBlocker({ ...base, label, ...extra });

  it("never saves a question naming the posting's company", () => {
    expect(reason("Have you used Northstar Systems products before?", { companyName: "Northstar Systems Inc." })).toBe("company_named");
  });

  it("never saves why, interest, and motivation questions", () => {
    expect(reason("Why this internship?")).toBe("why_interest");
    expect(reason("What interests you about the role?")).toBe("why_interest");
    expect(reason("What motivates you to apply?")).toBe("why_interest");
  });

  it("never saves employer- or role-specific questions", () => {
    expect(reason("Have you applied to this company before?")).toBe("company_specific");
    expect(reason("What are your salary expectations?")).toBe("company_specific");
    expect(reason("Were you referred by an employee?")).toBe("company_specific");
  });

  it("never saves consents and acknowledgements", () => {
    expect(reason("I acknowledge the privacy policy", { fieldKind: "checkbox" })).toBe("consent");
  });

  it("never saves sensitive questions", () => {
    expect(reason("Your favorite tools", { sensitive: true })).toBe("sensitive");
    expect(reason("Date of birth")).toBe("sensitive");
    expect(reason("Are you a U.S. citizen?", { fieldKind: "select" })).toBe("sensitive");
    // (Track 82) LGBTQ+ membership and "Latine" wordings are self-identification too.
    expect(reason("LGBTQIA+ identity")).toBe("sensitive");
    expect(reason("Are you Latine?")).toBe("sensitive");
    // (Track 82, round 3) Plural "veterans" wordings too.
    expect(reason("Are you affiliated with a veterans group?")).toBe("sensitive");
  });

  it("never saves contact details", () => {
    expect(reason("Backup address", { fieldKind: "email" })).toBe("contact");
    expect(reason("Mobile number")).toBe("contact");
  });

  it("(Track 88) reads a contact word inside a company name, a role, or a channel as no contact question", () => {
    expect(reason("Have you previously been employed with Fixture-Mobile USA or Mint Fixture Mobile?")).not.toBe("contact");
    expect(reason("Please rank the following roles in order of preference: Associate Software Engineer, Associate Mobile Engineer", { fieldKind: "textarea" })).toBe("essay");
    expect(reason("Fixture OnDemand: Do you have access to an internet connected device with a camera and microphone? You may be invited to complete a recorded video via email.")).not.toBe("contact");
    expect(reason("I understand that next steps will be sent via email and I have marked the sender address above as safe.")).toBe("consent");
    for (const label of ["Mobile", "Mobile Phone", "Cell Phone", "Email", "Confirm Email", "Please provide your university email address.", "Primary Mobile", "Home-Phone"]) {
      expect(reason(label), label).toBe("contact");
    }
  });

  it("never saves coursework or course questions", () => {
    expect(questionSaveBlocker({ label: "Which online courses have you completed?", fieldId: "q" })).toBe("coursework");
    expect(questionSaveBlocker({ label: "Relevant coursework", fieldId: "q" })).toBe("coursework");
    expect(questionSaveBlocker({ label: "Do you have experience with Python?", fieldId: "q" })).toBeNull();
  });

  it("never saves essays, voice-draft pauses, or long answers", () => {
    expect(reason("Anything else?", { fieldKind: "textarea" })).toBe("essay");
    expect(reason("Your strongest tool", { hasDraft: true })).toBe("essay");
    expect(reason("Your strongest tool", { answer: "x".repeat(201) })).toBe("essay");
    expect(reason("Your strongest tool", { answer: "x".repeat(200) })).toBeNull();
    expect(reason("Describe a project you are proud of")).toBe("essay");
  });

  it("never saves Workday error reports, uploads, safeguards, or wordless questions and answers", () => {
    expect(genericSaveBlocker({ label: "Errors", fieldId: "My Information::workday-errors" })).toBe("workday_error");
    // Per-error Workday pauses carry Workday's text in their labels; their answers are for the run only.
    expect(genericSaveBlocker({ label: "Phone: The field Phone is required and must have a value.", fieldId: "My Information::workday-error::formField-phone" })).toBe("workday_error");
    expect(genericSaveBlocker({ label: "My Information: Something went wrong.", fieldId: "My Information::workday-error-2" })).toBe("workday_error");
    expect(genericSaveBlocker({ label: "Preferred phone label", fieldId: "My Information::formField-phone" })).not.toBe("workday_error");
    expect(reason("Portfolio", { upload: true })).toBe("upload");
    expect(reason("Portfolio", { fieldKind: "file" })).toBe("upload");
    expect(reason("Portfolio", { safeguard: true })).toBe("safeguard");
    expect(reason("???")).toBe("not_reusable");
    expect(reason("Your strongest tool", { answer: "?!" })).toBe("not_reusable");
  });

  it("saves generic questions", () => {
    expect(reason("Do you have experience with Python?", { fieldKind: "select", answer: "Yes" })).toBeNull();
    expect(reason("Which programming languages do you use most?", { answer: "Python, TypeScript" })).toBeNull();
  });

  it("refuses reuse on the same rules", () => {
    expect(questionReuseBlocked({ id: "q", label: "Do you have experience with Python?", kind: "select" }, "Northstar Systems")).toBe(false);
    expect(questionReuseBlocked({ id: "q", label: "Have you used Northstar Systems products?", kind: "select" }, "Northstar Systems")).toBe(true);
    expect(questionReuseBlocked({ id: "q", label: "Why us?", kind: "text" }, null)).toBe(true);
    expect(questionSaveBlocker({ label: "Do you have experience with Python?", fieldId: "q" })).toBeNull();
  });

  it("explains every reason without an answer", () => {
    for (const key of questionAnswerNotSavedReasonSchema.options) expect(notSavedReasonText(key).length).toBeGreaterThan(5);
  });
});

// (Track 122) The labels below are the real held runs' question text (2026-11-28 and 2026-11-30); no candidate answer appears.
describe("Workday safeguard-halt echo pauses (Track 185)", () => {
  const HALT = "Workday could not save Application Questions: A safeguard challenge appeared on Application Questions.";

  it("recognizes only the single (Workday errors) pause made from the walk's safeguard halt", () => {
    expect(isWorkdaySafeguardHaltPause({ fieldId: "Application Questions::workday-errors", question: HALT })).toBe(true);
    expect(isWorkdaySafeguardHaltPause({ fieldId: "Application Questions::workday-errors", question: `  ${HALT.replace(": ", ":\n ")} ` })).toBe(true);
    expect(isWorkdaySafeguardHaltPause({
      fieldId: "Application Questions::workday-errors", question: "Workday could not save Application Questions: A safeguard challenge appeared on My Information."
    })).toBe(false);
    expect(isWorkdaySafeguardHaltPause({ fieldId: "Application Questions::workday-errors", question: "Workday could not save Application Questions: Select a value." })).toBe(false);
    expect(isWorkdaySafeguardHaltPause({ fieldId: "Application Questions::workday-error::formField-x", question: HALT })).toBe(false);
    expect(isWorkdaySafeguardHaltPause({ fieldId: "Application Questions::workday-errors", question: null })).toBe(false);
  });
});

describe("Workday required-field error pauses (Track 122)", () => {
  const SGE = "Have you ever served as a “Special Government Employee”? (A Special Government Employee is an employee of a private sector organization who is assigned to a federal agency or who is part of the Information Technology Exchange Program (“ITEP”))";

  it("recognizes Workday's words for a required field left empty", () => {
    expect(isWorkdayRequiredErrorText("The field What is your desired compensation? is required and must have a value.")).toBe(true);
    expect(isWorkdayRequiredErrorText("Value required in field")).toBe(true);
    expect(isWorkdayRequiredErrorText("This field is required.")).toBe(true);
    expect(isWorkdayRequiredErrorText("  This field is required\n and must have a value. ")).toBe(true);
    expect(isWorkdayRequiredErrorText("Select a value.")).toBe(false);
    expect(isWorkdayRequiredErrorText("Something went wrong.")).toBe(false);
  });

  it("reads the field's own label from the five held runs' old-shape pauses", () => {
    expect(workdayRequiredFieldLabel({
      fieldId: "Application Questions 1 of 2::workday-error::formField-b165a1c01a8510013fa5bf3b11f10002",
      label: "What are your annual salary expectations?: The field What are your annual salary expectations? is required and must have a value."
    })).toBe("What are your annual salary expectations?");
    expect(workdayRequiredFieldLabel({
      fieldId: "Application Questions::workday-error::formField-ded8cb16da7310017a52dbdc6c020005",
      label: "What is your desired compensation?: The field What is your desired compensation? is required and must have a value."
    })).toBe("What is your desired compensation?");
    expect(workdayRequiredFieldLabel({
      fieldId: "Self Identify::workday-error::formField-dateSignedOn", label: "Date: Value required in field", question: "Date: Value required in field"
    })).toBe("Date");
    const clipped = `${SGE}: The field Have you ever served as a “Special Governmen…`;
    expect(clipped).toHaveLength(300);
    expect(workdayRequiredFieldLabel({
      fieldId: "Application Questions::workday-error::formField-57a91a094e20101cb6967e9ff4ad0000", label: clipped
    })).toBe(SGE);
    expect(workdayRequiredFieldLabel({
      fieldId: "Application Questions 1 of 2::workday-error-1",
      label: "What locations are you open to relocating to?: The field What locations are you open to relocating to? is required and must have a value.",
      question: "Workday could not save Application Questions 1 of 2: What locations are you open to relocating to?: The field What locations are you open to relocating to? is required and must have a value."
    })).toBe("What locations are you open to relocating to?");
  });

  it("reads a new-shape pause's label as the field's own", () => {
    expect(workdayRequiredFieldLabel({
      fieldId: "My Information::workday-error::formField-phoneExtension", label: "Phone Extension",
      question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}The field Phone Extension is required and must have a value.`
    })).toBe("Phone Extension");
    expect(isWorkdayRequiredFieldPause({ fieldId: "My Information::workday-error::formField-phoneExtension", label: "Phone Extension", question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}Value required in field` })).toBe(true);
  });

  it("is null for any other error, an upload, the one-pause report, and a non-Workday pause", () => {
    expect(workdayRequiredFieldLabel({ fieldId: "My Information::workday-error::formField-phoneType", label: "Phone Device Type: Select a value." })).toBeNull();
    expect(workdayRequiredFieldLabel({ fieldId: "My Information::workday-error-2", label: "My Information: Something went wrong.", question: "Workday could not save My Information: Something went wrong." })).toBeNull();
    expect(workdayRequiredFieldLabel({
      fieldId: "My Experience::workday-error::formField-resume", label: "Resume/CV: The field Resume/CV is required and must have a value.", upload: true
    })).toBeNull();
    expect(workdayRequiredFieldLabel({ fieldId: "My Information::workday-errors", label: "My Information (Workday errors)", question: "Workday could not save My Information: The field X is required and must have a value." })).toBeNull();
    expect(workdayRequiredFieldLabel({ fieldId: "formField-salary", label: "Salary: The field Salary is required and must have a value." })).toBeNull();
    expect(workdayRequiredFieldLabel({ fieldId: "My Information::workday-error::formField-x", label: "Phone Extension", question: "Phone Extension" })).toBeNull();
    expect(isWorkdayRequiredFieldPause({ fieldId: "My Information::workday-error::formField-phoneType", label: "Phone Device Type: Select a value." })).toBe(false);
  });

  it("never reads the CC-305 signature date's Workday error pause as the candidate's question (Track 135)", () => {
    const dateError = {
      fieldId: "Self Identify::workday-error::formField-dateSignedOn", label: "Date",
      question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}The field Date is required and must have a value.`
    };
    expect(isWorkdayRequiredFieldPause(dateError)).toBe(false);
    expect(isWorkdayRequiredFieldPause({ fieldId: "Self Identify::workday-error::formField-dateSignedOn", label: "Date: Value required in field" })).toBe(false);
    expect(workdayRequiredFieldLabel(dateError)).toBe("Date");
    expect(isWorkdayRequiredFieldPause({ fieldId: "Self Identify::formField-dateSignedOn", label: "Date", question: "Date" })).toBe(false);
    expect(isWorkdayRequiredFieldPause({
      fieldId: "My Information::workday-error::formField-phoneExtension", label: "Phone Extension",
      question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}The field Phone Extension is required and must have a value.`
    })).toBe(true);
  });

  it("names only the CC-305 signature date's Workday error pause (Track 136)", () => {
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "Self Identify::workday-error::formField-dateSignedOn" })).toBe(true);
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "Self Identify::formField-dateSignedOn" })).toBe(false);
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "My Information::workday-error::formField-phoneType" })).toBe(false);
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "Self Identify::workday-error-1" })).toBe(false);
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "Self Identify::workday-error::formField-dateSignedOnExtra" })).toBe(false);
    expect(isWorkdaySignatureDateErrorPause({ fieldId: "Self Identify::workday-errors" })).toBe(false);
  });

  it("keys an unattributed pause's answer by its step and the field's normalized label", () => {
    expect(workdayErrorLabelAnswerKey("Application Questions 1 of 2", "What locations are you open to relocating to?*"))
      .toBe(`Application Questions 1 of 2::workday-error-label::${normalizeQuestionText("what locations are you open to relocating to")}`);
  });
});
