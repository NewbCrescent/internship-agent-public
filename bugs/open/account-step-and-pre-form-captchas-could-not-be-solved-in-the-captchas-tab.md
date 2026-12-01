# Account-step and pre-form CAPTCHAs could not be solved in the CAPTCHAs tab

Track 113's CAPTCHAs tab listed CAPTCHAs on a site's account step and on steps before the form as not solvable.
On 2026-11-30 Lutron's iCIMS host (studentopportunities-lutron.icims.com) held job <run id> on "iCIMS shows a CAPTCHA, and the agent never solves CAPTCHAs", and its 12 other ready packages were not started because the host's hold kept them waiting.
The Lutron capture (2026-11-30T19-27-41-614Z-icims-account) shows the email step with the acknowledgment box ticked and an hCaptcha image challenge popped over it after the agent's Next, inside iCIMS's same-host content frame, which the run's own challenge read (the top document) does not see.
Two Workday security checks (CMU) and four SmartRecruiters DataDome pages were listed as well, and Oracle email-step or Jobvite consent CAPTCHAs could not be handed over.

Track 114 fix (2026-11-30):
- `withChallengeHandoff` sets `handOffChallenge(read)` (an adapter's own read handed to the candidate through the same controller, relay rules, and timeouts) and switches the page to candidate reads (`candidate-reads.ts`), so the iCIMS, Oracle, and Jobvite adapters count a solved widget as gone inside a session only.
- `ensureIcimsAccount` takes a `handOff` in a session: a CAPTCHA goes to the candidate (at most three turns), the step continues once it is gone, the create-profile form is never submitted twice, and a timed-out or cancelled turn holds the host exactly as before.
- The session passes the iCIMS account runtime to the run, and the `icims-application` capture keeps the content frame's text.
- The listing makes an iCIMS account-step CAPTCHA solvable while iCIMS accounts are on, the host's saved state allows a run, and no account exists on the host yet; Oracle email-step and Jobvite consent CAPTCHAs become the "step" kind and continue after the solve (Oracle's Next is never clicked again).
- Lutron's applications are still not submitted: the run stops at iCIMS's application, which the agent does not fill yet (`icims-applications-stop-after-the-account-step.md`).
- Track 115 (2026-11-30) walks iCIMS's application after the account step (modelled), so a solved Lutron CAPTCHA can now lead to a policy submit held as a possible submission until a receipt check, and an existing account no longer keeps a host's CAPTCHA from being solvable.

fixture: modelled
The invisible-hCaptcha-after-Next shape (`testing-harness/browser/fixtures/icims-account.html?fixture=invisible`) is modelled from the 2026-11-30 Lutron capture, not captured markup.
This stays open until a live session on studentopportunities-lutron.icims.com confirms that the candidate's solve lets the account step continue.
Whether iCIMS's hCaptcha callback sends the email step by itself after the solve is not verified live; if it does not, the agent takes the email step again, which creates nothing.

Not made solvable, with evidence:
- Workday's security check (CMU <run id> and <run id>, Harbor <run id>) is a block page with only a Support ID and no challenge (capture 2026-11-30T19-28-59-115Z-workday-entry), so there is nothing to hand over; it is now listed with that reason.
- SmartRecruiters DataDome pages (LLNL <run id>, BEUMER <run id>, Intuitive <run id>, MET <run id>) stay not solvable: SmartRecruiters is never sent automatically (the candidate's decision), its one-click fields are not read, and a later submit reopens the page without a session.
- Workday account-step CAPTCHAs stay listed and not solvable: Workday's adapter reads its challenges inside its own walk, and no real run has held on one.

## Refuted causes

- Workday's security check is a challenge the candidate could solve in the tab. Evidence: CMU <run id> capture 2026-11-30T19-28-59-115Z-workday-entry shows Workday's Security Check page with only a Support ID and challenge null.
- iCIMS shows its CAPTCHA before the email step's Next. Evidence: Lutron <run id> capture 2026-11-30T19-27-41-614Z-icims-account shows the acknowledgment box ticked and the challenge over the email step.
