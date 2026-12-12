# Pinpoint's Yes/No and choice questions were read as optional, so IDT auto-submits came back with validation errors

Found 2026-12-12 (Track 235, auto-fix loop) on IDT / Innovative Defense Technologies (Pinpoint, `idtus.pinpointhq.com`).

## Evidence

Runs <run id> (job <run id>), <run id> (job <run id>), and <run id> (job <run id>) were auto-submitted under the policy through the generic form filler ("Site: not a recognized application site type") and each ended "Automatic submission failed: The submit button was clicked but no new confirmation appeared".
Each run's one capture after its approval (`submit-evidence/2026-12-12T12-5*-<run>/evidence.json`) has outcome "unknown", no detail, no invalid field, no alert text, and URL `…/applications`, and shows Pinpoint's form again with "Please select at least 1 option to the question 'Mandatory Disclosure of Prior or Current Federal Government Employment'.", the same sentence for the accuracy certification "I certify that my answers on this application are true and complete …", "Yes / no answers to questions can't be blank.", "Multiple choice answers to questions can't be blank.", and its Submit Application control.
Run <run id>'s decisions (real database, read-only) record the Disclosure (`application_form_application_answers_attributes_6_text_answer`) and the certification (`…_22_text_answer`, label clipped at 300 characters) as select fields skipped with "Optional field with no known answer stays empty.", and every Yes/No question (`application_form[application][answers_attributes][{3,4,5,10,17,18,19}][boolean_answer]`, options Yes and No) labelled "3.questions" and skipped as optional.

fixture: captured 2026-12-12 (section fieldset, question mount ids and props from one read-only GET of the public form; the Singleselect label markup from run <run id>'s stop-evidence region of 2026-12-08; the summary sentences from the three runs' submit evidence)
fixture: modelled (the Boolean component's rendered radios, the summary box markup, the POST re-render; whether the props script stays in the DOM after hydration)

## Cause

Pinpoint wraps each form section in `<fieldset class="external-form__fieldset">` with a legend ("3.Questions"); the radio branch of `collectControlsIn` read the legend of the radios' closest fieldset, so every Yes/No question was labelled "3.Questions" and never matched a saved answer.
Pinpoint marks a required question only with the `external-form__label--required` class on its title span (a CSS asterisk), with no `required` or `aria-required` attribute, so every custom question read as optional and `autoSubmitBlockers` saw a clean run.
The 383-character certification has one option, "I certify", and `singleOptionStatement` was given the clipped 300-character label (ending "…") and capped the statement at 300 characters, so the attestation setting could not sign it.
After the POST, Pinpoint re-renders the form with a summary and marks no field invalid, so `readInvalidFieldsIn` found nothing, `classifyUnconfirmed` gave "unknown", and each run was held as a possible submission instead of pausing on the refused questions.

## Fix (Track 235, awaiting live confirmation)

`collectControlsIn` reads a control inside a Pinpoint question mount (`Shared::Form::Questions::<Type>-react-component-<uuid>`) with the mount's title (its `.external-form__label--title` span, else the mount's React-on-Rails props) and required flag (the title span's required class, or the props), and a drawn required mount with no control read becomes an `unread-question` control that always pauses.
`singleOptionStatement` takes the whole question's limit, and a one-option list with a fullLabel is decided on that whole text, so `INTERNSHIP_AGENT_SIGN_ATTESTATIONS=1` signs the certification and the timeline logs the whole statement with " — I certify".
The Disclosure is a statement of fact no saved answer covers (`mapStandardQuestion` gives AMBIGUOUS), so it now pauses as the candidate's question.
`readInvalidFieldsIn` reads Pinpoint's "Please select at least 1 option to the question '<title>'." lines (a clipped quote names the one mount whose title starts with it) and a generic "<question> is required" or "<question> can't be blank" line naming an empty question on the page, so such a click ends as field errors (`SubmissionNeedsInput`: paused, approval withdrawn, a pause per question; an unfound question a `site-error-<n>` safeguard), while a click with no such line still ends unknown and is held as a possible submission.
`judgeSubmitCapture` reads the three runs' stored captures as never taken (`pinpoint-validation-evidence`), so `pnpm pipeline:retry --reopen-unsubmitted` can reopen them after its own fresh absent receipt check.

## Regression

Scenario (xiii) of `pnpm test:browser:site-navigation` with `testing-harness/browser/fixtures/pinpoint-questions.html`, `testing-harness/browser-worker/pinpoint-certification-track235.test.ts`, `testing-harness/domain/single-option-statement-track235.test.ts`, and `testing-harness/agent/pinpoint-validation-track235.test.ts`; all fail on the code before Track 235 except their unchanged-behaviour cases.

## Manager notes

State on 2026-12-12 (real database, read-only): runs <run id>, <run id>, and <run id> are `failed` with their policy approval kept; jobs <run id>, <run id>, and <run id> are APPLYING; each has an active manager-owned `possible-submission` hold; the pass's receipt checks are `absent` (13:00:11Z).
Their only post-approval captures show Pinpoint's form re-rendered with the validation summary and Submit Application, so nothing was submitted.
After this track merges, requeue them with `pnpm pipeline:retry --profile real --run <run id> <run id> <run id> --reopen-unsubmitted --reason "Track 235: Pinpoint re-rendered the form with its validation summary naming unanswered required questions; nothing was submitted" --dry-run`, then the same without `--dry-run` (it runs its own fresh receipt check when the mailbox is set up; a found receipt blocks the reopen); an optional manual check first is `pnpm mail:scan --profile real --receipt <run id>` (one reference per call).
The fresh runs will pause for the candidate on the Disclosure, the former and current IDT employee questions, the clearance denied, suspended, or revoked question, and the open security incident report question (plus Military Service and the clearance-eligibility question when no saved answer covers them).
Three IDT jobs meet the default per-company cap of 2 automatic applications per term.
Resolved once a live IDT run reads these questions as required and the three runs are reopened.

Live-confirmed 2026-12-12: runs <run id>, <run id>, and <run id> were reopened as not submitted at 15:54Z (`--reopen-unsubmitted`); re-read runs <run id>, <run id>, and <run id> (15:56Z–16:00Z) read Pinpoint's required questions with their titles, accepted data consent (`(Required) Allow us to process your personal information.`) under `ACCEPT_DATA_CONSENT=1`, signed the accuracy certification (`I certify that my answers on this application are true and complete ... — I certify`) under `SIGN_ATTESTATIONS=1`, and paused (`paused-needs-input`) on the genuine candidate questions (former/current IDT employee, Mandatory Disclosure of Prior or Current Federal Government Employment, security clearance denied/suspended/revoked, open security incident report).

## Refuted causes

- The two questions were never read as fields. Evidence: run <run id>'s decisions_json lists `…_6_text_answer` and `…_22_text_answer` as select fields skipped as optional.
- They are checkbox-group questions. Evidence: the 2026-12-12 GET's props give questionType "multiple_choice" drawn by `Shared::Form::Questions::Singleselect` (a react-select with a mobile select copy), and the submit evidence shows "Select..." under both.
- Something was submitted. Evidence: each capture is Pinpoint's form re-rendered at `…/applications` with the summary and Submit Application; receipt checks absent at 2026-12-12T13:00:11Z.
- The Yes/No questions had no saved answers, so skipping them was right. Evidence: they were labelled "3.questions" (the section legend) and optional; a mapper replay maps "Are you a U.S. Citizen?" to us_citizen.
- Track 233's veteran change caused the refusal. Evidence: the refused questions are the Disclosure and certification lists (not self-identification), skipped as optional in the same decisions.
