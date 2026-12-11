# SmartRecruiters one-click application fields are not read

Found 2026-11-27 in Track 70's triage of the "No application form was found at <site>" stops.
LLNL (<run id>) on 2026-11-27 04:11 UTC reached SmartRecruiters' one-click application (/oneclick-ui/company/<company>/publication/<id>) with no DataDome (stop capture 2026-11-27T04-11-18-165Z-job-no-form).
The page showed "Easy Apply", Personal information, Experience, Education, Your Profiles, Resume, Message to the Hiring Team, and a Next button, all drawn as SmartRecruiters `spl-*` web components (`spl-input`, `spl-phone-field`, `spl-autocomplete`, `spl-dropzone`, `spl-textarea`).
The agent read no field and stopped "No application form was found … It may sit behind an Apply button".
Next step: a SmartRecruiters one-click adapter that reads those components (their inputs are not in the light DOM the capture shows), with a fixture from a capture of the components' inner markup; smartrecruiters stays in ATS_KINDS_NEEDING_APPROVAL.
Related: smartrecruiters-application-pages-show-datadome-to-the-agents-browser.md.
Track 102 (2026-11-28): such a page with no field now stops with "SmartRecruiters' one-click application at jobs.smartrecruiters.com draws its fields as SmartRecruiters page components the agent does not read yet, and SmartRecruiters applications are never sent automatically; apply in your own browser at <posting>." (`smartRecruitersOneClickReason`, after the DataDome, closed-posting, and sign-in checks) instead of "No application form was found … It may sit behind an Apply button"; the adapter is still missing, and LLNL's two postings stay with the candidate (both had candidate-approved submits on 2026-11-20 and 2026-11-21, so they are not requeued automatically).
Track 121 (2026-12-01): LLNL <run id>'s 2026-11-27 stop predates that message, so `pnpm pipeline:settle --job <run id> --from-capture` restates it from its stop capture; the adapter is still missing.

## Fix (Track 210)

`collectSmartRecruitersControlsIn` (packages/browser/src/ats/smartrecruiters-oneclick-controls.ts) reads the one-click fields inside the `spl-*` hosts' open shadow roots, and `createPlaywrightPage`'s `collectControls` and `readFields` append them only on one-click addresses.
`walkSmartRecruitersOneClick` (packages/browser/src/ats/smartrecruiters-oneclick.ts) fills each page, clicks only the footer's own Next, and stops at the footer Submit; `smartRecruitersSteppedSite` (packages/agent/src/smartrecruiters-oneclick-run.ts) runs it with the several-page machinery from `startBrowserRun`, `continueBrowserRun`, and `submitBrowserRun` (packages/agent/src/browser-orchestrator.ts).
`startBrowserRun` waits up to 15 seconds for the one-click fields before the page is read as formless.
The saved run's suggested site type keeps SmartRecruiters out of the auto-submit policy; the candidate approves each submit, and `ATS_KINDS_NEVER_AUTO_SUBMITTED` is unchanged.
Regressions: `pnpm test:browser:smartrecruiters-oneclick` (testing-harness/browser/smartrecruiters-oneclick-run.ts with fixtures/smartrecruiters-oneclick.html) and testing-harness/browser-worker/smartrecruiters-oneclick.test.ts (`pnpm test:browser-worker:fast`).
fixture: modelled
Evidence used: LLNL's stop capture 2026-11-27T04-11-18-165Z-job-no-form (the light DOM), LinkedIn's (<run id>) and AbbVie's (<run id>) run traces of 2026-12-09 and 2026-12-08 (14 shadow-piercing inputs counted at the stop, none collected), and SmartRecruiters' public one-click bundles read 2026-12-10 (the shadow templates).
Not resolved until a live run on a held SmartRecruiters job (AbbVie <run id>, Intuitive Surgical <run id>, LinkedIn <run id>, LLNL <run id>) reaches the approval step.
Still open: Experience and Education entries are not added (a required section with no entry pauses the run), screening radios, lists, and dates are not read (a required one pauses), the phone's country picker is left at its default, the real City suggestion wording is unknown, invalid fields inside shadow roots are not read (a refused Next ends as the "did not move on" hold), and SmartRecruiters' confirmation page is uncaptured.

## Refuted causes

- LLNL's 2026-11-27 stop was DataDome. Evidence: stop capture 2026-11-27T04-11-18-165Z-job-no-form shows the one-click form's sections and no challenge.
- Track 102: LLNL's DevOps posting was closed. Evidence: SmartRecruiters' public postings API answered active true for LLNL posting 3743990016985486 on 2026-11-28.
- The one-click form had not finished drawing when the agent read it. Evidence: LinkedIn's run trace of 2026-12-09 (job <run id>) counted 14 shadow-piercing inputs on the page when the stop fired; collectControlsIn never enters the spl-* shadow roots.
