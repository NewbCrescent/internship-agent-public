# A Workday safeguard question was also filed as a Workday error report needing a fix

Federal Home Loan Bank of Indianapolis' Workday run (job <run id>, run <run id>; board blocker b6c9462d29d, hold manual-challenge) was listed on the board as "workday: Workday error report: Application Questions (Workday errors)", a fault for the manager.
The stop capture (2026-12-05T01-42-56-490Z) says "A safeguard challenge appeared on Application Questions.": a required list asks the applicant to prove they are human by counting letters, which the agent never answers.
Workday flagged nothing: the workday-errors capture (2026-12-05T01-42-56-379Z) lists no invalid fields, and the walk returns before filling and before Save and Continue on a safeguard halt.
The walk's halt text went into the single "Application Questions (Workday errors)" pause (`workdayOutcome` adds `blockedPause` whenever a blocked walk has no Workday error pause), and `classifyOpenPauses` reads every "(Workday errors)" pause as a fault.

Fix (Track 185):
- `workdayOutcome` (packages/agent/src/browser-orchestrator.ts) adds no "(Workday errors)" pause when the walk halted on an open safeguard pause.
- `isWorkdaySafeguardHaltPause` (packages/domain/src/question-answer-memory.ts) recognizes a stored "(Workday errors)" pause made only from that halt, and `classifyOpenPauses` (packages/agent/src/application-holds.ts) drops it beside the safeguard pause it repeats, or reads it as the challenge, so the board files the run as a site safeguard.

Regressions: `pnpm test:browser-worker:local` ("halts on a Workday safeguard question with only the safeguard pause…"), `pnpm test:agent:retry` ("reads a stored Workday safeguard-halt echo as the challenge…"), `pnpm test:agent:scoreboard` ("files a Workday run held on a safeguard question as a site safeguard…"), and `pnpm test:domain`; they fail on the old code (the domain test on the missing export).

fixture: modelled (the halt text and pause shape from FHLB Indianapolis <run id>'s stored pauses, 2026-12-05; labels fictional)

What the candidate must do: answer the human-verification question in their own browser (the agent never answers safeguards), and the three statement-of-fact questions the run also holds.
The hold stays manual-challenge, which was already right; only the board's label and category change.

## Refuted causes

- Workday flagged Application Questions fields (a required field left empty, a wrong option format, a date format). Evidence: the workday-errors capture 2026-12-05T01-42-56-379Z lists no invalid fields; the stop capture 2026-12-05T01-42-56-490Z says "A safeguard challenge appeared on Application Questions"; the walk returns before filling and before Save and Continue on a safeguard halt, and every list still reads "Select One".
