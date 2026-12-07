# Oracle City and Postal Code lists showing fewer than 500 rows were not searched by typing

Found 2026-12-07 (Track 197) on Lazard's Oracle Cloud HCM Candidate Experience form (job <run id>, "2027 AI Engineer Summer Internship"), run <run id>, which paused needs-input at 2026-12-07T12:05Z (stop capture folder `stop-evidence/2026-12-07T12-05-00-664Z-217bbef3-…-unanswerable-question`).
Run ids are the runs' first eight characters; no saved value, chosen option, or answer is recorded here.

The page's address block ("This block contains dependent drop-down lists…") draws Country, Address Line 1 (Oracle Maps' `cx-select-input--auto-suggest`), Address Line 2, City, State, and Postal Code, in that order, with no County.
City, State, and Postal Code are editable `input.cx-select-input` boxes named `city`, `region2`, and `postalCode` (`role="combobox"`, `aria-haspopup="grid"`).
City rows read "<City>, <ST>" ("Aaronsburg, PA", "Abbeville, AL", …) and Postal Code rows "<ZIP>, <City>, <ST>" ("00501, Holtsville, NY", …).
City (`city-35`) and Postal Code (`postalCode-37`) paused with the plain-list question ('Your profile says "…" for "City", which is not one of its options. Which option should be chosen?'), while State (`region2-36`) was chosen.
The pause records hold 357 City rows (from "Aaronsburg, PA" to "Algoma, WI") and 481 Postal Code rows (from "00501, Holtsville, NY" to "01749, Hudson, MA"): the start of Oracle's catalogue, never the saved place.

Causes:
1. `collectControls` (`packages/browser/src/handshake-executor.ts`) made an editable Oracle `cx-select-input` list a type-ahead only when it showed 500 options on opening (Track 103), so lists showing fewer distinct rows became plain lists and the planner matched only the rows read.
2. The planner typed a City type-ahead with the profile state only when its rows had three or more comma-separated pieces (`geographyCity`, `packages/browser/src/autofill-planner.ts`), so a "<City>, <ST>" list would have typed the city alone and matched by name only.
3. `chooseSuggestion` fell back to the one row starting with the typed first piece on every Oracle geography list, so a City row naming the same city in another state could have been picked.

Fix (Track 197, awaiting live confirmation):
- An Oracle `cx-select-input` named `city` or `postalCode` (not Oracle Maps' auto-suggest box) is a type-ahead however many rows it shows on opening; State and County lists keep the 500-row rule.
- A City type-ahead whose rows read "<City>, <ST>" is typed and matched as "<City>, <ST>" with the profile state.
- Only a ZIP list (named `postalCode`) falls back to the one row starting with the typed piece; a City or County row must match the whole value.

Regressions: the "(Track 197)" geography case in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), and scenarios (37) and (38) of `testing-harness/browser/oracle-apply-run.ts` (`pnpm test:browser:oracle-apply`) on `oracle-ce-address.html`'s `__LAYOUT__=flat` mode: (37) picks the saved city's and ZIP's rows (fails on the old code, which paused both as plain lists), and (38) never picks a City row naming another state (fails without the ZIP-only fallback).

Not investigated: the earlier run <run id> (2026-12-03) on the same posting recorded no address-block decision at all, though the block's text is in its capture.

Confirmed live 2026-12-07 (merge <run id>; real DB, read-only): job <run id> was retried after the fix at 14:54:43Z, and its new run <run id> (created 15:04:29Z) chose city-34 and postalCode-36 by typing into the suggestion list and picking the matching row, recorded no pause, was approved by the auto-submit policy at 15:04:30Z, and is now submitted.

fixture: modelled (block layout, names, classes, and row shapes from run <run id>'s stop capture and pause records, read read-only 2026-12-07; why Oracle showed fewer than 500 rows was not captured, and the fixture models it as identical texts collapsed; place names in tests are fictional)

## Refuted causes

- The "<City>, <ST>" and "<ZIP>, <City>, <ST>" option formats are not matched against the saved city, state, and ZIP. Evidence: `cityPlaceOption` and `zipPlaceOption` in `packages/browser/src/autofill-planner.ts` already accept any "<City>, …, <ST>" row of two or more pieces and any row whose first piece is the ZIP; run <run id>'s decisions used the plain-list question, so the type-ahead path never ran.
- The lists were filtered by the State or by the order of the block's fields. Evidence: run <run id>'s City rows span PA, AL, GA, and other states, read on opening before any choice in the block.
- The read hit the 40-list opening cap or the 500-option read cap. Evidence: run <run id>'s pause records hold 357 City and 481 Postal Code options, both read and both below 500.
