# Graduation-window and full-duration questions the posting and saved facts settle were held

Ally Financial (run <run id>, Workday, "Summer 2027 Internship – Technology – Software Engineering") held on "Are you available to work for the full duration of the internship (listed in the job posting)?" as a select.
It also held on "Are you expected to graduate with a Bachelor's or Master's degree within the eligibility dates specified in the job posting?" as a select.
Both stored option lists are: Select One | Yes | No.
The posting states "Internship Program Timing: May 25 - July 30, 2027 (tentative)", an 11-week program, and "Must be graduating between December 2027 and May 2029".
Cause: both questions were UNMAPPED, because no rule read the posting's graduation window or internship dates in the question path, so the planner held them with no saved-fact link (both decisions are pauses with basis null and key null).
The graduation window was extracted (`extractGraduation`, `packages/jobs/src/deterministic-extractor.ts`) but read only by eligibility matching (`checkGraduation`, `packages/matching/src/eligibility.ts`), never by question answering.
The program timing line was not extracted: the posting's `availability` constraint took a paid-time-off sentence mentioning a start date, with no dates.
Fix (Track 208): `statedGraduationWindow` and `statedProgramDates` (`packages/domain/src/posting-dates.ts`) read the one graduation window (by month) and the one set of internship dates (with its largest stated length in weeks) a posting's snapshot text states, and `postingQuestionContext` (`packages/agent/src/saved-answers.ts`) puts them in the question context.
`postingGraduationWindowQuestion` and `fullDurationQuestion` recognise the two Yes/No wordings, and `DeterministicQuestionMapper.map` (`packages/agent/src/question-mapper.ts`) maps them, also inside the planner's pause wrapper, to the built keys graduation_in_posting_window and available_for_posting_dates.
`resolveRule` (`packages/agent/src/standard-answers.ts`) answers Yes from the application's graduation date inside the stated window, by month, inclusive, for a degree level the profile's degree shows when the question names levels.
It answers Yes from saved availability start and end dates that cover the stated internship dates and the stated length from the start date.
Decision rule: only a Yes is ever answered; a comparison that would give No holds with a reason naming no saved value.
Basis: eligibility matching already fails a posting whose stated window excludes the saved graduation date, and Track 89/98 never choose a No from availability, so a disqualifying No stays the candidate's.
No stated window or dates, a second window or date range, a negation, a date with no year, a named degree level the profile does not show, or a missing fact holds.
The two built keys are never stored, and an answer to either question is used once, so a posting-specific answer is never reused at another posting.
Keys read (types only): graduation_date (date, global and application_channel scopes), available_start_date (date), available_end_date (date), and the profile's degree (text).
Regressions: `testing-harness/domain/posting-dates-track208.test.ts` (`pnpm test:domain`), `testing-harness/agent/held-question-corpus-track208.test.ts` (`pnpm test:agent`), and `testing-harness/agent/posting-windows-track208.integration.test.ts` (`pnpm test:memory`).
A read-only scan of all held runs found no other open stop the rule answers.
Reliable Robotics (runs <run id> and <run id>, "available and willing to relocate … for the full duration of a 12-consecutive-week, in-person internship starting between May and July?") stays held, because it asks relocation and in-person work and states its own dates.
Tinder (runs <run id> and <run id>, "Are you available for the entire duration of the internship? (June 1st to August 31st)") keeps the existing dated-question rules.
Nintendo (run <run id>, "… entire duration of the 2027 summer internship program, June 14—August 20, 2027?") keeps the existing dated-question rules.
PatientPoint (run <run id>, "Will you be physically located in the United States and available for the full internship, June 7–August 13, 2027?") stays held, because it asks two facts and states its own dates.
The posting extractor's missed program timing line is noted only and not changed here.
Pending live verification: the manager's `pnpm questions:recheck --profile real` (dry run, then `--apply`) answers both stops of run <run id>.

fixture: captured 2026-12-08 (the stored pause labels and options of run <run id> and the posting's stored snapshot lines, read read-only; the tests name a fictional company and use synthetic dates)

## Refuted causes

- The AI review vetoed answers the planner had. Evidence: both decisions of run <run id> are pauses with basis null and key null, so the mapper gave no key before span answering and the AI review ran; their review notes came after the hold.
- The posting's graduation window was never extracted. Evidence: job_constraints for job <run id> holds a STATED graduation row for "- Must be graduating between December 2027 and May 2029" with earliest 2027-12-01 and latest 2029-05-31; only eligibility matching reads it.
- Span answering's verifier disagreed. Evidence: both span records read check "model: new information" with verifier "not_run" and no citations.
- The saved availability does not cover the program, so the hold was correct. Evidence: a read-only comparison on 2026-12-08 (booleans only) found the saved window covers May 25–July 30, 2027 and 11 weeks from May 25.
