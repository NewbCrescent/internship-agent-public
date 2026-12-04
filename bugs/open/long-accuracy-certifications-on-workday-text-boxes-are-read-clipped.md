# Long accuracy certifications on Workday text boxes are read clipped

Found 2026-11-25 on the real workspace, in pass 10. On neogen.wd5
(<run id>) the run paused on a required multi-line text box (not a
checkbox) under "I verify that the information given by me in this
application is true, accurate and complete. I understand that if I have
given false information …". Form recognition keeps 300 characters of a
label (`MAX_LABEL` in `packages/browser/src/form-recognition.ts`, the
`browserFieldSchema` label limit), so the label was read clipped ("…")
and the rest, where any request to type a name would be, was not
recorded. A clipped statement is never accepted and the visible part
names no signature, so the box waits for the candidate. Next step: keep
the full label for statement classification (a recognition and schema
change) so a real run shows what the box asks.

Track 149 (2026-12-03) found eight more held stops whose deciding words lie
past the 300-character clip (the export-control questions of CARIAD
<run id>, GDIT <run id>, Oceaneering <run id>, Trimble <run id> and
<run id>, TRI <run id> and <run id>, and Oceaneering's conflict-of-interest
question); the board now files them as "question read cut off: <key>" until
recognition keeps the full label for classification.

Track 152 (2026-12-04) established the full wording of the held stops
where an artifact holds it. CARIAD <run id>'s question (from its run
trace) asks whether the candidate is willing to provide information for
export control and sanctions screening; Oceaneering <run id>'s export
question (from its run trace) asks, after a long export policy, whether
the candidate is located in or residing in listed sanctioned countries or
regions; Oceaneering <run id>'s conflict-of-interest options (from its run
trace and stored options) include a no-conflict option that also speaks
for the candidate's extended family and contracts with Oceaneering's
customers; TRI <run id> and <run id>'s question (from TRI's public Lever
form, read 2026-12-04, since their run traces are empty) is a
deemed-export notice with one acknowledgment option. No stored artifact
holds the full wording of General Dynamics Information Technology
<run id> or Trimble <run id> and <run id>.

The fix: recognition keeps the whole question text (up to 4,000
characters) as the field's `fullLabel` beside the unchanged 300-character
label, including the in-page collector's fuller reading of Lever's
question block; mapping reads both and settles only when they agree
(`reconcileFullQuestion`); `statementOptionHold` holds an
export-screening willingness question, acknowledgment-only options, and a
no-conflict option speaking for family members or others, before option
matching; `usPersonYesNoOption` never answers a willingness question; and
`isQuestionCutOff` decides "question read cut off" from the kept whole
text. `questions:recheck` can now hold as the candidate's questions
CARIAD <run id>, TRI <run id> and <run id>, and Oceaneering <run id>'s
conflict-of-interest stop. A fresh run is needed for General Dynamics
Information Technology <run id> (wording unknown, no matching rule
added), Oceaneering <run id>'s export question, and Trimble <run id> and
<run id>, so the whole text is recorded and used.

Still open: a long accuracy certification or "By typing your name below"
box is still refused by the standing settings, because a standing-consent
basis keeps at most 300 characters; the whole text only shows the
candidate what it asks (the answer inbox's "Full question"). This bug
stays open until a live run confirms the fresh runs above.

Regressions: `testing-harness/domain/full-question-text-track152.test.ts`,
`testing-harness/browser-worker/full-question-text-track152.test.ts`,
`testing-harness/agent/full-question-text-track152.integration.test.ts`,
the Track 152 case in `testing-harness/agent/pause-review.integration.test.ts`,
and the Lever `?export=1` block in `testing-harness/browser/greenhouse-fixture-run.ts`.

fixture: captured 2026-12-04 (CARIAD and Oceaneering wordings from their run traces, TRI's from its public Lever form); modelled for General Dynamics Information Technology and Trimble (no stored artifact holds their full wording; Trimble's shape from Track 124's capture)

## Refuted causes

- Only recognizeFields clips labels, so raising MAX_LABEL alone keeps the whole question. Evidence: TRI <run id> and <run id>'s stored labels are exactly 300 characters with no ellipsis, the in-page slice of collectControlsIn's questionLabelNear.
- CARIAD's stop asks a U.S.-person status the saved export-control status settles once read in full. Evidence: run <run id>'s trace (trace.trace) holds the full wording, which asks whether the candidate is willing to provide information for export control and sanctions screening.
- Oceaneering's export-control stop asks U.S.-person status. Evidence: run <run id>'s trace holds the full wording, which asks whether the candidate is located in or residing in listed sanctioned countries or regions.
- TRI's stop asks U.S.-person status. Evidence: TRI's public Lever form (2026-12-04) offers one acknowledgment, 'I have read and understand the selection criteria.', under a deemed-export notice.
- Oceaneering's conflict-of-interest options are a plain Yes/No the saved conflict-of-interest answer settles. Evidence: run <run id>'s trace and stored options: the no-conflict option also states that no member of the candidate's extended family can award or influence contracts with Oceaneering or its customers.
