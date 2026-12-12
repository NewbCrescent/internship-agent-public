# Clipped IRCA and E-Verify preamble before plain U.S. work authorization returned AMBIGUOUS

On Workday runs <run id>, <run id>, and <run id>, the 300-character `label` was only a declarative IRCA and E-Verify preamble ending in `…` with no `?`, while `fullLabel` ended with `"Are you legally authorized to work in the United States?"`.

`withProofAndConditionHolds` (`packages/agent/src/proof-and-condition-holds.ts`) unmapped the `?`-less label because it mentioned `"Proof of employment eligibility"`, while `fullLabel` mapped to `authorized_to_work` (`country:US`), so `reconcileFullQuestion(UNMAPPED, MAPPED)` returned `AMBIGUOUS` under Track 152's safety guard.

Track 238 keeps `reconcileFullQuestion` untouched and adds the narrow pure helper `ircaPreambleWorkAuthorization` (`packages/agent/src/work-authorization-wordings.ts`), called from `resolveFields` (`packages/agent/src/browser-orchestrator.ts`) only when the clipped `?`-less label pairs with an uncut `fullLabel` whose preamble is strictly a declarative IRCA / E-Verify / Form I-9 notice (rejecting any `?`, condition, clearance, sponsorship, or unrelated requirement) followed by a plain U.S. work-authorization question.

Pending live verification: re-check and continue held runs <run id>, <run id>, and <run id> via `pnpm questions:recheck --profile real` / live pass.

fixture: captured 2026-12-12

Live-confirmed 2026-12-12: `pnpm questions:recheck --profile real --apply` answered Q5 (`"Under the Immigration Reform and Control Act... Are you legally authorized to work in the United States?"`, `saved_fact`) on GDIT runs `<run id>`, `<run id>`, and `<run id>`.

## Refuted causes

- Relaxing `reconcileFullQuestion(UNMAPPED, MAPPED)` in `packages/agent/src/candidate-service.ts` is safe for clipped preambles. Evidence: Track 152 (`testing-harness/agent/full-question-text-track152.integration.test.ts:282`) explicitly requires `reconcileFullQuestion(unmapped, mapped)` to stay `AMBIGUOUS` because a clipped `?`-less prefix can state an unrelated requirement (`"This role requires a CDL..."`) that `DeterministicQuestionMapper` on `fullLabel` ignores.
