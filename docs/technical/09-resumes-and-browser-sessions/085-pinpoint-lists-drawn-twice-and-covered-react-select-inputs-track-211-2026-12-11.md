**Pinpoint lists drawn twice and covered react-select inputs (Track 211, 2026-12-11).**
Pinpoint (`*.pinpointhq.com`, no adapter) draws each list as a react-select plus a nameless `<select class="hide-at-sm-block">` copy that is shown only on small screens.
The copy sits in the same parent block as the react-select, and the State list's react-select input and its copy share one id.
Before Track 211 the copies were read as fields ("Unlabeled select control N", `…_mobile_select`, `application_form_equality_monitoring_<Title>`), and the State copy counted as another question's control in the label search, so the State react-select stopped before its own "State" label.
`collectControlsIn` (`packages/browser/src/handshake-executor.ts`) now skips a nameless `<select>` the page does not draw when its parent holds a react-select control (`isUndrawnListCopy`), so the copy is never a field and never another question's control in a label search.
The State list then reads "State", and the copies no longer reach the plan.
Pinpoint's placeholder covers its react-select input, so a click on the input timed out ("react-select__placeholder … intercepts pointer events").
`readComboboxOptions`, `chooseComboboxOption`, and `chooseSuggestion` now click the react-select control when the click on its input fails (`clickReactSelectInput`), which opens the list as a click on the input would; any other control is clicked as before.
`readComboboxOptions` also reads options drawn without role="option" (Pinpoint's `div.react-select__option`) inside an opened react-select menu.
`locateField` takes the one shown form control when an id names two elements, so State is filled through its react-select input rather than the hidden input named like it.
Regression: `pnpm test:browser:site-navigation`, scenario (xii), with `testing-harness/browser/fixtures/pinpoint-application.html`.
Boundary: the fixture's markup was reduced from a read-only render of a live Pinpoint form on 2026-12-11, while the list behaviour and the covering placeholder are modelled; live confirmation waits on the manager's retry of the held Pinpoint runs.
