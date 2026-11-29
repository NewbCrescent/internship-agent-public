# A Greenhouse job embedded at two Greenhouse hosts was read as two applications

Found 2026-11-28 in Track 97's triage of the board's blocker bd5ac093230 ("No application form was reached at <site>: the page shows no question the agent can fill or ask you about") on Zipline <run id> (`https://www.zipline.com/open-roles/7894335003?gh_jid=7894335003`, stop capture 2026-11-27T22-51-44-567Z-job-no-form).
The page embeds Greenhouse with `<iframe id="grnhse_iframe" src="https://boards.greenhouse.io/embed/job_app?for=flyzipline&token=7894335003&b=…">`, and Greenhouse redirects that frame to `https://job-boards.greenhouse.io/embed/job_app?for=flyzipline&token=7894335003&b=…`.
`embedSourcesOf` returns both (the frame's address and the iframe's `src`), and `greenhouseEmbedTarget` (`packages/browser/src/apply-entry.ts`) keyed its applications by the full address including the host, so one job counted as two applications and nothing was followed.
A read-only headless probe that ran the repo's own `embedSourcesOf` and `greenhouseEmbedTarget` on the live public page found both addresses at the load event and again after 4 s, and the target was null; the repo's `advanceToApplicationForm` on the live page stopped "no-entry".
Context: the page's only main-document control is CookieYes's hidden opt-out checkbox `#ckyCCPAOptOut` (inside `.cky-modal #ckyPreferenceCenter`, not among the cookie-consent roots), read as a checkbox field, so `followApplyEntry` is skipped and only the walker's single embed check runs, which returned null for the reason above.
The job is open: Greenhouse's board API `boards-api.greenhouse.io/v1/boards/flyzipline/jobs/7894335003` answered 200 on 2026-11-28 with the zipline.com page as `absolute_url`, and `job-boards.greenhouse.io/embed/job_app?for=flyzipline&token=7894335003` answered 200 with the job's application.

Fix: `greenhouseEmbedTarget` counts an application once per region, board, and job, keeping the first address read (`embedSourcesOf` lists the live frames first), so the job is followed at the redirected frame's address; two different jobs, boards, or regions still open nothing.

Regressions: the two-hosts case in `testing-harness/browser-worker/ats-classification.test.ts` (`pnpm test:browser-worker:fast`) and the two-hosts embed scenario in `testing-harness/browser/site-navigation-run.ts` (`xvfb-run -a pnpm test:browser:site-navigation`), where `followApplyEntry` and the walker reach the job-boards address with one "embed" hop.
Not verified live: a run on this job after the change.
CookieYes's hidden opt-out checkbox: fixed by Track 102 (`cookieyes-banners-were-not-cookie-consent-containers-so-their-hidden-opt-out-box-was-read-as-a-field.md`).

fixture: captured 2026-11-28 (a read-only headless probe of the public posting: the iframe src and frame address; names, board, and ids fictional in the tests)

## Refuted causes

- Zipline's Greenhouse job was closed (Track 77 saw its board API answer 404). Evidence: boards-api.greenhouse.io/v1/boards/flyzipline/jobs/7894335003 answered 200 on 2026-11-28 with the zipline.com page as absolute_url; the 404 was the guessed `zipline` board.
- The embed was drawn after the agent looked for it. Evidence: the read-only probe found both embed addresses at the load event and greenhouseEmbedTarget still returned null after 4 s.
