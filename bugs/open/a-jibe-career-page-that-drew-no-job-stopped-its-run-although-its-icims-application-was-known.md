# A Jibe career page that drew no job stopped its run although its iCIMS application was known

Found 2026-12-11 (Track 225, auto-fix loop) from board blocker bcdb8e318e7.

## Evidence

Post Holdings <run id>: at discovery (2026-12-11T00:16:13Z) the Jibe wrapper page's `window.jobDescriptionConfig.job.apply_url` was recorded as the Track 167 note "Application address from the posting page: https://michaelfoodshrjobs-postholdings.icims.com/jobs/39071/login".
`jobs.external_application_url` is null, so `applicationUrlFor` gave the wrapper address `https://jobs.postholdings.com/jobs/39071`, and the automatic run opened it.
The stop capture `data/profiles/real/applications/4c30afa0-…/stop-evidence/2026-12-11T00-20-15-872Z-job-no-form/` is at `https://jobs.postholdings.com/careers-home/jobs/39071`, with `region.applyControls: []`; its text and screenshot show only the careers-home template (header links, benefits and EEO boilerplate, footer), with no job title, no description, and no Apply control.
The run trace was pruned.
A read-only anonymous fetch of the public page (2026-12-11) redirects to /careers-home/jobs/39071, and its HTML still states the title and the same apply_url and holds Angular templates with "Apply Now".
Why the agent's browser drew no job on that page is not established from the evidence (no trace; the Angular app may not have rendered that brand's job, or timing, or something else).
Other Jibe-wrapped postings with the same note reach exactly the noted address through their Apply button: Keysight <run id>'s iCIMS evidence (2026-12-09) is at `https://careers-keysight.icims.com/jobs/54637/login`, the address its note names.
22 records in the real workspace carry such notes.
This also answers, in kind, the open question in `bugs/open/one-posting-listed-at-two-addresses-became-two-applications.md` about ViaSat's Jibe stop on 2026-11-25: a run with a noted iCIMS address no longer depends on the wrapper drawing its Apply entry.

fixture: modelled (the wrapper page from the stop capture; the iCIMS step modelled like the existing iCIMS fixtures; hosts fictional)

## Refuted causes

- An Apply control the apply-entry rule does not recognize. Evidence: the stop capture (2026-12-11T00-20-15-872Z) lists no apply controls and its text and screenshot hold no job title, description, or Apply wording.
- The posting closed. Evidence: the public page fetched read-only on 2026-12-11 after the stop still states the title and its apply_url, and the capture shows no closed notice.
- No ATS address was known. Evidence: the discovery note of 2026-12-11T00:16:13Z names https://michaelfoodshrjobs-postholdings.icims.com/jobs/39071/login.

## Fix (Track 225, awaiting live confirmation)

`postingPageStartUrl` (`packages/agent/src/application-identity.ts`) returns the latest noted address when the run's address is a generic employer page that names no application itself and the record's posting-page notes name exactly one application, an iCIMS one.
`startBrowserRun` (`packages/agent/src/browser-orchestrator.ts`) opens that address instead of the wrapper page, skips the Greenhouse embed lookup, and logs "The posting page at <wrapper host> names its iCIMS application at <address> (read at discovery); the run opens it there."
Nothing is guessed or bypassed: the address is the one the page itself states its Apply leads to.
Docs: `docs/technical/06-job-posting-model/458-wrapper-page-runs-open-the-noted-icims-application-track-225.md`.

This stays open until a live run of <run id> (after `pnpm pipeline:retry`) reaches iCIMS.

## Regression

`testing-harness/browser-worker/jibe-apply-address-track225.integration.test.ts` (`pnpm test:browser-worker:local`, registered in `testing-harness/manifest.d/track-225.mjs`): an automatic run at a wrapper page with a noted iCIMS address opens only that address and stops at iCIMS's account step with the timeline note; without a note it opens the wrapper and keeps the no-form stop; `postingPageStartUrl` returns the later of two notes of one job and null for a reserved host, an ATS address, no note, two different iCIMS jobs, and a non-iCIMS note.
