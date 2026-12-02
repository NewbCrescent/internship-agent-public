# Phenom expired-job pages were not read as closed postings

Found 2026-12-02 in Track 130's triage of the several-page-form blocker (b900844b4b2).
Cisco's posting (<run id>, `careers.cisco.com`, a Phenom career site) has closed: the job URL answers HTTP 410, its Phenom page data holds no job (`jobDetail` hits 0), and the page's expired view says "Thanks for your interest in Cisco. We are not accepting new applications for this role at this time."
MITRE's Phenom pages (`careers.mitre.org`) carry Phenom's other expired-view wording in their server HTML: "We're sorry…the job you are trying to apply for is no longer available."
Cause: `closedPostingNotice` did not know either wording, so a run on such a page would stop as "No application form was found …" instead of skipping the job as "Posting closed".
Fix (Track 130): two `CLOSED_POSTING` alternatives in packages/browser/src/site-navigation.ts ("we are|we're not accepting new applications for this role|position|job" and "the job you are trying to apply for is no longer available"), read on any host like SmartRecruiters' "This job has expired".
Regressions: the new `closedPostingNotice` cases in testing-harness/browser-worker/ats-classification.test.ts (`pnpm test:browser-worker:fast`) and the Phenom case in testing-harness/browser-worker/run-lifecycle.integration.test.ts (`pnpm test:browser-worker:local`).
Live read-only check (2026-12-02, headless Chromium, fresh context, no clicks): Cisco's job page answered HTTP 410, its `document.body.innerText` holds "We are not accepting new applications for this role" and `closedPostingNotice` returns it, and it shows no visible input, select, or text box; MITRE's open job page (R117796) answered HTTP 200, and neither its innerText nor its rendered DOM holds the expired-view wording, so `closedPostingNotice` returns null there.
Not verified live: a run on the Cisco job after the change.

fixture: captured 2026-12-02 (server HTML of Cisco's closed posting and MITRE's Phenom template, fetched read-only; names fictional in the tests)

## Refuted causes

- Cisco's stop was a form that needs an adapter. Evidence: HTTP 410 and jobDetail hits 0 on 2026-12-02.
