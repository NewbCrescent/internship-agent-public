Span answering (Track 160, `10-candidate-memory-policy/131-span-answering-from-saved-information-track-160-2026-12-05.md`) adds the candidate's saved information to the AI review's model call as numbered basis items.
The basis sends the profile's school, degree, field of study, GPA, graduation and education start months, city, region, and country, and profile links.
It sends reusable standard-sensitivity catalog facts in a scope compatible with the posting, other than coursework and the standard legal answers.
It sends saved question-memory answers whose question and answer name no protected self-identification topic, ID, or secret.
It sends approved resume entries and their bullets, and saved coursework.
It leaves out any item whose text or values name a protected self-identification topic, such as a bullet about a veterans' group (Track 166).
It never sends the candidate's name, email, phone, address lines, postal code, high school, student ID or any other ID number, sensitive or protected values, secrets such as passwords, tokens, API keys, or cookies, or browser state.
It never sends preferences.
A question whose wording or options name a protected self-identification topic is not sent to any model call at all.
Its label, its whole text, and its options are each checked for such a topic (Track 166).
The independent verifier call (`application.span_verify`) sees only each derivation's question, kind, offered options, proposed answer, and the text of the items it cites.
Derived answers, citations, and missing basis items stay in the local database (pause records and timeline lines); the timeline lines carry labels, item kinds and short ids, keys, and check names, never an answer or a saved value, and the missing item text is kept on the pause only.
These calls go to the configured `MODEL_API_*` model, which AGENTS.md approves for the candidate's personal details; `INTERNSHIP_AGENT_SPAN_ANSWERS=0` stops the basis from being sent.
