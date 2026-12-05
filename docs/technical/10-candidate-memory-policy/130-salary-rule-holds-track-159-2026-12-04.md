**Salary rule holds (2026-12-04, Track 159).**
A posting pay row with no amount (a bare "stipend", "competitive hourly pay") is no stated pay, so a salary text box gets the salary rule's no-pay fallback and a number box still holds (`postingPayAnswer`, `packages/domain/src/standard-answers.ts`).
An employer-stated rate asked as an accept Yes/No list ("The hourly rate … is $30.00. If selected, will you accept this rate?") maps to `salary_expectation_rule` like the advertised-range comfort question (`STATED_RATE_ACCEPT`, `packages/agent/src/standard-question-mapper.ts`), and is never typed or suggested.
"If not, enter "none"." in a salary question is an instruction, not a negation, so the question is still mapped (`NONE_INSTRUCTION`, salary group only; other groups keep the negated-statement rule).
Salary-range lists still wait for the candidate, because the salary rule gives no band.
