# How-did-you-hear type-aheads typed only the saved answer and paused

fixture: modelled (option labels read from Ashby's public job-posting API on 2026-11-28; the type-ahead's filtering is modelled)

Found 2026-11-28 in the read-only survey of held questions (Track 88).
Gecko Robotics (runs <run id> and <run id>) paused on "How did you hear about Gecko?", an Ashby `ashby-application-form-input-autocomplete` type-ahead, with "no suggestion matched" and the saved answer, although the how-heard answer is saved and mapped.
The planner sends the saved answer verbatim as a type-ahead choice, and `pickHearAboutOption` (`packages/browser/src/ats/hear-about.ts`) is applied only to option lists it can read; Ashby's list offers no option with the saved answer's words ("Gecko's LinkedIn", "LinkedIn Jobs", "Search Engine", "Other", …), and "LinkedIn Jobs" did not read as a job board.
Fix (Track 88): when the saved answer matches no suggestion, `chooseSuggestion` (`packages/browser/src/handshake-executor.ts`) types each of `HEAR_ABOUT_SEARCHES` (job, board, linkedin, indeed, handshake, glassdoor, online, n/a, none, other), pools what they show, and picks with `pickListedHearAboutOption` (the candidate's tiers, never a referral, never the seeded pick); nothing fits: the field still pauses.
"LinkedIn Jobs" now reads as a job board in every list.
The run's decision keeps the saved answer as its value while the site gets the rule's pick.
These are page-failure stops, which the stop re-check skips, so they clear on a re-fill, not on `pnpm questions:recheck`.
Regressions: `pnpm test:browser-worker:fast` (`recognition-planner.test.ts`, the Track 88 how-heard test) and `pnpm test:browser:greenhouse` (`fixtures/ashby-hear-about.html`, modelled).
Live confirmation (Track 157, 2026-12-04):
Gecko Robotics runs <run id> and <run id> (2026-11-28, after the Track 88 merge <run id>) chose the Gecko how-heard type-ahead and were submitted.
The same Reliable Robotics type-ahead was chosen in every run of its other posting since 2026-11-28 (latest <run id>, 2026-11-30), and ibotta's in <run id> (2026-12-04).
No Ashby run has paused on a how-heard question since the merge.
Two holds from before the merge (Reliable Robotics <run id>, 2026-11-27; Shield AI <run id>, 2026-11-28 13:03Z) clear on a retry (`pnpm pipeline:retry --run …`), not a code change.

## Refuted causes

- The how-heard answer was not saved or not mapped. Evidence: read-only fact check 2026-11-28 and the pause text 'no suggestion matched', which chooseSuggestion in handshake-executor.ts throws after the planner chose the saved answer.
- An untagged redrawn control timed out. Evidence: stop capture of run <run id> (unfillable-field, region anchored on data-ia-control=ia-control-1, reason no suggestion matched).
