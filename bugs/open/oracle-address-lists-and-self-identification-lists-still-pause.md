# Oracle address lists and self-identification lists still pause

On the one-page Oracle forms reached on 2026-11-27 (pass 28), these fields
still pause after Track 63:

- ZIP, City, and County are geography lists whose options combine places
  ("<ZIP>, Berkeley, <county>, CA" for ZIP, "Berkeley, <county>, CA" for City,
  "<county>, CA" for County), with at most 500 shown; the planner matches
  none of them to the profile's postal code or city, and County is not a
  saved fact.
- On Corvane and Vertiv the gender and veteran lists were recorded as text
  fields, so the saved self-identification answers were not offered to them.
- INL's statement-of-fact screening questions correctly wait for the
  candidate.

No fix yet: how Oracle's geography lists filter when typed and why the
self-identification lists were read as text were not captured. Next step: a
redacted stop capture of each list (Track 42 saves one on the first stop of
each kind) on a requeued run, then a matcher for the combined place options
with a fixture shaped from it.

## Track 103 (2026-11-29)

Cause: Oracle's geography lists (ZIP Code, City, County) fetch at most 500
rows and search their catalogue server-side by the typed text (public CE
bundle 2607.26, `findGeoHierarchiesByQuery` with `limit=500`), so on opening
they show only their first 500 rows ("Aaron…", "00501…"), never the profile's
place; once chosen the box shows only the row's first piece (Stantec
<run id>'s County box showed only the county name, and its pause was "the
site did not keep the choice"). On Corvane and Vertiv the lists are drawn as
a grid (`role="gridcell"` items), which the agent did not read, so ZIP Code,
City, State Abbreviation, County, Gender, and Veteran were recorded as text.

Fix: grid lists are read like listboxes, and an editable Oracle
`cx-select-input` list showing 500 options on opening is a type-ahead whose
read options are kept (`packages/browser/src/handshake-executor.ts`); the ZIP
is typed and the one row starting with it picked, the City is typed with the
profile state when its rows read "<City>, <County>, <ST>", and a saved county
not among the rows read is typed "<County>, <ST>"
(`packages/browser/src/autofill-planner.ts`); a box showing a row's first
piece counts as having kept it. Two rows for one ZIP still pause. The Gender
and Veteran grid lists become readable lists that the existing saved
self-identification rules decide.

Regressions: `pnpm test:browser:oracle-apply` scenarios (15)–(17) and the
Track 103 planner cases in `pnpm test:browser-worker:fast`.

fixture: modelled (geography list behaviour derived from Oracle's public CE bundle 2607.26 and the 2026-11-28/29 pause records)

## Refuted causes

- Oracle's geography and self-identification lists show no options when opened, so nothing can be matched. Evidence: run trace <run id> (2026-11-27) opened ZIP Code, City, County, and the gender list while reading the form, and each listbox showed its options (500 for ZIP Code, "Female" and "Male" for gender); the gaps are in matching those options, and in the lists recorded as text on Corvane and Vertiv, which that run did not show.
- The profile city or ZIP was missing or unmatched by the place matchers. Evidence: the pauses on Stantec <run id> and INL <run id> quote the saved values (by key) and list 500 rows that start at "Aaron…" and "00501…", so the saved place was never among the options read.
