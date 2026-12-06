# Paylocity's react-widgets dropdown lists did not keep the choice

Found 2026-12-06 while triaging Paylocity run <run id> (Air Combat Effectiveness Consulting Group) for Track 184; fixed in Track 187.
Run ids are first eight characters; no saved value is recorded here.

Run <run id>'s react-widgets dropdown lists (ids `info.smsOptedIn`, `info.haveYouWorkedWithUsBefore`, `educationHistory.country.0`, `educationHistory.state.0`) paused "the site did not keep the choice", and the retry after Track 184 (run <run id>) paused the same way.

Evidence (run <run id>'s trace and stop captures, 2026-12-06):
- The picks landed: the option clicks call@2636 (`info.smsOptedIn`) and call@3482 (`info.haveYouWorkedWithUsBefore`) completed, and right after them Paylocity's console logged `SET_INFO_SECTION_VALUE` for `smsOptedIn` (a boolean true) and for `haveYouWorkedWithUsBefore` (a boolean false).
- The closed widget, as captured: `div#info.smsOptedIn[role=combobox].rw-dropdownlist` > `span.rw-dropdownlist-picker` + `div.rw-input` (the choice it shows) + `div.rw-popup-container.rw-popup-animating` > `div.rw-popup` > `ul#info.smsOptedIn__listbox[role=listbox][aria-hidden=true]` > `li[role=option]` items ("--", the chosen one with `rw-state-selected`, and the rest).
- While open, the widget names its listbox (call@1963 found its options under `[id="info.smsOptedIn__listbox"]`).

Cause: the listbox is drawn inside the widget, and two readers took the widget's whole `textContent` (the shown choice followed by every option's text) as the value it shows:
1. `chooseComboboxOption`'s `shown()` (the kept-check of an input-less `div role="combobox"`, Track 151), so `bareListShowsOption` never matched and a kept pick was reported "the site did not keep the choice".
2. The collector's `listQuestion`, so a list showing "--" read a current value made of its options.

Fix (Track 187, `packages/browser/src/handshake-executor.ts`):
- `chooseComboboxOption`'s `shown()` reads an input-less list's text outside any `role="listbox"` / `role="option"` element drawn inside it, and a lone "--" reads as no choice.
- `listQuestion` reads its shown value the same way (`textOutsideLists`), and `PICK_PLACEHOLDER` treats a lone "--" as a placeholder.

Regression: scenario (xi) in `testing-harness/browser/site-navigation-run.ts` (`pnpm test:browser:site-navigation`) against `testing-harness/browser/fixtures/paylocity-application-lists.html`: both lists read their own options with no current value, and choosing "No" on "Have you worked with us before?" is kept; on the old code the lists read a current value made of their options and the pick paused "the site did not keep the choice".

Notes:
- The SMS question ("We may use SMS during the hiring process. Do you give us permission to text you?") is decided by the candidate's text-message rule (2026-11-20, `textMessageConsentDecision`): it asks only about texts during the hiring process, so the rule chooses "Yes*", and scenario (xi) proves that pick is kept.
- Track 187's request said this opt-in is never answered Yes; AGENTS.md names only marketing and newsletter opt-ins as never accepted and the candidate's rule says Yes to texts about the application, so the rule was kept, and the manager confirmed on 2026-12-06 that the candidate's rule applies.
- During the form read, trusted clicks on these lists were intercepted by `#0citrus-modal-wrapper` and fell back to dispatched clicks; that was not a cause.

fixture: captured 2026-12-06 (the closed DropdownList's DOM from run <run id>'s stop capture, scrubbed; opening and picking modelled from that run's trace)

## Refuted causes
- The click on the option never landed (a modal over the form took the trusted clicks). Evidence: run <run id>'s trace: the option clicks call@2636 and call@3482 completed and Paylocity's reducer logged smsOptedIn true and haveYouWorkedWithUsBefore false right after them; the modal intercepted only the first read's clicks (call@1945).
