# A retyped Workday signature date was refused on a revisited CC-305 step

Found 2026-12-03 (Track 135, Samsung <run id>, board blocker ba7bbae400f).
Run ids are the runs' first eight characters; no saved answer, disability value, or candidate detail is recorded here.

Evidence:
- The submit walk dated the signature ("Dated the signature: 'Date' as 2026-12-02", 05:38:17Z), was approved by the auto-submit policy (05:38:58Z), and failed with "Automatic submission failed: Workday asked for more before Review." (05:39:56Z).
- The workday-errors capture (2026-12-03T05:39:53Z) names one invalid field, `formField-dateSignedOn` ("Date"), with "The field Date is required and must have a value.", while the same page text shows the box holding the date ("current value is 12/2/2026", sections 12 / 02 / 2026).
- The submit walk's trace: on the revisited Self Identify step it read the Language list, filled the Name, focused and typed the three empty date sections "12", "02", "2026", checked the disability box through its label, and Save and Continue was refused naming the Date; the Track 122 recovery round retyped the same digits section by section (select all, Backspace, type, with no blur in between and focus left in Year) and Save was refused again.
- The same run's fill walk about 90 seconds earlier typed the same date the same way and saved Self Identify (the run reached Review and awaiting approval), and Littelfuse <run id> (2026-12-02) saved its typed signature date.
- On the submit walk's revisit, Self Identify was drawn blank (disability boxes unchecked, date empty), whereas earlier saved steps showed their saved values.
- After Track 136 settled the date pause, the scheduled pass continued <run id> with the existing Workday account. The workday-errors capture (2026-12-03T12:36:57.457Z) shows that Workday could not save Self Identify and still marked `formField-dateSignedOn` as required.
- The retry saved a screenshot and an action trace. The page closed without a separate stop-region capture or a DOM snapshot of the date container.
- Member Solutions <run id>'s workday-errors capture (2026-12-03T18:16:28.403Z) holds the `formField-dateSignedOn` container in its `fieldRegions` (Track 137): the box draws 12 / 03 / 2026 (`dateSection…-display`), its help text reads "current value is 12/3/2026", and its inline alert reads "The field Date is required and must have a value.".
- <run id>'s trace (trace-e5d31dcc-2bc0-4029-b501-4293e35d2c3d-2026-12-03T18-15-38-962Z.zip): the walk left the box 16 ms after typing the year, the selfidentify autosave followed 13 ms after the leave, the screencast frame 9 ms after the leave shows 12 / 03 / 0002 still focused and the frame 38 ms after it shows 12 / 03 / 2026; no autosave followed the recovery round's leaves.
- Samsung <run id>'s 12:35Z retry trace shows the year reading 0202 in the frame 11 ms after the walk left the box, and its 05:38Z walk left the box by clicking the disability checkbox 23 ms after typing the year.

Working theory (unconfirmed): on the revisit, Workday's model lost the date after it was typed (a late redraw of the CC-305 body) while the boxes kept showing the digits, and retyping the same digits section by section, without the box ever being left empty, did not register a change with Workday's widget, so the model stayed empty.

Fix (Track 135):
- A split date box that already shows digits is emptied section by section and left (blur) before the date is typed again, and every split date box is left after it is typed (`typeWorkdayDate`, packages/browser `src/ats/workday.ts`).
- A Workday error pause on the signature date (`formField-dateSignedOn`) is no longer read as the candidate's question (`isWorkdayRequiredFieldPause`, packages/domain `src/question-answer-memory.ts`): the walk dates that box itself under `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1`, so Workday refusing it is a fault filed under "needs a fix".
Regressions: scenario (i) of `pnpm test:browser:workday-later-pages`, the Track 135 case in `testing-harness/domain/question-answer-memory.test.ts`, and the Track 135 case in `testing-harness/agent/pipeline-scoreboard.integration.test.ts`.
Track 136: under the attestation setting the stop re-check settles this pause once per run, so the pass continues the run and the retype is exercised live (bugs/open/a-workday-error-pause-on-the-signature-date-left-an-answered-run-with-no-way-to-continue.md).
Track 137: `workday-errors` captures now store redacted field-container DOM (`fieldRegions`) on both fill and submit walks so the next eligible Workday visit (for example Littelfuse <run id> or another CC-305 revisit) records the Date container's redacted DOM while the page is open; Samsung <run id> remains held.

Cause (Track 143): Workday's split date box draws each typed digit tens of milliseconds after its key and commits its date only when focus leaves the box; the walk left the box before the year was drawn, so Workday saved no date while the box went on to show the full date.

Fix (Track 143): `typeWorkdayDate` reads each section back until it shows the typed (or emptied) digits, and leaves the box only once it shows the whole date (packages/browser `src/ats/workday.ts`); the settlement marker names the date entry so Samsung's run can be settled once more (packages/agent `src/pause-recheck.ts`).
Regressions: scenarios (k) and (l) of `pnpm test:browser:workday-later-pages`, the Track 143 case in `pnpm test:agent:continued`.

fixture: modelled (from run <run id>'s 2026-12-03 workday-errors capture and trace; no DOM was captured; the lost model value and the widget's no-change rule are assumptions)
fixture: captured 2026-12-03 (Track 143: the Date container markup from run <run id>'s workday-errors field-region capture; the per-key drawing lag and the commit on leaving the box are modelled from the <run id> and <run id> trace screencasts and request timing)

Resolved once a live continue or submit with the Track 143 entry saves Self Identify on Samsung <run id> or Member Solutions <run id>.

Resolved 2026-12-03 (live, Track 143 entry): on the 21:45Z pass Member Solutions <run id>, whose date was settled under date entry 2 at 21:36:25.256Z, was continued to Review, approved by the auto-submit policy at 21:48:24.850Z, and its submit walk passed Self Identify again and was recorded submitted at 21:49:13.086Z; Samsung <run id>'s continue saved Self Identify and reached Review (awaiting approval at 21:47:35.550Z; pass log 21:51:12.587Z "continued Samsung — Data Engineer Intern: awaiting-approval"); neither run saved a workday-errors capture or a run trace on that pass.

Not fixed here: Littelfuse <run id> (awaiting approval) will revisit its CC-305 step on its submit walk. If Workday refuses the Date again, capture the date container's DOM while the page is open for a captured fixture.

## Refuted causes
- A wrong date format. Evidence: the <run id> workday-errors capture shows the sections 12 / 02 / 2026 and "current value is 12/2/2026".
- The PST date versus the UTC date. Evidence: the <run id> fill walk saved the same 2026-12-02 about 90 seconds earlier on the same site, no time zone has a date boundary between 05:38Z and 05:39Z, and Littelfuse <run id> saved its local date.
- The wrong field. Evidence: the capture's invalid field ref is `formField-dateSignedOn`, the container the <run id> trace typed into.
- Workday's date box not taking typed text. Evidence: the <run id> fill walk and Littelfuse <run id> saved typed dates, and the <run id> boxes displayed the typed digits.
- The Date skipped as optional (Track 122's cause). Evidence: the <run id> decisions hold `fill 2026-12-02` for the Date and its trace shows the keystrokes in each section.
- Clearing all three date sections and moving focus away before retyping would be sufficient to save Self Identify. Evidence: <run id>'s `trace-d4814845-2026-12-03T12-35-56-637Z-2.zip` shows three clear operations, a blur, three retype operations, and a final blur. The workday-errors capture at 12:36:57.457Z still marks the Date as required.
- Workday dropping a date it had already taken on a revisited step (Track 135's working theory) is needed for the refusal. Evidence: Member Solutions <run id> was refused on its first visit to Self Identify (trace-e5d31dcc-2bc0-4029-b501-4293e35d2c3d-2026-12-03T18-15-38-962Z.zip; its 2026-12-01 walk stopped on Application Questions).
- Leaving the box after retyping registers the date. Evidence: <run id>'s recovery round left the box 16 ms after retyping and no selfidentify autosave followed (same trace), and the Samsung 12:35Z retry was refused the same way (trace-d4814845-…-2026-12-03T12-35-56-637Z-2.zip).
