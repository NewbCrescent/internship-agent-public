# Receipts naming only the company or saying "thanks for applying to" were never matched

Found 2026-11-28 while checking why the receipt check confirmed none of the held possible submissions.
Run in memory on 23 real employer receipts for applications already confirmed another way, the matcher confirmed 3, matched none for 19, and read 1 as truncated.
Causes: receipt wordings it did not know ("Thank you for applying to <Company>", "Thanks for applying to <Company>.", "Thank you for your application to <Company>!", "Thank you for your interest and your application to <Company>!", "Your application is in, and our team will be taking a closer look."), receipts that name the company but not the role scored 0 in `postingMatch`, and Workable had no trusted sender.

Fix (Track 100): `STRICT_RECEIPT` (`packages/agent/src/submission-receipts.ts`) also reads "thanks (or thank you, thank you so much) for applying to, with, or for", "thanks (or thank you) for (your interest and) your application to, for, or with", and "your application is in" followed by a comma, period, or exclamation mark, so "your application is in progress" stays no receipt.
`postingMatch` scores a plausible attempt that names neither the requisition nor the title `COMPANY_ONLY_SCORE` (0.5), so a receipt that names only the company confirms only when exactly one attempt at that company came before it; two attempts there stay ambiguous, and a title or requisition match still wins.
`PROVIDERS` adds Workable (`workable.com`, `workablemail.com`).
Details: `docs/technical/06-job-posting-model/435-receipt-confirmed-submissions.md`.

Regressions: the Track 100 cases in `pnpm test:agent:mail:local` (`testing-harness/agent/mail-watch.integration.test.ts`); the confirming cases fail on the old code, and the ambiguous and absent cases guard the widening.

fixture: captured 2026-11-28 (receipt wording shapes from real employer mail; company, names, and roles replaced)

Still open: one real receipt was longer than the 64 KiB body bound (`BODY_BYTES`) and reads as truncated, so it can never confirm; the bound is unchanged.
Workable's receipt sender domain (`workablemail.com`) is an assumption, not yet seen in real mail.
