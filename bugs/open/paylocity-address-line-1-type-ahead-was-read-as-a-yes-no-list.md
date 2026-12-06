# Paylocity's Address Line 1 type-ahead was read as a Yes/No list

Found 2026-12-06 while triaging Paylocity run <run id> (Air Combat Effectiveness Consulting Group) for Track 184; not fixed there.
Run ids are first eight characters; no saved value is recorded here.

Run <run id> recorded "Address Line 1" as a select with the options "--, Yes*, No".
Its captured region is a text `input role="combobox"` with `aria-controls="public-site-address-address-1-autocomplete-list"` inside a `label[for]` that wraps it.

Suspected cause (unverified): the input is read as a bare ARIA list, and its options are taken from another open listbox on the page.
Next step: a capture of the page with the address type-ahead's list closed and open, to confirm where the options came from.

fixture: none yet
