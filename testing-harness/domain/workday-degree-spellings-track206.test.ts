// Track 206: spellings of one bachelor's degree on a Workday degree list count as one answer, and a degree row's
// weighed options are listed first in its question. Option lists modelled on tmnas.wd5 run <run id>'s stored question
// (the first 11 option texts captured 2026-12-01; the plain spellings past them are assumed); every other name fictional.
import { describe, expect, it } from "vitest";

import { chooseDegreeOption, degreeOptionsFirst, type EducationRow } from "@internship-agent/domain";

const college: EducationRow = { key: "college", school: "Example State University", level: "bachelor", degree: "B.A. Computer Science", fieldOfStudy: null, gpa: null, startYear: null, endYear: null };
const science: EducationRow = { ...college, degree: "B.S. Computer Science" };
const highSchool: EducationRow = { key: "high_school", school: "Example High School", level: "high_school", degree: null, fieldOfStudy: null, gpa: null, startYear: null, endYear: null };
const TOKIO = ["Select One", "DXPF2.Bachelor of Arts", "High School Diploma", "Elementary school completed", "Associate of Science", "Associate of Business Admin", "Bachelor of Business Admin", "Bachelors Degree", "Advanced Level", "Associate of Applied Science", "Associate of Arts", "Bachelor of Fine Arts"];

describe("(Track 206) spellings of one bachelor's degree", () => {
  it("takes the plain spelling beside a reference-coded one (tmnas.wd5 run b3c7313a)", () => {
    expect(chooseDegreeOption(college, [...TOKIO, "Bachelor of Arts", "Bachelor of Science"])).toBe("Bachelor of Arts");
    expect(chooseDegreeOption(college, ["Bachelor of Arts", ...TOKIO.slice(1)])).toBe("Bachelor of Arts");
    expect(chooseDegreeOption(college, TOKIO)).toBe("DXPF2.Bachelor of Arts");
    expect(chooseDegreeOption(college, ["DXPF2.Bachelor of Arts", "DXPF7.Bachelor of Arts"])).toBe("DXPF2.Bachelor of Arts");
    expect(chooseDegreeOption(science, ["XQ1.Bachelor of Science", "Bachelor of Science", "Bachelor of Arts"])).toBe("Bachelor of Science");
  });

  it("reads a parenthetical, the abbreviation, a possessive, or a trailing Degree naming the same degree as one spelling", () => {
    expect(chooseDegreeOption(college, ["Bachelor of Arts", "Bachelor of Arts (BA)", "Bachelor's Degree"])).toBe("Bachelor of Arts");
    expect(chooseDegreeOption(college, ["B.A.", "Bachelor of Arts (B.A)", "Bachelor of Science"])).toBe("B.A.");
    expect(chooseDegreeOption(college, ["BA", "B.A. (Bachelor of Arts)", "Bachelor's of Arts Degree"])).toBe("BA");
    expect(chooseDegreeOption(science, ["BS", "Bachelor of Science (B.S.)", "BSc"])).toBe("BS");
  });

  it("still asks for options that differ in another word, and never takes a B.S. for a B.A.", () => {
    expect(chooseDegreeOption(college, [...TOKIO, "Bachelor of Science", "Master's Degree", "Bachelor of Arts and Sciences"])).toBeNull();
    expect(chooseDegreeOption(college, ["Bachelor of Arts", "Bachelor of Arts in Economics"])).toBeNull();
    expect(chooseDegreeOption(college, ["Bachelor of Arts", "Bachelor of Arts (BS)"])).toBeNull();
    expect(chooseDegreeOption(college, ["DXPF2.Bachelor of Science", "Bachelor of Science"])).toBeNull();
  });

  it("sets a reference code aside on a general Bachelor's option", () => {
    expect(chooseDegreeOption(college, ["DXPF3.Bachelors Degree", "Master's Degree"])).toBe("DXPF3.Bachelors Degree");
    expect(chooseDegreeOption(college, ["DXPF3.Bachelors Degree", "Bachelors Degree"])).toBe("Bachelors Degree");
    expect(chooseDegreeOption(college, ["Bachelor's Degree", "Bachelor's Level Degree"])).toBeNull();
  });

  it("never reads an abbreviation's dot as a code", () => {
    expect(chooseDegreeOption(college, ["B.A", "B.S"])).toBe("B.A");
  });
});

describe("(Track 206) a degree row's weighed options listed first", () => {
  it("lists the bachelor's options first, each once, the rest after in offered order", () => {
    const options = [...TOKIO, "Bachelor of Science", "Master's Degree", "Bachelor of Arts and Sciences"];
    const ordered = degreeOptionsFirst(college, options);
    expect(ordered.slice(0, 6)).toEqual(["DXPF2.Bachelor of Arts", "Bachelor of Business Admin", "Bachelors Degree", "Bachelor of Fine Arts", "Bachelor of Science", "Bachelor of Arts and Sciences"]);
    expect(ordered).toHaveLength(options.length);
  });

  it("lists a high-school row's high-school options first", () => {
    expect(degreeOptionsFirst(highSchool, ["Select One", "Associate's Degree", "GED", "High School Diploma"])).toEqual(["GED", "High School Diploma", "Select One", "Associate's Degree"]);
  });
});
