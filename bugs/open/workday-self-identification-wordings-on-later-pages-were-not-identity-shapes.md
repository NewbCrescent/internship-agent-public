# Workday self-identification wordings on later pages were not identity shapes

Found 2026-11-28 (Track 93's live pass continued answered Workday runs, and each paused again on a later page).
Run ids are the held runs' first eight characters; no saved value, and no per-run outcome that would imply one, is recorded here.

Causes:
1. Toro <run id>'s "Which most closely describes your gender?" matched no identity shape, and its options ("I identify as female", "I identify as male", "I identify as non-binary") matched none of the gender tiers.
2. Toro <run id>'s "Please check if you are Hispanic or Latino." said "check", while the shape said only "please indicate if/whether you are …".
3. T-Mobile <run id>'s and <run id>'s veteran question ("In addition to our obligations under Section 4212, our company values all forms of military service. Please take the time to self-identify your Veterans status with the following questions. Do you currently or have you ever served in the U.S. Military?") matched no identity shape.

Fix (Track 95): `packages/browser/src/ats/self-identification.ts` adds the anchored shapes "which most closely/best/most accurately describes your <category>", "please check if/whether you are <member>", and T-Mobile's question word for word; the gender tiers take Workday's "I identify as …" sentences; and a question about serving now or ever is not settled by a saved "not a veteran" (service in the reserves or national guard, or serving now, is not saved), while a saved veteran answer takes its one Yes option.
Regressions: "Workday later-page self-identification wordings (Track 95, fictional answers)" in `testing-harness/browser-worker/self-identification.test.ts` (with negative probes), the Voluntary Disclosures start and continue test in `testing-harness/browser-worker/run-lifecycle.integration.test.ts`, and the stop re-check test in `testing-harness/agent/question-aliases.integration.test.ts`.

Not fixed here:
- Toro <run id>'s "Please indicate your race/ethnicity." was already an identity shape; no rule changed for it.
- T-Mobile's other held questions (Deutsche Telekom or Softbank employment, a spouse's military service, contractor work for T-Mobile) are candidate facts, not self-identification.

fixture: modelled (labels and option lists from the held runs' pauses of 2026-11-28; no DOM was captured)

Resolved once a live run settles these Workday wordings from saved answers.

## Refuted causes
- Toro's race/ethnicity question is not an identity shape. Evidence: isIdentityQuestion on the recorded label of <run id> is true at <run id>.
