# A CAPTCHA solved in the dashboard after the submit click never sent the form

Found 2026-11-30 by the candidate in the CAPTCHAs tab: "Zoox — Software Engineer Intern, Software Systems [Summer 2027] / The submit failed: The submit button was clicked but no new confirmation appeared."
The real workspace (read-only) shows job <run id> on jobs.lever.co: the session's run <run id> was approved by the policy at 22:40:37Z, the candidate solved Lever's hCaptcha in the tab at 22:41:35Z, and the post-submit capture at 22:43:35Z shows outcome "unknown", the same `/apply` address, no challenge, no invalid field, and Lever's unchanged application form.
The session then ended as a failed submit, and the hold refresh held the run as a possible submission, so the tab no longer listed it.
Cause: Track 113 never clicked Submit again after a CAPTCHA shown after the submit click and expected the candidate to click Submit in the picture, but the tab gave no clear instruction; Lever kept the form after the solve, so nothing was sent.
Track 100's not-sent proof for Lever needed a visible hCaptcha in the capture, so the unchanged form after the solve read as a possible submission.

Fix (Track 116): `submitAndConfirm` (`packages/browser/src/handshake-executor.ts`) clicks the final submit control exactly once more after a CAPTCHA the candidate solved after the submit click, only under the auto-submit policy's approval (`resubmitAfterSolve`, passed by `submitBrowserRun` in a dashboard session), five seconds after the solve, and only when `resubmitHoldReason` finds the same address, the CAPTCHA's token in the form, no confirmation, no new invalid field or error text, the submit control and every filled field still shown, no click since the first one, and no submit request in Ashby's record.
It never clicks twice; otherwise the tab's status line asks the candidate to click the site's Submit button in the picture, and it says "CAPTCHA done — submitting…" when the agent clicks.
`judgeSubmitCapture` and `challengeNotSent` (`packages/agent/src/unsubmitted-evidence.ts`) read Lever's unchanged form after "CAPTCHA solved by you in the dashboard (…)" on the timeline as not sent (`lever-solved-unsent-evidence`), so such a run is held as a CAPTCHA again, listed in the tab, and the session says nothing was sent.
Details: `docs/technical/09-resumes-and-browser-sessions/145-candidate-solved-captchas-track-113.md` and `docs/technical/04-dashboard-navigation/055-captchas-tab-track-113.md`.

Regressions: the Track 116 cases in `pnpm test:agent:captcha-session:local` (the one click, each guard, the second-solve and site-sent cases, the not-sent reading, and two full sessions) and scenario `h-lever-one-resubmit` in `pnpm test:browser:captcha-handoff`; they fail on the old code.

fixture: modelled (Lever-shaped fake pages and a fictional Lever-shaped fixture; the capture shapes follow the real <run id> evidence.json, values replaced with synthetic ones)

Live check: pending; a modelled fix stays open until a dashboard session on a Lever posting (Zoox <run id> is listed again) confirms the one click sends the form.

## Refuted causes

- The candidate's solve sent the form and the confirmation was missed. Evidence: capture 2026-11-30T22-43-35-964Z-ce8d24c3 still at `https://jobs.lever.co/zoox/…/apply` with Lever's heading "SUBMIT YOUR APPLICATION", the unchanged form, and no confirmation text (readConfirmationFromText null), and no Zoox receipt on the timeline.
- The session gave up before the site answered. Evidence: the timeline shows the solve at 22:41:35Z and the failure at 22:43:38Z, the full two-minute wait after the candidate's turn (`AFTER_CANDIDATE_TURN_MS`).
