# Previous-employment questions naming an employer whose Workday tenant shortens its name were not answered

Found 2026-12-05 (Track 180): Arkansas Blue Cross Workday run <run id> (Federal Employee Program Developer Intern, tenant arkbluecross.wd1) stopped on "Application Questions 1 of 2" with two unmapped Yes/No questions.

- `…ea7eb51660003` "Have you ever been employed by Arkansas Blue Cross and Blue Shield or one of its subsidiary companies: USAble Mutual Insurance Company, Pinnacle Business Solutions or Health Advantage?"
- `…ea886002b0001` "Are you currently or have you ever been employed by Arkansas Blue Cross as a temporary or contract worker?"

The candidate saved a global previous-employment No, and no saved experience entry names the company or its listed subsidiaries.

Cause: the job's company name is "Arkbluecross", copied from the GitHub list row (discovery trace 2026-12-01, list vanshb03/Summer2027-Internships).
The mapper's previous-employment rule recognizes this employer only by the posting's company name, its leading words, the Workday tenant spelled by whole words, "here/this company", or a returning wording.
"Arkansas Blue Cross" spells "arkansasbluecross", not the tenant "arkbluecross", so neither question named this employer and both stayed unmapped.

Fix (Track 180): `mentionsSiteTenantAbbreviation` (`packages/domain/src/company-name.ts`) reads consecutive capitalized words that spell the tenant by their leading letters with at least one word shortened (at least three letters per shortened word, the last word whole, tenants of six letters or more), and the previous-employment rule in `packages/agent/src/question-mapper.ts` accepts it beside `mentionsSiteTenant`.
`experienceNamesEmployer` (`packages/domain/src/span-answers.ts`) reads the same abbreviation, so a saved experience entry naming the employer that way still holds a saved No.

Regressions: `testing-harness/domain/track180-application-questions.test.ts` (`pnpm test:domain`), the Track 180 case in `testing-harness/agent/question-mapper.test.ts` (`pnpm test:agent`), and `testing-harness/agent/arkansas-application-questions-track180.integration.test.ts` (`pnpm test:memory`).

fixture: modelled (from the stored pause records and decisions of arkbluecross.wd1 runs <run id> and <run id>, read 2026-12-05; no DOM captured; stays open until a live run confirms)

## Refuted causes

- The subsidiary list or the temporary/contract wording makes the question narrower than the saved answer. Evidence: the same two questions on <run id> (company name Arkansas Blue Cross) were answered No from the saved global previous-employment answer (stored decisions, basis previously_worked_here global).
- The complete-work-history rule should have derived No. Evidence: a saved previous-employment answer exists, so `workHistoryPreviousEmploymentFact` is never reached (`packages/agent/src/candidate-service.ts`), and `WORK_HISTORY_NOT_ENTAILED` (`packages/domain/src/span-answers.ts`) refuses subsidiaries and temporary or contract work.

## Live confirmation pending

`pnpm questions:recheck --profile real` should list both questions on <run id>; a live continue past "Application Questions 1 of 2" confirms the fix.
