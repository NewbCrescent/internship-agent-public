# "What is your year of graduation?" and GDIT-shaped above-groups export-control questions were not answered

Run <run id> (Greenhouse) held "What is your year of graduation?" with options `2027` through `2031` as `UNMAPPED` because `GRADUATION_WORDING` in `packages/agent/src/question-mapper.ts` matched `(?:date|month and year|month\/year) of graduation` and `graduation year`, missing `year of graduation`.

Runs <run id>, <run id>, and <run id> (Workday) paused on Export Control Compliance Information (`us_person_export_controls`) with options `["Select One", "Yes, I belong to one of the above groups.", "No, I do not belong to any of the above groups."]` because `usPersonYesNoOption` (`packages/domain/src/standard-answers.ts`) did not recognize `"As of this date, are you one of the following?"`, tripped `US_PERSON_NOT_SETTLED` on the contrast clause `"\"U.S. Persons\" (including U.S. citizens) are not considered \"Foreign Persons\""`, failed to parse glued list markers (`Statesii)`, `alien)iii)`, `refugeeiv)`), and rejected `"Yes, I belong to one of the above groups."`.

Track 238 adds `year` to `GRADUATION_WORDING` (preserving Track 236 high-school/secondary-school/GED exclusions and graduation near-miss guards) and adds `aboveGroupsUsPersonOption` with `splitGluedListMarkers`, strict preamble/contrast/list/option validation, and `savedCategoryNamed` enforcement while keeping `US_PERSON_NOT_SETTLED` unweakened.

Pending live verification: re-check and continue held runs on Greenhouse (<run id>) and Workday (<run id>, <run id>, <run id>) via `pnpm questions:recheck --profile real` / live pass.

fixture: captured 2026-12-12

Live-confirmed 2026-12-12: `pnpm questions:recheck --profile real --apply` answered Q2 (`"What is your year of graduation?"`, `saved_fact`) on Genius Sports run `<run id>` and Q6 (`"Export Control Compliance Information..."`, `standard_answer`) on GDIT runs `<run id>`, `<run id>`, and `<run id>`.

## Refuted causes

- `graduationYearDecision` or `graduationTermOption` could not match bare year options `['2027'..'2031']`. Evidence: `packages/browser/src/autofill-planner.ts` (`graduationYearDecision`) already chooses single matching 4-digit year options once the mapper outputs `graduation_date`.
- `mapStandardQuestion` failed to map GDIT's Export Control Compliance Information to `us_person_export_controls`. Evidence: `mapStandardQuestion` (`packages/agent/src/standard-question-mapper.ts`) already mapped both the 300-character `label` and `fullLabel` to `us_person_export_controls`; the hold occurred inside `usPersonYesNoOption`.
