# Oracle phone country code and grid lists were not filled

Oracle Recruiting Cloud (Candidate Experience) one-page forms reached by
Track 63/102 paused on the phone "Country code" on 7 applications (Carnival
Corporation, Idaho National Laboratory, Corvane, Stantec, Vertiv; board
question bbd6c53e62d), although the profile has a phone and a United States
address. Runs read: Carnival <run id> (job <run id>), Stantec <run id> (job
<run id>), Corvane <run id> and <run id>, Vertiv <run id>, Idaho National
Laboratory <run id> and <run id>.

Every pause is a fill-time failure, not a planning one: the planner takes the
code from the profile country ("Country code" reads the address country, so
"+1 (United States)" is chosen whatever format the saved phone has). Two
releases of Oracle's cx-select list are live:

- "listbox" release (INL, Stantec): `input#country-codes-dropdownphoneNumber.cx-select-input[role=combobox][aria-haspopup=listbox]`,
  whose options read fine. The planner chose "+1 (United States)" and the
  pause said "the site did not keep the choice": once chosen, Oracle's phone
  picker shows only "+1" (Stantec's stop capture
  2026-11-29T04-37-35-028Z-d1aa8e37…-unfillable-field shows "+1" in the box
  and the "Remove value for the Country code field." reset button Oracle draws
  only while the box holds a value). The kept check accepted a bare dialing
  code only at the end of an option ("United States (+1)"), not Oracle's
  leading "+1 (United States)" (public CE bundle 2607.26, `cx-phone-form-element`:
  options "+<code> (<territory>)", box label "+<code>").
- "grid" release (Carnival, Corvane, Vertiv): the same input with
  `aria-haspopup="grid"` (stop capture 2026-11-29T05-14-39-214Z-9eea0b31…).
  The bundle draws the popup as `div.cx-select__listbox > div.cx-select__list[role=grid] > div[role=row] > div[role=gridcell]`,
  and the agent read and searched only `role="option"` items, so the list
  read as empty, the field became a text type-ahead, and typing "United
  States" matched no suggestion (Carnival's trace shows the open grid listing
  every code, and "+1 (United States)" after the typed search).

Address Line 1 also paused ("no suggestion matched") on INL and Stantec only.
UNCONFIRMED hypothesis: the Country code list was left open when its choice
failed (the failure threw without Escape or blur), and its options counted as
Address Line 1 suggestions, so Track 63's "no suggestion at all keeps the
typed street" rule did not apply; grid-release tenants never paused there.
Not captured (the run's unfillable-field capture went to Country code).
Track 104 found the cause; see bugs/resolved/oracle-address-lists-and-self-identification-lists-still-pause.md.

Fix (Track 103, `packages/browser/src/handshake-executor.ts`):
`bareListShowsOption` counts a box showing only an option's dialing code at
either end ("+1" for "+1 (United States)") or the first comma piece of the
option as having kept it, and a bare list already showing the option (not a
bare dialing code) is not chosen again; `readAriaListOptions`,
`suggestionsFor`, and `chooseComboboxOption` read, search, and click the
`role="gridcell"` items of the listbox a control names; and a bare list whose
choice was not kept is closed (Escape, blur) before it pauses.

Regressions: `pnpm test:browser:oracle-apply` scenarios (15) (grid release),
(16) (listbox release), and (18) (a code the site does not keep pauses with
its list closed, and Address Line 1 keeps the typed address), each failing on
the old code, and the `bareListShowsOption` cases in
`pnpm test:browser-worker:fast`.

fixture: modelled (phone-row markup captured 2026-11-29 from stop captures; popup markup derived from Oracle's public CE bundle 2607.26; list behaviour modelled)

Open until a live run passes it.

Confirmed live 2026-11-29 (Track 107, read-only real database): from the 07:13Z pass on, the phone "Country code" no longer paused on Carnival <run id> (07:57Z, grid release), Corvane <run id> (07:14Z) and <run id> (09:10Z, grid release), or Stantec <run id> (07:20Z, listbox release), where <run id>, <run id>, and <run id> had paused on it; on Corvane's grid release the ZIP Code and County lists were chosen on <run id> and the Gender and Veteran lists on <run id>, <run id>, and later runs (stored decisions `choose`).

## Refuted causes

- The saved phone lacks a country code, so +1 could not be derived. Evidence: the planner takes the code from the profile country; INL <run id> and Stantec <run id> planned the choice of "+1 (United States)" and failed at fill time ("the site did not keep the choice", the box showing "+1" in Stantec's stop capture 2026-11-29T04-37-35-028Z), and Carnival <run id>'s trace shows the typed search listing "+1 (United States)" in a grid the agent did not read.
- Oracle's phone list shows no options. Evidence: Carnival <run id>'s screencast at the read shows the open list with every code.
- Address Line 1 paused because the Country code list was left open and its options counted as Address Line 1 suggestions (Track 103's hypothesis). Evidence: in the 2026-11-29 07:13Z pass the Country code no longer paused, yet Address Line 1 paused 'no suggestion matched' on <run id>, <run id>, and <run id>; its captured box is Oracle Maps address search (`cx-select-input--auto-suggest`, `aria-describedby="oracle-maps-search-hint …"`, stop captures 2026-11-29T07-14-15-154Z-f89e1dbe, 2026-11-29T07-57-09-549Z-bc257ee2, 2026-11-29T07-20-24-412Z-9f181c6f), whose suggestions were shown and none matched the saved street.
