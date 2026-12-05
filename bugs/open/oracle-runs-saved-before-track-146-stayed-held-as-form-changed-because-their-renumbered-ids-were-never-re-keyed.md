# Oracle runs saved before Track 146 stayed held as form changed because their renumbered ids were never re-keyed

Found 2026-12-05 (Track 171, from the board's blocker b81b13f5447: "oracle: the approved answers were no longer on the application form at the submit click, so nothing was clicked").
Run ids are the runs' first eight characters; no saved value, chosen option, or answer is recorded here.

Two Oracle Candidate Experience runs were held only by this: Lazard <run id> (2027 AI Engineer Summer Internship) and Corvane <run id> (Software Engineering Intern, Summer 2027), both held at their automatic submit around 2026-12-05T02:13Z.
Both were saved before Track 146 merged (<run id>, 2026-12-04T00:10Z): Corvane <run id> was created 2026-12-03T05:44Z and Lazard <run id> 2026-12-03T17:21Z, so their decisions carried no field identities.
Oracle's control ids are `<OracleName>-<renderCounter>`, and the counter changes when Oracle redraws a block (see `bugs/resolved/the-agent-uploaded-the-resume-into-oracles-import-your-profile-box.md`); Lazard's fill load (2026-12-03) was before Oracle's emailed-code step for a new candidate, while its later loads were PIN-verified.

Evidence (decision records read read-only on 2026-12-05):
- Lazard's hold said "6 answer(s)", and its value decisions without an identity are exactly six: lastName-24, firstName-25, knownAs-29, email-30 (fills), attachment-upload-2 (the resume upload), and fullName-5 (fill).
Every decision that did carry an identity (stamped at the 2026-12-05T01:15Z continue because its old id happened to exist on that load: the five Oracle choice questions, the self-identification fields, the country code, the phone, the site link, attachment-upload-4) was on the form at the submit load, so the submit load showed the same form with only the contact block and attachments renumbered.
- Corvane <run id>'s hold said "17 answer(s)": 16 value decisions without an identity (name and email, five address fields, four Oracle choice questions, disability, gender, veteran status, full name) and one stamped decision absent.
- At Corvane's continue (about 01:27Z) its resume upload decision attachment-upload-4 was stamped with the identity "upload cover letter", because on that load the id named the cover-letter input; with that stamp a later re-key would have treated the resume decision as the cover letter.
- Corvane's single-run answer to its DoD question was still an action "pause" decision after the continue, because the continue could not find its field under the stale id, so it would never have been filled.
- Oracle's run traces stop recording at its emailed-code step, so no DOM of the later loads exists; their screencast frames show "Confirm Your Identity" on both later loads.

Relation to Corvane run <run id> (posting <run id>, same tenant, also saved before Track 146 and reopened by Track 144 from <run id>): it was continued at 01:26Z and submitted at 02:14Z, because its submit load happened to reuse the fill load's numbering, so the absent check passed and the policy clicked; it is held as a possible submission (receipt check 11:51Z "truncated") and counts once toward Corvane's company cap of two, so <run id> is not capped.
That posting's form never had a resume input (runs <run id>, <run id>, <run id>: only an attachment-upload-4 skip).

Causes:
1. Track 146's `fieldIdRemap` (`packages/browser/src/field-identity.ts`) re-keys only when identities cover every form field one to one, so a run saved before Track 146 was never re-keyed on an Oracle continue or submit load, and `absentDecisionFields` correctly held it.
2. A continue that could not re-key the run still stamped every carried decision whose old id existed on that load with that load's identity (`withFieldIdentities` in `continueBrowserRun`), so a stale id could take another question's identity.
3. After a form-changed hold nothing could take the run up in place: `answeredContinueBlocker` refused it (an open safeguard pause), and `continuedAutoSubmitBlocker` refused any run with an earlier policy approval except Track 147's Workday case, so only a reopen (a fresh run that asks the single-run answers again) was left.

Fix (Track 171):
- `oracleNameRemap` and `formRemap` (`packages/browser/src/field-identity.ts`): on an Oracle Candidate Experience form, when the identities cannot decide, ids are matched by Oracle's control name (the id without its trailing counter), in render order within a name, only when the run's records and the form show exactly the same names with the same count each; identities stamped at planning time must still match, identities a pre-146 run got later by id are not read, and every paused question must read the same on its new field. `rekeyToForm` uses it as a fallback and re-stamps each moved decision from its new field.
- `continueBrowserRun` stamps no identity on a carried decision that had none when the load did not re-key the run.
- The next pass continues a one-page run held only by the form-changed hold once (`formChangedRecheckBlocker`, `packages/agent/src/continued-auto-submit.ts`); its continue clears the hold when the records re-key one to one and every approved answer is on the form (timeline "Form-changed hold cleared: …"), otherwise it logs "Form-changed hold kept: …" and the run is not continued again; the sweep may then approve a run whose earlier policy approvals (at most two) each ended only in that hold, with no other submit outcome and no capture, and whose hold a continue cleared (`formChangedApprovalsNeverSubmitted`).
The submit-time `absentDecisionFields` hold is unchanged.

Regressions: the "Oracle control names (Track 171)" cases in `testing-harness/browser-worker/recognition-planner.test.ts` (`pnpm test:browser-worker:fast`), the two Track 171 submits in `testing-harness/browser-worker/run-lifecycle.integration.test.ts` (`pnpm test:browser-worker:local`), and the Track 171 cases in `testing-harness/agent/continued-auto-submit.integration.test.ts` (`pnpm test:agent:continued`).

Depends on Track 170: both held runs still reference base resume <run id>, superseded 2026-12-05T06:19Z, so their continue needs Track 170's rebind or it fails "replaced by a newer upload".

Not fixed here: on a continue that cannot re-key a pre-146 run on another site, carried decisions are still filled by their old ids.

fixture: modelled (field-id shapes, counts and stamps read read-only from the decision records of runs <run id>, <run id> and <run id> on 2026-12-05; Oracle's run traces stop at its emailed-code step, so no DOM of the later loads exists; names in tests are fictional)

Open until a live pass clears and submits an Oracle form-changed hold.

## Refuted causes
- The submit gate misread an Oracle review or summary page. Evidence: Oracle's one-page form has no review step before Submit; Lazard's 6 absent answers are exactly its 6 value decisions without an identity (lastName-24, firstName-25, knownAs-29, email-30, attachment-upload-2, fullName-5), and every decision carrying an identity was found at the submit load (run <run id>, decisions_json, 2026-12-05T02:13:52Z failure).
- The submit load never got past Oracle's email or code step, so no form was read. Evidence: a load showing none of the run's fields throws "The application form was not found …" before the absent check (submitBrowserRun); both runs logged the form-changed hold, so some approved answers were on the form.
- Oracle reset or cleared the answers on its last step. Evidence: the guard throws before anything is typed or clicked (no post-submit evidence, failure 0.8 s and 0.8 s after the trace save); the hold compares field ids, not values.
- A fresh browser session reloads an unsaved, empty form. Evidence: same as above; the identity-carrying fields were present at the submit load.
