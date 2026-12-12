import { describe, expect, it } from "vitest";

import { DeterministicQuestionMapper } from "@internship-agent/agent";
import { postingQuestionContext } from "../../packages/agent/src/saved-answers";
import { OWN_PRONOUN_WORDINGS, THIRD_PARTY_PRONOUN_WORDINGS, UNLISTED_PRONOUN_WORDINGS } from "../browser-worker/pronoun-wordings";

const mapper = new DeterministicQuestionMapper();

describe("deterministic semantic question mapping", () => {
  it("maps relocation paraphrases to the same scoped key", async () => {
    const first = await mapper.map("Would you consider relocating to Seattle?");
    const second = await mapper.map("Are you willing to move to Seattle for this role?");
    expect(first).toMatchObject({ status: "MAPPED", key: "willing_to_relocate", scope: { kind: "location", name: "Seattle" } });
    expect(second).toMatchObject({ status: "MAPPED", key: "willing_to_relocate", scope: { kind: "location", name: "Seattle" } });
  });

  it("requires country context for consequential authorization facts", async () => {
    expect(await mapper.map("Are you legally authorized to work?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Are you legally authorized to work in the United States?")).toMatchObject({
      status: "MAPPED",
      key: "authorized_to_work",
      scope: { kind: "country", code: "US" }
    });
  });

  it("maps Ashby's short-titled visa support question to the scoped sponsorship need (Track 22)", async () => {
    expect(await mapper.map("Visa Support: Do you require any visa support to work in the U.S.?")).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Do you require any visa support?", { postingCountryCode: "us" })).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }, explanation: expect.stringContaining("the posting's country")
    });
    expect(await mapper.map("Do you require any visa support?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Does Fixture Robotics offer visa support?")).not.toMatchObject({ key: "requires_sponsorship" });
  });

  it("scopes generic sponsorship and authorization questions to the posting's one country", async () => {
    const sponsorship = [
      "Will you now or in the future require sponsorship for employment visa status (e.g. F-1 STEM OPT, H-1B, TN, E-3…)",
      "Will you require future sponsorship?",
      "We are unable to provide sponsorship for this position. Will you require sponsorship for this internship?"
    ];
    for (const question of sponsorship) {
      expect(await mapper.map(question, { postingCountryCode: "US" }), question).toMatchObject({
        status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
      });
      expect(await mapper.map(question), question).toMatchObject({ status: "AMBIGUOUS" });
    }
    const authorization = "Are you legally authorized to work in the location of this job?";
    const mapped = await mapper.map(authorization, { postingCountryCode: "US" });
    expect(mapped).toMatchObject({ status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" } });
    expect(mapped.status === "MAPPED" && mapped.explanation).toContain("the posting's country");
    expect(await mapper.map(authorization)).toMatchObject({ status: "AMBIGUOUS" });
    // The question's own country wins over the posting's.
    expect(await mapper.map("Are you legally authorized to work in Canada?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "CA" }
    });
    // A lowercase posting country is read as its code.
    expect(await mapper.map("Will you require future sponsorship?", { postingCountryCode: "us" })).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
  });

  it("reads \"legally eligible to work\" as work authorization, never a government, export-control, or clearance question", async () => {
    expect(await mapper.map("Are you legally eligible to work in the country you are applying for?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Are you legally eligible to work in Canada?")).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "CA" }
    });
    expect(await mapper.map("Are you legally eligible to work in the country you are applying for?")).toMatchObject({ status: "AMBIGUOUS" });
    for (const question of [
      "Are you eligible to work on export-controlled projects?",
      "Are you legally eligible to work on U.S. government contracts?"
    ]) {
      const mapped = await mapper.map(question, { postingCountryCode: "US" });
      expect(mapped.status === "MAPPED" ? mapped.key : null, question).not.toBe("authorized_to_work");
    }
  });

  it("blocks protected and attestation questions from memory", async () => {
    expect(await mapper.map("What is your veteran status?")).toMatchObject({ status: "BLOCKED", policy: "protected" });
    expect(await mapper.map("Do you certify that all information is true?")).toMatchObject({ status: "BLOCKED", policy: "attestation" });
  });

  it("surfaces unsupported questions instead of guessing", async () => {
    expect(await mapper.map("What is your favorite programming language?")).toMatchObject({ status: "UNMAPPED" });
  });

  it("scopes graduation to the Handshake channel only when the context says so", async () => {
    expect(await mapper.map("What is your expected graduation date?")).toMatchObject({
      status: "MAPPED",
      key: "graduation_date",
      scope: { kind: "global" }
    });
    expect(await mapper.map("What is your expected graduation date?", { applicationChannel: "handshake_internal" })).toMatchObject({
      status: "MAPPED",
      key: "graduation_date",
      scope: { kind: "application_channel", channel: "handshake_internal" }
    });
    // Other facts ignore the channel: one start date serves every application.
    expect(await mapper.map("What is your available start date?", { applicationChannel: "handshake_internal" })).toMatchObject({
      status: "MAPPED",
      key: "available_start_date",
      scope: { kind: "global" }
    });
  });

  it("keeps a date component on the form away from internship availability", async () => {
    for (const label of ["Start date year", "Start date month", "Start date - Year"]) {
      const result = await mapper.map(label);
      expect(result.status === "MAPPED" && result.key === "available_start_date", label).toBe(false);
    }
    expect(await mapper.map("Earliest start date")).toMatchObject({ status: "MAPPED", key: "available_start_date" });
    expect(await mapper.map("When is your available start date?")).toMatchObject({ status: "MAPPED", key: "available_start_date" });
  });

  it("maps full-time enrollment questions, not full-time work questions", async () => {
    for (const question of ["Are you a full-time student?", "Are you currently enrolled full time?",
      "Are you a full-time student graduating in 2028?", "Full-time enrollment status"]) {
      expect(await mapper.map(question), question).toMatchObject({ status: "MAPPED", key: "enrolled_full_time", scope: { kind: "global" } });
    }
    expect(await mapper.map("Are you seeking full-time employment?")).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Are you available to work full-time this summer?")).not.toMatchObject({ key: "enrolled_full_time" });
  });
});

describe("saved answer mappings", () => {
  const key = async (question: string, context = {}) => {
    const result = await mapper.map(question, context);
    return result.status === "MAPPED" ? result.key : result.status;
  };

  it("maps how-did-you-hear questions to one global answer", async () => {
    for (const question of ["How did you hear about us?", "Source"]) {
      expect(await mapper.map(question), question).toMatchObject({ status: "MAPPED", key: "how_heard", scope: { kind: "global" } });
    }
  });

  it("maps \"How did you connect with us?\" to the same global how-heard answer (Track 67)", async () => {
    expect(await mapper.map("How did you connect with us?")).toMatchObject({ status: "MAPPED", key: "how_heard", scope: { kind: "global" } });
  });

  it("maps \"How did you discover this opportunity?\" to the global how-heard answer (Track 197)", async () => {
    expect(await mapper.map("How did you discover this opportunity?")).toMatchObject({ status: "MAPPED", key: "how_heard", scope: { kind: "global" } });
  });

  it("scopes previous employment to the posting's company, never another one", async () => {
    expect(await mapper.map("Have you previously worked here?", { companyName: "Vandelay, Inc." })).toMatchObject({
      status: "MAPPED",
      key: "previously_worked_here",
      scope: { kind: "company", name: "vandelay" }
    });
    expect(await mapper.map("Have you previously worked here?")).toMatchObject({
      status: "MAPPED",
      key: "previously_worked_here",
      scope: { kind: "global" }
    });
    expect(await mapper.map("Have you ever been employed by Vandelay or any of its subsidiaries?", { companyName: "Vandelay" })).toMatchObject({
      status: "MAPPED",
      key: "previously_worked_here",
      scope: { kind: "company", name: "vandelay" }
    });
    expect(await mapper.map("Have you previously worked at Plaid?", { companyName: "Vandelay" })).toMatchObject({ status: "UNMAPPED" });
    expect(await key("Do you have previous work experience?")).not.toBe("previously_worked_here");
  });

  it("maps previous employment asked as \"did you\" or naming the employer that runs the Workday site", async () => {
    expect(await mapper.map("Did you work here before?", { companyName: "Fixture Fuse" })).toMatchObject({
      status: "MAPPED",
      key: "previously_worked_here",
      scope: { kind: "company", name: "fixture fuse" }
    });
    expect(await mapper.map("Have you previously been employed by any Fixturetron company?", { companyName: "Fixturetron Technology", employerSite: "fixturetron" }))
      .toMatchObject({ status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixturetron technology" } });
    const group = "Have you ever been employed by Fixture Health, Example Health Network, or by one of its subsidiaries or affiliates as a full-time employee, " +
      "temporary employee, contractor, intern or student? For a full list of subsidiary and affiliate companies please visit Fixturehealth.org";
    expect(await mapper.map(group, { companyName: "fixGen", employerSite: "fixturehealth" })).toMatchObject({
      status: "MAPPED",
      key: "previously_worked_here",
      scope: { kind: "company", name: "fixgen" }
    });
    // Without the site, the named group is another company.
    expect(await mapper.map(group, { companyName: "fixGen" })).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Have you previously worked at Plaid?", { companyName: "Vandelay", employerSite: "vandelay" })).toMatchObject({ status: "UNMAPPED" });
    expect(await key("Did you work on a team project?")).not.toBe("previously_worked_here");
    // The posting's company by its leading word (examplebrands.wd5, 2026-11-25), never another company sharing it (Track 32).
    expect(await mapper.map("Have you worked for Fixturelux before?", { companyName: "Fixturelux Brands", employerSite: "fxbrands" })).toMatchObject({
      status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixturelux brands" }
    });
    expect(await mapper.map("Have you worked for Fixturelux Energy before?", { companyName: "Fixturelux Brands", employerSite: "fxbrands" })).toMatchObject({ status: "UNMAPPED" });
    // A family of companies (a parent group and "any of its subsidiaries") naming neither the posting's company nor the site stays with the candidate (employer-f.wd1).
    expect(await mapper.map(
      "Have you worked at Example Financial Group, Great Fixture Insurance Group, or any of its subsidiaries before? If yes, please answer the following question.",
      { companyName: "Fixture Interstate Insurance", employerSite: "gfig" }
    )).toMatchObject({ status: "UNMAPPED" });
  });

  it("(Track 180) maps previous employment naming the employer whose Workday tenant shortens its name (modelled on arkbluecross.wd1)", async () => {
    const site = { companyName: "Fixbluecross", employerSite: "fixbluecross" };
    const subsidiaries = "Have you ever been employed by Fixtureland Blue Cross and Blue Shield or one of its subsidiary companies: " +
      "Fixture Mutual Insurance Company, Example Business Solutions or Sample Advantage?";
    expect(await mapper.map(subsidiaries, site)).toMatchObject({
      status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixbluecross" }
    });
    expect(await mapper.map("Are you currently or have you ever been employed by Fixtureland Blue Cross as a temporary or contract worker?", site)).toMatchObject({
      status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixbluecross" }
    });
    expect(await mapper.map("Have you ever been employed by Fixtureland Mutual?", site)).toMatchObject({ status: "UNMAPPED" });
    // Without the Workday site, the shortened name is another company.
    expect(await mapper.map(subsidiaries, { companyName: "Fixbluecross" })).toMatchObject({ status: "UNMAPPED" });
  });

  it("(Track 88) maps directly-employed, current-employment, and returning wordings about this employer; another organization stays unmapped", async () => {
    expect(await mapper.map(
      "Have you previously been DIRECTLY employed with Fixture-Mobile USA, Fixture Wireless, or Mint Fixture Mobile? (i.e. have you received a paycheck or W-2 directly from one of…",
      { companyName: "Fixture-Mobile" }
    )).toMatchObject({ status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixture mobile" } });
    expect((await mapper.map(
      "Have you previously been DIRECTLY employed with Fixture-Mobile USA, Fixture Wireless, or Mint Fixture Mobile? (i.e. have you received a paycheck or W-2 directly from one of…",
      { companyName: "Fixture-Mobile" }
    )).narrower).toBeUndefined();
    expect(await mapper.map("Are you currently an active FXB employee?", { companyName: "FXB" }))
      .toMatchObject({ status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fxb" }, narrower: true });
    expect(await mapper.map(
      "Are you currently an employee of this company? If NO, continue with your application. If you are currently working as an agency employee, contract worker, intern, or are working in any other temporary capacity, select NO and continue with your application.",
      { companyName: "The Fixture Company" }
    )).toMatchObject({ status: "MAPPED", key: "previously_worked_here", scope: { kind: "company" }, narrower: true });
    expect(await mapper.map("Are you currently a FIXTUREGROUP employee?", { companyName: "Fixture Local" })).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map(
      "Are you a returning team member? Let us know if you have ever been employed by any Fixture Jewelry brand(s) which includes Kay Fixture, Fixture Zales, …",
      { companyName: "Fixture Jewelers" }
    )).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Have you previously been employed by FXBank Fixtureville?", { companyName: "Federal Fixture Bank of Fixtureville" })).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Have you ever worked for Fixturesoft Corporation or any of its subsidiaries?", { companyName: "Fixture Games", employerSite: "fixturegaming" }))
      .toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Are you currently a UC employee?", { companyName: "Fixture Co" })).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Have you ever worked for Fixturesoft Corporation?", { companyName: "Fixture Co" })).toMatchObject({ status: "UNMAPPED" });
    const returning = await mapper.map("Are you a returning employee?", { companyName: "Fixture Co" });
    expect(returning).toMatchObject({ status: "MAPPED", key: "previously_worked_here", scope: { kind: "company", name: "fixture" } });
    expect(returning.status === "MAPPED" && returning.narrower).toBeFalsy();
    for (const question of [
      "Have you worked with Python before?",
      "Have you ever been employed by a non-U.S. entity?",
      "Including your current position, have you ever been employed by the U.S. Federal Government, a contractor (including subsidiaries, parents, and affiliates) that performed work for the U.S. Federal Government, served in the Military, and/or were a Political Appointee?",
      "Have you worked for the U.S. Department of Defense (DoD) within the past two (2) years in a role that may be subject to post-government employment restrictions?",
      "Have you previously applied to work at Fixture72?",
      "Are you returning to school in Fall 2027?",
      "Will you be returning to school at the end of the internship to continue academic studies for at least one quarter/semester",
      "Have you ever worked for a startup?",
      "Are you currently employed?"
    ]) {
      expect(await key(question), question).not.toBe("previously_worked_here");
    }
    expect(await key("Are you currently employed by a client, partner, or competitor of Fixture Co?", { companyName: "Fixture Co" })).not.toBe("previously_worked_here");
  });

  it("maps 16-or-older questions to their own key and leaves named-school student questions to the planner (Track 57)", async () => {
    for (const question of ["Are you 16 years or older?", "Are you at least 16 years of age?", "Are you 16 years of age or older?", "16+?"]) {
      expect(await mapper.map(question), question).toMatchObject({ status: "MAPPED", key: "age_16_or_older", scope: { kind: "global" } });
    }
    for (const question of ["Are you over 16?", "Are you older than 16?", "Are you under 16?"]) {
      expect(await key(question), question).not.toBe("age_16_or_older");
    }
    expect(await mapper.map("Are you at least 16 (18 in some states)?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await key("Are you 18 or older?")).toBe("age_18_or_older");
    expect(await key("Are you a current student at Northwind University?")).toBe("UNMAPPED");
    expect(await key("Are you a full-time student at the Northwind Institute of Technology?")).toBe("UNMAPPED");
    expect(await key("Are you currently enrolled full-time at a college or university?")).toBe("enrolled_full_time");
    expect(await key("Are you a full-time student?")).toBe("enrolled_full_time");
  });

  it("maps age, pronouns, and relatives questions", async () => {
    expect(await key("Are you at least 18 years of age?")).toBe("age_18_or_older");
    expect(await key("Are you 18 or older?")).toBe("age_18_or_older");
    expect(await key("Are you under 18 years old?")).not.toBe("age_18_or_older");
    expect(await mapper.map("What are your pronouns?")).toMatchObject({ status: "MAPPED", key: "pronouns", scope: { kind: "global" } });
    expect(await mapper.map("Do you have any relatives currently employed by this company?", { companyName: "Acme Robotics" })).toMatchObject({
      status: "MAPPED",
      key: "relatives_at_company",
      scope: { kind: "company", name: "acme robotics" }
    });
    expect(await key("Do you have any relatives currently employed by this company?")).toBe("relatives_at_company");
    expect(await key("Do any of your family members work for a competitor?")).not.toBe("relatives_at_company");
  });

  it("maps only the candidate's own pronoun question to the saved pronouns (Track 92b)", async () => {
    for (const label of OWN_PRONOUN_WORDINGS) {
      expect(await mapper.map(label), label).toMatchObject({ status: "MAPPED", key: "pronouns", scope: { kind: "global" } });
    }
    for (const label of [...THIRD_PARTY_PRONOUN_WORDINGS, ...UNLISTED_PRONOUN_WORDINGS]) {
      expect(await mapper.map(label), label).toMatchObject({ status: "BLOCKED", policy: "protected" });
    }
    expect(await mapper.map("What is your referrer's gender?")).toMatchObject({ status: "BLOCKED", policy: "protected" });
    expect(await mapper.map("Name pronounciation")).not.toMatchObject({ key: "pronouns" });
  });

  it("maps the latest end date but not a date component or a combined start and end", async () => {
    expect(await key("What is the latest end date you are available until?")).toBe("available_end_date");
    expect(await key("Available until?")).toBe("available_end_date");
    expect(await mapper.map("Earliest start date and latest end date for the internship?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await key("End date year")).not.toBe("available_end_date");
    expect(await key("End Date")).not.toBe("available_end_date");
  });

  it("maps openness to on-site or hybrid work but not a preference", async () => {
    expect(await key("Are you open to working on-site or hybrid?")).toBe("work_arrangement");
    expect(await key("Are you comfortable working in-office 3 days a week?")).toBe("work_arrangement");
    expect(await key("Which work arrangement do you prefer: remote, hybrid, or on-site?")).not.toBe("work_arrangement");
    expect(await key("Are you unable to work on-site?")).not.toBe("work_arrangement");
  });

  it("records relocation per country, from the place, the question, or the posting", async () => {
    expect(await mapper.map("Are you willing to relocate?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Are you willing to relocate?", { postingCountryCode: "CA" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "CA" }
    });
    expect(await mapper.map("Are you willing to relocate?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Are you willing to relocate to Austin, TX?")).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Are you willing to relocate to London, UK?")).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "GB" }
    });
    expect(await mapper.map("Are you willing to relocate within the United States?", { postingCountryCode: "CA" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Would you consider relocating to Seattle?")).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "location", name: "Seattle" }
    });
  });

  it("leaves which-places relocation questions unmapped, and keeps whether-questions on the relocation answer (Track 95)", async () => {
    const us = { postingCountryCode: "US" };
    for (const question of [
      "What locations are you open to relocating to?",
      "Which cities would you be willing to relocate to?",
      "Where would you be willing to relocate?",
      // The planner's pause wrapper, which is what answering the pause maps.
      'How should "What locations are you open to relocating to?" be answered?'
    ]) {
      expect(await mapper.map(question, us), question).toMatchObject({ status: "UNMAPPED" });
    }
    for (const question of ["Are you open to relocation?", "Are you willing to relocate to any of our locations?"]) {
      expect(await mapper.map(question, us), question).toMatchObject({ status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" } });
    }
  });

  it("still blocks protected demographic questions", async () => {
    expect(await mapper.map("What is your gender?")).toMatchObject({ status: "BLOCKED", policy: "protected" });
  });

  it("maps relevant-coursework questions, never GPA, grade, transcript, or credit questions", async () => {
    for (const question of [
      "Relevant coursework",
      "Please list any relevant coursework",
      "Coursework",
      "Which courses have you taken?",
      "What relevant classes have you completed?",
      "Relevant courses",
      "Courses taken",
      'How should "Relevant coursework" be answered?'
    ]) {
      expect(await mapper.map(question), question).toMatchObject({
        status: "MAPPED", key: "relevant_coursework", scope: { kind: "global" }, method: "deterministic"
      });
    }
    for (const question of [
      "What is your GPA?",
      "Cumulative GPA",
      "What grade did you receive in your relevant courses?",
      "Relevant coursework and grades",
      "Please upload your transcript",
      "List any online courses or certifications",
      "How many credits are you taking?",
      "Are you currently taking classes?"
    ]) {
      const mapping = await mapper.map(question);
      expect(mapping.status === "MAPPED" && mapping.key === "relevant_coursework", question).toBe(false);
    }
    expect(await mapper.map("What is your GPA?")).toMatchObject({ status: "UNMAPPED" });
  });

  describe("real-form phrasings (2026-11-20 runs; company and places fictional)", () => {
    const context = { companyName: "Fixture Robotics", postingCountryCode: "US" };
    const notMapped = async (question: string) => {
      const result = await mapper.map(question, context);
      expect(result.status, question).not.toBe("MAPPED");
    };

    it("maps immediate family at the company, but not family who buy its products", async () => {
      expect(await mapper.map("Do you have any immediate family that work at Fixture Robotics?", context)).toMatchObject({
        status: "MAPPED",
        key: "relatives_at_company",
        scope: { kind: "company", name: "fixture robotics" }
      });
      const health = await mapper.map("Are any of your immediate family members practicing health care professionals that may use or purchase Fixture Robotics products?", context);
      expect(health.status === "MAPPED" && health.key === "relatives_at_company").toBe(false);
    });

    it("maps an office requirement, but not working from this location", async () => {
      expect(await mapper.map("As part of this position, you will be required to be in the Fixture City office. Are you ok with this requirement?", context))
        .toMatchObject({ status: "MAPPED", key: "work_arrangement" });
      await notMapped("This role is based in our Fixture City office and involves working primarily in person. Are you willing and able to work from this location?");
    });

    // Salary, FDA/OIG debarment, DoD clearance eligibility, and the 50-mile question now map to the
    // standard legal and background answers (standard-question-mapper.ts; see the table below).
    it("leaves questions that need the candidate's own answer unmapped", async () => {
      for (const question of [
        "CONFLICT OF INTEREST: Do you currently, or have you in the last 5 years, worked for the US government (e.g., Congressional staffer, member of the military, state, or federal agencies) and had oversight or similar responsibility over Fixture Robotics’s business or other interests?",
        "EXPORT CONTROLS - This position requires access to information and technology that is subject to U.S. export controls.",
        "HISTORY WITH FIXTURE ROBOTICS: Have you previously applied to a position at Fixture Robotics?",
        "Preferred First Name"
      ]) await notMapped(question);
    });

    it("maps the earlier unmapped legal and background phrasings to the standard answers", async () => {
      expect(await mapper.map("What are your base salary expectations for this role?", context)).toMatchObject({ status: "MAPPED", key: "salary_expectation" });
      expect(await mapper.map("Have you ever been or currently debarred by the U.S. FDA or excluded by the OIG?", context)).toMatchObject({
        status: "MAPPED", key: "government_debarment_or_exclusion", narrower: true
      });
      expect(await mapper.map("Are you eligible for a U.S. Department of Defense security clearance?", context)).toMatchObject({
        status: "MAPPED", key: "security_clearance_eligible"
      });
      expect(await mapper.map("Do you currently reside within 50 miles from Fixture City, California?", context)).toMatchObject({
        status: "MAPPED", key: "lives_within_50_miles", scope: { kind: "location", name: "Fixture City, California" }
      });
    });

    it("maps worked-here history and the posting country's authorization and sponsorship", async () => {
      expect(await mapper.map("HISTORY WITH FIXTURE ROBOTICS: Have you previously worked at Fixture Robotics?", context)).toMatchObject({
        status: "MAPPED",
        key: "previously_worked_here",
        scope: { kind: "company", name: "fixture robotics" }
      });
      expect(await mapper.map("Are you legally authorized to work in the country this role is located in?", context)).toMatchObject({
        status: "MAPPED",
        key: "authorized_to_work",
        scope: { kind: "country", code: "US" }
      });
      expect(await mapper.map("Do you currently or will you in the future require visa sponsorship to continue working in the country in which this role is located?", context)).toMatchObject({
        status: "MAPPED",
        key: "requires_sponsorship",
        scope: { kind: "country", code: "US" }
      });
    });
  });
});

describe("standard legal and background phrasings (fictional companies and places)", () => {
  type Expected = { key: string; scope?: object; narrower?: boolean } | "AMBIGUOUS" | "UNMAPPED";
  type Row = [question: string, expected: Expected, context?: Record<string, unknown>];
  const global = { kind: "global" };
  const rows: Row[] = [
    // Citizenship and export control.
    ["Are you a U.S. citizen?", { key: "us_citizen", scope: global }],
    ["Are you a citizen of the United States?", { key: "us_citizen" }],
    ["U.S. Citizen", { key: "us_citizen" }],
    ["What is your U.S. citizenship status?", { key: "us_citizen" }, { fieldKind: "select" }],
    ["What is your U.S. citizenship status?", "AMBIGUOUS", { fieldKind: "text" }],
    ["Are you a U.S. person as defined by ITAR/EAR?", { key: "us_person" }],
    ["Are you a 'U.S. Person' under the International Traffic in Arms Regulations (ITAR) and Export Administration Regulations (EAR)?", { key: "us_person" }],
    ["Which of the following describes your U.S. person status for export-control purposes?", { key: "us_person_export_controls" }],
    ["EXPORT CONTROLS - This position requires access to information and technology that is subject to U.S. export controls.", { key: "us_person_export_controls" }, { fieldKind: "radio" }],
    ["EXPORT CONTROLS - This position requires access to information and technology that is subject to U.S. export controls.", "AMBIGUOUS"],
    ["Are you a U.S. citizen or lawful permanent resident?", { key: "us_citizen_or_permanent_resident" }],
    ["Are you a U.S. citizen or national?", { key: "us_citizen_or_national" }],
    ["Are you a U.S. citizen, permanent resident, refugee, or asylee?", { key: "us_person" }],
    ["Do you hold dual citizenship?", "AMBIGUOUS"],
    // An embargoed-country citizenship question (micron.wd1, 2026-11-25) is not U.S. citizenship.
    ["All Fixture sites must observe U.S. export control rules that control information that may be provided to persons from Cuba, Iran, North Korea, and Syria. Are you a citizen of, or do you hold dual citizenship with any of these countries?", "AMBIGUOUS"],
    // F-1 Optional Practical Training (employer-i.wd1, 2026-11-25): only "currently on" and "eligible for the extension" Yes/No questions.
    ["Are you currently in a period of Optional Practical Training (OPT)?", { key: "f1_optional_practical_training" }],
    ["Are you eligible for a 24-month OPT extension based upon a US degree in STEM?", { key: "f1_optional_practical_training" }],
    ["Are you currently on STEM OPT?", { key: "f1_optional_practical_training" }],
    ["When does your OPT end?", "AMBIGUOUS"],
    ["Will you need OPT to work during the internship?", "AMBIGUOUS"],
    ["Are you a U.S. citizen or currently on OPT?", "AMBIGUOUS"],
    // Clearance.
    ["Do you currently hold an active security clearance?", { key: "holds_security_clearance" }],
    ["Do you have an active Secret or Top Secret clearance?", { key: "holds_security_clearance" }],
    ["Are you eligible to obtain a security clearance?", { key: "security_clearance_eligible" }],
    ["Are you eligible for a U.S. Department of Defense security clearance?", { key: "security_clearance_eligible" }],
    ["Do you currently hold an active security clearance, or are you eligible to obtain one?", "AMBIGUOUS"],
    // (Track 162) Clearance history maps to its own saved answer.
    ["Have you ever held a security clearance?", { key: "security_clearance_ever_held" }],
    // Criminal history.
    ["Have you ever been convicted of a crime?", { key: "criminal_conviction" }],
    ["Have you been convicted of a felony?", { key: "criminal_conviction", narrower: true }],
    ["Have you ever been convicted of a felony or misdemeanor (excluding minor traffic violations)?", { key: "criminal_conviction", narrower: true }],
    ["Have you ever been arrested or convicted of a crime?", "AMBIGUOUS"],
    // Debarment.
    ["Have you ever been debarred, suspended, or excluded from participation in any federal government program?", { key: "government_debarment_or_exclusion" }],
    ["Have you ever been or currently debarred by the U.S. FDA or excluded by the OIG?", { key: "government_debarment_or_exclusion", narrower: true }],
    // Restrictive covenants.
    ["Are you subject to a non-compete agreement?", { key: "non_compete" }],
    ["Are you subject to a non-solicitation agreement?", { key: "non_solicitation" }],
    ["Are you subject to a non-compete or non-solicitation agreement?", { key: "non_compete_or_non_solicitation" }],
    ["Are you bound by any restrictive covenants, such as a non-compete or non-solicitation agreement?", { key: "non_compete_or_non_solicitation" }],
    ["Are you bound by any restrictive covenants?", "AMBIGUOUS"],
    ["Are you subject to a non-disclosure or non-compete agreement?", "AMBIGUOUS"],
    ["When does your non-solicitation agreement end?", "AMBIGUOUS"],
    ["Please describe your non-solicitation agreement.", { key: "non_solicitation_explanation" }, { fieldKind: "textarea" }],
    ["Are you subject to a non-solicitation agreement? If yes, please explain.", { key: "non_solicitation" }, { fieldKind: "radio" }],
    ["Are you subject to a non-solicitation agreement? If yes, please explain.", { key: "non_solicitation_explanation" }, { fieldKind: "textarea" }],
    ["Would your non-solicitation agreement restrict you from performing the duties of this role?", { key: "non_solicitation_restricts_this_job" }],
    // Conflicts, relatives in government or health care.
    ["Do you have any potential conflicts of interest?", { key: "conflict_of_interest" }],
    // (Track 169) Employment by a government agency defines officials broadly: the relative-in-government-employment fact answers it.
    ["Do you have any relatives employed by a government agency or who are public officials?", { key: "relative_government_employee" }],
    // (Track 169) An undefined bare "government official" is answered directly and kept per wording.
    ["Is any member of your immediate family a government official?", "UNMAPPED"],
    ["Are any of your immediate family members health care professionals?", { key: "immediate_family_health_care_professional" }],
    ["Are any of your immediate family members practicing health care professionals that may use or purchase Fixture Robotics products?",
      { key: "immediate_family_health_care_professional", narrower: true }, { companyName: "Fixture Robotics", postingCountryCode: "US" }],
    ["Are any of your relatives health care professionals?", "AMBIGUOUS"],
    // Living within 50 miles: scoped to the named place, never another.
    ["Do you live within 50 miles of San Francisco?", { key: "lives_within_50_miles", scope: { kind: "location", name: "San Francisco" } }],
    ["Do you currently reside within 50 miles of San Francisco, CA?", { key: "lives_within_50_miles", scope: { kind: "location", name: "San Francisco" } }],
    ["Are you located within 50 miles of our San Francisco office?", { key: "lives_within_50_miles", scope: { kind: "location", name: "San Francisco" } }],
    ["Do you currently reside within 50 miles from Fixture City, California?", { key: "lives_within_50_miles", scope: { kind: "location", name: "Fixture City, California" } }],
    ["Do you live within 50 miles of Austin, TX?", { key: "lives_within_50_miles", scope: { kind: "location", name: "Austin, TX" } }],
    ["Do you live within 50 miles of South San Francisco?", { key: "lives_within_50_miles", scope: { kind: "location", name: "South San Francisco" } }],
    ["Do you live within 30 miles of San Francisco?", "AMBIGUOUS"],
    // Department of Defense work.
    ["Do you have concerns working on Department of Defense projects?", { key: "concerns_working_on_dod_projects" }],
    ["Do you have any concerns about working on DoD-funded programs?", { key: "concerns_working_on_dod_projects" }],
    ["Are you comfortable working on Department of Defense projects?", "AMBIGUOUS"],
    // Salary.
    ["What are your salary expectations?", { key: "salary_expectation" }],
    ["Desired hourly rate", { key: "salary_expectation" }],
    ["What are your base salary expectations for this role?", { key: "salary_expectation" }],
    ["What is your current salary?", "AMBIGUOUS"],
    ["Are you comfortable with the pay range for this role?", "AMBIGUOUS"],
    // Combined, negated, and statement forms.
    ["Are you a U.S. citizen and do you hold an active security clearance?", "AMBIGUOUS"],
    ["I have never been convicted of a felony", "AMBIGUOUS"],
    ["I am a U.S. citizen", { key: "us_citizen" }],
    // Left to the other rules.
    ["Preferred first name", "UNMAPPED"]
  ];

  it.each(rows)("maps %s", async (question, expected, context = {}) => {
    const result = await mapper.map(question, context);
    if (typeof expected === "string") {
      expect(result.status, JSON.stringify(result)).toBe(expected);
      return;
    }
    expect(result, JSON.stringify(result)).toMatchObject({ status: "MAPPED", key: expected.key, method: "deterministic", ...(expected.scope ? { scope: expected.scope } : {}) });
    if (result.status === "MAPPED") expect(result.narrower === true, question).toBe(expected.narrower === true);
  });

  it("never reads \"opt in\" or \"OPT-IN\" as F-1 OPT", async () => {
    for (const question of ["Would you like to opt in to text messages?", "OPT-IN: receive job alerts?", "Do you want to OPT IN to job alerts?"]) {
      const result = await mapper.map(question);
      expect(result.status === "MAPPED" ? result.key : null, question).not.toBe("f1_optional_practical_training");
    }
  });

  it("keeps relatives at the company on its own key", async () => {
    expect(await mapper.map("Do you have any relatives working at Fixture Robotics?", { companyName: "Fixture Robotics" })).toMatchObject({
      status: "MAPPED", key: "relatives_at_company", scope: { kind: "company", name: "fixture robotics" }
    });
  });

  it("scopes Starwood-style \"Work Authorization\" and \"Visa Sponsorship\" labels to the posting's one country only", async () => {
    expect(await mapper.map("Work Authorization", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Visa Sponsorship", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Work Authorization")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Visa Sponsorship")).toMatchObject({ status: "AMBIGUOUS" });
  });
});

describe("new candidate facts and option questions (2026-11-24)", () => {
  it.each([
    "Are you willing to undergo a background check?",
    "Would you be willing to submit to a background screening?"
  ])("maps %s to background-check willingness", async (question) => {
    expect(await mapper.map(question)).toMatchObject({ status: "MAPPED", key: "willing_background_check", scope: { kind: "global" } });
  });

  it.each([
    "Can you pass a background check?",
    "Do you consent to a background check?",
    "I authorize Fixture Robotics to conduct a background check",
    "Have you ever been convicted of a felony?"
  ])("never maps %s to background-check willingness", async (question) => {
    const result = await mapper.map(question);
    expect(result.status === "MAPPED" ? result.key : null).not.toBe("willing_background_check");
  });

  it("maps the advertised-range comfort question on a list to the salary rule, and a text box to the expectation", async () => {
    const question = "If posted, are you comfortable with the advertised salary range?";
    expect(await mapper.map(question, { fieldKind: "select" })).toMatchObject({ status: "MAPPED", key: "salary_expectation_rule" });
    expect(await mapper.map(question, { fieldKind: "radio" })).toMatchObject({ status: "MAPPED", key: "salary_expectation_rule" });
    expect(await mapper.map("Are you comfortable with the posted pay range?", { fieldKind: "select" })).toMatchObject({
      status: "MAPPED", key: "salary_expectation_rule"
    });
    const text = await mapper.map(question, { fieldKind: "text" });
    expect(text.status === "MAPPED" ? text.key : text.status).not.toBe("salary_expectation_rule");
    expect(await mapper.map("What are your salary expectations?", { fieldKind: "text" })).toMatchObject({ status: "MAPPED", key: "salary_expectation" });
  });

  it("maps an employer-stated rate asked as accept Yes/No on a list to the salary rule (Track 159)", async () => {
    const question = "The hourly rate for our 2027 internship program is $30.00. If selected, will you accept this rate?";
    expect(await mapper.map(question, { fieldKind: "radio" })).toMatchObject({ status: "MAPPED", key: "salary_expectation_rule" });
    expect(await mapper.map(question, { fieldKind: "select" })).toMatchObject({ status: "MAPPED", key: "salary_expectation_rule" });
    expect(await mapper.map("Our internship pay rate is $25/hour. Are you comfortable with this rate?", { fieldKind: "radio" })).toMatchObject({
      status: "MAPPED", key: "salary_expectation_rule"
    });
    const text = await mapper.map(question, { fieldKind: "text" });
    expect(text.status === "MAPPED" ? text.key : text.status).not.toBe("salary_expectation_rule");
    const below = await mapper.map("Will you accept a rate below $30.00?", { fieldKind: "radio" });
    expect(below.status === "MAPPED" ? below.key : below.status).not.toBe("salary_expectation_rule");
  });

  it("reads an \"If not, enter none\" instruction in a salary text box as an instruction, not a negation (Track 159)", async () => {
    expect(await mapper.map("If you have specific salary expectations, please list below. If not, enter \"none\".", { fieldKind: "textarea" })).toMatchObject({
      status: "MAPPED", key: "salary_expectation"
    });
    expect(await mapper.map("Salary is not negotiable.", { fieldKind: "textarea" })).toMatchObject({ status: "AMBIGUOUS" });
  });

  it("keeps own-expense relocation apart from plain relocation", async () => {
    expect(await mapper.map(
      "Are you located in or near to the city of the advertised role? If not, are you willing to relocate at your own expense?",
      { postingCountryCode: "US" }
    )).toMatchObject({ status: "MAPPED", key: "willing_to_relocate_at_own_expense", scope: { kind: "country", code: "US" } });
    expect(await mapper.map("Are you willing to relocate?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
  });

  it("maps the offer-relative start question to the available start date", async () => {
    expect(await mapper.map("If offered a position, how soon would you be available to start?")).toMatchObject({
      status: "MAPPED", key: "available_start_date"
    });
  });

  it("blocks transgender and sexual orientation questions as protected", async () => {
    expect(await mapper.map("Do you identify as transgender?")).toMatchObject({ status: "BLOCKED", policy: "protected" });
    expect(await mapper.map("How would you describe your sexual orientation?")).toMatchObject({ status: "BLOCKED", policy: "protected" });
  });
});

describe("known-answer gaps from the 2026-11-25 pass (posting wordings, no candidate data)", () => {
  it("maps a sponsorship question that also mentions work authorization to sponsorship (ITW)", async () => {
    const itw = "Will you now or in the future require sponsorship for an employment visa status (e.g., H-1B, E-3, TN, O-1, STEM OPT), or any immigration work authorization requiring a written submission from the company to a government agency)?*";
    for (const question of [itw, "Do you require visa sponsorship or work authorization to work in the US?"]) {
      expect(await mapper.map(question, { postingCountryCode: "US" }), question).toMatchObject({
        status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
      });
    }
    // Track 22's visa-support wording composes with first-asked-wins: visa support is asked first.
    expect(await mapper.map("Do you require visa support or work authorization to work in the US?")).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
    for (const question of [
      "Are you legally authorized to work in the United States without the need for sponsorship?",
      "Are you legally authorized to work in the United States?"
    ]) {
      expect(await mapper.map(question, { postingCountryCode: "US" }), question).toMatchObject({
        status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
      });
    }
  });

  it("maps start-date questions in other words, never a yes/no, full-time, or date-part question", async () => {
    for (const question of [
      "What is the earliest date you can start employment?",
      "What is your timeline for starting the internship?",
      "When can you start internship?",
      "When would you be available if an offer was accepted?",
      "When would you be available?"
    ]) {
      expect(await mapper.map(question), question).toMatchObject({ status: "MAPPED", key: "available_start_date", scope: { kind: "global" } });
    }
    for (const question of [
      "Are you able to start internship 2027 Spring AND Summer Semester?",
      "When can you start full-time employment after graduation?",
      "Start date year",
      "When would you be available for an interview?",
      "When would you be available to work weekends?"
    ]) {
      const result = await mapper.map(question);
      expect(result.status === "MAPPED" && result.key === "available_start_date", question).toBe(false);
    }
  });

  it("maps \"Are you a US Person?\" after a statement to us_person, and a U.S.-person list to the status (Apex, Neros)", async () => {
    const apex = "You must be a U.S. Person because this position requires access to information that is subject to U.S export controls. Are you a US Person? (Citizen, Green Card holder, etc.)";
    expect(await mapper.map(apex, { fieldKind: "radio" })).toMatchObject({ status: "MAPPED", key: "us_person" });
    const neros = "Export Compliance: The person hired will have access to information and items controlled by the International Traffic in Arms Regulation (ITAR), and, therefore, must be a \"U.S. Person\" or otherwise eligible to receive an export license. As defined in the ITAR, a “U.S. Person” includes U.S. citizens…";
    expect(await mapper.map(neros, { fieldKind: "select" })).toMatchObject({ status: "MAPPED", key: "us_person_export_controls" });
  });
});

describe("known-answer gaps from the 2026-11-26 pass (Track 43)", () => {
  it("maps the exact any-employer wording only in US context (Track 125)", async () => {
    const stem = "Are you legally authorized to work in the United States without restrictions for any employer";
    const label = `${stem} (such as U.S. citizen, lawful permanent resident, asylee, or refugee?)?`;
    expect(await mapper.map(label, { countryCode: "US", postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" }
    });
    expect(await mapper.map(label, { countryCode: "CA", postingCountryCode: "US" })).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map(label, { countryCode: "US", postingCountryCode: "CA" })).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map(`${stem} and pass a clearance check?`)).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map(`${stem} (including a valid work permit)?`)).toMatchObject({ status: "AMBIGUOUS" });
  });

  it("maps an unrestricted right to work in the United States to its derived key, never another country", async () => {
    expect(await mapper.map("Do you have the unrestricted right to work in the United States?")).toMatchObject({
      status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" }
    });
    expect(await mapper.map("Do you have the unrestricted right to work?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "unrestricted_us_work_authorization", scope: { kind: "global" }, explanation: expect.stringContaining("the posting's country")
    });
    expect(await mapper.map("Do you have the unrestricted right to work in Canada?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Do you have the unrestricted right to work?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Do you have the unrestricted right to work in the United Kingdom?", { postingCountryCode: "US" })).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Do you have the unrestricted right to work in the United States without requiring visa sponsorship?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Are you legally authorized to work in the United States?")).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
  });

  it("maps a current-student question to full-time enrollment as a broader question, never a narrower student question", async () => {
    const opensesame = "Are you a current student enrolled in a college/university program or have graduated within the past 12 months? Undergraduate, postgraduate, or associate programs accepted.";
    expect(await mapper.map(opensesame)).toMatchObject({ status: "MAPPED", key: "enrolled_full_time", scope: { kind: "global" }, broader: true });
    const fullTime = await mapper.map("Are you a current full-time student?");
    expect(fullTime).toMatchObject({ status: "MAPPED", key: "enrolled_full_time" });
    expect(fullTime).not.toHaveProperty("broader");
    for (const question of [
      "Are you currently enrolled in a master's program?",
      "Are you a current student majoring in computer science?",
      "Are you a current student at a U.S. university?",
      "Are you currently a part-time student?"
    ]) {
      expect(await mapper.map(question), question).not.toMatchObject({ key: "enrolled_full_time", broader: true });
    }
  });

  it("maps a degree-program enrollment question to full-time enrollment as a broader question (Track 67)", async () => {
    expect(await mapper.map("Are you currently enrolled in a degree program at a registered college or university?"))
      .toMatchObject({ status: "MAPPED", key: "enrolled_full_time", scope: { kind: "global" }, broader: true });
    expect(await mapper.map("Are you currently enrolled in a master's degree program at an accredited university?"))
      .not.toMatchObject({ key: "enrolled_full_time" });
  });

  it("scopes OpenSesame's sponsorship question to the posting's country, and leaves it ambiguous without one", async () => {
    const question = "Do you currently require or will you need sponsorship for employment visa status now or in the future?";
    expect(await mapper.map(question, { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map(question)).toMatchObject({ status: "AMBIGUOUS" });
  });

  it("maps an export-control status list asking for work authorization status to the export-control status, and a highest-education question not to the graduation date (Track 57)", async () => {
    const exportControl = "U.S. Export Control laws require that access to certain technical information be limited to U.S. Persons (U.S. Citizens and Lawful Permanent Residents/Green Card Holders) and individuals granted appropriate authorization. Please indicate your current Immigration and Work Authorization status.";
    expect(await mapper.map(exportControl, { postingCountryCode: "US" })).toMatchObject({ status: "MAPPED", key: "us_person_export_controls" });
    expect(await mapper.map("Are you a U.S. citizen or otherwise authorized to work in the United States?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Export control: are you legally authorized to work in the US without sponsorship?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    const highest = "We will verify your most recent graduation date and the highest degree or diploma received. What is the highest level of education you've received?";
    expect(await mapper.map(highest)).not.toMatchObject({ key: "graduation_date" });
    expect(await mapper.map("What is your expected graduation date?")).toMatchObject({ status: "MAPPED", key: "graduation_date" });
  });

  it("does not read an earliest full-time start question that mentions the graduation date as the graduation date (Track 96)", async () => {
    const fullTimeStart = "Based on your expected graduation date, when is the earliest you are eligible to begin full-time employment (not internship employment) at Fixture Trading?";
    expect(await mapper.map(fullTimeStart)).not.toMatchObject({ key: "graduation_date" });
    expect(await mapper.map(fullTimeStart, { applicationChannel: "handshake_internal" })).not.toMatchObject({ key: "graduation_date" });
    expect(await mapper.map(fullTimeStart)).not.toMatchObject({ key: "available_start_date" });
    expect(await mapper.map("When is the earliest you could start full-time work after graduation?")).not.toMatchObject({ key: "graduation_date" });
    expect(await mapper.map("When do you graduate?")).toMatchObject({ status: "MAPPED", key: "graduation_date" });
    expect(await mapper.map("What is your expected graduation date? (Full-time students only)")).toMatchObject({ status: "MAPPED", key: "graduation_date" });
  });

  it("maps eligibility for employment to work authorization, never federal or work-study eligibility (Track 62)", async () => {
    expect(await mapper.map("3. Are you legally eligible for employment in the United States? (Proof of identity and employment eligibility will be required within 3 days of hire).")).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Are you eligible for employment with the federal government?")).not.toMatchObject({ key: "authorized_to_work" });
    expect(await mapper.map("Are you eligible for work-study?", { postingCountryCode: "US" })).not.toMatchObject({ key: "authorized_to_work" });
  });

  it("cleans relocation destinations and marks relocation questions that ask more (Track 62)", async () => {
    expect(await mapper.map("Can you relocate to Fixture Bay for the Summer internship (June-August)?")).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "location", name: "Fixture Bay" }, broader: true
    });
    const inOffice = "This role is fully in-office, five days a week. Are you able to meet this requirement, and/or are you open to relocating to meet this requirement?";
    expect(await mapper.map(inOffice, { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }, broader: true
    });
    expect(await mapper.map(inOffice, { postingCountryCode: "US", location: "meet this requirement" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Can you relocate to Fixture Bay for the Summer internship (June-August)?", { location: "fixture bay for the summer internship (june-august)" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "location", name: "fixture bay" }
    });
    expect(await mapper.map("Are you willing to relocate to the site location?", { postingCountryCode: "US" })).toMatchObject({
      status: "MAPPED", key: "willing_to_relocate", scope: { kind: "country", code: "US" }
    });
    const plain = await mapper.map("Are you willing to relocate?", { postingCountryCode: "US" });
    expect(plain).toMatchObject({ status: "MAPPED", key: "willing_to_relocate" });
    expect(plain.status === "MAPPED" ? plain.broader : "unmapped").toBeUndefined();
  });
});

describe("held-question wordings (Track 79; wordings from held runs, fictional companies)", () => {
  const graduation = { status: "MAPPED", key: "graduation_date", scope: { kind: "global" } };

  it.each([
    "When are you graduating? Please include month and year.",
    "What semester are you on track to graduate?",
    "What is your anticipated graduation year?",
    "What is your ancitipated graduation season?",
    "What year do you graduate?",
    "If you are enrolled in a university or college, what year do you graduate?",
    "If you are currently a student, when do you expect to graduate or complete your program? (Select the closest date.)",
    "What is your expected date of graduation?",
    "What is your anticipated graduation month and year?",
    "When are you expected to graduate? (MM/YYYY)",
    "Will you be graduating before September 2027?",
    "Is your expected graduation date in 2028 or later?"
  ])("maps %s to the graduation date", async (question) => {
    expect(await mapper.map(question)).toMatchObject(graduation);
  });

  it("keeps the channel scope for a new graduation wording", async () => {
    expect(await mapper.map("What year do you graduate?", { applicationChannel: "handshake_internal" })).toMatchObject({
      status: "MAPPED", key: "graduation_date", scope: { kind: "application_channel", channel: "handshake_internal" }
    });
  });

  it.each([
    "Are you open to starting full-time immediately after your internship? (either graduated or willing to take time off)",
    "What year did you graduate high school?",
    "What is your high school graduation year?",
    "Have you graduated within the last 12 months?",
    "If you have recently graduated, what year did you graduate?",
    "When will you graduate? Would you accept a full-time offer after you graduate?"
  ])("does not map %s to the graduation date", async (question) => {
    expect(await mapper.map(question)).not.toMatchObject({ key: "graduation_date" });
  });

  it("maps new end- and start-date wordings", async () => {
    expect(await mapper.map("When do you plan on ending your internship?")).toMatchObject({ status: "MAPPED", key: "available_end_date" });
    expect(await mapper.map("When are you able to join Fixture Co as an intern? (12 week minimum)")).toMatchObject({ status: "MAPPED", key: "available_start_date" });
    expect(await mapper.map("On what date would you be available for work?")).toMatchObject({ status: "MAPPED", key: "available_start_date" });
    expect(await mapper.map("On what date could you start?")).toMatchObject({ status: "MAPPED", key: "available_start_date" });
    expect(await mapper.map("When do you plan to start and end your internship?")).not.toMatchObject({ key: "available_end_date" });
  });

  it("reads a petition or sponsored-visa question as sponsorship", async () => {
    expect(await mapper.map("Will you now or in the future require our company to file a petition or application for employment - based immigration status on your behalf in the United States?"))
      .toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
    expect(await mapper.map("Will you need to be sponsored for a work visa by Fixture Devices – either now or in the future?", { postingCountryCode: "US" }))
      .toMatchObject({ status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" } });
  });

  it("reads the United Kingdom and Hong Kong from the question", async () => {
    expect(await mapper.map("Are you legally authorized to work in the United Kingdom?")).toMatchObject({ key: "authorized_to_work", scope: { kind: "country", code: "GB" } });
    expect(await mapper.map("Do you require sponsorship to work in the UK?")).toMatchObject({ key: "requires_sponsorship", scope: { kind: "country", code: "GB" } });
    expect(await mapper.map("Are you authorised to work in Hong Kong?")).toMatchObject({ key: "authorized_to_work", scope: { kind: "country", code: "HK" } });
    // "uk" inside another word, or lower case, is not the United Kingdom.
    expect(await mapper.map("Are you authorized to work in Dukmark?")).toMatchObject({ status: "AMBIGUOUS" });
    expect(await mapper.map("Would you relocate within the UK?")).toMatchObject({ key: "willing_to_relocate", scope: { kind: "country", code: "GB" } });
  });

  it("maps office wordings to on-site work, and keeps commute and city-only wordings unmapped", async () => {
    for (const question of [
      "Are you open to working out of our Fixture Town (FT) Office 5 Days a Week?",
      "If hired, can you work from our office in Fixture City, Utah, 3 days a week?",
      "Are you willing to work from our Headquarters in Fixture City, CA, full-time, 5 days a week?",
      "Onsite Availability",
      "On-site availability*"
    ]) {
      expect(await mapper.map(question)).toMatchObject({ status: "MAPPED", key: "work_arrangement" });
    }
    expect(await mapper.map("Are you able to work out of Fixture City?")).not.toMatchObject({ key: "work_arrangement" });
    expect(await mapper.map("Would you prefer to work from our office in Fixture City?")).not.toMatchObject({ key: "work_arrangement" });
  });

  it("maps one test's score to its key, and leaves a combined or section score unmapped", async () => {
    expect(await mapper.map("SAT Score")).toMatchObject({ status: "MAPPED", key: "sat_score", scope: { kind: "global" } });
    expect(await mapper.map("Provide your best result on SAT:")).toMatchObject({ status: "MAPPED", key: "sat_score" });
    expect(await mapper.map("ACT Score (if applicable)")).toMatchObject({ status: "MAPPED", key: "act_score" });
    expect(await mapper.map("Provide your best result on ACT:")).toMatchObject({ status: "MAPPED", key: "act_score" });
    expect(await mapper.map("Test Type")).toMatchObject({ status: "MAPPED", key: "sat_score" });
    expect(await mapper.map("SAT or ACT Score")).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("SAT Math score")).toMatchObject({ status: "UNMAPPED" });
    expect(await mapper.map("Which test automation tools have you used?")).toMatchObject({ status: "UNMAPPED" });
  });

  it("maps an undergraduate-program enrollment question as a broader full-time question", async () => {
    const mapped = await mapper.map("Are you currently enrolled in an undergraduate or graduate degree program?");
    expect(mapped).toMatchObject({ status: "MAPPED", key: "enrolled_full_time", broader: true });
    expect(await mapper.map("Are you currently enrolled in an undergraduate program at Fixture University?")).not.toMatchObject({ key: "enrolled_full_time" });
    expect(await mapper.map("Are you currently enrolled in an undergraduate program in the United States?")).not.toMatchObject({ key: "enrolled_full_time" });
  });

  it("maps a first-heard question to how heard", async () => {
    expect(await mapper.map("Where did you first hear about this job?")).toMatchObject({ status: "MAPPED", key: "how_heard" });
    expect(await mapper.map("How did you first hear about us?")).toMatchObject({ status: "MAPPED", key: "how_heard" });
  });

  it("(Track 106) Oracle's Yes/No pill questions map as before", async () => {
    expect(await mapper.map("Are you 18 years of age or older?")).toMatchObject({ status: "MAPPED", key: "age_18_or_older", scope: { kind: "global" } });
    expect(await mapper.map("Are you currently legally authorized to work in the United States?")).toMatchObject({
      status: "MAPPED", key: "authorized_to_work", scope: { kind: "country", code: "US" }
    });
    expect(await mapper.map("Do you now or will you in the future require sponsorship for a work visa?", { postingCountryCode: "us" })).toMatchObject({
      status: "MAPPED", key: "requires_sponsorship", scope: { kind: "country", code: "US" }
    });
    // Statements of fact about the candidate stay with the candidate: never widened here.
    // (Track 216) entailed only by the saved No to both government employment and military service; a saved Yes never answers it.
    expect(await mapper.map("Are you, or have you been in the last 2 years, a “Covered DoD official”?")).toMatchObject({
      status: "MAPPED", key: "government_or_military_service_ever", narrower: true
    });
    const employed = await mapper.map("Are you currently employed by Examplar Group or one of Examplar Group’s operating companies?", { companyName: "Fixture Robotics" });
    expect(employed.status).not.toBe("MAPPED");
  });

  it("reads the posting title's one country when its locations give none", () => {
    const base = { companyName: "Fixture Co", compensation: null };
    expect(postingQuestionContext({ ...base, locations: [], title: "Software Engineering Intern (US) - Summer 2027" }).postingCountryCode).toBe("US");
    expect(postingQuestionContext({ ...base, locations: [], title: "Software Intern - United Kingdom" }).postingCountryCode).toBe("GB");
    expect(postingQuestionContext({ ...base, locations: [], title: "Software Intern (US/Canada)" }).postingCountryCode).toBeUndefined();
    expect(postingQuestionContext({ ...base, locations: [], title: "Business Intern - Focus on US markets" }).postingCountryCode).toBeUndefined();
    expect(postingQuestionContext({ ...base, locations: [], title: "Software Intern" }).postingCountryCode).toBeUndefined();
  });
});

describe("(Track 162) candidate history and AI consent wordings (held runs' wordings, fictional companies)", () => {
  const context = { postingCountryCode: "US", companyName: "Fixture Group" };
  const KLA = "As part of the recruiting process, Fixture Group may use artificial intelligence to match your candidate information to the requirements of the role you have applied for. All selection decisions will always be made by a member of the hiring team. As a candidate, you can choose to opt out of the use of artificial intelligence, and this will not negatively impact your application.";
  const NOTETAKER = "As part of our interview process, we may use AI notetakers to transcribe conversations for accuracy and efficiency. Please see our candidate privacy policy for more information on how we process your data. Your decision to opt in or out of this tooling will not impact your candidacy.";
  const APEX = "AI Employment Candidate Notice and Consent Form Notice: Use of AI in Our Hiring Process Fixture Analytics uses artificial intelligence (AI) tools to help us review applications and conduct interviews. We use AI technology to: Sort and rank applications. Record and analyze interviews – Video/audio interviews may be recorded and analyzed by AI. Verify identity – AI may compare your face during video interviews to your ID to prevent fraud. You consent to: Recording and AI analysis of interviews; Biometric information processing.";

  type Row = [string, { key: string; narrower?: boolean; scope?: object }, object?];
  const rows: Row[] = [
    ["Have you served in the military?", { key: "military_service_ever" }, { ...context, fieldKind: "radio" }],
    ["Have you served in a branch of the US Military?", { key: "military_service_ever", narrower: true }],
    ["Have you served in a foreign military?", { key: "military_service_ever", narrower: true }],
    ["Including your current position, have you ever served in the U.S. military?", { key: "military_service_ever", narrower: true }],
    ["Prior US Government Employment?", { key: "government_or_military_service_ever", narrower: true }],
    ["Prior Government Employment?", { key: "government_or_military_service_ever" }],
    ["Are you a Current or Former Government Employee?", { key: "government_or_military_service_ever" }],
    ["In the last 5 years, have you been an employee of a U.S. federal, state, or local government?", { key: "government_or_military_service_ever", narrower: true }],
    ["Are you a FORMER U.S. federal government civilian or military (active duty or reserves) employee?", { key: "government_or_military_service_ever", narrower: true }],
    ["Have you ever worked for the executive branch of the federal government in a civilian position?", { key: "government_employment_ever", narrower: true }],
    ["Have you ever been employed, in any capacity, by any U.S. State or Federal Government Agency?", { key: "government_or_military_service_ever", narrower: true }],
    ["Have you ever held an active security clearance issued by the US Department of Defense, or any other federal agency?", { key: "security_clearance_ever_held", narrower: true }],
    ["What is your current or most recent security clearance status?", { key: "security_clearance_ever_held" }, { ...context, fieldKind: "select" }],
    ["Security Clearance - inactive within 2 years", { key: "security_clearance_ever_held", narrower: true }],
    ["Have you ever been denied a security clearance?", { key: "security_clearance_ever_denied_or_revoked", narrower: true }],
    ["Have you ever had a security clearance revoked?", { key: "security_clearance_ever_denied_or_revoked", narrower: true }],
    ["Were you referred to this position by a Fixture Group employee?", { key: "referred_to_job", narrower: true, scope: { kind: "company", name: "fixture group" } }],
    ["Were you referred by a Fixture Group employee? If so, please provide their name below.", { key: "referred_to_job", narrower: true }, { ...context, fieldKind: "text" }],
    ["Have you been referred to this job by a staffing/ employment agency?", { key: "referred_to_job", narrower: true }],
    ["Did an employee refer you to this position?", { key: "referred_to_job", narrower: true }],
    ["Have you been referred to this job?", { key: "referred_to_job" }],
    [KLA, { key: "ai_screening_consent" }, { ...context, fieldKind: "select" }],
    [NOTETAKER, { key: "ai_interview_recording_consent" }, { ...context, fieldKind: "radio" }]
  ];

  it.each(rows)("maps %s", async (question, expected, given = context) => {
    const result = await mapper.map(question, given);
    expect(result, JSON.stringify(result)).toMatchObject({ status: "MAPPED", key: expected.key, method: "deterministic", ...(expected.scope ? { scope: expected.scope } : {}) });
    if (result.status === "MAPPED") expect(result.narrower === true, question).toBe(expected.narrower === true);
  });

  it.each([
    ["Including your current position, have you ever been employed by the U.S. Federal Government, a contractor (including subsidiaries, parents, and affiliates) that performed work for the U.S. Federal Government, served in the Military, and/or were a Political Appointee?", "AMBIGUOUS"],
    ["Are you a current government official or were you a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?", null],
    ["Are you a current or past employee of a International, Federal, State or Local Government entity or agency?", null],
    ["Do you currently hold or are you seeking election or appointment at a federal, state, county or local government position?", null],
    ["Have you ever served as a “Special Government Employee”? A Special Government Employee is an officer or employee who is retained to perform temporary duties.", null],
    ["Do you have Military/Government work experience?", null],
    ["Have you ever had any job-related training in the U.S. Military?", null],
    ["Has your spouse or domestic partner ever served in the U.S. Military?", null],
    ["Are you a current or former military spouse?", null],
    ["If required, did you register with Selective Service System (SSS)? Please refer to www.sss.gov for requirement details", null],
    ["To your knowledge, have you ever had a security clearance/access suspended, denied, or revoked; or been debarred from government employment?", null],
    [APEX, "AMBIGUOUS"],
    ["Military Branch", null],
    // Someone else's service, applying, and a question not about the candidate stay with today's rules.
    ["Any ties to a federal employee in your circle?", "UNMAPPED"],
    ["Is your parent a government employee?", null],
    ["Do you know anyone who served in the military?", null],
    ["Have you ever applied for a federal job?", null],
    ["Is this position a government job?", "AMBIGUOUS"]
  ])("holds a compound or unknown part: %s", async (question, status) => {
    const result = await mapper.map(question, context);
    expect(result.status, JSON.stringify(result)).not.toBe("MAPPED");
    if (status) expect(result.status).toBe(status);
  });

  it("keeps relatives, conflicts of interest, debarment, and Department of Defense concerns on their own keys", async () => {
    const family = await mapper.map("Are you or any immediate family member a current or former government official?", context);
    const TRACK_162 = ["government_employment_ever", "military_service_ever", "government_or_military_service_ever"];
    expect(family.status === "MAPPED" ? TRACK_162.includes(family.key) : false).toBe(false);
    // (Track 169) Employment by a government agency defines officials broadly (relative_government_employee).
    expect(await mapper.map("Do you have any relatives employed by a government agency or who are public officials?", context))
      .toMatchObject({ status: "MAPPED", key: "relative_government_employee" });
    expect(await mapper.map("Have you ever been debarred, suspended, or excluded from participation in any federal government program?", context))
      .toMatchObject({ status: "MAPPED", key: "government_debarment_or_exclusion" });
    expect(await mapper.map("Do you have any concerns about working on Department of Defense projects?", context))
      .toMatchObject({ status: "MAPPED", key: "concerns_working_on_dod_projects" });
  });

  it("never reads a referral name box, a referral-source follow-up, or the candidate's own referrals as the referral question", async () => {
    for (const question of [
      "Name of the employee who referred you",
      "If you selected Employee Referral, Student Organization, University fair or networking event, or Other, please specify below (e.g., name of employee, organization, or event).",
      "Have you referred anyone to Fixture Group?"
    ]) {
      const result = await mapper.map(question, context);
      expect(result.status === "MAPPED" ? result.key : null, question).not.toBe("referred_to_job");
    }
  });
});

describe("(Track 165) government-owned companies and current employment", () => {
  const context = { postingCountryCode: "US", companyName: "Fixture Brands", fieldKind: "select" as const };
  const CONSTELLATION = "Have you ever worked for a government entity or otherwise been employed by the government?Example: Public office, elected official, government entity/department, government owned entity";

  it.each([
    [CONSTELLATION, "government_service_or_owned_entity_ever", true],
    ["Have you ever been employed by a government-owned company?", "government_owned_company_employment_ever", true],
    ["Have you ever worked for a state-owned enterprise?", "government_owned_company_employment_ever", true],
    ["Have you ever worked for a government or state-owned company?", "government_service_or_owned_entity_ever", true],
    ["Are you currently employed?", "currently_employed", false],
    ["Are you currently employed? If yes, may we speak to your present employer?", "currently_employed", true]
  ])("maps %s", async (question, key, narrower) => {
    const result = await mapper.map(question, context);
    expect(result, JSON.stringify(result)).toMatchObject({ status: "MAPPED", key, scope: { kind: "global" }, method: "deterministic" });
    if (result.status === "MAPPED") expect(result.narrower === true, question).toBe(narrower);
  });

  it.each([
    "Have you ever worked for a government contractor or a government-owned entity?",
    "Have you ever been employed by a foreign government or a government-owned entity?",
    "Have you ever worked for a government-controlled company?",
    "Are you a current government official or were you a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?",
    "Are you or have you been entrusted with a position or function in any government, international organization (such as the UN or World Bank), or state-controlled or state-owned bank, brokerage firm, or other enterprise?",
    "Have you ever served on the board of a state-owned company?",
    "Do you know anyone employed by a state-owned enterprise?",
    "Is your parent employed by a government-owned company?"
  ])("holds %s", async (question) => {
    const result = await mapper.map(question, context);
    expect(result.status, JSON.stringify(result)).not.toBe("MAPPED");
  });

  it("reads only the plain current-employment wordings as current employment", async () => {
    for (const question of [
      "Are you currently employed by a client, partner, or competitor of Fixture Co?",
      "Are you currently employed full-time?",
      "Are you currently employed, or have been employed in the last 12 months, by Fixture & Young or a Fixture & Young affiliate?"
    ]) {
      const result = await mapper.map(question, { ...context, companyName: "Fixture Co" });
      expect(result.status === "MAPPED" ? result.key : null, question).not.toBe("currently_employed");
    }
    expect(await mapper.map("Are you currently employed by Fixture Co?", { ...context, companyName: "Fixture Co" }))
      .toMatchObject({ status: "MAPPED", key: "previously_worked_here", narrower: true });
  });

  it("never maps termination or agreement questions to the work-history answers", async () => {
    for (const question of [
      "Have you ever been terminated or resigned in lieu of termination?",
      "Have you ever been involuntarily discharged (excluding workforce restructures) or asked to resign from a position?",
      "Have you ever been terminated for cause (e.g., violation of company policy)?",
      "Have you signed an agreement with a current/previous employer containing a provision relating to confidentiality of information, non competition, or non solicitation?"
    ]) {
      const result = await mapper.map(question, context);
      const key = result.status === "MAPPED" ? result.key : null;
      expect(["previously_worked_here", "currently_employed", "work_history_complete"].includes(key ?? ""), `${question} -> ${key}`).toBe(false);
    }
  });
});
