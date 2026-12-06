# Paylocity's Country and State type-aheads glued their shown value to the label and found no suggestions

Found 2026-12-06 (board blockers ba8b16cef45 "countryunited states" and ba016990229 "stateselect a state", both "saved answer not used"; one Air Combat Effectiveness Consulting Group application, Paylocity run <run id>).
Run ids are first eight characters; no saved value is recorded here.

Cause (run <run id>'s trace and stop evidence):
1. Country and State are react-select type-aheads drawn without a `classNamePrefix`: a text input with `aria-autocomplete="list"`, emotion classes (`css-…`), ids `public-site-address-country` and `public-site-address-us-state`, no role, no `aria-controls`, and no `select__*` classes.
2. Paylocity's address labels wrap their control (`label[for]` holding a span with the label text and a div with the control, as the captured Address Line 1 region shows), so `labelFor` read the label's whole text: the span and the react-select's shown single value ("United States") or placeholder ("Select a state"), joined with no space.
3. The saved answers were used: question memory held answers keyed to the glued labels, and the planner typed the saved value into Country (trace call@870).
   The failure was the suggestion lookup: react-select names its options `react-select-<instance>-option-<n>` with its own instance id, not the input id, and its options carry no `role="option"`, so every source `suggestionsFor` queried returned nothing ("no suggestion matched") while the screencast shows the country menu open right above the control.
4. A pick would still have failed: the kept-check looked for a `select__control` single value, then the input's value, which react-select always leaves empty ("the site did not keep the suggestion").
5. The collector's react-select branch needs `select__input` or a react-select `aria-describedby`, so the input was read as a plain type-ahead with no current value, and the planner's keep rule for a Country already showing the profile country never applied.

Fix (Track 184, `packages/browser/src/handshake-executor.ts`):
- A label that holds its own control reads only its text outside the branch holding the control (or its whole text when nothing is outside it), so the labels read "Country" and "State" (`labelTextAround` in `labelFor`, for `label[for]` and a wrapping label).
- A react-select type-ahead reads the `single-value` / `singleValue` element within four ancestors of its input (stopping at an ancestor holding another input, list, or text area) as its current value, so the planner keeps a Country already showing the profile country.
- `suggestionsFor` also reads `[id^="react-select-"][id*="-option-"]` options within six ancestors of the input; matching stays `matchSuggestion` (exact or unique, never a guess).
- After a pick, the kept-check still reads Greenhouse's `select__control` single value first, then the single value within four ancestors, then the input value.

Regression: scenario (ix) in `testing-harness/browser/site-navigation-run.ts` (`pnpm test:browser:site-navigation`) against `testing-harness/browser/fixtures/paylocity-address-type-aheads.html`: the labels read "Country", "State", and "City"; Country is kept with no key typed; State picks the one matching suggestion; and with that state not offered (`?states=short`) State is left unfilled ("no suggestion matched"), never guessed.

Not fixed here (the same run's other open pauses, so this application still pauses after Track 184):
- Four react-widgets dropdown lists did not keep the choice: `bugs/open/paylocity-react-widgets-dropdown-lists-did-not-keep-the-choice.md`.
- Address Line 1 was read as a Yes/No list: `bugs/open/paylocity-address-line-1-type-ahead-was-read-as-a-yes-no-list.md`.
- Desired Salary Type is held by rule.
- The stale question-memory answers keyed to the glued labels stay as saved (they are the candidate's answers).

fixture: modelled (react-select markup and behaviour reconstructed from run <run id>'s trace logs and screencast and the captured Address Line 1 region; the menu DOM was not captured)

Resolved once a live Paylocity run keeps Country and picks State.

## Refuted causes
- The saved answers were not used because the glued labels were not recognized. Evidence: run <run id>'s trace typed the saved value into Country (call@870); question memory held answers keyed to the glued labels, created 01:05Z before the run.
- The option list offered no exact match (an abbreviation or a longer name). Evidence: no option was ever read: every suggestion source returned [] (trace calls 876, 882, 884), while the screencast shows the open country list.
