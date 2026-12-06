/**
 * Exact company identity shared by the company fact scope and the automatic
 * pipeline's per-company limits. Never fuzzy: two names are the same company
 * only when they normalize to the same words.
 */

const LEGAL_SUFFIXES = new Set([
  "inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company",
  "plc", "gmbh", "ag", "sa", "llp", "lp", "pbc"
]);

/** Lower-case ASCII words: accents removed, punctuation and symbols dropped. */
function nameWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** A company name without case, accents, punctuation, a leading "the", or trailing legal suffixes. Exact identity, never fuzzy; idempotent. */
export function normalizeCompanyName(name: string): string {
  const words = nameWords(name);
  if (words.length > 1 && words[0] === "the") words.shift();
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1]!)) words.pop();
  return words.join(" ");
}

/** True when the text names this company as whole words ("vandelay" in "worked for Vandelay?"), never a partial word. */
export function mentionsCompany(text: string, companyName: string): boolean {
  const company = normalizeCompanyName(companyName);
  return company.length > 0 && ` ${nameWords(text).join(" ")} `.includes(` ${company} `);
}

/**
 * True when consecutive whole words of the text, joined without spaces, spell
 * the site's tenant name ("Highmark Health" for highmarkhealth, "Micron" for
 * micron); tenants shorter than 3 letters never match. Exact, never fuzzy.
 */
export function mentionsSiteTenant(text: string, tenant: string): boolean {
  const target = tenant.toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g, "");
  if (target.length < 3) return false;
  const words = nameWords(text);
  for (let start = 0; start < words.length; start += 1) {
    let joined = "";
    for (let index = start; index < words.length && joined.length < target.length; index += 1) {
      joined += words[index]!;
      if (joined === target) return true;
    }
  }
  return false;
}

/**
 * (Track 180) True when consecutive whole words of the text, each starting with a capital letter, spell the site's
 * tenant by their leading letters with at least one word shortened ("Arkansas Blue Cross" for arkbluecross): every word
 * gives its whole self or a prefix of at least 3 letters, the last word gives its whole self, at least two words take part,
 * and tenants shorter than 6 letters never match. Exact letters, never fuzzy; an unshortened spelling is mentionsSiteTenant's.
 * Read only to recognize the employer that runs a Workday site in previous-employment questions, never for company identity.
 */
export function mentionsSiteTenantAbbreviation(text: string, tenant: string): boolean {
  const target = tenant.toLocaleLowerCase("en-US").replace(/[^a-z0-9]/g, "");
  if (target.length < 6) return false;
  const tokens = text.normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[A-Za-z0-9]+/g) ?? [];
  const search = (index: number, position: number, count: number, shortened: boolean): boolean => {
    if (index >= tokens.length) return false;
    const token = tokens[index]!;
    if (!/^[A-Z]/.test(token)) return false;
    const word = token.toLocaleLowerCase("en-US");
    if (target.startsWith(word, position)) {
      if (position + word.length === target.length) {
        if (count + 1 >= 2 && shortened) return true;
      } else if (search(index + 1, position + word.length, count + 1, shortened)) {
        return true;
      }
    }
    for (let length = 3; length < word.length; length += 1) {
      if (position + length < target.length && target.startsWith(word.slice(0, length), position) && search(index + 1, position + length, count + 1, true)) return true;
    }
    return false;
  };
  for (let start = 0; start < tokens.length; start += 1) {
    if (search(start, 0, 0, false)) return true;
  }
  return false;
}

const LEAD_PREPOSITION = /\b(?:for|at|by|with|within|of)\s+(?:the\s+)?$/i;

/**
 * True when the text names the company by its leading word or words alone, as "Have you worked for
 * Constellation before?" names Example Brands: the first one or more (never all) words of the
 * normalized name, as whole words with a capital first letter, right after "for", "at", "by", "with",
 * "within" or "of" (optionally "the"), and not followed by another capitalized word ("Constellation
 * Energy" names another company). The first word needs at least 4 letters; a one-word name never
 * matches here (mentionsCompany decides it). Exact, never fuzzy.
 */
export function mentionsCompanyLead(text: string, companyName: string): boolean {
  const words = normalizeCompanyName(companyName).split(" ").filter(Boolean);
  if (words.length < 2 || words[0]!.length < 4) return false;
  const plain = text.normalize("NFKD").replace(/[̀-ͯ]/g, "");
  for (let count = 1; count < words.length; count += 1) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${words.slice(0, count).join("[^A-Za-z0-9]+")}(?![A-Za-z0-9])`, "gi");
    for (const match of plain.matchAll(pattern)) {
      if (!/^[A-Z]/.test(match[0])) continue;
      if (!LEAD_PREPOSITION.test(plain.slice(0, match.index))) continue;
      if (/^\s+[A-Z]/.test(plain.slice(match.index + match[0].length))) continue;
      return true;
    }
  }
  return false;
}
