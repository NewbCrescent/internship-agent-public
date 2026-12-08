# "Authorized to legally work" went unmapped, and Yes/No coursework questions took the course list

Found 2026-12-08 in RAVE Aerospace runs <run id> and <run id> (Workable; two separate jobs); fixed by Track 203.
Run ids are first eight characters; no saved value is recorded here.

## What happened

Both runs paused on two required radio questions, each with the options YES and NO.
"Are you authorized to legally work in the US?" (fields QA_12935323 and QA_12934691) mapped to UNMAPPED, so it went to span answering and the AI review, which left it for the candidate.
"Have you completed at least 2 years of undergraduate coursework?" (fields QA_12935326 and QA_12934694) mapped to `relevant_coursework`, so the radio paused quoting the saved course list, which no YES/NO option can take.
The "missing fact: relevant_coursework" blocker grew because of that wrong link.

## Cause

1. `AUTHORIZED_TO_WORK` and `ELIGIBLE_TO_WORK` (`packages/agent/src/question-mapper.ts`) read only "authorized to work" and "legally authorized to work", never an adverb placed after "to".
2. Neither RAVE posting states a term, so Track 169's term-standing rule did not run, and `COURSEWORK` matched the word "coursework" in a Yes/No question.
3. `NOT_COURSEWORK` did not exclude amounts ("what amount", "how many"), courses tutored or taught, or Yes/No questions that do not ask for a list of courses.

## Fix (Track 203)

- `plainWorkAuthorizationWording` (`packages/domain/src/fact-options.ts`) moves "legally" or "lawfully" between "to" and "work" to the plain wording, and the mapper and `anyEmployerAuthorizationQuestion` read every question through it, so every Track 199–202 guard applies unchanged.
- A Yes/No question about a completed amount of study (years, semesters, quarters, or credits) holds as AMBIGUOUS right after Track 169's term-standing rule, also inside the planner's pause wrapper; study still ahead (remaining, returning) is not held.
- `relevant_coursework` is no longer given to a Yes/No question that does not ask to list or name courses, to an amount question, or to a courses-tutored or taught question.

## Decision on the coursework question

No saved fact settles it, so it stays the candidate's question.
Keys read (types only): the profile's `education_start_month`, `graduation_date`, `enrolled_full_time`, `highest_education_completed`, the built `term_class_standing` and `term_class_standing_matches`, and `candidate_coursework`.
Time since the saved start of study is not completed study (a leave of absence, part-time terms, a change of program), and too little time is never a No (transfer, AP, or dual-enrollment credit).
An expected graduation date alone never says how much study is completed, enrollment is current status rather than history, the highest education completed is a level, and counting saved courses toward years or credits would be guessing.
A start-date rule would need the candidate's decision, as Track 169's graduation-date standing rule did.

## Real-DB search (2026-12-08, read-only, run ids and labels only)

Questions held or answered under `relevant_coursework`:
- Yes/No: "Have you completed at least 2 years of undergraduate coursework?" is open in <run id> and <run id>.
- Yes/No: "Have you used a backend programming language, such as Python, Java, Go, or JavaScript/TypeScript (Node.js), to build a server-side application? Experience through coursework, personal projects, or internships qualifies." is open in cancelled runs <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, <run id>, and <run id>, and answered in <run id>.
- Not Yes/No: "Outside of university coursework, what amount of software engineering experience do you have? This can include research/ laboratory work, and/or personal/team project experience." is answered in <run id>.
- Not Yes/No: "if yes, please list what courses or subject areas you tutored/ta'd for" was filled from `relevant_coursework` in submitted runs <run id> and <run id>, so the whole saved course list was sent as the courses tutored or TA'd.
Other study-amount labels: only "Will you be returning to school at the end of the internship to continue academic studies for at least one quarter/semester" (open in <run id>, answered in <run id>), which is not changed.

## Regression

`testing-harness/agent/held-question-corpus-track203.test.ts` (`pnpm test:agent`) and the two Track 203 cases in `testing-harness/agent/memory-service.integration.test.ts` (`pnpm test:memory`); on the old code the adverb, parity, any-employer, study-amount, backend, amount, and tutored cases and both integration cases fail.

fixture: modelled
The labels and options are copied from stored pause records; no DOM capture was made, so a live run on the held jobs still has to confirm the fix.

## Refuted causes

- The saved U.S. work-authorization answer was missing. Evidence: read-only candidate_facts listing 2026-12-08: an active user-sourced authorized_to_work fact for country:US.
- A saved question alias or question-memory answer routed these wordings elsewhere. Evidence: read-only queries of candidate_question_aliases and candidate_question_answers 2026-12-08 found no wording containing "to legally work", "to lawfully work", or "years of … coursework", and no alias to relevant_coursework.
- Track 169's term-standing rule should have answered the coursework question. Evidence: read-only read of jobs <run id> and <run id>: neither title nor current snapshot text names a season or season-year, so postingQuestionContext set no postingTerm.
- The AI review or span answering chose to hold the authorization question although it was mapped. Evidence: both pauses have suggestedKey null (the mapper returned UNMAPPED) and the span record's missingItemKey is authorized_to_work.
