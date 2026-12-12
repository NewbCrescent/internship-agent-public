**Paycom's Getting You Started step (Track 229, 2026-12-12).**
Paycom's Apply opens a "Getting You Started" dialog on `paycomonline.net` that asks for the legal first name, legal last name, email, and the email again before its application.
The orchestrator takes the step in start, continue, and submit through `passPaycomStartStep` (`packages/agent/src/paycom-start-step.ts`), which uses the page's Paycom steps (`page.paycom`, `packages/browser/src/ats/paycom-start.ts`).
It types only the saved legal first name, legal last name, and email (the email in both email boxes), reads the boxes back where the page reports their values, and clicks "Continue To Application" once.
It never clicks Sign In, Create Account, the dialog's close button, or a cookie notice, and it never types anything else.
The pass is logged on the timeline without the name or the email, and the generic filler then reads and fills the form behind the step.
A password box (an account with a password) or a verification-code box after the step stops as the candidate's account stop (needs the candidate, an account-stop hold owned by the candidate), since the agent never creates Paycom accounts or enters Paycom codes.
A CAPTCHA before or after Continue To Application stops as a site safeguard, and the agent never solves it.
Any other outcome (no expected boxes, boxes that do not keep the values, no single Continue To Application button, a dialog that stays, or a profile without a legal name or email) stops with a fixed reason the auto-fix loop picks up.
A page without the Paycom steps (an in-memory test page) keeps the Track 77 wall from `siteWallReason`.
Paycom's text boxes carry `autocomplete="new-password"`, so a password box is recognized only by `type="password"`.
The pages after Continue To Application were never captured; the browser fixture (`testing-harness/browser/fixtures/paycom-getting-you-started.html`) models them.
Several-page Paycom applications (the stepped walk) do not take the step again on continue or submit yet.
Regression: `testing-harness/browser-worker/paycom-start-track229.integration.test.ts`, `testing-harness/agent/paycom-stop-classification-track229.integration.test.ts`, and `pnpm test:browser:paycom-start`.
