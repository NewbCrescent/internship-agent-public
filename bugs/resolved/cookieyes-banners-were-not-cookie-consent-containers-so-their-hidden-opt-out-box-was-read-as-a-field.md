# CookieYes banners were not cookie-consent containers, so their hidden opt-out box was read as a field

Found 2026-11-28 by Track 97 on Zipline <run id> (`https://www.zipline.com/open-roles/7894335003?gh_jid=7894335003`, stop capture 2026-11-27T22-51-44-567Z-job-no-form).
A read-only headless probe of the public posting (2026-11-28) found CookieYes's current markup:
`div.cky-consent-container.cky-box-bottom-right` (role="region", aria-label "We value your privacy", visible) holding `.cky-consent-bar` with `button.cky-banner-btn-close` (aria-label "Close") and `button.cky-btn.cky-btn-do-not-sell` ("Do Not Sell or Share My Personal Information");
`div.cky-modal` (visibility hidden but laid out, so it has client rects) holding `div#ckyPreferenceCenter.cky-preference-center` (role="dialog", aria-modal="true", aria-label "Opt-out Preferences") with a Close button, the hidden `input#ckyCCPAOptOut.cky-opt-out-checkbox[type=checkbox]`, and Cancel and Save My Preferences buttons;
an empty `div.cky-hide.cky-overlay`; and CookieYes's stylesheet naming `.cky-btn-revisit-wrapper` (its floating revisit button).

Cause: `COOKIE_CONSENT_ROOTS` (`packages/browser/src/cookie-consent.ts`) and its 10 in-page copies named only CookieYes's legacy `#cookie-law-info-bar`, and neither CookieYes aria-label says "cookie".
So `collectControlsIn` read the hidden `#ckyCCPAOptOut` as a checkbox field, the orchestrator skipped `followApplyEntry` and its 8 s Apply and embed polling, the walker was told the page had a question, and `dismissCookieBanner` never saw the banner.

Fix (Track 102): `.cky-consent-container`, `.cky-modal`, and `.cky-btn-revisit-wrapper` are in `COOKIE_CONSENT_ROOTS` and in every in-page copy (cookie-consent.ts, site-navigation.ts, stepped-form.ts, handshake-executor.ts's `collectControlsIn` and `findSubmitIndex`, announcement-dialog.ts, standing-dialog.ts).
CookieYes's opt-out banner now gets its Close (never "Do Not Sell", never accept), and a GDPR CookieYes banner gets "Reject All".

Regressions: `pnpm test:browser-worker:fast` (ats-classification.test.ts: every in-page copy equals `COOKIE_CONSENT_ROOTS`, CookieYes included; the CookieYes chooser cases) and `xvfb-run -a pnpm test:browser:site-navigation` (the CookieYes scenario, fixture `testing-harness/browser/fixtures/cookieyes-posting.html`: no field read, the banner closed, the page followed and walked to its Greenhouse embed, real fields beside the banner still read).
Not verified live: a run on a CookieYes page after the change.

fixture: captured 2026-11-28 (a read-only headless probe of the public zipline.com posting; names and ids fictional in the fixture)

## Refuted causes

- The opt-out box was a field of the application. Evidence: the 2026-11-28 probe found #ckyCCPAOptOut with visibility:hidden inside .cky-modal #ckyPreferenceCenter, and the posting's application is its Greenhouse frame (job-boards.greenhouse.io embed for flyzipline, token 7894335003).
