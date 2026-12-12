**Span answering from the candidate's saved information (2026-12-05, Track 160).**
Span answering is a fourth verdict, `derived`, inside the AI review of a pause batch (117, `packages/agent/src/pause-review.ts`): a question that follows from the candidate's saved information is answered without asking, and genuinely new information is still asked.
The candidate asked for it on 2026-12-05: their saved answers are the basis, and only information outside that basis should be asked.
The candidate also decided on 2026-12-05: "no writing essays. I plan to do this in the future, but it will be a way more invovled process".
And, the same day: "no ai writing basically".
So span answering never authors text: the model only chooses whether a question is in the span, which basis items it follows from, which offered option, and which saved value; code decides the rest.

**The basis.**
With span answering on, the review input carries `today` and a `basis` of numbered items (`b1`, `b2`, …) built by `buildSpanBasis` (`packages/agent/src/span-basis.ts`).
It holds the profile's school, degree, field of study, GPA, graduation and education start months, city, region, and country, and profile links.
It holds reusable standard-sensitivity catalog facts other than coursework and the standard legal answers, in a scope compatible with the posting (global, the posting's one country, or its company).
It holds saved question-memory answers whose question and answer name no protected topic, ID, or secret (`mentionsProtectedTopic`, `ID_OR_SECRET` in `packages/domain/src/span-answers.ts`).
It holds approved resume entries and their bullets (a skills bullet also as its separate skills), and saved coursework.
Any item whose text or values name a protected self-identification topic (`mentionsProtectedTopic`), such as a bullet about a veterans' group or an entry at a disability organization, is left out, and its values are still kept out of missing-item text (Track 166).
It never holds the candidate's name, contact details, address lines, postal code, high school, student ID or any other ID, sensitive or protected values, secrets, or browser state (see `11-local-data-and-privacy/050-span-answering-model-inputs-track-160.md`).
Preferences are not in the basis, because preferences are not application answers (AGENTS.md); adding them needs the candidate's explicit decision.
Each item has a stable id and a citation ref `<stable id>#<first 16 hex of the SHA-256 of its text>`, and the whole basis has a 16-hex version.
Each question also carries its whole text (`text`) when the label was not cut off, so the model reads the question as asked.

**Tiers.**
`spanTier` sorts a question into tier A, tier B, or open-ended.
Tier A is a statement of fact or a legal question (citizenship, export control, government or defense eligibility, clearance, debarment, conflicts of interest, criminal history, non-compete, prior employment).
Tier A is never answered from a model claim; it is answered only by a hand-written entailment table in resolution (`TIER_A_ENTAILMENTS`, used by `packages/agent/src/standard-answers.ts`).
The table has one rule now: a saved U.S. citizen Yes answers "Are you a U.S. person under export control rules?" Yes, with the reason "Built from your saved U.S. citizenship answer: a U.S. citizen is a U.S. person under the export control rules."
The existing `us_citizen_or_national` and `us_citizen_or_permanent_resident` branches of standard-answers.ts are earlier hand-written entailments of the same kind (a saved U.S. citizen Yes answers Yes), and they remain.
A saved citizenship never entails "Do you hold any other citizenship?"; that stays with the candidate.
A saved complete work history (`work_history_complete`, Track 165, the candidate's decision 2026-12-05) is a standard answer, so it never enters the basis and no model claim can cite it.
Its only uses are the hand-written work-history entailments (`WORK_HISTORY_ENTAILMENTS`, `packages/domain/src/span-answers.ts`): no role at the posting's company, and current employment.
(Track 169) A saved current employer (`current_employer`) answers current employment Yes ahead of the complete-history rule, only while one approved current experience entry names it (132); the previous-employment rule is unchanged.
The review and verifier instructions add that a list of jobs, even a complete one, never proves a No about how a job ended, agreements signed, contractor work, an industry, or an employer's clients.
Tier B is a closed factual question: a list, radio, or checkbox, or a short text, number, or link box.
A tier B derivation is applied only when every deterministic check passes and an independent verifier model call agrees.
There is no tier C: open-ended prompts, essays, text areas, and wordings that ask for new information (`OPEN_QUESTION`, `NEW_INFORMATION`) are never derived and stay the candidate's questions.

**The checks, in order (`judgeSpanDerivation`, `packages/agent/src/span-judge.ts`).**
`span off`: span answering is turned off.
`revoked`: the candidate revoked a derived answer to this question for this application.
`protected`: the question or its options name a protected self-identification topic; such questions are also filtered out before any model call, so they normally get no record at all.
The filter before any model call (`pauseReviewEligible`) checks the label, the whole text, and the options separately, so a label naming a protected topic is never sent even when the whole text names none (Track 166).
`cut off`: the label was clipped and the whole text is not known.
`statement of fact`: a tier A question.
`open-ended`: an open-ended prompt, a text area, or a question asking for new information.
`mapped question`: the question mapper maps the label or the whole text to a catalog fact, whose rules decide it.
`never derived`: `questionSaveBlocker` gives any reason but coursework (company-specific, why or interest, protected, attestation, sensitive, upload).
`standard answer`: a standard legal answer, multi-select, or skill-set question the deterministic rules own.
`negated wording` and `compound question`: the misread guards (`spanMisreadGuard`); a negated question or one joining two questions goes to the candidate.
`time-relative standing` (Track 166): a class-standing or year-of-study question asked about another point in time than today (completed, completing, entering, rising, "will you be", by the start of the internship, next fall, as of, or a named month or year) goes to the candidate, since the saved standing and graduation date describe today; a plain "What is your current class standing?" may still be derived.
(Track 169) When the posting states a summer term, the question mapper maps these questions to the term-standing rule (132), so span answering refuses them as `mapped question` and the rule answers them; with no stated summer term the refusal above still applies.
`field kind`: a file, email, phone, date, or unknown control, or a password field.
`citation`: no citation, or a citation that is not a sent basis item.
`no matching option` and `option disagrees`: the answer must be exactly one offered option (check-all: offered options joined by "; ") and must agree with the model's option.
`absence is not evidence`: a No, None, or exclusive option needs a cited saved fact or saved answer; something missing from the resume never proves No.
`date boundary`: a question naming dates is derived only when the saved availability window covers them in full (`availabilityWindowHold`, with a covered summer term read away).
`not a basis value`, `prose`, and `unsupported option detail`: the value check (`spanValueCheck`), below.
After these, `verifier disagree` and `verifier unsure` are the verifier's refusals, `basis changed` is a stale derivation reopened on continue, and `model: new information` marks a question the model itself left to the candidate.

**The value check: no AI writing.**
A free-text answer must equal (after normalization) an atomic value of a cited item, or a list of such values joined by commas or semicolons, or the output of a whitelisted pure transform of one.
The whitelisted transforms are date formats (`dateFormats`), a class year (`Class of <year>`, from the graduation date only), the academic standing for a spring graduation (`academicStanding`), an entry's duration in inclusive months or whole years (`durationValues`), and a GPA rounded half-up to fewer decimals (`gpaValues`).
A number box takes the whole answer only.
An answer with a sentence break, a newline, or sentence-like prose is refused as `prose`; any other value not found is refused as `not a basis value`.
For an option answer, only a plain "Yes" or "No" option is exempt; any other option's digits, links, and capitalized words after the first must appear in the cited items' values, else `unsupported option detail`.
A check-all answer's options must each be contained in a cited value.

**The verifier.**
Every derivation that passes the checks goes to one independent verifier call per batch (`application.span_verify`, `packages/agent/src/span-verifier.ts`), which sees only the question, its kind and options, the proposed answer, and the cited items' text.
Only `agree` applies a derivation; `disagree`, `unsure`, a missing verdict, a failed call, or no verifier at all sends the question to the candidate.
Two different verdicts for the same item count as unsure; a repeated identical verdict counts once (Track 166).
The deterministic checks cannot detect a semantic over-reach that keeps to basis values, such as "Programming Tutor at a tutoring company" taken to answer "Have you been a teaching assistant for a university course?" Yes; the verifier is the only guard there, which is why its instructions name that exact example.

**Applying a derived answer.**
A derived answer is filled with basis `derived` (its citation refs and the basis version) and the reason `Derived from your saved information for "<label>"; not your own words.` (`derivedAnswerReason`).
Its pause is kept as answered with a `span` decision record whose outcome is `derived`, so continue fills it again with the same basis.
It is never saved as a candidate fact, a question-memory answer, or a recorded wording, and nothing about it is cached across runs: each run derives against the current basis, so a changed saved item can never leave a stale derived answer behind on a new run.
On continue (`reopenStaleDerivations`), a derivation whose cited item changed or vanished is reopened with check `basis changed` and the timeline line `The saved information behind the derived answer to "<label>" changed; it waits for you.`
A Workday continue fills derived answers through the step's answers with the same basis and reason.

**Revocation.**
`pnpm run:answer --run <ref> --q <n> --revoke-derived` reopens a derived answer on a held or awaiting-approval run, logs `Derived answer to "<label>" revoked by you; it waits for your answer and is not derived again for this application.`, and span answering never derives that question again for that application (the job-level marker is that timeline line).
`--revoke-derived` needs `--q` and takes no `--answer`, `--use-draft`, `--once`, or `--continue`.
`INTERNSHIP_AGENT_SPAN_ANSWERS=0` turns span answering off; unset means on (the candidate's decision), and the rest of the AI review stays.
The candidate's own answer, once given, is saved by today's rules and wins deterministically on every later run.

**Telling derived answers apart.**
The decision basis is `derived`; the reason says "not your own words"; the timeline has one line per question; `pnpm run:questions` lists `Q<n> derived from your saved information (not your words): "<label>" — cites <items>. Revoke: …`; the answer inbox says how to revoke it; the application record PDF names the source as derived; the dashboard run panel marks it.
The auto-submit approval event adds `Answers derived from your saved information (not your own words) for: "<label>", ….`, labels only.

**Auto-submit.**
A derived answer with citations does not hold the run from automatic submission, like an answer the AI review matched to a saved answer.
A derived decision that cites nothing holds it: `A derived answer cites none of your saved information; you review those.`
Automatic retry does not count a derived answered pause as the candidate's answer; a retried run derives it again.

**Measurement.**
Every question the review looked at with span answering on gets a `span` record on its pause: tier, outcome (`derived` or `asked`), the refusing check, the verifier verdict, the citation refs, the basis version, and the time.
Its timeline line reads `AI review of "<label>" (q<n>): verdict derived, tier B; derived from your saved information (<items>), verifier agreed.` or names the refusing check, never a value.
When the candidate answers a question span answering left to them, the record gets `candidateAnswered` and the timeline logs `Possible span-answering false negative: you answered "<label>", which span answering left to you (tier <tier>, <check>).`, never the answer.
A summary line counts derived answers, questions left to the candidate, and verifier verdicts whenever a review derived anything.
The labelled fictional evaluation set (`testing-harness/agent/span-eval-cases.ts`, `pnpm test:agent:span`) prints precision and recall with a mocked model and verifier.

**Missing basis items (for Track 161).**
When a question ends `asked`, its span record also gets `missingItem`, a short candidate-neutral question naming the information that would settle it ("Does the candidate hold a citizenship other than U.S.?"), and `missingItemKey`, a stable key for that information.
The key is, in order: the pause's suggested catalog fact key, else a catalog fact key the model named (exactly, or lower-cased with spaces and hyphens turned into "_"), else a slug of the model's key (`missingItemKeyFor`); a protected key is dropped.
Questions needing the same information get the same key, so differently worded questions cluster.
The text is cleaned (`cleanMissingItem`): it is dropped when it names a protected topic, holds a run of three or more digits, an "@", or a link, or contains any basis value or the candidate's name, email, or phone; a slug key whose text was dropped is dropped too.
The whole model-written text is screened for a protected topic before it is clipped, and the report and the Missing info tab never list a stored missing item or slug key naming a protected topic; it is counted with the self-identification questions (Track 166).
The missing item is stored on the pause only, never on the timeline.
`pnpm questions:span --report` ranks the keys by held questions and applications; a later dashboard tab (Track 161) aggregates them for the candidate.
The Missing info tab (Track 161, `04-dashboard-navigation/057-missing-info-tab-track-161.md`) and the report share one ranking (`rankMissingBasisItems` in `packages/agent/src/missing-basis.ts`), ordered by applications fully unblocked, then by questions.

**`pnpm questions:span`.**
`pnpm questions:span [--profile real|demo] [--apply] [--limit <n>] [--run <ref>] [--concurrency <n>]` runs span answering over every held run's open questions with the configured model (`packages/agent/src/span-recheck.ts`).
The default dry run takes no lock and writes only the model cost rows; `--apply` writes the reviewed questions under the pipeline lock and leaves a run alone if it changed while it was checked.
A run left alone because it changed is counted only as changed while checking, never in the derived, matched, or left counts (Track 166).
Each pipeline pass also looks again, with the same review, at up to 8 held runs whose open tier B questions span answering left to the candidate against a basis version that has since changed (`passSpanRecheck`, Track 161).
(Track 219) The same pass then also looks at held runs with an eligible open question that has no span record and no AI review note (`unreviewedSpanRuns`), such as one first found by a continue, leaving out a run whose timeline has an "AI review looked at" or "AI review could not run" line at or after its last update, so each such run is looked at once until it changes.
`pnpm questions:span --report` reads the saved span records with no model call: counts by tier and outcome, refusing checks, verifier verdicts, possible false negatives, revocations, and the missing basis items.
It is refused in manual checklist mode, when the AI review or span answering is turned off, or when no model is configured, and it prints labels, ids, keys, and counts, never an answer.

**Regressions and what is not covered.**
`testing-harness/domain/span-answers.test.ts` covers the pure rules, `testing-harness/agent/span-eval.test.ts` the labelled set, and `testing-harness/agent/span-answering.integration.test.ts` the review, verifier, continue, revocation, retry, and command paths with a fake model provider.
The real model's and verifier's judgement and live ATS pages are not covered.
Decision records live on pauses (no migration), so a record on an open pause that a Workday or stepped walk plans again is lost; the timeline line is the durable record.
