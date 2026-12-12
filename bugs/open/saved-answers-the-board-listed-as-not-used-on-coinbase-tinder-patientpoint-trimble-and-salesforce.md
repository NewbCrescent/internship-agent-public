# Saved answers the board listed as not used on Coinbase, Tinder, PatientPoint, Trimble, and Salesforce

The application scoreboard of 2026-12-12 listed these held runs as "saved fact not used"; each stop was read read-only from the real workspace (saved values withheld here).

- Coinbase (board blocker b5716c02445, Greenhouse run <run id>): select "Are you a current government official or were you a government official in the last five years (e.g., employee of a government agency or a government owned/controlled company, holder of public office or a civil service position)?" (No, I am not a current or former Government Official | Yes, I am a current Government Official | Yes, I am a former Government Official). A current saved question-memory answer with the identical question key (option kind, saved 2026-12-05 from the candidate's statements) is exactly one offered option.
- Tinder (bd61c1cd2ae, Lever run <run id>): radio whose whole text asks whether the candidate can work in the SF or NYC office 3 days a week and says "Please select the best option below", with a no-relocation-support and no-housing note (San Francisco | Prefer Palo Alto, California | None of these); suggested key willing_to_relocate_at_own_expense at country:US, not held by rule.
- PatientPoint (b0ef4b6d2aa, Greenhouse run <run id>): select "Are you currently pursuing a bachelor’s or master’s degree in with an anticipated graduation date of June 2028 or earlier?" (Yes | No); the site left the field of study blank; suggested key graduation_date, not held by rule.
- Salesforce (b38968bb2b2, Workday run <run id>): the My Experience field-of-study stop.
- Trimble (bff46379f9f, run <run id>): an export-control stop whose label is clipped at 300 characters.

Causes:
- Coinbase: `governmentServiceQuestion` (`packages/agent/src/standard-question-mapper.ts`) returns AMBIGUOUS for this wording ("government owned/controlled" is a held part), and `resolveFields` (`packages/agent/src/browser-orchestrator.ts`) consults question memory only for UNMAPPED questions, so it held the stop with no saved fact. The answer was saved while the mapper still returned UNMAPPED; Tracks 162 and 165 later made it AMBIGUOUS and shadowed it.
- Tinder: the hold is correct (both city options are true under the saved relocation answers; which office is best is the candidate's preference), but `applicationChoiceFactKey` (`packages/domain/src/saved-fact-holds.ts`) recognized only "select the best office location", so the stop was not held by rule and the board filed it as a saved fact not used.
- PatientPoint: the hold is correct (no saved answer says the candidate's field is the one meant), but no rule said so, so the board filed it as a saved fact not used.

## Fix (Track 226)

A held government-service question about the candidate alone (asked directly, not open, not negated, naming no relative, spouse, household, other person, or this employer, not about applying or plans) is AMBIGUOUS with `answeredByWording: true`, and `resolveFields` then reads the candidate's saved answer to that exact wording, only when the label is the whole question (`wholeQuestionLabel`), never a recorded wording or the AI review; the planner uses it only when it is exactly one offered option.
`applicationChoiceFactKey` also reads "select the best option below" after "work in our office", so Tinder's stop is held by rule.
`savedFactOptionHold` holds a graduation question naming a degree whose field is blank (`DEGREE_FIELD_BLANK`), so PatientPoint's stop is held by rule.
The technical note is docs/technical/10-candidate-memory-policy/143 (Track 226).

Correct holds (the candidate answers them): Tinder's office choice, PatientPoint's blank-field degree question, and Trimble's export-control question.

Open:
- Salesforce <run id>: needs evidence. `tagSections` found no education section on My Experience (the Track 184 class), and the run's traces are gone. Manager action: continue or retry the run with its trace kept (`pnpm run:evidence --run <id>`) to capture the education section's title and markup; a follow-up track then extends `tagSections`.
- Trimble <run id>: continue or restart the run so its page is re-read with the whole text, or cancel it if job <run id> duplicates <run id>. Candidate question (a statement of fact, never inferred): "Do you hold citizenship of any country other than the United States (dual citizenship)?" (Trimble runs <run id>, <run id>, <run id>, <run id>).

Regressions: `testing-harness/agent/held-question-corpus-track226.test.ts` (semantic-question-mapping), `testing-harness/agent/saved-answers-unused-track226.integration.test.ts` (memory-resolution), `testing-harness/browser-worker/saved-answers-unused-track226.test.ts` (browser-worker-contracts), all registered through `testing-harness/manifest.d/track-226.mjs`, and `testing-harness/domain/saved-fact-holds-track226.test.ts` (`pnpm test:domain`).

Pending live verification (the manager runs these after merge):
1. `pnpm questions:recheck --profile real` (dry run), then with `--apply`: Coinbase <run id>'s government question is answered from the saved answer; Tinder <run id> and PatientPoint <run id> are refreshed to held by rule.
2. `pnpm pipeline:scoreboard --profile real --no-save`: b5716c02445, bd61c1cd2ae, and b0ef4b6d2aa are gone or moved to "needs the candidate".

fixture: captured 2026-12-12 (stored pause labels, full texts, and options read read-only from the real workspace; the tests use fictional names and values)

## Refuted causes

- Coinbase: the saved answer was missing, revoked, or not an offered option. Evidence: read-only candidate_question_answers on 2026-12-12 (current, option kind, identical question key) and run <run id>'s stored options.
- Coinbase: a reuse blocker (`questionReuseBlocked`) refused the label. Evidence: `questionSaveBlocker` returns null for the label (scratch run 2026-12-12).
- Tinder: one office option is strictly entailed. Evidence: the saved U.S.-wide relocation Yes makes both city options true, and "None of these" contradicts it.
- PatientPoint: the saved graduation date or enrollment settles it. Evidence: the question names a degree with a blank field ("degree in with"), so no saved answer says the candidate's field is the one meant.
- Salesforce: no saved field of study. Evidence: question memory "field of study" is current and the run's own pause quotes the profile field (Track 184's refuted cause holds again); the miss is the reader (no history decision on run <run id>).
- Trimble: a mapping or option fix can settle run <run id>. Evidence: Track 177 (sibling run <run id>'s whole text asks about dual citizenship; the mapper returns AMBIGUOUS); re-confirmed on <run id> and <run id> on 2026-12-12.
