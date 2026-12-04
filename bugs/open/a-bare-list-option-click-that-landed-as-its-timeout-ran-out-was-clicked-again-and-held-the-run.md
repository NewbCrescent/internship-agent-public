# A bare list option click that landed as its timeout ran out was clicked again and held the run

Found 2026-12-04 (Track 148) on APEX Analytix (Rippling, job <run id>, run <run id>), held at 2026-12-04T00:59:59Z with "Before the submit click the agent could not fill 1 field(s) ("Please identify your race"); the application is held for you."
The planned decision for the race list (field-82) chose the list's decline option, so the plan was right and the fill failed.
At the submit load the trace (`applications/6136a5b5-…/run-traces/trace-12239918-…-2026-12-04T00-58-10-544Z.zip`, read read-only) shows the trusted click on that option (call@808) blocked by Rippling's "Résumé parsing was successful." toast ("… subtree intercepts pointer events") for about 4.5 s, then "performing click action" 2 ms before its 5 s timeout ran out.
The click landed: the list closed, and the last screencast frame shows the list showing the option.
`clickBareList` (`packages/browser/src/handshake-executor.ts`) took the timeout as a miss, found no announcement, CAPTCHA, or modal dialog, and dispatched a click to the option, which was gone; the dispatch waited Playwright's default 30 s (call@820), and its timeout became "the field did not respond in time", so the read-back that would have seen the choice never ran.
At the fill load (raw trace `trace-artifacts/af0e26303dddba44077913965e030018.trace`) the same toast stayed past the 5 s, the option was still there, and the dispatched click chose it.

Fix (Track 148, awaiting live confirmation).
After a trusted click on a bare list's option times out, `chooseComboboxOption` asks (for up to 1 s) whether the control now shows the option it did not show before the click; if so, the click counts as landed and nothing else is clicked.
The dispatched click on an option waits at most 5 s, and a dispatch that times out counts when the control shows the option.
A list whose shown value did not change (a bare "+1" dialing code, or typed search text) still gets the dispatched click as before.
Regression: scenario (k) of `pnpm test:browser:unrecognized-forms` (`testing-harness/browser/unrecognized-forms-run.ts`, `testing-harness/browser/fixtures/rippling-application.html`); its "chosen" case fails on the code before Track 148 with "the field did not respond in time".
Not verified live: the next APEX submit must fill the race list.
A sensitive pause left by a fill that timed out is still never settled by the stop re-check (`fillTimeoutStop` and `selfIdentificationStopEligible` in `packages/agent/src/pause-recheck.ts`); that is left open.

fixture: modelled (the Rippling-style race list and toast are modelled on run <run id>'s trace call log and screencast, read read-only on 2026-12-04; the site taking the option after 2 s while the click is blocked stands in for a click that lands as its time runs out, which cannot be timed in a test)

## Refuted causes
- The agent chose nothing for the race list (a matching-rule gap). Evidence: run <run id>'s submit-load trace looked up and clicked the decline option (call@806, call@808), and run <run id>'s decision for the same list chose it under the race-only rule.
- Rippling's list did not take the option. Evidence: the last screencast frame of trace-12239918-b91d-44bd-9b1e-4f6a1a3200df-2026-12-04T00-58-10-544Z.zip shows the list showing the option after call@808.
- An announcement or modal dialog covered the list. Evidence: call@812 (announcement dialogs) returned none and call@818 (modal dialog) returned false, and the click log names the toast as the element that intercepted pointer events.
- The submit load's field ids no longer matched the approved answers (Track 146). Evidence: the fill load used field-93 and the submit load field-82; the re-keyed decision targeted field-82, and no form-changed hold was raised.
