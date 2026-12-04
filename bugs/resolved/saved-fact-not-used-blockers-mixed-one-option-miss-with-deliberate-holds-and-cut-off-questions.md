# Saved-fact-not-used blockers mixed one option miss with deliberate holds and cut-off questions

The application scoreboard listed six "needs a fix" blockers on 2026-12-03 whose saved fact existed at the pause's scope: b12ab004497 "saved fact not used: us_person_export_controls" (7 applications: CARIAD, General Dynamics Information Technology, Oceaneering, Toyota Research Institute, Trimble), b0f34511bf3 "saved fact not used: authorized_to_work" (CARIAD), b5700bfea08 "saved fact not used: willing_to_relocate" (General Dynamics Information Technology), b923f004919 "saved fact not used: holds_security_clearance" (Mach Industries), baf697a59aa "saved fact not used: work_arrangement" (Commonwealth Fusion Systems, Neuralink) and be59e6ebf28 "saved fact not used: conflict_of_interest" (Oceaneering).

Per stop (stored wording and options, read read-only):

- CARIAD <run id> (Greenhouse), authorized_to_work country:US, select "Are you authorized to work in the United States?" with "Yes, I am authorized to work in the U.S. without restriction.", "Yes, I am authorized to work in the U.S. with sponsorship (e.g., visa sponsorship)." and "No, I am not authorized to work in the U.S.".
  Cause: an option-matcher miss. `citizenSettles` (`packages/domain/src/fact-options.ts`) rejected the first option because the restriction word in `CITIZEN_DENIES` matched "without restriction", although "unrestricted" was already accepted.
- General Dynamics Information Technology <run id> (Workday), willing_to_relocate country:US, select "Are you willing to relocate?" with "Select One", "Yes, US or Non US", "Yes, US only", "Yes, Non US only", "Maybe, will consider", "No".
  Cause: a correct hold without a named reason; the Yes options differ on moving abroad or one place only, which the saved relocation answer does not settle.
- Mach Industries <run id> (Greenhouse), holds_security_clearance global, select "Active Security Clearance(s)?" with clearance levels, "Expired Clearance", "Never held a clearance" and "Do not wish to disclose".
  Cause: a correct hold (Track 83 never picks an option saying more than none) without a named reason.
- Commonwealth Fusion Systems <run id> (Lever), work_arrangement global, radio "Most positions require the intern to be onsite at one of our locations. Will you be available to work onsite for the duration of the internship?" with four Yes options naming different sites and "No- I cannot work onsite".
  Cause: a correct hold without a named reason; which site is a preference.
- Neuralink <run id> and <run id> (Greenhouse), work_arrangement global, select "Which onsite location would you like to apply to?" with two cities and "No preference".
  Cause: a mis-mapping; the on-site branch of `packages/agent/src/question-mapper.ts` mapped a which-location question to work_arrangement.
- The export-control questions of CARIAD <run id>, General Dynamics Information Technology <run id>, Oceaneering <run id>, Trimble <run id> and <run id>, and Toyota Research Institute <run id> and <run id>, and Oceaneering <run id>'s conflict-of-interest question.
  Cause: every stored label is clipped at the 300-character label limit and the words that decide the answer lie past the clip (`bugs/open/long-accuracy-certifications-on-workday-text-boxes-are-read-clipped.md`), so no mapping or option fix can settle them safely.

Fixed in Track 149:

- `citizenSettles` reads "without restriction(s)" and "with no restriction(s)" as "unrestricted" before the denial checks (`UNRESTRICTED_PHRASE`); a time limit, "with restrictions" and a leading "No restrictions" still never qualify.
- `savedFactOptionHold` (`packages/domain/src/saved-fact-holds.ts`) names three more holds: relocation Yes options that differ on moving abroad or one place only, a clearance list without a single plain none option (`clearanceListWithoutPlainNone` in `packages/domain/src/standard-answers.ts`), and several Yes options of an on-site question.
- The on-site branch of the question mapper leaves which-location questions unmapped (`WHICH_PLACES`).
- `isClippedLabel` (`packages/domain/src/browser.ts`) is shared by the stop re-check and the board, and the board files a clipped pause with an unused saved fact as the "needs a fix" blocker "question read cut off: <key>" (`clipped-question` in `packages/agent/src/pipeline-scoreboard.ts`).

Regressions: `testing-harness/domain/saved-fact-not-used-track149.test.ts` (`pnpm test:domain`) and `testing-harness/agent/saved-fact-not-used-track149.integration.test.ts` (`pnpm test:memory`); one assertion of `testing-harness/agent/saved-fact-holds-track124.integration.test.ts` now expects the clipped office stops' "question read cut off" blocker.

fixture: captured 2026-12-03 (stored pause labels and options read read-only from the real workspace; CARIAD's full export-control wording and authorization options from its public Greenhouse job board API; the tests use fictional names and places)

## Refuted causes

- The saved facts were missing, revoked, or not reusable. Evidence: read-only candidate_facts listing 2026-12-03 (all seven keys current, user-sourced, auto reuse).
- The stops predate Track 124 and a plain `questions:recheck` would settle them. Evidence: CARIAD <run id> and GDIT <run id> were planned on 2026-12-03 under Track 124's rules and still paused without `heldByRule`; the new regressions fail on the pre-Track-149 code.
- CARIAD's export-control question asks U.S.-person status. Evidence: its public Greenhouse question (2026-12-03) asks whether the candidate is willing to provide information to comply with export control and sanctions regulations, after the 300-character clip.
- A mapping or option fix can settle the clipped export-control and conflict-of-interest stops. Evidence: the stored labels of CARIAD <run id>, GDIT <run id>, Oceaneering <run id> (two), Trimble <run id> and <run id>, and TRI <run id> and <run id> are 299–300 characters, and what they ask (sanctions, "the above groups", dual citizenship per Track 124's trace, a selection-criteria acknowledgment) lies past the clip.
