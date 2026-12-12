// Track 229: Paycom's "Getting You Started" step taken with the saved legal name and email, and its account, code, and CAPTCHA stops classified; registered in a sidecar so no shared manifest line is edited.
export const descriptions = {
  "browser-run-lifecycle": "Track 229: also runs testing-harness/browser-worker/paycom-start-track229.integration.test.ts: Paycom's Getting You Started step taken with in-memory pages — the saved legal first and last name and the email typed into both email boxes and read back, Continue To Application clicked once, the form behind it filled and the pass logged without the values (fails on the old code with the Track 77 wall); a password box, a verification-code box, a CAPTCHA before or after Continue, a dialog that stays, no Continue button, boxes that do not keep the values, and a profile without a legal name each stop with their exact reason and no run saved; a candidate-started run stops with a plain error; submit takes the step again and a stop there keeps the run waiting for approval; a page without the Paycom steps keeps the Track 77 wall.",
  "pipeline-scoreboard": "Track 229: also runs testing-harness/agent/paycom-stop-classification-track229.integration.test.ts: Paycom's account and emailed-code stops are the candidate's account stops (needs the candidate, account-stop, owner candidate), its CAPTCHA stops are site safeguards, and its other stops and the Track 77 wall stay automation faults (the account and code cases fail on the old code)."
};
export const tests = {
  "browser-run-lifecycle": ["testing-harness/browser-worker/paycom-start-track229.integration.test.ts"],
  "pipeline-scoreboard": ["testing-harness/agent/paycom-stop-classification-track229.integration.test.ts"]
};
export const suites = [
  {
    id: "paycom-start-fixture",
    features: ["browser"],
    tier: "browser",
    script: "test:browser:paycom-start",
    requires: ["node", "pnpm", "node-sqlite", "playwright-chromium"],
    network: "none",
    mutation: "local-temporary",
    timeoutMs: 300_000,
    reportPrefixes: ["PAYCOM_START_REPORT"],
    description: "Track 229: real Chromium against a routed fictional Paycom posting (testing-harness/browser/fixtures/paycom-getting-you-started.html; the Getting You Started labels, field ids, Confirm Email markup, and button text captured 2026-11-28, the dialog container and every page after Continue To Application modelled): an automatic start run follows Apply, types the saved legal first and last name and the email into both email boxes, clicks Continue To Application once (never Sign In, Create Account, the dialog's close button, or Accept Cookies), and fills the form behind it (fails on the old code with the Track 77 wall); a password box, a verification-code box, a visible hCaptcha, and a dialog that stays each stop with their exact reason and no run saved; hidden hCaptcha frames on the posting are not a challenge."
  }
];
