# Permanent residence city state and ZIP questions asked one at a time were held

Found 2026-12-11 (Track 219) on two Greenhouse applications.
Nintendo (run <run id>) asked "What is your permanent residence home city?" (text), "What is your permanent residence home state?" (a list of "N/A", the 50 states by full name, and Canadian provinces), and "What is your permanent residence zip code?" (text); all three were sent to the AI review and held with span check "model: new information".
Minitab (run <run id>) asked "Please list the state that you permanently reside in" as a text area, held as open-ended.
The project treats the profile address as the permanent address (10-candidate-memory-policy 014 and 119), but none of these wordings matched the planner's address or contact patterns in `packages/browser/src/autofill-planner.ts`.

Fix (Track 219, awaiting live confirmation).
`permanentResidenceDecision` answers a permanent-residence city, state, or ZIP question from the profile address: typed into a text box or text area, or the one matching option of a list, a state list by the saved name or its USPS code.
It reads "residence", "reside", or "permanent home" wordings only, never a "permanent resident" status question, and `isCityOrPostalLabel` counts the city and ZIP questions so a "Permanent Address" box on the same form takes only the street line.
Regressions: `pnpm test:browser-worker:track219` (`testing-harness/browser-worker/held-questions-track219.test.ts`) and `pnpm test:agent:track219:local` (the stop re-check answers the ZIP from the profile), both failing on the code before Track 219.
Both runs still hold on other questions; the stop re-check (`pnpm questions:recheck`) settles these from the profile, and a live run must confirm the fill.

fixture: captured 2026-12-11 (labels, field kinds and option lists from the stored pauses and decisions of runs <run id> and <run id>, read read-only; the tests use fictional values)

## Refuted causes
- The profile address was not saved. Evidence: run <run id> (2026-12-10) decided Address Line 1, City, State and ZIP from the profile (basis profile).
- The questions were sensitive (permanent-resident status). Evidence: the pauses of runs <run id> and <run id> record sensitive false and were sent to the AI review.
