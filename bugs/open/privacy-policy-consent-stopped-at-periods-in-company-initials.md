# Privacy policy consent stopped at periods in company initials

Found on the real workspace (blocker `b580bd52371`, job `<run id>`, `careers-berkley.icims.com`): iCIMS's email step held the host as `consent-unknown` on 2026-12-02 because the consent box's own label `"Yes, I agree to W. R. Berkley Corporation Candidate Data Privacy Policy"` was not classified as privacy-policy consent under `INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT=1`.

Root cause: `statementOf` in `packages/browser/src/ats/icims-account.ts` already reads the 72-character checkbox label verbatim (`wholeBlock: false, longBlock: null`), but `PRIVACY_POLICY` (and the other within-sentence spans `[^.]{0,N}` / `[^.?]{0,N}`) in `packages/domain/src/standing-consent.ts` stopped at the period in `"W."` before reaching `"Privacy Policy"`.

Fix (Track 138): replaced the `[^.]{0,N}` and `[^.?]{0,N}` spans in `packages/domain/src/standing-consent.ts` (`FACT_GROUPS`, `DATA_RETENTION`, `DATA_PROCESSING`, `PRIVACY_POLICY`, `TERMS`, `CERTIFY`, `FALSE_STATEMENTS`, `CONSEQUENCE`, `NOTICE_READ`, `TEMPORARY`, `EEO_STATEMENT`, `AUTHORIZATION`, `SCREENING_NOTICE`, `SIGNATURE_LABELS`, `PRIVACY_READ_QUESTION`) with an `inSentence` helper using `IN_SENTENCE_DOT` so non-sentence-ending periods (no trailing whitespace/closing punctuation, single-letter initials not preceded by `/`, and corporate/title abbreviations such as `Inc.`, `Corp.`, `Co.`, `Ltd.`, `LLC.`, `St.`) stay within the sentence while preserving character caps, cross-sentence refusal, and all marketing/newsletter/text-message/statement-of-fact vetoes.

Regressions (all fail when `packages/domain/src/standing-consent.ts` is reverted to `<run id>` and pass with the fix):
- `testing-harness/domain/standing-consent.test.ts` (`pnpm test:domain`): company initials and corporate abbreviations across consent, attestation, signature, and fact patterns, cross-sentence non-matches still refused, and marketing/fact vetoes preserved.
- `testing-harness/browser-worker/account-consent.integration.test.ts` (`pnpm test:browser-worker:local`): `Yes, I agree to W. R. Fixture Corporation Candidate Data Privacy Policy` accepted and logged under `DATA`, held as `consent-setting` without data consent, and held as `consent-unknown` (marketing) when bundled with marketing emails.
- `testing-harness/browser/account-consent-run.ts` with `policy-initials` in `testing-harness/browser/fixtures/icims-account.html` (`pnpm test:browser:account-consent`): real-Chromium tick/log under data consent (`careers-fixture27.icims.com`) and `consent-setting` hold without it (`careers-fixture28.icims.com`).

Manager's live steps (after merge, from the main checkout):
1. Clear the `careers-berkley.icims.com` host hold (`pnpm icims:account --profile real --site careers-berkley.icims.com --clear-hold`).
2. Requeue job `<run id>` via `pnpm pipeline:retry --profile real --job <run id> --verified-hold --revision <current> --recheck <merge-hash> --reason "Track 138: within-sentence period in company initials now matches PRIVACY_POLICY"` (`--dry-run` first).
3. Run one pipeline pass and confirm the email step logs `Accepted data consent: 'Yes, I agree to W. R. Berkley Corporation Candidate Data Privacy Policy' (iCIMS email step at careers-berkley.icims.com)` (expecting any site safeguard such as CAPTCHA to remain held if present); once live-confirmed, `git mv` this file to `bugs/resolved/`.

fixture: captured 2026-12-02 (consent text from local icims-account evidence for job <run id>; surrounding #gdpr_container HTML in the Chromium fixture is modelled)

## Refuted causes

- iCIMS's `statementOf` clipped or missed the checkbox label. Evidence: `packages/browser/src/ats/icims-account.ts` returns `own.slice(0, 600)` when `own.length >= 40`, and the hold evidence quoted the exact 72-character label `"Yes, I agree to W. R. Berkley Corporation Candidate Data Privacy Policy"`.
- The missing keyword was `"Candidate Data Privacy Policy"`. Evidence: `PRIVACY_POLICY` already matches `\bprivacy policy\b` within 80 characters of `agree`; replacing `"W. R."` with `"WR"` matched `PRIVACY_POLICY`, whereas `"W. R."` failed because `[^.]{0,80}` broke at `"."`.
