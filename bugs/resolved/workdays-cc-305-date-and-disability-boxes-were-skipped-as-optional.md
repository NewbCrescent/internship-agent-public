# Workday's CC-305 date and disability boxes were skipped as optional

Found 2026-12-01 (Track 122, Littelfuse <run id> and its earlier runs <run id> to <run id>).
Run ids are the held runs' first eight characters; no saved answer is recorded here.

Causes:
1. littelfuse.wd1's Self Identify step is the federal CC-305 form (Name, Employee ID, Date, and three disability boxes); the evidence's visible text shows "Date*" and "Please check one of the boxes below:*", but the walker did not detect the required markers, so it skipped `formField-dateSignedOn` and `formField-disabilityStatus` as optional fields with no known answer, and Workday refused the step ("Date: Value required in field"; earlier runs on the disability boxes).
2. The disability group's label names no category, so it was not read as self-identification (`classifyFieldRole` gave custom), and the saved disability answer could not pick its box.
3. The Date is the form's signature date, but the standing signature-date rule dated a "Date" box only when a signature box was on the same form.

Fix (Track 122): the CC-305 disability group is self-identification (`isCc305DisabilityQuestion`; any question with two or more disability answers is sensitive), answered only from the saved disability answer, else by the candidate for that application only; `formField-dateSignedOn` takes today's local date under `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1` only; and when Workday refuses a step naming a field the walk skipped, the recovery round plans it again as required, so it is filled from the saved answers or paused on with its own label.
Regressions: the CC-305 cases in `testing-harness/browser-worker/self-identification.test.ts` and `standing-consent.test.ts`, the Referral Code case in `testing-harness/browser-worker/run-lifecycle.integration.test.ts`, and scenarios (g) and (h) of `pnpm test:browser:workday-later-pages`.

Not fixed here:
- Why the required markers were not detected is not captured (no DOM); the fixture models them outside the label.
- Whether the real `.env` sets `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1` is unverified; without it the Date waits for the candidate.
- (2026-12-03, Track 143) The attestation setting is on in the real `.env`: Littelfuse run <run id> logged "Accepted attestation" and "Dated the signature".

fixture: modelled (from the 2026-11-30 workday-errors visible text; no DOM was captured; the required marker outside the label is an assumption)

Resolved once a live run on littelfuse.wd1 saves the Self Identify step.

Resolved 2026-12-03 (Track 143 bookkeeping): Littelfuse run <run id> (littelfuse.wd1, R-D Engineering Intern) walked past Self Identify to Review with no pauses and was recorded awaiting approval at 2026-12-02T10:10:18.003Z; its decisions include the Self Identify Date fill and disability choice, and its timeline logged "Dated the signature: 'Date' as 2026-12-02" and two attestation acceptances at 10:10:17Z.

## Refuted causes
- The Date field was not read (a date widget the walker misses). Evidence: run <run id>'s decisions hold `Self Identify::formField-dateSignedOn` (skip, optional) and its error pause records fieldKind date.
