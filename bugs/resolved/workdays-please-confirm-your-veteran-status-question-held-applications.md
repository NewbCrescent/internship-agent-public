# Workday's Please confirm your veteran status question held applications

Found 2026-12-06 (Track 188; NCR Voyix's Workday run <run id>, created 2026-12-06 after Track 184, stopped on this one question).
Run ids are the held runs' first eight characters; no saved value, and no per-run outcome that would imply one, is recorded here.
The question is on Workday's Voluntary Disclosures step (field `formField-veteranStatus`): "Please confirm your veteran status:", a select offering "Select One", "I identify as one or more of the classifications listed.", "I identify as a Veteran, just not a Protected Veteran.", "I am not a Veteran.", and "I do not wish to self-identify.".

Causes:
1. "Please confirm your veteran status" matched no identity shape: the "please select/indicate/identify/choose/specify/enter your <category>" shape had no "confirm", so `isIdentityQuestion` was false and the field paused for every saved veteran answer.
2. OFCCP's short protected-veteran statement "I identify as one or more of the classifications listed." matched no tier of a saved protected veteran answer (the tiers knew only "… of protected veteran" statements), so that answer would have paused even under a recognised label.

Fix (Track 188): `packages/browser/src/ats/self-identification.ts` adds "confirm" to that shape's verbs and lets a saved protected veteran answer take "I identify as one or more of the classifications listed" (optionally "above" or "below") in the same tier as the "… of protected veteran" statements, so a list offering both stays ambiguous and pauses.
Every saved veteran answer now takes exactly one of the run's options, never the decline option or the placeholder; a saved military service answer does not change the choice, since the question has no service wording; with no saved veteran answer the question still pauses.
Regressions: "OFCCP veteran question "Please confirm your veteran status:" (Track 188, fictional answers)" in `testing-harness/browser-worker/self-identification.test.ts`, covering every saved veteran and military service value on this list and on the veteran lists of Tracks 82, 90, 95, and 134, with look-alike and ambiguous lists that stay paused.

fixture: modelled (option texts from run <run id>, 2026-12-06)

Resolved once a live run settles this question from saved answers (the stop re-check of <run id>, then its continue).
Confirmed live 2026-12-06: after the merge of Track 188 (<run id>), `pnpm questions:recheck --profile real --apply` settled run <run id>'s "Please confirm your veteran status:" from saved answers (kind self_identification) at 2026-12-06T16:24:44Z; the next pass continued the run to awaiting approval, and it was auto-submitted (approved 16:36:19Z, receipt 16:37Z).

## Refuted causes
- Several options say "Veteran", so "I identify as a Veteran, just not a Protected Veteran." and "I am not a Veteran." made the list ambiguous. Evidence: `matchSelfIdentificationOption` at <run id> on the run's options under the recognised label "Veteran Status" picks exactly one option for fictional not_veteran and veteran_not_protected answers (Track 188 planner probe; kept as the "answers the same options under other recognised veteran labels" test's "Veteran Status" rows).
- The candidate's veteran answers were not saved. Evidence: the manager's key-presence check of eeo_veteran_status and eeo_military_service on 2026-12-06 (Track 188).
