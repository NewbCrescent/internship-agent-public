import type { DatabaseSync } from "node:sqlite";

import {
  closeProfileDatabase, getBrowserRun, getProfileDatabase, listApplicationReceiptAttempts, promoteConfirmedReceiptRuns,
  recordApplicationReceipt, RECEIPT_CONFIRMATION_TEXT, type ApplicationReceiptAttempt, type ReceiptResult
} from "@internship-agent/db";
import type { WorkspaceProfile } from "@internship-agent/domain";

import { refreshApplicationHolds } from "./application-holds";
import type { MailSession, MailSessionFactory } from "./mail-watch";
import {
  ASSESSMENT_DOMAINS, ATS_DOMAINS, atsTenant, companyKey, IGNORED_DOMAINS, mailItemKey, registrableLabel, SCHEDULING_DOMAINS,
  senderDomain, verificationSubject, type MailHeader
} from "./mail-outcomes";

/** Track 189: "thank you for your application" counts only when a period or exclamation mark follows on the same line (spaces allowed), as in Workday's "Thank You for Your Application!". */
const STRICT_RECEIPT = /\b(?:(?:we (?:have )?)?received your (?:job )?application|your (?:job )?application (?:has been|was) received|application (?:received|successfully submitted)|thank you for (?:submitting your application|applying for (?:the|our))|your application (?:has been |was )?(?:successfully submitted|submitted successfully)|thank(?:s| you)(?: so much)? for applying (?:to|with|for)|thank(?:s| you) for (?:your interest and )?your application (?:to|for|with)|thank(?:s| you)(?: so much)? for your application(?=[^\S\r\n]*[.!])|your application is in(?=[,.!]))\b/i;
const NON_RECEIPT = /\b(?:verify (?:your )?(?:account|e-?mail)|verification code|activate your account|confirm your email|reset your password|application (?:is |was |has been )?(?:not (?:yet )?(?:received|submitted)|incomplete|unsubmitted)|(?:not|never|no|haven[’']t|hasn[’']t) (?:yet )?(?:received your (?:job )?application|application received|submitted)|(?:once|if|after) we (?:have )?received your (?:job )?application|finish (?:your|the) application|complete your application)\b/i;
/** Track 183: subjects of Oracle's identity-code and unfinished-application mail (and their like) are never receipts, and their bodies are never read for one. */
const NON_RECEIPT_SUBJECT = /\b(?:confirm your identity|continue (?:to apply|your (?:job )?application))\b/i;
const PROVIDERS: Readonly<Record<string, readonly string[]>> = {
  greenhouse: ["greenhouse.io", "greenhouse-mail.io"], lever: ["lever.co"], ashby: ["ashbyhq.com"],
  workday: ["myworkday.com", "workday.com", "myworkdayjobs.com"], oracle: ["oraclecloud.com"],
  smartrecruiters: ["smartrecruiters.com"], jobvite: ["jobvite.com"], icims: ["icims.com"],
  dover: ["dover.com"], rippling: ["rippling.com"], workable: ["workable.com", "workablemail.com"]
};
const BODY_BYTES = 65_536;
const MAX_UIDS = 300;
const MAX_BODIES = 100;
const MAX_DAYS = 14;
const MAX_CHECK_MS = 45_000;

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
 */
function workdayTenantSender(domain: string, attempt: ApplicationReceiptAttempt): boolean {
  if (domain === "" || ATS_DOMAINS.some((known) => domainMatches(domain, known))) return false;
  const brand = registrableLabel(domain).replace(/[^a-z0-9]/g, "");
  return brand.length >= 4 && [attempt.sourceUrl, attempt.applicationUrl].some((url) => {
    // atsTenant reads tenants on other ATS hosts too, and none on myworkdaysite.com (its tenant is in the path).
    if (!url || !domainMatches(URL.parse(url)?.hostname.toLowerCase() ?? "", "myworkdayjobs.com")) return false;
    const tenant = atsTenant(url);
    return tenant !== null && tenant.length >= 4 && tenant === brand;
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
 */
const COMPANY_ONLY_SCORE = 0.5;

function postingMatch(text: string, attempt: ApplicationReceiptAttempt): number {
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
  return title.length >= 5 && hasPhrase(text, title) ? 1 : COMPANY_ONLY_SCORE;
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
  }).map((attempt) => ({ attempt, score: postingMatch(text, attempt) })).filter(({ score }) => score > 0);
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

type ReceiptOutcome = { result: ReceiptResult; proof: string | null };

/**
 * Scans one mailbox session for the receipts of these targets (pending attempts with a run): headers of the newest
 * MAX_UIDS messages since the earliest attempt (and the window), then bounded bodies only for messages a target's
 * trusted sender sent after its attempt, at most MAX_BODIES in all, read newest first with headers addressed to a
 * target (receiptHeaderAddressed) before the rest (Track 183). Throws on any mailbox error.
 */
async function scanForReceipts(
  session: MailSession,
  targets: ReadonlyArray<ApplicationReceiptAttempt>,
  attempts: ReadonlyArray<ApplicationReceiptAttempt>,
  earliest: number,
  deadline: number
): Promise<Map<string, ReceiptOutcome>> {
  const outcomes = new Map<string, ReceiptOutcome>();
  for (const target of targets) {
    outcomes.set(target.runId ?? "", { result: Date.parse(target.attemptedAt) < earliest ? "truncated" : "absent", proof: null });
  }
  const outcomeOf = (target: ApplicationReceiptAttempt): ReceiptOutcome => outcomes.get(target.runId ?? "") as ReceiptOutcome;
  const unconfirmed = () => targets.filter((target) => outcomeOf(target).result !== "confirmed");
  const truncateAll = () => { for (const target of unconfirmed()) outcomeOf(target).result = "truncated"; };
  if (targets.length === 0) return outcomes;
  const first = Math.min(...targets.map((target) => Date.parse(target.attemptedAt)));
  const uids = await within(session.uidsAfter(0, { since: new Date(Math.max(earliest, first)) }), deadline);
  if (uids.length > MAX_UIDS) truncateAll();
  const selected = uids.slice(-MAX_UIDS);
  // Track 183: every header first, then bodies newest first, headers addressed to a target first (receiptHeaderAddressed),
  // still at most MAX_BODIES, so other companies' mail on a shared ATS sender cannot use up the budget before a target's receipt.
  const candidates: Array<{ header: MailHeader; relevant: ApplicationReceiptAttempt[]; addressed: boolean }> = [];
  for (let offset = 0; offset < selected.length; offset += 50) {
    const batch = selected.slice(offset, offset + 50);
    const headers = await within(session.headers(batch), deadline);
    if (headers.length !== batch.length) truncateAll();
    for (const header of headers) {
      const relevant = targets.filter((target) => receiptHeaderRelevant(header, [target]));
      if (relevant.length > 0) candidates.push({ header, relevant, addressed: relevant.some((target) => receiptHeaderAddressed(header, target)) });
    }
  }
  const newestFirst = (a: { header: MailHeader }, b: { header: MailHeader }) => b.header.uid - a.header.uid;
  const ordered = [...candidates.filter(({ addressed }) => addressed).sort(newestFirst), ...candidates.filter(({ addressed }) => !addressed).sort(newestFirst)];
  let bodies = 0;
  for (const candidate of ordered) {
    const relevant = candidate.relevant.filter((target) => outcomeOf(target).result !== "confirmed");
    if (relevant.length === 0) continue;
    if (bodies >= MAX_BODIES) { truncateAll(); break; }
    bodies += 1;
    const { header } = candidate;
    const { body, truncated } = session.bodyForReceipt
      ? await within(session.bodyForReceipt(header.uid, BODY_BYTES), deadline)
      : { body: await within(session.bodyText(header.uid, BODY_BYTES), deadline), truncated: false };
    if (truncated) for (const target of relevant) outcomeOf(target).result = "truncated";
    const matches = evaluateSubmissionReceipt({ header, body, truncated, uidValidity: session.uidValidity, attempts });
    for (const target of relevant) {
      const outcome = outcomeOf(target);
      const match = matches.find(({ attempt }) => attempt.runId === target.runId);
      if (match?.result === "confirmed") { outcome.result = "confirmed"; outcome.proof = match.proofRef; }
      else if (match?.result === "ambiguous" && outcome.result !== "truncated") outcome.result = "ambiguous";
      else if (match?.result === "truncated") outcome.result = "truncated";
    }
    if (unconfirmed().length === 0) break;
  }
  return outcomes;
}

export async function catchUpSubmissionReceipt(input: {
  runId: string; store: ReceiptStore; connect: MailSessionFactory | null; now?: Date;
}): Promise<ReceiptResult | null> {
  const attempts = input.store.attempts();
  const target = attempts.find((attempt) => attempt.pending && attempt.runId === input.runId);
  if (!target) return null;
  const now = input.now ?? new Date();
  const deadline = Date.now() + MAX_CHECK_MS;
  const earliest = now.getTime() - MAX_DAYS * 86_400_000;
  let result: ReceiptResult;
  let proof: string | null = null;
  let session: MailSession | undefined;
  try {
    if (!input.connect) throw new Error("receipt mailbox unavailable");
    session = await openSession(input.connect, deadline);
    const outcome = (await scanForReceipts(session, [target], attempts, earliest, deadline)).get(input.runId) as ReceiptOutcome;
    result = outcome.result;
    proof = outcome.proof;
  } catch {
    result = "unavailable";
    proof = null;
  } finally {
    if (session) void session.close().catch(() => undefined);
  }
  input.store.record(target, result, proof, now.toISOString());
  return result;
}

export type PendingReceiptCheck = {
  /** Open possible-submission holds attempted within the receipt window (14 days). */
  pending: number;
  /** "none-pending": nothing to check; "not-set-up": no mailbox; "unavailable": it could not be read (nothing recorded). */
  mailbox: "checked" | "none-pending" | "not-set-up" | "unavailable";
  /** Applications this call marked submitted on a trusted receipt (backfilled ones first). */
  confirmed: Array<{ jobId: string; runId: string; confirmation: string }>;
};

/**
 * Track 85: the receipt check every pipeline pass runs. It first marks submitted the runs whose trusted receipt was
 * recorded earlier (`promoteConfirmedReceiptRuns`), then checks every open possible-submission hold attempted within
 * the last 14 days in one mailbox session. It is read-only on the mailbox (headers, then bounded bodies only for
 * messages from a trusted sender after the attempt, newest first with headers addressed to a pending attempt first
 * (Track 183), with the single-run check's bounds), never retries a run, and
 * marks nothing submitted without a trusted receipt. Nothing is recorded when the mailbox is not set up or unreadable.
 */
export async function checkPendingSubmissionReceipts(input: {
  database: DatabaseSync; dataDir: string; connect: MailSessionFactory | null; now?: Date;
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
  let session: MailSession | undefined;
  let outcomes: Map<string, ReceiptOutcome>;
  try {
    session = await openSession(input.connect, deadline);
    outcomes = await scanForReceipts(session, targets, attempts, earliest, deadline);
  } catch {
    return { pending, mailbox: "unavailable", confirmed };
  } finally {
    if (session) void session.close().catch(() => undefined);
  }
  for (const target of targets) {
    const runId = target.runId as string;
    const outcome = outcomes.get(runId);
    if (!outcome) continue;
    recordApplicationReceipt(database, target, outcome.result, outcome.proof, target.attemptedAt, now.toISOString());
    const run = outcome.result === "confirmed" ? getBrowserRun(database, runId) : null;
    if (run?.status === "submitted") confirmed.push({ jobId: target.jobId, runId, confirmation: run.confirmationText ?? RECEIPT_CONFIRMATION_TEXT });
  }
  return { pending, mailbox: "checked", confirmed };
}
