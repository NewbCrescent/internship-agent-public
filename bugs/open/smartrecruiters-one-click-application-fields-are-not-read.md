# SmartRecruiters one-click application fields are not read

Found 2026-11-27 in Track 70's triage of the "No application form was found at <site>" stops.
LLNL (<run id>) on 2026-11-27 04:11 UTC reached SmartRecruiters' one-click application (/oneclick-ui/company/<company>/publication/<id>) with no DataDome (stop capture 2026-11-27T04-11-18-165Z-job-no-form).
The page showed "Easy Apply", Personal information, Experience, Education, Your Profiles, Resume, Message to the Hiring Team, and a Next button, all drawn as SmartRecruiters `spl-*` web components (`spl-input`, `spl-phone-field`, `spl-autocomplete`, `spl-dropzone`, `spl-textarea`).
The agent read no field and stopped "No application form was found … It may sit behind an Apply button".
Next step: a SmartRecruiters one-click adapter that reads those components (their inputs are not in the light DOM the capture shows), with a fixture from a capture of the components' inner markup; smartrecruiters stays in ATS_KINDS_NEEDING_APPROVAL.
Related: smartrecruiters-application-pages-show-datadome-to-the-agents-browser.md.
Track 102 (2026-11-28): such a page with no field now stops with "SmartRecruiters' one-click application at jobs.smartrecruiters.com draws its fields as SmartRecruiters page components the agent does not read yet, and SmartRecruiters applications are never sent automatically; apply in your own browser at <posting>." (`smartRecruitersOneClickReason`, after the DataDome, closed-posting, and sign-in checks) instead of "No application form was found … It may sit behind an Apply button"; the adapter is still missing, and LLNL's two postings stay with the candidate (both had candidate-approved submits on 2026-11-20 and 2026-11-21, so they are not requeued automatically).
Track 121 (2026-12-01): LLNL <run id>'s 2026-11-27 stop predates that message, so `pnpm pipeline:settle --job <run id> --from-capture` restates it from its stop capture; the adapter is still missing.

## Refuted causes

- LLNL's 2026-11-27 stop was DataDome. Evidence: stop capture 2026-11-27T04-11-18-165Z-job-no-form shows the one-click form's sections and no challenge.
- Track 102: LLNL's DevOps posting was closed. Evidence: SmartRecruiters' public postings API answered active true for LLNL posting 3743990016985486 on 2026-11-28.
