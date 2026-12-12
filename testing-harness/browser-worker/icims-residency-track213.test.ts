import { describe, expect, it } from "vitest";

import { icimsResidencyAnswer } from "@internship-agent/browser";

/**
 * Track 213 (2026-12-11): iCIMS's email-step residency box (#eu_resident; markup captured by read-only GETs of two iCIMS
 * career sites, the regions fictionalized here) is a statement of fact answered only from the saved address: checked when
 * the saved U.S. state or the United States is a region it names, left unchecked when it names only other regions, and
 * undecided (null) without a saved U.S. address, a needed saved state, or a region the rule knows.
 */
const ONE_STATE = "If you are a Colorado resident, please check this box";
const TWO_REGIONS = "If you are a resident of Colorado or the United Kingdom, please click here for important privacy policy information.";
const answer = (label: string, region: string | null | undefined, country: string | null | undefined, description = "") =>
  icimsResidencyAnswer({ label, description }, { region, country });

describe("iCIMS's residency box answered from the saved address (Track 213)", () => {
  it("checks a box naming the saved state, by code or by name", () => {
    expect(answer(ONE_STATE, "CO", "United States")).toBe("check");
    expect(answer(ONE_STATE, "Colorado", "USA")).toBe("check");
  });

  it("leaves a box naming another state unchecked", () => {
    expect(answer(ONE_STATE, "Texas", "United States")).toBe("leave");
  });

  it("reads a box naming a state and a foreign jurisdiction", () => {
    expect(answer(TWO_REGIONS, "Colorado", "United States")).toBe("check");
    expect(answer(TWO_REGIONS, "TX", "United States")).toBe("leave");
  });

  it("leaves a box naming only foreign jurisdictions unchecked for a U.S. address, with or without a saved state", () => {
    expect(answer("If you are a resident of the European Union, please check this box", "", "United States")).toBe("leave");
    expect(answer("If you are an EU resident, please check this box", "Texas", "United States")).toBe("leave");
  });

  it("does not decide without a saved U.S. address, a needed saved state, or a known region", () => {
    expect(answer(ONE_STATE, "CO", null)).toBeNull();
    expect(answer(ONE_STATE, "CO", "Canada")).toBeNull();
    expect(answer(ONE_STATE, "", "United States")).toBeNull();
    expect(answer("If you are a resident of Atlantis, please check this box", "CO", "United States")).toBeNull();
    expect(answer("Please check this box", "CO", "United States")).toBeNull();
  });

  it("falls back to the box's accessible description", () => {
    const description = "Indicate whether or not you are a Colorado / United Kingdom resident.";
    expect(answer("Check this box if applicable", "Oregon", "United States", description)).toBe("leave");
    expect(answer("Check this box if applicable", "CO", "United States", description)).toBe("check");
  });
});
