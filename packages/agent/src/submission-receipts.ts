import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase, getBrowserRun, getProfileDatabase, listApplicationReceiptAttempts, promoteConfirmedReceiptRuns,
  readApplicationReceiptCheck, readReceiptScanState, recordApplicationReceipt, RECEIPT_CONFIRMATION_TEXT, saveReceiptScanState,
  type ApplicationReceiptAttempt, type ReceiptResult
} from "@internship-agent/db";
import type { WorkspaceProfile } from "@internship-agent/domain";

import { refreshApplicationHolds } from "./application-holds";
import type { MailSession, MailSessionFactory } from "./mail-watch";
import {
  ASSESSMENT_DOMAINS, ATS_DOMAINS, atsTenant, companyKey, IGNORED_DOMAINS, mailItemKey, registrableLabel, SCHEDULING_DOMAINS,
  senderDomain, verificationSubject, type MailHeader
} from "./mail-outcomes";
import { MailboxUnavailable } from "./workday-verification-mail";

/** Track 189: "thank you for your application" counts only when a period or exclamation mark follows on the same line (spaces allowed), as in Workday's "Thank You for Your Application!". */
// Track 224: Workday's 'your application for the <req> <title> role has been received' (NVIDIA-shaped); never after "once", "if", "after", "when", "until", "before", or "unless".
const STRICT_RECEIPT = /\b(?:(?:we (?:have )?)?received your (?:job )?application|your (?:job )?application (?:has been|was) received|(?<!\b(?:once|if|after|when|until|before|unless) )your (?:job )?application for [^.!?\r\n]{1,200}? (?:has been|was) (?:successfully )?received|application (?:received|successfully submitted)|thank you for (?:submitting your application|applying for (?:the|our))|your application (?:has been |was )?(?:successfully submitted|submitted successfully)|thank(?:s| you)(?: so much)? for applying (?:to|with|for)|thank(?:s| you) for (?:your interest and )?your application (?:to|for|with)|thank(?:s| you)(?: so much)? for your application(?=[^\S\r\n]*[.!])|your application is in(?=[,.!]))\b/i;
const NON_RECEIPT = /\b(?:verify (?:your )?(?:account|e-?mail)|verification code|activate your account|confirm your email|reset your password|application (?:is |was |has been )?(?:not (?:yet )?(?:received|submitted)|incomplete|unsubmitted)|(?:not|never|no|haven[’']t|hasn[’']t) (?:yet )?(?:received your (?:job )?application|application received|submitted)|(?:once|if|after) we (?:have )?received your (?:job )?application|finish (?:your|the) application|complete your application)\b/i;
/** Track 183: subjects of Oracle's identity-code and unfinished-application mail (and their like) are never receipts, and their bodies are never read for one. */
const NON_RECEIPT_SUBJECT = /\b(?:confirm your identity|continue (?:to apply|your (?:job )?application))\b/i;
const PROVIDERS: Readonly<Record<string, readonly string[]>> = {
  greenhouse: ["greenhouse.io", "greenhouse-mail.io"], lever: ["lever.co"], ashby: ["ashbyhq.com"],
  workday: ["myworkday.com", "workday.com", "myworkdayjobs.com"], oracle: ["oraclecloud.com"],
  smartrecruiters: ["smartrecruiters.com"], jobvite: ["jobvite.com"], icims: ["icims.com"],
  dover: ["dover.com"], rippling: ["rippling.com"], workable: ["workable.com", "workablemail.com"]
};
const BODY_BYTES = 262_144;
const MAX_UIDS = 5_000;
const HEADER_BATCH = 250;
const MAX_BODIES = 200;
const MAX_DAYS = 14;
const MAX_CHECK_MS = 120_000;
/** Bodies are not started with less than this left before the deadline, so a slow read cannot turn the whole check unavailable. */
const BODY_RESERVE_MS = 5_000;

const domainMatches = (domain: string, allowed: string): boolean => domain === allowed || domain.endsWith(`.${allowed}`);

function words(text: string): string {
  return text.normalize("NFKD").replace(/\p{Mark}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function hasPhrase(text: string, phrase: string): boolean {
  return phrase.length > 0 && ` ${text} `.includes(` ${phrase} `);
}

function host(url: string | null): string {
  return url ? (URL.parse(url)?.hostname ?? "").replace(/^(?:www|career|careers|jobs)\./, "") : "";
}

/**
 * An employer that sends its Workday receipts from its own domain, named like its Workday tenant (Track 163): the
 * sender's registrable label (hyphens dropped) equals the tenant (`atsTenant`, at least 4 characters) of the attempt's
 * source or application URL on a `myworkdayjobs.com` host. A label that only contains the tenant, or the reverse, does not count.
 * Track 224: a 3-character tenant counts too when the company key (spaces and hyphens removed) is that same tenant and the
 * sender is no free-mail, ATS, job-board, assessment, or scheduling domain (KLA at tenant "kla", mail from workday.kla.com).
 */
function workdayTenantSender(domain: string, attempt: ApplicationReceiptAttempt): boolean {
  if (domain === "" || ATS_DOMAINS.some((known) => domainMatches(domain, known))) return false;
  const brand = registrableLabel(domain).replace(/[^a-z0-9]/g, "");
  const company = companyKey(attempt.companyName).replace(/[ -]/g, "");
  // Track 224: a 3-character tenant counts only when the company is named the same (KLA at tenant "kla", mail from workday.kla.com), never on a free-mail, ATS, job-board, assessment, or scheduling domain.
  const short = (tenant: string) => tenant.length === 3 && company === tenant && !NOT_EMPLOYER_DOMAINS.some((known) => domainMatches(domain, known));
  return brand.length >= 3 && [attempt.sourceUrl, attempt.applicationUrl].some((url) => {
    // atsTenant reads tenants on other ATS hosts too, and none on myworkdaysite.com (its tenant is in the path).
    if (!url || !domainMatches(URL.parse(url)?.hostname.toLowerCase() ?? "", "myworkdayjobs.com")) return false;
    const tenant = atsTenant(url);
    return tenant !== null && tenant === brand && (tenant.length >= 4 || short(tenant));
  });
}

/**
 * Oracle Recruiting Cloud's per-tenant workflow sender (Track 183): `<tenant>.fa.sender@…` on oraclecloud.com, where the
 * tenant is the first label (at least 4 characters) of the attempt's source or application host
 * `<tenant>.fa.<…>.oraclecloud.com`. Another tenant's sender, a lookalike, or the local part on another domain does not count.
 */
function oracleTenantSender(fromAddress: string, attempt: ApplicationReceiptAttempt): boolean {
  const address = fromAddress.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at < 0 || !domainMatches(senderDomain(address), "oraclecloud.com")) return false;
  const local = address.slice(0, at);
  return [attempt.sourceUrl, attempt.applicationUrl].some((url) => {
    const hostname = url ? (URL.parse(url)?.hostname.toLowerCase() ?? "") : "";
    const tenant = /^([a-z0-9-]+)\.fa(?:\.[a-z0-9-]+)*\.oraclecloud\.com$/.exec(hostname)?.[1];
    return tenant !== undefined && tenant.length >= 4 && local === `${tenant}.fa.sender`;
  });
}

/** Free-mail providers: never an employer's own domain, whatever the company is called (Track 198). */
const FREEMAIL_DOMAINS: readonly string[] = [
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "aol.com",
  "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com",
  "yandex.com", "fastmail.com", "hey.com"
];
const NOT_EMPLOYER_DOMAINS: readonly string[] = [
  ...ATS_DOMAINS, ...ASSESSMENT_DOMAINS, ...SCHEDULING_DOMAINS, ...IGNORED_DOMAINS, ...FREEMAIL_DOMAINS
];

/**
 * An employer that sends its receipts from its own domain while its postings sit on any ATS (Track 198): the sender's
 * registrable label (`registrableLabel`, hyphens kept) equals the company key with its spaces removed (`companyKey`, at
 * least 4 characters), `notifications.<company>.com` for example. An ATS, assessment, scheduling, job-board, or free-mail
 * domain, a label that only contains the key or that the key contains, a hyphenated lookalike, and the key as a label of
 * another domain do not count.
 */
function companyDomainSender(domain: string, attempt: ApplicationReceiptAttempt): boolean {
  if (domain === "" || NOT_EMPLOYER_DOMAINS.some((known) => domainMatches(domain, known))) return false;
  const name = companyKey(attempt.companyName).replace(/[ -]/g, "");
  return name.length >= 4 && registrableLabel(domain) === name;
}

function employerSender(domain: string, attempt: ApplicationReceiptAttempt): boolean {
  if (workdayTenantSender(domain, attempt) || companyDomainSender(domain, attempt)) return true;
  const careerHost = host(attempt.companyCareersUrl);
  const name = companyKey(attempt.companyName).replace(/ /g, "");
  return [careerHost, host(attempt.sourceUrl), host(attempt.applicationUrl)].some((employer) => {
    const brand = employer.split(".").slice(-2, -1)[0]?.replace(/-/g, "");
    return employer !== "" && (employer === careerHost || (name.length > 2 && brand === name))
      && !ATS_DOMAINS.some((known) => domainMatches(employer, known)) && domainMatches(domain, employer);
  });
}

function providerSender(domain: string, attempt: ApplicationReceiptAttempt): boolean {
  const sites = [host(attempt.applicationUrl), host(attempt.sourceUrl)];
  return Object.entries(PROVIDERS).some(([provider, domains]) =>
    (attempt.atsKind === provider || sites.some((site) => domains.some((known) => domainMatches(site, known))))
      && domains.some((known) => domainMatches(domain, known)));
}

function sentAfter(header: MailHeader, attempt: ApplicationReceiptAttempt): boolean {
  return header.receivedAt.getTime() > Date.parse(attempt.attemptedAt);
}

export function receiptHeaderRelevant(header: MailHeader, attempts: ReadonlyArray<ApplicationReceiptAttempt>): boolean {
  if (verificationSubject(header.subject) || NON_RECEIPT.test(header.subject) || NON_RECEIPT_SUBJECT.test(header.subject)) return false;
  const domain = senderDomain(header.fromAddress);
  return attempts.some((attempt) => attempt.pending && sentAfter(header, attempt)
    && (employerSender(domain, attempt) || providerSender(domain, attempt)));
}

/**
 * Track 183: a header that points at this attempt — its employer's sender, its ATS tenant's sender (an ATS-tenant local
 * part or Oracle's tenant workflow sender), or its company or title named in the subject or sender name. The pass reads
 * these bodies first, so mail on a shared ATS sender for other companies cannot use up the body budget before them.
 */
function receiptHeaderAddressed(header: MailHeader, attempt: ApplicationReceiptAttempt): boolean {
  const domain = senderDomain(header.fromAddress);
  if (employerSender(domain, attempt) || oracleTenantSender(header.fromAddress, attempt)) return true;
  const localPart = header.fromAddress.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if ([attempt.sourceUrl, attempt.applicationUrl].some((url) => url && atsTenant(url) === localPart)) return true;
  const named = words(`${header.subject} ${header.fromName}`);
  const company = companyKey(attempt.companyName);
  const title = words(attempt.title);
  return (company.length >= 3 && hasPhrase(named, company)) || (title.length >= 5 && hasPhrase(named, title));
}

/**
 * The score of a receipt that names neither the posting's requisition nor its title (Track 100). postingMatch is only
 * called for plausible attempts (an employer sender, or a provider sender with the company or ATS tenant named), and
 * evaluateSubmissionReceipt still confirms only when exactly one attempt has the best score across all attempts
 * (submitted and checklist ones included), so a receipt naming only the company confirms only when exactly one attempt
 * at that company came before it; two attempts there stay ambiguous, and a title or requisition match still wins.
 * Track 224: a receipt that names a posting in its own words (`namedPostings`) gets no company-only score; it counts for an
 * attempt only when the named posting is that attempt's title up to generic words, so a receipt for another posting at the
 * same company never confirms the only attempt there.
 */
const COMPANY_ONLY_SCORE = 0.5;

/** Track 224: wordings in which a receipt names the posting it is for ("applying to our <X> position", "your application for the <X> role"); a name never spans a comma, semicolon, or colon, and is at most 120 characters. */
const NAMED_POSTING = [
  /\bapplying (?:to|for) (?:our|the) ([^.!?,;:\r\n]{3,120}?) (?:position|role|job|opening)\b/gi,
  /\byour (?:job )?application for (?:the |our )?([^.!?,;:\r\n]{3,120}?) (?:position|role|job|opening)\b/gi
];
/** Words a posting name carries that do not tell two postings apart (term, year, "intern", articles); requisition-shaped tokens are dropped too. */
const GENERIC_POSTING_WORDS = new Set([
  "intern", "interns", "internship", "internships", "co", "op", "coop", "summer", "fall", "spring", "winter", "autumn", "the", "a", "an",
  "of", "for", "and", "in", "at", "to", "position", "role", "job", "program", "us", "usa", "remote", "hybrid", "onsite"
]);
/** Track 224 (reviewer): a captured name holding one of these words is a run-on clause ("applying to the team and we will … role"), not a posting name, and names no posting. */
const CLAUSE_WORDS = new Set(["we", "you", "your", "our", "us", "i", "my", "they"]);

function postingWords(text: string): Set<string> {
  return new Set(words(text).split(" ").filter((word) => word !== "" && !GENERIC_POSTING_WORDS.has(word)
    && !/^(?:19|20)\d\d$/.test(word) && !/^[a-z]{0,8}\d{4,}$/.test(word)));
}

/** The distinguishing words of each posting the receipt names (run-on clauses and empty sets dropped). */
function namedPostings(raw: string): Array<Set<string>> {
  return NAMED_POSTING.flatMap((pattern) => [...raw.matchAll(pattern)].map((match) => match[1] ?? ""))
    .filter((name) => !words(name).split(" ").some((word) => CLAUSE_WORDS.has(word)))
    .map(postingWords)
    .filter((named) => named.size > 0);
}

const sameWords = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((word) => b.has(word));

function postingMatch(text: string, named: ReadonlyArray<Set<string>>, attempt: ApplicationReceiptAttempt): number {
  const requisition = [attempt.sourceUrl, attempt.applicationUrl].some((raw) => {
    const parsed = raw ? URL.parse(raw) : null;
    if (!parsed) return false;
    const explicit = ["gh_jid", "jobId", "requisitionId"].map((key) => parsed.searchParams.get(key));
    // Oracle Candidate Experience: the requisition is the /job/<id> number, never the CX_<n> site number (Track 183).
    const oracleJob = parsed.pathname.match(/\/CandidateExperience\/[^/]+\/sites\/[^/]+\/job\/(\d{4,})(?=$|\/)/i)?.[1];
    const pathId = oracleJob ?? parsed.pathname.match(/(?:\/|_)((?:R-?|JR-?|REQ-?)?\d{4,})(?=$|[-/])/i)?.[1];
    return [...explicit, pathId].some((value) => value && /^(?:[a-z-]{0,8})?\d{4,}$/i.test(value) && hasPhrase(text, words(value)));
  });
  if (requisition) return 2;
  const title = words(attempt.title);
  if (title.length >= 5 && hasPhrase(text, title)) return 1;
  const own = postingWords(attempt.title);
  if (own.size > 0 && named.length > 0) return named.some((entry) => sameWords(entry, own)) ? 1 : 0;
  return COMPANY_ONLY_SCORE;
}

export type ReceiptMatch = { attempt: ApplicationReceiptAttempt; result: "confirmed" | "ambiguous" | "truncated"; proofRef: string | null };

export function evaluateSubmissionReceipt(input: {
  header: MailHeader; body: string; uidValidity: string; attempts: ReadonlyArray<ApplicationReceiptAttempt>; truncated?: boolean;
}): ReceiptMatch[] {
  const { header, attempts } = input;
  if (!receiptHeaderRelevant(header, attempts)) return [];
  const raw = `${header.subject}\n${input.body}`;
  if (NON_RECEIPT.test(raw) || !STRICT_RECEIPT.test(raw)) return [];
  const text = words(raw);
  const named = namedPostings(raw);
  const domain = senderDomain(header.fromAddress);
  const from = words(header.fromName);
  const localPart = header.fromAddress.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const plausible = attempts.filter((attempt) => {
    if (!sentAfter(header, attempt)) return false;
    if (employerSender(domain, attempt)) return true;
    if (!providerSender(domain, attempt)) return false;
    const company = companyKey(attempt.companyName);
    const tenant = [attempt.sourceUrl, attempt.applicationUrl].some((url) => url && atsTenant(url) === localPart) || oracleTenantSender(header.fromAddress, attempt);
    return tenant || (company.length >= 3 && (hasPhrase(text, company) || hasPhrase(from, company)));
  }).map((attempt) => ({ attempt, score: postingMatch(text, named, attempt) })).filter(({ score }) => score > 0);
  const best = Math.max(0, ...plausible.map(({ score }) => score));
  const matched = plausible.filter(({ score }) => score === best).map(({ attempt }) => attempt);
  const result = input.truncated || input.body.length >= 20_000 || Buffer.byteLength(input.body) >= BODY_BYTES ? "truncated" : matched.length === 1 ? "confirmed" : "ambiguous";
  return matched.filter((attempt) => attempt.pending && attempt.runId).map((attempt) => ({
    attempt, result, proofRef: result === "confirmed" ? mailItemKey(header, input.uidValidity) : null
  }));
}

export type ReceiptStore = {
  attempts(): ApplicationReceiptAttempt[];
  record(attempt: ApplicationReceiptAttempt, result: ReceiptResult, proofRef: string | null, at: string): void;
};

export function workspaceReceiptStore(profile: WorkspaceProfile, dataDir: string): ReceiptStore {
  return {
    attempts() {
      try {
        const database = getProfileDatabase(profile);
        refreshApplicationHolds(database, dataDir);
        return listApplicationReceiptAttempts(database);
      } finally { closeProfileDatabase(profile); }
    },
    record(attempt, result, proofRef, at) {
      try { recordApplicationReceipt(getProfileDatabase(profile), attempt, result, proofRef, attempt.attemptedAt, at); }
      finally { closeProfileDatabase(profile); }
    }
  };
}

async function within<T>(operation: Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("receipt check timed out");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("receipt check timed out")), remaining);
    })]);
  } finally { clearTimeout(timer); }
}

/** Connects within the deadline; a session that connects after it is closed. */
async function openSession(connect: MailSessionFactory, deadline: number): Promise<MailSession> {
  const connecting = connect();
  try { return await within(connecting, deadline); }
  catch (error) {
    void connecting.then((opened) => opened.close()).catch(() => undefined);
    throw error;
  }
}

type ReceiptOutcome = { result: ReceiptResult; proof: string | null; detail: string | null };

/** Track 212: a short, fixed reason a check could not read the mailbox; never an error's own text. */
function unavailableReason(error: unknown): string {
  if (error instanceof MailboxUnavailable) return error.message || "the mailbox could not be reached";
  if (error instanceof Error && error.name === "MailAuthFailed") return "the mailbox refused the sign-in";
  if (error instanceof Error && error.message === "receipt check timed out") return `the check ran past its ${MAX_CHECK_MS / 1_000}-second limit`;
  if (error instanceof Error && error.message === "receipt mailbox unavailable") return "the Gmail mailbox is not set up";
  return "the mailbox read failed";
}

/**
 * Scans one mailbox session for the receipts of these targets (pending attempts with a run): headers of the newest
 * MAX_UIDS messages since the earliest attempt (and the window), then bounded bodies only for messages a target's
 * trusted sender sent after its attempt, at most MAX_BODIES in all, read with headers addressed to a target
 * (receiptHeaderAddressed) first (Track 183), then those of the attempts with the fewest trusted-sender messages, then
 * newest first (Track 212). Track 212: a UID window, header shortfall, body budget, time limit, or cut body marks
 * truncated only the targets it left unchecked, each with the first reason (`detail`), so the other targets still end
 * found or not found. Throws on any mailbox error. Track 221: `afterUid` reads only the messages with a higher UID (the
 * mail that arrived since the last complete check); 0 reads the whole window.
 */
async function scanForReceipts(
  session: MailSession,
  targets: ReadonlyArray<ApplicationReceiptAttempt>,
  attempts: ReadonlyArray<ApplicationReceiptAttempt>,
  earliest: number,
  deadline: number,
  afterUid = 0
): Promise<Map<string, ReceiptOutcome>> {
  const outcomes = new Map<string, ReceiptOutcome>();
  for (const target of targets) {
    const old = Date.parse(target.attemptedAt) < earliest;
    outcomes.set(target.runId ?? "", {
      result: old ? "truncated" : "absent", proof: null,
      detail: old ? `the attempt (${target.attemptedAt}) is older than the ${MAX_DAYS}-day receipt window` : null
    });
  }
  const outcomeOf = (target: ApplicationReceiptAttempt): ReceiptOutcome => outcomes.get(target.runId ?? "") as ReceiptOutcome;
  const unconfirmed = () => targets.filter((target) => outcomeOf(target).result !== "confirmed");
  // The first reason wins; a confirmed target stays confirmed.
  const incomplete = (target: ApplicationReceiptAttempt, detail: string) => {
    const outcome = outcomeOf(target);
    if (outcome.result === "confirmed") return;
    outcome.result = "truncated";
    outcome.detail ??= detail;
  };
  if (targets.length === 0) return outcomes;
  const first = Math.min(...targets.map((target) => Date.parse(target.attemptedAt)));
  const since = new Date(Math.max(earliest, first));
  const uids = await within(session.uidsAfter(afterUid, { since }), deadline);
  const selected = uids.slice(-MAX_UIDS);
  // Track 183: every header first, then bodies, headers addressed to a target first (receiptHeaderAddressed),
  // still at most MAX_BODIES, so other companies' mail on a shared ATS sender cannot use up the budget before a target's receipt.
  const candidates: Array<{ header: MailHeader; relevant: ApplicationReceiptAttempt[]; addressed: boolean; read: boolean }> = [];
  let oldestRead = Number.POSITIVE_INFINITY;
  for (let offset = 0; offset < selected.length; offset += HEADER_BATCH) {
    const batch = selected.slice(offset, offset + HEADER_BATCH);
    const headers = await within(session.headers(batch), deadline);
    if (headers.length !== batch.length) {
      for (const target of targets) incomplete(target, `the mailbox returned ${headers.length} of ${batch.length} requested message headers`);
    }
    for (const header of headers) {
      oldestRead = Math.min(oldestRead, header.receivedAt.getTime());
      const relevant = targets.filter((target) => receiptHeaderRelevant(header, [target]));
      if (relevant.length > 0) candidates.push({ header, relevant, addressed: relevant.some((target) => receiptHeaderAddressed(header, target)), read: false });
    }
  }
  if (uids.length > MAX_UIDS) {
    // A target attempted at or after the oldest kept message has every later message among the kept UIDs.
    const reach = Number.isFinite(oldestRead) ? new Date(oldestRead).toISOString() : "none of them";
    for (const target of targets) {
      if (!(Date.parse(target.attemptedAt) >= oldestRead)) {
        incomplete(target, `more than ${MAX_UIDS} messages arrived since ${since.toISOString()}, and the newest ${MAX_UIDS} reach back only to ${reach}`);
      }
    }
  }
  // Track 212: addressed headers first (Track 183), then the attempts with the fewest trusted-sender messages, then newest first.
  const load = new Map<string, number>();
  for (const candidate of candidates) {
    for (const target of candidate.relevant) load.set(target.runId ?? "", (load.get(target.runId ?? "") ?? 0) + 1);
  }
  const lightest = (candidate: { relevant: ApplicationReceiptAttempt[] }) =>
    Math.min(...candidate.relevant.map((target) => load.get(target.runId ?? "") ?? 0));
  const ordered = [...candidates].sort((a, b) =>
    Number(b.addressed) - Number(a.addressed) || lightest(a) - lightest(b) || b.header.uid - a.header.uid);
  let bodies = 0;
  let stopped: string | null = null;
  for (const candidate of ordered) {
    const relevant = candidate.relevant.filter((target) => outcomeOf(target).result !== "confirmed");
    if (relevant.length === 0) continue;
    if (bodies >= MAX_BODIES) { stopped = `the ${MAX_BODIES}-message body budget`; break; }
    if (deadline - Date.now() < BODY_RESERVE_MS) { stopped = `the ${MAX_CHECK_MS / 1_000}-second time limit`; break; }
    bodies += 1;
    candidate.read = true;
    const { header } = candidate;
    const read: { body: string; truncated: boolean; reason?: string } = session.bodyForReceipt
      ? await within(session.bodyForReceipt(header.uid, BODY_BYTES), deadline)
      : { body: await within(session.bodyText(header.uid, BODY_BYTES), deadline), truncated: false };
    const cut = `a message from ${senderDomain(header.fromAddress) || "an unknown sender"} received ${header.receivedAt.toISOString()} could not be read in full`;
    if (read.truncated) for (const target of relevant) incomplete(target, read.reason ? `${cut} (${read.reason})` : cut);
    const matches = evaluateSubmissionReceipt({ header, body: read.body, truncated: read.truncated, uidValidity: session.uidValidity, attempts });
    for (const target of relevant) {
      const outcome = outcomeOf(target);
      const match = matches.find(({ attempt }) => attempt.runId === target.runId);
      if (match?.result === "confirmed") { outcome.result = "confirmed"; outcome.proof = match.proofRef; outcome.detail = null; }
      else if (match?.result === "ambiguous" && outcome.result !== "truncated") outcome.result = "ambiguous";
      else if (match?.result === "truncated") incomplete(target, `${cut} (its text reached the read limit)`);
    }
    if (unconfirmed().length === 0) break;
  }
  if (stopped) {
    for (const target of unconfirmed()) {
      const unread = ordered.filter((candidate) => !candidate.read && candidate.relevant.includes(target)).length;
      if (unread > 0) incomplete(target, `${stopped} ran out with ${unread} message(s) from its trusted senders since the attempt unread`);
    }
  }
  return outcomes;
}

export type ReceiptCheck = { result: ReceiptResult; detail: string | null };

/**
 * Checks one run's open possible-submission hold for a trusted receipt and records the result. Track 212: it reaches
 * back to the run's own attempt whatever its age (bounded by MAX_UIDS), and returns why a truncated or unavailable
 * check could not finish.
 */
export async function checkSubmissionReceipt(input: {
  runId: string; store: ReceiptStore; connect: MailSessionFactory | null; now?: Date;
}): Promise<ReceiptCheck | null> {
  const attempts = input.store.attempts();
  const target = attempts.find((attempt) => attempt.pending && attempt.runId === input.runId);
  if (!target) return null;
  const now = input.now ?? new Date();
  const deadline = Date.now() + MAX_CHECK_MS;
  const attempted = Date.parse(target.attemptedAt);
  const windowStart = now.getTime() - MAX_DAYS * 86_400_000;
  const earliest = Number.isFinite(attempted) ? Math.min(windowStart, attempted) : windowStart;
  let outcome: ReceiptOutcome;
  let session: MailSession | undefined;
  try {
    if (!input.connect) throw new Error("receipt mailbox unavailable");
    session = await openSession(input.connect, deadline);
    outcome = (await scanForReceipts(session, [target], attempts, earliest, deadline)).get(input.runId) as ReceiptOutcome;
  } catch (error) {
    outcome = { result: "unavailable", proof: null, detail: unavailableReason(error) };
  } finally {
    if (session) void session.close().catch(() => undefined);
  }
  input.store.record(target, outcome.result, outcome.proof, now.toISOString());
  return { result: outcome.result, detail: outcome.detail };
}

export async function catchUpSubmissionReceipt(input: {
  runId: string; store: ReceiptStore; connect: MailSessionFactory | null; now?: Date;
}): Promise<ReceiptResult | null> {
  return (await checkSubmissionReceipt(input))?.result ?? null;
}

export type PendingReceiptCheck = {
  /** Open possible-submission holds attempted within the receipt window (14 days). */
  pending: number;
  /**
   * "none-pending": nothing to check; "not-set-up": no mailbox; "unavailable": it could not be read (nothing recorded);
   * "unchanged" (Track 221): no new mail since the last complete check, which covered every pending attempt, so the
   * inbox was not read and nothing was recorded.
   */
  mailbox: "checked" | "none-pending" | "not-set-up" | "unavailable" | "unchanged";
  /** Track 221: with "checked" and a scanState, whether the whole receipt window was read ("full") or only the mail since the last complete check ("new-mail"). */
  scan?: "full" | "new-mail";
  /** Track 221: with "unchanged", when the last complete check ran. */
  lastCheckAt?: string;
  /** Applications this call marked submitted on a trusted receipt (backfilled ones first). */
  confirmed: Array<{ jobId: string; runId: string; confirmation: string }>;
  /** Track 212: attempts whose check could not finish (recorded truncated), each with its reason; present only when there are any. */
  incomplete?: Array<{ jobId: string; runId: string; reason: string }>;
  /** Track 212: why the mailbox could not be read (mailbox "unavailable" only). */
  reason?: string;
};

/**
 * Track 85: the receipt check every pipeline pass runs. It first marks submitted the runs whose trusted receipt was
 * recorded earlier (`promoteConfirmedReceiptRuns`), then checks every open possible-submission hold attempted within
 * the last 14 days in one mailbox session. It is read-only on the mailbox (headers, then bounded bodies only for
 * messages from a trusted sender after the attempt, with headers addressed to a pending attempt first (Track 183),
 * then the attempts with the fewest trusted-sender messages (Track 212), with the single-run check's bounds: headers
 * of at most 5,000 messages, at most 200 bodies, 120 seconds), never retries a run, and marks nothing submitted
 * without a trusted receipt. Nothing is recorded when the mailbox is not set up or unreadable. Track 212: each attempt
 * whose check could not finish is listed under `incomplete` with its reason, and an unreadable mailbox's `reason` says why.
 * Track 221: with a `scanState`, the mailbox is opened (read-only) and planned with planReceiptScan: no new mail since a
 * complete check that covered every pending attempt reads nothing and records nothing ("unchanged"); new mail alone is
 * read from the UID after the stored UIDNEXT ("new-mail"); anything else reads the whole window as before ("full"),
 * and each complete read saves the mailbox's state. Without a `scanState` every call reads the whole window.
 */
export async function checkPendingSubmissionReceipts(input: {
  database: DatabaseSync; dataDir: string; connect: MailSessionFactory | null; now?: Date;
  /** Track 221: the mailbox's state at its last complete check; null or absent reads the whole window every call. */
  scanState?: ReceiptScanStateStore | null;
  /** Track 221: "full" reads the whole window every call (the state is still saved); default receiptScanMode(). */
  mode?: "incremental" | "full";
}): Promise<PendingReceiptCheck> {
  const { database } = input;
  const now = input.now ?? new Date();
  const confirmed: PendingReceiptCheck["confirmed"] = promoteConfirmedReceiptRuns(database)
    .map((entry) => ({ ...entry, confirmation: RECEIPT_CONFIRMATION_TEXT }));
  refreshApplicationHolds(database, input.dataDir, now);
  const attempts = listApplicationReceiptAttempts(database);
  const earliest = now.getTime() - MAX_DAYS * 86_400_000;
  const targets = attempts.filter((attempt) => attempt.pending && attempt.runId && Date.parse(attempt.attemptedAt) >= earliest);
  const pending = targets.length;
  if (pending === 0) return { pending: 0, mailbox: "none-pending", confirmed };
  if (!input.connect) return { pending, mailbox: "not-set-up", confirmed };
  const deadline = Date.now() + MAX_CHECK_MS;
  const scanState = input.scanState ?? null;
  const attemptsKey = receiptAttemptsKey(attempts);
  let session: MailSession | undefined;
  let outcomes: Map<string, ReceiptOutcome>;
  let plan: ReceiptScanPlan = { kind: "full" };
  let openedUidValidity = "";
  let openedUidNext = 0;
  try {
    session = await openSession(input.connect, deadline);
    openedUidValidity = session.uidValidity;
    openedUidNext = session.uidNext;
    if (scanState) {
      try {
        plan = planReceiptScan({
          previous: scanState.read(), uidValidity: openedUidValidity, uidNext: openedUidNext, attemptsKey, targets,
          check: (runId) => readApplicationReceiptCheck(database, runId), mode: input.mode ?? receiptScanMode()
        });
      } catch { plan = { kind: "full" }; }
    }
    // Track 221: no new mail since a complete check that covered every target: nothing is read and nothing is recorded,
    // so a stored check never looks fresher than the mail it read.
    if (plan.kind === "skip") return { pending, mailbox: "unchanged", confirmed, lastCheckAt: plan.lastCheckAt };
    outcomes = await scanForReceipts(session, targets, attempts, earliest, deadline, plan.kind === "new-mail" ? plan.afterUid : 0);
  } catch (error) {
    return { pending, mailbox: "unavailable", confirmed, reason: unavailableReason(error) };
  } finally {
    if (session) void session.close().catch(() => undefined);
  }
  const incomplete: NonNullable<PendingReceiptCheck["incomplete"]> = [];
  for (const target of targets) {
    const runId = target.runId as string;
    const outcome = outcomes.get(runId);
    if (!outcome) continue;
    recordApplicationReceipt(database, target, outcome.result, outcome.proof, target.attemptedAt, now.toISOString());
    if (outcome.result === "truncated") incomplete.push({ jobId: target.jobId, runId, reason: outcome.detail ?? "the check could not finish" });
    const run = outcome.result === "confirmed" ? getBrowserRun(database, runId) : null;
    if (run?.status === "submitted") confirmed.push({ jobId: target.jobId, runId, confirmation: run.confirmationText ?? RECEIPT_CONFIRMATION_TEXT });
  }
  // Track 221: the state of this complete read (UIDNEXT as the mailbox opened, so mail that arrived during the read is read again next time).
  if (scanState && Number.isSafeInteger(openedUidNext) && openedUidNext >= 1) {
    try {
      scanState.write({ uidValidity: openedUidValidity, uidNext: openedUidNext, attemptsKey, scannedAt: now.toISOString() });
    } catch { /* a state that cannot be saved only means the next pass reads the whole window */ }
  }
  // Without a scanState the result is exactly the pre-Track 221 one (no `scan` field).
  return {
    pending, mailbox: "checked", ...(scanState ? { scan: plan.kind === "new-mail" ? "new-mail" as const : "full" as const } : {}), confirmed,
    ...(incomplete.length > 0 ? { incomplete } : {})
  };
}

/** Track 221: one mailbox's UIDVALIDITY and UIDNEXT at its last complete receipt check, and the attempts it checked. */
export type ReceiptScanStateValue = { uidValidity: string; uidNext: number; attemptsKey: string; scannedAt: string };
export type ReceiptScanStateStore = { read(): ReceiptScanStateValue | null; write(state: ReceiptScanStateValue): void };

/** sha256 (hex) of every attempt's fields, sorted; any change to the attempt set forces a complete check. */
export function receiptAttemptsKey(attempts: ReadonlyArray<ApplicationReceiptAttempt>): string {
  const lines = attempts.map((attempt) => JSON.stringify([
    attempt.jobId, attempt.runId, attempt.companyName, attempt.title, attempt.atsKind, attempt.sourceUrl,
    attempt.applicationUrl, attempt.companyCareersUrl, attempt.attemptedAt, Number(attempt.pending)
  ])).sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

/** INTERNSHIP_AGENT_RECEIPT_SCAN=full: every pass reads the whole receipt window again (the state is still saved). Default "incremental". */
export function receiptScanMode(env: Record<string, string | undefined> = process.env): "incremental" | "full" {
  return env.INTERNSHIP_AGENT_RECEIPT_SCAN?.trim().toLowerCase() === "full" ? "full" : "incremental";
}

/** Per mailbox: key = sha256(`${address.trim().toLowerCase()}\nINBOX`) hex, first 32 chars (no address stored). */
export function workspaceReceiptScanState(database: DatabaseSync, address: string): ReceiptScanStateStore {
  const mailboxKey = createHash("sha256").update(`${address.trim().toLowerCase()}\nINBOX`).digest("hex").slice(0, 32);
  return {
    read() {
      const state = readReceiptScanState(database, mailboxKey);
      return state ? { uidValidity: state.uidValidity, uidNext: state.uidNext, attemptsKey: state.attemptsKey, scannedAt: state.scannedAt } : null;
    },
    write(state) { saveReceiptScanState(database, { mailboxKey, ...state }); }
  };
}

export type ReceiptScanPlan = { kind: "skip"; lastCheckAt: string } | { kind: "new-mail"; afterUid: number } | { kind: "full" };

/**
 * Track 221: how much of the mailbox a pass's receipt check reads. "full" when the mode says so, when there is no saved
 * state, when UIDNEXT is unusable or went down, or when UIDVALIDITY or the attempt set changed. Otherwise every target
 * must be covered: its stored check is the "absent" result for the same attempt written by the complete check that saved
 * the state (same checked_at); any other target (a new attempt, a later single-run check, or a truncated, unavailable,
 * or ambiguous result) is "full". Covered targets with an unchanged UIDNEXT are "skip"; with a higher one, "new-mail"
 * reads from the stored UIDNEXT on.
 */
export function planReceiptScan(input: {
  previous: ReceiptScanStateValue | null; uidValidity: string; uidNext: number; attemptsKey: string;
  targets: ReadonlyArray<{ runId: string | null; attemptedAt: string }>;
  check: (runId: string) => { result: ReceiptResult; attemptedAt: string; checkedAt: string } | null;
  mode: "incremental" | "full";
}): ReceiptScanPlan {
  const { previous } = input;
  if (input.mode === "full" || !previous) return { kind: "full" };
  if (!Number.isSafeInteger(input.uidNext) || input.uidNext < 1) return { kind: "full" };
  if (input.uidValidity !== previous.uidValidity || input.attemptsKey !== previous.attemptsKey) return { kind: "full" };
  if (!Number.isSafeInteger(previous.uidNext) || previous.uidNext < 1 || input.uidNext < previous.uidNext) return { kind: "full" };
  const scannedAt = Date.parse(previous.scannedAt);
  if (!Number.isFinite(scannedAt)) return { kind: "full" };
  const covered = input.targets.every((target) => {
    if (!target.runId) return false;
    const check = input.check(target.runId);
    return check !== null && check.result === "absent" && Date.parse(check.attemptedAt) === Date.parse(target.attemptedAt)
      && Date.parse(check.checkedAt) === scannedAt;
  });
  if (!covered) return { kind: "full" };
  if (input.uidNext === previous.uidNext) return { kind: "skip", lastCheckAt: previous.scannedAt };
  return { kind: "new-mail", afterUid: previous.uidNext - 1 };
}
