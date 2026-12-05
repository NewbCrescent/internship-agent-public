# Saved export-control, clearance, graduation, and current-employment answers did not pick their options

The application scoreboard listed five "needs a fix" blockers on 2026-12-05 whose saved fact existed at the pause's scope: b12ab004497 "saved fact not used: us_person_export_controls" (Crane Co., Starfish Space), bff46379f9f "question read cut off: us_person_export_controls" (Trimble), b0ef4b6d2aa "saved fact not used: graduation_date" (Activision Blizzard), b923f004919 "saved fact not used: holds_security_clearance" (Parsons) and b7dcfe93bcd "saved fact not used: previously_worked_here" (Tactile Medical).

Per stop (stored wording and options, read read-only; saved values are referred to by key only):

- Crane Co. <run id> (Workday), us_person_export_controls global, select "Select One | Yes | No"; the whole text was kept: an ITAR/EAR notice saying the listed categories (U.S. citizen, naturalized citizen, permanent resident, asylee, refugee) may access export-controlled data without a license, with the list items glued ("Citizen2.", "issuanceWill"), ending "Will you need an export license to access or be exposed to export-controlled data?".
  Cause: an option-matcher miss; no rule answered an inverted "will you need an export license?" question, and `usPersonYesNoOption` only ever picks Yes.
  The saved status names a category the question lists.
- Starfish Space <run id> (Ashby), us_person_export_controls global, radio Yes/No; the whole text was kept: "… Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual as defined by 8 U.S.C. 1324b(a)(3), or eligible to obtain the required authorizations from the U.S. Department of State?".
  Cause: an option-matcher miss; `US_PERSON_ASKED` did not read a question listing the categories it accepts.
  The saved status names a category the question lists.
- Activision Blizzard <run id> (Workday), graduation_date global, select "Graduation Year" with "Select One", year-first terms from "2032 Fall" down to "2024 Spring", and "Before 2024".
  Cause: an option-reader miss; `baseTermMonths` read only season-first terms ("Spring 2028"), so only "Before 2024" was readable.
  The saved date's year and season are offered.
- Parsons <run id> (Workday), holds_security_clearance global, select "Do you currently hold a US Security Clearance?" with "Yes, Currently Active", two "No, Currently Inactive (…)" options and "No, Never have held a Security Clearance".
  Cause: the saved No alone does not pick among three No options; the candidate also saved security_clearance_ever_held, which settles the never-held option, but no rule combined the two, and the clearance readers did not read "inactive" or "never have held".
- Tactile Medical <run id> (Greenhouse), previously_worked_here, select "Are you currently an employee or contractor at Tactile Medical?" with "Current Employee | Current Contractor | Neither".
  Cause: an option-matcher miss; `sentenceYesNoOption` knew only a "No…" option or one negated sentence, not "Neither".
  The scope is correct: the mapper reads company scope, no company-scoped answer exists for this company, and the global answer is the designed fallback.
- Halcyon Orbital <run id> and <run id> (Lever), radio Yes/No; the clipped label (no question mark) maps us_person_export_controls while the whole text ("… Are you a U.S. Person or eligible to obtain the required authorizations from the U.S. Department of State?") maps the derived us_person Yes/No.
  Cause: `reconcileFullQuestion` made any key disagreement AMBIGUOUS, although both keys read the same saved status.

Fixed in Track 177:

- `exportLicenseOption` and `asksExportLicenseNeed` (`packages/domain/src/standard-answers.ts`): the exact "No" of a license-need question whose own text exempts the listed categories, for a saved status naming one; `usPersonYesNoOption` never answers a license-need question, and `savedFactOptionHold` holds one by rule when nothing is picked.
- `US_PERSON_LISTED` in `usPersonYesNoOption`: a question listing the U.S.-person categories it accepts takes Yes for a saved category it names.
- `YEAR_FIRST_TERM` in `baseTermMonths` (`packages/domain/src/fact-options.ts`): "2028 Spring" reads as "Spring 2028".
- `clearanceNeverHeldSettles` (`packages/agent/src/saved-answers.ts`) sets `neverHeldClearance` in `resolveFields`, and the planner picks `neverHeldClearanceOption`; without the companion answer, `clearanceNoOptionsDifferOnHistory` holds the list by rule; "inactive" and "never have held" are read.
- `employmentNeitherOption` in `sentenceYesNoOption`: a saved No to previous employment picks the one "Neither" or "None of the above" of an employment-relation list.
- `reconcileFullQuestion` (`packages/agent/src/candidate-service.ts`) treats us_person and us_person_export_controls at the same scope as one saved fact.

Correct holds (no code change):

- Trimble <run id>: its label is clipped and kept no whole text, but the same Workday field on the sibling Trimble run <run id> kept it, and it asks for a U.S. citizen "without dual citizenship"; the mapper reads it AMBIGUOUS and no saved fact settles dual citizenship, so it is genuinely new information and stays held (as does <run id>).
  The board's "question read cut off" blocker bff46379f9f for <run id> stays until a continue re-reads the page.

Pending live verification: `pnpm questions:recheck --profile real --apply` settles Crane <run id>, Starfish <run id>, Activision <run id>, Parsons <run id>, Tactile <run id>, Halcyon Orbital <run id> and <run id>.

Regressions: `testing-harness/domain/saved-facts-unused-track177.test.ts` (`pnpm test:domain`) and `testing-harness/agent/saved-facts-unused-track177.integration.test.ts` (`pnpm test:memory`); both fail on the pre-Track-177 code.

fixture: captured 2026-12-05 (stored pause labels, full texts, and options read read-only from the real workspace; the tests use fictional names and values)

## Refuted causes

- The saved facts were missing, revoked, or not reusable. Evidence: read-only candidate_facts listing 2026-12-05 (all five keys current, user-sourced, auto reuse, at the pauses' scope).
- Tactile Medical's stop is a scope mismatch (previously_worked_here is company-scoped). Evidence: the mapper maps company scope "tactile medical", no company row exists for it, the global answer is the designed fallback (`packages/agent/src/candidate-service.ts`) and no saved Yes names this company; the miss is the "Neither" option.
- Crane's and Starfish's questions were read cut off. Evidence: both pauses keep a fullLabel under 4,000 characters not ending in "…"; label and whole text map the same key (DeterministicQuestionMapper, scratch run 2026-12-05).
- A widget the filler cannot drive. Evidence: all six are plain select or radio lists with their options read; the planner paused before any fill ("not among the options").
- Activision's saved graduation date is not offered. Evidence: its year appears as "<year> Spring" and "<year> Fall"; `baseTermMonths` read only season-first terms (the new regression fails on the old code).
- A mapping or option fix can settle Trimble <run id>. Evidence: the same Workday field on Trimble <run id> kept the whole text, which asks for a U.S. citizen "without dual citizenship"; the mapper reads it AMBIGUOUS and no saved fact covers dual citizenship.
