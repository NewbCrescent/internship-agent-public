# Oracle's code step read another run's code mailed seconds before its Next click

## What happened

Lazard run <run id> (job <run id>, Oracle Cloud HCM at
icbpjb.fa.ocs.oraclecloud.com) was continued on the 2026-12-05 16:19Z pass
and stopped at 16:20:26Z with "Oracle Cloud HCM at
icbpjb.fa.ocs.oraclecloud.com did not move past its code step after Verify;
nothing else was entered."

Its trace (trace-1736b588-...-2026-12-05T16-19-48-832Z) holds actions and
screencast frames only: Next on the email step was clicked at about
16:19:52.1Z, and the last frame (about 16:19:54.6Z) shows Oracle's "Confirm
Your Identity" PIN screen with six split boxes and VERIFY. Tracing stops for
good when `oracle.enterCode` starts, by design, so no frame after the code
entry exists.

`enterCode` returns "stuck" only after it typed the code, read it back equal,
clicked an enabled Verify, and the PIN screen then stayed for its 30 s
settle. The trace save at 16:20:25.6Z puts the Verify click at about
16:19:55.6Z, so the mail poll took exactly one code on its first read, about
3 s after Next.

## Cause

Corvane run <run id> (another Oracle tenant, ibwujb.fa.ocs.oraclecloud.com)
clicked its own email-step Next at about 16:19:30.6Z in the same pass (trace
trace-d254fbfa-...-2026-12-05T16-19-26-415Z), 21.5 s before Lazard's. Its
code mail fell inside `findOracleVerificationCode`'s 30 s clock-skew window,
and `relevantOracleCodeHeader` accepts any oracle.com / oraclecloud.com
sender regardless of tenant (Oracle's default sender is
"<pod>.fa.sender@workflow.mail.<dc>.cloud.oracle.com"), so Lazard's run
typed the earlier run's code and Oracle refused it with markup the derived
`pinInvalid` selectors do not see.

Control: at 02:12-02:13Z the same two runs ran in the same order 43 s apart
(outside the window), and Lazard passed the same six-box PIN step and
reached its form; its 01:15Z continue passed the PIN too.

Assumption: the Corvane mail's sender was not seen (the mailbox was not
read); the cause holds if it came from an Oracle domain. Lazard's own code
mail comes from notifications.lazard.com.

## Fix (Track 175)

`packages/agent/src/oracle-verification-mail.ts`: Oracle sends a code only
after this run's Next click and pipeline runs are sequential, so mail
received before the click belongs to an earlier run.

- Mail received from `ORACLE_CODE_SAME_MOMENT_MS` (5 s, since IMAP's
  INTERNALDATE keeps whole seconds) before the click on decides first;
  earlier mail never makes a later code ambiguous or replaces it.
- Mail from 5-30 s before the click counts only when nothing later holds a
  code, only once `ORACLE_CODE_EARLY_GRACE_MS` (60 s, or the timeout if
  shorter) has passed since the click (`findOracleVerificationCode`'s
  `acceptEarly`, set by `pollOracleVerificationCode`), and only when
  `specificOracleCodeHeader` ties it to the posting by its company, its
  domain, or its tenant, never by Oracle's sender alone.
- `relevantOracleCodeHeader` is unchanged in behaviour.

## Regressions

The Track 175 cases in `testing-harness/agent/oracle-verification-mail.test.ts`
(`pnpm test:agent:oracle-code`) and
`testing-harness/browser-worker/oracle-email-step.integration.test.ts`
(`pnpm test:browser-worker:oracle`); each fails on the old code.

## Not fixed / boundary

Oracle's wrong-code markup was never captured, so a refused code still reads
as "did not move past its code step after Verify".
Code-entry stops stay uncaptured by design.

## The held run

<run id> cannot be continued by a pass: `answeredContinueBlocker` returns
"continuing it failed, and it has not changed since." (the 16:20:26Z failure
is after the run's 15:23:25Z update).
It needs `pnpm pipeline:retry --run <run id> --reopen-unsubmitted`: its only
open pause is the form-changed hold, its approval was withdrawn, the
02:13:10Z automatic approval is logged since the run began, no post-submit
evidence or possible-submission note exists, and it was never reopened
before (limit 2).

fixture: modelled (pass timing and the PIN screen's six boxes captured from run traces of 2026-12-05; the other tenant's mail sender and Oracle's wrong-code markup not seen; senders and codes in tests are fictional)

Open until a live pass shows an Oracle run passing its code step on its own after another Oracle run's code step in the same pass.

## Refuted causes

- Split code boxes not taking the code. Evidence: the same tenant's six-box PIN step passed at 01:15Z and 02:13Z (run <run id>; the 02:13:52Z form-changed failure runs only on a read form), and enterCode reads the typed boxes back before Verify ("stuck", not "not-entered").
- Verify clicked before the input registered or Verify missing/disabled. Evidence: enterCode returns "not-entered" when no enabled Verify is tagged after the read-back; the result was "stuck".
- A slow transition after Verify. Evidence: at 02:13Z the same run went from Next (~02:13:14.6Z) through the code and the form read to the absent-answer check by 02:13:52Z.
- A stale code from an earlier attempt of the same run. Evidence: Lazard's earlier code mails were at ~01:15Z and ~02:13Z, outside the 30 s window before the 16:19:52Z Next.
- No code or a resend needed. Evidence: "none" and "ambiguous" give other stop texts; "stuck" requires a typed code.
- A CAPTCHA on the email or PIN step. Evidence: every findVisibleChallengeIn read in trace 2026-12-05T16-19-48-832Z returned null, and the last frame shows only the PIN form.
- An unrecognised extra step after the email step. Evidence: the last frame (~16:19:54.6Z) shows Oracle's "Confirm Your Identity" PIN form, which enterCode accepted as the pin screen.
