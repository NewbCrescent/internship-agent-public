**Validation summaries after the submit click (Track 235, 2026-12-12).**
After a POST it refuses, Pinpoint re-renders the form at `/en/postings/<uuid>/applications` with a summary at the top ("Please select at least 1 option to the question '<title>'.", "Yes / no answers to questions can't be blank.") and marks no field invalid, so before Track 235 the outcome was unknown and the run was held as a possible submission.
`readInvalidFieldsIn` (`packages/browser/src/handshake-executor.ts`) now reads each "Please select at least 1 option to the question '<title>'." line as an invalid field naming the Pinpoint question mount with that title, by the field id the agent gave its control; a quote clipped with "…" names the one mount whose title starts with it.
A summary line naming a question the page does not show is kept with no field id, so it becomes a `site-error-<n>` safeguard pause the candidate fixes in the browser.
A generic "<question> is required" or "<question> can't be blank" line counts only when it names a question on the page whose control is empty; a line that names no question, such as "Yes / no answers to questions can't be blank.", is ignored.
Such lines, fresh after the click with the submit control still shown, make the outcome field errors (`SubmissionNeedsInput`): the run is paused with its approval withdrawn and one pause per named question.
A click with no such line, no confirmation, and no refusal stays unknown (`SubmissionUnconfirmed`) and is held as a possible submission as before.
Regression: `pnpm test:browser:site-navigation`, scenario (xiii) (whole, clipped, generic, missing-question, and no summary).
Boundary: the summary's sentences were captured from IDT's submit evidence of 2026-12-12, while the summary box's markup is modelled.
