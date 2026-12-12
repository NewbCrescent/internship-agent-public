# A Workday Education (Required) heading may hide saved history

Salesforce run <run id> paused on Field of Study and its From and To years despite saved education history.
The screencast shows the section title "Education (Required)", but the trace has no DOM snapshot.
The previous section-title matcher did not recognize that title; this is a supported hypothesis, not a confirmed live root cause, because an alternate section marker might exist.
Track 237 recognizes the title and exercises modelled plain-heading and aria-labelled-group structures while preserving strict education matching and the high-school exclusion.
The bug remains open until a live run confirms the history is filled.

fixture: modelled

Live-confirmed 2026-12-12: Salesforce run `<run id>` (started `2026-12-12T19:39:21Z` after `<run id>` was cancelled and job `<run id>` retried) filled the saved college education row (school, degree, field, gpa, from, to) from saved education history and advanced to `Application Questions 1 of 2` (`paused-needs-input` on 6 non-education questions).

## Refuted causes

- The saved field of study was absent. Evidence: the stored Salesforce pause and current question memory as recorded in the Track 226 bug.
