# A Workday Education (Required) heading may hide saved history

Salesforce run <run id> paused on Field of Study and its From and To years despite saved education history.
The screencast shows the section title "Education (Required)", but the trace has no DOM snapshot.
The previous section-title matcher did not recognize that title; this is a supported hypothesis, not a confirmed live root cause, because an alternate section marker might exist.
Track 237 recognizes the title and exercises modelled plain-heading and aria-labelled-group structures while preserving strict education matching and the high-school exclusion.
The bug remains open until a live run confirms the history is filled.

fixture: modelled

## Refuted causes

- The saved field of study was absent. Evidence: the stored Salesforce pause and current question memory as recorded in the Track 226 bug.
