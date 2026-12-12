# Relocation statement lists and a start date before the saved window were filed as saved facts not used

Board blockers b5700bfea08 ("saved fact not used: willing_to_relocate", IDT runs <run id>, <run id>, and <run id>), baf697a59aa ("saved fact not used: work_arrangement", Axon run <run id>), and bb1e46ace6d ("saved fact not used: available_start_date", Mercury run <run id>).
IDT (Pinpoint) held on the select "If you do not currently live within commuting distance of the IDT office for this position, are you willing to relocate?" with options: Select... | I currently live within commuting distance of the IDT office for this position. | I am willing to relocate. | I am not willing to relocate.
Its pause suggested scope country:US and read "The remembered answer is "Yes", which is not among the options", not held by rule.
Axon (Greenhouse) held on the select "Are you able to work full-time on-site (Seattle or Boston)?" with options: I am located near an office hub | I am open to relocation with assistance | I am looking for remote only.
Mercury (Greenhouse) held on the Yes/No "Are you available to start the internship on May 10th, 2027 and commit to full-time work (40 hours per week) for 12-16 weeks?"; the saved availability starts on 2027-05-15.
Cause (IDT): for a saved `willing_to_relocate` Yes the planner's option chain ended in `savedYesNoOption` (`packages/domain/src/fact-options.ts`), which picks only a bare or leading "Yes" (or "Yes … relocate") option, and this list has no Yes or No option; `relocationOption` serves only the own-expense key and `onSiteRelocationOption` needs a leading "Yes".
Cause (Axon): `onSiteRelocationOption` needs a leading "Yes" and refuses options naming assistance, and the work-arrangement Yes/No rule needs a leading Yes or No.
Cause (Mercury): Track 98's `internshipTermAnswer` refuses the question (it also asks full-time work and weeks), and May 10 lies before the saved start, so a Yes is not entailed and a No is never chosen; no hold rule named it, so the board filed it as a saved fact not used.
Fix (Track 211): `relocationStatementOption` (`packages/domain/src/on-site-relocation.ts`) returns a list's one relocation statement when no offered option leads with Yes or No and every other option only says the candidate lives nearby, works remotely, or will not relocate.
The planner (`packages/browser/src/autofill-planner.ts`) chooses it for a saved `willing_to_relocate` Yes, or a saved `work_arrangement` Yes with a saved U.S.-wide relocation Yes, when the saved address's state differs from every posting place's state (`mayLiveNearPosting`); otherwise, with a living-nearby option offered, it holds the question by rule.
For IDT the saved address's state differs from the posting's (New Jersey and Virginia), so "I am willing to relocate." is chosen; "not willing" is false and "within commuting distance" is not stated by any saved answer.
For Axon "I am open to relocation with assistance" is chosen, since an unconditional willingness to relocate entails willingness with assistance; "remote only" is false and "near an office hub" is not stated.
`startOnDateOutsideWindow` (`packages/domain/src/term-availability.ts`) and `savedFactOptionHold` (`packages/domain/src/saved-fact-holds.ts`) hold a start-on-a-date question whose every stated date lies outside the saved availability, with a fixed sentence that never repeats the saved date.
Mercury is genuinely new information and stays the candidate's question, now held by rule rather than filed as a saved fact not used.
Decision rule: deterministic, no model; a statement is chosen only when strictly entailed by the saved answers and exactly one offered option qualifies; whether the candidate lives within commuting distance is never derived.
Keys read (types only): willing_to_relocate (boolean, country:US or the resolved scope), work_arrangement (boolean, global), available_start_date and available_end_date (dates), the profile's address region (text), and the posting places (text).
Regressions: `testing-harness/domain/relocation-statements-track211.test.ts` (`pnpm test:domain`), `testing-harness/browser-worker/relocation-statements-track211.test.ts` (`pnpm test:browser-worker:fast`), and `pnpm test:browser:site-navigation` scenario (xii).
Docs: `docs/technical/10-candidate-memory-policy/141-relocation-statement-lists-and-start-dates-outside-the-saved-window-track-211-2026-12-11.md`.
Pending live verification: a retry of the three IDT runs (their other stops name Pinpoint's hidden list copies), and the manager's `pnpm questions:recheck --profile real` for Axon run <run id> and Mercury run <run id>.

fixture: captured 2026-12-11 (the stored pause labels and options of the four runs, read read-only; the tests use a fictional company and dates)

Live-confirmed 2026-12-12: IDT runs <run id>, <run id>, and <run id> all chose `willing_to_relocate` (`country:US`) on Pinpoint's relocation statement list; Axon run <run id> settled `"Are you able to work full-time on-site (Seattle or Boston)?"` (`status: answered`); Mercury run <run id> holds `"Are you available to start the internship on May 10th, 2027..."` as `heldByRule: true`.

## Refuted causes

- The relocation question's other parts (the commuting condition, the office) held it. Evidence: relocationQuestionParts reads 'If you do not currently live within commuting distance …' as the Track 83 conditional form and the pause text is the planner's 'not among the options', not a part hold.
- The saved relocation Yes did not cover the posting's scope. Evidence: the pause's suggestedScope is country:US and the posting places are in New Jersey and Virginia.
- The AI review vetoed the answer. Evidence: the planner's 'not among the options' pause comes before the review; Axon's and Mercury's span records read 'model: new information', verifier not_run.
- No rule reads a stated start date. Evidence: Track 98's internshipTermAnswer reads it and refuses because the question also asks full-time work and weeks and May 10 lies before the saved start.
