// Track 232: the stop for a sign-in or create-account form on a site whose accounts the agent does not handle, and its reader.
// fixture: modelled on Total Quality Logistics' Avature career site (its posting on *.avature.net, its Apply now leading to an
// ApplicationMethods page on the employer's career host); names and hosts fictional.
import { describe, expect, it } from "vitest";

import { accountFormSiteName, accountFormStopReason, isAccountFormStop } from "@internship-agent/domain";

const PAGE = "https://careers.fixturefreight.example/en_US/FixtureCareers/ApplicationMethods?jobId=10001&source=External+Career+Site";
const POSTING = "https://fixturefreight.avature.net/en_US/FixtureCareers/JobDetail/10001";
const PREFIX = "Automatic browser run needs you: ";
const LEGACY = "The application site asks you to sign in or create an account first. Do that in the agent's browser, then start the run yourself.";

describe("accountFormStopReason (Track 232)", () => {
  it("names the host, Avature by its host, and the posting to apply from", () => {
    expect(accountFormStopReason(PAGE, POSTING)).toBe(
      "The application site at careers.fixturefreight.example (Avature) asks you to sign in or create an account first. The agent creates or signs in to accounts only on Workday and iCIMS sites and never signs in to your own accounts, so it typed nothing there; apply from the posting at https://fixturefreight.avature.net/en_US/FixtureCareers/JobDetail/10001 in your own browser."
    );
  });

  it("names no product for a host that does not name one", () => {
    expect(accountFormStopReason("https://jobs.fixtureworks.example/login", "https://jobs.fixtureworks.example/jobs/7")).toBe(
      "The application site at jobs.fixtureworks.example asks you to sign in or create an account first. The agent creates or signs in to accounts only on Workday and iCIMS sites and never signs in to your own accounts, so it typed nothing there; apply from the posting at https://jobs.fixtureworks.example/jobs/7 in your own browser."
    );
  });

  it("never prints the sign-in page's own address", () => {
    const reason = accountFormStopReason(PAGE, null);
    expect(reason.endsWith("; apply from the posting in your own browser.")).toBe(true);
    expect(reason).not.toContain("jobId");
  });
});

describe("accountFormSiteName (Track 232)", () => {
  it("reads Avature from the page or the posting host only", () => {
    expect(accountFormSiteName(PAGE, POSTING)).toBe("Avature");
    expect(accountFormSiteName("https://fixturefreight.avature.net/en_US/FixtureCareers/Login")).toBe("Avature");
    expect(accountFormSiteName("https://notavature.net/x")).toBeNull();
    expect(accountFormSiteName("https://jobs.fixtureworks.example/login", "https://jobs.fixtureworks.example/jobs/7")).toBeNull();
  });
});

describe("isAccountFormStop (Track 232)", () => {
  it("reads the new and the older wording, with or without the pipeline's prefix, and as a board label", () => {
    for (const text of [
      PREFIX + LEGACY,
      LEGACY,
      PREFIX + accountFormStopReason(PAGE, POSTING),
      accountFormStopReason(PAGE, POSTING),
      "The application site asks you to sign in or create an account first",
      "The application site at <site> (Avature) asks you to sign in or create an account first"
    ]) {
      expect(isAccountFormStop(text), text).toBe(true);
    }
  });

  it("does not read sign-in-choices, iCIMS-wall, Workday- or iCIMS-host, or no-form stops", () => {
    for (const text of [
      null,
      "",
      PREFIX + "No application form was reached at https://careers.fixturesoft.example/apply: the page shows only sign-in choices (\"Sign in using Microsoft\", \"Sign in using Google\"), and the agent does not sign in or create accounts for you. Sign in in the agent's browser, then start the run yourself.",
      PREFIX + "iCIMS needs an account at careers-fixture.icims.com before its application form, and the agent does not create iCIMS accounts. Sign in at careers-fixture.icims.com in the agent's browser, then start the run yourself.",
      PREFIX + "The application page at fixturefreight.wd5.myworkdayjobs.com shows Workday's sign-in or create-account form, which the agent's Workday account step did not take; nothing was typed there.",
      PREFIX + "The application page at careers-fixturefreight.icims.com shows iCIMS's sign-in or create-account form, which the agent's iCIMS account step did not take; nothing was typed there.",
      PREFIX + "No application form was found at https://careers.fixturelabs.example/apply. It may sit behind an Apply button; start the run yourself from the form's address."
    ]) {
      expect(isAccountFormStop(text), String(text)).toBe(false);
    }
  });
});
