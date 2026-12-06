# A shown value no saved answer confirmed held a run with no question to answer

Found 2026-12-05 (Track 176's diagnosis, Track 179) on Littelfuse (Workday, job <run id>, run <run id>), awaiting approval with a current fit of 78.
The auto-submit policy refused it with "The site already shows an answer that none of your saved answers confirms; you review those.", because the decision for field `Application Questions 2 of 2::formField-a72c8170f00c1001505cf7ba6e330000` was a `keep` with `UNCONFIRMED_SITE_VALUE_REASON`.
The field is a single-choice question with its offered options read, and its label names pronouns but is not on Track 92b's own-pronouns allow-list (`isOwnPronounsQuestion`).
Its exact wording is recorded nowhere locally (Workday decisions carry no label, and no pause, alias, event, log, evidence capture or trace names it), and a live run was outside the clearance.
The real database (opened read-only) holds 34 runs of the job.
Runs <run id> through <run id> (2026-11-25 to 2026-11-28T16:34Z) chose a value for the field from the saved pronouns fact (basis `fact`, key `pronouns`, scope `global`, "A remembered fact matches one of the offered options.").
Track 92b merged at 2026-11-28T17:00Z (<run id>); every run since (<run id> through <run id>, and <run id>: 12 runs) decided the field as that `keep`.
The value the site shows is the one the earlier runs chose.
No question about it existed on the answers page, so the candidate could not clear it, and every retry planned the same keep.
Of 253 held runs (paused or awaiting approval) on 2026-12-05, only <run id> had such a keep, and among runs created since 2026-11-25 only job <run id> ever had one.

Cause.
`keepShown` (`packages/browser/src/autofill-planner.ts`) kept a shown value on a recognized question nothing saved settles with `UNCONFIRMED_SITE_VALUE_REASON` and no pause.
Since Track 92b the question mapper refuses a pronoun label off the allow-list as protected, so the resolution was unavailable and held, and the field reached `keepShown`.
`autoSubmitBlockers` (`packages/domain/src/submission-mode.ts`) holds such a keep, the answers page lists only pauses, and the stop re-check reads only paused runs' open pauses, so nothing could move the run.

Decision for Littelfuse: path (b), ask it.
The label fails the anchored allow-list, so the saved pronouns do not answer the question; and the shown value was chosen by an earlier run under the rule Track 92b withdrew, so letting the saved pronouns confirm it would be the agent confirming its own withdrawn pick.
If the wording turns out to be the candidate's own question, adding it to the allow-list settles it as path (a).

Fix (Track 179, awaiting live confirmation).
`keepShown` no longer keeps an unconfirmed shown value: a saved value that matches it (the profile country on a phone-country picker, or a saved question answer that is exactly the shown value) keeps it with `SITE_VALUE_CONFIRMED_REASON`, which does not hold an automatic submission; otherwise the planner pauses with the standard question, the field's options and `UNCONFIRMED_SITE_VALUE_PAUSE_REASON` (`unconfirmedShownPause`).
A pronoun question off the allow-list is answered for that run only (`planPauseMemory`).
`autoSubmitBlockers` still holds `UNCONFIRMED_SITE_VALUE_REASON` and legacy keeps on runs planned before (`isUnconfirmedSiteValueReason`, `UNCONFIRMED_SITE_VALUE_BLOCKER`).
`pnpm questions:recheck` lists held runs with such a keep and `--apply` retries each once (`retryUnconfirmedShownRuns` in `packages/agent/src/automatic-retry.ts`, printed by `packages/agent/src/run-answer.ts`), so the next fill asks the question.
The scoreboard files such a hold as needs-fix with its remedy (`UNCONFIRMED_SHOWN_VALUE_LABEL` in `packages/agent/src/pipeline-scoreboard.ts`).
Regressions: `pnpm test:browser-worker:fast` (self-identification.test.ts: the planner rule and Littelfuse's shape for every unlisted and third-party pronoun wording; recognition-planner.test.ts: the confirmed phone-country keep), `pnpm test:domain` (submission-mode.test.ts), `pnpm test:agent:retry` (automatic-retry.integration.test.ts, Track 179 describe), `pnpm test:agent:scoreboard` (pipeline-scoreboard.integration.test.ts), and `pnpm test:browser-worker:local` (self-identification.integration.test.ts: a run that pauses on "Pronouns of choice" and continues with the candidate's answer).
Technical guide: `docs/technical/10-candidate-memory-policy/133-unconfirmed-site-shown-values-track-179-2026-12-05.md`.
No saved value is recorded here.

fixture: modelled (synthetic fields and fictional options; Littelfuse's wording is not recorded, so its shape is modelled from its decisions)

Resolved once a live retry of <run id> asks the question (or fills it) and the run moves past it.

## Refuted causes

- A retry alone clears it. Evidence: runs <run id> through <run id> and <run id> (12 runs, 2026-11-28 to 2026-12-02) each planned the same keep.
- The stop re-check can settle it. Evidence: recheckPausedRuns reads only paused-needs-input runs' open pauses; <run id> is awaiting-approval with no pause records.
- The saved pronouns answer confirms the shown value. Evidence: runs <run id> through <run id> chose that value from the pronouns fact under the pre-Track 92b rule; since 92b the label fails isOwnPronounsQuestion, so the saved answer does not apply to the question, and a match would confirm the agent's own withdrawn pick.
- Other held runs share the shape. Evidence: read-only count of the real database on 2026-12-05: 1 of 253 held runs has an unconfirmed shown-value keep, and only job <run id> had one among runs created since 2026-11-25.
