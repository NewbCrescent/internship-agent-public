# Receipts from the company's own domain were never trusted on ATS-hosted postings without a careers URL

Found 2026-12-07: the Lazard Oracle run <run id> (job <run id>, "2027 AI Engineer Summer Internship" at `<tenant>.fa.ocs.oraclecloud.com/…/sites/LazardStudentCareers/job/6606`) was auto-submitted at 2026-12-07T15:04:30Z, and the page afterwards showed "Status Application Received … Applied on 12/07/2026", so it was held as a possible submission.
The employer's receipt arrived at 2026-12-07T15:05:06Z from `onehr@notifications.lazard.com` (sender name "Lazard Careers"), subject "Lazard Application Confirmation - 2027 AI Engineer Summer Internship", body "Hi <first name>, Thank you for your interest in Lazard! We received your application and will be in touch on next steps. …" (about 6 KB), yet `pnpm mail:scan --profile real --receipt <run id>` read "absent".

Cause: `employerSender` (`packages/agent/src/submission-receipts.ts`) trusted the employer's own domain only through the job's `company_careers_url`, or through a source or application host that is not an ATS host; the job's careers URL is null and both its URLs are on `oraclecloud.com`, an ATS host.
`workdayTenantSender` (Track 163) reads only Workday tenants, `oracleTenantSender` (Track 183) only Oracle's `<tenant>.fa.sender@…oraclecloud.com`, and `providerSender` only the ATS's own mail domains.
So `receiptHeaderRelevant` dropped the message before its body was read.

Fix (Track 198): `companyDomainSender` also treats the sender as the employer, on any ATS, when its registrable label (`registrableLabel`, hyphens kept) equals the company key with its spaces removed (`companyKey`, at least 4 characters): `lazard.com` and its subdomains for "Lazard".
An ATS, assessment, scheduling, job-board, or free-mail domain never counts, nor a label that only contains the key or that the key contains (`notlazard.com`, `lazardx.com`, `laz.com`), a hyphenated lookalike (`lazard-careers.com`, `la-zard.com`), or the key as a label of another domain (`lazard.com.evil.io`, `lazard.evil.com`).
It flows through `employerSender`, so `receiptHeaderRelevant`, the body-budget priority of `receiptHeaderAddressed`, and the plausible filter of `evaluateSubmissionReceipt` use it; `STRICT_RECEIPT`, `NON_RECEIPT`, `NON_RECEIPT_SUBJECT`, `postingMatch`, and the one-best-attempt rule are unchanged.
Boundary: the company key is normalised only as `companyKey` already does it (a leading "the" and trailing legal or generic suffixes such as Inc, LLC, Corp, Group, Holdings, and Labs dropped, "&" read as "and", other punctuation as a space); an employer whose domain is an abbreviation, a shortened, hyphenated, or extended form of its name, or another brand (for example a fictional "Fixture Brightwell Partners" at `fbp.com` or `fixture-brightwell.com`) is still not trusted this way, a company named like a free-mail, ATS, or job-board service is never trusted on that service's domain, and `registrableLabel` is naive about public suffixes (a two-letter country code after co, com, ac, org, or net).
As for every employer sender since Track 100, a receipt from the company's domain that names neither the title nor the requisition confirms only when exactly one attempt at that company came before it; with two attempts there it stays ambiguous, and a title or requisition match decides.
Details: `docs/technical/06-job-posting-model/435-receipt-confirmed-submissions.md`.

Regressions: the Track 198 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`); the confirming cases (the employer-domain receipt, its bare domain, legal suffixes, a multi-word name, the title deciding between two attempts, and the body-budget priority) fail on the old code (revert proof), and the lookalike, contained-label, hyphenated, subdomain, ATS, free-mail, job-board, assessment, short-key, pre-attempt, interest-only, complete-your-application, and identity-code cases guard the widening.

Harness impact: new reusable scenarios in an existing suite (a receipt from the company's own domain on an ATS-hosted posting with no careers URL, and its strictness neighbours); no new command, so `testing-harness/manifest.mjs` is unchanged.
Not automatable: the real Gmail mailbox (the rest of the real body, its MIME parts and size).

Confirmed live 2026-12-07 (merge <run id>; real DB, read-only): the receipt check for run <run id> recorded "confirmed" at 15:56:44Z (attempt time 15:04:30Z), the run's possible-submission hold became inactive at 15:56:44Z, and job <run id> moved from APPLYING to SUBMITTED at 15:56:46Z, confirmed by the employer's application receipt email.

fixture: modelled (shape from a real receipt, 2026-12-07)

Not resolved until a live check confirms the real receipt: `pnpm mail:scan --profile real --receipt <run id>` reads "confirmed", or the next pipeline pass's `Receipts:` line marks Lazard submitted.
Not verified (no mailbox access for workers): the rest of the real body beyond the text the manager read (a `NON_RECEIPT` phrase such as "complete your application" elsewhere in it would still reject it).
Other open possible submissions (real profile, read-only, 2026-12-07), none of whose receipts is known to exist: Holiday World (Dover runs <run id> and <run id>, key "holidayworld") could be confirmed this way only by a sender on `holidayworld.com` or its subdomains, and only by one naming its title, since two attempts there share the company; Digital Control (Workable run <run id>, key "digitalcontrol") only by `digitalcontrol.com`, never `digital-control.com`; Pacific Defense (Workable run <run id>, key "pacificdefense") only by `pacificdefense.com`; each of those three read `truncated` at the pass check of 2026-12-07T15:16:58Z, which this fix does not change.

## Refuted causes

- The mail arrived before the attempt time. Evidence: the attempt time is the run's submission_approved_at 2026-12-07T15:04:30.575Z (real profile, read-only), 35 s before the receipt's 15:05:06Z.
- The receipt wording was not recognised. Evidence: "We received your application" matches `STRICT_RECEIPT`'s "(we (have) )received your (job) application" and the text the manager read holds no `NON_RECEIPT` phrase; the Track 198 fixture with that wording fails on the old code only at the sender check (`receiptHeaderRelevant`), revert proof.
- The run was not held as a possible submission, so the check skipped it. Evidence: the real profile's hold for run <run id> is active with reason possible-submission, and its receipt check recorded "absent" (2026-12-07T15:27:08Z), not "No pending submission hold for that run.".
- The match was ambiguous with the job's earlier runs. Evidence: runs <run id> and <run id> are cancelled with no submission approval and no hold, so `listApplicationReceiptAttempts` leaves them out, and an ambiguous match records "ambiguous", not "absent".
- The body was too large and read as truncated. Evidence: the message is about 6 KB, under the 64 KiB `BODY_BYTES`, and the check recorded "absent", not "truncated".
- Track 183's Oracle tenant sender should have tied it to the attempt. Evidence: the sender is on `lazard.com`, not `<tenant>.fa.sender@…oraclecloud.com`, and `oracleTenantSender` requires an `oraclecloud.com` sender.
