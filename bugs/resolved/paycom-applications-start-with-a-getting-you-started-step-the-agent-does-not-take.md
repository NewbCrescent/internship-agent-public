# Paycom applications start with a Getting You Started step the agent does not take

Found 2026-11-27 in Track 77's triage of the "The application site type was not recognized automatically" blocker (b096af2a79d).
Roto's posting (Creative Developer Intern) is on Paycom (`paycomonline.net/v4/ats/web.php/portal/<portal>/jobs/141319`); run <run id> paused at 2026-11-27 12:52 UTC as an unrecognized site needing input.
Its stop evidence (`applications/d9575d3e-a0d1-45bd-98b7-13511b62d38e/stop-evidence/2026-11-27T12-52-55-140Z-0c77fbff-79e2-490d-813d-d971cac258d1-unanswerable-question/`, real workspace) shows that Paycom's Apply opens a "Getting You Started" dialog: Legal First Name, Legal Last Name, Email Address, Confirm Email, a "Continue To Application" button, and Sign In / Create Account.
Continuing sends the name and email to Paycom before the application itself appears, and a run left awaiting approval on that dialog would click the posting's Apply behind it at submit time.
Change so far (Track 77): `siteWallReason` (`packages/browser/src/site-navigation.ts`) names the step on `paycomonline.net` and `paycomonline.com` (a Confirm Email field and no upload) before anything is typed: "Paycom asks for your name and email at <host> ("Getting You Started") before its application, and the agent has no Paycom adapter yet. Apply in your own browser."
Regression: the Paycom cases in `testing-harness/browser-worker/ats-classification.test.ts` (`pnpm test:browser-worker:fast`).
Next step: a Paycom adapter needs a capture of the pages after "Continue To Application", which sends the candidate's name and email (a form submit outside Track 77's read-only clearance; the manager decides).
fixture: captured 2026-11-27 (the stop evidence's text and region; the wall's cases use its four labels)
Update 2026-12-01 (Track 120): Roto's run of 2026-11-28 stopped with an Oracle email-step reason at paycomonline.net instead of this step's reason (see bugs/resolved/oracles-email-step-ran-on-paycoms-getting-you-started-step.md); the Oracle step is now taken only on Oracle addresses, so this step's own stop shows.
Update 2026-12-12 (Track 229): the step is taken: `passPaycomStartStep` (`packages/agent/src/paycom-start-step.ts`) types the saved legal first and last name and the email into both email boxes through `paycomStartSteps` (`packages/browser/src/ats/paycom-start.ts`), clicks Continue To Application once, and stops on a password box or a verification-code box as the candidate's account stop, on a CAPTCHA as a site safeguard, and otherwise with a fixed reason; the wall above remains only for a page without the Paycom steps.
Regression (Track 229): `testing-harness/browser-worker/paycom-start-track229.integration.test.ts`, `testing-harness/agent/paycom-stop-classification-track229.integration.test.ts`, and `pnpm test:browser:paycom-start`, each failing on the old code.
fixture: modelled 2026-12-12 (Track 229: the step's labels, its field ids, the Confirm Email markup, and the button text captured 2026-11-28; the dialog container and every page after Continue To Application modelled)
The bug stays open until a live Paycom run shows what follows Continue To Application.

Live-confirmed 2026-12-12: Roto job <run id>'s 15:08Z retry passed Paycom's Getting You Started step with the saved name and email, then Paycom showed a CAPTCHA (candidate by hand).

## Refuted causes

- The Getting You Started step itself needs a Paycom account or password. Evidence: Roto's 2026-11-28 captures (run <run id>'s unanswerable-question capture and the 05:08 job-step-transition capture) show only the four name and email boxes and Continue To Application, with Sign In and Create Account as separate links.
- The generic filler cannot type into Paycom's boxes. Evidence: run <run id>'s decisions filled firstName, lastName, and email without a fill fault and paused only on confirmEmail, which had no saved answer.
