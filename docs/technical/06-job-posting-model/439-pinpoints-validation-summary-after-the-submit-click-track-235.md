**Pinpoint's validation summary after the submit click (Track 235).**
Pinpoint re-renders its form at `/en/postings/<uuid>/applications` instead of taking an application with unanswered required questions, with a summary line "Please select at least 1 option to the question '<title>'." and its Submit Application control still on the form.
A capture saved before Track 235 recorded such a refusal as `unknown` with no detail, no invalid field, and no alert text (IDT's runs <run id>, <run id>, and <run id> on 2026-12-12).
`judgeSubmitCapture` (`packages/agent/src/unsubmitted-evidence.ts`) reads an `unknown` capture with no detail, or a `field-errors` capture, as never taken (`pinpoint-validation-evidence`) when it is on the run's own Pinpoint posting, shows a `PINPOINT_VALIDATION_LINE` line and a "Submit Application" line, and shows no challenge and no confirmation.
`pnpm pipeline:retry --run <ref> --reopen-unsubmitted --reason "<text>"` then reopens it after its own fresh absent receipt check, like Oracle's validation summary; it is not a CAPTCHA hold.
Regression: `testing-harness/agent/pinpoint-validation-track235.test.ts` (in the automatic-retry suite).
