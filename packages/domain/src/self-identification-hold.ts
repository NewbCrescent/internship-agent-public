import type { SelfIdentificationKey } from "./candidate-facts";

export type SelfIdentificationHoldField =
  | "gender"
  | "race or ethnicity"
  | "veteran status"
  | "military service"
  | "disability"
  | "sexual orientation"
  | "transgender identity"
  | "LGBTQ+ identity";

export type SelfIdentificationHold = { field: SelfIdentificationHoldField; keys: readonly SelfIdentificationKey[] };

const SERVICE_LABEL = /\bveteran or (?:an )?active (?:member|military|duty)\b|\bcurrently serv(?:e|es|ing)\b|\bever served\b|\bhave you served\b/;
const SERVICE_OPTION = /\bveteran or (?:an )?active (?:military|member|duty)\b|\bcurrently serving\b|\bnever served\b/;
const LGBTQ = /\blgbt|\blesbian,? gay\b/;
const FIELDS: ReadonlyArray<[RegExp, SelfIdentificationHold]> = [
  [/\b(?:gender|sex)\b/, { field: "gender", keys: ["eeo_gender"] }],
  [/\b(?:race|racial|ethnic\w*|hispanic|latin[oaxe]\w*)\b/, { field: "race or ethnicity", keys: ["eeo_race_ethnicity"] }],
  [/\bveterans?\b/, { field: "veteran status", keys: ["eeo_veteran_status"] }],
  [/\bdisabilit(?:y|ies)\b|\bdisabled\b/, { field: "disability", keys: ["eeo_disability_status"] }],
  [/\bsexual orientation\b|\bsexuality\b/, { field: "sexual orientation", keys: ["eeo_sexual_orientation"] }],
  [/\btransgender\b/, { field: "transgender identity", keys: ["eeo_transgender"] }]
];

function normalize(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

/**
 * (Track 134) Which self-identification field a held sensitive question asks, read from its label (and, for military
 * service, its options), and the saved keys that settle it; never reads or returns a value. Null when the label names no
 * field or more than one.
 */
export function selfIdentificationHold(label: string, options: readonly string[] = []): SelfIdentificationHold | null {
  const text = normalize(label);
  if (SERVICE_LABEL.test(text) || options.some((option) => SERVICE_OPTION.test(normalize(option)))) {
    return { field: "military service", keys: ["eeo_veteran_status", "eeo_military_service"] };
  }
  if (LGBTQ.test(text)) return { field: "LGBTQ+ identity", keys: ["eeo_sexual_orientation", "eeo_transgender"] };
  const found = FIELDS.filter(([pattern]) => pattern.test(text)).map(([, hold]) => hold);
  return found.length === 1 ? found[0]! : null;
}
