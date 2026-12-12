# A high-school graduation date question mapped to the saved college graduation date

Found 2026-12-12 (Track 234's planner; fixed by Track 236).
No saved value and no candidate detail is recorded here.

What happened:
Run <run id> (Greenhouse, paused for input) held "Please provide your high school graduation date." (text field question_13089671007).
`pnpm run:questions --profile real --run <run id>` said its answer would be saved as the candidate's graduation date, the `graduation_date` fact, which is the college's graduation date.
Answering it with `pnpm run:answer` would have overwritten the college graduation date with a high-school date.

Cause:
1. In `DeterministicQuestionMapper.mapRules` (`packages/agent/src/question-mapper.ts`), the graduation-date pattern (graduate, graduation, or degree completion followed by date, when, or expected, or "expected graduation") had no high-school exclusion; only the second branch (`GRADUATION_WORDING`) was guarded by `GRADUATION_WORDING_NOT`.
2. The pattern matches "Please provide your high school graduation date." and "High school graduation date".
3. The stored pause question is "Only your high school's end year is saved; enter the date yourself. AI review: …", not the `How should "…" be answered?` wrapper, so Track 234's `withoutPauseReviewNote` kept the note, whose "high school graduation date" also matched.
4. `planPauseMemory` (`packages/agent/src/question-answers.ts`) maps the pause question first, got MAPPED `graduation_date`, and planned `{ path: "fact", key: "graduation_date" }`.

Why filling was not affected:
The planner's `schoolQuestionDecision` (`packages/browser/src/autofill-planner.ts`) runs before the college rules: a high-school year question takes the saved high-school end year, and a date-only question pauses ("Only your high school's end year is saved; enter the date yourself.").
Run <run id>'s decision for the field is that pause, with no basis.

Real-DB search (2026-12-12, read-only; ids only, never a value):
- 29 `candidate_question_aliases` rows target `graduation_date`; none of their wordings names high school, secondary school, or GED.
- The two active `graduation_date` facts (<run id> global, <run id> channel handshake_internal) come from the candidate and name no high school.
- Over the stored pause labels and questions, saved answer questions, and alias wordings, only run <run id>'s label and stored question match the new rule.

Fix:
`asksHighSchoolCompletionDate` in `packages/agent/src/question-mapper.ts` holds a question naming high school, secondary school, or a GED with a date, year, month, or when word and a graduation, completion, or diploma word (a GED needs none): the mapper returns AMBIGUOUS before the graduation-date rule.
Decision: AMBIGUOUS rather than unmapped, so the AI pause review and span answering refuse it; no new fact key, since only the high school's years are saved, on the profile.
A "post-secondary school" graduation date stays a college question.

Regressions:
- `testing-harness/agent/held-question-corpus-track236.test.ts` (`pnpm test:agent`, semantic-question-mapping): the five requested wordings and variants are AMBIGUOUS, `planPauseMemory` uses the answer for this run only, span answering refuses it, and college wordings still map to `graduation_date`.
- `testing-harness/browser-worker/high-school-graduation-date-track236.test.ts` (`pnpm --filter @internship-agent/browser test:fast`, browser-worker-contracts): the planner never fills these fields from the college graduation date, with a stale or held resolution.

fixture: captured 2026-12-12 (run <run id>'s stored pause label and question, read-only; tests use fictional names)

Live confirmation pending: the bug stays open until run:questions shows the <run id> question as used for this run only.

Live-confirmed 2026-12-12: pnpm run:questions --profile real --run <run id> shows "Please provide your high school graduation date." as "this run only".

## Refuted causes
- Only the AI review note made it map (Track 234's class). Evidence: the bare label "Please provide your high school graduation date." matches the graduation-date regex in question-mapper.ts, which has no high-school exclusion (node replay 2026-12-12; the Track 236 mapper test maps the bare label).
- A saved alias or fact ties a high-school wording to graduation_date. Evidence: read-only query 2026-12-12: none of the 29 graduation_date aliases and neither active graduation_date fact (<run id>, <run id>) names high school, secondary school, or GED.
- The planner filled the college date into the high-school field. Evidence: run <run id>'s decision for question_13089671007 is a pause ("Only your high school's end year is saved; enter the date yourself.") with no basis.
