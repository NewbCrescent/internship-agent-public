# iCIMS residency boxes on the email step were held as unknown consent

Found (Track 213, 2026-12-11): board blockers b7d44c02dff (Iridium, careers-iridium.icims.com, job <run id>, event <run id>, 2026-12-09) and b2b7ead52eb (Aireon, careers-aireon.icims.com, job <run id>, event <run id>, 2026-12-10).
iCIMS's email step held both hosts as `consent-unknown`, quoting the residency box's own label ("If you are a resident of <state> or the United Kingdom, please click here for important privacy policy information." and "If you are a <state> resident, please check this box").
The board withheld both labels because a word of each label matches a saved profile value; that matcher is right and is unchanged.
No browser run exists for either job; both are job-level `account-stop` holds.

Cause:
- The held box is iCIMS's residency toggle `#eu_resident`, not a consent (markup captured 2026-12-11 by read-only GETs of both hosts' email steps and iCIMS's gdpr.new.js).
- iCIMS marks it `aria-required="true"`, but its script leaves Next enabled while it is unchecked; checking it shows the hidden `#gdpr_container` (a notice at collection under a state consumer-privacy law, CCPA, and a bare "I accept" `#accept_gdpr`), and unchecking it hides that block again.
- `inspectIcimsIn` (packages/browser/src/ats/icims-account.ts) read `#eu_resident` as a required consent box whose statement is its own label; no whitelist group matched, so `boxPlan` refused it and `ensureIcimsAccount` held the host as `consent-unknown`.
- The box asks a statement of fact (residency) that the saved profile address answers, so it is neither a consent nor a candidate-only question.
- Second gap: once the box is checked, the revealed "I accept" is read with its whole block; Iridium's notice names a "Data Protection Notice" (already a privacy noun), but Aireon's CCPA-only notice named no privacy noun the rules knew ("Consumer Privacy Act"), so it would have held as `consent-unknown` again.

Fix:
- `packages/browser/src/ats/icims-residency.ts` (new): `icimsResidencyAnswer` reads the regions the box names (its label, else its accessible description) and answers "check" when the saved U.S. address is in one of them, "leave" when it is in none, and null when the saved address does not settle it (no U.S. country, a named U.S. state but no saved state, or a region the rule does not know).
- `packages/browser/src/ats/icims-account.ts`: the email step carries `#eu_resident` as a residency box, answers it with the caller's decision before anything else (checked or unchecked), reads the step again, and decides the revealed consent block with the usual rules; an undecided box returns `residency-unknown` before anything is typed.
- `packages/agent/src/icims-account-service.ts`: the decision comes from the saved address, each answer is logged ("Answered iCIMS's residency box … from your saved address: checked | left unchecked"), and `residency-unknown` holds the host as a `profile` gap ("your saved address does not answer it; add your address and country on the profile page").
- `packages/agent/src/browser-orchestrator.ts` and `packages/agent/src/icims-application-run.ts`: pass the saved address region and country to the account step.
- `packages/domain/src/standing-consent.ts`: a state consumer-privacy law's notice (CCPA, CPRA, "Consumer Privacy Act", "Privacy Rights Act") counts as a privacy notice, so its bare "I accept" is privacy-policy consent under the data-consent setting.
- `packages/agent/src/pipeline-scoreboard.ts`: the profile-gap hold is "needs the candidate", not a fix.

Regressions (each fails on the old code):
- `testing-harness/browser-worker/icims-residency-track213.test.ts` (`pnpm test:browser-worker:fast`): the residency rule.
- `testing-harness/domain/ccpa-notice-track213.test.ts` (`pnpm test:domain`): the CCPA notice's bare "I accept".
- `testing-harness/browser-worker/account-consent.integration.test.ts` (`pnpm test:browser-worker:local`): resident, non-resident, and unsettled address through an automatic run.
- `testing-harness/browser/account-consent-run.ts` with the `residency` and `residency-two` modes of `testing-harness/browser/fixtures/icims-account.html` (`pnpm test:browser:account-consent`, real Chromium).
- `testing-harness/agent/pipeline-scoreboard.integration.test.ts` (`pnpm test:agent:scoreboard`): the profile-gap hold is "needs the candidate".

fixture: captured 2026-12-11 (read-only GETs of careers-iridium.icims.com/jobs/5353/login?in_iframe=1 and careers-aireon.icims.com/jobs/5352/login?in_iframe=1 and iCIMS's gdpr.new.js; region, law name, and links fictionalized in fixtures)

Live steps for the manager after the merge (dry runs first; `<hash>` is the merge commit):
1. `pnpm icims:account --profile real --site careers-iridium.icims.com --clear-hold`, and the same for `careers-aireon.icims.com`.
2. `pnpm pipeline:retry --profile real --job <run id> --verified-hold --revision 1 --recheck <hash> --reason "Track 213: iCIMS residency box answered from the saved address; CCPA notice accepted under data consent" --dry-run`, then without `--dry-run`; the same for `--job <run id>` (Aireon's /jobs/5353 answered HTTP 410 on 2026-12-11; expect "Posting closed").
3. One timed real-profile pass. Expected: Iridium logs the residency line and "Accepted data consent: '…Consumer Privacy Act. … I accept' (iCIMS email step at careers-iridium.icims.com)", then most likely iCIMS's invisible hCaptcha (a site safeguard for the CAPTCHAs tab, never automated).
4. `pnpm pipeline:scoreboard --profile real --no-save`: b7d44c02dff and b2b7ead52eb are gone.

Not resolved until a live pass passes Iridium's residency box.

## Refuted causes

- A data-processing consent the whitelist misreads, like Tracks 117, 119 and 133. Evidence: the 2026-12-11 captures show the held box is iCIMS's residency toggle `#eu_resident` (its label states residency); iCIMS's gdpr.new.js leaves Next enabled while it is unchecked, and the consent box `#accept_gdpr` sits hidden in `#gdpr_container` until it is checked.
- A saved candidate value in the stop text hides a different stop. Evidence: events <run id> and <run id> and their icims-account evidence.json detail quote the residency box's own label; the board withholds it only because a word of that label matches a saved profile value.
- Aireon's stop is stale because its posting closed. Evidence: careers-aireon.icims.com/jobs/5353 answered HTTP 410 on 2026-12-11, but the same email step (captured at /jobs/5352 the same day) would hold every open Aireon posting.
