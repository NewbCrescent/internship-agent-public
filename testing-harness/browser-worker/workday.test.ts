import { describe, expect, it } from "vitest";

import {
  classifyWorkdayAccountMessage,
  FieldUnfillable,
  isGenericUploadLabel,
  isWorkdayClosedPostingText,
  isWorkdayLoadFailure,
  isWorkdayMaintenancePage,
  isWorkdayRateLimited,
  isWorkdayUploadStatus,
  markWorkdayResumeUpload,
  newWorkdayVerifyNotice,
  pickHearAboutOption,
  planAutofill,
  redrawnPromptSubList,
  retypeDigitsOnly,
  TYPED_MULTI_SELECT_OPTIONAL_REASON,
  workdayBoxKeptOnlyDigits,
  workdayErrorFieldIds,
  workdayErrorPauses,
  workdayResumeAttached,
  workdayUploadSectionRole,
  workdayUploadSections,
  workdayUploadState,
  WORKDAY_RECOVERY_PATTERNS,
  WORKDAY_TEXT_NOT_KEPT_REASON,
  type FieldResolution,
  type WorkdayPageError
} from "@internship-agent/browser";
import { browserSessionSchema, parseWorkdayUrl, PAUSE_OPTIONS_MAX, pauseRecordSchema, WORKDAY_REQUIRED_QUESTION_PREFIX, workdaySiteKey, type BrowserField, type FillDecision, type RecognizedForm } from "@internship-agent/domain";

const FORM: RecognizedForm = {
  url: "https://fixture.wd1.myworkdayjobs.com/External/job/x/apply",
  title: "Apply",
  fields: [
    { id: "formField-legalName--firstName", label: "First Name", kind: "text", required: true },
    { id: "formField-phoneExtension", label: "Phone Extension", kind: "text", required: false },
    { id: "formField-phoneType", label: "Phone Device Type", kind: "select", required: true, options: ["Home", "Mobile"] },
    { id: "formField-phoneNumber", label: "Phone Number", kind: "tel", required: true }
  ]
};
const fieldError = (fieldId: string, label: string, text: string): WorkdayPageError => ({ fieldId, label, text, source: "field" });
const bannerError = (text: string): WorkdayPageError => ({ fieldId: null, label: null, text, source: "banner" });

describe("Workday career sites", () => {
  it("parses tenant, site, and job path with or without a locale", () => {
    expect(parseWorkdayUrl("https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Cambridge/Intern_R123?utm_source=x"))
      .toEqual({ host: "philips.wd3.myworkdayjobs.com", tenant: "philips", site: "jobs-and-careers", jobPath: "Cambridge/Intern_R123" });
    expect(parseWorkdayUrl("https://ngc.wd1.myworkdayjobs.com/Northrop_Grumman_External_Site/job/US-VA/Intern_R1"))
      .toMatchObject({ site: "Northrop_Grumman_External_Site", jobPath: "US-VA/Intern_R1" });
    expect(parseWorkdayUrl("https://ngc.wd1.myworkdayjobs.com/en-US/External")).toMatchObject({ site: "External", jobPath: null });
    for (const url of ["https://ngc.wd1.myworkdayjobs.com.example.test/External/job/x", "http://ngc.wd1.myworkdayjobs.com/External/job/x",
      "https://jobs.lever.co/beacon/1", "not a url"]) expect(parseWorkdayUrl(url), url).toBeNull();
  });

  it("keys sessions per site and accepts only Handshake or Workday site keys", () => {
    const key = workdaySiteKey({ host: "ngc.wd1.myworkdayjobs.com", site: "External" });
    expect(key).toBe("workday:ngc.wd1.myworkdayjobs.com/External");
    const session = { status: "connected", detail: "Signed in.", checkedAt: "2026-09-24T00:00:00.000Z" };
    expect(browserSessionSchema.parse({ ...session, site: key }).site).toBe(key);
    expect(browserSessionSchema.parse({ ...session, site: "handshake" }).site).toBe("handshake");
    for (const site of ["workday:example.test/External", "lever", "workday:ngc.wd1.myworkdayjobs.com/"]) {
      expect(() => browserSessionSchema.parse({ ...session, site }), site).toThrow();
    }
  });

  it("reads Workday's account messages after a create or sign-in submit", () => {
    expect(classifyWorkdayAccountMessage("create", "An account already exists for this email address.")).toBe("exists");
    expect(classifyWorkdayAccountMessage("create", "Password must contain at least 8 characters and a special character.")).toBe("password-refused");
    expect(classifyWorkdayAccountMessage("create", "We sent an email to verify your account.")).toBe("verify-email");
    // The create form's own "Verify New Password" label is not a verification step.
    expect(classifyWorkdayAccountMessage("create", "Verify New Password")).toBeNull();
    expect(classifyWorkdayAccountMessage("create", "You must accept the terms and conditions.")).toBeNull();
    expect(classifyWorkdayAccountMessage("sign-in", "Wrong email address or password.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("sign-in", "The password you entered is incorrect.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("sign-in", "We couldn't find an account with that email.")).toBe("no-account");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account is locked after too many failed attempts.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Please verify your account before signing in.")).toBe("verify-email");
    expect(classifyWorkdayAccountMessage("sign-in", "Please verify you are human.")).toBe("captcha");
    expect(classifyWorkdayAccountMessage("create", "I'm not a robot")).toBe("captcha");
    expect(classifyWorkdayAccountMessage("sign-in", "Enter website. This input is for robots only, do not enter if you're human.")).toBeNull();
    expect(classifyWorkdayAccountMessage("create", "Enter website. This input is for robots only, do not enter if you're human.")).toBeNull();
    expect(classifyWorkdayAccountMessage("sign-in", "Welcome back")).toBeNull();
    // Workday's generic sign-in failure only hedges a lock: a refused sign-in (11 tenants, 2026-11-25).
    expect(classifyWorkdayAccountMessage("sign-in", "You may have entered the wrong email address or password or your account might be locked.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("sign-in", "The email address or password you entered is incorrect, or your account may be locked.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account might be locked, or you may have entered the wrong password.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account has been locked.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Too many failed sign-in attempts. Try again later.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account has been temporarily disabled.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account has been locked. You may have entered the wrong email address or password or your account might be locked.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Your account may be locked.")).toBe("locked");
    expect(classifyWorkdayAccountMessage("sign-in", "Verify your account before you sign in or request a verification email.")).toBe("verify-email");
  });

  it("reads Workday's neutral password-reset notice as a sent request (five hosts' alert, 2026-11-29)", () => {
    const { SENT, REFUSED } = WORKDAY_RECOVERY_PATTERNS;
    const notice = "You will receive an email with instructions to reset your password if an account exists for this email address.";
    expect(SENT.test(notice)).toBe(true);
    expect(REFUSED.test(notice)).toBe(false);
    expect(SENT.test("If an account exists for this email address, we sent you a link to reset your password.")).toBe(true);
    expect(REFUSED.test("Failed to initiate password reset, please contact administrator")).toBe(true);
    // The Forgot Password form's own labels are not an answer.
    for (const label of ["Forgot Password", "Email Address*", "Reset Password", "Already have an account?Sign In"]) expect(SENT.test(label), label).toBe(false);
  });

  it("reads Workday's password-reset success wordings, never the reset page's heading or button (Track 108)", () => {
    const { DONE } = WORKDAY_RECOVERY_PATTERNS;
    for (const text of [
      "Your password has been reset.",
      "Your password was successfully changed",
      "Password reset successful",
      "Password changed successfully",
      "Your password has been reset once more."
    ]) expect(DONE.test(text), text).toBe(true);
    for (const text of [
      "Reset Password",
      "New Password*",
      "Verify New Password*",
      "Password Reset",
      "Forgot Password",
      "Reset your password for your candidate account"
    ]) expect(DONE.test(text), text).toBe(false);
  });

  it("reads a not-verified account as the verification step, even when the message mentions the password", () => {
    expect(classifyWorkdayAccountMessage("sign-in", "Your account has not been verified. Verify your email, then sign in with your password.")).toBe("verify-email");
    expect(classifyWorkdayAccountMessage("create", "We sent an email to verify your account. Sign in with your password once it is verified.")).toBe("verify-email");
    expect(classifyWorkdayAccountMessage("sign-in", "Wrong email address or password.")).toBe("wrong-password");
    expect(classifyWorkdayAccountMessage("create", "Verify New Password")).toBeNull();
  });

  it("finds a verification notice that appeared after the submit, not one that was already there", () => {
    const form = "Sign In Email Address* Password* Sign In Create Account";
    const honeypot = "Enter website. This input is for robots only, do not enter if you're human.";
    const notice = "Your account has not been verified. Check your email for the verification link.";
    expect(newWorkdayVerifyNotice(form, `${form} ${notice}`)).toBe(true);
    expect(newWorkdayVerifyNotice(`${form} ${honeypot}`, `${form} ${honeypot} ${notice}`)).toBe(true);
    expect(newWorkdayVerifyNotice(`${form} ${notice}`, `${form} ${notice}`)).toBe(false);
    expect(newWorkdayVerifyNotice(form, `${form} ${honeypot}`)).toBe(false);
    expect(newWorkdayVerifyNotice("Create Account", "Email Address Password Verify New Password Create Account")).toBe(false);
  });

  it("turns each Workday error into its own pause, without the banner's duplicates", () => {
    const pauses = workdayErrorPauses("My Information", FORM, [
      fieldError("formField-phoneExtension", "Phone Extension", "The field Phone Extension is required and must have a value."),
      bannerError("Phone Extension: The field Phone Extension is required and must have a value.")
    ]);
    // (Track 122) A required-value error is the candidate's question: the field's own label, Workday's text in the question.
    expect(pauses).toEqual([{
      fieldId: "workday-error::formField-phoneExtension",
      label: "Phone Extension",
      question: `${WORKDAY_REQUIRED_QUESTION_PREFIX}The field Phone Extension is required and must have a value.`,
      suggestedKey: null, suggestedScope: null, safeguard: false, sensitive: false, upload: false,
      status: "open", answer: null, draft: null, fieldKind: "text"
    }]);
  });

  it("lists the form fields Workday's errors name, each once (Track 122)", () => {
    expect(workdayErrorFieldIds(FORM, [
      fieldError("formField-phoneExtension", "Phone Extension", "The field Phone Extension is required and must have a value."),
      bannerError("Phone Device Type: Select a value."),
      bannerError("Phone Extension: The field Phone Extension is required and must have a value."),
      fieldError("formField-phoneExtension", "Phone Extension", "Enter numbers only.")
    ])).toEqual(["formField-phoneExtension", "formField-phoneType"]);
    expect(workdayErrorFieldIds(FORM, [bannerError("Phone Number and Phone Extension do not match.")])).toEqual([]);
    expect(workdayErrorFieldIds(FORM, [fieldError("formField-jobTitle", "Job Title", "The field Job Title is required and must have a value.")])).toEqual([]);
    expect(workdayErrorFieldIds(FORM, [{ fieldId: null, label: "Phone Extension", text: "Phone Extension is required.", source: "field" }])).toEqual([]);
  });

  it("attributes a banner error to the one field it names, and keeps the field's options", () => {
    const [pause, ...rest] = workdayErrorPauses("My Information", FORM, [bannerError("Phone Device Type: Select a value.")]);
    expect(rest).toEqual([]);
    expect(pause).toMatchObject({
      fieldId: "workday-error::formField-phoneType", label: "Phone Device Type: Select a value.", fieldKind: "select", options: ["Home", "Mobile"]
    });
  });

  it("leaves an error naming several fields unattributed", () => {
    const pauses = workdayErrorPauses("My Information", FORM, [bannerError("Phone Number and Phone Extension do not match.")]);
    expect(pauses).toEqual([expect.objectContaining({
      fieldId: "workday-error-1",
      label: "My Information: Phone Number and Phone Extension do not match.",
      question: "Workday could not save My Information: Phone Number and Phone Extension do not match.",
      safeguard: false, sensitive: false, upload: false
    })]);
    expect(pauses[0]).not.toHaveProperty("fieldKind");
  });

  it("labels an error on a field the form does not list with the page's label", () => {
    const pauses = workdayErrorPauses("My Experience", FORM, [
      fieldError("formField-jobTitle", "Job Title", "The field Job Title is required and must have a value."),
      { fieldId: null, label: null, text: "Something went wrong.", source: "page" }
    ]);
    expect(pauses.map((pause) => [pause.fieldId, pause.label, pause.question])).toEqual([
      ["workday-error-1", "Job Title: The field Job Title is required and must have a value.",
        "Workday could not save My Experience: Job Title: The field Job Title is required and must have a value."],
      ["workday-error-2", "My Experience: Something went wrong.", "Workday could not save My Experience: Something went wrong."]
    ]);
  });

  it("drops an unattributed error that repeats an attributed one, and caps the pauses at 10", () => {
    const repeated = workdayErrorPauses("My Information", FORM, [
      fieldError("formField-legalName--firstName", "First Name", "This field is required."),
      { fieldId: null, label: null, text: "this field is required.", source: "page" },
      bannerError("Errors found: this field is required.")
    ]);
    expect(repeated.map((pause) => pause.fieldId)).toEqual(["workday-error::formField-legalName--firstName"]);
    const many = workdayErrorPauses("My Information", FORM, Array.from({ length: 14 }, (_, index) => bannerError(`Unknown problem ${index + 1}.`)));
    expect(many).toHaveLength(10);
    expect(many.at(-1)?.fieldId).toBe("workday-error-10");
  });

  it("caps attributed error pause options at PAUSE_OPTIONS_MAX and satisfies pauseRecordSchema", () => {
    const longForm: RecognizedForm = {
      url: FORM.url,
      title: FORM.title,
      fields: [
        {
          id: "formField-school",
          label: "School",
          kind: "select",
          required: true,
          options: Array.from({ length: PAUSE_OPTIONS_MAX + 50 }, (_, index) => `School ${index + 1}`)
        }
      ]
    };
    const [pause, ...rest] = workdayErrorPauses("My Experience", longForm, [
      fieldError("formField-school", "School", "Select a value.")
    ]);
    expect(rest).toEqual([]);
    expect(pause?.options).toHaveLength(PAUSE_OPTIONS_MAX);
    expect(() => pauseRecordSchema.parse(pause)).not.toThrow();
  });

  it("recognizes Workday's closed-posting text only", () => {
    expect(isWorkdayClosedPostingText("The page you are looking for doesn't exist.")).toBe(true);
    expect(isWorkdayClosedPostingText("The page you are looking for doesn’t exist.")).toBe(true);
    expect(isWorkdayClosedPostingText("\n  The page you are\n looking for\tdoesn't   exist.\nSearch for Jobs")).toBe(true);
    expect(isWorkdayClosedPostingText("This job posting is no longer available")).toBe(true);
    expect(isWorkdayClosedPostingText("Something went wrong. Please try again.")).toBe(false);
    expect(isWorkdayClosedPostingText("Search for Jobs")).toBe(false);
    expect(isWorkdayClosedPostingText("")).toBe(false);
  });

  it("reads Workday's planned-maintenance page by its address or its words (Track 97)", () => {
    expect(isWorkdayMaintenancePage("https://community.workday.com/maintenance-page", "")).toBe(true);
    expect(isWorkdayMaintenancePage(
      "https://fixture.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Software-Intern_R1",
      "English\nWorkday is currently unavailable.\nWorkday is performing planned maintenance during the following period:"
    )).toBe(true);
    expect(isWorkdayMaintenancePage("https://fixture.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Maintenance-Technician-Intern_R2", "Maintenance Technician Intern\nApply")).toBe(false);
    expect(isWorkdayMaintenancePage("https://community.workday.com/s/article/123", "")).toBe(false);
    expect(isWorkdayMaintenancePage("not a url", "The page you are looking for doesn't exist.")).toBe(false);
  });

  it("reads Workday's HTTP 429 only from the career site's own host (Track 129)", () => {
    const jobPage = "https://fixture.wd5.myworkdayjobs.com/External/job/Austin-TX/Software-Intern_R1";
    const approot = "https://fixture.wd5.myworkdayjobs.com/wday/cxs/fixture/External/approot";
    expect(isWorkdayRateLimited(jobPage, [approot])).toBe(true);
    expect(isWorkdayRateLimited("https://FIXTURE.wd5.myworkdayjobs.com/External/job/Austin-TX/Software-Intern_R1/apply/applyManually", [approot])).toBe(true);
    expect(isWorkdayRateLimited(jobPage, ["https://prod-wd5.myworkdaycdn.com/wday/asset/x.js", "https://www.linkedin.com/talentwidgets/x"])).toBe(false);
    expect(isWorkdayRateLimited(jobPage, [])).toBe(false);
    expect(isWorkdayRateLimited("not a url", [approot])).toBe(false);
    expect(isWorkdayRateLimited("file:///tmp/workday-entry.html", ["file:///tmp/x"])).toBe(false);
  });

  it("reads a network-level request failure only from the career site's own host (Track 150)", () => {
    const jobPage = "https://fixture.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Software-Intern_R1/apply/applyManually";
    const panel = "https://fixture.wd5.myworkdayjobs.com/wday/calypso/cxs/account/fixture/External/authproviders?successRedirectUri=x";
    expect(isWorkdayLoadFailure(jobPage, [{ url: panel, errorText: "net::ERR_NETWORK_CHANGED" }])).toBe(true);
    expect(isWorkdayLoadFailure("https://FIXTURE.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Software-Intern_R1/apply/applyManually", [{ url: panel, errorText: "net::ERR_NETWORK_CHANGED" }])).toBe(true);
    expect(isWorkdayLoadFailure(jobPage, [{ url: panel, errorText: "net::ERR_INTERNET_DISCONNECTED" }])).toBe(true);
    expect(isWorkdayLoadFailure(jobPage, [
      { url: "https://prod-wd5.myworkdaycdn.com/wday/asset/x.js", errorText: "net::ERR_NETWORK_CHANGED" },
      { url: "https://www.linkedin.com/x", errorText: "net::ERR_NETWORK_CHANGED" }
    ])).toBe(false);
    expect(isWorkdayLoadFailure(jobPage, [{ url: panel, errorText: "net::ERR_ABORTED" }])).toBe(false);
    expect(isWorkdayLoadFailure(jobPage, [{ url: panel, errorText: "net::ERR_BLOCKED_BY_CLIENT" }])).toBe(false);
    expect(isWorkdayLoadFailure(jobPage, [{ url: panel, errorText: "" }])).toBe(false);
    expect(isWorkdayLoadFailure(jobPage, [])).toBe(false);
    expect(isWorkdayLoadFailure("not a url", [{ url: panel, errorText: "net::ERR_NETWORK_CHANGED" }])).toBe(false);
    expect(isWorkdayLoadFailure("file:///tmp/workday-entry.html", [{ url: "file:///tmp/x", errorText: "net::ERR_NETWORK_CHANGED" }])).toBe(false);
  });
});

describe("(Track 157) Workday's How Did You Hear About Us prompt on swib.wd12, eversource.wd1 and generalmotors.wd5", () => {
  // The top-level option lists the runs' pauses read (2026-12-01/02).
  const SWIB = ["Direct Source", "Other", "Referral", "Social Media", "Website"];
  const GM = [
    "Career Fair / Professional Organization Event",
    "Contacted by Company Recruiter",
    "Email / Newsletter",
    "GM.com Website",
    "GM Careers Website",
    "Internet Job Board / Job Search",
    "Referred by GM Employee",
    "University / College Recruiting / Campus Event",
    "Veteran Partner",
    "Workforce Development Partner"
  ];
  const EVERSOURCE = [
    "Advertising",
    "Campaigns",
    "Campus Campaign",
    "Consulting Services",
    "Industry Association",
    "Landing Pages",
    "Recruiting Event",
    "Recruitment Agency",
    "Referral",
    "Social Network",
    "Talent Acquisition Team",
    "Website"
  ];

  it("reads a shorter redrawn list that still names the clicked category as its sub-list (a child named like its category)", () => {
    expect(redrawnPromptSubList(SWIB, ["Other"], "Other")).toEqual(["Other"]);
  });

  it("reads nothing else as a redrawn sub-list", () => {
    expect(redrawnPromptSubList(SWIB, SWIB, "Other")).toEqual([]);
    expect(redrawnPromptSubList(SWIB, [], "Other")).toEqual([]);
    expect(redrawnPromptSubList(SWIB, ["Direct Source", "Referral"], "Other")).toEqual([]);
    expect(redrawnPromptSubList(SWIB, ["Other", "LinkedIn"], "Other")).toEqual([]);
  });

  // Refutes "the rule found no option to pick" (passes on the old code too): the rule answers each captured list.
  it("gives each captured top-level list an offered, non-referral answer", () => {
    expect(pickHearAboutOption(GM, "seed")).toBe("Internet Job Board / Job Search");
    expect(pickHearAboutOption(SWIB, "seed")).toBe("Other");
    const eversource = pickHearAboutOption(EVERSOURCE, "seed");
    expect(eversource).not.toBeNull();
    expect(EVERSOURCE).toContain(eversource);
    expect(eversource).not.toBe("Referral");
  });
});

describe("Workday's My Experience resume upload with a generic label (littelfuse.wd1, zoll.wd5, 2026-11-25)", () => {
  const upload = (id: string, label: string, required = true) => ({ id, label, kind: "file" as const, required });
  const form = (...fields: RecognizedForm["fields"]): RecognizedForm => ({ url: FORM.url, title: "Apply", fields });

  it("reads the one generic upload on My Experience as the resume upload, which receives the resume", () => {
    const marked = markWorkdayResumeUpload("My Experience", form(upload("formField-", "Upload a file (5MB max)")));
    expect(marked.fields[0]).toMatchObject({ id: "formField-", label: "Resume/CV", kind: "file", required: true });
    const plan = planAutofill(marked, { profile: {}, resolutions: new Map(), packageAnswers: [], variantId: "variant-1" });
    expect(plan.decisions[0]).toMatchObject({ fieldId: "formField-", action: "upload", basis: { kind: "variant", variantId: "variant-1" } });
    expect(plan.pauses).toEqual([]);
  });

  it("leaves other steps, two generic uploads, named documents, and an existing resume upload as read", () => {
    const generic = upload("formField-", "Upload a file (5MB max)");
    const other = form(generic);
    expect(markWorkdayResumeUpload("Application Questions", other)).toBe(other);
    const two = form(generic, upload("formField-other", "Upload files"));
    expect(markWorkdayResumeUpload("My Experience", two)).toBe(two);
    for (const label of ["Cover Letter", "Upload your transcript"]) {
      const named = form(upload("formField-", label));
      expect(markWorkdayResumeUpload("My Experience", named), label).toBe(named);
    }
    const withResume = form(upload("file-upload-input-ref", "Resume/CV", false), generic);
    expect(markWorkdayResumeUpload("My Experience", withResume)).toBe(withResume);
  });
});

describe("(Track 207) Workday's My Experience file drops read with their section headings (GDIT, Proofpoint, Camping World, 2026-11-30 to 2026-12-05)", () => {
  const upload = (id: string, label: string, required = true) => ({ id, label, kind: "file" as const, required });
  const form = (...fields: RecognizedForm["fields"]): RecognizedForm => ({ url: FORM.url, title: "Apply", fields });
  const plan = (marked: RecognizedForm) => planAutofill(marked, { profile: {}, resolutions: new Map(), packageAnswers: [], variantId: "variant-1" });
  const GENERIC = "Upload a file (5MB max)";

  it("reads Workday's drop-zone wording as generic upload wording, never a named document", () => {
    for (const label of [GENERIC, "Upload a file*", "or drag files here", "Drag and drop files here", "Drop files here or Select files", "Select files", "Attach files"]) {
      expect(isGenericUploadLabel(label), label).toBe(true);
    }
    for (const label of ["Cover Letter", "Upload your transcript", "Resume/CV", "Portfolio", "formField-"]) expect(isGenericUploadLabel(label), label).toBe(false);
  });

  it("tells resume, other-document, and unknown section headings apart", () => {
    for (const heading of ["Resume/CV", "Resume", "CV", "Curriculum Vitae", "Résumé"]) expect(workdayUploadSectionRole(heading), heading).toBe("resume");
    for (const heading of ["Cover Letter", "Transcript", "Unofficial Transcripts", "Portfolio", "Additional Documents", "Supporting Documents", "Writing Sample", "Other Attachments"]) {
      expect(workdayUploadSectionRole(heading), heading).toBe("other");
    }
    for (const heading of ["", undefined, null, "Attachments", "Skills", "Resume and Cover Letter"]) expect(workdayUploadSectionRole(heading), String(heading)).toBe("unknown");
  });

  it("gives the drop in the Resume/CV section the resume and leaves the Additional Documents drop as read (the four held runs' shape)", () => {
    const two = form(upload("formField-", GENERIC), upload("formField-~2", GENERIC, false));
    const marked = markWorkdayResumeUpload("My Experience", two, { sections: new Map([["formField-", "Resume/CV"], ["formField-~2", "Additional Documents"]]) });
    expect(marked.fields.map((field) => field.label)).toEqual(["Resume/CV", GENERIC]);
    const planned = plan(marked);
    expect(planned.decisions.map((decision) => [decision.fieldId, decision.action])).toEqual([["formField-", "upload"], ["formField-~2", "skip"]]);
    expect(planned.pauses).toEqual([]);
  });

  it("finds the resume drop second, after a required Cover Letter drop that keeps pausing", () => {
    const two = form(upload("formField-", GENERIC), upload("formField-~2", GENERIC, false));
    const marked = markWorkdayResumeUpload("My Experience", two, { sections: new Map([["formField-", "Cover Letter"], ["formField-~2", "Resume/CV"]]) });
    expect(marked.fields.map((field) => field.label)).toEqual([GENERIC, "Resume/CV"]);
    const planned = plan(marked);
    expect(planned.decisions.map((decision) => [decision.fieldId, decision.action])).toEqual([["formField-", "pause"], ["formField-~2", "upload"]]);
    expect(planned.pauses.map((pause) => pause.fieldId)).toEqual(["formField-"]);
  });

  it("takes the resume in a Resume/CV section even after an earlier step uploaded one", () => {
    const one = form(upload("formField-", GENERIC));
    expect(markWorkdayResumeUpload("My Experience", one, { sections: new Map([["formField-", "Resume/CV"]]), resumeAttached: true }).fields[0]?.label).toBe("Resume/CV");
  });

  it("gives the only unknown-section drop the resume unless an earlier step uploaded one", () => {
    const one = form(upload("formField-", GENERIC));
    expect(markWorkdayResumeUpload("My Experience", one, { sections: new Map([["formField-", "Attachments"]]) }).fields[0]?.label).toBe("Resume/CV");
    expect(markWorkdayResumeUpload("My Experience", one, { resumeAttached: true })).toBe(one);
    const beside = form(upload("formField-", GENERIC), upload("formField-~2", GENERIC, false));
    expect(markWorkdayResumeUpload("My Experience", beside, { sections: new Map([["formField-~2", "Additional Documents"]]) }).fields.map((field) => field.label))
      .toEqual(["Resume/CV", GENERIC]);
  });

  it("never gives the resume to a drop in another document's section, and leaves two unknown drops as read", () => {
    for (const heading of ["Cover Letter", "Transcript", "Portfolio", "Additional Documents"]) {
      const one = form(upload("formField-", GENERIC));
      expect(markWorkdayResumeUpload("My Experience", one, { sections: new Map([["formField-", heading]]) }), heading).toBe(one);
    }
    const two = form(upload("formField-", GENERIC), upload("formField-~2", GENERIC, false));
    expect(markWorkdayResumeUpload("My Experience", two, { sections: new Map() })).toBe(two);
    const withResume = form(upload("file-upload-input-ref", "Resume/CV", false), upload("formField-", GENERIC));
    expect(markWorkdayResumeUpload("My Experience", withResume, { sections: new Map([["formField-", "Resume/CV"]]) })).toBe(withResume);
  });

  it("counts only resume uploads as an attached resume, and keeps file drops' section headings by id", () => {
    const decision = (action: FillDecision["action"], basis: FillDecision["basis"]): FillDecision => ({ fieldId: "x", action, value: null, basis, reason: "r", pause: null });
    expect(workdayResumeAttached([decision("upload", { kind: "variant", variantId: "11111111-1111-4111-8111-111111111111" })])).toBe(true);
    expect(workdayResumeAttached([decision("upload", { kind: "base_resume", baseResumeId: "11111111-1111-4111-8111-111111111111" })])).toBe(true);
    expect(workdayResumeAttached([decision("upload", { kind: "candidate_document", documentId: "11111111-1111-4111-8111-111111111111" }), decision("skip", null)])).toBe(false);
    expect(workdayUploadSections([
      { tag: "input", type: "file", id: "formField-", label: GENERIC, section: "Resume/CV" },
      { tag: "input", type: "file", id: "formField-~2", label: GENERIC },
      { tag: "input", type: "text", id: "formField-city", label: "City", section: "Address" }
    ])).toEqual(new Map([["formField-", "Resume/CV"]]));
  });
});

describe("Workday's resume upload status (neogen.wd5, itw.wd5, littelfuse.wd1, Activision, zoll.wd5, 2026-11-25)", () => {
  it("reads the upload widget's status line as status, never as an error", () => {
    for (const text of ["resume.pdf loading", "resume.pdf successfully uploaded", "Successfully Uploaded!"]) expect(isWorkdayUploadStatus(text), text).toBe(true);
    for (const text of ["Your document can't be uploaded.", "The field Upload a file (5MB max) is required and must have a value."]) {
      expect(isWorkdayUploadStatus(text), text).toBe(false);
    }
  });

  it("tells a pending, loading, listed, uploaded, and refused upload apart", () => {
    const read = (text: string, alerts: string[] = [], progress = false) => workdayUploadState({ text, alerts, progress }, "resume.pdf");
    expect(read("Drop files here or Select files")).toEqual({ state: "pending", detail: null });
    expect(read("resume.pdf loading\nresume.pdf\n86.02 KB").state).toBe("loading");
    expect(read("resume.pdf\n86.02 KB", [], true).state).toBe("loading");
    expect(read("resume.pdf successfully uploaded\nresume.pdf\n86.02 KB\nSuccessfully Uploaded!").state).toBe("uploaded");
    expect(read("resume.pdf\n86.02 KB").state).toBe("shown");
    expect(read("Drop files here or Select files", ["Your document can't be uploaded."])).toEqual({ state: "failed", detail: "Your document can't be uploaded." });
    // A required-field error is not an upload failure.
    expect(read("resume.pdf\n86.02 KB", ["The field Upload a file (5MB max) is required and must have a value."]).state).toBe("shown");
  });
});

describe("(Track 174) Workday's skills prompt takes the saved answer's items", () => {
  const SKILLS: BrowserField = { id: "formField-skills", label: "Type to Add Skills", kind: "select", required: true, multiple: true, options: [] };
  const REMEMBERED_ANSWER = {
    status: "REMEMBERED_ANSWER",
    answerId: "00000000-0000-4000-8000-000000000174",
    answer: "Python; JavaScript; python",
    answerKey: "python javascript python",
    answerKind: "option"
  } as const;
  const decide = (field: BrowserField, answer: string = REMEMBERED_ANSWER.answer) => {
    const form: RecognizedForm = { url: FORM.url, title: "Apply", fields: [field] };
    const resolutions = new Map<string, FieldResolution>([[field.id, { ...REMEMBERED_ANSWER, answer }]]);
    return planAutofill(form, { profile: {}, resolutions, packageAnswers: [], variantId: "variant-1" }).decisions.find((entry) => entry.fieldId === field.id);
  };

  it("chooses each saved item, deduplicated, on a required prompt", () => {
    const { options: _omitted, ...withoutOptions } = SKILLS;
    for (const field of [SKILLS, withoutOptions]) {
      const decision = decide(field);
      expect(decision?.action).toBe("choose");
      expect(decision?.values).toEqual(["Python", "JavaScript"]);
      expect(decision?.value).toBe("Python; JavaScript");
      expect(decision?.basis).toEqual({ kind: "question_answer", answerId: REMEMBERED_ANSWER.answerId });
    }
  });

  it("leaves an optional prompt untouched", () => {
    const decision = decide({ ...SKILLS, required: false });
    expect(decision?.action).toBe("skip");
    expect(decision?.reason).toBe(TYPED_MULTI_SELECT_OPTIONAL_REASON);
    const shown = decide({ ...SKILLS, required: false, currentValue: "Zorblang" });
    expect(shown?.action).not.toBe("choose");
    expect(shown?.action === "skip" && shown.reason === TYPED_MULTI_SELECT_OPTIONAL_REASON).toBe(false);
  });

  it("pauses on an answer that is not a list, without echoing it", () => {
    const decision = decide(SKILLS, "None");
    expect(decision?.action).toBe("pause");
    expect(decision?.pause?.question).not.toContain("None");
  });

  it("keeps today's path for a prompt not read as multi-select, and for another site's list", () => {
    const { multiple: _flag, ...single } = SKILLS;
    expect(decide(single)?.action).toBe("pause");
    const other = decide({ ...SKILLS, id: "question_123" });
    expect(other?.action === "choose" && other.values !== undefined).toBe(false);
    expect(other?.action).toBe("pause");
  });
});

// Track 204 (2026-12-07), fixture: modelled. A numbers-only Workday questionnaire box and the salary rule's text answer;
// amounts are synthetic, never a candidate's saved value.
describe("Workday digits-only salary boxes (Track 204)", () => {
  const HOURLY_LABEL = "What hourly rate are you seeking?";
  const FIELD_ID = "primaryQuestionnaire--fixture-salary";
  const SALARY_BASIS = { kind: "fact", key: "salary_expectation", scope: "global" } as const;
  const formWith = (label: string): RecognizedForm => ({
    url: "https://fixture.wd1.myworkdayjobs.com/External/job/x/apply",
    title: "Apply",
    fields: [{ id: FIELD_ID, label, kind: "text", required: false }]
  });
  const decisionWith = (value: string, basis: FillDecision["basis"] = SALARY_BASIS): FillDecision => ({
    fieldId: FIELD_ID, action: "fill", value, basis, reason: "The salary rule's answer.", pause: null
  });
  const numbersOnlyPage = (acceptDigits = true) => {
    const calls: string[] = [];
    return {
      calls,
      page: {
        fillField: async (_field: BrowserField, value: string) => {
          calls.push(value);
          if (!acceptDigits || !/^\d+$/.test(value)) throw new FieldUnfillable(WORKDAY_TEXT_NOT_KEPT_REASON);
        }
      }
    };
  };
  const NOT_KEPT = [{ fieldId: FIELD_ID, reason: WORKDAY_TEXT_NOT_KEPT_REASON }];

  it("reads a box that kept only the digits of a text with letters as not kept", () => {
    expect(workdayBoxKeptOnlyDigits("$25–$30/hour", "2530")).toBe(true);
    expect(workdayBoxKeptOnlyDigits("$25/hour", "25")).toBe(true);
    expect(workdayBoxKeptOnlyDigits("123 Fixture St", "123")).toBe(true);
    expect(workdayBoxKeptOnlyDigits("Open to discussion", "")).toBe(false);
    expect(workdayBoxKeptOnlyDigits("25", "25")).toBe(false);
    expect(workdayBoxKeptOnlyDigits("(555) 555-0100", "5555550100")).toBe(false);
    expect(workdayBoxKeptOnlyDigits("Fixture City", "Fixture City")).toBe(false);
  });

  it("types one whole-dollar hourly amount as digits when the question asks for an hourly figure", async () => {
    const { page, calls } = numbersOnlyPage();
    const outcome = await retypeDigitsOnly(page, formWith(HOURLY_LABEL), [decisionWith("$25/hour")], NOT_KEPT);
    expect(outcome.unfilled).toEqual([]);
    expect([...outcome.retyped]).toEqual([[FIELD_ID, "25"]]);
    expect(calls).toEqual(["25"]);
  });

  it("holds a question naming no unit, a range, cents, or the no-pay text", async () => {
    for (const [label, value] of [
      ["What is your desired salary?", "$25/hour"],
      [HOURLY_LABEL, "$25–$30/hour"],
      [HOURLY_LABEL, "$25.50/hour"],
      [HOURLY_LABEL, "Open to discussion"]
    ] as const) {
      const { page, calls } = numbersOnlyPage();
      const outcome = await retypeDigitsOnly(page, formWith(label), [decisionWith(value)], NOT_KEPT);
      expect(outcome.unfilled, `${label} ${value}`).toEqual(NOT_KEPT);
      expect(outcome.retyped.size).toBe(0);
      expect(calls).toEqual([]);
    }
  });

  it("retypes only a salary-fact fill whose box did not keep the text", async () => {
    for (const basis of [{ kind: "profile", field: "salary" } as const, null]) {
      const { page, calls } = numbersOnlyPage();
      const outcome = await retypeDigitsOnly(page, formWith(HOURLY_LABEL), [decisionWith("$25/hour", basis)], NOT_KEPT);
      expect(outcome.unfilled).toEqual(NOT_KEPT);
      expect(calls).toEqual([]);
    }
    const other = [{ fieldId: FIELD_ID, reason: "the field did not respond in time" }];
    const { page, calls } = numbersOnlyPage();
    const outcome = await retypeDigitsOnly(page, formWith(HOURLY_LABEL), [decisionWith("$25/hour")], other);
    expect(outcome.unfilled).toEqual(other);
    expect(calls).toEqual([]);
  });

  it("keeps the original reason when the box rejects the digits too", async () => {
    const { page, calls } = numbersOnlyPage(false);
    const outcome = await retypeDigitsOnly(page, formWith(HOURLY_LABEL), [decisionWith("$25/hour")], NOT_KEPT);
    expect(outcome.unfilled).toEqual(NOT_KEPT);
    expect(outcome.retyped.size).toBe(0);
    expect(calls).toEqual(["25"]);
  });
});
