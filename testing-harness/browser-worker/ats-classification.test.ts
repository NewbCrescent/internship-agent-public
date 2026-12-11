import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  adapterProfileFor,
  adoptablePopup,
  applicationWallReason,
  ATS_UNOWNED_CEILING,
  atsFlowFor,
  chooseAcceptOnlyControl,
  chooseApplyEntry,
  chooseConsentControl,
  chooseNavigationEntry,
  claimedSiteHoldReason,
  classifyAts,
  classifyFieldRole,
  closedJobRedirectIn,
  closedPostingNotice,
  COOKIE_CONSENT_ROOTS,
  cookieNoticeOffersOptIn,
  finalSubmitHoldReason,
  greenhouseEmbedTarget,
  hasApplicationFields,
  isCookieBannerCandidate,
  isGreenhouseClosedJobRedirect,
  isOracleEasyApplyFormPath,
  isSensitiveRole,
  multiStepStopReason,
  oracleApplyScreenOf,
  oracleAttachedResumeFromText,
  planAutofill,
  recognizeForm,
  requiredFieldsWithoutAnswer,
  ripplingClosedPostingNotice,
  signInChoicesNotice,
  siteWallReason,
  smartRecruitersOneClickReason,
  SUBMIT_DISABLED_PREFIX,
  SubmitControlDisabled,
  submitDisabledHold,
  submitDisabledMessage,
  submitTargetHoldReason,
  type ApplyEntryCandidate,
  type BrowserPage,
  type ConsentCandidate,
  type NavigationEntryCandidate,
  type OracleInspection,
  type RawControl
} from "@internship-agent/browser";
import { ATS_KINDS_NEEDING_APPROVAL, atsKindOwnsUrl, type BrowserField, type FillDecision, type RecognizedForm } from "@internship-agent/domain";
import { applicationUrlFor } from "@internship-agent/agent";

describe("ATS classification", () => {
  it("recognizes Greenhouse, Lever, Workday, and Handshake patterns", () => {
    expect(classifyAts("https://boards.greenhouse.io/example/jobs/1?gh_jid=1", "Jobs at Example", "Apply via Greenhouse").kind)
      .toBe("greenhouse");
    expect(classifyAts("https://jobs.lever.co/example/abc", "Example - Careers", "Posting-requirements powered by Lever").kind)
      .toBe("lever");
    expect(classifyAts("https://example.wd1.myworkdayjobs.com/Jobs", "Careers", "Visit Candidate Home on Workday").kind)
      .toBe("workday");
    expect(classifyAts("https://app.joinhandshake.com/jobs/9", "Handshake", "Apply on Handshake").kind)
      .toBe("handshake");
  });

  it("falls back to unknown below the confirm threshold", () => {
    const classification = classifyAts("https://careers.example.com/apply", "Apply", "Fill out the form below.");
    expect(classification.kind).toBe("unknown");
    expect(atsFlowFor(classification)).toBe("generic");
  });

  it("asks for confirmation in the middle band and auto-proceeds when confident", () => {
    expect(atsFlowFor({ kind: "greenhouse", confidence: 0.85, signals: [] })).toBe("auto");
    expect(atsFlowFor({ kind: "lever", confidence: 0.5, signals: [] })).toBe("confirm");
  });

  it("describes the Workday portal as multipage with eyes-on pauses", () => {
    expect(adapterProfileFor("workday")?.multipage).toBe(true);
    expect(adapterProfileFor("greenhouse")?.multipage).toBe(false);
    expect(adapterProfileFor("unknown")).toBe(null);
  });

  it("recognizes Oracle Cloud HCM and SmartRecruiters for display, and always asks the candidate to approve", () => {
    const oracle = classifyAts("https://ibwujb.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/11167", "Software Engineering Intern - Fixture Careers", "Apply Now");
    expect(oracle.kind).toBe("oracle");
    expect(atsFlowFor(oracle)).toBe("confirm");
    const smart = classifyAts("https://jobs.smartrecruiters.com/FixtureCo/744000000000000-software-intern", "Fixture Co Software Intern | SmartRecruiters", "I'm interested");
    expect(smart.kind).toBe("smartrecruiters");
    expect(atsFlowFor(smart)).toBe("confirm");
    expect(atsFlowFor({ kind: "oracle", confidence: 1, signals: [] })).toBe("confirm");
    expect(atsFlowFor({ kind: "smartrecruiters", confidence: 1, signals: [] })).toBe("confirm");
    expect(adapterProfileFor("oracle")?.multipage).toBe(true);
    expect(adapterProfileFor("smartrecruiters")?.multipage).toBe(true);
    // Greenhouse and Lever keep their automatic band; a posting about Oracle databases is not an Oracle site.
    expect(atsFlowFor(classifyAts("https://job-boards.greenhouse.io/fixture/jobs/1", "Job Application at Fixture", "Powered by Greenhouse"))).toBe("auto");
    expect(classifyAts("https://careers.example.com/jobs/1", "Data Intern", "Experience with Oracle Database and SQL is a plus.").kind).toBe("unknown");
  });

  it("recognizes Ashby's application page from its URL alone, and proceeds automatically", () => {
    // Ashby's page title names the company, and its text says only "Powered by" beside the logo.
    const ashby = classifyAts("https://jobs.ashbyhq.com/brightlane/c89ba377-fab3-4246-a0cf-9d954cf4c862/application", "Software Intern - Hybrid @ Brightlane", "Name\nEmail\nResume\nSubmit Application\nPowered by");
    expect(ashby.kind).toBe("ashby");
    expect(atsFlowFor(ashby)).toBe("auto");
    expect(classifyAts("https://www.fixture.example/careers?ashby_jid=42992916-9ca1-48ca-9378-f4a13ea3733d", "Careers", "Powered by Ashby").kind).toBe("ashby");
    expect(adapterProfileFor("ashby")?.multipage).toBe(false);
  });

  it("recognizes a SmartRecruiters posting at a national laboratory's company slug (LLNL runs)", () => {
    const llnl = classifyAts("https://jobs.smartrecruiters.com/LawrenceLivermoreNationalLaboratory/744000123456789-cybersecurity-undergraduate-intern", "Cybersecurity Undergraduate Intern", "Apply");
    expect(llnl.kind).toBe("smartrecruiters");
    expect(atsFlowFor(llnl)).toBe("confirm");
  });
});

describe("Dover and Rippling", () => {
  it("recognizes Dover's one-page form from its URL and proceeds automatically", () => {
    const dover = classifyAts("https://app.dover.io/apply/job/00000000-0000-4000-8000-0000000000d1/", "Software Engineering Intern", "Apply\nFirst Name *\nEmail *\nResume *\nApply\nJobs powered by");
    expect(dover.kind).toBe("dover");
    expect(dover.confidence).toBe(1);
    expect(atsFlowFor(dover)).toBe("auto");
    expect(adapterProfileFor("dover")?.multipage).toBe(false);
  });

  it("recognizes jobs.dover.com, where app.dover.io application links redirect, and proceeds automatically", () => {
    const dover = classifyAts("https://jobs.dover.com/job/00000000-0000-4000-8000-0000000000d1", "Data Scientist Intern", "Jobs powered by");
    expect(dover.kind).toBe("dover");
    expect(atsFlowFor(dover)).toBe("auto");
  });

  it("recognizes Rippling for display, and always asks the candidate to approve", () => {
    const rippling = classifyAts("https://ats.rippling.com/fixture/jobs/00000000-0000-4000-8000-0000000000e1", "Apply - Software Engineering Intern", "Application: Software Engineering Intern\nApply");
    expect(rippling.kind).toBe("rippling");
    expect(atsFlowFor(rippling)).toBe("confirm");
    expect(atsFlowFor({ kind: "rippling", confidence: 1, signals: [] })).toBe("confirm");
    expect(adapterProfileFor("rippling")?.multipage).toBe(true);
  });

  it("never reads a posting that names Dover Corporation, or a look-alike host, as Dover", () => {
    expect(classifyAts("https://dover.wd5.myworkdayjobs.com/en-US/Dover_Careers/job/Intern_R1", "Engineering Intern - Dover Corporation Careers", "Dover Corporation\nWorkday").kind).toBe("workday");
    expect(classifyAts("https://andover.io/careers", "Careers", "Apply").kind).not.toBe("dover");
    expect(classifyAts("https://andover.com/careers", "Careers", "Apply").kind).not.toBe("dover");
  });
});

describe("Jobvite and iCIMS, and posting pages behind an Apply link", () => {
  const entry = (overrides: Partial<ApplyEntryCandidate> & Pick<ApplyEntryCandidate, "index">): ApplyEntryCandidate => ({
    tag: "a", href: null, texts: [], className: "", frame: 0, ...overrides
  });

  it("recognizes Jobvite and iCIMS for display, and always asks the candidate to approve", () => {
    const jobvite = classifyAts("https://jobs.jobvite.com/fixturerobotics/job/oFixture1", "Software Intern | Fixture Robotics", "Apply\nPowered by Jobvite");
    expect(jobvite.kind).toBe("jobvite");
    expect(atsFlowFor(jobvite)).toBe("confirm");
    const icims = classifyAts("https://careers-x.icims.com/jobs/9001/job", "Software Intern | Careers at Fixture", "Apply for this job online\nSoftware Powered by iCIMS");
    expect(icims.kind).toBe("icims");
    expect(atsFlowFor(icims)).toBe("confirm");
    expect(atsFlowFor({ kind: "jobvite", confidence: 1, signals: [] })).toBe("confirm");
    expect(atsFlowFor({ kind: "icims", confidence: 1, signals: [] })).toBe("confirm");
    expect(adapterProfileFor("jobvite")?.multipage).toBe(true);
    expect(adapterProfileFor("icims")?.multipage).toBe(true);
  });

  it("follows iCIMS's Apply button and none of its share, referral, or social links", () => {
    const page = "https://careers-fixture.icims.com/jobs/9001/job";
    const apply = entry({
      index: 3, frame: 1, className: "iCIMS_Anchor iCIMS_Action_Button iCIMS_ApplyOnlineButton iCIMS_PrimaryButton",
      href: "https://careers-fixture.icims.com/jobs/9001/intern/job?mode=apply&apply=yes&in_iframe=1",
      texts: ["Apply for this job online Apply", "Apply for this job online"]
    });
    const candidates = [
      entry({ index: 0, frame: 1, href: "#", texts: ["Share"], className: "iCIMS_JobShareButton" }),
      entry({ index: 1, frame: 1, href: "https://careers-fixture.icims.com/jobs/9001/intern/referral?in_iframe=1", texts: ["Email this job to a friend Refer", "Email this job to a friend"] }),
      entry({ index: 2, frame: 1, href: "https://www.linkedin.com/shareArticle?url=fixture", texts: ["LinkedIn"] }),
      apply
    ];
    expect(chooseApplyEntry(page, candidates)).toEqual(apply);
  });

  it("follows Jobvite's first /apply link and never its Apply Later mail or share links", () => {
    const page = "https://jobs.jobvite.com/fixturerobotics/job/oFixture1";
    const first = entry({ index: 0, href: "https://jobs.jobvite.com/fixturerobotics/job/oFixture1/apply", texts: ["Apply"], className: "jv-button jv-button-apply" });
    const candidates = [
      entry({ index: 1, href: "mailto:?subject=Apply", texts: ["Apply Later"] }),
      entry({ index: 2, href: "", texts: ["LinkedIn"] }),
      entry({ index: 3, href: "https://jobs.jobvite.com/fixturerobotics/job/oFixture1/apply", texts: ["Apply"], className: "jv-button jv-button-apply" }),
      first
    ];
    expect(chooseApplyEntry(page, candidates)).toEqual(first);
  });

  it("never follows Apply with LinkedIn, Indeed, or a link to another site", () => {
    const page = "https://careers.fixturerobotics.example/jobs/1002";
    expect(chooseApplyEntry(page, [
      entry({ index: 0, tag: "button", texts: ["Apply with LinkedIn"] }),
      entry({ index: 1, href: "https://www.indeed.com/viewjob?jk=fixture", texts: ["Apply on Indeed"] }),
      entry({ index: 2, href: "https://www.linkedin.com/jobs/view/1", texts: ["Apply"] }),
      entry({ index: 3, href: "https://jobs.example-aggregator.com/fixture/1", texts: ["Apply"] })
    ])).toBeNull();
  });

  it("prefers the same site, and accepts a known ATS host", () => {
    const page = "https://careers.fixturerobotics.example/jobs/1001";
    const own = entry({ index: 1, href: "https://careers.fixturerobotics.example/jobs/1001/apply", texts: ["Apply Now"] });
    const greenhouse = entry({ index: 0, href: "https://boards.greenhouse.io/fixturerobotics/jobs/1", texts: ["Apply"] });
    expect(chooseApplyEntry(page, [greenhouse, own])).toEqual(own);
    expect(chooseApplyEntry(page, [greenhouse])).toEqual(greenhouse);
  });

  it("names iCIMS's account step and Jobvite's data-consent step, and nothing else", () => {
    expect(applicationWallReason("https://careers-fixture.icims.com/jobs/9001/intern/login?in_iframe=1", "Enter Your Information\nEmail"))
      .toMatch(/^iCIMS needs an account at careers-fixture\.icims\.com before its application form/);
    expect(applicationWallReason("https://jobs.jobvite.com/fixturerobotics/job/oFixture1/apply", "Data Consent\nLocation of Residence and Language:"))
      .toMatch(/^Jobvite asks you to accept its data-consent policy at jobs\.jobvite\.com/);
    expect(applicationWallReason("https://job-boards.greenhouse.io/fixture/jobs/1", "Data Consent")).toBeNull();
    expect(applicationWallReason("https://careers-fixture.icims.com/jobs/9001/job", "Apply for this job online")).toBeNull();
  });

  it("follows SmartRecruiters I'm interested and Im interested buttons and links on LLNL and ServiceNow postings", () => {
    const llnlPage = "https://jobs.smartrecruiters.com/LawrenceLivermoreNationalLaboratory/744000123456789-cybersecurity-undergraduate-intern";
    const llnlApply = entry({
      index: 1,
      tag: "a",
      href: "https://jobs.smartrecruiters.com/oneclick-ui/company/LawrenceLivermoreNationalLaboratory/publication/744000123456789",
      texts: ["I'm interested"],
      className: "js-oneclick"
    });
    const llnlCandidates = [
      entry({ index: 0, href: "#", texts: ["Share this job"], className: "share-btn" }),
      llnlApply,
      entry({ index: 2, href: "https://www.linkedin.com/sharing/share-offsite", texts: ["Share on LinkedIn"] })
    ];
    expect(chooseApplyEntry(llnlPage, llnlCandidates)).toEqual(llnlApply);

    // ServiceNow button with "Im interested" (no apostrophe) and curly apostrophe "I’m interested"
    const serviceNowPage = "https://jobs.smartrecruiters.com/ServiceNow/744000000000001-software-intern";
    const serviceNowButton = entry({
      index: 0,
      tag: "button",
      texts: ["Im interested"],
      className: "st-apply"
    });
    expect(chooseApplyEntry(serviceNowPage, [serviceNowButton])).toEqual(serviceNowButton);

    const curlyApostropheButton = entry({
      index: 0,
      tag: "button",
      texts: ["I’m interested"],
      className: "st-apply"
    });
    expect(chooseApplyEntry(serviceNowPage, [curlyApostropheButton])).toEqual(curlyApostropheButton);
  });

  it("handles cookie banner overlays and never chooses OneTrust, Privacy Preference Center, or cookie allow/accept as Apply entry", () => {
    const page = "https://jobs.smartrecruiters.com/ServiceNow/744000000000001-software-intern";
    const onetrustAccept = entry({
      index: 0,
      tag: "button",
      id: "onetrust-accept-btn-handler",
      texts: ["Accept All Cookies"],
      className: "onetrust-close-btn-handler"
    });
    const privacyPref = entry({
      index: 1,
      tag: "button",
      texts: ["Confirm My Choices"],
      className: "save-preference-btn-handler onetrust-close-btn-handler"
    });
    const cookieAllow = entry({
      index: 2,
      tag: "button",
      id: "cookie-allow-all",
      texts: ["Allow"],
      className: "cookie-banner-accept"
    });
    const applyEntry = entry({
      index: 3,
      tag: "a",
      href: "https://jobs.smartrecruiters.com/oneclick-ui/company/ServiceNow/publication/00000000-0000-4000-8000-000000000000",
      texts: ["I'm interested"],
      className: "js-oneclick"
    });

    // Alone, cookie banner candidates are never chosen
    expect(chooseApplyEntry(page, [onetrustAccept, privacyPref, cookieAllow])).toBeNull();

    // isCookieBannerCandidate classifies each overlay element
    expect(isCookieBannerCandidate(onetrustAccept)).toBe(true);
    expect(isCookieBannerCandidate(privacyPref)).toBe(true);
    expect(isCookieBannerCandidate(cookieAllow)).toBe(true);
    expect(isCookieBannerCandidate(applyEntry)).toBe(false);

    // When appearing before the real apply entry, the apply entry is reached rather than halted
    expect(chooseApplyEntry(page, [onetrustAccept, privacyPref, cookieAllow, applyEntry])).toEqual(applyEntry);

  });
});

describe("company careers pages: embedded Greenhouse, new-tab entries, closed postings", () => {
  const PAGE = "https://careers.fixturehealth.example/careers/jobs/7000002-intern?gh_jid=7000002";
  const EMBED = "https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000002";

  it("opens the Greenhouse application the page itself embeds, and never a guessed board", () => {
    expect(greenhouseEmbedTarget(PAGE, [PAGE, EMBED])).toBe(EMBED);
    // The embed's job must be the page's own job.
    expect(greenhouseEmbedTarget("https://careers.fixturehealth.example/careers/jobs?gh_jid=7000009", [EMBED])).toBeNull();
    // Greenhouse's embed script plus the page's gh_jid: the application that script builds.
    expect(greenhouseEmbedTarget("https://careers.fixturehealth.example/careers/jobs?gh_jid=7000003", ["https://boards.greenhouse.io/embed/job_board/js?for=fixturehealth"]))
      .toBe("https://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000003");
    expect(greenhouseEmbedTarget("https://careers.fixturehealth.example/careers/jobs", ["https://boards.greenhouse.io/embed/job_board/js?for=fixturehealth"])).toBeNull();
    expect(greenhouseEmbedTarget("https://careers.fixturehealth.example/careers/jobs?gh_jid=7000003", [
      "https://boards.greenhouse.io/embed/job_board/js?for=fixturehealth",
      "https://boards.greenhouse.io/embed/job_board/js?for=otherboard"
    ])).toBeNull();
    expect(greenhouseEmbedTarget(PAGE, ["https://job-boards.greenhouse.io.evil.example/embed/job_app?for=fixturehealth&token=7000002"])).toBeNull();
    expect(greenhouseEmbedTarget(PAGE, ["http://job-boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000002"])).toBeNull();
    expect(greenhouseEmbedTarget(PAGE, ["https://job-boards.greenhouse.io/embed/job_app?for=../x&token=7000002"])).toBeNull();
    expect(greenhouseEmbedTarget(PAGE, ["https://boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000002"]))
      .toBe("https://boards.greenhouse.io/embed/job_app?for=fixturehealth&token=7000002");
    expect(greenhouseEmbedTarget("https://careers.fixturehealth.example/careers/jobs?gh_jid=7000004", ["https://boards.eu.greenhouse.io/embed/job_board/js?for=fixturehealth"]))
      .toBe("https://job-boards.eu.greenhouse.io/embed/job_app?for=fixturehealth&token=7000004");
  });

  it("counts one Greenhouse job embedded at two Greenhouse hosts once (Track 97)", () => {
    // Zipline's shape (2026-11-28): the iframe's src on boards.greenhouse.io, the live frame redirected to job-boards.greenhouse.io.
    const page = "https://careers.fixturedrones.example/open-roles/7000005?gh_jid=7000005";
    const back = "&b=https%3A%2F%2Fcareers.fixturedrones.example%2Fopen-roles%2F7000005";
    expect(greenhouseEmbedTarget(page, [
      page,
      "https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005" + back,
      "https://boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005" + back
    ])).toBe("https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005");
    // Two different jobs at the two hosts are still two applications.
    expect(greenhouseEmbedTarget("https://careers.fixturedrones.example/open-roles", [
      "https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005",
      "https://boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000006"
    ])).toBeNull();
    // Two regions are two applications.
    expect(greenhouseEmbedTarget(page, [
      "https://job-boards.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005",
      "https://job-boards.eu.greenhouse.io/embed/job_app?for=fixturedrones&token=7000005"
    ])).toBeNull();
  });

  it("follows a new tab only to the same site, the company domain, or a known ATS host", () => {
    const POSTING = "https://jobs.fixturechips.example/careers/job/900001";
    const WORKDAY = "https://fixturechips.wd5.myworkdayjobs.com/External/job/US-CA-Santa-Clara/Robotics-Intern_JR1000001?source=Eightfold";
    expect(adoptablePopup(POSTING, [WORKDAY])).toBe(WORKDAY);
    expect(adoptablePopup(POSTING, ["https://www.jobaggregator.example/job/900001"])).toBeNull();
    expect(adoptablePopup(POSTING, [WORKDAY, WORKDAY])).toBeNull();
    expect(adoptablePopup(POSTING, ["about:blank"])).toBeNull();
    expect(adoptablePopup(POSTING, ["http://fixturechips.wd5.myworkdayjobs.com/External/job/X_JR1"])).toBeNull();
    expect(adoptablePopup(POSTING, [])).toBeNull();
  });

  it("names a posting page that says the job is closed", () => {
    expect(closedPostingNotice("Fixture Devices Careers\nThe page you are looking for no longer exists. We're sorry, but it looks like this job may be no longer available or does not exist."))
      .toBe("The page you are looking for no longer exists");
    expect(closedPostingNotice("Fixture Engineering\nWe’re sorry, that job does not exist or is not currently active.")).toBe("that job does not exist or is not currently active");
    expect(closedPostingNotice("The job you are looking for is no longer open.")).toBe("The job you are looking for is no longer open");
    expect(closedPostingNotice("Software Engineering Intern\nAbout the role: build robots.\nApply")).toBeNull();
    expect(closedPostingNotice("Error: The requested job could not be found.\nError: The job that you were looking for either does not exist or is no longer open.\nHere are our current job openings."))
      .toBe("The job that you were looking for either does not exist or is no longer open");
    const ASHBY_GONE = "Page not found\nThe page you requested was not found\nPowered by\nPrivacy Policy";
    expect(closedPostingNotice(ASHBY_GONE, "https://jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c1/application")).toBe("The page you requested was not found");
    expect(closedPostingNotice(ASHBY_GONE, "https://careers.fixturerobotics.example/jobs/1001")).toBeNull();
    expect(closedPostingNotice(ASHBY_GONE)).toBeNull();
    // Ashby's page for a closed job on a board it still serves (the stop capture's text, captured 2026-11-30, Track 121; board and id fictional).
    const ASHBY_JOB_GONE = "Job not found\nThe job you requested was not found.\nView all open positions\nPowered by\nPrivacy PolicySecurityVulnerability Disclosure";
    expect(closedPostingNotice(ASHBY_JOB_GONE, "https://jobs.ashbyhq.com/fixturerobotics/00000000-0000-4000-8000-0000000000c2/application")).toBe("The job you requested was not found");
    expect(closedPostingNotice(ASHBY_JOB_GONE, "https://careers.fixturerobotics.example/jobs/1002")).toBeNull();
    expect(closedPostingNotice(ASHBY_JOB_GONE)).toBeNull();
    expect(closedPostingNotice("Robotics Software Intern\nThis job has expired\nSorry, this job has expired\nSHARE THIS JOB\nI'm interested")).toBe("This job has expired");
    // Phenom career sites' expired-job views, captured 2026-12-02 (Track 130; company names fictional).
    expect(closedPostingNotice("Thanks for your interest in Fixture Networks. We are not accepting new applications for this role at this time. Please check back later for updates or explore other opportunities with us.\nMaybe you would like to consider the Categories below :"))
      .toBe("We are not accepting new applications for this role");
    expect(closedPostingNotice("Thanks for your interest in Fixture Networks. We’re not accepting new applications for this position at this time."))
      .toBe("We're not accepting new applications for this position");
    expect(closedPostingNotice("Internships in Fixture AI\nWe’re sorry…the job you are trying to apply for is no longer available.\nMaybe you would like to consider the Categories below :"))
      .toBe("the job you are trying to apply for is no longer available");
    expect(closedPostingNotice("Security Engineer Intern\nWe are accepting new applications for this role through December.\nApply")).toBeNull();
    expect(closedPostingNotice("We are not accepting new applications by email; apply online.\nApply")).toBeNull();
    // Lever's page for a posting it no longer serves (the stop captures of 2026-12-05, Track 172; board and id fictional).
    const LEVER_GONE = "Sorry, we couldn't find anything here\nThe job posting you're looking for might have closed, or it has been removed. (404 error).\nJobs powered by";
    expect(closedPostingNotice(LEVER_GONE, "https://jobs.lever.co/fixturerobotics/00000000-0000-4000-8000-0000000000e1/apply"))
      .toBe("The job posting you're looking for might have closed, or it has been removed");
    expect(closedPostingNotice(LEVER_GONE.replace(/'/g, "’"))).toBe("The job posting you're looking for might have closed, or it has been removed");
    expect(closedPostingNotice("Sorry, we couldn't find anything here\nJobs powered by")).toBeNull();
  });

  it("reads Eightfold's 'position is not valid' notice as closed (Track 186; captured 2026-12-05, title fictional)", () => {
    const EIGHTFOLD_GONE = "Search for job title or keywords\nLocation\n0 jobs\nThe position Fixture Software Intern is not valid. Please select a different position and try again";
    expect(closedPostingNotice(EIGHTFOLD_GONE, "https://fixture.eightfold.example/careers?start=0&location=United+States&sort_by="))
      .toBe("The position Fixture Software Intern is not valid. Please select a different position");
    expect(closedPostingNotice(EIGHTFOLD_GONE)).toBe("The position Fixture Software Intern is not valid. Please select a different position");
    expect(closedPostingNotice("This position is not valid for remote work.\nApply")).toBeNull();
  });

  it("names Greenhouse's redirect of a job it no longer lists to its board's error=true address (Track 186)", () => {
    expect(isGreenhouseClosedJobRedirect("https://job-boards.greenhouse.io/fixtureboard?error=true")).toBe(true);
    expect(isGreenhouseClosedJobRedirect("https://boards.greenhouse.io/embed/job_board?for=fixtureboard&error=true")).toBe(true);
    expect(isGreenhouseClosedJobRedirect("https://job-boards.greenhouse.io/fixtureboard")).toBe(false);
    expect(isGreenhouseClosedJobRedirect("https://job-boards.greenhouse.io/fixtureboard/jobs/4000001?error=true")).toBe(false);
    expect(isGreenhouseClosedJobRedirect("https://careers.fixture.example/x?error=true")).toBe(false);
    // DriveWealth's chain, read 2026-12-06 (board and job fictional).
    const loop = [
      "https://boards.greenhouse.io/fixtureboard/jobs/4000001?gh_jid=4000001",
      "https://job-boards.greenhouse.io/fixtureboard/jobs/4000001?gh_jid=4000001",
      "https://job-boards.greenhouse.io/fixtureboard?error=true",
      "https://boards.greenhouse.io/fixtureboard",
      "https://job-boards.greenhouse.io/fixtureboard",
      "https://boards.greenhouse.io/fixtureboard",
      "https://job-boards.greenhouse.io/fixtureboard"
    ];
    expect(closedJobRedirectIn(loop)).toBe("https://job-boards.greenhouse.io/fixtureboard?error=true");
    expect(closedJobRedirectIn(loop.filter((hop) => !hop.includes("error=true")))).toBeNull();
    expect(closedJobRedirectIn(loop.slice(2))).toBeNull();
  });

  it("reads Greenhouse's inactive-board page as closed, only on Greenhouse's board hosts (Track 196; captured 2026-12-06, board fictional)", () => {
    const INACTIVE = "Page not found\nThe job board you were viewing is no longer active.";
    expect(closedPostingNotice(INACTIVE, "https://job-boards.greenhouse.io/fixtureboard?error=true")).toBe("The job board you were viewing is no longer active");
    // The stop capture keeps the page's address without its query.
    expect(closedPostingNotice(INACTIVE, "https://job-boards.greenhouse.io/fixtureboard")).toBe("The job board you were viewing is no longer active");
    expect(closedPostingNotice(INACTIVE, "https://boards.greenhouse.io/embed/job_board?for=fixtureboard&error=true")).toBe("The job board you were viewing is no longer active");
    expect(closedPostingNotice(INACTIVE, "https://job-boards.eu.greenhouse.io/fixtureboard?error=true")).toBe("The job board you were viewing is no longer active");
    expect(closedPostingNotice(INACTIVE, "https://careers.fixture.example/jobs?error=true")).toBeNull();
    expect(closedPostingNotice(INACTIVE)).toBeNull();
    expect(closedPostingNotice("Page not found\nView all open jobs", "https://job-boards.greenhouse.io/fixtureboard?error=true")).toBeNull();
  });

  it("reads Rippling's job board shown for a removed posting as closed, only on ats.rippling.com (Track 181)", () => {
    const BOARD = "https://ats.rippling.com/fixturerobotics/jobs?rr_message=job_not_found";
    const BOARD_TEXT = "Fixture Robotics\n5 roles across all departments in all locations\nHuman Resources Intern (Summer 2027)\nView job";
    expect(ripplingClosedPostingNotice(BOARD, BOARD_TEXT)).toBe("This job post is no longer available");
    expect(closedPostingNotice(BOARD_TEXT, BOARD)).toBe("This job post is no longer available");
    expect(ripplingClosedPostingNotice("https://ats.rippling.com/fixturerobotics/jobs", `${BOARD_TEXT}\nThis job post is no longer available`)).toBe("This job post is no longer available");
    expect(ripplingClosedPostingNotice("https://ats.rippling.com/fixturerobotics/jobs/00000000-0000-4000-8000-0000000000f1", "Engineering Intern\nApply now")).toBeNull();
    expect(ripplingClosedPostingNotice("https://ats.rippling.com/fixturerobotics/jobs/00000000-0000-4000-8000-0000000000f1/apply?step=application", "Application: Engineering Intern\nFirst name*")).toBeNull();
    expect(ripplingClosedPostingNotice("https://ats.rippling.com/fixturerobotics/jobs?rr_message=other", BOARD_TEXT)).toBeNull();
    expect(ripplingClosedPostingNotice("https://careers.fixturerobotics.example/jobs?rr_message=job_not_found", "This job post is no longer available")).toBeNull();
    expect(closedPostingNotice(BOARD_TEXT)).toBeNull();
  });

  it("names a page that offers only sign-in choices", () => {
    expect(signInChoicesNotice("Sign in\nSelect a method below to Sign in. This allows you to access your profile or begin a new application.\nSign in using Microsoft\nSign in using LinkedIn\nSign in using Google\nSign in using Facebook\nFirst time here? Create an account"))
      .toEqual(["Sign in using Microsoft", "Sign in using LinkedIn", "Sign in using Google", "Sign in using Facebook"]);
    expect(signInChoicesNotice("Sign in with Google\nSign in with Google")).toBeNull();
    expect(signInChoicesNotice("Apply with LinkedIn\nSign in with Google\nFirst name\nEmail")).toBeNull();
    expect(signInChoicesNotice("If you are a Fixture Employee, Sign in here\nSign in")).toBeNull();
  });

  it("names SmartRecruiters' one-click application page, and no other page (Track 102)", () => {
    const posting = "https://jobs.smartrecruiters.com/FixtureRobotics/744000000000002-robotics-software-intern";
    expect(smartRecruitersOneClickReason("https://jobs.smartrecruiters.com/oneclick-ui/company/FixtureRobotics/publication/00000000-0000-4000-8000-000000000001", posting))
      .toBe("SmartRecruiters' one-click application at jobs.smartrecruiters.com draws its fields as SmartRecruiters page components the agent does not read yet, and SmartRecruiters applications are never sent automatically; apply in your own browser at https://jobs.smartrecruiters.com/FixtureRobotics/744000000000002-robotics-software-intern.");
    expect(smartRecruitersOneClickReason(posting, posting)).toBeNull();
    expect(smartRecruitersOneClickReason("https://jobs.smartrecruiters.com.evil.example/oneclick-ui/x", posting)).toBeNull();
    expect(smartRecruitersOneClickReason("http://jobs.smartrecruiters.com/oneclick-ui/x", posting)).toBeNull();
    expect(smartRecruitersOneClickReason("https://careers.fixturerobotics.example/oneclick-ui/x", posting)).toBeNull();
  });
});

describe("Paylocity", () => {
  it("recognizes recruiting.paylocity.com for display, and always asks the candidate to approve", () => {
    const paylocity = classifyAts("https://recruiting.paylocity.com/Recruiting/Jobs/Details/1000001", "Robotics Software Intern", "Apply\nPowered by\nPaylocity Privacy Policy");
    expect(paylocity.kind).toBe("paylocity");
    expect(atsFlowFor(paylocity)).toBe("confirm");
    expect(adapterProfileFor("paylocity")?.multipage).toBe(true);
    // A posting that names Paylocity the company on another site is not a Paylocity site.
    expect(classifyAts("https://careers.fixturerobotics.example/jobs/1001", "Software Intern at Paylocity", "Paylocity is hiring an intern.").kind).toBe("unknown");
  });

  it("keeps every kind left in the approval set on the confirm flow", () => {
    for (const kind of ATS_KINDS_NEEDING_APPROVAL) {
      expect(atsFlowFor({ kind: kind as Parameters<typeof atsFlowFor>[0]["kind"], confidence: 1, signals: [] })).toBe("confirm");
    }
    expect([...ATS_KINDS_NEEDING_APPROVAL].sort()).toEqual(["icims", "jobvite", "oracle", "paylocity", "rippling", "smartrecruiters"]);
  });
});

describe("cookie consent is rejected, never accepted", () => {
  const consent = (overrides: Partial<ConsentCandidate> & Pick<ConsentCandidate, "index">): ConsentCandidate => ({
    id: "", className: "", texts: [], optionalGroupsOff: false, ...overrides
  });
  const accept = consent({ index: 0, id: "onetrust-accept-btn-handler", className: "onetrust-close-btn-handler", texts: ["Accept All Cookies"] });

  it("clicks OneTrust's Reject All over its Accept All Cookies", () => {
    const reject = consent({ index: 1, id: "onetrust-reject-all-handler", texts: ["Reject All"] });
    expect(chooseConsentControl([accept, reject])).toEqual({ index: 1, kind: "reject", text: "Reject All" });
  });

  it("clicks nothing on a banner that offers only accept, even with OneTrust's close-handler class on it", () => {
    expect(chooseConsentControl([accept])).toBeNull();
    expect(chooseConsentControl([consent({ index: 0, texts: ["Allow all"] }), consent({ index: 1, texts: ["Got it"] })])).toBeNull();
    expect(chooseConsentControl([consent({ index: 0, id: "onetrust-pc-btn-handler", className: "cookie-setting-link", texts: ["Cookies Settings"] })])).toBeNull();
  });

  it("takes necessary-only, and Confirm My Choices only with every optional group off", () => {
    expect(chooseConsentControl([accept, consent({ index: 1, texts: ["Necessary only"] })])?.kind).toBe("necessary");
    const confirm = { index: 1, className: "save-preference-btn-handler onetrust-close-btn-handler", texts: ["Confirm My Choices"] };
    expect(chooseConsentControl([accept, consent({ ...confirm, optionalGroupsOff: false })])).toBeNull();
    expect(chooseConsentControl([accept, consent({ ...confirm, optionalGroupsOff: true })])).toEqual({ index: 1, kind: "necessary", text: "Confirm My Choices" });
  });

  it("closes the banner only when no reject or necessary-only control exists", () => {
    const close = consent({ index: 1, className: "onetrust-close-btn-handler onetrust-close-btn-ui banner-close-button ot-close-icon", texts: ["Close"] });
    expect(chooseConsentControl([accept, close])?.kind).toBe("close");
    expect(chooseConsentControl([accept, consent({ index: 1, texts: ["×"] })])?.kind).toBe("close");
    expect(chooseConsentControl([consent({ index: 0, texts: ["×"] }), consent({ index: 1, texts: ["Decline"] })])?.kind).toBe("reject");
  });

  it("clicks Cookiebot's decline button", () => {
    const allow = consent({ index: 0, id: "CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll", texts: ["Allow all"] });
    const decline = consent({ index: 1, id: "CybotCookiebotDialogBodyButtonDecline", texts: ["Deny"] });
    expect(chooseConsentControl([allow, decline])?.index).toBe(1);
    expect(chooseConsentControl([allow, consent({ index: 1, id: "CybotCookiebotDialogBodyButtonDecline", texts: [] })])?.kind).toBe("reject");
  });

  it("keeps every in-page copy of the cookie-consent roots equal to COOKIE_CONSENT_ROOTS, CookieYes included (Track 102)", () => {
    const copies: string[] = [];
    for (const name of ["cookie-consent.ts", "site-navigation.ts", "stepped-form.ts", "handshake-executor.ts", "announcement-dialog.ts", "standing-dialog.ts"]) {
      const source = readFileSync(fileURLToPath(new URL("../../packages/browser/src/" + name, import.meta.url)), "utf8");
      for (const match of source.matchAll(/\bconst (?:CONSENT_ROOTS|COOKIE_ROOTS|ROOTS) = '([^']+)'/g)) copies.push(match[1] ?? "");
    }
    expect(copies).toHaveLength(10);
    const withOsano = `${COOKIE_CONSENT_ROOTS}, .osano-cm-window`;
    for (const copy of copies) expect([COOKIE_CONSENT_ROOTS, withOsano]).toContain(copy);
    expect(copies.filter((copy) => copy === withOsano)).toHaveLength(1);
    const roots = COOKIE_CONSENT_ROOTS.split(", ");
    for (const root of [".cky-consent-container", ".cky-modal", ".cky-btn-revisit-wrapper", "#cookie-law-info-bar"]) expect(roots).toContain(root);
  });

  it("closes CookieYes's opt-out banner without its Do Not Sell link, and rejects on its consent banner (captured class names, Track 102)", () => {
    expect(chooseConsentControl([
      consent({ index: 0, className: "cky-banner-btn-close", texts: ["Close"] }),
      consent({ index: 1, className: "cky-btn cky-btn-do-not-sell", texts: ["Do Not Sell or Share My Personal Information"] })
    ])).toEqual({ index: 0, kind: "close", text: "Close" });
    expect(chooseConsentControl([
      consent({ index: 0, className: "cky-btn cky-btn-customize", texts: ["Customize"] }),
      consent({ index: 1, className: "cky-btn cky-btn-reject", texts: ["Reject All"] }),
      consent({ index: 2, className: "cky-btn cky-btn-accept", texts: ["Accept All"] })
    ])).toEqual({ index: 1, kind: "reject", text: "Reject All" });
  });

  it("clicks Oracle's I DECLINE over I CONSENT and handles first-person reject and consent phrasing (Track 126)", () => {
    expect(chooseConsentControl([
      consent({ index: 0, className: "cookie-consent__read-more", texts: ["Learn more", "Learn more about cookies"] }),
      consent({ index: 1, className: "cookie-consent__button button accept app-dialog__footer-button large", texts: ["I CONSENT"] }),
      consent({ index: 2, className: "cookie-consent__button button decline app-dialog__footer-button large", texts: ["I DECLINE"] })
    ])).toEqual({ index: 2, kind: "reject", text: "I DECLINE" });
    for (const label of ["I reject", "I reject all", "I refuse", "I deny", "I do not consent", "Don't consent"]) {
      expect(chooseConsentControl([
        consent({ index: 0, texts: ["I consent"] }),
        consent({ index: 1, texts: [label] })
      ])).toEqual({ index: 1, kind: "reject", text: label });
    }
    expect(chooseConsentControl([consent({ index: 0, texts: ["I consent"] })])).toBeNull();
  });
});

describe("Track 178: an accept-only cookie notice is accepted only when nothing else is offered", () => {
  const consent = (overrides: Partial<ConsentCandidate> & Pick<ConsentCandidate, "index">): ConsentCandidate => ({
    id: "", className: "", texts: [], optionalGroupsOff: false, ...overrides
  });
  const only = (...texts: string[]) => [consent({ index: 0, texts })];

  it("accepts Worthington's captured notice (Learn more and ACCEPT), which the reject-first choice leaves alone", () => {
    const worthington = [
      consent({ index: 0, className: "cookie-consent__read-more", texts: ["Learn more", "Learn more about the cookie policy", "Learn more about the cookie policy"] }),
      consent({ index: 1, className: "cookie-consent__button button accept app-dialog__footer-button large", texts: ["ACCEPT"] })
    ];
    expect(chooseConsentControl(worthington)).toBeNull();
    expect(chooseAcceptOnlyControl(worthington)).toEqual({ index: 1, kind: "accept", text: "ACCEPT" });
  });

  it("accepts nothing when a reject, necessary-only, close, or Confirm My Choices control exists", () => {
    expect(chooseAcceptOnlyControl([
      consent({ index: 0, className: "cookie-consent__read-more", texts: ["Learn more"] }),
      consent({ index: 1, className: "cookie-consent__button button accept app-dialog__footer-button large", texts: ["I CONSENT"] }),
      consent({ index: 2, className: "cookie-consent__button button decline app-dialog__footer-button large", texts: ["I DECLINE"] })
    ])).toBeNull();
    const accept = consent({ index: 0, id: "onetrust-accept-btn-handler", texts: ["Accept All Cookies"] });
    expect(chooseAcceptOnlyControl([accept, consent({ index: 1, texts: ["Necessary only"] })])).toBeNull();
    expect(chooseAcceptOnlyControl([accept, consent({ index: 1, texts: ["Close"] })])).toBeNull();
    expect(chooseAcceptOnlyControl([accept, consent({ index: 1, texts: ["Confirm My Choices"], optionalGroupsOff: true })])).toBeNull();
  });

  it("accepts a plain accept, never a settings link, an empty notice, or a newsletter or marketing opt-in", () => {
    for (const label of ["Allow all", "Got it", "I agree"]) expect(chooseAcceptOnlyControl(only(label))).toEqual({ index: 0, kind: "accept", text: label });
    expect(chooseAcceptOnlyControl([consent({ index: 0, id: "onetrust-accept-btn-handler", texts: ["Accept All Cookies"] })]))
      .toEqual({ index: 0, kind: "accept", text: "Accept All Cookies" });
    expect(chooseAcceptOnlyControl([consent({ index: 0, id: "onetrust-pc-btn-handler", className: "cookie-setting-link", texts: ["Cookies Settings"] })])).toBeNull();
    expect(chooseAcceptOnlyControl([])).toBeNull();
    expect(chooseAcceptOnlyControl(only("Accept and subscribe to our newsletter"))).toBeNull();
    expect(chooseAcceptOnlyControl(only("Subscribe"))).toBeNull();
    expect(chooseAcceptOnlyControl(only("Accept", "Accept marketing emails"))).toBeNull();
  });

  it("reads a notice's text as an opt-in only for newsletter, subscription, or marketing-message wording", () => {
    expect(cookieNoticeOffersOptIn("We use cookies for analytics and marketing purposes.")).toBe(false);
    expect(cookieNoticeOffersOptIn("Accept to receive our newsletter")).toBe(true);
    expect(cookieNoticeOffersOptIn("fixture-robotics.example uses cookies to store information on your computer. Learn more Accept")).toBe(false);
  });
});

describe("site navigation", () => {
  const field = (overrides: Partial<BrowserField> & Pick<BrowserField, "id" | "label">): BrowserField => ({ kind: "text", required: false, ...overrides });
  const nav = (overrides: Partial<NavigationEntryCandidate> & Pick<NavigationEntryCandidate, "index">): NavigationEntryCandidate => ({
    tag: "button", href: null, texts: [], className: "", frame: 0, submitsForm: false, ...overrides
  });
  const PAGE = "https://careers.fixturerobotics.example/jobs/1001";

  it("counts identity, resume, and work-authorization fields as an application form, and nothing else", () => {
    expect(hasApplicationFields([field({ id: "first", label: "First Name" })])).toBe(true);
    expect(hasApplicationFields([field({ id: "email", label: "Email", kind: "email" })])).toBe(true);
    expect(hasApplicationFields([field({ id: "resume", label: "Resume", kind: "file" })])).toBe(true);
    expect(hasApplicationFields([
      field({ id: "copy-link-1", label: "Copy link" }),
      field({ id: "q", label: "Search jobs" }),
      field({ id: "alert", label: "Email me job alerts", kind: "email" }),
      field({ id: "ot-group-id-C0002", label: "Performance Cookies", kind: "checkbox" }),
      field({ id: "start", label: "What is your available start date?" })
    ])).toBe(false);
  });

  it("prefers a guest choice and never follows sign-in, account creation, third-party apply, sharing, cookies, or a form's submit", () => {
    const signIn = nav({ index: 0, texts: ["Sign in"] });
    const create = nav({ index: 1, texts: ["Create account"] });
    const linkedin = nav({ index: 2, texts: ["Apply with LinkedIn"] });
    const guest = nav({ index: 3, texts: ["Apply as guest"] });
    expect(chooseNavigationEntry(PAGE, [signIn, create, linkedin, guest], new Set(), false)).toEqual({ candidate: guest, kind: "guest" });
    expect(chooseNavigationEntry(PAGE, [signIn, create, linkedin], new Set(), false)).toBeNull();
    expect(chooseNavigationEntry(PAGE, [nav({ index: 0, texts: ["Share"] }), nav({ index: 1, id: "onetrust-accept-btn-handler", texts: ["Accept All Cookies"] })], new Set(), false)).toBeNull();
    const submit = nav({ index: 0, texts: ["Continue"], submitsForm: true });
    expect(chooseNavigationEntry(PAGE, [submit], new Set(), false)).toBeNull();
    expect(chooseNavigationEntry(PAGE, [nav({ index: 0, texts: ["Apply"], submitsForm: true })], new Set(), false)).toBeNull();
  });

  it("follows the posting's Apply, then manual, and continue only on a page with no question", () => {
    const apply = nav({ index: 1, tag: "a", href: `${PAGE}/apply`, texts: ["Apply"] });
    const manual = nav({ index: 2, texts: ["Apply manually"] });
    const proceed = nav({ index: 3, texts: ["Continue"] });
    expect(chooseNavigationEntry(PAGE, [proceed, manual, apply], new Set(), false)?.kind).toBe("apply");
    expect(chooseNavigationEntry(PAGE, [proceed, manual], new Set(), false)?.kind).toBe("manual");
    expect(chooseNavigationEntry(PAGE, [proceed], new Set(), false)).toEqual({ candidate: proceed, kind: "advance" });
    expect(chooseNavigationEntry(PAGE, [proceed], new Set(), true)).toBeNull();
  });

  it("skips an entry already followed and a link to another site", () => {
    const apply = nav({ index: 0, tag: "a", href: `${PAGE}/apply`, texts: ["Apply"] });
    expect(chooseNavigationEntry(PAGE, [apply], new Set([`${PAGE}/apply`]), false)).toBeNull();
    const guest = nav({ index: 0, texts: ["Continue as guest"] });
    expect(chooseNavigationEntry(PAGE, [guest], new Set([`${PAGE}#Continue as guest`]), false)).toBeNull();
    expect(chooseNavigationEntry(PAGE, [nav({ index: 0, tag: "a", href: "https://jobs.aggregator.example/apply/1", texts: ["Apply"] })], new Set(), false)).toBeNull();
  });

  it("names Oracle Cloud HCM's email step as a wall, and no other page", () => {
    const oracle = "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10001";
    expect(siteWallReason(`${oracle}/apply/email`, [field({ id: "primary-email", label: "Email Address", kind: "email" })]))
      .toBe("Oracle Cloud HCM asks for your email at fixture.fa.ocs.oraclecloud.com, then emails you a one-time code, before its application form; the agent does not take that step yet. Apply in your own browser.");
    expect(siteWallReason(oracle, [])).toBeNull();
    expect(siteWallReason("https://careers.fixturerobotics.example/apply/email", [field({ id: "email", label: "Email", kind: "email" })])).toBeNull();
  });

  it("stops at a page with Next and no submit, never at one that shows a submit", () => {
    expect(multiStepStopReason("https://careers.fixturerobotics.example/apply", { submit: false, next: "Next" }))
      .toBe("The application at careers.fixturerobotics.example continues over several pages (its button says \"Next\"), and the agent fills several-page forms only on sites it has an adapter for. Finish this application in your own browser.");
    expect(multiStepStopReason("https://careers.fixturerobotics.example/apply", { submit: true, next: "Next" })).toBeNull();
    expect(multiStepStopReason("https://careers.fixturerobotics.example/apply", { submit: false, next: null })).toBeNull();
  });
});

describe("canonical field roles", () => {
  it("marks demographic questions sensitive", () => {
    expect(classifyFieldRole({ id: "g", label: "Gender", kind: "select", required: false })).toBe("eeo");
    expect(classifyFieldRole({ id: "v", label: "Veteran status", kind: "radio", required: true })).toBe("eeo");
    expect(classifyFieldRole({ id: "r", label: "How would you describe your racial/ethnic background? (mark all that apply)", kind: "select", required: false })).toBe("eeo");
    expect(isSensitiveRole("eeo")).toBe(true);
    expect(isSensitiveRole("email")).toBe(false);
  });

  it("pauses sensitive fields even when memory could answer", () => {
    const form = recognizeForm("https://example.com/apply", "Apply", [
      { tag: "select", id: "gender", label: "Gender", options: ["A", "B"] } as RawControl
    ]);
    const plan = planAutofill(form, {
      profile: {},
      resolutions: new Map(),
      packageAnswers: [],
      variantId: null
    });
    expect(plan.decisions[0]?.action).toBe("pause");
    expect(plan.pauses[0]?.sensitive).toBe(true);
  });
});

describe("site ownership (Track 38)", () => {
  const PHENOM_STEPS_URL = "https://careers.fixturelabs.example/us/en/apply?jobSeqNo=R300003&step=1&stepname=personalInformation";

  it("never takes a Phenom-shaped step that mentions Workday on an employer host for Workday", () => {
    const classification = classifyAts(
      PHENOM_STEPS_URL,
      "Applying for a job | Fixture Labs Careers",
      "My Information\nMy experience\nApplication Questions\nReview\nFor Fixture Labs internal employees, please submit your application internally directly through Workday.\nNext"
    );
    expect(classification.kind).toBe("unknown");
    expect(atsFlowFor(classification)).toBe("generic");
  });

  it("drops Workday's weak URL word and careers-title signals", () => {
    expect(classifyAts("https://careers.example.com/jobs/1?src=workday", "Careers", "Apply").kind).not.toBe("workday");
    expect(classifyAts("https://careers.example.com/jobs/1", "Careers at Example", "Candidate Home").kind).not.toBe("workday");
    const own = classifyAts("https://fixture.wd5.myworkdayjobs.com/en-US/careers/job/Intern_R1", "Intern - Workday", "Candidate Home");
    expect(own.kind).toBe("workday");
    expect(own.confidence).toBe(1);
  });

  it("keeps a kind below the automatic band off its own site unless it carries its embed marker", () => {
    const offSite = classifyAts("https://careers.fixture.example/jobs/1", "Job Application for Intern at Fixture", "Powered by Greenhouse boards.greenhouse");
    expect(offSite.kind).toBe("greenhouse");
    expect(offSite.confidence).toBeLessThanOrEqual(ATS_UNOWNED_CEILING);
    expect(atsFlowFor(offSite)).toBe("confirm");
    const embedded = classifyAts("https://careers.fixture.example/jobs/1?gh_jid=1", "Job Application for Intern at Fixture", "Powered by Greenhouse boards.greenhouse");
    expect(embedded.kind).toBe("greenhouse");
    expect(embedded.confidence).toBeGreaterThanOrEqual(0.6);
    expect(atsFlowFor(embedded)).toBe("auto");
  });

  it("never lets a several-page kind proceed by itself in the generic flow", () => {
    expect(atsFlowFor({ kind: "workday", confidence: 1, signals: [] })).toBe("confirm");
  });

  it("tells each kind's own site from any other", () => {
    const cases: Array<[string, string, boolean]> = [
      ["workday", "https://fixture.wd5.myworkdayjobs.com/en-US/careers", true],
      ["workday", "https://x.myworkdaysite.com/recruiting/fixture", true],
      ["workday", PHENOM_STEPS_URL, false],
      ["greenhouse", "https://job-boards.greenhouse.io/fixture/jobs/1", true],
      ["greenhouse", "https://careers.fixture.example/jobs?gh_jid=123", true],
      ["greenhouse", "https://careers.fixture.example/jobs/123", false],
      ["ashby", "https://careers.fixture.example/jobs?ashby_jid=abc", true],
      ["dover", "https://app.dover.io/apply/job/1", true],
      ["dover", "https://jobs.dover.com/job/1", true],
      ["dover", "https://dover.com/careers", false],
      ["dover", "https://andover.io/apply", false],
      ["handshake", "https://app.joinhandshake.com/apply/1", true],
      ["unknown", "https://app.joinhandshake.com/apply/1", false],
      ["workday", "javascript:alert(1)//myworkdayjobs.com", false],
      ["workday", "not a url", false]
    ];
    for (const [kind, url, owned] of cases) expect(atsKindOwnsUrl(kind, url), `${kind} ${url}`).toBe(owned);
  });

  it("holds a submit on a page not at its last step or with no form-owned submit control", () => {
    expect(submitTargetHoldReason({ url: PHENOM_STEPS_URL, submitShown: true, stepButtons: { submit: false, next: "Next" } }))
      .toMatch(/^The application at careers\.fixturelabs\.example still shows a "Next" button/);
    expect(submitTargetHoldReason({ url: PHENOM_STEPS_URL, submitShown: false, stepButtons: null }))
      .toMatch(/^No submit control of the application form itself/);
    expect(submitTargetHoldReason({ url: PHENOM_STEPS_URL, submitShown: true, stepButtons: { submit: true, next: "Next" } })).toBeNull();
    expect(submitTargetHoldReason({ url: PHENOM_STEPS_URL, submitShown: null, stepButtons: null })).toBeNull();
  });

  it("holds a policy submit whose page and recorded address are off the recognized kind's site", () => {
    const offSite = "https://careers.fixturelabs.example/us/en/apply";
    expect(claimedSiteHoldReason({ atsKind: "workday", pageUrl: offSite, runUrl: offSite })).toContain("is not on Workday's own site");
    expect(claimedSiteHoldReason({ atsKind: "workday", pageUrl: "https://fixture.wd5.myworkdayjobs.com/en-US/careers", runUrl: offSite })).toBeNull();
    expect(claimedSiteHoldReason({ atsKind: "workday", pageUrl: offSite, runUrl: "https://fixture.wd5.myworkdayjobs.com/en-US/careers" })).toBeNull();
    expect(claimedSiteHoldReason({ atsKind: "unknown", pageUrl: offSite, runUrl: offSite })).toBeNull();
  });

  it("lets the policy click only a control that reads as the final submit on a site without a captured confirmation (Track 80)", () => {
    const url = "https://careers.fixturelabs.example/us/en/apply";
    for (const label of ["Submit", "Submit Application", "Submit application →", "Apply", "Apply Now", "Send application", "Complete application"]) {
      expect(finalSubmitHoldReason({ url, label })).toBeNull();
    }
    const held: Array<string | null> = ["Upload", "Next", "Accept", "Accept all", "Apply with LinkedIn", "Submit resume", "Save and submit later", "Sign in", "Subscribe", "Sign up", "Notify me", "Join", "Join our talent community", "Submit and join", `Submit ${"x".repeat(54)}`, "", null];
    expect(`Submit ${"x".repeat(54)}`).toHaveLength(61);
    for (const label of held) {
      const reason = finalSubmitHoldReason({ url, label });
      expect(reason).toMatch(/^No control reading as the application's final submit/);
      expect(reason).toContain("careers.fixturelabs.example");
      if (label) expect(reason).not.toContain(label);
    }
  });
});

describe("Track 151: a submit the site keeps disabled", () => {
  /** Fictional labels; Fixture Hire is not a real employer. */
  const field = (id: string, label: string, required: boolean, kind: BrowserField["kind"] = "text"): BrowserField => ({ id, label, kind, required });
  const decision = (fieldId: string, action: FillDecision["action"]): FillDecision => ({
    fieldId,
    action,
    value: action === "fill" || action === "choose" ? "fixture" : null,
    basis: null,
    reason: "fixture",
    pause: null
  });
  const LONG = `Please describe ${"x".repeat(90)}`;
  const shape: RecognizedForm = {
    url: "https://jobs.fixturehire.example/fixture/jobs/3/apply",
    title: "Apply",
    fields: [
      field("none", "No decision at all", true),
      field("filled", "First name", true),
      field("skipped", "Skipped question", true),
      field("chosen", "Chosen list", true, "select"),
      field("paused", "Paused question", true, "radio"),
      field("checked", "Checked box", true, "checkbox"),
      field("uploaded", "Resume", true, "file"),
      field("kept", "Kept phone code", true, "select"),
      field("optional", "Optional question", false),
      field("long", LONG, true)
    ]
  };
  const decisions: FillDecision[] = [
    decision("filled", "fill"),
    decision("skipped", "skip"),
    decision("chosen", "choose"),
    decision("paused", "pause"),
    decision("checked", "check"),
    decision("uploaded", "upload"),
    decision("kept", "keep")
  ];
  const REOPEN = "reopen it with pnpm pipeline:retry --reopen-unsubmitted.";

  it("lists required fields with no decision, a skip, or a pause, in form order, labels clipped to 80 characters", () => {
    const labels = requiredFieldsWithoutAnswer(shape, decisions);
    expect(labels).toEqual(["No decision at all", "Skipped question", "Paused question", `${LONG.slice(0, 79)}…`]);
    expect(labels[3]).toHaveLength(80);
  });

  it("names the empty required fields in its note, at most five, and points to the reopen", () => {
    const none = submitDisabledMessage([]);
    expect(none.startsWith(SUBMIT_DISABLED_PREFIX)).toBe(true);
    expect(none).toContain("the form likely has a required question the agent did not read");
    expect(none.endsWith(REOPEN)).toBe(true);
    const two = submitDisabledMessage(["Question one", "Question two"]);
    expect(two.startsWith(SUBMIT_DISABLED_PREFIX)).toBe(true);
    expect(two).toContain('("Question one", "Question two")');
    expect(two.endsWith(REOPEN)).toBe(true);
    const seven = submitDisabledMessage(["q1", "q2", "q3", "q4", "q5", "q6", "q7"]);
    expect(seven.startsWith(SUBMIT_DISABLED_PREFIX)).toBe(true);
    expect(seven).toContain('"q5", and 2 more)');
    expect(seven).not.toContain('"q6"');
    expect(seven.endsWith(REOPEN)).toBe(true);
  });

  it("holds only a submit control that stays disabled, and treats a page that cannot tell as enabled", async () => {
    const page = (submitControlDisabled?: () => Promise<boolean>): BrowserPage => ({ submitControlDisabled } as unknown as BrowserPage);
    const input = { form: shape, decisions, waitMs: 0, pollMs: 1 };
    expect(await submitDisabledHold(page(), input)).toBeNull();
    expect(await submitDisabledHold(page(async () => false), input)).toBeNull();
    let reads = 0;
    expect(await submitDisabledHold(page(async () => (reads += 1) === 1), { ...input, waitMs: 1_000 })).toBeNull();
    expect(reads).toBe(2);
    const held = await submitDisabledHold(page(async () => true), input);
    expect(held).toBeInstanceOf(SubmitControlDisabled);
    expect(held?.message).toBe(submitDisabledMessage(requiredFieldsWithoutAnswer(shape, decisions)));
    expect(await submitDisabledHold(page(async () => { throw new Error("detached"); }), input)).toBeNull();
  });
});

describe("Workable (Track 77)", () => {
  it("recognizes apply.workable.com and proceeds automatically, like Dover", () => {
    const workable = classifyAts("https://apply.workable.com/fixturerobotics/j/FIXTURE001/apply/", "Software Engineering Intern - Fixture Robotics", "Submit application\nPowered byWorkable");
    expect(workable.kind).toBe("workable");
    expect(atsFlowFor(workable)).toBe("auto");
    expect(adapterProfileFor("workable")?.multipage).toBe(false);
    expect(ATS_KINDS_NEEDING_APPROVAL.has("workable")).toBe(false);
  });

  it("keeps a page that only mentions Workable off its own site below the automatic band", () => {
    const elsewhere = classifyAts("https://careers.fixturerobotics.example/jobs/1001", "Software Intern", "Apply below\nPowered by Workable");
    expect(elsewhere.confidence).toBeLessThanOrEqual(ATS_UNOWNED_CEILING);
    expect(atsFlowFor(elsewhere)).not.toBe("auto");
  });

  it("owns only Workable's hosts", () => {
    expect(atsKindOwnsUrl("workable", "https://apply.workable.com/x/j/ABC123/apply/")).toBe(true);
    expect(atsKindOwnsUrl("workable", "https://careers.fixturerobotics.example/jobs/1001")).toBe(false);
  });

  it("opens a Workable posting's application page", () => {
    expect(applicationUrlFor({ sourceUrl: "https://apply.workable.com/fixturerobotics/j/ABC12345/" })).toBe("https://apply.workable.com/fixturerobotics/j/ABC12345/apply/");
    expect(applicationUrlFor({ sourceUrl: "https://apply.workable.com/fixturerobotics/j/ABC12345/apply/" })).toBe("https://apply.workable.com/fixturerobotics/j/ABC12345/apply/");
  });
});

describe("Paycom's Getting You Started step (Track 77)", () => {
  const PAYCOM = "https://paycomonline.net/v4/ats/web.php/portal/0123456789abcdef0123456789abcdef/jobs/1000001";
  const field = (overrides: Partial<BrowserField> & Pick<BrowserField, "id" | "label">): BrowserField => ({ kind: "text", required: true, ...overrides });
  const started = [
    field({ id: "first", label: "Legal First Name" }),
    field({ id: "last", label: "Legal Last Name" }),
    field({ id: "email", label: "Email Address", kind: "email" }),
    field({ id: "confirm", label: "Confirm Email", kind: "email" })
  ];

  it("names the step as a wall before anything is typed", () => {
    expect(siteWallReason(PAYCOM, started)).toBe(
      "Paycom asks for your name and email at paycomonline.net (\"Getting You Started\") before its application, and the agent has no Paycom adapter yet. Apply in your own browser."
    );
  });

  it("is Paycom's only, and never a form with an upload or without Confirm Email", () => {
    expect(siteWallReason("https://careers.fixturerobotics.example/jobs/1001/apply", started)).toBeNull();
    expect(siteWallReason(PAYCOM, [...started, field({ id: "resume", label: "Resume", kind: "file" })])).toBeNull();
    expect(siteWallReason(PAYCOM, started.filter((candidate) => candidate.id !== "confirm"))).toBeNull();
  });
});

describe("Oracle's Easy Apply screens (Track 120)", () => {
  const JOB = "https://fixture.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10003";
  const base: OracleInspection = {
    emailInputs: 0, emailNext: false, emailNextDisabled: false, route: "", termsPresent: false, termsChecked: false, termsStatement: "", emailMethodActive: null,
    pinInputs: 0, pinInvalid: false, pinLocked: false, identity: false, alreadyApplied: false, unconfirmedSubmission: false, loading: false
  };

  it("reads the quick email step at /easy-apply/email by its route or its path", () => {
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/email`, { ...base, emailInputs: 1, route: "job-details.quick-email-verification" }, false)).toBe("email");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/email`, { ...base, emailInputs: 1 }, false)).toBe("email");
  });

  it("names the Easy Apply flow and its block pages, its submission-exists page, and its PIN page", () => {
    expect(oracleApplyScreenOf(`${JOB}/easy-apply`, base, false)).toBe("easy-apply");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/`, base, false)).toBe("easy-apply");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/section/2/block/1`, base, false)).toBe("easy-apply");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/submission-exists`, base, false)).toBe("already-applied");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/pin`, { ...base, pinInputs: 6 }, false)).toBe("pin");
    expect(oracleApplyScreenOf(`${JOB}/easy-apply/abc/thank-you-assessment`, base, false)).toBe("other");
  });

  it("keeps the standard application form a form", () => {
    expect(oracleApplyScreenOf(`${JOB}/apply/section/1`, base, false)).toBe("form");
    expect(isOracleEasyApplyFormPath("/x/job/1/apply/section/1")).toBe(false);
    expect(isOracleEasyApplyFormPath("/x/job/1/easy-apply/email")).toBe(false);
    expect(isOracleEasyApplyFormPath("/x/job/1/easy-apply")).toBe(true);
  });
});

describe("Track 209: the resume Oracle shows attached", () => {
  it("reads the file name before Oracle's Remove Resume button (captured stop-evidence text shape, fictional name)", () => {
    const text = "Supporting Documents and URLs\nPlease add any additional documents or URLs.\nexample-resume.pdf\nREMOVE RESUME\nDrop Cover Letter Here\nor\nUpload Cover Letter";
    expect(oracleAttachedResumeFromText(text)).toEqual({ name: "example-resume.pdf" });
    expect(oracleAttachedResumeFromText("Supporting Documents\r\n  example   resume.pdf \r\n\r\nRemove Resume\r\n")).toEqual({ name: "example resume.pdf" });
  });

  it("reads no attached resume without a Remove Resume line", () => {
    expect(oracleAttachedResumeFromText("Supporting Documents and URLs\nDrop Resume Here\nor\nUpload Resume")).toBeNull();
    expect(oracleAttachedResumeFromText("example-letter.pdf\nREMOVE COVER LETTER")).toBeNull();
    expect(oracleAttachedResumeFromText("Import your profile\nRESUME")).toBeNull();
  });

  it("reads an attached resume with no readable name when the line before is not a file name", () => {
    expect(oracleAttachedResumeFromText("Supporting Documents and URLs\nREMOVE RESUME")).toEqual({ name: null });
    expect(oracleAttachedResumeFromText("REMOVE RESUME")).toEqual({ name: null });
  });
});
