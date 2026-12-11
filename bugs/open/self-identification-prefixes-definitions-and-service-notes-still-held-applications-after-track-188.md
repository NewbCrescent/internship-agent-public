# Self-identification prefixes, definitions, and service notes still held applications after Track 188

Found 2026-12-11 (Track 215) from the blocker board's self-identification blockers b4f9e34973f, b475f1282e7, b94b7e2620d, b13b0c2c052, b76b1ddbffc, bbcc68dfc81, and ba1273d03c4 (about 44 applications by the scout's count).
Run ids are the held runs' first eight characters; no saved value, and no per-run outcome that would imply one, is recorded here.
The candidate's saved self-identification answers did not reach these voluntary self-identification questions, because the matcher in `packages/browser/src/ats/self-identification.ts` read none of their wordings as an identity question, or matched none of their options.

Causes:
1. iCapital <run id> and <run id> (Greenhouse) put the section name before each question ("Voluntary Self-Identification: What is your Gender?", "… Are you Hispanic / Latino?", "… What is your veteran status?", "… What is your disability status?"), so no anchored shape matched.
2. KLA <run id> and <run id> (Workday, Voluntary Disclosures step) append the federal OMB definition to "Are you Hispanic or Latino", so the label was no shape and was over the 100-character limit for a list without a decline option.
3. Johnson Controls <run id> (Workday) asks "Please select your gender which most accurately describes how you identify yourself." and the same for race, and Workday's shape knew only "select the <category> which …".
4. Lockheed Martin <run id> (Eightfold) asks "Please indicate the ethnic group with which you identify. (A definition of each ethnic group is provided above.)", and neither the hint nor the wording was known.
5. Waymo <run id> (Greenhouse) asks "Please indicate your race / ethnic group (choose all that apply)", with a spaced slash and "ethnic group", and "Please indicate if you are a veteran or active member of the United States Armed Forces.", where the shape knew only "Are you a veteran or active member …".
6. United Educators <run id> (Greenhouse) ends its disability, transgender, and veteran-or-active-member questions with a "(select one)" hint that was not stripped.
7. NVIDIA <run id> and <run id> (Workday) ask "Do you identify as one of the following protected veterans (Disabled Veteran, Recently Separated Veteran, Active Duty Wartime or Campaign Badge Veteran, Armed Forces Service Medal Veteran)?", where "Disabled" added a second category and "Active Duty" made it read as a service question.
8. Geoprobe <run id> (Workable) starts every radio option with an icon's fallback text "SVGs not supported by this browser.", keeps its "Race / Ethnicity" question only in the field's whole question text (fullLabel) after a long equal-opportunity preamble while the matcher read only the clipped 300-character label, and asks its disability question as the Minnesota and federal "Individual with a Disability:" definition alone.
9. Boston Scientific <run id> (Eightfold) gives its veteran options a note on military service ("I am not a Veteran (I did not serve in the Military)", "I am not a Protected Veteran (I served in the Military but do not fall into any Veteran category listed above)"), so the anchored tiers matched none of them.

Fix (Track 215): the matcher drops the section prefix, the "(select one)" and ethnic-group definition hints, the exact OMB definition, the exact OFCCP classification list, and Workable's preamble and SVG fallback text, reads spaced slashes as "/", reads the whole question text (fullLabel), and knows the Workday, Lockheed, and Waymo wordings and Workable's definition-only disability question as shapes.
Boston Scientific's veteran options are read without their service note only when the saved answers make the note true; contradicting saved answers keep it held.
Every match still needs exactly one matching option, and the OMB definition does not count toward the 100-character no-decline limit.
Regressions: "held self-identification wordings (Track 215, fictional answers)" in `testing-harness/browser-worker/self-identification.test.ts` and the Track 215 stop re-check test in `testing-harness/agent/question-aliases.integration.test.ts`.
The stop re-check settles the kept stops through the same rules (Track 91), so the held runs pick these fixes up there.

Still held, with no rule that settles them from the saved answers: iCapital <run id> and <run id> "Voluntary Self-Identification: Please identify your race if not Hispanic / Latino"; Toro <run id> "Please indicate your race/ethnicity."; Schonfeld <run id> "Please identify your race"; GoFundMe <run id> "I have a physical disability" (it asks a type of disability, which no saved answer states).

Not fixed here:
IDT/Innovative Defense <run id>, <run id>, and <run id> Pinpoint selects (Gender, Ethnicity, Disability Status, Veteran Status) were recorded with no options, and an "Unlabeled select control 41" carries CC-305 disability options (a form-reading fault, not a matcher gap).
Tinder <run id> (Lever's ethnicity box is hidden, see the Track 134 bug) and Boston Scientific <run id>'s gender and race (a dialog covers the form) are already settled by the matcher.
Sundt <run id>'s single Oracle box follows the Track 134 rule; the stop re-check never settles single sensitive checkboxes, and a continue does.
Zebra <run id> asks an export-control nationality question, not a self-identification one.
The blocker board still names NVIDIA's question as no single field (`selfIdentificationHold`).

fixture: captured 2026-12-11 (labels and option lists copied from the held runs' pause records; no DOM was captured)
fixture: modelled (the regression tests' saved answers are fictional and cover every value; how Greenhouse's multi-select race list, Workable's SVG-labelled radios, and Eightfold's and Workday's selects take the chosen option on the live page)

Resolved once a live pass settles these wordings from saved answers.

## Refuted causes

- Boston Scientific's veteran list is ambiguous because two options say "not a … Veteran". Evidence: Track 215 planner replay of run <run id>'s recorded options with the matcher at <run id>: the anchored tiers matched none of its options for the saved answer (the parenthetical service notes break the `$` anchors), not two.
- The race blocker's held runs are Rippling bare-list clicks that land late (Track 148's claim on b4f9e34973f). Evidence: none of the held runs listed here is on Rippling (Workday, Greenhouse, Lever, Oracle, Eightfold, Pinpoint, and Workable hosts), and the matcher at <run id> returns no option for the kept pauses.
- The candidate's self-identification answers were not saved. Evidence: Track 215 key-presence read of the real profile on 2026-12-11: all seven eeo_* keys current, global, source user, reuse auto.
- The kept runs were held only because they predate Tracks 134 and 188. Evidence: Track 215 planner replay of every kept pause with the matcher at <run id> (after Tracks 134 and 188): none settles.
