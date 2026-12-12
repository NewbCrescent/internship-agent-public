// Track 225: non-US places the extractor read as US, and titles naming non-US places.
// fixture: captured 2026-12-11 (the location lines and titles of real snapshots, read-only; companies fictional or absent).
import { describe, expect, it } from "vitest";

import { judgeLocation, judgeTargetPosting, verifyTextSpan } from "@internship-agent/domain";
import { extractDeterministically, normalizePostingText, titleCountryCodes } from "@internship-agent/jobs";

const summer = { season: "summer", year: 2027 } as const;

const locationsOfText = (raw: string) => {
  const text = normalizePostingText(raw);
  const locations = extractDeterministically(text).locations;
  for (const location of locations) expect(verifyTextSpan(text, location.span), raw).toBe(true);
  return locations;
};
const locationsOf = (line: string) => locationsOfText(`Software Engineering Intern\n${line}\n\nAbout the team\nWe build things.`);
const countriesOf = (raw: string) => locationsOfText(raw).map((location) => location.countryCode);

describe("Track 225: a City, ST pair yields to a country its place group names later", () => {
  it("reads Israel, Ireland, the Netherlands, and Spain where a state code came first", () => {
    const telAviv = locationsOf("Location: ר\"ג, Tel Aviv District,IL, Israel");
    expect(telAviv).toMatchObject([{ city: "Tel Aviv District", region: null, countryCode: "IL" }]);
    expect(telAviv.some((location) => location.countryCode === "US")).toBe(false);
    expect(locationsOf("Location: Haifa, Haifa District,IL, Israel").map((location) => location.countryCode)).toEqual(["IL"]);
    const cork = locationsOf("Location: Cork, CO,IE, Ireland");
    expect(cork).toMatchObject([{ city: "Cork", countryCode: "IE" }]);
    expect(cork.some((location) => location.countryCode === "US")).toBe(false);
    expect(locationsOf("Location: Hilversum, NH, Netherlands").map((location) => location.countryCode)).toEqual(["NL"]);
    expect(locationsOf("Location: Madrid, MD, Spain").map((location) => location.countryCode)).toEqual(["ES"]);
  });

  it("keeps US pairs, a US country after the pair, and mixed lines as before", () => {
    expect(locationsOf("Location: Springfield, IL, USA")).toMatchObject([{ city: "Springfield", region: "IL", countryCode: "US" }]);
    expect(locationsOf("Location: Seattle, WA, United States")).toMatchObject([{ city: "Seattle", region: "WA", countryCode: "US" }]);
    expect(locationsOf("Location: Paris, TX")).toMatchObject([{ city: "Paris", region: "TX", countryCode: "US" }]);
    expect(locationsOf("Locations: Austin, TX; Toronto, ON")).toMatchObject([
      { city: "Austin", region: "TX", countryCode: "US" },
      { city: "Toronto", region: "ON", countryCode: "CA" }
    ]);
  });
});

describe("Track 225: a US place from an unlabelled line beside non-US labelled lines", () => {
  it("drops a footer mailing address when the labelled lines state only other countries", () => {
    expect(countriesOf("Software Engineer Intern\nLocation: In-Office\nOffice: London, United Kingdom\n\nAbout Us\nWe build things.\nPlease contact us via mail at 101 Fixture St. San Francisco, CA 94107.")).toEqual(["GB"]);
  });

  it("keeps prose places when a labelled line states the US", () => {
    const locations = locationsOfText("Software Engineer Intern\nLocation: London, United Kingdom; New York, NY\n\nAbout Us\nOr visit our Boston, MA office.");
    expect(new Set(locations.map((location) => location.countryCode))).toEqual(new Set(["GB", "US"]));
    expect(locations.some((location) => location.city === "Boston")).toBe(true);
  });

  it("keeps a prose US place when the labelled line states no country", () => {
    expect(locationsOfText("Software Engineer Intern\nLocation: Remote\n\nOur office is in Austin, TX.")).toContainEqual(
      expect.objectContaining({ city: "Austin", region: "TX", countryCode: "US" })
    );
  });
});

describe("Track 225: titleCountryCodes", () => {
  it.each([
    ["FY27 Intern - Software Engineering Intern - Ramat Gan", []],
    ["Software Engineer Intern (2027) - London, UK", ["GB"]],
    ["Product Manager Intern (2027) - Lisbon, PT", ["PT"]],
    ["Deep Learning Research Intern - Summer 2027 - Amsterdam", ["NL"]],
    ["Forward Deployed Software Engineer, Internship - France", ["FR"]],
    ["Software Engineer Intern, Backend (Summer 2027 - Toronto)", ["CA"]],
    ["Software Engineering Intern - Summer 2027 - Austin, TX", ["US"]],
    ["Software Engineering Intern - Dublin, OH", ["US"]],
    ["Software Engineering Intern (Summer 2027)", []],
    ["Data Intern - QC", []],
    ["Intern, ON", []]
  ])("%s names %j", (title, codes) => {
    expect(titleCountryCodes(title)).toEqual(codes);
  });

  it("reads every place of a title naming two", () => {
    expect(titleCountryCodes("Software Engineer Intern - Toronto or New York")).toEqual(expect.arrayContaining(["CA", "US"]));
  });
});

describe("Track 225: the target's title rule", () => {
  const posting = (title: string, countryCodes: string[]) => ({
    title, text: "We build software. The internship runs in Summer 2027 and includes mentorship.", employmentType: "INTERNSHIP" as const,
    countryCodes, onHandshake: false, compensation: null
  });

  it("skips a posting whose title names only non-US places although a US location row exists", () => {
    const title = "Software Engineer Intern - Summer 2027 - London, UK";
    const decision = judgeTargetPosting({ ...posting(title, ["GB", "US"]), titleCountryCodes: titleCountryCodes(title) }, summer);
    expect(decision.outcome).toBe("skip");
    expect(decision.reasons).toContain("Location: the title names GB, not the United States.");
  });

  it("decides nothing from the title when the field is absent", () => {
    const decision = judgeTargetPosting(posting("Software Engineer Intern - Summer 2027 - London, UK", ["GB", "US"]), summer);
    expect(decision.reasons.filter((reason) => reason.startsWith("Location:"))).toEqual([]);
  });

  it("keeps a US-titled posting and a title naming the US among others", () => {
    const title = "Software Engineer Intern - Summer 2027 - Austin, TX";
    const decision = judgeTargetPosting({ ...posting(title, ["US"]), titleCountryCodes: titleCountryCodes(title) }, summer);
    expect(decision.reasons.filter((reason) => reason.startsWith("Location:"))).toEqual([]);
    expect(judgeLocation(["US"], ["CA", "US"])).toEqual({ outcome: "apply", reasons: [] });
  });
});
