# A relatives checkbox list with a None of the above option was held

Found 2026-12-05 (Track 180): Arkansas Blue Cross Workday runs <run id> and <run id> (tenant arkbluecross.wd1) stopped on "Application Questions 1 of 2" at the required checkbox list `…ea91ff4620004` "If you have a relative employed by Arkansas Blue Cross Blue Shield, please identify their relationship to you by checking the appropriate box(es)." (label clipped, whole text kept).

Its options name only family relationships ("Spouse", "Child(en)", "Father/Mother", … "Step child/Half brother/Half sister", "Legal guardian") and end with "None of the above applies to me.".

Cause: the list maps to relatives at the company and the candidate saved No, but `sentenceYesNoOption` (`packages/domain/src/fact-options.ts`) picked only an option starting with "No" or the one negated option for a saved relatives No, and the "Neither" rule (Track 177) covers previous employment only.
So the saved No picked nothing and the required group paused.

Fix (Track 180): `familyNoneOption` picks, for a saved relatives No, the one "None of the above" option of a list whose every other option names only a family relationship (at least two); "partner" is not a family word, so a list offering "Business partner" keeps pausing.
A list without a none option keeps today's handling (a required one pauses, an optional one is skipped).

Regressions: `testing-harness/domain/track180-application-questions.test.ts` (`pnpm test:domain`), the Track 180 describe in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), and `testing-harness/agent/arkansas-application-questions-track180.integration.test.ts` (`pnpm test:memory`).

fixture: modelled (from the stored pause records and decisions of arkbluecross.wd1 runs <run id> and <run id>, read 2026-12-05; no DOM captured; stays open until a live run confirms)

## Refuted causes

- No saved relatives answer. Evidence: the Yes/No relatives question `…ea91ff4620000` on the same page was answered No from it on both runs (stored decisions).
- The group offered no none box. Evidence: the stored options end with "None of the above applies to me.".

## Live confirmation pending

`pnpm questions:recheck --profile real` should list this list on both runs; a live continue that Workday accepts with the none box checked confirms the fix.
