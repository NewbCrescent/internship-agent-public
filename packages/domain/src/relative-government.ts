/**
 * (Track 169) How a relative-in-government question defines "government official". The candidate, 2026-12-05: a
 * parent works in a U.S. public school as a non-official employee (saved only as the boolean
 * relative_government_employee; nothing else about the relative is stored). A question that counts any government or
 * public-institution employee is answered from that fact ("broad"); one limited to foreign, elected, appointed, senior
 * or politically exposed officials, state-owned companies, or officials with authority over the employer is answered
 * from relative_government_official ("narrow"); a bare "government official" with no definition holds ("undefined").
 */

const FOREIGN = /\bnon-?u\.?s\.?\b|\bforeign\b|\boutside the (?:u\.?s\.?|united states)\b/;
const NOT_FOREIGN_ONLY = /\bdomestic\b|\bfederal\b|\blocal\b|\bstate or local\b|\bany government\b/;
const BROAD = /\bemployees? of (?:a |an |any )?(?:government|public|federal|state|local|governmental|international)\b|\b(?:employed by|works? (?:for|at)|working (?:for|at)|employment with) (?:a |an |any |the )?(?:u\.?s\.? )?(?:federal,? state,? or local |federal |state |local |public )?(?:government|governmental|public (?:agency|agencies|entity|entities|institution|institutions|school|schools|university|universities|sector))\b|\bcivil service\b|\bpublic[- ]sector\b|\bpublic employees?\b|\bgovernment (?:employees?|workers?|agency employees?)\b|\bpublic schools?\b/;
const NARROW = /\belected\b|\bappointed\b|\bappointees?\b|\bsenior (?:government |public |foreign )?officials?\b|\bpolitically exposed\b|\bpeps?\b|\bhead of state\b|\bministers?\b|\bauthority over\b|\bin a position to influence\b|\bstate[- ]owned\b|\bgovernment[- ](?:owned|controlled)\b/;

function normalized(question: string): string {
  return question.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();
}

/** "broad", "narrow" or "undefined" (see the module comment). A foreign-only question is narrow even when it defines officials broadly. */
export function relativeGovernmentReading(question: string): "broad" | "narrow" | "undefined" {
  const n = normalized(question);
  if (FOREIGN.test(n) && !NOT_FOREIGN_ONLY.test(n)) return "narrow";
  if (BROAD.test(n)) return "broad";
  if (NARROW.test(n)) return "narrow";
  return "undefined";
}

const optionKey = (option: string) => option.normalize("NFKD").toLocaleLowerCase("en-US").replace(/\s+/g, " ").trim();

/**
 * For a saved Yes on a list with several Yes options ("Yes, … a current Government Official" / "Yes, … a former
 * Government Official"): the one Yes option naming a current official and no former one. Null otherwise.
 */
export function relativeGovernmentYesOption(options: readonly string[]): string | null {
  const hits = options.filter((option) => {
    const key = optionKey(option);
    return /^yes\b/.test(key) && /\bcurrent(?:ly)?\b/.test(key) && !/\b(?:former|past|previous(?:ly)?|retired)\b/.test(key);
  });
  return hits.length === 1 ? hits[0]! : null;
}
