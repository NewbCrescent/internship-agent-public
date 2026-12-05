# Workday receipts from the employer's own domain named like its tenant were never trusted

Found 2026-12-04 while clearing the pipeline board's "a submit may have gone through" blocker.
A policy submit on a Workday site (`<tenant>.wd5.myworkdayjobs.com`, atsKind `workday`) was followed by a "We have received your application!" email from `recruiting@jobalerts.talentacquisition.<tenant>.com`, yet `pnpm mail:scan --receipt <run>` printed "Receipt check: absent." and the run stayed held as a possible submission.

Cause: `employerSender` (`packages/agent/src/submission-receipts.ts`) trusts a sender only on the company careers host, or on a non-ATS source or application host whose brand equals the company key; the company key ("qts") differs from the tenant ("qtsdatacenters"), and the Workday posting host is an ATS domain, so it is excluded.
`providerSender` trusts only Workday's own mail domains (`myworkday.com`, `workday.com`, `myworkdayjobs.com`).
So an employer that sends its Workday receipts from its own domain, named like its Workday tenant, was never trusted, and `receiptHeaderRelevant` dropped the message before its body was read.

Fix (Track 163): `workdayTenantSender` also treats the sender as the employer when its registrable label (`registrableLabel`, hyphens dropped) equals the `atsTenant` of the attempt's source or application URL on a `myworkdayjobs.com` host, both at least 4 characters, and the sender is not an ATS domain.
It flows through `employerSender`, so `receiptHeaderRelevant` and `evaluateSubmissionReceipt`'s plausible filter use it; `STRICT_RECEIPT`, `NON_RECEIPT`, `postingMatch`, and the one-best-attempt rule are unchanged.
A label that only contains the tenant, or that the tenant contains, and the tenant as a subdomain of another domain do not count.
Details: `docs/technical/06-job-posting-model/435-receipt-confirmed-submissions.md`.

Regressions: the Track 163 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`); the confirming case fails on the old code, and the pre-attempt, lookalike, short-tenant, and non-Workday-host cases guard the widening.

fixture: modelled (the sender and subject shape seen in the candidate's inbox on 2026-12-04; fictional company "FDC" at tenant "fixturedatacenters")
Live confirmation (2026-12-05): after the Track 163 merge, the real receipt check for the QTS Workday run (<run id>) read "confirmed"; before the fix the same check read "absent".

Not resolved until a live `pnpm mail:scan --profile real --receipt <run>` confirms the real receipt.
Not covered: Workday sites on `myworkdaysite.com`, whose tenant is in the path and for which `atsTenant` returns null.

## Refuted causes

- The receipt wording was not recognised. Evidence: "We have received your application!" matches `STRICT_RECEIPT` and none of `NON_RECEIPT`; the new fixture with that wording confirms only once the sender is trusted, and the same fixture fails on the old code at the sender check (revert proof, Track 163).
- The mail arrived before the attempt time. Evidence: the manager's inbox check found the receipt after the attempt; the old code's absent result reproduces with a post-attempt fixture.
