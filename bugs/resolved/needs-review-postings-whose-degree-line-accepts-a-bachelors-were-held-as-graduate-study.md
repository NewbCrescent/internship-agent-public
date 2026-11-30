# Needs-review postings whose degree line accepts a bachelor's were held as graduate study

Found 2026-11-30 by Track 109's read-only check of the real workspace, after 996 postings were seen sitting in ANALYZING with no timeline event.
All 996 ANALYZING postings have a stored NEEDS_REVIEW match (`statusForVerdict` maps NEEDS_REVIEW to ANALYZING); the needs-review pursuit held 113 of them with "An open requirement asks for graduate study.", and 112 of those 113 are degree lines that list a bachelor's alternative.
Examples (Lutron 13 postings, Skydio, Rocket Lab about 15, Inversion Space, Astro Mechanica, DRW, CMU, Advance Auto Parts): "You are a rising junior, rising senior, or master's student at the start of the internship", "A junior, senior, or MS-level student, preferably having taken Computer Systems classes.", "Must be enrolled in a bachelor's, master's or doctorate degree program in …", "Currently pursuing a bachelor's, master's, or doctoral degree in …".
Snowflake's three postings carry the preferred line "Desired class level: 3rd/4th year Undergraduates, Masters, or PhD", read as graduate-only.
Cause: `checkDegree` (packages/matching `eligibility.ts`) gave master's-study and doctoral-study reviews unless `hasExplicitAlternative` found "or" or "/" right between the bachelor's level and the graduate level, so a comma list ("bachelor's, master's or doctorate") and class standing ("junior, senior, or MS-level") failed it; Track 56 taught `acceptsBachelorLevel` both forms but used it only in `graduateOnlyRequirement`.
`LEVEL_WORDS` (packages/matching `degree-reading.ts`) knew "undergraduate" and "undergrad" but not their plurals.
A rule fix alone would not reach these postings: `reevaluateMatches` (packages/agent `match-reevaluation.ts`) wrote only a changed verdict, these postings stay NEEDS_REVIEW on other open items, and the needs-review pursuit reads the stored findings.
Fix: for a bachelor's candidate, `checkDegree` skips the master's and doctoral reviews when `acceptsBachelorLevel` reads the line as accepting bachelor's study, so the line passes or gets the degree-wording review the pursuit accepts; `LEVEL_WORDS` reads "undergraduates" and "undergrads" as bachelor's levels; and `pnpm matches:reevaluate` lists a kept verdict whose findings changed under "Findings changed, verdict kept" and saves it with `--apply` under the same gate, logging "Match re-evaluated by pnpm matches:reevaluate: <verdict> kept; findings updated.".
Regressions: `testing-harness/matching/eligibility-fit.test.ts` (`pnpm test:matching:fast`), `testing-harness/agent/needs-review-pursuit.integration.test.ts` (`pnpm test:agent:pursuit`), and `testing-harness/matching/match-reevaluation.integration.test.ts` (`pnpm test:matching:reevaluate`).
Drain: `pnpm matches:reevaluate --profile real` (dry run), then `--apply` under the pipeline lock; the next timed pass prepares the newly pursuable postings.
fixture: captured 2026-11-30 (requirement lines copied verbatim from stored postings, read-only)

## Refuted causes

- ANALYZING postings were never analyzed, so the leftover analysis should take them. Evidence: all 996 ANALYZING rows have a NEEDS_REVIEW job_matches row (real database, read-only, 2026-11-30); statusForVerdict maps NEEDS_REVIEW to ANALYZING, and the leftover loop's "Analyzed 0 left over" counts DISCOVERED postings with no match, of which there were 2 and then 0.
- QUALIFIED postings were held by the same cause. Evidence: all 551 QUALIFIED rows carry a "Not pursued for your target:" event (real database, read-only, 2026-11-30).
