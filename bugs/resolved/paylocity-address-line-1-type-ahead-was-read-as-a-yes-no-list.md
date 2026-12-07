# Paylocity's Address Line 1 type-ahead was read as a Yes/No list

Found 2026-12-06 while triaging Paylocity run <run id> (Air Combat Effectiveness Consulting Group) for Track 184; fixed in Track 187, awaiting a live run.
Run ids are first eight characters; no saved value is recorded here.

Run <run id> recorded "Address Line 1" as a select with the options "--, Yes*, No", and the retry after Track 184 (run <run id>) did the same.
Its captured region is a text `input role="combobox"` with `aria-autocomplete="list"` and `aria-controls="public-site-address-address-1-autocomplete-list"` inside a `label[for]` that wraps it.

Cause (run <run id>'s trace, 2026-12-06):
1. The input is read as a bare ARIA list, so `readAriaListOptions` opened it while the form was read.
2. Its own suggestion list is drawn only once there are suggestions: the list its `aria-controls` names held no option (call@1993).
3. The page-wide fallback then took "the one visible `role="listbox"`": the lookup call@2007 resolved `ul#info.smsOptedIn__listbox[aria-hidden="true"]`, the SMS question's react-widgets list, just closed but still drawn (`rw-popup-animating`).
4. In Paylocity's public bundle (read 2026-12-06), Address Line 1 is a text field with an autocomplete list (`#<id>-autocomplete-list`, items `#<id>-autocomplete-item-<n>`); typing sets Line 1 to the typed text, and a picked suggestion sets Line 1 to the suggestion's whole text.

Fix (Track 187, `packages/browser/src/handshake-executor.ts`):
- `readAriaListOptions`: the page-wide listbox is never one marked `aria-hidden="true"` (or inside such an element) or drawn inside a `role="combobox"` element, and an editable `aria-autocomplete` type-ahead naming a list that is not on the page has no page-wide fallback, so Address Line 1 reads as a text type-ahead.
- `suggestionsFor`: the page-wide suggestions skip listboxes marked `aria-hidden="true"`.
- `chooseSuggestion`: a plain-text street type-ahead (not react-select, not an Oracle list) takes the typed saved street, never a suggestion, when the box still shows it after the agent leaves it.

Regression: scenario (xi) in `testing-harness/browser/site-navigation-run.ts` (`pnpm test:browser:site-navigation`) against `testing-harness/browser/fixtures/paylocity-application-lists.html`: Address Line 1 reads as a text type-ahead with no options and keeps the typed street with no suggestion picked; on the old code it read as a select with the SMS list's options and paused.

fixture: captured 2026-12-06 (the Address Line 1 region and the react-widgets list from run <run id>'s stop captures, scrubbed; the suggestion list and the typed text being kept modelled from Paylocity's public bundle)

Resolved once a live Paylocity run keeps the typed street in Address Line 1.

Confirmed live 2026-12-06: run <run id> (job <run id>, retried at 21:40:35Z after Track 187's merge <run id>, run started 22:07:44Z) read Address Line 1 as a type-ahead and filled it from the profile, not as a select; its pauses list only "Desired Salary Type" (held by rule) and "Did you Graduate?", and the stop capture at 22:07:44Z shows Address Line 1 kept.

## Refuted causes
- The options came from the address box's own suggestion list. Evidence: run <run id>'s trace: the box's aria-controls list held no option (call@1993) and the lookup that followed resolved the closed info.smsOptedIn__listbox (call@2007).
