import { describe, expect, it } from "vitest";

import { isDeclineOption, isExclusiveOption, savedYesNoOption, sponsorshipDenialOption, sponsorshipListOption, standardAnswerOption } from "@internship-agent/domain";

/** A decline option is never a saved Yes or No (bugs/open/a-saved-no-to-a-yes-no-fact-picked-a-lone-prefer-not-to-say-option.md); fictional option lists. */
describe("decline options are never a saved Yes or No", () => {
  it.each(["Prefer not to say", "I prefer not to answer", "Decline to answer", "Choose not to disclose", "I'd rather not say", "I don’t wish to answer",
    "I do not want to disclose", "Decline", "I decline to self-identify", "No answer", "Prefer not to say."])("reads %s as a decline", (option) => {
    expect(isDeclineOption(option)).toBe(true);
  });

  it.each(["No", "Yes", "No, I have never worked at Fixture Co", "I have not previously been employed at Fixture Co", "No, I do not want to relocate",
    "No, I prefer not to relocate", "None", "Neither", "Not applicable", "No, I have no relatives at Fixture Co", "None of the above applies to me", "None of the above applies to me.",
    "I do not need any sponsorship"])("does not read %s as a decline", (option) => {
    expect(isDeclineOption(option)).toBe(false);
  });

  it("agrees with the multi-select exclusive reading of the plain declines", () => {
    for (const option of ["Prefer not to say", "I prefer not to answer", "Decline to answer", "Choose not to disclose"]) expect(isExclusiveOption(option)).toBe(true);
  });

  it.each<[string, string[]]>([
    ["previously_worked_here", ["Yes", "Prefer not to say"]],
    ["previously_worked_here", ["Yes, I have worked at Fixture Co", "I prefer not to answer"]],
    ["relatives_at_company", ["Yes", "Prefer not to say"]],
    ["relatives_at_company", ["Yes, I have relatives at Fixture Co", "Choose not to disclose"]],
    ["previously_worked_here", ["Current Employee", "Decline to answer"]]
  ])("a saved No to %s does not pick the list's lone decline option %j", (key, options) => {
    expect(savedYesNoOption(key, false, options)).toBeNull();
  });

  it("a saved No picks the one negated statement beside a decline option", () => {
    expect(savedYesNoOption("previously_worked_here", false, ["Yes, I have worked at Fixture Co", "I have not worked at Fixture Co", "Prefer not to say"]))
      .toBe("I have not worked at Fixture Co");
    expect(savedYesNoOption("relatives_at_company", false, ["Yes", "No", "Prefer not to say"])).toBe("No");
    expect(savedYesNoOption("previously_worked_here", false, ["Current Employee", "Neither", "Prefer not to say"])).toBe("Neither");
  });

  it("a saved Yes or No never picks a decline that starts with the same word", () => {
    expect(savedYesNoOption("age_18_or_older", false, ["Yes", "No, I prefer not to say"])).toBeNull();
    expect(savedYesNoOption("authorized_to_work", false, ["Yes", "No answer"])).toBeNull();
    expect(standardAnswerOption("us_citizen", false, ["Yes", "No, I prefer not to answer"])).toBeNull();
    expect(standardAnswerOption("us_citizen", false, ["Yes", "No", "Prefer not to say"])).toBe("No");
  });

  it("(Track 180) a saved relatives No still picks the family list's None of the above, also beside a decline", () => {
    expect(savedYesNoOption("relatives_at_company", false, ["Spouse", "Brother/Sister", "None of the above applies to me."])).toBe("None of the above applies to me.");
    expect(savedYesNoOption("relatives_at_company", false, ["Spouse", "Brother/Sister", "None of the above applies to me.", "Prefer not to say"]))
      .toBe("None of the above applies to me.");
    expect(savedYesNoOption("relatives_at_company", false, ["Spouse", "Brother/Sister", "Prefer not to say"])).toBeNull();
  });

  it("a saved sponsorship No never picks a decline that names sponsorship", () => {
    expect(sponsorshipDenialOption(["I need visa sponsorship", "I do not wish to answer about visa sponsorship"], false)).toBeNull();
    expect(sponsorshipListOption(["I need visa sponsorship", "I do not wish to answer about visa sponsorship"], false)).toBeNull();
    expect(sponsorshipListOption(["I do need sponsorship", "I do not need any sponsorship", "I do not wish to answer about sponsorship"], false))
      .toBe("I do not need any sponsorship");
    expect(sponsorshipListOption(["I do need sponsorship", "I do not need any sponsorship"], false)).toBe("I do not need any sponsorship");
  });
});
