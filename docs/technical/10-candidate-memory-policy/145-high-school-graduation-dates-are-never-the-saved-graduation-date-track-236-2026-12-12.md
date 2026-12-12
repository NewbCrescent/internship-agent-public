**High-school graduation dates are never the saved graduation date (2026-12-12, Track 236).**
Run <run id> (Greenhouse) held "Please provide your high school graduation date.", and `planPauseMemory` routed its answer to the `graduation_date` fact, so `pnpm run:questions` said the answer would be saved as the candidate's graduation date, which is the college's.
The cause was the graduation-date rule in `packages/agent/src/question-mapper.ts`: its pattern (graduate or graduation followed by date, when, or expected) had no high-school exclusion, so the bare label mapped to `graduation_date`.
The stored pause question ("Only your high school's end year is saved; enter the date yourself. AI review: …") is not in the `How should "…" be answered?` wrapper form, so Track 234's `withoutPauseReviewNote` left its note in place, and the note's "high school graduation date" mapped the same way.
`asksHighSchoolCompletionDate` in `packages/agent/src/question-mapper.ts` now holds a question that names high school, secondary school, or a GED together with a date, year, month, or when word and a graduation, completion, or diploma word (a GED needs no completion word): the mapper returns AMBIGUOUS before the graduation-date rule.
`planPauseMemory` therefore uses such an answer for this run only and never saves it under `graduation_date`.
The AI pause review and span answering refuse a question the mapper does not leave unmapped, so neither can answer it from the college graduation date.
The planner's school rule (doc 352) still answers a year question from the saved high-school end year and pauses a date-only question, as before.
No fact key was added: only the high school's years are saved, on the profile (`pnpm profile:facts`).
A "post-secondary school" graduation date stays a college question and still maps to `graduation_date`.
Track 216's "Do you have a high school diploma or GED?" and "Have you graduated from high school or obtained a GED?" keep `highest_education_completed`.
Auto-submit is never widened: the change only holds more questions for the candidate.
Real data (read-only, 2026-12-12): of the stored pause labels and questions, saved answer questions, and alias wordings, only run <run id>'s label and stored question match the new rule, and no saved fact or alias ties a high-school wording to `graduation_date`.
Regressions: `testing-harness/agent/held-question-corpus-track236.test.ts` (`pnpm test:agent`, semantic-question-mapping) and `testing-harness/browser-worker/high-school-graduation-date-track236.test.ts` (`pnpm --filter @internship-agent/browser test:fast`, browser-worker-contracts).
fixture: captured 2026-12-12 (run <run id>'s stored pause, read-only); the tests use fictional names.
