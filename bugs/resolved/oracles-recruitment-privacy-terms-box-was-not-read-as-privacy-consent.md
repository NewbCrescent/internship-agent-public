# Oracle's recruitment privacy terms box was not read as privacy consent

Cantor Fitzgerald's 2027 Technology Infrastructure & Automation Internship (job <run id>, Oracle Cloud HCM) stopped on 2026-11-26 at 03:25 UTC with: asks you to accept "I agree with the recruitment privacy terms" before applying, and your standing data-consent setting does not cover it.
A read-only load of the tenant's standard email step on 2026-12-01 (nothing typed or clicked) shows the required `#legal-disclaimer-checkbox` labelled "I agree with the recruitment privacy terms"; its hidden terms dialog is headed "Recruitment Privacy Terms" and lists the employer's applicant privacy notices (a US privacy notice to employees and applicants, a UK recruitment privacy notice, and an affiliate's privacy statement).
The box is required to proceed, so it is privacy-policy consent as a condition of applying, which `INTERNSHIP_AGENT_ACCEPT_DATA_CONSENT=1` covers.

Cause: the standing whitelist (`packages/domain/src/standing-consent.ts`) knew "privacy policy", "privacy notice", and "privacy statement" but not "privacy terms", so `classifyStandingStatement` gave the statement no group.

Fix (Track 120): `PRIVACY_POLICY` and `PRIVACY_NOUN` also read "privacy terms" (with a consent verb such as agree, consent, or accept); the marketing and fact vetoes are unchanged.

Regressions: `pnpm test:domain` (the statement accepted only under the data-consent setting; a privacy-terms box with a job-alert opt-in is marketing; "I acknowledge the privacy terms" joins no group) and `pnpm test:browser-worker:oracle` (Track 120: the box accepted and logged under the setting, declined without it); each acceptance check fails on the old code.

fixture: captured 2026-12-01 (the label and dialog text from a read-only load of the tenant's email step)

## Refuted causes

- The box was not read, or its label was clipped. Evidence: the stop quotes the full label, and the 2026-12-01 load shows `#legal-disclaimer-checkbox` labelled "I agree with the recruitment privacy terms".
