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
- Four react-widgets dropdown lists did not keep the choice: `bugs/resolved/paylocity-react-widgets-dropdown-lists-did-not-keep-the-choice.md` (fixed in Track 187).
- Address Line 1 was read as a Yes/No list: `bugs/resolved/paylocity-address-line-1-type-ahead-was-read-as-a-yes-no-list.md` (fixed in Track 187, awaiting a live run).
- Desired Salary Type is held by rule.
- The stale question-memory answers keyed to the glued labels stay as saved (they are the candidate's answers).

## Update 2026-12-06 (Track 187)

Live result (run <run id>, the retry after Track 184): the labels read "Country" and "State" with nothing glued, and the address Country was kept ("The site already shows this value") with no key typed into it.
The address State paused again: "no suggestion matched" for the saved region.

Cause (run <run id>'s trace and screencast, and Paylocity's public public-apply bundle read 2026-12-06):
1. Paylocity's State is not react-select: the bundle draws it with Paylocity's own Select ("citrus" `InputSelectBase`), searchable, with `portal: true`.
2. Its options are labelled by USPS code (`{label: "AL", name: "Alabama", value: "AL"}`, …) and searched by label, so typing a full state name finds nothing; the screencast shows the open State list with the single row "No Results Found", also for the lowercase name.
3. Its list is a `div role="list"` with id `<input id>-dropdown-list-container`, drawn into the page body; its rows are `div role="listitem"` with ids `<input id>-select-row-<n>` and the label as title, selected on mousedown; an empty search shows one "No Results Found" row with no role and no id.
4. So no suggestion source read anything: Track 184's react-select sources look for react-select ids near the input or `role="option"` items (trace calls 2736 to 2912 found nothing).
Track 184's react-select model and its "abbreviation" refuted entry were wrong for Paylocity's State; that entry is withdrawn below.
Country's list uses full names, so Country works by name.

Fix (Track 187, `packages/browser/src/handshake-executor.ts`):
- `suggestionsFor` also reads the `role="listitem"` rows of `#<input id>-dropdown-list-container` (page-wide, since the list is portaled), and its page-wide listbox source skips listboxes marked `aria-hidden="true"`.
- `chooseSuggestion`: a State type-ahead (labels such as "State", "U.S. State", "State/Province") whose value finds no suggestion searches the value's other form (`usStateAlternate`: the code for a name, the name for a code) and takes only the suggestion equal to it (`matchSuggestion`, never a guess).
- After a pick from that list, the pick counts as kept once the list is gone and the box (its input, or a single value beside it) shows the picked text.

Regression: scenario (xi) in `testing-harness/browser/site-navigation-run.ts` (`pnpm test:browser:site-navigation`) against `testing-harness/browser/fixtures/paylocity-application-lists.html`: State (USPS-code rows in a body-level `role="list"`) is picked by the state's code for a saved region planned as the full name, and with that state not offered (`?states=short`) it is left unfilled ("no suggestion matched"), never guessed.

fixture: modelled (Track 184: react-select reconstructed from run <run id>; Track 187: Paylocity's own Select modelled from its public bundle read 2026-12-06 and run <run id>'s trace and screencast; the open list's DOM was not captured)

Resolved once a live Paylocity run picks State (labels and Country were confirmed live in run <run id>).

Confirmed live 2026-12-06: run <run id> (job <run id>, retried at 21:40:35Z after Track 187's merge <run id>, run started 22:07:44Z) kept the address Country and picked the address State from the suggestion list; its pauses list only "Desired Salary Type" (held by rule) and "Did you Graduate?", and the stop capture at 22:07:44Z shows State holding the picked USPS code.

## Refuted causes
- The saved answers were not used because the glued labels were not recognized. Evidence: run <run id>'s trace typed the saved value into Country (call@870); question memory held answers keyed to the glued labels, created 01:05Z before the run.
- Paylocity's Country and State are react-select type-aheads whose options carry react-select-<instance>-option-<n> ids near the input (Track 184's model). Evidence: Paylocity's public public-apply bundle (read 2026-12-06) draws State with its own Select (portal: true, rows role="listitem" id "<input id>-select-row-<n>", options labelled by USPS code), run <run id>'s lookups by react-select ids found nothing (trace calls 2736 to 2912), and its screencast shows that list open with "No Results Found".
