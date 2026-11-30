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

## Track 104 (2026-11-29)

Live result: in the 2026-11-29 07:13Z pass, after Track 103 merged, the
phone Country code no longer paused, but three Oracle runs still paused on
the address block. Corvane <run id> (ibwujb tenant, grid release): Address
Line 1 "no suggestion matched", ZIP Code chosen, City "the page did not
accept the value", State Abbreviation "the field did not respond in time",
County chosen. Carnival <run id> (eicl tenant, grid release): Address Line 1
and ZIP Code "no suggestion matched", City chosen, State and County "the page
did not accept the value". Stantec <run id> (hdhl tenant, listbox release):
City, County, State, and ZIP chosen, only Address Line 1 paused. The stop
screenshots, taken after the fill, show City, State Abbreviation, and County
holding the saved place on <run id>, and State and County on <run id>.

Cause: Oracle's address lists are dependent (public CE bundle 2607.26,
`geo-hierarchy-search-form-element-v2`): a chosen row sets every list above
it from the row (a ZIP row sets City, County, and State; a City row sets
County and State) and clears those below, and while Oracle looks a list up it
draws a loading placeholder (`div.cx-select--loading[role=progressbar]`,
aria-label "<Label> Loading…") in place of the list's input. The agent then
found no element by id or name, fell back to the label, and matched the
placeholder: filling a div is a plain error ("the page did not accept the
value"), and clicking it timed out ("did not respond in time"). The eicl
tenant lists several places for one ZIP, so the ZIP alone matched no single
row. Address Line 1 is Oracle Maps' address search
(`cx-select-input--auto-suggest`), whose suggestions read "<house> <street>,
<city>, <state>, <zip>"; none matched the saved street, so Track 63's rule
(keep the typed street only when no suggestion was shown) did not apply and
the box was cleared.

Fix (`packages/browser/src/handshake-executor.ts`): locateField waits out a
loading placeholder labelled with the field's label and then finds the input
by id; after a geography row is chosen the agent waits until Oracle's
placeholders are gone (settleOracleGeography); a geography list already
showing the value's first piece is kept, never chosen again; only the first
piece is typed, the rows are read 700 ms after typing and waited for while
the list shows it is loading (up to 20 s), and the whole value is matched
first, the typed piece alone second; Oracle Maps' Address Line 1 is typed and
left, never a suggestion picked. The planner
(`packages/browser/src/autofill-planner.ts`) matches a geography ZIP list as
"<ZIP>, <City>" with the saved city, so a ZIP several places share takes the
row naming the saved city; two rows naming it still pause.

Regressions: `pnpm test:browser:oracle-apply` scenarios (15) and (16) (the ZIP
row fills City, County, and State, read back and never chosen again; Address
Line 1 keeps the typed address though it shows suggestions), (17) (a shared
ZIP picks the saved city's row), (17b) (two rows naming the saved city pause
on the ZIP only), and (19) (a search slower than 6 s), each failing
on the old code, and the Track 103 planner cases in
`pnpm test:browser-worker:fast` (the ZIP typed as "<ZIP>, <City>").

fixture: modelled (address-block markup captured 2026-11-27/29 from stop captures; dependent-list behaviour derived from Oracle's public CE bundle 2607.26; timings modelled)

Open until a live run passes it.

Confirmed live 2026-11-29 (Track 107, read-only real database): after Track 104, Corvane <run id> (09:10Z, grid release) and Stantec <run id> (09:17Z, listbox release) no longer paused on Address Line 1, ZIP Code or Postal Code, City, State, or County (stored decisions `choose`; neither run's open questions name an address field), nor did Corvane <run id> and <run id>, Stantec <run id> and <run id>, or Carnival <run id>, <run id>, and <run id> later that day.
The self-identification part is confirmed too: the Gender and Veteran lists recorded as text on Corvane and Vertiv are now read as lists and chosen by the saved self-identification rules (Corvane <run id>, <run id>, <run id>; Vertiv <run id>, 07:21Z, and <run id>, 10:51Z), and no Oracle run after Vertiv <run id> (04:39Z) paused on a gender or veteran list.
Idaho National Laboratory's jobs (<run id>, <run id>) have not been run since 2026-11-28; their listbox release is the one Stantec's runs confirm.

## Refuted causes

- Oracle's geography and self-identification lists show no options when opened, so nothing can be matched. Evidence: run trace <run id> (2026-11-27) opened ZIP Code, City, County, and the gender list while reading the form, and each listbox showed its options (500 for ZIP Code, "Female" and "Male" for gender); the gaps are in matching those options, and in the lists recorded as text on Corvane and Vertiv, which that run did not show.
- The profile city or ZIP was missing or unmatched by the place matchers. Evidence: the pauses on Stantec <run id> and INL <run id> quote the saved values (by key) and list 500 rows that start at "Aaron…" and "00501…", so the saved place was never among the options read.
- Oracle's geography lists are independent, so each is chosen on its own (Track 103's model). Evidence: Corvane <run id>'s stop screenshot 2026-11-29T07-14-15-154Z shows City, State Abbreviation, and County holding the saved place after only the ZIP was chosen (City and State Abbreviation paused), and Carnival <run id>'s 2026-11-29T07-57-09-549Z shows State and County filled after only the City was chosen; Oracle's public CE bundle 2607.26 (`geo-hierarchy-search-form-element-v2` onChange: setParentFormElements, clearChildFormElements).
- The City, State, and County boxes refused the typed or chosen value, or the check read the box before Oracle committed. Evidence: the reasons were 'the page did not accept the value' (a plain Playwright error) and 'the field did not respond in time' on <run id> and <run id>, and the boxes showed the saved place afterwards; the bundle draws a `.cx-select--loading` placeholder labelled '<Label> Loading…' in place of each list Oracle is filling, which locateField's label fallback found instead of the input.
- A City row is found by typing '<City>, <ST>' (Track 103). Evidence: the bundle searches each list by its own geography element (`whereLike(lovColumn, term)` -> `Value="<term>"`), so only the city name finds the row; the state is used to choose among the rows.
- One row per ZIP, so the ZIP alone picks its row. Evidence: Carnival <run id>'s ZIP Code pause lists rows '01355, New Salem, Franklin, MA' and '01355, Orange, Franklin, MA' (eicl tenant), and its ZIP paused 'no suggestion matched'; Stantec's (hdhl) rows list one place per ZIP.
- Oracle's geography search needs a minimum number of typed characters. Evidence: the bundle's cx-select runs the search for any non-empty term 500 ms after the last key, while the box has the focus; Corvane <run id>'s 5-digit ZIP was found and chosen.
