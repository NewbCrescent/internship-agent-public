# Paylocity's Did you Graduate? kept the site's default Yes

Found 2026-12-06 in Paylocity run <run id> (Air Combat Effectiveness Consulting Group) while triaging it for Track 187; not fixed there.
Run ids are first eight characters; no saved value is recorded here.

The required education question `educationHistory.didYouGraduate.0` ("Did you Graduate?") was decided keep: the site's default "Yes" was left in place, while the candidate's saved graduation date is in the future.
Whether the candidate has graduated is a statement of fact about the candidate, which the agent must not leave at a site default.

Cause: not investigated.
Next step: a planner rule that answers a "Did you graduate?" list from the saved graduation date (or pauses when it cannot), with a regression.

fixture: none yet
