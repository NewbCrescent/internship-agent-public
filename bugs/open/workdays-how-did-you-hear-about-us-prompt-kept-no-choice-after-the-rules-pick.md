# Workday's How Did You Hear About Us prompt kept no choice after the rule's pick

fixture: modelled (the three top-level option lists come from the runs' pauses; the sub-list shape is assumed, since no run trace of these runs survived the 1 GB trace cap and the form needs a Workday sign-in)

Found 2026-12-04 (Track 157) while triaging the board blocker "how did you hear about us".
General Motors (runs <run id> and <run id>, jobs <run id> and <run id>, generalmotors.wd5), State of Wisconsin Investment Board (run <run id>, job <run id>, swib.wd12) and Eversource Energy (run <run id>, job <run id>, eversource.wd1) each paused on My Information's `formField-source` prompt with "the page did not accept the value".
The pauses read the full top-level lists: GM's ten options (career fair, recruiter, newsletter, two GM websites, "Internet Job Board / Job Search", employee referral, campus recruiting, veteran partner, workforce partner), SWIB's five (Direct Source, Other, Referral, Social Media, Website) and Eversource's twelve (Advertising through Website).
The candidate's rule picks an offered option on each list: GM's job-board option, SWIB's Other, and the seeded non-referral fallback on Eversource.
That pause reason is `unfilledReason`'s default branch (`packages/browser/src/handshake-executor.ts`) for the plain Error at the end of `choosePromptOption` (`packages/browser/src/ats/workday.ts`), so the prompt kept no choice after the pick; the stop captures show the prompt empty ("0 items selected").
Which step failed is not recorded: no run trace survived.
The same rule and prompt code choose on 50+ other Workday tenants, including hierarchical ones (M&T run <run id>).
Assumed cause: on these tenants each source category's only child carries the category's own name ("Other" > "Other"); `choosePromptOption` read a sub-list as the options not on screen before the click, so a same-name child was filtered out, the sub-list read empty for 5 s, and the function threw.
Fix (Track 157): when a category's click reveals no new option for the whole 5 s wait, a shorter redrawn list that still names the category (`redrawnPromptSubList`) is taken as its sub-list once two reads agree, and a prompt that keeps no choice throws `FieldUnfillable` with a reason naming the step that failed (`WORKDAY_PROMPT_OPTION_GONE_REASON`, `WORKDAY_PROMPT_NOT_KEPT_REASON`, `WORKDAY_PROMPT_SUB_LIST_UNUSABLE_REASON`, `WORKDAY_PROMPT_TOO_DEEP_REASON`).
Tenants that work today take the old paths unchanged: a selection or new options inside the 5 s.
The GM runs also hold an open `formField-candidateIsPreviousWorker` question whether the candidate ever worked for General Motors, a prior-employment statement of fact that only the candidate answers, so fixing the source prompt does not release them until the candidate answers it.
The Eversource run also holds an open previous-worker pause "the site did not keep the choice", an agent failure outside this bug, not fixed here.
Regressions: `xvfb-run -a pnpm test:browser:fixture` (`?widgets=real&source=same-name` and `&source=empty`, modelled) and `pnpm test:browser-worker:fast` (`workday.test.ts`, Track 157).
Open until a live run on one of the three hosts chooses the field; if it pauses again, the new reason (and the run trace) names the step.

## Refuted causes

- The how-heard answer was not saved or not mapped. Evidence: read-only fact check 2026-12-04 (how_heard global, source user, reuse auto, active) and the same rule choosing on 50+ other Workday tenants (e.g. danaher <run id> submitted, sec <run id> submitted).
- The prompt's list was read before it loaded (bugs/resolved/workdays-how-did-you-hear-about-us-list-was-read-before-it-loaded.md). Evidence: each pause carries the full top-level list read on the same step (GM 10, SWIB 5, Eversource 12 options).
- The rule found no option to pick. Evidence: pickHearAboutOption on the three captured lists returns an offered option (workday.test.ts, Track 157).
- A site safeguard or account wall stopped the step. Evidence: stop captures of <run id>, <run id> and <run id> show My Information with the prompt empty ("0 items selected") and no alert.
