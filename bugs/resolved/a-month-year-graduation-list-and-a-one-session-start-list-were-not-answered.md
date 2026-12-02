# A month/year graduation list and a one-session start list were not answered

Rocket Lab run <run id> held three questions on the graduation_date and available_start_date blockers (b0ef4b6d2aa, bb1e46ace6d).
"Select your anticipated bachelor's degree graduation date" offered month/year options ("01/2027" … "12/2030", "Not Listed"), one of which holds the saved graduation month; it was held because no rule read a month/year option.
"Select your anticipated master's degree graduation date" offered the same options; the candidate studies for a bachelor's degree, so the saved graduation date must not answer it, and once month/year options were read it would have.
"Preferred Internship/Co-Op Start Date" offered four dated sessions ("Monday, May 17, <year>- August 6, <year>" style), exactly one of which starts on or after the saved start date and ends by the saved end date; no rule read a dated session against the saved availability window.
Fixed in Track 124: `graduationTermMonths` (`packages/domain/src/fact-options.ts`) reads "05/2031"-style options as that month; the planner never answers a master's or doctoral graduation question from a bachelor's student's saved date (`otherDegreeGraduationQuestion`; a required one pauses for the candidate with `heldByRule`, an optional one stays empty); and `factOption` picks the one session inside the saved window (`startDateSessionOption`, `packages/domain/src/term-availability.ts`), while several in-window sessions stay a preference for the candidate (Track 98).
Regressions: `testing-harness/domain/saved-fact-holds-track124.test.ts` (`pnpm test:domain`) and `testing-harness/browser-worker/saved-fact-holds-track124.test.ts` (`pnpm test:browser-worker:fast`).

fixture: captured 2026-12-02 (run <run id>'s stored options; tests use fictional years)

## Refuted causes

- The bachelor's list was unanswerable because no option holds the saved date. Evidence: the stored option list holds the saved month in MM/YYYY form; graduationTermMonths read no MM/YYYY option (read-only check 2026-12-02).
