# A month-only graduation list paused despite a saved graduation date

A held run on a posting shaped like Cantor Fitzgerald asked for the graduation month and offered a month-only list (bare month names with no year or range, shaped like January through December).
The saved `graduation_date` fact never settled that question: the term reader needs a year, so a month-only list yielded no readable options and the run paused with the saved fact unused.
Track 140 adds the month-only pick (`graduationMonthOption`, gated on `isGraduationMonthQuestion`) and the month-miss hold ("None of the offered options holds your saved graduation month.").

Pending live verification: a held run on such a posting must move forward (the saved month chosen, or a held-by-rule pause) on a later pass.

fixture: modelled (a fictional Cantor-shaped month-only list and synthetic pauses; no live capture, no real values)

## Refuted causes

- The saved graduation date was missing. Evidence: read-only fact metadata for the shaped run shows a current user-saved `graduation_date` answer.
- The list named years or ranges the term reader already settles. Evidence: the shaped options are bare month names with nothing else, which the term and range readers do not read.
