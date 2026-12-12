import { US_STATE_NAMES_BY_CODE, usStateAlternate } from "./us-states";

/**
 * Track 213: iCIMS's email-step residency box (`#eu_resident`, captured
 * 2026-12-11 at two career sites, labelled like "If you are a <state>
 * resident, please check this box") answered from the saved address. Checking
 * it makes iCIMS show its consent block (gdpr.new.js); leaving it unchecked
 * says the candidate is not a resident of the regions it names. It is a
 * statement of fact taken only from the saved profile address, never guessed:
 * a box the saved address does not settle is left undecided (null).
 */
export type IcimsResidence = { region?: string | null; country?: string | null };

const normalize = (text: string) => text.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();

const REGION_PATTERNS: RegExp[] = [
  // "If you are a resident of <state> or the United Kingdom, please click here …" (one site's shape).
  /\bif you are an? resident of (?:the )?(.+?)(?=,|\.(?:\s|$)|\s+please\b|$)/i,
  // "If you are a <state> resident, please check this box" (another site's shape; also "an EU resident").
  /\bif you are an? (.+?) resident\b/i,
  /\bwhether or not you are an? resident of (?:the )?(.+?)(?=[.,]|$)/i,
  // iCIMS's screen-reader description: "Indicate whether or not you are a <state> resident."
  /\bwhether or not you are an? (.+?) resident\b/i
];

const UNITED_STATES = new Set(["us", "usa", "united states", "united states of america"]);
const FOREIGN = new Set([
  "united kingdom", "uk", "great britain", "britain", "england", "scotland", "wales", "northern ireland",
  "european union", "eu", "european economic area", "eea", "europe", "switzerland", "canada"
]);
const STATE_CODE_BY_NAME = new Map(Object.entries(US_STATE_NAMES_BY_CODE).map(([code, name]) => [normalize(name), code]));

type RegionPart = { kind: "state"; code: string } | { kind: "united-states" } | { kind: "foreign" };

function regionText(box: { label: string; description: string }): string | null {
  for (const text of [box.label, box.description]) {
    if (!text) continue;
    for (const pattern of REGION_PATTERNS) {
      const found = pattern.exec(text)?.[1]?.trim();
      if (found) return found;
    }
  }
  return null;
}

function regionParts(text: string): RegionPart[] | null {
  const parts = text
    .split(/\s*(?:,|\/|\band\/or\b|\bor\b|\band\b)\s*/i)
    .map((part) => part.replace(/^the\s+/i, "").replace(/[.,;:]+$/, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const read: RegionPart[] = [];
  for (const part of parts) {
    const name = normalize(part);
    const code = STATE_CODE_BY_NAME.get(name);
    if (code) read.push({ kind: "state", code });
    else if (UNITED_STATES.has(name)) read.push({ kind: "united-states" });
    else if (FOREIGN.has(name)) read.push({ kind: "foreign" });
    else return null;
  }
  return read;
}

function savedStateCode(region: string | null | undefined): string | null {
  const text = normalize(region ?? "");
  if (!text) return null;
  if (text.length === 2 && US_STATE_NAMES_BY_CODE[text.toUpperCase()]) return text.toUpperCase();
  const alternate = usStateAlternate(text);
  return alternate && alternate.length === 2 ? alternate.toUpperCase() : null;
}

/** "check" when the saved address is in a region the box names, "leave" when it is in none, null when the saved address does not settle it. */
export function icimsResidencyAnswer(box: { label: string; description: string }, residence: IcimsResidence): "check" | "leave" | null {
  const text = regionText(box);
  if (!text) return null;
  const parts = regionParts(text);
  if (!parts) return null;
  // Only a saved U.S. address decides the box.
  if (!UNITED_STATES.has(normalize(residence.country ?? ""))) return null;
  const state = savedStateCode(residence.region);
  if (parts.some((part) => part.kind === "state") && !state) return null;
  const matches = parts.some((part) => part.kind === "united-states" || (part.kind === "state" && part.code === state));
  return matches ? "check" : "leave";
}
