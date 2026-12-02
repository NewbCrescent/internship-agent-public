# Oracle's I DECLINE cookie banner covered the email step's Next button

Cantor Fitzgerald's 2027 Technology Infrastructure & Automation Internship (job `<run id>`, `hdow.fa.us6.oraclecloud.com`, stop capture `2026-12-02T03-12-34-531Z-job-step-transition` and trace `trace-job-2026-12-02T03-12-18-541Z.zip`) failed at `/apply/email` with `"the email step's Next button could not be clicked"` (`[b8244086a76]`).
On the job page (`call@41` and `call@53` in `trace.trace`), `followApplyEntry` -> `dismissCookieBanner` -> `rejectCookieConsent` matched Cantor's `[role="dialog"][aria-label*="cookie" i]` banner and returned its three visible controls (`Learn more`, `I CONSENT`, `I DECLINE`), but left the banner open.
After clicking Apply (`call@55`), the page transitioned to `/apply/email`, where `#primary-email-0` was filled, `#legal-disclaimer-checkbox` (`"I agree with the recruitment privacy terms"`) was checked, and the enabled `NEXT` button was completely covered by `.cookie-consent-modal`, so `visiblePointIn` returned `null` and the fallback center click timed out at 10 s intercepted by `#cookieConsentMessage`.

Cause:
1. `REJECT` in `packages/browser/src/cookie-consent.ts` only placed `(?:i\s+)?` in front of `(?:do not|don't)...` and omitted `consent`, so `"I DECLINE"` (`"i decline"`) did not match `REJECT` and `chooseConsentControl` returned `null`.
2. Oracle's email/PIN steps (`packages/browser/src/ats/oracle-apply.ts`) never called `rejectCookieConsent(page)` on `submitEmail` (affecting direct `/apply/email` entries or carried-over banners) or as a fallback in `clickVisible` when `visiblePointIn` returns `null` (affecting late-rendered cookie banners).

Fix (Track 126):
- Updated `REJECT` in `packages/browser/src/cookie-consent.ts` to accept an optional `i ` prefix on `reject|decline|deny|refuse` and include `consent` in `do not|don't` (still never clicking `"I CONSENT"` or accept-only banners).
- Added `await rejectCookieConsent(page)` in `submitEmail` (after `terms-declined`, before touching form controls) and as a one-shot fallback in `clickVisible` when `visiblePointIn` returns `null` (before re-checking `visiblePointIn` and clicking Next or Verify).

Regressions: `pnpm test:browser-worker:fast` (`chooseConsentControl` for Cantor's exact captured candidate set plus `"I reject"` / `"I do not consent"` variants, and `"I consent"` alone returning `null`) and `pnpm test:browser:oracle-apply` scenarios (29)–(30) (direct `/apply/email` start run and late-rendered banner over `Next`, each clicking `I DECLINE` once, `I CONSENT` 0, and `Next` once). Kept in `bugs/open/` until a live retry of `<run id>` confirms progression past `/apply/email`.

fixture: captured 2026-12-02 (email step HTML, Next box, and cookie banner text, classes, and controls captured from stop evidence and run trace; cookie click-to-dismiss behaviour modelled)

## Refuted causes

- `COOKIE_CONSENT_ROOTS` failed to match Cantor's cookie banner. Evidence: `trace-job-2026-12-02T03-12-18-541Z.zip` (`call@41` and `call@53`) shows `collectConsentControlsIn` matched the dialog and returned `Learn more`, `I CONSENT`, and `I DECLINE`.
- `NEXT` was disabled or missing, or the recruitment privacy terms box was declined. Evidence: `2026-12-02T03-12-34-531Z-job-step-transition/evidence.json` and `screenshot.png` show `#primary-email-0` filled, `#legal-disclaimer-checkbox` checked, and `<button type="submit" aria-label="Next">` enabled; `trace.trace` `call@135` timed out on pointer interception by `#cookieConsentMessage` in `.cookie-consent-modal`.
- Part of `NEXT` was uncovered so `visiblePointIn` could click around the banner as on Worthington (Track 120). Evidence: `screenshot.png` and `trace.trace` `call@135` (`point: {x: 879.02, y: 442.22}`, center of `815.55,418.20 126.95x48.05`) show `visiblePointIn` found no uncovered grid point because `.cookie-consent-modal` covered the entire button.
