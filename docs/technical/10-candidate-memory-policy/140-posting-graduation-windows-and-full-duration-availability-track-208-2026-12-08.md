**The posting's graduation window and internship dates (2026-12-08, Track 208).**
Ally Financial asked "Are you available to work for the full duration of the internship (listed in the job posting)?" and "Are you expected to graduate with a Bachelor's or Master's degree within the eligibility dates specified in the job posting?" as Yes/No selects.
Both were unmapped, because no rule read the posting's graduation window or internship dates in the question path, so the planner held them with no saved-fact link before span answering and the AI review ran.
`statedGraduationWindow` (`packages/domain/src/posting-dates.ts`) reads the one graduation window a posting's text states, by month ("between December 2027 and May 2029", "Dec. 2027 - May 2029", "12/2027 - 05/2029").
It gives no window for seasons alone, a negated or reversed window, two different windows, or a graduation sentence naming another year ("Class of 2028 preferred").
`statedProgramDates` reads the one set of internship dates a posting states ("May 25 - July 30, 2027", "June - August 2027"), and keeps the largest stated length in weeks from its internship sentences.
It gives no dates for a range with no year, a second range, a leftover date in an internship sentence, or sentences about applications, deadlines, interviews, graduation, offers, housing, paid time off, or holidays.
`postingGraduationWindowQuestion` recognises a Yes/No question about graduating within the eligibility dates or graduation window the posting states, and reads the degree levels it names.
`fullDurationQuestion` recognises a Yes/No question about being available for the full, entire, or whole duration of the internship, with no dates, length, or other parts (full-time, relocation, location, in-person work) of its own.
`postingQuestionContext` (`packages/agent/src/saved-answers.ts`) puts the window and dates in the question context as `postingGraduationWindow` and `postingProgramDates`.
`DeterministicQuestionMapper.map` (`packages/agent/src/question-mapper.ts`) maps both wordings right after the Track 169 term-standing block, whether or not the posting states its dates, and reads the question inside the planner's pause wrapper too.
The graduation-window question maps to graduation_in_posting_window in the application's channel scope, and the full-duration question to available_for_posting_dates in the global scope.
Both built keys are standard-answer keys that are never stored, so an answer to either question is used once and never reused at another posting.
`resolveRule` (`packages/agent/src/standard-answers.ts`) answers the graduation-window question Yes only when the application's graduation date falls inside the stated window, by month, inclusive, and is not before today's month.
When the question names degree levels, the profile's degree must show one of them (`degreeLevelOf`), so a Master's-only question holds for a bachelor's profile.
It answers the full-duration question Yes only when the saved availability start and end dates cover the stated internship dates and, when a length is stated, that many weeks from the start date.
Only a Yes is ever answered: a comparison that would give No holds with a reason naming no saved value.
The basis is that eligibility matching already fails a posting whose stated window excludes the saved graduation date, and Track 89/98 never choose a No from availability, so a disqualifying No stays the candidate's.
Questions that state their own dates or length, or that also ask relocation, full-time work, or physical location, keep their present rules.
Keys read (types only): graduation_date (date, global and application_channel scopes), available_start_date (date), available_end_date (date), and the profile's degree (text).
Regressions: `testing-harness/domain/posting-dates-track208.test.ts` (`pnpm test:domain`), `testing-harness/agent/held-question-corpus-track208.test.ts` (`pnpm test:agent`), and `testing-harness/agent/posting-windows-track208.integration.test.ts` (`pnpm test:memory`).
Boundary: the labels come from stored pause records and the posting lines from its stored snapshot, not a DOM capture; live confirmation waits on the manager's stop re-check.
