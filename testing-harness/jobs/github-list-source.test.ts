import { describe, expect, it } from "vitest";
import {
  canonicalGitHubJobListUrl, classifyLinkFailure, discoveryBudget, discoveryListFilter, fetchGitHubJobList, linkHealthSettings, memoryListLinkCache,
  parseGitHubJobListUrl, plainText, postingLinkKey, fetchEmployerPublication
} from "@internship-agent/agent";
import type { DiscoveryRowEvent } from "@internship-agent/agent";
import type { DiscoveryLinkHealth } from "@internship-agent/db";
import { extractDeterministically, normalizePostingText } from "@internship-agent/jobs";

const description = [
  "We build reliable developer infrastructure for teams across the United States.",
  "Requirements: current enrollment in a computer science degree program.",
  "Experience with TypeScript and Python, careful testing, and clear technical communication.",
  "The internship includes mentorship and production software development."
].join(" ");

const githubSources = [
  {
    repo: "SimplifyJobs/Summer2027-Internships",
    file: "README.md",
    index: '<tr><td><strong>Aurora Labs</strong></td><td>Software Engineering Intern</td><td>Remote</td><td><a href="https://job-boards.greenhouse.io/aurora/jobs/123">Apply</a></td><td>0d</td></tr>',
    board: "https://boards-api.greenhouse.io/v1/boards/aurora/jobs/123?content=true",
    response: { title: "Software Engineering Intern", absolute_url: "https://job-boards.greenhouse.io/aurora/jobs/123", content: "<p>" + description + "</p>", location: { name: "Seattle, WA" } },
    company: "Aurora Labs"
  },
  {
    repo: "vanshb03/Summer2027-Internships",
    file: ".github/scripts/listings.json",
    index: JSON.stringify([
      { company_name: "Inactive Co", title: "Software Intern", url: "https://jobs.lever.co/inactive/1", active: false, date_posted: 2 },
      { company_name: "Beacon Systems", title: "Software Intern", url: "https://jobs.lever.co/beacon/123", active: true, is_visible: true, date_posted: 1 }
    ]),
    board: "https://api.lever.co/v0/postings/beacon/123",
    response: {
      text: "Software Intern", hostedUrl: "https://jobs.lever.co/beacon/123",
      descriptionPlain: description, categories: { location: "Boston, MA" },
      lists: [{ text: "Preferred", content: "<ul><li>Python experience</li></ul>" }]
    },
    company: "Beacon Systems"
  },
  {
    repo: "speedyapply/2027-AI-College-Jobs",
    file: "README.md",
    index: [
      "| Company | Position | Location | Salary | Posting | Age |",
      "| --- | --- | --- | --- | --- | --- |",
      '| <a href="https://example.test">Cedar AI</a> | AI Intern | SF | $50/hr | <a href="https://jobs.ashbyhq.com/cedar/123">Apply</a> | 1d |',
      '| New Grad Co | AI Engineer New Grad | SF | $60/hr | <a href="https://jobs.ashbyhq.com/grad/456">Apply</a> | 1d |'
    ].join("\n"),
    board: "https://api.ashbyhq.com/posting-api/job-board/cedar",
    response: { jobs: [{ id: "123", title: "AI Intern", jobUrl: "https://jobs.ashbyhq.com/cedar/123", isListed: true, descriptionPlain: description, location: "San Francisco" }] },
    company: "Cedar AI"
  },
  {
    repo: "northwesternfintech/2027QuantInternships",
    file: "README.md",
    index: "## Delta Trading\n|Role|Links|\n|---|---|\n|QR|[✅](https://job-boards.greenhouse.io/delta/jobs/123)|",
    board: "https://boards-api.greenhouse.io/v1/boards/delta/jobs/123?content=true",
    response: { title: "Quantitative Research Intern", absolute_url: "https://job-boards.greenhouse.io/delta/jobs/123", content: description },
    company: "Delta Trading"
  },
  {
    repo: "speedyapply/2027-SWE-College-Jobs",
    file: "README.md",
    index: '| <a href="https://example.test">Echo</a> | SWE Intern | NYC | $50/hr | <a href="https://job-boards.greenhouse.io/echo/jobs/123">Apply</a> | 1d |',
    board: "https://boards-api.greenhouse.io/v1/boards/echo/jobs/123?content=true",
    response: { title: "SWE Intern", absolute_url: "https://job-boards.greenhouse.io/echo/jobs/123", content: description },
    company: "Echo"
  }
];

describe("selected GitHub internship lists", () => {
  it("preserves encoded HTML list items as grounded requirement bullets", () => {
    const markup = "&lt;p&gt;Requirements:&lt;/p&gt;&lt;ul&gt;" +
      "&lt;li&gt;&lt;p&gt;Must be working towards a PhD in computer science.&lt;/p&gt;&lt;/li&gt;" +
      "&lt;li&gt;Experience with Python is preferred.&lt;/li&gt;&lt;/ul&gt;";
    const normalized = normalizePostingText(plainText(markup));
    expect(normalized).toContain("\n- Must be working towards a PhD in computer science.");
    expect(normalized).toContain("\n- Experience with Python is preferred.");
    const requirements = extractDeterministically(normalized).requirements;
    expect(requirements).toHaveLength(2);
    expect(requirements[0]).toMatchObject({ category: "HARD", subject: "DEGREE" });
    expect(requirements[1]).toMatchObject({ category: "PREFERRED", subject: "SKILL" });
  });

  it("accepts only the five selected repository roots", () => {
    for (const source of githubSources) {
      expect(parseGitHubJobListUrl("https://github.com/" + source.repo)).toBeTruthy();
      expect(canonicalGitHubJobListUrl("https://github.com/" + source.repo + "/")).toBe("https://github.com/" + source.repo);
    }
    for (const url of [
      "https://github.com/other/jobs", "https://github.com/SimplifyJobs/Summer2027-Internships/issues",
      "https://github.com/SimplifyJobs/Summer2027-Internships?tab=readme",
      "https://github.com.evil.test/SimplifyJobs/Summer2027-Internships",
      "http://github.com/SimplifyJobs/Summer2027-Internships"
    ]) expect(() => parseGitHubJobListUrl(url)).toThrow();
  });

  it.each(githubSources)("resolves full public postings from $repo", async (source) => {
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList({ url: "https://github.com/" + source.repo }, async (url, init) => {
      requests.push(url);
      expect(init?.redirect).toBe("error");
      if (url.includes("/HEAD/" + source.file)) return new Response(source.index);
      if (url.endsWith("/HEAD/INTERN_INTL.md")) return new Response("");
      if (url === source.board) return new Response(JSON.stringify(source.response));
      throw new Error("Unexpected network request: " + url);
    }, { delayMs: 0 });
    expect(fetched.items).toHaveLength(1);
    expect(fetched.items[0]).toMatchObject({ companyName: source.company });
    expect(fetched.items[0]?.text).toContain("Requirements");
    expect(fetched.items[0]?.sourceUrl).toMatch(/^https:\/\//);
    expect(requests).toContain(source.board);
  });

  it("reports unsupported links without inventing posting descriptions", async () => {
    const index = [
      '| Cedar AI | AI Intern | SF | $50/hr | <a href="https://example.test/apply/1">Apply</a> | 1d |',
      '| Cedar AI | AI Intern | SF | $50/hr | <a href="https://job-boards.greenhouse.io/cedar/jobs/123">Apply</a> | 1d |'
    ].join("\n");
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-AI-College-Jobs" },
      async (url) => url.includes("raw.githubusercontent.com")
        ? new Response(url.endsWith("/README.md") ? index : "")
        : new Response(JSON.stringify({ title: "AI Intern", absolute_url: "https://job-boards.greenhouse.io/cedar/jobs/123", content: description })),
      { delayMs: 0 }
    );
    expect(fetched.items).toHaveLength(1);
    expect(fetched.notes.join(" ")).toContain("1 link needs manual review");
    expect(fetched.items[0]?.text).not.toContain("example.test");
  });

  it("resolves Workday career-site links through the public job endpoint", async () => {
    const index = [
      '| Fjord | SWE Intern | NYC | $50/hr | <a href="https://fjord.wd5.myworkdayjobs.com/en-US/External/job/New-York/SWE-Intern_JR1?utm_source=Simplify">Apply</a> | 1d |',
      '| Fjord | Data Intern | NYC | $50/hr | <a href="https://fjord.wd5.myworkdayjobs.com/External/job/New-York/Data-Intern_JR2">Apply</a> | 1d |',
      '| Fjord | Closed Intern | NYC | $50/hr | <a href="https://fjord.wd5.myworkdayjobs.com/External/job/New-York/Closed-Intern_JR3">Apply</a> | 1d |',
      '| Fjord | Lookalike Intern | NYC | $50/hr | <a href="https://fjord.wd5.myworkdayjobs.com.example.test/External/job/X/Y_JR4">Apply</a> | 1d |'
    ].join("\n");
    const endpoint = "https://fjord.wd5.myworkdayjobs.com/wday/cxs/fjord/External/job/New-York/";
    const posting = (title: string, extra: object = {}) => new Response(JSON.stringify({
      jobPostingInfo: { title, location: "New York, NY", jobDescription: "<p>" + description + "</p><ul><li>Python experience</li></ul>", ...extra }
    }));
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        requests.push(url);
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        if (url === endpoint + "SWE-Intern_JR1") return posting("SWE Intern", { externalUrl: "https://fjord.wd5.myworkdayjobs.com/External/job/New-York/SWE-Intern_JR1" });
        if (url === endpoint + "Data-Intern_JR2") return posting("Data Intern", { externalUrl: "https://elsewhere.example.test/job" });
        if (url === endpoint + "Closed-Intern_JR3") return posting("Closed Intern", { canApply: false });
        throw new Error("Unexpected network request: " + url);
      },
      { delayMs: 0 }
    );
    expect(fetched.items.map((item) => item.title)).toEqual(["SWE Intern", "Data Intern"]);
    expect(fetched.items[0]?.sourceUrl).toBe("https://fjord.wd5.myworkdayjobs.com/External/job/New-York/SWE-Intern_JR1");
    // A foreign externalUrl never replaces the Workday posting's own address.
    expect(fetched.items[1]?.sourceUrl).toBe("https://fjord.wd5.myworkdayjobs.com/External/job/New-York/Data-Intern_JR2");
    expect(fetched.items[0]?.text).toContain("Location: New York, NY");
    expect(fetched.items[0]?.text).toContain("\n- Python experience");
    expect(fetched.notes.join(" ")).toContain("1 link needs manual review");
    expect(fetched.notes.join(" ")).toContain("1 public posting was unavailable");
    expect(requests.some((url) => url.includes("example.test"))).toBe(false);
  });

  it("joins a Workday posting's country to its single location, so a Milan posting reads as Italy", async () => {
    const index = [
      '| Fjord | Milan Intern | Milan | $50/hr | <a href="https://fjord.wd3.myworkdayjobs.com/External/job/Milan/Milan-Intern_JR1">Apply</a> | 1d |',
      '| Fjord | Multi Intern | Many | $50/hr | <a href="https://fjord.wd3.myworkdayjobs.com/External/job/Milan/Multi-Intern_JR2">Apply</a> | 1d |',
      '| Fjord | Santa Clara Intern | CA | $50/hr | <a href="https://fjord.wd3.myworkdayjobs.com/External/job/Milan/Santa-Clara-Intern_JR3">Apply</a> | 1d |'
    ].join("\n");
    const endpoint = "https://fjord.wd3.myworkdayjobs.com/wday/cxs/fjord/External/job/Milan/";
    const posting = (title: string, extra: object) => new Response(JSON.stringify({
      jobPostingInfo: { title, jobDescription: "<p>" + description + "</p>", ...extra }
    }));
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        if (url === endpoint + "Milan-Intern_JR1") return posting("Milan Intern", { location: "Milan", country: { descriptor: "Italy" } });
        if (url === endpoint + "Multi-Intern_JR2") return posting("Multi Intern", { location: "2 Locations", country: { descriptor: "Italy" } });
        if (url === endpoint + "Santa-Clara-Intern_JR3") {
          return posting("Santa Clara Intern", { location: "US, CA, Santa Clara", jobRequisitionLocation: { country: { descriptor: "United States of America" } } });
        }
        throw new Error("Unexpected network request: " + url);
      },
      { delayMs: 0 }
    );
    const [milan, multi, santaClara] = fetched.items;
    expect(milan?.text.startsWith("Location: Milan, Italy\n")).toBe(true);
    const countries = (text: string | undefined) => extractDeterministically(normalizePostingText(text ?? "")).locations.map((location) => location.countryCode);
    expect(countries(milan?.text)).toContain("IT");
    // "2 Locations" names no place, so the list's own column is added (labelled), never Italy.
    expect(multi?.text.startsWith("Job list location: Many\n\nLocation: 2 Locations\n")).toBe(true);
    expect(countries(multi?.text)).not.toContain("IT");
    expect(countries(santaClara?.text)).toContain("US");
    expect(countries(santaClara?.text)).not.toContain("IT");
  });

  it("treats a malformed Workday payload as unavailable", async () => {
    const index = '| Fjord | SWE Intern | NYC | $50/hr | <a href="https://fjord.wd1.myworkdayjobs.com/External/job/NYC/SWE-Intern_JR1">Apply</a> | 1d |';
    await expect(fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => url.includes("raw.githubusercontent.com")
        ? new Response(url.endsWith("/README.md") ? index : "")
        : new Response(JSON.stringify({ jobPostingInfo: { description: "missing title" } })),
      { delayMs: 0 }
    )).rejects.toThrow("1 public posting was unavailable");
  });

  it("resolves SmartRecruiters links through the public posting API", async () => {
    const index = [
      '| Gale | SWE Intern | Remote | $50/hr | <a href="https://jobs.smartrecruiters.com/GaleInc/744000111?utm_source=Simplify">Apply</a> | 1d |',
      '| Gale | Data Intern | Remote | $50/hr | <a href="https://jobs.smartrecruiters.com/GaleInc/744000222-data-intern">Apply</a> | 1d |',
      '| Gale | Closed Intern | Remote | $50/hr | <a href="https://jobs.smartrecruiters.com/GaleInc/744000333">Apply</a> | 1d |',
      '| Gale | Lookalike Intern | Remote | $50/hr | <a href="https://jobs.smartrecruiters.com.example.test/GaleInc/744000444">Apply</a> | 1d |'
    ].join("\n");
    const endpoint = "https://api.smartrecruiters.com/v1/companies/GaleInc/postings/";
    const posting = (name: string, extra: object = {}) => new Response(JSON.stringify({
      name, active: true, location: { fullLocation: "Des Moines, IA, United States" },
      jobAd: { sections: {
        companyDescription: { title: "Company Description", text: "<p>Company boilerplate that is not a requirement.</p>" },
        jobDescription: { title: "Job Description", text: "<p>" + description + "</p>" },
        qualifications: { title: "Qualifications", text: "<ul><li>Python experience</li></ul>" }
      } },
      ...extra
    }));
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        requests.push(url);
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        if (url === endpoint + "744000111") return posting("SWE Intern", { postingUrl: "https://jobs.smartrecruiters.com/GaleInc/744000111-swe-intern" });
        if (url === endpoint + "744000222") return posting("Data Intern", { postingUrl: "https://elsewhere.example.test/job" });
        if (url === endpoint + "744000333") return posting("Closed Intern", { active: false });
        throw new Error("Unexpected network request: " + url);
      },
      { delayMs: 0 }
    );
    expect(fetched.items.map((item) => item.title)).toEqual(["SWE Intern", "Data Intern"]);
    expect(fetched.items[0]?.sourceUrl).toBe("https://jobs.smartrecruiters.com/GaleInc/744000111-swe-intern");
    expect(fetched.items[1]?.sourceUrl).toBe("https://jobs.smartrecruiters.com/GaleInc/744000222");
    expect(fetched.items[0]?.text).toContain("Location: Des Moines, IA, United States");
    expect(fetched.items[0]?.text).toContain("Qualifications:\n- Python experience");
    expect(fetched.items[0]?.text).not.toContain("Company boilerplate");
    expect(fetched.notes.join(" ")).toContain("1 link needs manual review");
    expect(fetched.notes.join(" ")).toContain("1 public posting was unavailable");
    expect(requests.some((url) => url.includes("example.test"))).toBe(false);
  });

  it("resolves Oracle Cloud links from external fields only", async () => {
    const base = "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/";
    const index = [
      '| Harbor | SWE Intern | SLC | $50/hr | <a href="' + base + '101?utm_source=Simplify">Apply</a> | 1d |',
      '| Harbor | Expired Intern | SLC | $50/hr | <a href="' + base + '102">Apply</a> | 1d |',
      '| Harbor | Missing Intern | SLC | $50/hr | <a href="' + base + '103">Apply</a> | 1d |',
      '| Harbor | Lookalike Intern | SLC | $50/hr | <a href="https://egug.fa.us2.oraclecloud.com.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/104">Apply</a> | 1d |'
    ].join("\n");
    const endpoint = (id: string) => "https://egug.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails" +
      "?onlyData=true&finder=ById;Id=%22" + id + "%22,siteNumber=CX_1";
    const requisition = (title: string, endDate: string) => new Response(JSON.stringify({ items: [{
      Title: title, PrimaryLocation: "Salt Lake City, UT, United States", ExternalPostedEndDate: endDate,
      ExternalDescriptionStr: "<p>" + description + "</p>",
      ExternalResponsibilitiesStr: "<ul><li>Build internal tools</li></ul>",
      ExternalQualificationsStr: "<ul><li>Python experience</li></ul>",
      InternalQualificationsStr: "<ul><li>Employee-only referral note</li></ul>"
    }] }));
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        if (url === endpoint("101")) return requisition("SWE Intern", "2999-01-01T00:00:00+00:00");
        if (url === endpoint("102")) return requisition("Expired Intern", "2000-01-01T00:00:00+00:00");
        if (url === endpoint("103")) return new Response(JSON.stringify({ items: [] }));
        throw new Error("Unexpected network request: " + url);
      },
      { delayMs: 0 }
    );
    expect(fetched.items.map((item) => item.title)).toEqual(["SWE Intern"]);
    expect(fetched.items[0]?.sourceUrl).toBe(base + "101");
    expect(fetched.items[0]?.text).toContain("Location: Salt Lake City, UT, United States");
    expect(fetched.items[0]?.text).toContain("Responsibilities:\n- Build internal tools");
    expect(fetched.items[0]?.text).toContain("Qualifications:\n- Python experience");
    expect(fetched.items[0]?.text).not.toContain("Employee-only");
    expect(fetched.notes.join(" ")).toContain("1 link needs manual review");
    expect(fetched.notes.join(" ")).toContain("2 public postings were unavailable");
  });

  it("gives a listing link and its stored posting URL the same key", () => {
    const pairs: Array<[string, string]> = [
      ["https://job-boards.greenhouse.io/figma/jobs/6143238004?utm_source=Simplify", "https://boards.greenhouse.io/figma/jobs/6143238004?gh_jid=6143238004"],
      ["https://job-boards.greenhouse.io/figma/jobs/6143238004", "https://www.figma.example.test/careers/job?gh_jid=6143238004"],
      ["https://jobs.lever.co/Beacon/ABC-123/apply", "https://jobs.lever.co/beacon/abc-123"],
      ["https://jobs.ashbyhq.com/cedar/AB12?utm_source=Simplify", "https://jobs.ashbyhq.com/cedar/ab12"],
      ["https://fjord.wd5.myworkdayjobs.com/en-US/External/job/New-York/SWE-Intern_JR1?utm_source=Simplify", "https://fjord.wd5.myworkdayjobs.com/External/job/New-York/SWE-Intern_JR1"],
      ["https://jobs.smartrecruiters.com/GaleInc/744000111?utm_source=Simplify", "https://jobs.smartrecruiters.com/GaleInc/744000111-swe-intern"],
      ["https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/101?utm_source=Simplify", "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/101"]
    ];
    for (const [listing, stored] of pairs) {
      expect(postingLinkKey(listing)).not.toBeNull();
      expect(postingLinkKey(listing)).toBe(postingLinkKey(stored));
    }
    expect(postingLinkKey("https://jobs.lever.co/beacon/abc-123")).not.toBe(postingLinkKey("https://jobs.lever.co/other/abc-123"));
    expect(postingLinkKey("https://example.test/apply/1")).toBeNull();
    expect(postingLinkKey("manual-batch://0123456789abcdef")).toBeNull();
  });

  it("skips known links before fetching and applies the scan cap to new links only", async () => {
    const link = (id: number) => "https://job-boards.greenhouse.io/aurora/jobs/" + id;
    const index = Array.from({ length: 101 }, (_, n) =>
      '| Aurora | SWE Intern ' + n + ' | Remote | $50/hr | <a href="' + link(1000 + n) + '?utm_source=Simplify">Apply</a> | 1d |').join("\n");
    const knownLinkKeys = new Set(Array.from({ length: 100 }, (_, n) => postingLinkKey(link(1000 + n))!));
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        requests.push(url);
        return new Response(JSON.stringify({ title: "SWE Intern 100", absolute_url: link(1100), content: description }));
      },
      { delayMs: 0, knownLinkKeys }
    );
    // The only unknown link sits past the first 100 rows and is still reached.
    expect(requests).toEqual(["https://boards-api.greenhouse.io/v1/boards/aurora/jobs/1100?content=true"]);
    expect(fetched.items.map((item) => item.title)).toEqual(["SWE Intern 100"]);
    expect(fetched.notes[0]).toBe("100 listed links were already in the workspace and not fetched again.");
  });

  it("returns an empty result when every listed link is already known", async () => {
    const index = '| Aurora | SWE Intern | Remote | $50/hr | <a href="https://job-boards.greenhouse.io/aurora/jobs/123">Apply</a> | 1d |';
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        throw new Error("Known links must not be fetched: " + url);
      },
      { delayMs: 0, knownLinkKeys: new Set(["greenhouse:123"]) }
    );
    expect(fetched.items).toEqual([]);
    expect(fetched.notes[0]).toBe("1 listed link was already in the workspace and not fetched again.");
  });

  it("scales the per-check budget from the configured posting limit", () => {
    expect(discoveryBudget({})).toEqual({ maxPostings: 100, maxListingsScanned: 500, maxPostingRequests: 150, maxFetchTimeMs: 450_000 });
    expect(discoveryBudget({ INTERNSHIP_AGENT_DISCOVERY_MAX_POSTINGS: "20" }))
      .toEqual({ maxPostings: 20, maxListingsScanned: 100, maxPostingRequests: 30, maxFetchTimeMs: 90_000 });
    expect(discoveryBudget({ INTERNSHIP_AGENT_DISCOVERY_MAX_POSTINGS: "500" }).maxPostings).toBe(100);
    expect(discoveryBudget({ INTERNSHIP_AGENT_DISCOVERY_MAX_POSTINGS: "0" }).maxPostings).toBe(1);
    for (const invalid of ["", " ", "ten", "-5", "2.5"]) {
      expect(discoveryBudget({ INTERNSHIP_AGENT_DISCOVERY_MAX_POSTINGS: invalid }).maxPostings).toBe(100);
    }
  });

  it("resolves more than the former 20-posting cap in one check", async () => {
    const link = (id: number) => "https://job-boards.greenhouse.io/aurora/jobs/" + id;
    const index = Array.from({ length: 30 }, (_, n) =>
      '| Aurora | SWE Intern ' + n + ' | Remote | $50/hr | <a href="' + link(2000 + n) + '">Apply</a> | 1d |').join("\n");
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? index : "");
        const id = /jobs\/(\d+)/.exec(url)![1]!;
        return new Response(JSON.stringify({ title: "SWE Intern " + id, absolute_url: link(Number(id)), content: description }));
      },
      { delayMs: 0 }
    );
    expect(fetched.items).toHaveLength(30);
  });

  it("refuses oversized index responses before parsing", async () => {
    await expect(fetchGitHubJobList(
      { url: "https://github.com/northwesternfintech/2027QuantInternships" },
      async () => new Response("x".repeat(5_000_001)),
      { delayMs: 0 }
    )).rejects.toThrow("too large");
  });
});

describe("employer publication fields", () => {
  it("uses Greenhouse first_published rather than updated_at", async () => {
    const source = githubSources[0]!;
    const fetcher = async () => new Response(JSON.stringify({ ...source.response, first_published: "2026-09-01T10:00:00-07:00", updated_at: "2026-10-06T12:00:00Z" }));
    expect(await fetchEmployerPublication("https://job-boards.greenhouse.io/aurora/jobs/123", fetcher)).toMatchObject({ postedAt: "2026-09-01T17:00:00.000Z", field: "first_published" });
  });
  it("preserves Ashby publication dates during discovery", async () => {
    const source = githubSources[2]!;
    const fetcher = async (url: string) => new Response(url.includes("/HEAD/") ? (url.endsWith("INTERN_INTL.md") ? "" : source.index) : JSON.stringify({ jobs: [{ id: "123", title: "AI Intern", jobUrl: "https://jobs.ashbyhq.com/cedar/123", isListed: true, descriptionPlain: description, publishedAt: "2026-09-01T12:00:00Z" }] }));
    const result = await fetchGitHubJobList({ url: "https://github.com/" + source.repo }, fetcher, { delayMs: 0 });
    expect(result.items[0].publication).toMatchObject({ postedAt: "2026-09-01T12:00:00.000Z", field: "publishedAt" });
  });
  it("leaves missing, invalid, future, and Lever creation dates unknown", async () => {
    for (const first_published of [undefined, "yesterday", "2099-01-01T00:00:00Z"]) {
      expect(await fetchEmployerPublication("https://job-boards.greenhouse.io/aurora/jobs/123", async () => new Response(JSON.stringify({ ...githubSources[0].response, first_published, updated_at: "2026-10-06T12:00:00Z" })))).toBeNull();
    }
    let requested = false;
    expect(await fetchEmployerPublication("https://jobs.lever.co/beacon/123", async () => { requested = true; return new Response("{}"); })).toBeNull();
    expect(requested).toBe(false);
  });
  it("uses Workday's startDate, retaining its date-only precision", async () => {
    expect(await fetchEmployerPublication("https://fixture.wd1.myworkdayjobs.com/External/job/City/Intern_123", async () => new Response(JSON.stringify({ jobPostingInfo: { title: "Software Intern", jobDescription: description, startDate: "2026-09-30", postedOn: "Posted Today" } })))).toMatchObject({ postedAt: "2026-09-30T00:00:00.000Z", field: "startDate", precision: "date" });
  });
});

describe("fresh, in-season list rows", () => {
  const now = Date.parse("2026-11-17T12:00:00.000Z");
  const greenhouse = (id: number) => "https://job-boards.greenhouse.io/aurora/jobs/" + id;
  const boardResponse = (url: string) => {
    const id = /jobs\/(\d+)/.exec(url)![1]!;
    return new Response(JSON.stringify({ title: "SWE Intern " + id, absolute_url: greenhouse(Number(id)), content: description }));
  };

  it("reads the age and season settings from the environment", () => {
    expect(discoveryListFilter({})).toEqual({ maxAgeDays: null, season: null });
    expect(discoveryListFilter({ INTERNSHIP_AGENT_DISCOVERY_MAX_AGE_DAYS: "3", INTERNSHIP_AGENT_TARGET_TERM: "Summer-2027" }))
      .toEqual({ maxAgeDays: 3, season: "summer" });
    for (const invalid of ["0", "-1", "three", "2.5", ""]) {
      expect(discoveryListFilter({ INTERNSHIP_AGENT_DISCOVERY_MAX_AGE_DAYS: invalid }).maxAgeDays).toBeNull();
    }
    expect(discoveryListFilter({ INTERNSHIP_AGENT_DISCOVERY_MAX_AGE_DAYS: "9999" }).maxAgeDays).toBe(365);
    expect(discoveryListFilter({ INTERNSHIP_AGENT_TARGET_TERM: "summer" }).season).toBeNull();
  });

  it("skips rows listed longer ago than the limit, and undated rows, before fetching", async () => {
    const ages = ["0d", "3d", "4d", "1mo", "", "5h", "2w"];
    const index = ages.map((age, n) =>
      '<tr><td>Aurora</td><td>SWE Intern ' + n + '</td><td>Remote</td><td><a href="' + greenhouse(3000 + n) + '">Apply</a></td><td>' + age + '</td></tr>').join("\n");
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(index);
        requests.push(url);
        return boardResponse(url);
      },
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: null } }
    );
    expect(requests.map((url) => /jobs\/(\d+)/.exec(url)![1])).toEqual(["3000", "3001", "3005"]);
    expect(fetched.notes).toContain("4 listed rows were older than 3 days or undated and skipped.");
  });

  it("finds nothing new without failing when every row is stale", async () => {
    const index = '<tr><td>Aurora</td><td>SWE Intern</td><td>Remote</td><td><a href="' + greenhouse(1) + '">Apply</a></td><td>9d</td></tr>';
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(index);
        throw new Error("Stale rows must not be fetched: " + url);
      },
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: null } }
    );
    expect(fetched.items).toEqual([]);
  });

  it("follows Vansh short links one hop, skips other seasons, and labels the list's location", async () => {
    const seconds = (daysAgo: number) => Math.floor((now - daysAgo * 86_400_000) / 1000);
    const index = JSON.stringify([
      { company_name: "Beacon", title: "Software Intern", url: "https://go.vansh.nyc/A1", active: true, date_posted: seconds(1), locations: ["Austin, TX"], season: "Summer" },
      { company_name: "Beacon", title: "Software Co-op Intern", url: "https://go.vansh.nyc/B2", active: true, date_posted: seconds(1), season: "Winter" },
      { company_name: "Beacon", title: "Old Software Intern", url: "https://go.vansh.nyc/C3", active: true, date_posted: seconds(10), season: "Summer" },
      { company_name: "Known", title: "Known Software Intern", url: "https://go.vansh.nyc/D4", active: true, date_posted: seconds(0), season: "Summer" }
    ]);
    const requests: string[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/vanshb03/Summer2027-Internships" },
      async (url, init) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(index);
        requests.push(url);
        if (url.startsWith("https://go.vansh.nyc/")) {
          expect(init?.redirect).toBe("manual");
          const target = url.endsWith("A1") ? greenhouse(4001) : greenhouse(4004);
          return new Response(null, { status: 302, headers: { location: target } });
        }
        return boardResponse(url);
      },
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: "summer" }, knownLinkKeys: new Set(["greenhouse:4004"]) }
    );
    // Short links resolve first; the known posting behind D4 is never fetched.
    expect(requests).toEqual(["https://go.vansh.nyc/D4", "https://go.vansh.nyc/A1", "https://boards-api.greenhouse.io/v1/boards/aurora/jobs/4001?content=true"]);
    expect(fetched.items).toHaveLength(1);
    expect(fetched.items[0]!.text.startsWith("Job list location: Austin, TX\n\n")).toBe(true);
    expect(fetched.notes).toContain("1 listed row was for another season and skipped.");
    expect(fetched.notes).toContain("1 listed row was older than 3 days or undated and skipped.");
    const extracted = extractDeterministically(normalizePostingText(fetched.items[0]!.text));
    expect(extracted.locations.map((location) => location.countryCode)).toContain("US");
  });

  it("keeps the board's own location over the list's column", async () => {
    const index = '<tr><td>Aurora</td><td>SWE Intern</td><td>Paris, France</td><td><a href="https://job-boards.greenhouse.io/aurora/jobs/123">Apply</a></td><td>0d</td></tr>';
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => url.includes("raw.githubusercontent.com") ? new Response(index)
        : new Response(JSON.stringify({ title: "SWE Intern", absolute_url: "https://job-boards.greenhouse.io/aurora/jobs/123", content: description, location: { name: "Seattle, WA" } })),
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: null } }
    );
    expect(fetched.items[0]!.text.startsWith("Location: Seattle, WA")).toBe(true);
    expect(fetched.items[0]!.text).not.toContain("Job list location");
  });

  it("adds the list's column when the board's own location names no place", async () => {
    const index = '<tr><td>Aurora</td><td>SWE Intern</td><td>Johnston, IA</td><td><a href="https://job-boards.greenhouse.io/aurora/jobs/123">Apply</a></td><td>0d</td></tr>';
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => url.includes("raw.githubusercontent.com") ? new Response(index)
        : new Response(JSON.stringify({ title: "SWE Intern", absolute_url: "https://job-boards.greenhouse.io/aurora/jobs/123", content: description, location: { name: "Hybrid" } })),
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: null } }
    );
    expect(fetched.items[0]!.text.startsWith("Job list location: Johnston, IA\n\nLocation: Hybrid\n")).toBe(true);
    expect(extractDeterministically(normalizePostingText(fetched.items[0]!.text)).locations.map((location) => location.countryCode)).toEqual(["US"]);
  });
});

describe("structured ATS location fields", () => {
  const countries = (text: string | undefined) =>
    [...new Set(extractDeterministically(normalizePostingText(text ?? "")).locations.map((location) => location.countryCode))];
  /** One speedyapply row per posting URL; the list's own location column says nothing ("—"). */
  const listOf = (urls: string[]) => urls.map((url, index) => `| Fixture ${index} | Software Intern | — | $50/hr | <a href="${url}">Apply</a> | 1d |`).join("\n");
  const fetchAll = async (urls: string[], answer: (url: string) => unknown) => (await fetchGitHubJobList(
    { url: "https://github.com/speedyapply/2027-SWE-College-Jobs" },
    async (url) => {
      if (url.includes("raw.githubusercontent.com")) return new Response(url.endsWith("/README.md") ? listOf(urls) : "");
      const body = answer(url);
      if (body === undefined) throw new Error("Unexpected network request: " + url);
      return new Response(JSON.stringify(body));
    },
    { delayMs: 0 }
  )).items;

  it("reads Ashby's postal address: a Berlin posting is Germany, South San Francisco and a Hybrid Iowa office are the US", async () => {
    const ashby = (id: string, location: string, locality: string, region: string, country: string) => ({
      id, title: "Software Intern", jobUrl: `https://jobs.ashbyhq.com/fixtureboard/${id}`, isListed: true, descriptionPlain: description, location,
      address: { postalAddress: { addressLocality: locality, addressRegion: region, addressCountry: country } }
    });
    const jobs = [
      ashby("a1", "Berlin", "Berlin", "Berlin", "Germany"),
      ashby("a2", "South San Francisco", "South San Francisco", "California", "United States"),
      { ...ashby("a3", "Hybrid", "Johnston", "Iowa", "United States"), secondaryLocations: [{ location: "Remote", address: null }] }
    ];
    const items = await fetchAll(jobs.map((job) => job.jobUrl), (url) => url === "https://api.ashbyhq.com/posting-api/job-board/fixtureboard" ? { jobs } : undefined);
    expect(items.map((item) => item.text.split("\n", 1)[0])).toEqual([
      "Location: Berlin, Germany",
      "Location: South San Francisco, California, United States",
      "Location: Johnston, Iowa, United States"
    ]);
    expect(items.map((item) => countries(item.text))).toEqual([["DE"], ["US"], ["US"]]);
  });

  it("names Lever's posting country, so Seoul is South Korea and Paris is France", async () => {
    const lever = (slug: string, location: string, country: string) => ({
      text: "Software Engineer Intern", hostedUrl: `https://jobs.lever.co/${slug}/00000000-0000-4000-8000-000000000001`,
      descriptionPlain: description, country, categories: { location, allLocations: [location] }
    });
    const items = await fetchAll(
      ["https://jobs.lever.co/fixturefashion/00000000-0000-4000-8000-000000000001", "https://jobs.lever.co/fixturecloud/00000000-0000-4000-8000-000000000001"],
      (url) => url.startsWith("https://api.lever.co/v0/postings/fixturefashion/") ? lever("fixturefashion", "Seoul", "KR")
        : url.startsWith("https://api.lever.co/v0/postings/fixturecloud/") ? lever("fixturecloud", "Paris", "FR") : undefined
    );
    expect(items.map((item) => item.text.split("\n", 1)[0])).toEqual(["Location: Seoul, South Korea", "Location: Paris, France"]);
    expect(items.map((item) => countries(item.text))).toEqual([["KR"], ["FR"]]);
  });

  it("adds Greenhouse's office line when the offices say more than the location", async () => {
    const items = await fetchAll(["https://job-boards.greenhouse.io/fixtureoffice/jobs/77"], (url) => url.startsWith("https://boards-api.greenhouse.io/v1/boards/fixtureoffice/jobs/77")
      ? { title: "SWE Intern", absolute_url: "https://job-boards.greenhouse.io/fixtureoffice/jobs/77", content: description, location: { name: "HQ" }, offices: [{ id: 1, name: "Headquarters", location: "Austin, Texas, United States" }] }
      : undefined);
    expect(items[0]!.text.startsWith("Location: HQ\nOffice: Austin, Texas, United States\n\n")).toBe(true);
    expect(countries(items[0]!.text)).toEqual(["US"]);
  });
});

describe("one trace decision per listed row", () => {
  const now = Date.parse("2026-11-17T12:00:00.000Z");
  const greenhouse = (id: number) => "https://job-boards.greenhouse.io/aurora/jobs/" + id;
  const api = (id: number) => "https://boards-api.greenhouse.io/v1/boards/aurora/jobs/" + id + "?content=true";
  const simplifyRow = (company: string, title: string, link: string | null, age = "0d") =>
    "<tr><td>" + company + "</td><td>" + title + "</td><td>Remote</td><td>" +
    (link ? '<a href="' + link + '">Apply</a>' : "🔒") + "</td><td>" + age + "</td></tr>";
  const boardResponse = (url: string) => {
    const id = /jobs\/(\d+)/.exec(url)![1]!;
    if (id === "5008") return new Response("{}", { status: 404 });
    return new Response(JSON.stringify({ title: "SWE Intern " + id, absolute_url: greenhouse(Number(id)), content: description }));
  };

  it("reports one decision per listed row", async () => {
    const index = [
      simplifyRow("Aurora", "SWE Intern A", greenhouse(5001)),
      simplifyRow("Aurora", "SWE Intern B", null),
      simplifyRow("Aurora", "Software Engineer", greenhouse(5003)),
      simplifyRow("Aurora", "SWE Intern C", greenhouse(5004), "9d"),
      simplifyRow("Aurora", "SWE Intern A (listed again)", greenhouse(5001) + "?utm_source=Simplify"),
      simplifyRow("Aurora", "SWE Intern D", greenhouse(5006)),
      simplifyRow("Kestrel", "SWE Intern E", "https://kestrel.applytojob.com/apply/x"),
      simplifyRow("Aurora", "SWE Intern F", greenhouse(5008))
    ].join("\n");
    const requests: string[] = [];
    const events: DiscoveryRowEvent[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(index);
        requests.push(url);
        return boardResponse(url);
      },
      {
        delayMs: 0, now, filter: { maxAgeDays: 3, season: null },
        knownLinkKeys: new Set([postingLinkKey(greenhouse(5006))!]), onRow: (event) => events.push(event)
      }
    );
    // Today's behaviour is unchanged: one posting resolved, two posting requests.
    expect(requests).toEqual([api(5001), api(5008)]);
    expect(fetched.items.map((item) => item.sourceUrl)).toEqual([greenhouse(5001)]);
    expect(events.map((event) => event.row).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const byRow = new Map(events.map((event) => [event.row, event]));
    expect([...byRow.keys()].sort((a, b) => a - b).map((row) => byRow.get(row)!.decision)).toEqual([
      "resolved", "closed", "not-internship", "stale", "duplicate-row", "already-known", "unsupported", "unavailable"
    ]);
    expect(byRow.get(1)).toMatchObject({ company: "Aurora", title: "SWE Intern A", host: "job-boards.greenhouse.io", postingUrl: greenhouse(5001) });
    expect(byRow.get(2)!.reason).toBe("no apply link on the list (closed)");
    expect(byRow.get(4)!.reason).toBe("listed 9 days ago, past the age limit of 3 days");
    expect(byRow.get(7)).toMatchObject({ host: "kestrel.applytojob.com", reason: "no supported full-posting source for kestrel.applytojob.com" });
    expect(byRow.get(8)!.reason).toBe("HTTP 404");
  });

  it("marks rows past this check's posting limit as not reached", async () => {
    const index = [simplifyRow("Aurora", "SWE Intern A", greenhouse(5101)), simplifyRow("Aurora", "SWE Intern B", greenhouse(5102))].join("\n");
    const events: DiscoveryRowEvent[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/SimplifyJobs/Summer2027-Internships" },
      async (url) => (url.includes("raw.githubusercontent.com") ? new Response(index) : boardResponse(url)),
      { delayMs: 0, now, maxItems: 1, filter: { maxAgeDays: 3, season: null }, onRow: (event) => events.push(event) }
    );
    expect(fetched.items).toHaveLength(1);
    expect(events.map((event) => [event.row, event.decision, event.reason])).toEqual([
      [1, "resolved", "full posting read"],
      [2, "not-reached", "this check's posting limit of 1 was reached; tried again on the next check"]
    ]);
  });

  it("reads the valid Vansh rows when one row is malformed", async () => {
    const seconds = (daysAgo: number) => Math.floor((now - daysAgo * 86_400_000) / 1000);
    const index = JSON.stringify([
      { company_name: "Beacon Systems", title: "Software Intern", url: "https://jobs.lever.co/beacon/123", active: true, date_posted: seconds(0) },
      { company_name: "Broken Row Co", url: "https://jobs.lever.co/broken/456", active: true, date_posted: seconds(0) },
      { company_name: "Inactive Co", title: "Software Intern", url: "https://jobs.lever.co/inactive/1", active: false, date_posted: seconds(0) }
    ]);
    const events: DiscoveryRowEvent[] = [];
    const fetched = await fetchGitHubJobList(
      { url: "https://github.com/vanshb03/Summer2027-Internships" },
      async (url) => {
        if (url.includes("raw.githubusercontent.com")) return new Response(index);
        if (url === "https://api.lever.co/v0/postings/beacon/123") {
          return new Response(JSON.stringify({ text: "Software Intern", hostedUrl: "https://jobs.lever.co/beacon/123", descriptionPlain: description }));
        }
        throw new Error("Unexpected network request: " + url);
      },
      { delayMs: 0, now, filter: { maxAgeDays: 3, season: null }, onRow: (event) => events.push(event) }
    );
    expect(fetched.items.map((item) => item.companyName)).toEqual(["Beacon Systems"]);
    const decisions = new Map(events.map((event) => [event.company, event.decision]));
    expect(decisions.get("Beacon Systems")).toBe("resolved");
    expect(decisions.get("Broken Row Co")).toBe("failed-to-parse");
    expect(decisions.get("Inactive Co")).toBe("closed");
    expect(events).toHaveLength(3);
    expect(fetched.notes).toContain("1 listed row could not be read and was skipped.");
  });
});

describe("Track 221: recently unavailable list links", () => {
  const T0 = Date.parse("2026-12-11T07:00:00.000Z");
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const SIMPLIFY = "https://github.com/SimplifyJobs/Summer2027-Internships";
  const VANSH = "https://github.com/vanshb03/Summer2027-Internships";
  const greenhouse = (id: number) => "https://job-boards.greenhouse.io/aurora/jobs/" + id;
  const api = (id: number) => "https://boards-api.greenhouse.io/v1/boards/aurora/jobs/" + id + "?content=true";
  const simplifyRow = (title: string, link: string) =>
    "<tr><td>Aurora</td><td>" + title + "</td><td>Remote</td><td><a href=\"" + link + "\">Apply</a></td><td>0d</td></tr>";
  const posting = (id: number) => new Response(JSON.stringify({ title: "SWE Intern " + id, absolute_url: greenhouse(id), content: description }));
  /** A known row keeps every check an ordinary one (nothing new is not an error). */
  const KNOWN = 9000;
  const knownLinkKeys = new Set([postingLinkKey(greenhouse(KNOWN))!]);
  type Entry = Omit<DiscoveryLinkHealth, "failureCount">;

  /** The cache's stored rows, as the workspace would keep them between passes. */
  function store() {
    const rows = new Map<string, Entry>();
    const removed: string[] = [];
    return {
      rows, removed,
      entries: (): DiscoveryLinkHealth[] => [...rows.values()].map((entry) => ({ ...entry, failureCount: 0 })),
      persist: { save: (entry: Entry) => { rows.set(entry.link, entry); }, remove: (link: string) => { rows.delete(link); removed.push(link); } }
    };
  }

  async function check(
    list: string, index: string, respond: (url: string, init?: RequestInit) => Response | Promise<Response>, at: number,
    saved: ReturnType<typeof store>, options: { readsAllowed?: boolean; known?: ReadonlySet<string> } = {}
  ) {
    const requests: string[] = [];
    const events: DiscoveryRowEvent[] = [];
    const linkCache = memoryListLinkCache({
      entries: saved.entries(), now: new Date(at), settings: linkHealthSettings({}), persist: saved.persist,
      ...(options.readsAllowed === undefined ? {} : { readsAllowed: options.readsAllowed })
    });
    const result = await fetchGitHubJobList({ url: list }, async (url, init) => {
      if (url.includes("raw.githubusercontent.com")) return new Response(index);
      requests.push(url);
      return respond(url, init);
    }, {
      delayMs: 0, now: at, filter: { maxAgeDays: null, season: null }, knownLinkKeys: options.known ?? knownLinkKeys,
      linkCache, onRow: (event) => events.push(event)
    });
    return { result, requests, events };
  }

  it("does not fetch a dead (404) link again within 24 hours, then retries it once", async () => {
    const index = [simplifyRow("SWE Intern K", greenhouse(KNOWN)), simplifyRow("SWE Intern Gone", greenhouse(5008))].join("\n");
    const respond = (url: string) => url === api(5008) ? new Response("{}", { status: 404 }) : posting(Number(/jobs\/(\d+)/.exec(url)![1]));
    const saved = store();
    const first = await check(SIMPLIFY, index, respond, T0, saved);
    expect(first.requests).toEqual([api(5008)]);

    // An hour later the dead link is not requested again.
    const second = await check(SIMPLIFY, index, respond, T0 + HOUR, saved);
    expect(second.requests).toEqual([]);
    expect(first.result.cachedSkips).toBe(0);
    expect(saved.rows.get(greenhouse(5008))).toMatchObject({
      kind: "unavailable", reason: "HTTP 404", checkedAt: new Date(T0).toISOString(), retryAfter: new Date(T0 + 24 * HOUR).toISOString()
    });
    expect(second.result.cachedSkips).toBe(1);
    expect(second.result.notes).toContain("1 listed link was found unavailable recently and not fetched again until their retry time.");
    expect(second.events.find((event) => event.url === greenhouse(5008))).toMatchObject({ decision: "cached-unavailable" });
    expect(second.events.find((event) => event.url === greenhouse(5008))!.reason)
      .toBe(`found unavailable at ${new Date(T0).toISOString()} (HTTP 404); not fetched again before ${new Date(T0 + 24 * HOUR).toISOString()}`);

    const third = await check(SIMPLIFY, index, respond, T0 + 25 * HOUR, saved);
    expect(third.requests.filter((url) => url === api(5008))).toHaveLength(1);
    expect(third.result.cachedSkips).toBe(0);
  });

  it("backs a transient failure (429) off for 30 minutes, never for 24 hours", async () => {
    const index = [simplifyRow("SWE Intern K", greenhouse(KNOWN)), simplifyRow("SWE Intern Busy", greenhouse(5009))].join("\n");
    const respond = () => new Response("{}", { status: 429 });
    const saved = store();
    await check(SIMPLIFY, index, respond, T0, saved);
    // Backed off for 30 minutes, then requested again: never kept for 24 hours.
    expect((await check(SIMPLIFY, index, respond, T0 + 10 * MINUTE, saved)).requests).toEqual([]);
    const row = saved.rows.get(greenhouse(5009))!;
    expect(row).toMatchObject({ kind: "transient", reason: "HTTP 429", retryAfter: new Date(T0 + 30 * MINUTE).toISOString() });
    expect(Date.parse(row.retryAfter)).toBeLessThan(T0 + 24 * HOUR);
    expect((await check(SIMPLIFY, index, respond, T0 + 31 * MINUTE, saved)).requests).toEqual([api(5009)]);
  });

  it("un-caches a link that comes back at once", async () => {
    const index = [simplifyRow("SWE Intern K", greenhouse(KNOWN)), simplifyRow("SWE Intern Back", greenhouse(5010))].join("\n");
    const saved = store();
    await check(SIMPLIFY, index, () => new Response("{}", { status: 404 }), T0, saved);
    expect(saved.rows.has(greenhouse(5010))).toBe(true);
    const back = await check(SIMPLIFY, index, () => posting(5010), T0 + 25 * HOUR, saved);
    expect(back.result.items.map((item) => item.sourceUrl)).toEqual([greenhouse(5010)]);
    expect(saved.removed).toEqual([greenhouse(5010)]);
    expect(saved.rows.has(greenhouse(5010))).toBe(false);
    expect((await check(SIMPLIFY, index, () => posting(5010), T0 + 26 * HOUR, saved)).requests).toEqual([api(5010)]);
  });

  it("reads a fresh entry's link anyway when reads are not allowed (a new list's first fetch), still recording the failure", async () => {
    const index = [simplifyRow("SWE Intern K", greenhouse(KNOWN)), simplifyRow("SWE Intern Gone", greenhouse(5011))].join("\n");
    const respond = () => new Response("{}", { status: 410 });
    const saved = store();
    await check(SIMPLIFY, index, respond, T0, saved);
    const again = await check(SIMPLIFY, index, respond, T0 + HOUR, saved, { readsAllowed: false });
    expect(again.requests).toEqual([api(5011)]);
    expect(again.result.cachedSkips).toBe(0);
    expect(saved.rows.get(greenhouse(5011))).toMatchObject({ kind: "unavailable", reason: "HTTP 410", checkedAt: new Date(T0 + HOUR).toISOString() });
  });

  it("caches a missing DNS name for 24 hours and a temporary DNS failure or a timeout for 30 minutes", async () => {
    const index = [
      simplifyRow("SWE Intern K", greenhouse(KNOWN)), simplifyRow("SWE Intern A", greenhouse(5021)),
      simplifyRow("SWE Intern B", greenhouse(5022)), simplifyRow("SWE Intern C", greenhouse(5023))
    ].join("\n");
    const saved = store();
    await check(SIMPLIFY, index, (url) => {
      if (url === api(5021)) throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }) });
      if (url === api(5022)) throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo EAI_AGAIN"), { code: "EAI_AGAIN" }) });
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    }, T0, saved);
    expect(saved.rows.get(greenhouse(5021))).toMatchObject({ kind: "unavailable", reason: "request failed", retryAfter: new Date(T0 + 24 * HOUR).toISOString() });
    expect(saved.rows.get(greenhouse(5022))).toMatchObject({ kind: "transient", reason: "request failed", retryAfter: new Date(T0 + 30 * MINUTE).toISOString() });
    expect(saved.rows.get(greenhouse(5023))).toMatchObject({ kind: "transient", reason: "timed out", retryAfter: new Date(T0 + 30 * MINUTE).toISOString() });
  });

  it("remembers where a list short link led, so a known posting behind it costs no request and no scan slot", async () => {
    const seconds = Math.floor(T0 / 1000);
    const index = JSON.stringify([
      { company_name: "Beacon", title: "Software Intern", url: "https://go.vansh.nyc/A1", active: true, date_posted: seconds },
      { company_name: "Beacon", title: "Data Intern", url: "https://go.vansh.nyc/B2", active: true, date_posted: seconds - 1 },
      { company_name: "Beacon", title: "Design Intern", url: "https://go.vansh.nyc/C3", active: true, date_posted: seconds - 2 }
    ]);
    const respond = (url: string, init?: RequestInit) => {
      if (url.startsWith("https://go.vansh.nyc/")) {
        expect(init?.redirect).toBe("manual");
        if (url.endsWith("B2")) return new Response(null, { status: 404 });
        return new Response(null, { status: 302, headers: { location: url.endsWith("A1") ? greenhouse(4001) : "https://careers.beacon.example/jobs/3" } });
      }
      return posting(4001);
    };
    const saved = store();
    const first = await check(VANSH, index, respond, T0, saved, { known: new Set() });
    expect(first.requests).toEqual(["https://go.vansh.nyc/A1", api(4001), "https://go.vansh.nyc/B2", "https://go.vansh.nyc/C3"]);
    expect(saved.rows.get("https://go.vansh.nyc/A1")).toMatchObject({ kind: "short-link", resolvedUrl: greenhouse(4001), retryAfter: new Date(T0 + 24 * HOUR).toISOString() });
    expect(saved.rows.get("https://go.vansh.nyc/B2")).toMatchObject({ kind: "unavailable", reason: "the list's short link did not resolve" });
    expect(saved.rows.get("https://go.vansh.nyc/C3")).toMatchObject({ kind: "short-link", resolvedUrl: "https://careers.beacon.example/jobs/3" });

    // The posting behind A1 is now in the workspace.
    const second = await check(VANSH, index, respond, T0 + HOUR, saved, { known: new Set([postingLinkKey(greenhouse(4001))!]) });
    expect(second.requests.filter((url) => url.startsWith("https://go.vansh.nyc/"))).toEqual([]);
    expect(second.requests).toEqual([]);
    const decisions = new Map(second.events.map((event) => [event.title, event]));
    expect(decisions.get("Software Intern")).toMatchObject({ decision: "already-known", url: greenhouse(4001) });
    expect(decisions.get("Data Intern")).toMatchObject({ decision: "cached-unavailable" });
    expect(decisions.get("Design Intern")).toMatchObject({ decision: "unsupported" });
    // A1 (known) and B2 (cached) never reach the scan; only C3, read from the cache, is scanned.
    expect(second.result.notes).toContain("Scanned 1 listed internship links from vanshb03/Summer2027-Internships.");
    expect(second.result.notes).toContain("1 listed link was already in the workspace and not fetched again.");
    expect(second.result.notes).toContain("2 short links were read from the cache instead of followed again.");
    expect(second.result.cachedSkips).toBe(1);

    // After 24 hours the short links are followed again.
    const later = await check(VANSH, index, respond, T0 + 25 * HOUR, saved, { known: new Set([postingLinkKey(greenhouse(4001))!]) });
    expect(later.requests).toEqual(["https://go.vansh.nyc/A1", "https://go.vansh.nyc/B2", "https://go.vansh.nyc/C3"]);
  });

  it("finishes a check whose every candidate row is cached as an ordinary empty check", async () => {
    const index = simplifyRow("SWE Intern Gone", greenhouse(5030));
    const saved = store();
    const respond = () => new Response("{}", { status: 404 });
    await expect(check(SIMPLIFY, index, respond, T0, saved, { known: new Set() })).rejects.toThrow("No full public postings were resolved.");
    const cached = await check(SIMPLIFY, index, respond, T0 + HOUR, saved, { known: new Set() });
    expect(cached.result.items).toEqual([]);
    expect(cached.result.cachedSkips).toBe(1);
    expect(cached.requests).toEqual([]);
  });

  it("classifies failures and reads the cache settings", () => {
    const lasting = [
      "HTTP 404", "HTTP 410", "closed, unlisted, or without a description", "no usable posting URL", "description too short",
      "description too long", "no schema.org JobPosting data", "the posting's validThrough date has passed",
      "no public Greenhouse board found for the company", "redirected away from the posting's site", "not an HTML page",
      "too many redirects", "response too large"
    ];
    for (const reason of lasting) expect(classifyLinkFailure(reason)).toBe("unavailable");
    const passing = [
      "HTTP 429", "HTTP 500", "HTTP 503", "HTTP 408", "HTTP 403", "HTTP 401", "timed out", "request failed",
      "unexpected response shape", "unreadable response", "empty response"
    ];
    for (const reason of passing) expect(classifyLinkFailure(reason)).toBe("transient");
    const dns = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
    expect(classifyLinkFailure("request failed", dns("ENOTFOUND"))).toBe("unavailable");
    expect(classifyLinkFailure("request failed", dns("EAI_AGAIN"))).toBe("transient");

    expect(linkHealthSettings({})).toEqual({ unavailableMs: 24 * HOUR, transientMs: 30 * MINUTE });
    expect(linkHealthSettings({ INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS: "0", INTERNSHIP_AGENT_LINK_RETRY_MINUTES: "0" }))
      .toEqual({ unavailableMs: 0, transientMs: 0 });
    expect(linkHealthSettings({ INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS: "168", INTERNSHIP_AGENT_LINK_RETRY_MINUTES: "1440" }))
      .toEqual({ unavailableMs: 168 * HOUR, transientMs: 1440 * MINUTE });
    for (const garbage of ["169", "-1", "2.5", "soon", ""]) {
      expect(linkHealthSettings({ INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS: garbage }).unavailableMs).toBe(24 * HOUR);
    }
    for (const garbage of ["1441", "-5", "1e3", "later"]) {
      expect(linkHealthSettings({ INTERNSHIP_AGENT_LINK_RETRY_MINUTES: garbage }).transientMs).toBe(30 * MINUTE);
    }
    // With the skip turned off (0 hours), a recorded link is due again at once.
    const off = memoryListLinkCache({ entries: [], now: new Date(T0), settings: linkHealthSettings({ INTERNSHIP_AGENT_UNAVAILABLE_LINK_HOURS: "0" }) });
    off.recordFailure(greenhouse(1), "unavailable", "HTTP 404");
    expect(off.skipReason(greenhouse(1))).toBeNull();
  });
});
