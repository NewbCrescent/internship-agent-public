# Rippling dropdown and button-group questions were not read, so auto-submit clicked a disabled Apply and held a possible submission

Found 2026-12-04 (Track 151) on APEX Analytix (Rippling, job <run id>, run <run id>), after the Track 148 merge.
The fresh run started at 06:15:59Z, reached awaiting-approval, and the auto-submit policy approved it at 06:16:18Z.
The submit then failed with "Automatic submission failed: locator.click: Timeout 30000ms exceeded … locator resolved to <button type="submit" data-testid="Apply" data-disabled="true" aria-disabled="true" …> … element is not enabled" (58 retries), the run became failed, and the job was held as a possible submission ("a submit may have gone through: check for a receipt before any retry").
The submit-evidence screenshot shows several required questions empty: the AI Employment Candidate Notice and Consent Form list, the "Are you able to work in Greensboro, NC May 2027 through August 2027?" radios, and "Did an employee refer you to this position?" (Strong No / No / Yes / Strong Yes); the optional Gender, Hispanic/Latino, and Veteran Status lists and the text-message consent were empty too.

Findings.
(1) The empty questions were never planned, not lost or reset.
The run's `browser_runs.decisions_json` (read read-only) has 14 decisions and no decision at all for the AI consent list, the referral group, Gender, Hispanic/Latino, or Veteran Status; the location question was planned as "unlabeled input control 11", optional, skipped ("Optional field with no known answer"), and the text-message group was labelled only "sms_opt_in" and skipped; `pauses_json` is empty, so `autoSubmitBlockers` found the run clean.
`collectControlsIn` (`packages/browser/src/handshake-executor.ts`) read only native input, textarea, select, and button controls: Rippling draws its non-searchable dropdowns as input-less `div role="combobox"` and its button-group questions as `div role="radiogroup"` of `div role="radio"`, which Track 37 had left open.
Its custom radio question with hidden native radios has no title of its own and a CSS-drawn required star: the submit-load trace's innerText shows the location question with no "*", while the screenshot shows a red "*", so the agent read the group as optional and unlabeled.
The searchable race list is an `<input role="combobox">`, which is why it was read and filled.
(2) `submitBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) called `submitAndConfirm` with no disabled check, so Playwright retried the aria-disabled Apply for its 30 s timeout.
(3) After the click error, `submitBrowserRun` always captures post-submit evidence, so a capture existed after the approval; `neverClickedNote` required no capture and knew only two exact notes, and `judgeSubmitCapture` has no Rippling verdict, so the run was held as a possible submission with no reopen path.
Evidence (read read-only): the run's `decisions_json` and `pauses_json`, its fill-load and submit-load traces (the submit load's raw trace `trace-artifacts/4c3079c5d0fbd43048d3cddc1cf98209.trace`), its submit-evidence screenshot, and its stored failure note, which is exactly 600 characters (clipped), holds only "element is not enabled" retries and no "performing click action", and was logged after the run's one capture (outcome unknown, the same application page, a text line "Apply").

Fix (Track 151).
`collectControlsIn` reads input-less `div role="combobox"` lists (`listQuestion`, opened for their options) and `div role="radiogroup"` groups of `div role="radio"` with no native radio (`ariaRadioQuestion`, chosen by `chooseAriaRadio`, which clicks the option and reads back `aria-checked`).
A custom radio group with no title takes the question written before it, and a CSS-drawn asterisk there marks it required (`questionBefore`, `cssStarIn`); a native radio inside a `role="radio"` wrapper takes the wrapper's name (`roleRadioName`).
Right before the click, `submitDisabledHold` reads the control the click would go to and, when it stays disabled (`:disabled` or `aria-disabled`) for 5 s, fails the run with nothing clicked and no capture, naming the required fields without an answer (`SubmitControlDisabled`, `requiredFieldsWithoutAnswer`, `submitDisabledMessage` in `packages/browser/src/submit-gate.ts`); Ashby's own submit is excluded.
That note is read as never clicked (`isPreClickFailureNote`, `SUBMIT_DISABLED_NOTE_PREFIX` in `packages/agent/src/unsubmitted-evidence.ts`), so such a run is a manager-owned automation fault that reopens with no receipt check.
A run failed before Track 151 with this run's shape (`disabledClickNote`) gives reopen evidence "disabled-submit-evidence" (`packages/agent/src/automatic-retry.ts`), but still only after a fresh absent receipt check, because its stored click log is clipped; it stays a possible submission on the board until then.
Consent to biometric processing, to recording or analysis of interviews, and to the use of AI is never accepted by the standing settings (`classifyStandingStatement(...).aiOrBiometric` in `packages/domain/src/standing-consent.ts`), decided conservatively for APEX's AI consent form, so a required one pauses for the candidate; a company name containing "AI" alone does not veto.
The location question has no saved answer with a compatible scope and the referral question no saved fact, so once read as required both pause; the expected fresh run pauses on the AI consent list, the location question, and the referral question, a clean candidate hold.

Live run <run id> and Track 156 (2026-12-04).
The fresh run <run id> (created 13:40Z) paused on the location question and the referral question with their question text, and on the AI consent list, read with its two options but labelled "Unlabeled select control 11" (board blocker b97e28d9477).
The optional Gender, race, Hispanic/Latino, and Veteran Status lists were read through their aria-labelledby labels and filled from matching saved answers (no values recorded here).
A read-only capture of the live form (a disposable headless browser, nothing typed or clicked) and the run's stop-evidence region showed the list one wrapper deeper than modelled (`customQuestions > div > select-controller > div > div[role=combobox]`, aria-label "Select" and nothing else naming it), so its question block was seven ancestors up, past the six `questionBefore` read.
Fix (Track 156): `listQuestion` reads the question written before it up to eight ancestors (`LIST_QUESTION_LEVELS`) only when nothing nearer names it; labels it produced before are unchanged.
The veto was checked on the live wording (the title and the about 3,200-character notice, its 300-character cut, and the run-on joined text): `aiOrBiometric` true and verdict "none" with both settings on.

Live confirmation (2026-12-04).
After Track 156 (merge <run id>), APEX Analytix's fresh run <run id> (created 2026-12-04T16:06Z) paused on exactly three questions, each read with its question text.
The first was the AI Employment Candidate Notice and Consent Form, its label cut at 300 characters and the whole notice, about 3,200 characters, kept as fullLabel; it was not accepted under the standing settings.
The second was the location availability question, and the third was the employee-referral question.
The run is a clean candidate hold; nothing was clicked.

Regressions:
- `pnpm test:browser:unrecognized-forms`, scenario (l) (`testing-harness/browser/unrecognized-forms-run.ts`, `testing-harness/browser/fixtures/rippling-custom-questions.html`), which since Track 156 also covers the list one wrapper deeper, its title and notice as label and fullLabel, and the veto on that text.
- `pnpm test:browser-worker:fast` (`testing-harness/browser-worker/ats-classification.test.ts`, "Track 151: a submit the site keeps disabled"; `testing-harness/browser-worker/standing-consent.test.ts`, the AI consent list).
- `pnpm test:browser-worker:local` (`testing-harness/browser-worker/run-lifecycle.integration.test.ts`, the disabled submit control).
- `pnpm test:agent:retry` (`testing-harness/agent/automatic-retry.integration.test.ts`, "Track 151: a submit the site kept disabled").
- `pnpm test:domain` (`testing-harness/domain/standing-consent.test.ts`, "AI and biometric consent (Track 151)", and its Track 156 case for the whole notice).

fixture: captured 2026-12-04 (question markup of rippling-custom-questions.html from a read-only capture of APEX Analytix's live form and run <run id>'s stop-evidence region; the open listbox's option markup and Apply turning enabled once answered stay modelled)
live-confirmed: 2026-12-04 (APEX Analytix run <run id>)

## Refuted causes
- The submit load reset the form or failed to re-apply the fill load's answers. Evidence: run <run id>'s decisions_json has no decision for the AI consent list, the referral group, Gender, Hispanic/Latino or Veteran Status, and planned the location question as an optional unlabeled skip; nothing planned was missing.
- Track 146's re-keying dropped approved answers. Evidence: no form-changed hold; the policy approved at 06:16:18Z and the submit load reached the click.
- Track 148's race-list click failed. Evidence: the submit-load trace (trace-artifacts/4c3079c5d0fbd43048d3cddc1cf98209.trace) shows field-82 holding the chosen option, and the screenshot shows the race list filled.
- The AI consent list's question was in an aria-labelledby target or a label the reader skipped. Evidence: the 2026-12-04 read-only capture and run <run id>'s stop-evidence region: the list's only name is aria-label "Select"; its title is a `p` in a block before the field, like the location question's.
- The long notice (its mailto links) made `questionBefore` skip the question block. Evidence: the capture shows no form control in the block, and the walk never reached it: it sits seven ancestors up, past the six `questionBefore` read.
