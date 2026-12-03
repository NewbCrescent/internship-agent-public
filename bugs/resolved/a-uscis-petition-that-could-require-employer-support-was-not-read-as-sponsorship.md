# A USCIS petition that could require employer support was not read as sponsorship

Worthington Enterprises (Oracle Candidate Experience standard form, run <run id>, AI Intern) asked "Will you now or at any time in the future be filing a petition or application for employment authorizations with USCIS that could require employer support? (This is sometimes called "sponsorship" for an employment-based visa status)." with a Yes/No radio.
The candidate's saved United States sponsorship answer settles it, yet the run waited for the candidate, and `pnpm questions:recheck --profile real` (dry run, after Track 141) still left it open as "a saved-fact question that needs a country, place, or company the question does not give".

Cause: `SPONSORSHIP` in `packages/agent/src/question-mapper.ts` did not match.
Its first alternative allows at most 30 characters between "require" and "sponsorship", and here they are further apart (and the form's aria-label is clipped before "sponsorship"); Track 141's employer-support alternative reads "require … employer support … work authorization" only in that order, while this wording names the authorization first.
The question then fell to the standard legal-question mapper, where "visa status" in the parenthetical made it a citizenship question, held AMBIGUOUS because "USCIS" was not read as the United States (and, with a U.S. posting, because a visa-status question that is not a list is answered directly).

Fix (Track 145, `packages/agent/src/question-mapper.ts`): `SPONSORSHIP` also reads "petition or application … employment/work authorization … require/need … employer/company support/assistance/help", and `inferCountryCode` reads "USCIS" as the United States.
The `NOT_WORK_AUTHORIZATION` veto and the Track 140 and Track 141 guards are unchanged; a petition question without employer support and a clearance-support question are not mapped to sponsorship.
Regressions: the "(Track 145)" cases in `testing-harness/agent/saved-fact-reuse-track141.integration.test.ts` (mapper cases for the full and clipped labels, and the stop re-check answering "No" from the saved United States sponsorship answer); both fail on the old mapper.

fixture: captured 2026-12-03 (the live pause's label and Yes/No options, read read-only from the run's stop evidence and `pnpm run:questions --profile real --run <run id>`)

## Refuted causes

- The Oracle radio option set kept the saved answer from being chosen. Evidence: the options are plain Yes | No (`pnpm run:questions --profile real --run <run id>`, 2026-12-03), and a read-only replay of the mapper on the captured label returned AMBIGUOUS before any option rule ran.
- The parenthetical "sponsorship" was enough for the existing `SPONSORSHIP` pattern. Evidence: a read-only replay of the old mapper returned AMBIGUOUS (citizenship group) for the full label and UNMAPPED for the clipped aria-label, 2026-12-03.
- Track 141's employer-support alternative already covered this wording. Evidence: the same replay ran on the post-Track 141 mapper (auto-submit <run id>), and that alternative needs the work authorization after "employer support".
