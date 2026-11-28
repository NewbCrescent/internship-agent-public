# Address, state, country, and ZIP questions in other words were held

fixture: captured 2026-11-28 (the stored labels of held runs; the Idaho National Laboratory place-list option format "<ZIP>, <place>, <county>, <ST>" and "<City>, <County>, <ST>" captured; the tests use fictional places)

Found 2026-11-28 in the read-only survey of held questions (Track 88).
The profile address columns were saved (Track 84, Track 83 composed address), yet about 10 applications paused on address, state, country, and ZIP questions asked in other words, 4 of them on nothing else.
The planner (`packages/browser/src/autofill-planner.ts`) did not read "What is your address?", "What is your full permanent address?", "What is your current full address?", "Primary Mailing Address", "Physical Address", "What is your current city, state, and ZIP code?", "Which U.S. State or Canadian Province do you reside in?", "State/Territory", "Residing State", "Country of residence", "Please select the country where you currently reside.", "What is the zip code of your primary residence?", or "Please enter the ZIP code of your primary residence in the United States.", and it never picked a ZIP or City option from a place list.
Fix (Track 88): `addressDecision` reads the asked and prefixed address wordings (street line when the form asks the city or ZIP, else the whole one-line address; "full" or "complete" always the whole address) and "City, ST ZIP"; the contact labels read the state, country, and ZIP wordings (the United States ZIP only for a U.S. profile); `zipPlaceOption` and `cityPlaceOption` pick the one matching place-list row.
The stop re-check (`recheckRunPauses` in `packages/agent/src/browser-orchestrator.ts`) reads whether the run asked the city or ZIP from its own decisions and stops (`isCityOrPostalLabel`).
A list without the profile's state ("Residing State" without it) still pauses.
Regressions: `pnpm test:agent` (`testing-harness/agent/held-question-corpus-track83.test.ts`, the Track 88 address describe) and `pnpm test:agent:aliases:local` (the Track 88 stop re-check address test).

## Not fixed

- Lists of more than 500 options are read truncated (`packages/domain/src/browser.ts`), so a ZIP or City row past the 500th is never seen.
- Executor fill failures the re-check skips: the Rippling "Phone number" box, Idaho National Laboratory's "Address Line 1" and "Country code", and Abridge's state type-ahead.
