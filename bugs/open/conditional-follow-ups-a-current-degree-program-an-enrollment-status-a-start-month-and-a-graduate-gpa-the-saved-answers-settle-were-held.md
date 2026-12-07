# Conditional follow-ups, a current degree program, an enrollment status, a start month, and a graduate GPA the saved answers settle were held

Three held runs of 2026-12-06 paused on questions the saved answers or the profile already settle.
Run <run id> (Workday) held "If you answered "Yes" to question 1, please provide your major. If you did not answer "Yes", please enter "N/A".", the same wording asking for the permanent address, and "What is your Current Degree Program?".
Question 1 on that step, "Are you currently enrolled in a degree seeking program?", was answered Yes from the saved enrollment answer.
Run <run id> (Greenhouse) held "Please select your enrollment status:" (one option reads "I will be enrolled in a bachelor's degree program by the start of employment"), "Please select the month you will be able to start your internship.", and "GPA (Graduate)" (with an "Other/Not Applicable" option).
Run <run id> (Greenhouse) held the same start-month question.

Causes:
- The planner did not read the conditional Yes wrapper, its field-of-study labels did not read "please provide your major", span answering refused the major as "negated wording", and addresses never enter the span basis.
- The mapper's current-student rule did not read "degree seeking program", so question 1 was left to span answering and was not decided deterministically.
- The Track 79 degree-level labels did not read "What is your current degree program?", so the deterministic degree rule never ran and the question fell to span answering, where the verifier disagreed.
- No deterministic rule read the enrollment-status list, so it fell to span answering, where the verifier disagreed.
- The mapper's start-date branch skips any label containing "month", and the saved start date had no bare-month option rule, so the AI review's saved-answer match failed "no matching option".
- Span answering's value check treated "Applicable" in "Other/Not Applicable" as an option detail a cited value must name.

Fix (Track 194, docs/technical/10-candidate-memory-policy/135-conditional-yes-follow-ups-current-degree-program-enrollment-by-start-and-start-month-track-194-2026-12-06.md): conditional Yes follow-ups are planned as their core question once question N on the step (or, in the stop re-check, on the held run) was answered Yes; "please provide your major" is a field-of-study label; the degree-seeking enrollment question is the broader current-student question; "What is your Current Degree Program?" with degree-level options is a degree-level question; the enrollment-status list picks its one bachelor's-enrollment-by-start option when graduation is after the saved availability window; the internship start month maps to the saved start date and picks the one bare month holding it; a not-applicable option needs no cited value naming its words but still needs a cited saved fact or saved answer.

Regressions: `testing-harness/agent/held-question-corpus-track194.test.ts`, the Track 194 cases in `testing-harness/domain/fact-options.test.ts` and `testing-harness/domain/span-answers.test.ts`, two cases in `testing-harness/agent/span-eval-cases.ts`, and the Track 194 re-check cases in `testing-harness/agent/question-aliases.integration.test.ts`.

Left to the candidate: credit hours, experience per programming language, SpaceX program preference, SpaceX & SpaceXAI employment history, essential functions, the in-office commute question, the <run id> enrollment status naming an engineering, physics or math discipline, and the essays.

Stays open until a live continue (or `pnpm questions:recheck --profile real --apply` followed by a continue) confirms the held questions are answered and the sites accept the values.

fixture: captured 2026-12-06 (labels, field kinds, option lists and step order from the stored pauses and decisions of runs <run id>, <run id> and <run id>, read read-only; the tests use fictional names and values)

## Refuted causes

- The saved enrollment, degree, field of study, address or start date was missing. Evidence: read-only key listing 2026-12-06: enrolled_full_time (global), available_start_date (global), available_end_date (global), and profile degree, field_of_study, graduation_date, address_line1, address_city, address_region and address_postal_code are set.
- The RTX degree list had no option for the saved degree. Evidence: the stored options of run <run id>'s "What is your Current Degree Program?" hold one bachelor's option ("Bachelors"), and the Track 194 planner test chooses it for a bachelor's degree with the graduation date ahead.
- The verifier refused GPA (Graduate). Evidence: run <run id>'s span record for "GPA (Graduate)" has check "unsupported option detail" and verifier "not_run".
- The AI review picked a wrong start month. Evidence: runs <run id> and <run id> record "no matching option" for the start-month question (their timeline lines "AI review of "Please select the month you will be able to start your internship." … verdict saved_answer, key available_start_date; refused by the "no matching option" check"), and the mapper's start-date branch skips any label containing "month" (question-mapper.ts).
