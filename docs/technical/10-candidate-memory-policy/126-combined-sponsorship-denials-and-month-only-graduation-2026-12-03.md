**Combined sponsorship denials and month-only graduation options (2026-12-03, Track 140).**
A saved `requires_sponsorship=false` picks the one offered option denying sponsorship, including a combined denial that also affirms U.S. citizenship or work authorization, only when the candidate's saved U.S. citizenship corroborates it (`sponsorshipDenialOption` in `packages/domain/src/fact-options.ts`, settled through `sponsorshipCitizenSettles` in `packages/agent/src/saved-answers.ts` and the `usCitizen` resolution flag).
Without that corroboration such combined options stay open, and a plain Yes/No list keeps its existing "No" path.
A graduation date asked for as a month only picks the one bare-month option holding the saved month (`graduationMonthOption`, gated on `isGraduationMonthQuestion`).
When no offered option denies sponsorship, or no bare-month option of a month-only question holds the saved month, the planner pauses with `heldByRule` and the board files the question as the candidate's (`savedFactOptionHold` in `packages/domain/src/saved-fact-holds.ts`, consulted on the select/radio miss path and the checkbox-group miss path).
A denial that is present but unpicked (a tie, or an uncorroborated combined denial) and a month tie or a non-month label stay visible as reuse gaps.
The stop re-check carries both settlements and both holds through the single `resolveFields` path, so start, continue, and re-check all agree.
The option wordings above are modelled; live page text may differ, and any loosening of the uniqueness or corroboration gates needs a new round.
