# iCIMS applicant notice acceptance boxes were held as unknown consent

Found (Track 228, 2026-12-12): job <run id> (Post Holdings, michaelfoodshrjobs-postholdings.icims.com), event 2026-12-12T09:37:43Z, evidence `applications/4c30afa0-3646-4ea3-bd68-84c39fb1d145/submit-evidence/2026-12-12T09-37-42-900Z-icims-account`: held as `consent-unknown` on "Post Holdings Applicant Notice Please indicate your acceptance below: I accept".
The job holds as a job-level `account-stop` (hold revision 3); the only other Post Holdings job (<run id>) is still analyzing and is ruled out by the target.

Status of the other wordings once held on "…which is not a data-processing consent the agent may accept" (read-only query of the real profile's database, 2026-12-12):
- Already accepted by a later run, each then stopped on iCIMS's hCaptcha: W.R. Berkley <run id> (2026-12-03T14:35Z), Rivian <run id> and Viasat <run id> (2026-11-25T12:12-13Z; ViaSat <run id> closed as its duplicate), Mariner <run id> and GDMS <run id> (Track 117, 2026-12-01T22:38-39Z), TRC <run id> (Track 133, 2026-12-03T05:09Z), Lifeway <run id> (Track 119, 2026-12-07T00:35Z), and Publicis <run id> and <run id> (Track 133).
- Closed: Bissell <run id> (posting closed 2026-12-03) and Keysight <run id> (duplicate of <run id>).
- Correctly held as the candidate's choice: Keysight <run id> and <run id> now hold as a bundled marketing opt-in (Track 133).
- Out of scope: Aireon <run id> and Iridium <run id> are residency boxes, fixed by Track 213 and waiting on its live steps (`bugs/open/icims-residency-boxes-on-the-email-step-were-held-as-unknown-consent.md`).

Cause:
- The 2026-12-12T09:37Z run trace holds `inspectIcimsIn`'s own result: one box with statement "Post Holdings Applicant Notice Please indicate your acceptance below: I accept", label "I accept", `wholeBlock: true`, required, and described by iCIMS's screen-reader sentence "You must indicate that you have read the privacy notice and consent to the processing of your personal data before you can continue." with the whole notice text as its block text.
- Track 117's `noticeAgreementDecision` reads a bare "I accept" at the end of a whole block as agreement to that block's notice only when the notice names a privacy, data-protection, or GDPR noun, personal data, or site terms; "Applicant Notice" is none of these.
- Track 119's `describedAgreementDecision` requires the visible block to be the label alone, but here it is the whole notice text.
- Both rules said "none", so the account step held the host as `consent-unknown`.

Fix:
- `packages/domain/src/standing-consent.ts`: `applicantNoticeDecision` reads a bare agreement box whose whole block is only an employer's applicant or candidate notice title (optionally after "Please review the" and before iCIMS's "Please indicate your acceptance below:" prompt) as an applicant-notice acknowledgment under the attestation setting; with iCIMS's consent-to-processing description it also gives data-processing consent and needs both settings.
- `packages/agent/src/icims-account-service.ts`: the email step tries the rule only when Tracks 117 and 119 say "none", and the timeline line quotes the whole block and, when present, iCIMS's description.

Regressions (each fails on the old code):
- `testing-harness/domain/applicant-notice-track228.test.ts` (`pnpm test:domain`): the rule, its settings, and its negative controls.
- `testing-harness/browser-worker/account-consent.integration.test.ts` (`pnpm test:browser-worker:local`): the box through automatic runs under both settings, each setting alone, and with no description, plus heading-only, marketing, fact, and other-description controls.
- `testing-harness/browser/account-consent-run.ts` with the `applicant-notice` mode of `testing-harness/browser/fixtures/icims-account.html` (`pnpm test:browser:account-consent`, real Chromium).

fixture: captured 2026-12-12 (read-only GET of the host's /jobs/39071/login?in_iframe=1 and the 2026-12-12T09:37Z run trace's inspection result; names and link fictionalized in fixtures)

Live steps for the manager after the merge (dry runs first; `<hash>` is the merge commit):
1. `pnpm icims:account --profile real --site michaelfoodshrjobs-postholdings.icims.com --clear-hold`.
2. `pnpm pipeline:retry --profile real --job <run id> --verified-hold --revision 3 --recheck <hash> --reason "Track 228: iCIMS applicant-notice box accepted under both standing settings" --dry-run` (re-read the hold revision first), then without `--dry-run`.
3. One timed real-profile pass. Expected: "Accepted data consent and attestation: 'Post Holdings Applicant Notice Please indicate your acceptance below: I accept' (…)", then most likely iCIMS's invisible hCaptcha (a site safeguard for the CAPTCHAs tab, never automated).

Not resolved until a live pass ticks the box at michaelfoodshrjobs-postholdings.icims.com.

## Refuted causes

- Track 119's described rule should already accept the box. Evidence: the 2026-12-12T09:37Z trace's inspectIcimsIn result has blockText equal to the whole notice text, not the label "I accept", so describedAgreementDecision's label-only check refuses it.
- The statement was clipped or read from the wrong block. Evidence: the same inspection result has wholeBlock true and the full 78-character statement, and the captured markup holds exactly that text in #gdpr_container.
- The other listed wordings (W.R. Berkley, Rivian, Viasat, Mariner, GDMS, TRC, Lifeway, Publicis) still hold on this blocker. Evidence: application_events show later "Accepted data consent" or "Accepted attestation" lines for <run id> (2026-12-03T14:35Z), <run id> and <run id> (2026-11-25T12:12-13Z), <run id> and <run id> (2026-12-01T22:38-39Z), <run id> (2026-12-03T05:09Z) and <run id> (2026-12-07T00:35Z), each followed by a CAPTCHA hold; Bissell's posting closed on 2026-12-03 and Keysight now holds as a bundled marketing opt-in.
